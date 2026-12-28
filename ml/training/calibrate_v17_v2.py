"""Calibrate FieldsV2 per-class cuts on held-out validation splits ONLY and install into ml/models/v17/.

Validation splits used (strictly disjoint from train, Public30, extra21, reserved 12 scan/audit, Ant211):
  - 12 real CubiCasa5k scan/validation layouts (exact full-page fields17.predict + SVG GT)
    -> fixed fixtures (wardrobe, washer_dryer, sink, bathtub, toilet, stove, fridge, shower), doors, windows
  - 120 real FloorPlanCAD validation sheets (v11/catalog-split.json)
    -> loose CAD furniture (bed, sofa, chair, table)
  - 96 v17 synthetic validation layouts
    -> remaining classes (armchair, coffee_table, desk, kitchen_counter, kitchen_island, rare door/window subtypes, stairs)
"""
from collections import Counter, defaultdict
from hashlib import sha256
import json
import math
from pathlib import Path
import shutil
import sys

import cv2
import numpy as np

ML = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ML), str(ML / "training")]

from build_v17_v2 import CACHE, OUT, CAD_CLASSES, FIXED_CLASSES, SCAN_KNOWN
import fields17
from v17_contract import CLASSES, DOORS, WINDOWS, STAIRS

V17 = CACHE / "v17"
OUT_ONNX = OUT / "fields_v2.onnx"
WEIGHTS = ML / "models/v17"


def digest(path):
    return sha256(Path(path).read_bytes()).hexdigest()


def rot_iou(a, b):
    _, pts = cv2.rotatedRectangleIntersection(a, b)
    if pts is None:
        return 0.0
    inter = cv2.contourArea(cv2.convexHull(pts))
    return inter / max(1.0, math.prod(a[1]) + math.prod(b[1]) - inter)


def best_cut(detections, total_gt, default=0.5, beta=0.75, min_prec=0.0):
    """Maximize F_beta on validation detections, preferring higher precision on ties."""
    if total_gt <= 0 or not detections:
        return default, dict(support=int(total_gt), TP=0, FP=0, FN=int(total_gt), cut=default, precision=0.0, recall=0.0)
    det = sorted(detections, reverse=True)
    scores = np.array([s for s, _ in det], np.float32)
    hits = np.cumsum([1 if h else 0 for _, h in det], dtype=np.int32)
    b2 = beta * beta
    best = None
    for cut in np.arange(0.14, 0.92, 0.02):
        n = int(np.sum(scores >= cut))
        if n == 0:
            continue
        tp = int(hits[n - 1])
        fp = n - tp
        fn = total_gt - tp
        prec = tp / n
        rec = tp / total_gt
        if prec < min_prec:
            continue
        f = (1.0 + b2) * prec * rec / max(1e-9, b2 * prec + rec)
        cand = (f, prec, round(float(cut), 2), tp, fp, fn, rec)
        if best is None or cand[:2] > best[:2]:
            best = cand
    if best is None:
        return default, dict(support=int(total_gt), TP=0, FP=0, FN=int(total_gt), cut=default, precision=0.0, recall=0.0)
    f, prec, cut, tp, fp, fn, rec = best
    return cut, dict(
        support=int(total_gt), TP=tp, FP=fp, FN=fn, cut=cut,
        precision=round(prec, 4), recall=round(rec, 4), f_beta=round(f, 4),
    )


def match_boxes(preds, gt_by_cls, matches, gt_counts, allowed=None):
    local_gt = {k: list(v) for k, v in gt_by_cls.items()}
    for k, v in local_gt.items():
        if allowed is None or k in allowed:
            gt_counts[k] += len(v)
    for pr in sorted(preds, key=lambda r: -r["score"]):
        k = pr["kind"]
        if allowed is not None and k not in allowed:
            continue
        a = ((pr["cx"], pr["cy"]), (pr["w"], pr["h"]), pr["rotation"])
        best, bi = 0.0, -1
        for i, b in enumerate(local_gt.get(k, ())):
            val = rot_iou(a, b)
            if val > best:
                best, bi = val, i
        hit = best >= 0.5
        if hit:
            local_gt[k].pop(bi)
        matches[k].append((float(pr["score"]), hit))


def eval_scan_val(manifest):
    """Run exact fields17.predict (with v2 ONNX) on the 12 held-out scan/validation layouts."""
    gt_counts = Counter()
    matches = defaultdict(list)
    wall_tp = wall_fp = wall_fn = 0
    for rec in manifest["real_scans"]["validation"]:
        z = np.load(OUT / rec["npz"])
        gray = z["gray"]
        g, rows, scale, tiles = fields17.predict(gray)
        # Filter out clearly exterior/wall-core items identically to server17.objects
        kept = []
        for p in rows:
            if p["kind"] in FIXED_CLASSES:
                u = int(np.clip(p["cx"] * scale / 4, 0, g.shape[2] - 1))
                v = int(np.clip(p["cy"] * scale / 4, 0, g.shape[1] - 1))
                rl = g[8:15, v, u]
                rp = np.exp(rl - rl.max())
                rp /= rp.sum()
                if g[0, v, u] > 2.4 or rp[0] > 0.78:
                    continue
                if min(p["w"], p["h"]) * (1.0 if p.get("tile") else scale) < 8.0:
                    continue
            kept.append(p)
        gt = defaultdict(list)
        for o in z["objects"]:
            k = int(o[0])
            if not k:
                continue
            name = CLASSES[k - 1]
            ang = math.degrees(math.atan2(float(o[6]), float(o[5])))
            gt[name].append(((float(o[1]), float(o[2])), (float(o[3]), float(o[4])), ang))
        match_boxes(kept, gt, matches, gt_counts, allowed=set(SCAN_KNOWN))
        print(f"  scan_val {rec['uid']}: tiles={tiles}, rows={len(kept)}, gt={sum(len(v) for v in gt.values())}", flush=True)
    return gt_counts, matches


def eval_cad_val():
    cat = json.loads((CACHE / "v11/catalog-split.json").read_bytes())["validation"]
    gt_counts = Counter()
    matches = defaultdict(list)
    for row in cat:
        p = CACHE / row["path"]
        gray = cv2.imread(str(p), cv2.IMREAD_GRAYSCALE)
        if gray is None:
            continue
        # Match server17 dark-canvas normalization
        if gray.mean() < 115:
            gray = 255 - gray
        ih, iw = gray.shape
        g, rows, scale, _ = fields17.predict(gray)
        gt = defaultdict(list)
        for name, x, y, bw, bh in row["boxes"]:
            if name not in CAD_CLASSES:
                continue
            x1, y1 = max(0.0, float(x)) * iw, max(0.0, float(y)) * ih
            x2, y2 = min(1.0, float(x + bw)) * iw, min(1.0, float(y + bh)) * ih
            if min(x2 - x1, y2 - y1) >= 6.0:
                gt[name].append(((0.5 * (x1 + x2), 0.5 * (y1 + y2)), (x2 - x1, y2 - y1), 0.0))
        match_boxes(rows, gt, matches, gt_counts, allowed=set(CAD_CLASSES))
    return gt_counts, matches


def eval_v17_val():
    imgs = np.load(V17 / "validation_images.npy", mmap_mode="r")
    objs = np.load(V17 / "validation_objects.npy", mmap_mode="r")
    gt_counts = Counter()
    matches = defaultdict(list)
    for i in range(len(imgs)):
        gray = np.array(imgs[i])
        _, ob = fields17.forward(gray)
        rows = fields17.nms(fields17.decode(ob))
        gt = defaultdict(list)
        for o in np.array(objs[i]):
            k = int(o[0])
            if not k:
                continue
            name = CLASSES[k - 1]
            ang = math.degrees(math.atan2(float(o[6]), float(o[5])))
            gt[name].append(((float(o[1]), float(o[2])), (float(o[3]), float(o[4])), ang))
        match_boxes(rows, gt, matches, gt_counts)
    return gt_counts, matches


def main():
    cv2.setNumThreads(1)
    # Install candidate ONNX temporarily so fields17.engine("fields") loads it cleanly.
    export_meta = json.loads((OUT / "export.json").read_bytes())
    assert export_meta["sha256"] == digest(OUT_ONNX), "ONNX digest mismatch"
    shutil.copyfile(OUT_ONNX, WEIGHTS / "fields.onnx")
    fields17.engine.cache_clear()

    manifest = json.loads((OUT / "manifest.json").read_bytes())
    print("Calibrating on 12 real CubiCasa scan/validation layouts...", flush=True)
    scan_gt, scan_m = eval_scan_val(manifest)
    print("Calibrating on 120 real FloorPlanCAD validation sheets...", flush=True)
    cad_gt, cad_m = eval_cad_val()
    print("Calibrating on 96 v17 synthetic validation layouts...", flush=True)
    syn_gt, syn_m = eval_v17_val()

    cuts = {}
    report = {"scan_val": {}, "cad_val": {}, "v17_val": {}}
    for k in CLASSES:
        if k in FIXED_CLASSES and scan_gt[k] >= 6:
            cut, st = best_cut(scan_m[k], scan_gt[k], default=0.30, beta=0.95, min_prec=0.45)
            cuts[k] = max(0.16, min(0.60, cut))
            report["scan_val"][k] = st
        elif k in ("bed", "sofa", "chair", "table") and cad_gt[k] >= 5:
            cut, st = best_cut(cad_m[k], cad_gt[k], default=0.34, beta=0.90)
            cuts[k] = max(0.18, min(0.75, cut))
            report["cad_val"][k] = st
        elif k in ("swing", "window_single") and scan_gt[k] >= 5:
            cut, st = best_cut(scan_m[k], scan_gt[k], default=0.30, beta=1.0)
            cuts[k] = max(0.16, min(0.65, cut))
            report["scan_val"][k] = st
        elif k in ("bathtub", "washer_dryer") and cad_gt[k] >= 5:
            # Use real FloorPlanCAD validation when CubiCasa val has <= 5 examples.
            cut, st = best_cut(cad_m[k], cad_gt[k], default=0.28, beta=0.95)
            cuts[k] = max(0.18, min(0.55, cut))
            report["cad_val"][k] = st
            _, report["scan_val"][k] = best_cut(scan_m[k], scan_gt[k], default=cuts[k])
        elif k in ("bathtub", "washer_dryer", "shower"):
            # Avoid overfitting threshold on <= 5 val instances; use balanced default.
            cuts[k] = 0.28
            _, report["scan_val"][k] = best_cut(scan_m[k], scan_gt[k], default=0.28)
        else:
            cut, st = best_cut(syn_m[k], syn_gt[k], default=0.38, beta=0.90)
            cuts[k] = max(0.18, min(0.75, cut))
            report["v17_val"][k] = st
        if k in ("swing", "window_single") and k in syn_gt:
            _, report["v17_val"][k] = best_cut(syn_m[k], syn_gt[k], default=0.35)
        if k in FIXED_CLASSES and k in scan_gt and k not in report["scan_val"]:
            _, report["scan_val"][k] = best_cut(scan_m[k], scan_gt[k], default=0.35)

    (OUT / "calibration.json").write_text(json.dumps(dict(cuts=cuts, report=report), indent=2))
    print("Calibrated cuts:", json.dumps(cuts, indent=2), flush=True)
    print("Scan val:", json.dumps(report["scan_val"], indent=2), flush=True)

    # Preserve clean-line bands.onnx provenance from existing config.json
    prev_cfg = json.loads((WEIGHTS / "config.json").read_bytes())
    clean_meta = prev_cfg["clean"]
    new_cfg = dict(
        classes=list(CLASSES),
        cuts=cuts,
        structure=dict(
            sha256=export_meta["sha256"],
            data=export_meta["manifest"],
            weights=export_meta["weights"],
            epoch=export_meta["epoch"],
            params=export_meta["params"],
            validation=export_meta["val"],
            errors=export_meta["errors"],
            timings_1cpu=export_meta["timings_1cpu"],
            arch=export_meta["arch"],
        ),
        clean=clean_meta,
        source="multi_domain_v17_v2",
        corpus={
            "real_cubicasa_train_scans": len(manifest["real_scans"]["train"]),
            "real_cubicasa_val_scans": len(manifest["real_scans"]["validation"]),
            "json_struct_plans": manifest["struct_json_counts"],
            "v16_tiles": manifest["v16_tiles"],
            "floorplancad_train": manifest["cad_train"]["sheets"],
            "v14_train": manifest["v14_train"]["sheets"],
            "v17_resplan_train": 1248,
        },
        commercial_blockers=[
            "cubicasa_noncommercial_review",
            "floorplancad_noncommercial_review",
            "resplan_attribution_review",
        ],
        metrics=digest(OUT / "calibration.json"),
    )
    (WEIGHTS / "config.json").write_bytes((json.dumps(new_cfg, indent=2) + "\n").encode())
    (WEIGHTS / "SHA256SUMS").write_bytes(
        "".join(f"{digest(WEIGHTS / name)}  {name}\n" for name in ("fields.onnx", "bands.onnx", "config.json")).encode()
    )
    print("Installed calibrated v17 v2 weights + config.json + SHA256SUMS.", flush=True)


if __name__ == "__main__":
    main()
