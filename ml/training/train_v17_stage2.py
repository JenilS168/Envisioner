"""Stage-2 focused fine-tune of FieldsV2 (from fields_v2.pt) to close remaining gaps.

Key fixes vs Stage 1:
  1. Canonical axis-aligned furniture boxes (w <-> h swapped on 90 deg rotations,
     keeping (cos, sin) = (1, 0)) so aspect ratios stay razor sharp instead of
     collapsing to squares via near-zero orientation noise.
  2. Rebalanced multi-domain batching: 4/12 FloorPlanCAD (with random 1px stroke
     thickness jitter + rare-class oversampling), 3/12 real CubiCasa5k scans,
     2/12 v16/pack tiles, 1/12 JSON structural plans, 1/12 v14, 1/12 v17 ResPlan.
  3. Mild class weights boosting door/window recall, rare fixtures (washer_dryer,
     bathtub, fridge, stove, toilet), and CAD seating (chair, sofa) against
     wardrobe over-prediction.
  4. Joint validation tracking across real CubiCasa5k scan/validation (12 layouts)
     AND real FloorPlanCAD validation (60 sheets, never touching Ant211 or audit).
"""
from collections import defaultdict
from hashlib import sha256
import json
import math
from pathlib import Path
import random
import sys
import time

import cv2
import numpy as np
import torch
from torch.nn import functional as F

ML = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ML), str(ML / "training")]

from build_v17_v2 import CACHE, OUT, CAD_CLASSES, FIXED_CLASSES, SCAN_KNOWN
from train_v17_v2 import (
    FieldsV2, Corpus, norm_ink, jitter_ink, pack_objs, focal_logits, soft_dice,
    digest, MASK_ALL, MASK_FIXED, MASK_SCAN, MASK_CAD, MASK_NONE, MAX_OBJ,
)
from v17_contract import CLASSES, STRUCT, OBJECT, STAIRS, DOORS, WINDOWS

START_CKPT = OUT / "fields_v2.pt"
OUT_CKPT = OUT / "fields_v2_s2.pt"
OUT_ONNX = OUT / "fields_v2.onnx"

CLASS_IDX = {c: i for i, c in enumerate(CLASSES)}
FURN_SET = set(CLASSES) - set(DOORS) - set(WINDOWS) - set(STAIRS)

# Per-class loss boost (mild, focused on under-recalled real classes).
CLASS_WEIGHTS = np.ones(len(CLASSES), np.float32)
for k, wt in (
    ("chair", 1.7),
    ("sofa", 1.6),
    ("washer_dryer", 2.0),
    ("bathtub", 2.0),
    ("fridge", 1.45),
    ("stove", 1.45),
    ("toilet", 1.35),
    ("sink", 1.25),
    ("window_single", 1.5),
    ("swing", 1.3),
    ("wardrobe", 0.95),
):
    CLASS_WEIGHTS[CLASS_IDX[k]] = wt

RARE_CAD_CLASSES = {"chair", "sofa", "washer_dryer", "bathtub", "toilet", "stove", "fridge"}


def transform_canonical(ink, fld, objs, rng):
    """D4 augmentation keeping FURNITURE canonical ((cos,sin)=(1,0), swap w<->h on 90 deg)."""
    h, w = ink.shape
    is_furn = np.array([CLASSES[int(r[0]) - 1] in FURN_SET if r[0] > 0 else False for r in objs], bool) if len(objs) else np.zeros(0, bool)

    if rng.random() < 0.5:
        ink = ink[:, ::-1].copy()
        if fld is not None:
            fld = fld[:, :, ::-1].copy()
            ang = fld[1].astype(np.float32) * (math.pi / 254.0)
            valid_a = fld[0] > 0
            ang = (math.pi - ang) % math.pi
            fld[1] = np.where(valid_a, np.rint(ang * 254.0 / math.pi), fld[1]).astype(np.uint8)
        if len(objs):
            objs = objs.copy()
            objs[:, 1] = (w - 1) - objs[:, 1]
            # Only flip orientation vector for oriented objects (doors/windows/stairs).
            ori = ~is_furn
            objs[ori, 5] = -objs[ori, 5]
            objs[ori, 7] = -objs[ori, 7]
            objs[ori, 9] = -objs[ori, 9]
            objs[is_furn, 5] = 1.0
            objs[is_furn, 6] = 0.0

    if rng.random() < 0.5:
        ink = ink[::-1, :].copy()
        if fld is not None:
            fld = fld[:, ::-1, :].copy()
            ang = fld[1].astype(np.float32) * (math.pi / 254.0)
            valid_a = fld[0] > 0
            ang = (math.pi - ang) % math.pi
            fld[1] = np.where(valid_a, np.rint(ang * 254.0 / math.pi), fld[1]).astype(np.uint8)
        if len(objs):
            objs = objs.copy()
            objs[:, 2] = (h - 1) - objs[:, 2]
            ori = ~is_furn
            objs[ori, 6] = -objs[ori, 6]
            objs[ori, 8] = -objs[ori, 8]
            objs[ori, 10] = -objs[ori, 10]
            objs[is_furn, 5] = 1.0
            objs[is_furn, 6] = 0.0

    if h == w:
        k = rng.randrange(4)
        for _ in range(k):
            ink = np.rot90(ink, -1).copy()
            if fld is not None:
                fld = np.rot90(fld, -1, axes=(1, 2)).copy()
                ang = fld[1].astype(np.float32) * (math.pi / 254.0)
                valid_a = fld[0] > 0
                ang = (ang + math.pi * 0.5) % math.pi
                fld[1] = np.where(valid_a, np.rint(ang * 254.0 / math.pi), fld[1]).astype(np.uint8)
            if len(objs):
                objs = objs.copy()
                nx = (h - 1) - objs[:, 2]
                ny = objs[:, 1].copy()
                objs[:, 1], objs[:, 2] = nx, ny
                # Canonicalize furniture: swap w <-> h and keep (cos, sin) = (1, 0)!
                if is_furn.any():
                    ow = objs[is_furn, 3].copy()
                    oh = objs[is_furn, 4].copy()
                    objs[is_furn, 3] = oh
                    objs[is_furn, 4] = ow
                    objs[is_furn, 5] = 1.0
                    objs[is_furn, 6] = 0.0
                ori = ~is_furn
                if ori.any():
                    nc, ns = -objs[ori, 6], objs[ori, 5].copy()
                    objs[ori, 5], objs[ori, 6] = nc, ns
                    t1x, t1y = -objs[ori, 8], objs[ori, 7].copy()
                    t2x, t2y = -objs[ori, 10], objs[ori, 9].copy()
                    objs[ori, 7], objs[ori, 8], objs[ori, 9], objs[ori, 10] = t1x, t1y, t2x, t2y
    return ink, fld, objs


def thicken_ink(ink, rng):
    """Bridge thin 1px CAD hairlines to match thicker architectural plots like Ant211."""
    r = rng.random()
    if r < 0.28:
        k = rng.choice((2, 3))
        ink = cv2.dilate(ink, np.ones((k, k), np.uint8))
    elif r < 0.36:
        ink = cv2.GaussianBlur(ink, (3, 3), 0.7)
    return ink


class Stage2Corpus(Corpus):
    def __init__(self):
        super().__init__()
        rare_ids = {CLASS_IDX[c] + 1 for c in RARE_CAD_CLASSES}
        self.cad_rare = [r for r in self.cad_rows if any(int(b[0]) in rare_ids for b in r["boxes"])]
        cat_val = json.loads((CACHE / "v11/catalog-split.json").read_bytes())["validation"]
        self.cad_val = []
        for row in cat_val[:60]:
            p = CACHE / row["path"]
            gray = cv2.imread(str(p), cv2.IMREAD_GRAYSCALE)
            if gray is None:
                continue
            if gray.mean() < 115:
                gray = 255 - gray
            ih, iw = gray.shape
            boxes = []
            for name, x, y, bw, bh in row["boxes"]:
                if name not in CAD_CLASSES:
                    continue
                x1, y1 = max(0.0, float(x)) * iw, max(0.0, float(y)) * ih
                x2, y2 = min(1.0, float(x + bw)) * iw, min(1.0, float(y + bh)) * ih
                if min(x2 - x1, y2 - y1) >= 6.0:
                    boxes.append([CLASS_IDX[name] + 1, 0.5 * (x1 + x2), 0.5 * (y1 + y2), x2 - x1, y2 - y1])
            if boxes:
                self.cad_val.append((gray, boxes))
        print(f"Stage2Corpus: cad_all={len(self.cad_rows)} cad_rare={len(self.cad_rare)} cad_val={len(self.cad_val)}", flush=True)

    def sample_cad_s2(self, side, rng):
        pool = self.cad_rare if (rng.random() < 0.65 and self.cad_rare) else self.cad_rows
        row = pool[rng.randrange(len(pool))]
        gray = cv2.imread(str(CACHE / row["path"]), cv2.IMREAD_GRAYSCALE)
        ih, iw = gray.shape
        sc = (side / max(ih, iw)) * rng.uniform(0.72, 1.38)
        nw, nh = max(32, round(iw * sc)), max(32, round(ih * sc))
        resized = cv2.resize(gray, (nw, nh), interpolation=cv2.INTER_AREA if sc < 1.0 else cv2.INTER_LINEAR)
        bg = int(np.median(gray[:10, :10]))
        canvas = np.full((side, side), bg, np.uint8)
        if nw <= side and nh <= side:
            ox = rng.randint(0, side - nw)
            oy = rng.randint(0, side - nh)
            canvas[oy:oy + nh, ox:ox + nw] = resized
            sx, sy = ox, oy
        else:
            ox = rng.randint(0, max(0, nw - side)) if nw > side else 0
            oy = rng.randint(0, max(0, nh - side)) if nh > side else 0
            cw, ch = min(side, nw), min(side, nh)
            dx = rng.randint(0, side - cw)
            dy = rng.randint(0, side - ch)
            canvas[dy:dy + ch, dx:dx + cw] = resized[oy:oy + ch, ox:ox + cw]
            sx, sy = dx - ox, dy - oy
        objs = []
        for cls_1, cx, cy, bw, bh in row["boxes"]:
            ncx, ncy = cx * sc + sx, cy * sc + sy
            nw_b, nh_b = bw * sc, bh * sc
            if 2 < ncx < side - 2 and 2 < ncy < side - 2 and min(nw_b, nh_b) >= 6.0:
                objs.append([cls_1, ncx, ncy, nw_b, nh_b, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0])
        obj_arr = np.asarray(objs, np.float32).reshape(-1, 13)
        ink = norm_ink(canvas)
        ink = thicken_ink(ink, rng)
        ink, _, obj_arr = transform_canonical(ink, None, obj_arr, rng)
        ink = jitter_ink(ink, rng)
        return ink, np.zeros((7, side // 4, side // 4), np.uint8), pack_objs(obj_arr, side), 0.0, MASK_CAD, 0.0

    def sample_scan_canon(self, scan, side, rng, overview_prob=0.35):
        gray = scan["gray"]
        ih, iw = gray.shape
        if rng.random() < overview_prob:
            pad = rng.randint(4, 32)
            sc = (side - 2 * pad) / max(ih, iw) * rng.uniform(0.86, 1.0)
            nw, nh = max(1, round(iw * sc)), max(1, round(ih * sc))
            ox = rng.randint(0, max(0, side - nw))
            oy = rng.randint(0, max(0, side - nh))
            canvas = np.full((side, side), 255, np.uint8)
            interp = cv2.INTER_AREA if sc < 1.0 else cv2.INTER_LINEAR
            canvas[oy:oy + nh, ox:ox + nw] = cv2.resize(gray, (nw, nh), interpolation=interp)
            walls = [(a * sc + [ox, oy], b * sc + [ox, oy], t * sc, e) for a, b, t, e in scan["walls"]]
            rooms = [(rc, pts * sc + [ox, oy]) for rc, pts in scan["rooms"]]
            opens = [(ch, a * sc + [ox, oy], b * sc + [ox, oy], t * sc) for ch, a, b, t in scan["openings"]]
            objs = scan["objects"].copy()
            if len(objs):
                objs[:, 1:5] *= sc
                objs[:, 1] += ox
                objs[:, 2] += oy
        else:
            sc = rng.uniform(0.68, 1.32)
            crop_w = max(64, round(side / sc))
            crop_h = max(64, round(side / sc))
            if len(scan["objects"]) and rng.random() < 0.78:
                pick = scan["objects"][rng.randrange(len(scan["objects"]))]
                x0 = int(round(pick[1] - rng.uniform(0.18, 0.82) * crop_w))
                y0 = int(round(pick[2] - rng.uniform(0.18, 0.82) * crop_h))
                x0 = max(-32, min(iw - 64, x0))
                y0 = max(-32, min(ih - 64, y0))
            else:
                x0 = rng.randint(0, max(0, iw - crop_w))
                y0 = rng.randint(0, max(0, ih - crop_h))
            canvas = np.full((side, side), 255, np.uint8)
            sx0, sy0 = max(0, x0), max(0, y0)
            sx1, sy1 = min(iw, x0 + crop_w), min(ih, y0 + crop_h)
            if sx1 > sx0 and sy1 > sy0:
                sub = gray[sy0:sy1, sx0:sx1]
                dx0, dy0 = round((sx0 - x0) * sc), round((sy0 - y0) * sc)
                dw = max(1, min(side - dx0, round((sx1 - sx0) * sc)))
                dh = max(1, min(side - dy0, round((sy1 - sy0) * sc)))
                interp = cv2.INTER_AREA if sc < 1.0 else cv2.INTER_LINEAR
                canvas[dy0:dy0 + dh, dx0:dx0 + dw] = cv2.resize(sub, (dw, dh), interpolation=interp)
            shift = np.array([x0, y0], np.float32)
            walls = [((a - shift) * sc, (b - shift) * sc, t * sc, e) for a, b, t, e in scan["walls"]]
            rooms = [(rc, (pts - shift) * sc) for rc, pts in scan["rooms"]]
            opens = [(ch, (a - shift) * sc, (b - shift) * sc, t * sc) for ch, a, b, t in scan["openings"]]
            objs = scan["objects"].copy()
            if len(objs):
                objs[:, 1] = (objs[:, 1] - x0) * sc
                objs[:, 2] = (objs[:, 2] - y0) * sc
                objs[:, 3:5] *= sc
        from build_v17_v2 import rasterize_fields
        fld = rasterize_fields(walls, rooms, opens, (side, side), 0.25)
        ink = norm_ink(canvas)
        ink, fld, objs = transform_canonical(ink, fld, objs, rng)
        ink = jitter_ink(ink, rng)
        return ink, fld, pack_objs(objs, side), 1.0, MASK_SCAN, 1.0

    def sample_v16_canon(self, side, rng, pack=False):
        if pack:
            idx = self.tiles_meta["pack_indices"][rng.randrange(len(self.tiles_meta["pack_indices"]))]
        elif rng.random() < 0.65 and self.rare_real_indices:
            idx = self.rare_real_indices[rng.randrange(len(self.rare_real_indices))]
        else:
            idx = self.tiles_meta["real_indices"][rng.randrange(len(self.tiles_meta["real_indices"]))]
        gray = np.array(self.tiles_arr[idx])
        row = self.tiles_json[idx]
        sc = rng.uniform(0.95, min(1.9, side / 320.0))
        nw, nh = max(32, round(320 * sc)), max(32, round(320 * sc))
        ox = rng.randint(0, max(0, side - nw))
        oy = rng.randint(0, max(0, side - nh))
        canvas = np.full((side, side), 255, np.uint8)
        resized = cv2.resize(gray, (nw, nh), interpolation=cv2.INTER_LINEAR)
        cx1, cy1 = min(side, ox + nw), min(side, oy + nh)
        canvas[oy:cy1, ox:cx1] = resized[:cy1 - oy, :cx1 - ox]
        objs = []
        for o in row["objects"]:
            k = o["kind"]
            if o.get("negative") or k not in FIXED_CLASSES:
                continue
            pts = np.asarray(o["polygon"], np.float32) * sc + [ox, oy]
            lo, hi = pts.min(0), pts.max(0)
            w, h = float(hi[0] - lo[0]), float(hi[1] - lo[1])
            if min(w, h) >= 6.0:
                objs.append([CLASS_IDX[k] + 1, float((lo[0] + hi[0]) * 0.5), float((lo[1] + hi[1]) * 0.5),
                             w, h, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0])
        obj_arr = np.asarray(objs, np.float32).reshape(-1, 13)
        ink = norm_ink(canvas)
        ink, _, obj_arr = transform_canonical(ink, None, obj_arr, rng)
        ink = jitter_ink(ink, rng)
        return ink, np.zeros((7, side // 4, side // 4), np.uint8), pack_objs(obj_arr, side), 0.0, MASK_FIXED, 0.0

    def make_batch(self, side, rng):
        items = [
            # 4/12 real FloorPlanCAD (boosts Ant211 + chair/sofa/washer_dryer/bathtub!)
            self.sample_cad_s2(side, rng),
            self.sample_cad_s2(side, rng),
            self.sample_cad_s2(side, rng),
            self.sample_cad_s2(side, rng),
            # 3/12 real CubiCasa5k scans (canonical boxes + doors/windows/walls!)
            self.sample_scan_canon(self.scans_train[rng.randrange(len(self.scans_train))], side, rng, 0.35),
            self.sample_scan_canon(self.scans_train[rng.randrange(len(self.scans_train))], side, rng, 0.35),
            self.sample_scan_canon(self.scans_train[rng.randrange(len(self.scans_train))], side, rng, 0.55),
            # 2/12 v16 real/pack tiles
            self.sample_v16_canon(side, rng, pack=False),
            self.sample_v16_canon(side, rng, pack=True),
            # 1/12 JSON structural plans + 1/12 v14 + 1/12 v17 ResPlan
            self.sample_json_struct(side, rng),
            self.sample_v14(side, rng),
            self.sample_v17(side, rng),
        ]
        x = np.stack([it[0] for it in items])[:, None]
        t = np.stack([it[1] for it in items])
        o = np.stack([it[2] for it in items])
        gm = np.array([it[3] for it in items], np.float32)
        cm = np.stack([it[4] for it in items])
        full = np.array([it[5] for it in items], np.float32)
        return (
            torch.from_numpy(x),
            torch.from_numpy(t),
            torch.from_numpy(o),
            torch.from_numpy(gm),
            torch.from_numpy(cm),
            torch.from_numpy(full),
        )


def compute_loss_s2(y, t, objects, geo_mask, cls_mask, is_full, cls_weights_t):
    geo, head = (p.float() for p in y)
    n, _, h, b = head.shape
    dev = head.device

    gm = geo_mask > 0.5
    if gm.any():
        gg, tt = geo[gm], t[gm]
        wall, ang, width, node, room, ext, op = tt.unbind(1)
        w = wall.float()
        orient = ang.float() * (2.0 * math.pi / 254.0)
        vec = torch.stack((orient.cos(), orient.sin(), (width.float() / 12.0).clamp_max(3.0)), 1)
        shape = ((gg[:, 1:4] - vec).abs() * w[:, None]).sum() / w.sum().clamp_min(1.0)
        nodes = (node[:, None] == torch.arange(1, 5, device=dev)[None, :, None, None]).float()
        ports = (op[:, None] == torch.arange(1, 3, device=dev)[None, :, None, None]).float()
        # Extra emphasis on doors & windows dense fields (channels 16:18).
        structure = (
            2.2 * focal_logits(gg[:, 0], w)
            + 1.1 * soft_dice(gg[:, 0], w)
            + 0.5 * shape
            + focal_logits(gg[:, 4:8], nodes)
            + 0.25 * F.cross_entropy(gg[:, 8:15], room.long(), ignore_index=255)
            + 0.5 * focal_logits(gg[:, 15], ext.float())
            + 1.6 * focal_logits(gg[:, 16:18], ports)
            + 0.8 * soft_dice(gg[:, 16:18], ports)
        )
    else:
        structure = head.sum() * 0.0

    om = cls_mask.sum(1) > 0
    if not om.any():
        return structure
    hd, ob, cm, fl = head[om], objects[om], cls_mask[om], is_full[om] > 0.5
    m = hd.shape[0]
    xy = ob[:, :, 1:3] / 4.0
    kind = ob[:, :, 0].long()
    safe_k = (kind - 1).clamp_min(0)
    valid = (kind > 0) & (xy.amin(2) >= 0) & (xy.amax(2) < h) & (cm.gather(1, safe_k) > 0.5)

    indices = (xy.long().clamp(0, b - 1) * torch.tensor([1, b], device=dev)).sum(-1)
    logits = hd.flatten(2).transpose(1, 2).gather(1, indices[:, :, None].expand(-1, -1, OBJECT))

    centers = hd.new_zeros(m, h * b).scatter_add_(1, indices, valid.float()).clamp_max_(1.0)
    centers_2d = centers.view(m, 1, h, b)
    soft_g = torch.maximum(centers_2d, F.max_pool2d(centers_2d, 3, 1, 1) * 0.5).squeeze(1)

    p_obj = hd[:, 0].sigmoid().clamp(1e-5, 1.0 - 1e-5)
    pos_mask = centers_2d.squeeze(1) > 0.5
    n_pos = pos_mask.float().sum().clamp_min(1.0)
    det_loss = (-((1.0 - p_obj) ** 2) * torch.log(p_obj) * pos_mask.float()).sum() / n_pos

    if fl.any():
        neg_f = (~pos_mask[fl]).float() * ((1.0 - soft_g[fl]) ** 4)
        pf = p_obj[fl]
        det_loss = det_loss + (-(pf ** 2) * torch.log(1.0 - pf) * neg_f).sum() / n_pos

    pl = ~fl
    if pl.any():
        p_cls = hd[pl, 13:].softmax(dim=1)
        p_joint = (p_obj[pl, None] * p_cls).clamp(1e-5, 1.0 - 1e-5)
        k_mask = cm[pl, :, None, None]
        pos_cls = torch.zeros_like(p_joint)
        p_idx = torch.nonzero(valid[pl], as_tuple=False)
        if p_idx.numel():
            bi, oi = p_idx[:, 0], p_idx[:, 1]
            ci = (kind[pl][bi, oi] - 1).clamp_min(0)
            gi = xy[pl][bi, oi].long().clamp(0, b - 1)
            pos_cls[bi, ci, gi[:, 1], gi[:, 0]] = 1.0
        neg_cls = (1.0 - pos_cls) * k_mask * ((1.0 - F.max_pool2d(pos_cls, 3, 1, 1) * 0.6) ** 4)
        det_loss = det_loss + 0.9 * (-(p_joint ** 2) * torch.log(1.0 - p_joint) * neg_cls).sum() / pos_cls.sum().clamp_min(1.0)

    # Mild class-reweighted CE on valid objects.
    cls_ce = F.cross_entropy(logits[:, :, 13:].transpose(1, 2), safe_k, reduction="none")
    obj_wt = cls_weights_t[safe_k]

    reg = torch.cat((logits[:, :, 1:3].sigmoid(), logits[:, :, 3:7]), 2)
    targets = torch.cat((xy - xy.floor(), (ob[:, :, 3:5].clamp_min(1.0) / 48.0).log(), ob[:, :, 5:7]), 2)
    # Extra weight on w/h regression (indices 2:4) to tighten box IoU!
    dim_w = torch.tensor([1.0, 1.0, 1.5, 1.5, 1.0, 1.0], device=dev)
    cost = (F.smooth_l1_loss(reg, targets, beta=0.10, reduction="none") * dim_w).sum(2)

    stair = valid & (kind > len(CLASSES) - len(STAIRS))
    arrow = (logits[:, :, 7:11] - ob[:, :, 7:11]).abs().sum(2)
    state = F.binary_cross_entropy_with_logits(logits[:, :, 11:13], ob[:, :, 11:13], reduction="none").mean(2)

    box_loss = (((cls_ce + cost) * obj_wt) * valid).sum() / (valid * obj_wt).sum().clamp_min(1.0)
    stair_loss = ((0.4 * arrow + 0.2 * state) * stair).sum() / stair.sum().clamp_min(2.0)
    return structure + det_loss + box_loss + stair_loss


@torch.no_grad()
def evaluate_joint(net, corpus, device):
    from fields17 import decode, nms
    from train_v17_v2 import evaluate_real_val
    scan_res = evaluate_real_val(net, corpus, device)
    # Score 60 held-out real FloorPlanCAD validation sheets (strictly disjoint from Ant211!).
    net.eval()
    tp = fp = fn = 0
    for gray, boxes in corpus.cad_val:
        ih, iw = gray.shape
        sc = 640.0 / max(ih, iw)
        nw, nh = max(1, round(iw * sc)), max(1, round(ih * sc))
        canvas = np.full((640, 640), 255, np.uint8)
        canvas[:nh, :nw] = cv2.resize(gray, (nw, nh), interpolation=cv2.INTER_AREA if sc < 1.0 else cv2.INTER_LINEAR)
        x = torch.from_numpy(norm_ink(canvas)[None, None]).to(device)
        _, p = net(x)
        preds = [r for r in nms(decode(p[0].cpu().numpy())) if r["kind"] in CAD_CLASSES and r["score"] >= 0.30]
        gt = defaultdict(list)
        for cls_1, cx, cy, bw, bh in boxes:
            gt[CLASSES[int(cls_1) - 1]].append(((cx * sc, cy * sc), (bw * sc, bh * sc), 0.0))
        for pr in preds:
            a = ((pr["cx"], pr["cy"]), (pr["w"], pr["h"]), pr["rotation"])
            best, bi = 0.0, -1
            for i, b in enumerate(gt[pr["kind"]]):
                _, pts = cv2.rotatedRectangleIntersection(a, b)
                if pts is None:
                    continue
                inter = cv2.contourArea(cv2.convexHull(pts))
                iou = inter / max(1.0, math.prod(a[1]) + math.prod(b[1]) - inter)
                if iou > best:
                    best, bi = iou, i
            if best >= 0.5:
                gt[pr["kind"]].pop(bi)
                tp += 1
            else:
                fp += 1
        fn += sum(len(v) for v in gt.values())
    cad_f1 = (2.0 * tp) / max(1, 2 * tp + fp + fn)
    joint = 0.72 * scan_res["score"] + 0.28 * cad_f1
    return dict(joint=round(joint, 4), cad_f1=round(cad_f1, 4), cad_counts=[tp, fp, fn], **scan_res)


def train(epochs=16, steps=260):
    cv2.setNumThreads(1)
    torch.set_num_threads(2)
    torch.manual_seed(17022)
    rng = random.Random(17022)
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    net = FieldsV2().to(dev, memory_format=torch.channels_last)
    base = torch.load(START_CKPT, map_location="cpu", weights_only=True)
    net.load_state_dict(base["state"])
    cls_weights_t = torch.from_numpy(CLASS_WEIGHTS).to(dev)
    corpus = Stage2Corpus()

    print("Baseline Stage-1 eval:", evaluate_joint(net, corpus, dev), flush=True)
    opt = torch.optim.AdamW(net.parameters(), lr=4.5e-4, weight_decay=2e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(
        opt, max_lr=5.5e-4, total_steps=epochs * steps, pct_start=0.10, div_factor=10.0, final_div_factor=60.0
    )
    best = -1.0
    history = []
    for epoch in range(epochs):
        t0 = time.monotonic()
        net.train()
        losses = []
        for step in range(steps):
            side = (512, 640, 512, 640)[step % 4]
            x, t, o, gm, cm, fl = [v.to(dev, non_blocking=True) for v in corpus.make_batch(side, rng)]
            opt.zero_grad(set_to_none=True)
            with torch.autocast("cuda", dtype=torch.bfloat16, enabled=dev == "cuda"):
                y = net(x)
            loss = compute_loss_s2(y, t, o, gm, cm, fl, cls_weights_t)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(), 10.0, error_if_nonfinite=True)
            opt.step()
            sched.step()
            losses.append(float(loss.detach()))
        val = evaluate_joint(net, corpus, dev)
        rec = dict(epoch=epoch + 1, train_loss=round(float(np.mean(losses)), 4), sec=round(time.monotonic() - t0, 1), **val)
        history.append(rec)
        print(json.dumps(rec), flush=True)
        if val["joint"] >= best:
            best = val["joint"]
            torch.save(
                dict(
                    state=net.state_dict(),
                    epoch=epoch + 1,
                    val_score=val["score"],
                    joint=best,
                    val=val,
                    params=base["params"],
                    manifest=digest(OUT / "manifest.json"),
                ),
                OUT_CKPT,
            )
        (OUT / "stage2_history.json").write_text(json.dumps(history, indent=2))
    print(f"Stage-2 done. Best joint={best}", flush=True)


def export():
    import onnxruntime as ort
    torch.set_num_threads(1)
    net = FieldsV2().eval()
    bundle = torch.load(OUT_CKPT, map_location="cpu", weights_only=True)
    net.load_state_dict(bundle["state"])
    with torch.no_grad():
        torch.onnx.export(
            net,
            torch.zeros(1, 1, 512, 512),
            OUT_ONNX,
            input_names=["ink"],
            output_names=["geometry", "objects"],
            dynamic_axes={k: {2: k + "_h", 3: k + "_w"} for k in ("ink", "geometry", "objects")},
            opset_version=17,
            dynamo=False,
        )
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1
        opts.inter_op_num_threads = 1
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        opts.enable_mem_pattern = False
        opts.enable_cpu_mem_arena = False
        sess = ort.InferenceSession(str(OUT_ONNX), opts, providers=["CPUExecutionProvider"])
        diffs = []
        timings = {}
        for side in (512, 640, 1024):
            x = torch.rand(1, 1, side, side)
            t0 = time.monotonic()
            pred = sess.run(None, {"ink": x.numpy()})
            timings[str(side)] = round(time.monotonic() - t0, 3)
            for a, b in zip(pred, net(x)):
                diffs.append(float(np.abs(a - b.numpy()).max()))
        print(f"ONNX size={OUT_ONNX.stat().st_size:,} B timings={timings} max_diff={max(diffs):.6f}", flush=True)
        if max(diffs) >= 0.002:
            raise ValueError(f"ONNX parity exceeded: {max(diffs)}")
    meta = dict(
        sha256=digest(OUT_ONNX),
        weights=digest(OUT_CKPT),
        manifest=bundle["manifest"],
        epoch=bundle["epoch"],
        params=bundle["params"],
        val=bundle["val"],
        errors=diffs,
        timings_1cpu=timings,
        arch="FieldsV2_ResSE_stride32_stage2",
    )
    (OUT / "export.json").write_text(json.dumps(meta, indent=2))
    print(json.dumps(meta, indent=2), flush=True)


if __name__ == "__main__":
    if "--export" in sys.argv:
        export()
    else:
        ep = 16
        st = 260
        for arg in sys.argv[1:]:
            if arg.startswith("--epochs="):
                ep = int(arg.split("=")[1])
            elif arg.startswith("--steps="):
                st = int(arg.split("=")[1])
        train(epochs=ep, steps=st)
