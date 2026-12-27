"""Build leak-free multi-domain metadata & real-scan caches for v17 v2.

Combines (with strict SHA-256 + 5-bit pHash + layout-ID exclusion firewall):
  1. Real CubiCasa5k high-res scans + SVGs (window_study scan/train: 44 layouts;
     scan/validation: 12 layouts held strictly for validation/calibration).
  2. Real CubiCasa5k structural plans + JSONs (window_study cubi/train: 220;
     cubi/validation: 36; plus resplan train: 220).
  3. Existing v16 real fixture tiles (1,242 real train crops + 800 pack tiles).
  4. Real FloorPlanCAD sheets (v11 catalog-split train: 1,083 drawings).
  5. v14 multiscale CAD + stair + hard-negative sheets (4,800 train sheets).
  6. Existing v17 ResPlan-FP pages (1,248 train / 96 val / 96 test mmap'd).

Zero reserved evaluation images (Public30, Phase2 extra 21, reserved 12
scan/audit layouts, Ant211, fixtures/, regression/) ever enter training.
"""
from collections import Counter
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET

import cv2
import numpy as np

ML = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ML), str(ML / "training")]

from build_unified import CACHE, Index, fingerprints, references
from v17_contract import CLASSES, DOORS, WINDOWS, STAIRS

OUT = CACHE / "v17_v2"
WS = CACHE / "window_study"

SVG_FIXTURES = {
    "Closet": "wardrobe",
    "CoatCloset": "wardrobe",
    "Refrigerator": "fridge",
    "Sink": "sink",
    "RoundSink": "sink",
    "DoubleSink": "sink",
    "DoubleSinkRight": "sink",
    "IntegratedStove": "stove",
    "Toilet": "toilet",
    "Bathtub": "bathtub",
    "ShowerCab": "shower",
    "WashingMachine": "washer_dryer",
}
SVG_ROOMS = {
    "Outdoor": 0,
    "CarPort": 0,
    "Bedroom": 2,
    "LivingRoom": 3,
    "Dining": 3,
    "Bath": 4,
    "Kitchen": 5,
    "Entry": 6,
    "DraughtLobby": 6,
    "Hall": 6,
}
JSON_ROOMS = {
    "OUTDOOR": 0,
    "BEDROOM": 2,
    "LIVING": 3,
    "LIVINGROOM": 3,
    "DINING": 3,
    "BATH": 4,
    "KITCHEN": 5,
    "HALL": 6,
    "ENTRY": 6,
}
V14_MAP = {
    "single": "window_single",
    "recessed": "window_multi",
    "multi_bay": "window_bay",
    "L": "l_shape",
    "U": "u_shape",
}
CAD_CLASSES = (
    "bed", "sofa", "chair", "table", "wardrobe", "washer_dryer",
    "sink", "bathtub", "toilet", "stove", "fridge",
)
FIXED_CLASSES = (
    "wardrobe", "washer_dryer", "sink", "bathtub",
    "toilet", "stove", "fridge", "shower",
)
SCAN_KNOWN = FIXED_CLASSES + DOORS + WINDOWS


def parse_pts(text):
    vals = np.fromstring((text or "").replace(",", " "), sep=" ", dtype=np.float32)
    if vals.size < 6 or vals.size % 2:
        return np.zeros((0, 2), np.float32)
    return vals.reshape(-1, 2)


def rect_to_axis(pts):
    """Return (a, b, thickness, center, length, cos_t, sin_t) from a polygon."""
    rect = cv2.minAreaRect(pts.astype(np.float32))
    (cx, cy), (w, h), deg = rect
    if h > w:
        w, h = h, w
        deg += 90.0
    rad = math.radians(deg)
    c, s = math.cos(rad), math.sin(rad)
    dx, dy = 0.5 * w * c, 0.5 * w * s
    a = np.array([cx - dx, cy - dy], np.float32)
    b = np.array([cx + dx, cy + dy], np.float32)
    return a, b, max(2.0, float(h)), (float(cx), float(cy)), float(w), c, s


def parse_svg(svg_path):
    """Parse exact 1x-pixel CubiCasa SVG walls, rooms, doors, windows, fixtures."""
    root = ET.parse(svg_path).getroot()
    walls = []
    rooms = []
    objects = []
    openings = []

    def visit(node, tx):
        if "transform" in node.attrib:
            m = re.fullmatch(r"matrix\((.*)\)", node.get("transform", "").strip())
            if m:
                a, b, c, d, e, f = map(float, re.split(r"[, ]+", m[1].strip()))
                tx = tx @ np.array([[a, c, e], [b, d, f], [0.0, 0.0, 1.0]])
        cls = node.get("class", "")
        parts = cls.split()
        if parts:
            head = parts[0]
            if head == "Wall":
                p = node.find("./{*}polygon")
                if p is not None and p.get("points"):
                    pts = parse_pts(p.get("points"))
                    if len(pts) >= 3:
                        pts = (pts @ tx[:2, :2].T + tx[:2, 2]).astype(np.float32)
                        a, b, thick, *_ = rect_to_axis(pts)
                        if float(np.linalg.norm(b - a)) >= 3.0:
                            ext = 1 if len(parts) > 1 and parts[1] == "External" else 0
                            walls.append((a, b, thick, ext))
            elif head == "Space":
                p = node.find("./{*}polygon")
                if p is not None and p.get("points"):
                    pts = parse_pts(p.get("points"))
                    if len(pts) >= 3:
                        pts = (pts @ tx[:2, :2].T + tx[:2, 2]).astype(np.float32)
                        rcls = SVG_ROOMS.get(parts[1] if len(parts) > 1 else "", 1)
                        rooms.append((rcls, pts))
            elif head in ("Door", "Window"):
                p = node.find("./{*}polygon")
                if p is not None and p.get("points"):
                    pts = parse_pts(p.get("points"))
                    if len(pts) >= 3:
                        pts = (pts @ tx[:2, :2].T + tx[:2, 2]).astype(np.float32)
                        a, b, thick, (cx, cy), length, c, s = rect_to_axis(pts)
                        if length >= 8.0:
                            if head == "Door":
                                sub = parts[1] if len(parts) > 1 else "Swing"
                                kind = {
                                    "None": "passage",
                                    "Slide": "sliding",
                                    "Zfold": "bifold",
                                    "RollUp": "sliding",
                                }.get(sub, "swing")
                                ch = 1
                            else:
                                kind = "window_single"
                                ch = 2
                            openings.append((ch, a, b, thick))
                            # Keep class orientation aligned with horizontal span in v17 contract.
                            objects.append([
                                CLASSES.index(kind) + 1,
                                cx, cy, length, thick, c, s,
                                0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
                            ])
            elif head == "FixedFurniture" and parts[-1] in SVG_FIXTURES:
                poly = node.find("./{*}g[@class='BoundaryPolygon']/{*}polygon")
                if poly is not None and poly.get("points"):
                    pts = parse_pts(poly.get("points"))
                    if len(pts) >= 3:
                        pts = (pts @ tx[:2, :2].T + tx[:2, 2]).astype(np.float32)
                        lo, hi = pts.min(0), pts.max(0)
                        w, h = float(hi[0] - lo[0]), float(hi[1] - lo[1])
                        if min(w, h) >= 8.0:
                            kind = SVG_FIXTURES[parts[-1]]
                            objects.append([
                                CLASSES.index(kind) + 1,
                                float((lo[0] + hi[0]) * 0.5),
                                float((lo[1] + hi[1]) * 0.5),
                                w, h, 1.0, 0.0,
                                0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
                            ])
        for child in node:
            visit(child, tx)

    visit(root, np.eye(3))
    return walls, rooms, openings, objects


def rasterize_fields(walls, rooms, openings, shape_hw, scale_to_stride4=0.25):
    """Build v17 uint8 dense fields (7, gh, gw) matching pages17.py exactly."""
    h, w = shape_hw
    gh, gw = max(1, round(h * scale_to_stride4)), max(1, round(w * scale_to_stride4))
    target = np.zeros((7, gh, gw), np.uint8)
    f = scale_to_stride4

    for rcls, pts in rooms:
        p = np.rint(pts * f).astype(np.int32)
        if len(p) >= 3:
            cv2.fillPoly(target[4], [p], int(rcls))

    endpoints = []
    segs = []
    for a, b, thick, ext in walls:
        u = np.rint(np.asarray(a) * f).astype(np.int32)
        v = np.rint(np.asarray(b) * f).astype(np.int32)
        if np.array_equal(u, v):
            continue
        dx, dy = float(b[0] - a[0]), float(b[1] - a[1])
        theta = math.atan2(dy, dx) % math.pi
        ang_q = int(round(theta * 254.0 / math.pi)) % 255
        tw = int(np.clip(round(thick * f * 4.0), 2, 30))
        cv2.line(target[0], tuple(u), tuple(v), 1, 2)
        cv2.line(target[1], tuple(u), tuple(v), ang_q, 2)
        cv2.line(target[2], tuple(u), tuple(v), tw, 2)
        if ext:
            cv2.line(target[5], tuple(u), tuple(v), 1, 2)
        segs.append((u.astype(np.float32), v.astype(np.float32)))
        endpoints.extend((u.astype(np.float32), v.astype(np.float32)))

    # Cluster nearby wall endpoints into shared junction vertices for L/T/X/end labels.
    if endpoints:
        clusters = []
        centers = []
        tol = 3.0
        for pt in endpoints:
            best = -1
            best_d = tol
            for idx, ctr in enumerate(centers):
                d = float(np.linalg.norm(pt - ctr))
                if d <= best_d:
                    best, best_d = idx, d
            if best >= 0:
                clusters[best].append(pt)
                centers[best] = np.mean(clusters[best], axis=0)
            else:
                clusters.append([pt])
                centers.append(pt.copy())
        dirs = [[] for _ in clusters]
        for u, v in segs:
            for p, o in ((u, v), (v, u)):
                dists = [float(np.linalg.norm(p - c)) for c in centers]
                j = int(np.argmin(dists))
                if dists[j] <= tol:
                    vec = o - p
                    n = float(np.linalg.norm(vec))
                    if n > 0.5:
                        dirs[j].append(vec / n)
        for c, dv in zip(centers, dirs):
            if len(dv) == 2 and float(np.dot(dv[0], dv[1])) < -0.94:
                continue
            code = {1: 4, 2: 1, 3: 2}.get(len(dv), 3 if len(dv) >= 4 else 0)
            if code:
                cv2.circle(target[3], (int(round(c[0])), int(round(c[1]))), 1, code, -1)

    for ch, a, b, _thick in openings:
        u = np.rint(np.asarray(a) * f).astype(np.int32)
        v = np.rint(np.asarray(b) * f).astype(np.int32)
        cv2.line(target[6], tuple(u), tuple(v), int(ch), 2)
    return target


def build_firewall():
    """Exclude Public30, extra21, reserved 12 scan/audit, fixtures, regression, and val/test splits."""
    index = Index()
    refs = 0
    for key, _path, (dig, hs) in references():
        index.add(key, dig, hs, reference=True)
        refs += 1
    p30 = set(json.loads((WS / "public30/keys.json").read_bytes()))
    p30_base = {k.split(".")[0] for k in p30}
    cases = json.loads((WS / "cases.json").read_bytes())
    reserved_ids = set(p30_base)
    for row in cases:
        if row["split"] in ("audit", "validation"):
            uid = row["label"]
            reserved_ids.add(uid)
            p = WS / (row["key"] + ".png")
            if p.is_file():
                im = cv2.imread(str(p))
                if im is not None:
                    dig, hs = fingerprints(im)
                    index.add(row["key"], dig, hs, reference=True)
    # Also explicitly block v11 val/test pixels
    cat = json.loads((CACHE / "v11/catalog-split.json").read_bytes())
    for sp in ("validation", "test"):
        for r in cat[sp]:
            p = CACHE / r["path"]
            if p.is_file():
                im = cv2.imread(str(p))
                if im is not None:
                    dig, hs = fingerprints(im)
                    index.add("cad_hold_" + p.stem, dig, hs, reference=True)
    return index, reserved_ids, refs, cases, cat


def save_real_scans(cases, index, reserved_ids):
    """Store 44 train + 12 val full-res CubiCasa scans with exact parsed SVG labels."""
    scan_dir = OUT / "real_scans"
    scan_dir.mkdir(parents=True, exist_ok=True)
    manifest = {"train": [], "validation": []}
    counts = {"train": Counter(), "validation": Counter()}
    for split in ("train", "validation"):
        rows = [r for r in cases if r["source"] == "scan" and r["split"] == split]
        for row in rows:
            uid = row["label"]
            if split == "train" and uid in reserved_ids:
                raise ValueError("Leak in scan train: " + uid)
            img_path = WS / (row["key"] + ".png")
            svg_path = WS / (uid + ".svg")
            if not img_path.is_file() or not svg_path.is_file():
                raise FileNotFoundError(f"Missing {img_path} or {svg_path}")
            bgr = cv2.imread(str(img_path))
            if split == "train":
                dig, hs = fingerprints(bgr)
                if not index.add("scan_train_" + uid, dig, hs):
                    raise ValueError("Duplicate/reserved scan pixel: " + uid)
            gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
            walls, rooms, openings, objects = parse_svg(svg_path)
            wall_arr = np.array(
                [[w[0][0], w[0][1], w[1][0], w[1][1], w[2], w[3]] for w in walls],
                dtype=np.float32,
            ).reshape(-1, 6)
            open_arr = np.array(
                [[o[0], o[1][0], o[1][1], o[2][0], o[2][1], o[3]] for o in openings],
                dtype=np.float32,
            ).reshape(-1, 6)
            obj_arr = np.array(objects, dtype=np.float32).reshape(-1, 13)
            # Store rooms as compact pickle-free object offsets + flat points.
            r_cls = np.array([r[0] for r in rooms], dtype=np.int16)
            r_lens = np.array([len(r[1]) for r in rooms], dtype=np.int32)
            r_pts = (
                np.vstack([r[1] for r in rooms]).astype(np.float32)
                if rooms else np.zeros((0, 2), np.float32)
            )
            dst = scan_dir / f"{uid}.npz"
            np.savez_compressed(
                dst,
                gray=gray,
                walls=wall_arr,
                openings=open_arr,
                objects=obj_arr,
                room_cls=r_cls,
                room_lens=r_lens,
                room_pts=r_pts,
            )
            manifest[split].append({
                "uid": uid,
                "npz": dst.relative_to(OUT).as_posix(),
                "h": int(gray.shape[0]),
                "w": int(gray.shape[1]),
                "n_walls": int(len(wall_arr)),
                "n_openings": int(len(open_arr)),
                "n_objects": int(len(obj_arr)),
            })
            for o in objects:
                counts[split][CLASSES[int(o[0]) - 1]] += 1
    return manifest, {k: dict(v) for k, v in counts.items()}


def save_json_struct(cases, index, reserved_ids):
    """Build 512x512 dense field arrays for 220 CubiCasa + 220 ResPlan train JSONs."""
    imgs, flds, srcs = [], [], []
    kept = Counter()
    for src in ("cubi", "res"):
        for row in cases:
            if row["source"] != src or row["split"] != "train":
                continue
            uid = row["label"]
            if uid in reserved_ids:
                raise ValueError("Leak in json train: " + uid)
            p_img = WS / (row["key"] + ".png")
            p_js = WS / (row["key"] + ".json")
            if not p_img.is_file() or not p_js.is_file():
                continue
            bgr = cv2.imread(str(p_img))
            if bgr is None:
                continue
            # Check pixel dedup only against references (44 scan train IDs overlap cubi train at lower res).
            dig, hs = fingerprints(bgr)
            if not index.add(f"json_{src}_{uid}", dig, hs):
                continue
            gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
            h, w = gray.shape
            js = json.loads(p_js.read_bytes())
            frame = float(js["meta"]["frame"])
            # Verified exact top-left scaling: scale_img = max(h, w) / frame.
            scale = 512.0 / frame
            pad_scale = 512.0 / max(h, w)
            nw, nh = max(1, round(w * pad_scale)), max(1, round(h * pad_scale))
            canvas = np.full((512, 512), 255, np.uint8)
            canvas[:nh, :nw] = cv2.resize(gray, (nw, nh), interpolation=cv2.INTER_CUBIC)
            walls, rooms, openings = [], [], []
            for r in js.get("rooms", []):
                pts = np.asarray(r.get("polygon", []), np.float32) * scale
                if len(pts) >= 3:
                    rooms.append((JSON_ROOMS.get(r.get("label", "").upper(), 1), pts))
            for wl in js.get("walls", []):
                a = np.asarray(wl["start"], np.float32) * scale
                b = np.asarray(wl["end"], np.float32) * scale
                thick = float(wl.get("thickness", 6.0)) * scale
                ext = 1 if wl.get("type") == "exterior" else 0
                walls.append((a, b, thick, ext))
                d = b - a
                ln = float(np.linalg.norm(d))
                if ln > 1.0:
                    u = d / ln
                    for op in wl.get("openings", []):
                        c = np.asarray(op["center"], np.float32) * scale
                        ow = float(op.get("width", 20.0)) * scale
                        ch = 2 if op.get("type") == "window" else 1
                        openings.append((ch, c - 0.5 * ow * u, c + 0.5 * ow * u, thick))
            fld = rasterize_fields(walls, rooms, openings, (512, 512), 0.25)
            imgs.append(canvas)
            flds.append(fld)
            srcs.append(0 if src == "cubi" else 1)
            kept[src] += 1
    np.save(OUT / "struct_images.npy", np.asarray(imgs, np.uint8))
    np.save(OUT / "struct_fields.npy", np.asarray(flds, np.uint8))
    np.save(OUT / "struct_src.npy", np.asarray(srcs, np.uint8))
    return dict(kept)


def verify_v16_tiles(reserved_ids):
    """Verify v16/tiles.json only uses scan/train or procedural pack tiles."""
    meta = json.loads((CACHE / "v16/tiles.json").read_bytes())
    allowed_indices = []
    class_counts = Counter()
    for i, row in enumerate(meta["tiles"]):
        grp = row["group"]
        if grp != "pack" and grp in reserved_ids:
            raise ValueError("Leak in v16 tiles: " + grp)
        allowed_indices.append(i)
        for o in row["objects"]:
            if o["kind"] in FIXED_CLASSES and not o.get("negative"):
                class_counts[o["kind"]] += 1
    # Also note rare-class indices for balanced sampling.
    rare_idx = [
        i for i in allowed_indices
        if any(o["kind"] in ("bathtub", "washer_dryer", "stove", "fridge", "toilet", "shower")
               and not o.get("negative") for o in meta["tiles"][i]["objects"])
    ]
    real_idx = [i for i in allowed_indices if meta["tiles"][i]["group"] != "pack"]
    pack_idx = [i for i in allowed_indices if meta["tiles"][i]["group"] == "pack"]
    return {
        "real_count": len(real_idx),
        "pack_count": len(pack_idx),
        "rare_count": len(rare_idx),
        "classes": dict(class_counts),
        "real_indices": real_idx,
        "pack_indices": pack_idx,
        "rare_indices": rare_idx,
    }


def verify_cad_train(cat, index):
    """Verify FloorPlanCAD train split has zero overlap with reserved eval sets."""
    kept = []
    cls_counts = Counter()
    for r in cat["train"]:
        p = CACHE / r["path"]
        if not p.is_file():
            continue
        im = cv2.imread(str(p))
        if im is None:
            continue
        ih, iw = im.shape[:2]
        dig, hs = fingerprints(im)
        if not index.add("cad_" + p.stem, dig, hs):
            continue
        raw = []
        for name, x, y, bw, bh in r.get("boxes", []):
            if name not in CAD_CLASSES:
                continue
            x1, y1 = max(0.0, float(x)) * iw, max(0.0, float(y)) * ih
            x2, y2 = min(1.0, float(x + bw)) * iw, min(1.0, float(y + bh)) * ih
            ww, hh = x2 - x1, y2 - y1
            if min(ww, hh) >= 6.0:
                raw.append((name, 0.5 * (x1 + x2), 0.5 * (y1 + y2), ww, hh))
        # Deduplicate duplicate overlapping CAD annotations of the same class.
        dedup = []
        for item in sorted(raw, key=lambda b: -(b[3] * b[4])):
            name, cx, cy, ww, hh = item
            dup = False
            for on, ocx, ocy, oww, ohh in dedup:
                if on != name:
                    continue
                ix = max(0.0, min(cx + ww / 2, ocx + oww / 2) - max(cx - ww / 2, ocx - oww / 2))
                iy = max(0.0, min(cy + hh / 2, ocy + ohh / 2) - max(cy - hh / 2, ocy - ohh / 2))
                inter = ix * iy
                union = ww * hh + oww * ohh - inter
                if union > 0 and inter / union > 0.72:
                    dup = True
                    break
            if not dup:
                dedup.append(item)
        boxes = [[CLASSES.index(n) + 1, cx, cy, ww, hh] for n, cx, cy, ww, hh in dedup]
        for n, *_ in dedup:
            cls_counts[n] += 1
        if boxes:
            kept.append({"path": r["path"], "w": iw, "h": ih, "boxes": boxes})
    (OUT / "cad_train.json").write_text(json.dumps(kept))
    return {"sheets": len(kept), "classes": dict(cls_counts)}


def index_v14_train():
    """Index v14 multiscale CAD + stair + hard-negative sheets (train split only)."""
    src = CACHE / "v14/multiscale/sheets/train.jsonl"
    rows = []
    cls_counts = Counter()
    with src.open("r", encoding="utf8") as fp:
        for line in fp:
            r = json.loads(line)
            objs = []
            for o in r["objects"]:
                if o.get("negative"):
                    continue
                k = V14_MAP.get(o["kind"], o["kind"])
                if k not in CLASSES:
                    continue
                pts = np.asarray(o["polygon"], np.float32)
                (cx, cy), (w, h), deg = cv2.minAreaRect(pts)
                ang = float(o.get("angle", deg))
                if k in STAIRS and "up" in o and len(o["up"]) == 2:
                    up = np.asarray(o["up"], np.float32)
                    span = max(1.0, float(max(w, h)))
                    ends = ((up - [cx, cy]) / span).flatten().tolist()
                else:
                    ends = [0.0, 0.0, 0.0, 0.0]
                rad = math.radians(ang)
                # Ensure w aligns along ang if axis-aligned polygon
                if ang % 180 == 90:
                    ww = float(pts[:, 1].max() - pts[:, 1].min())
                    hh = float(pts[:, 0].max() - pts[:, 0].min())
                else:
                    ww = float(pts[:, 0].max() - pts[:, 0].min())
                    hh = float(pts[:, 1].max() - pts[:, 1].min())
                objs.append([
                    CLASSES.index(k) + 1,
                    float(pts[:, 0].mean()),
                    float(pts[:, 1].mean()),
                    max(4.0, ww),
                    max(4.0, hh),
                    math.cos(rad),
                    math.sin(rad),
                    *ends,
                    0.0,
                    0.0,
                ])
                cls_counts[k] += 1
            rows.append({"group": r["group"], "objects": objs})
    (OUT / "v14_train.json").write_text(json.dumps(rows))
    return {"sheets": len(rows), "classes": dict(cls_counts)}


def main():
    cv2.setNumThreads(1)
    OUT.mkdir(parents=True, exist_ok=True)
    index, reserved_ids, refs, cases, cat = build_firewall()
    print(f"Firewall active: {refs} reference images, {len(reserved_ids)} reserved IDs", flush=True)

    scans, scan_counts = save_real_scans(cases, index, reserved_ids)
    print(f"Real scans: train={len(scans['train'])}, val={len(scans['validation'])}", flush=True)
    print("  train fixture/opening counts:", scan_counts["train"], flush=True)

    struct_counts = save_json_struct(cases, index, reserved_ids)
    print("JSON structural plans:", struct_counts, flush=True)

    tiles_info = verify_v16_tiles(reserved_ids)
    (OUT / "tiles_meta.json").write_text(json.dumps(tiles_info))
    print(
        f"v16 tiles: real={tiles_info['real_count']}, pack={tiles_info['pack_count']}, "
        f"rare={tiles_info['rare_count']}",
        flush=True,
    )

    cad_info = verify_cad_train(cat, index)
    print(f"FloorPlanCAD train: {cad_info['sheets']} sheets", flush=True)
    print("  CAD classes:", cad_info["classes"], flush=True)

    v14_info = index_v14_train()
    print(f"v14 train: {v14_info['sheets']} sheets", flush=True)

    summary = {
        "firewall_refs": refs,
        "reserved_ids_count": len(reserved_ids),
        "real_scans": scans,
        "real_scan_counts": scan_counts,
        "struct_json_counts": struct_counts,
        "v16_tiles": {k: v for k, v in tiles_info.items() if not k.endswith("_indices")},
        "cad_train": cad_info,
        "v14_train": {"sheets": v14_info["sheets"], "classes": v14_info["classes"]},
    }
    (OUT / "manifest.json").write_text(json.dumps(summary, indent=2))
    print("Saved manifest to", OUT / "manifest.json", flush=True)


if __name__ == "__main__":
    main()
