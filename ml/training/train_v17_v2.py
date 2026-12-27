"""Train FieldsV2 multi-scale ResSE U-Net on leak-free real + synthetic domains.

Exports pure-ONNX fields.onnx (opset 17, dynamic HxW, NO Torch runtime dependency)
preserving the exact STRUCT=18 / OBJECT=43 v17_contract tensor interface.
"""
from collections import Counter, defaultdict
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
from torch import nn
from torch.nn import functional as F

ML = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ML), str(ML / "training")]

from build_v17_v2 import (
    CACHE, OUT, rasterize_fields, CAD_CLASSES, FIXED_CLASSES, SCAN_KNOWN,
)
from v17_contract import CLASSES, STRUCT, OBJECT, STAIRS, DOORS, WINDOWS, STRIDE

V17 = CACHE / "v17"
OUT_CKPT = OUT / "fields_v2.pt"
OUT_ONNX = OUT / "fields_v2.onnx"

CLASS_IDX = {c: i for i, c in enumerate(CLASSES)}
MASK_ALL = np.ones(len(CLASSES), np.float32)
MASK_FIXED = np.array([1.0 if c in FIXED_CLASSES else 0.0 for c in CLASSES], np.float32)
MASK_SCAN = np.array([1.0 if c in SCAN_KNOWN else 0.0 for c in CLASSES], np.float32)
MASK_CAD = np.array([1.0 if c in CAD_CLASSES else 0.0 for c in CLASSES], np.float32)
MASK_NONE = np.zeros(len(CLASSES), np.float32)
MAX_OBJ = 96


def digest(path):
    return sha256(Path(path).read_bytes()).hexdigest()


def conv_bn_act(a, b, s=1, k=3, d=1):
    p = (k // 2) * d
    return nn.Sequential(
        nn.Conv2d(a, b, k, s, p, dilation=d, bias=False),
        nn.BatchNorm2d(b),
        nn.SiLU(inplace=True),
    )


class ResSE(nn.Module):
    """Residual 3x3 block with dynamic-shape-safe Squeeze-Excite."""
    def __init__(self, ch, d=1):
        super().__init__()
        self.c1 = conv_bn_act(ch, ch, k=3, d=d)
        self.c2 = nn.Sequential(
            nn.Conv2d(ch, ch, 3, 1, 1, bias=False),
            nn.BatchNorm2d(ch),
        )
        mid = max(8, ch // 4)
        self.se = nn.Sequential(
            nn.Conv2d(ch, mid, 1),
            nn.SiLU(inplace=True),
            nn.Conv2d(mid, ch, 1),
            nn.Sigmoid(),
        )
        self.act = nn.SiLU(inplace=True)

    def forward(self, x):
        h = self.c2(self.c1(x))
        w = self.se(h.mean((2, 3), keepdim=True))
        return self.act(x + h * w)


class FieldsV2(nn.Module):
    """Multi-scale stride-32 ResSE U-Net / FPN (~1.6M params, ~6.4 MB FP32 ONNX)."""
    def __init__(self):
        super().__init__()
        self.stem = nn.Sequential(
            nn.PixelUnshuffle(2),
            conv_bn_act(4, 32, s=2, k=3),
            ResSE(32),
            ResSE(32),
        )
        self.s2 = nn.Sequential(conv_bn_act(32, 64, s=2), ResSE(64), ResSE(64))
        self.s3 = nn.Sequential(conv_bn_act(64, 96, s=2), ResSE(96), ResSE(96), ResSE(96))
        self.s4 = nn.Sequential(
            conv_bn_act(96, 128, s=2),
            ResSE(128),
            ResSE(128, d=2),
            ResSE(128, d=4),
            conv_bn_act(128, 112, k=1),
        )
        self.up16 = nn.Sequential(conv_bn_act(96 + 112, 96, k=1), ResSE(96))
        self.up8 = nn.Sequential(conv_bn_act(64 + 96, 64, k=1), ResSE(64))
        self.up4 = nn.Sequential(conv_bn_act(32 + 64, 64, k=1), ResSE(64), ResSE(64))
        self.geometry = nn.Sequential(conv_bn_act(64, 48), nn.Conv2d(48, STRUCT, 1))
        self.instances = nn.Sequential(conv_bn_act(64, 64), nn.Conv2d(64, OBJECT, 1))
        nn.init.constant_(self.instances[-1].bias[:1], -4.6)
        nn.init.constant_(self.geometry[-1].bias[4:8], -4.0)
        nn.init.constant_(self.geometry[-1].bias[16:18], -3.0)

    def forward(self, x):
        a = self.stem(x)   # stride 4
        b = self.s2(a)     # stride 8
        c = self.s3(b)     # stride 16
        e = self.s4(c)     # stride 32
        d = self.up16(torch.cat([c, F.interpolate(e, scale_factor=2.0, mode="nearest")], 1))
        f = self.up8(torch.cat([b, F.interpolate(d, scale_factor=2.0, mode="nearest")], 1))
        z = self.up4(torch.cat([a, F.interpolate(f, scale_factor=2.0, mode="nearest")], 1))
        return self.geometry(z), self.instances(z)


def norm_ink(gray):
    """Normalize dark- or light-canvas uint8 image to ink in [0, 1] (ink high)."""
    x = gray.astype(np.float32) / 255.0
    return x if x.mean() < 0.45 else 1.0 - x


def jitter_ink(ink, rng):
    """Brightness, contrast, gamma, blur and noise in ink space."""
    if rng.random() < 0.7:
        ink = ink * rng.uniform(0.68, 1.22) + rng.uniform(-0.04, 0.08)
    if rng.random() < 0.35:
        gamma = rng.uniform(0.75, 1.35)
        ink = np.power(np.clip(ink, 0.0, 1.0), gamma)
    if rng.random() < 0.25:
        k = rng.choice((3, 5))
        ink = cv2.GaussianBlur(ink, (k, k), rng.uniform(0.3, 0.95))
    if rng.random() < 0.3:
        noise = np.random.default_rng(rng.randrange(1 << 30)).normal(0.0, rng.uniform(0.005, 0.04), ink.shape)
        ink = ink + noise.astype(np.float32)
    return np.clip(ink, 0.0, 1.0).astype(np.float32)


def transform_sample(ink, fld, objs, rng, allow_flip=True, allow_rot=True):
    """Exact synchronized D4 augmentation for image, stride-4 fields, and oriented boxes."""
    h, w = ink.shape
    if allow_flip and rng.random() < 0.5:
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
            objs[:, 5] = -objs[:, 5]
            objs[:, 7] = -objs[:, 7]
            objs[:, 9] = -objs[:, 9]
    if allow_flip and rng.random() < 0.5:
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
            objs[:, 6] = -objs[:, 6]
            objs[:, 8] = -objs[:, 8]
            objs[:, 10] = -objs[:, 10]
    if allow_rot and h == w:
        k = rng.randrange(4)
        for _ in range(k):
            # 90 deg CW: (x, y) -> (h - 1 - y, x)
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
                nc, ns = -objs[:, 6], objs[:, 5].copy()
                objs[:, 5], objs[:, 6] = nc, ns
                t1x, t1y = -objs[:, 8], objs[:, 7].copy()
                t2x, t2y = -objs[:, 10], objs[:, 9].copy()
                objs[:, 7], objs[:, 8], objs[:, 9], objs[:, 10] = t1x, t1y, t2x, t2y
    return ink, fld, objs


def pack_objs(objs, side):
    out = np.zeros((MAX_OBJ, 13), np.float32)
    n = 0
    for row in objs:
        k = int(row[0])
        if k <= 0:
            continue
        cx, cy, w, h = row[1], row[2], row[3], row[4]
        if not (2.0 < cx < side - 2.0 and 2.0 < cy < side - 2.0 and min(w, h) >= 3.0):
            continue
        out[n] = row
        n += 1
        if n >= MAX_OBJ:
            break
    return out


class Corpus:
    """Lazy memory-friendly multi-domain sampler."""
    def __init__(self):
        self.manifest = json.loads((OUT / "manifest.json").read_bytes())
        # 1. Real CubiCasa high-res scans (44 train + 12 val)
        self.scans_train = [self._load_scan(r["npz"]) for r in self.manifest["real_scans"]["train"]]
        self.scans_val = [self._load_scan(r["npz"]) for r in self.manifest["real_scans"]["validation"]]
        # 2. Structural JSON plans (220 CubiCasa + 220 ResPlan)
        self.struct_imgs = np.load(OUT / "struct_images.npy", mmap_mode="r")
        self.struct_flds = np.load(OUT / "struct_fields.npy", mmap_mode="r")
        self.struct_src = np.load(OUT / "struct_src.npy", mmap_mode="r")
        self.struct_cubi = np.flatnonzero(np.asarray(self.struct_src) == 0).tolist()
        self.struct_res = np.flatnonzero(np.asarray(self.struct_src) == 1).tolist()
        # 3. v16 real + pack fixture tiles
        self.tiles_arr = np.load(CACHE / "v16/tiles.npy", mmap_mode="r")
        self.tiles_json = json.loads((CACHE / "v16/tiles.json").read_bytes())["tiles"]
        self.tiles_meta = json.loads((OUT / "tiles_meta.json").read_bytes())
        real_set = set(self.tiles_meta["real_indices"])
        self.rare_real_indices = [i for i in self.tiles_meta["rare_indices"] if i in real_set]
        # 4. FloorPlanCAD train sheets
        self.cad_rows = json.loads((OUT / "cad_train.json").read_bytes())
        # 5. v14 multiscale CAD + stair + hard-negative sheets
        self.v14_rows = json.loads((OUT / "v14_train.json").read_bytes())
        # 6. Existing v17 ResPlan-FP pages
        self.v17_imgs = np.load(V17 / "train_images.npy", mmap_mode="r")
        self.v17_flds = np.load(V17 / "train_fields.npy", mmap_mode="r")
        self.v17_objs = np.load(V17 / "train_objects.npy", mmap_mode="r")
        self.v17_val_imgs = np.load(V17 / "validation_images.npy", mmap_mode="r")
        self.v17_val_flds = np.load(V17 / "validation_fields.npy", mmap_mode="r")
        self.v17_val_objs = np.load(V17 / "validation_objects.npy", mmap_mode="r")

    @staticmethod
    def _load_scan(rel_npz):
        z = np.load(OUT / rel_npz)
        rooms = []
        off = 0
        pts = z["room_pts"]
        for cls_i, ln in zip(z["room_cls"], z["room_lens"]):
            rooms.append((int(cls_i), pts[off:off + int(ln)]))
            off += int(ln)
        walls = [(w[:2], w[2:4], float(w[4]), int(w[5])) for w in z["walls"]]
        openings = [(int(o[0]), o[1:3], o[3:5], float(o[5])) for o in z["openings"]]
        return dict(gray=z["gray"], walls=walls, rooms=rooms, openings=openings, objects=z["objects"])

    def sample_scan(self, scan, side, rng, overview_prob=0.38, eval_mode=None):
        gray = scan["gray"]
        ih, iw = gray.shape
        if eval_mode == "overview" or (eval_mode is None and rng.random() < overview_prob):
            # Full-scan padded overview matching fields17.predict scale (<= ~0.6-1.0)
            pad = 8 if eval_mode else rng.randint(4, 36)
            sc = (side - 2 * pad) / max(ih, iw)
            if eval_mode is None:
                sc *= rng.uniform(0.86, 1.0)
            nw, nh = max(1, round(iw * sc)), max(1, round(ih * sc))
            ox = pad if eval_mode else rng.randint(0, max(0, side - nw))
            oy = pad if eval_mode else rng.randint(0, max(0, side - nh))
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
            # Native/jittered crop matching 640x640 detail tiles!
            sc = 1.0 if eval_mode else rng.uniform(0.68, 1.32)
            crop_w = max(64, round(side / sc))
            crop_h = max(64, round(side / sc))
            if eval_mode == "center":
                x0 = max(0, (iw - crop_w) // 2)
                y0 = max(0, (ih - crop_h) // 2)
            elif len(scan["objects"]) and rng.random() < 0.72:
                # Focus crop around a real fixture/opening with random shift.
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
        fld = rasterize_fields(walls, rooms, opens, (side, side), 0.25)
        ink = norm_ink(canvas)
        if eval_mode is None:
            ink, fld, objs = transform_sample(ink, fld, objs, rng)
            ink = jitter_ink(ink, rng)
        return ink, fld, pack_objs(objs, side), 1.0, MASK_SCAN, 1.0

    def sample_json_struct(self, side, rng):
        # 70% real CubiCasa5k JSON plans, 30% ResPlan JSON plans
        pool = self.struct_cubi if rng.random() < 0.72 else self.struct_res
        i = pool[rng.randrange(len(pool))]
        img = np.array(self.struct_imgs[i])
        fld = np.array(self.struct_flds[i])
        if side != 512:
            sc = side / 512.0
            canvas = np.full((side, side), 255, np.uint8)
            pad = rng.randint(0, side - 512) if side > 512 else 0
            if side > 512 and rng.random() < 0.5:
                ox = rng.randint(0, side - 512)
                oy = rng.randint(0, side - 512)
                canvas[oy:oy + 512, ox:ox + 512] = img
                nf = np.zeros((7, side // 4, side // 4), np.uint8)
                gox, goy = ox // 4, oy // 4
                nf[:, goy:goy + 128, gox:gox + 128] = fld
                img, fld = canvas, nf
            else:
                img = cv2.resize(img, (side, side), interpolation=cv2.INTER_LINEAR)
                fld = np.stack([
                    cv2.resize(fld[c], (side // 4, side // 4), interpolation=cv2.INTER_NEAREST)
                    for c in range(7)
                ])
        ink = norm_ink(img)
        empty = np.zeros((0, 13), np.float32)
        ink, fld, _ = transform_sample(ink, fld, empty, rng)
        ink = jitter_ink(ink, rng)
        return ink, fld, np.zeros((MAX_OBJ, 13), np.float32), 1.0, MASK_NONE, 0.0

    def sample_v16_tile(self, side, rng, pack=False):
        if pack:
            idx = self.tiles_meta["pack_indices"][rng.randrange(len(self.tiles_meta["pack_indices"]))]
        elif rng.random() < 0.52 and self.rare_real_indices:
            idx = self.rare_real_indices[rng.randrange(len(self.rare_real_indices))]
        else:
            idx = self.tiles_meta["real_indices"][rng.randrange(len(self.tiles_meta["real_indices"]))]
        gray = np.array(self.tiles_arr[idx])
        row = self.tiles_json[idx]
        sc = rng.uniform(0.95, min(1.9, side / 320.0))
        nw = max(32, round(320 * sc))
        nh = max(32, round(320 * sc))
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
        ink, _, obj_arr = transform_sample(ink, None, obj_arr, rng)
        ink = jitter_ink(ink, rng)
        return ink, np.zeros((7, side // 4, side // 4), np.uint8), pack_objs(obj_arr, side), 0.0, MASK_FIXED, 0.0

    def sample_cad(self, side, rng):
        row = self.cad_rows[rng.randrange(len(self.cad_rows))]
        gray = cv2.imread(str(CACHE / row["path"]), cv2.IMREAD_GRAYSCALE)
        ih, iw = gray.shape
        sc = (side / max(ih, iw)) * rng.uniform(0.75, 1.25)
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
        ink, _, obj_arr = transform_sample(ink, None, obj_arr, rng)
        ink = jitter_ink(ink, rng)
        return ink, np.zeros((7, side // 4, side // 4), np.uint8), pack_objs(obj_arr, side), 0.0, MASK_CAD, 0.0

    def sample_v14(self, side, rng):
        row = self.v14_rows[rng.randrange(len(self.v14_rows))]
        gray = cv2.imread(str(CACHE / "v14/multiscale/sheets" / (row["group"] + ".png")), cv2.IMREAD_GRAYSCALE)
        sc = rng.uniform(1.0, min(2.0, side / 320.0))
        nw, nh = round(320 * sc), round(320 * sc)
        ox = rng.randint(0, max(0, side - nw))
        oy = rng.randint(0, max(0, side - nh))
        canvas = np.full((side, side), 255, np.uint8)
        resized = cv2.resize(gray, (nw, nh), interpolation=cv2.INTER_LINEAR)
        cw, ch = min(side - ox, nw), min(side - oy, nh)
        canvas[oy:oy + ch, ox:ox + cw] = resized[:ch, :cw]
        objs = np.asarray(row["objects"], np.float32).reshape(-1, 13).copy()
        if len(objs):
            objs[:, 1] = objs[:, 1] * sc + ox
            objs[:, 2] = objs[:, 2] * sc + oy
            objs[:, 3:5] *= sc
        ink = norm_ink(canvas)
        ink, _, objs = transform_sample(ink, None, objs, rng)
        ink = jitter_ink(ink, rng)
        return ink, np.zeros((7, side // 4, side // 4), np.uint8), pack_objs(objs, side), 0.0, MASK_ALL, 1.0

    def sample_v17(self, side, rng):
        i = rng.randrange(len(self.v17_imgs))
        img = np.array(self.v17_imgs[i])
        fld = np.array(self.v17_flds[i])
        objs = np.array(self.v17_objs[i])
        if side < 1024:
            gx = rng.randint(0, (1024 - side) // 4)
            gy = rng.randint(0, (1024 - side) // 4)
            img = img[4 * gy:4 * gy + side, 4 * gx:4 * gx + side]
            fld = fld[:, gy:gy + side // 4, gx:gx + side // 4]
            objs = objs.copy()
            objs[:, 1] -= 4 * gx
            objs[:, 2] -= 4 * gy
        ink = norm_ink(img)
        ink, fld, objs = transform_sample(ink, fld, objs, rng)
        ink = jitter_ink(ink, rng)
        return ink, fld, pack_objs(objs, side), 1.0, MASK_ALL, 1.0

    def make_batch(self, side, rng):
        # 12 samples per step across ALL real + synthetic domains
        items = [
            self.sample_scan(self.scans_train[rng.randrange(len(self.scans_train))], side, rng, 0.35),
            self.sample_scan(self.scans_train[rng.randrange(len(self.scans_train))], side, rng, 0.35),
            self.sample_scan(self.scans_train[rng.randrange(len(self.scans_train))], side, rng, 0.55),
            self.sample_json_struct(side, rng),
            self.sample_json_struct(side, rng),
            self.sample_v16_tile(side, rng, pack=False),
            self.sample_v16_tile(side, rng, pack=False),
            self.sample_v16_tile(side, rng, pack=True),
            self.sample_cad(side, rng),
            self.sample_cad(side, rng),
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


def focal_logits(logits, truth):
    bce = F.binary_cross_entropy_with_logits(logits, truth, reduction="none")
    return (bce * (logits.sigmoid() - truth).square()).sum() / truth.sum().clamp_min(1.0)


def soft_dice(logits, truth):
    p = logits.sigmoid().flatten(1)
    y = truth.flatten(1)
    inter = (p * y).sum(1)
    denom = p.sum(1) + y.sum(1)
    return (1.0 - (2.0 * inter + 1.0) / (denom + 1.0)).mean()


def compute_loss(y, t, objects, geo_mask, cls_mask, is_full):
    """Multi-task dense + partial-class oriented detection loss."""
    geo, head = (p.float() for p in y)
    n, _, h, b = head.shape
    dev = head.device

    # 1. Geometry loss only over supervised samples.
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
        structure = (
            2.0 * focal_logits(gg[:, 0], w)
            + 1.0 * soft_dice(gg[:, 0], w)
            + 0.5 * shape
            + focal_logits(gg[:, 4:8], nodes)
            + 0.25 * F.cross_entropy(gg[:, 8:15], room.long(), ignore_index=255)
            + 0.5 * focal_logits(gg[:, 15], ext.float())
            + 1.2 * focal_logits(gg[:, 16:18], ports)
            + 0.5 * soft_dice(gg[:, 16:18], ports)
        )
    else:
        structure = head.sum() * 0.0

    # 2. Object detection loss (only on samples with >= 1 known class).
    om = cls_mask.sum(1) > 0
    if not om.any():
        return structure
    hd = head[om]
    ob = objects[om]
    cm = cls_mask[om]          # (m, 30)
    fl = is_full[om] > 0.5     # (m,)
    m = hd.shape[0]
    xy = ob[:, :, 1:3] / 4.0
    kind = ob[:, :, 0].long()
    valid = (kind > 0) & (xy.amin(2) >= 0) & (xy.amax(2) < h)
    # Only supervise positive objects whose class is marked known.
    safe_k = (kind - 1).clamp_min(0)
    known_pos = cm.gather(1, safe_k) > 0.5
    valid = valid & known_pos

    indices = (xy.long().clamp(0, b - 1) * torch.tensor([1, b], device=dev)).sum(-1)
    flat_h = hd.flatten(2).transpose(1, 2)  # (m, h*b, OBJECT)
    logits = flat_h.gather(1, indices[:, :, None].expand(-1, -1, OBJECT))

    # Build soft CenterNet Gaussian target for negative penalty softening (radius 1).
    centers = hd.new_zeros(m, h * b).scatter_add_(1, indices, valid.float()).clamp_max_(1.0)
    centers_2d = centers.view(m, 1, h, b)
    soft_g = F.max_pool2d(centers_2d, 3, 1, 1) * 0.5
    soft_g = torch.maximum(centers_2d, soft_g).squeeze(1)

    p_obj = hd[:, 0].sigmoid().clamp(1e-5, 1.0 - 1e-5)
    pos_mask = centers_2d.squeeze(1) > 0.5
    pos_loss = -((1.0 - p_obj) ** 2) * torch.log(p_obj) * pos_mask.float()
    n_pos = pos_mask.float().sum().clamp_min(1.0)

    # Full-label samples: standard objectness negative focal on all background pixels.
    det_loss = pos_loss.sum() / n_pos
    if fl.any():
        neg_f = (~pos_mask[fl]).float() * ((1.0 - soft_g[fl]) ** 4)
        pf = p_obj[fl]
        det_loss = det_loss + (-(pf ** 2) * torch.log(1.0 - pf) * neg_f).sum() / n_pos

    # Partial-label samples: suppress p_obj * softmax(cls) ONLY for known classes!
    pl = ~fl
    if pl.any():
        p_cls = hd[pl, 13:].softmax(dim=1)  # (mp, 30, h, b)
        p_joint = (p_obj[pl, None] * p_cls).clamp(1e-5, 1.0 - 1e-5)
        k_mask = cm[pl, :, None, None]      # (mp, 30, 1, 1)
        # Do not penalize exact true class center pixels.
        pos_cls = torch.zeros_like(p_joint)
        p_idx = torch.nonzero(valid[pl], as_tuple=False)
        if p_idx.numel():
            bi = p_idx[:, 0]
            oi = p_idx[:, 1]
            ci = (kind[pl][bi, oi] - 1).clamp_min(0)
            gi = xy[pl][bi, oi].long().clamp(0, b - 1)
            pos_cls[bi, ci, gi[:, 1], gi[:, 0]] = 1.0
        neg_cls = (1.0 - pos_cls) * k_mask * ((1.0 - F.max_pool2d(pos_cls, 3, 1, 1) * 0.6) ** 4)
        neg_part = (-(p_joint ** 2) * torch.log(1.0 - p_joint) * neg_cls).sum() / pos_cls.sum().clamp_min(1.0)
        det_loss = det_loss + 0.85 * neg_part

    # Masked class CE (mask out unknown classes only for partial samples if desired).
    cls_logits = logits[:, :, 13:]  # (m, 96, 30)
    cls_loss = F.cross_entropy(cls_logits.transpose(1, 2), safe_k, reduction="none")

    reg = torch.cat((logits[:, :, 1:3].sigmoid(), logits[:, :, 3:7]), 2)
    targets = torch.cat((xy - xy.floor(), (ob[:, :, 3:5].clamp_min(1.0) / 48.0).log(), ob[:, :, 5:7]), 2)
    cost = F.smooth_l1_loss(reg, targets, beta=0.12, reduction="none").sum(2)

    stair = valid & (kind > len(CLASSES) - len(STAIRS))
    arrow = (logits[:, :, 7:11] - ob[:, :, 7:11]).abs().sum(2)
    state = F.binary_cross_entropy_with_logits(logits[:, :, 11:13], ob[:, :, 11:13], reduction="none").mean(2)

    box_loss = ((cls_loss + cost) * valid).sum() / valid.sum().clamp_min(1.0)
    stair_loss = ((0.4 * arrow + 0.2 * state) * stair).sum() / stair.sum().clamp_min(2.0)
    return structure + det_loss + box_loss + stair_loss


@torch.no_grad()
def evaluate_real_val(net, corpus, device):
    """Score the 12 held-out CubiCasa scan/validation sheets (never used in train)."""
    from fields17 import decode, nms
    net.eval()
    rng = random.Random(17)
    wall_tp = wall_fp = wall_fn = 0
    door_tp = door_fp = door_fn = 0
    win_tp = win_fp = win_fn = 0
    fix_tp = fix_fp = fix_fn = 0
    fix_classes = set(FIXED_CLASSES)

    for scan in corpus.scans_val:
        for mode, side in (("overview", 640), ("center", 640)):
            ink, fld, obs, *_ = corpus.sample_scan(scan, side, rng, eval_mode=mode)
            x = torch.from_numpy(ink[None, None]).to(device)
            t = torch.from_numpy(fld[None]).to(device)
            g, p = net(x)
            wm = g[0, 0] > 0
            wt = t[0, 0].bool()
            wall_tp += int((wm & wt).sum())
            wall_fp += int((wm & ~wt).sum())
            wall_fn += int((~wm & wt).sum())

            pm_d = g[0, 16] > 0
            pt_d = t[0, 6] == 1
            door_tp += int((pm_d & pt_d).sum())
            door_fp += int((pm_d & ~pt_d).sum())
            door_fn += int((~pm_d & pt_d).sum())

            pm_w = g[0, 17] > 0
            pt_w = t[0, 6] == 2
            win_tp += int((pm_w & pt_w).sum())
            win_fp += int((pm_w & ~pt_w).sum())
            win_fn += int((~pm_w & pt_w).sum())

            if mode == "center":
                boxes = defaultdict(list)
                for row in obs:
                    k = int(row[0])
                    if not k:
                        continue
                    name = CLASSES[k - 1]
                    if name not in fix_classes:
                        continue
                    boxes[name].append(((float(row[1]), float(row[2])), (float(row[3]), float(row[4])),
                                        math.degrees(math.atan2(float(row[6]), float(row[5])))))
                preds = [r for r in nms(decode(p[0].cpu().numpy())) if r["kind"] in fix_classes and r["score"] >= 0.30]
                for pr in preds:
                    a = ((pr["cx"], pr["cy"]), (pr["w"], pr["h"]), pr["rotation"])
                    best, bi = 0.0, -1
                    for i, b in enumerate(boxes[pr["kind"]]):
                        _, pts = cv2.rotatedRectangleIntersection(a, b)
                        if pts is None:
                            continue
                        inter = cv2.contourArea(cv2.convexHull(pts))
                        iou = inter / max(1.0, math.prod(a[1]) + math.prod(b[1]) - inter)
                        if iou > best:
                            best, bi = iou, i
                    if best >= 0.5:
                        boxes[pr["kind"]].pop(bi)
                        fix_tp += 1
                    else:
                        fix_fp += 1
                fix_fn += sum(len(v) for v in boxes.values())

    def f1(tp, fp, fn):
        return (2.0 * tp) / max(1, 2 * tp + fp + fn)

    wf1 = f1(wall_tp, wall_fp, wall_fn)
    df1 = f1(door_tp, door_fp, door_fn)
    nf1 = f1(win_tp, win_fp, win_fn)
    ff1 = f1(fix_tp, fix_fp, fix_fn)
    score = 0.30 * wf1 + 0.15 * df1 + 0.15 * nf1 + 0.40 * ff1
    return dict(
        score=round(score, 4),
        wall_f1=round(wf1, 4),
        door_f1=round(df1, 4),
        win_f1=round(nf1, 4),
        fix_f1=round(ff1, 4),
        fix_counts=[fix_tp, fix_fp, fix_fn],
    )


def train(smoke=False, epochs=36, steps=260, resume=False):
    cv2.setNumThreads(1)
    torch.set_num_threads(2)
    torch.manual_seed(17021)
    rng = random.Random(17021)
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    net = FieldsV2().to(dev, memory_format=torch.channels_last)
    n_params = sum(p.numel() for p in net.parameters())
    print(f"device={dev} params={n_params:,}", flush=True)

    corpus = Corpus()
    if smoke:
        opt = torch.optim.AdamW(net.parameters(), lr=1e-3)
        for side in (512, 640):
            x, t, o, gm, cm, fl = [v.to(dev) for v in corpus.make_batch(side, rng)]
            with torch.autocast("cuda", dtype=torch.bfloat16, enabled=dev == "cuda"):
                y = net(x)
            loss = compute_loss(y, t, o, gm, cm, fl)
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(), 10.0, error_if_nonfinite=True)
            opt.step()
            print(f"smoke side={side} loss={float(loss):.4f} geo_shapes={[tuple(a.shape) for a in y]}", flush=True)
        print("val_smoke:", evaluate_real_val(net, corpus, dev), flush=True)
        return

    start_epoch = 0
    best_score = -1.0
    if resume and OUT_CKPT.is_file():
        b = torch.load(OUT_CKPT, map_location="cpu", weights_only=True)
        net.load_state_dict(b["state"])
        best_score = float(b.get("val_score", -1.0))
        start_epoch = int(b.get("epoch", 0))
        print(f"Resumed from epoch {start_epoch}, best={best_score}", flush=True)

    opt = torch.optim.AdamW(net.parameters(), lr=1.6e-3, weight_decay=2e-4)
    total_steps = epochs * steps
    sched = torch.optim.lr_scheduler.OneCycleLR(
        opt, max_lr=1.8e-3, total_steps=total_steps, pct_start=0.08, div_factor=12.0, final_div_factor=80.0
    )
    history = []
    for epoch in range(start_epoch, epochs):
        t0 = time.monotonic()
        net.train()
        losses = []
        for step in range(steps):
            side = (512, 640, 512, 640)[step % 4]
            x, t, o, gm, cm, fl = [v.to(dev, non_blocking=True) for v in corpus.make_batch(side, rng)]
            opt.zero_grad(set_to_none=True)
            with torch.autocast("cuda", dtype=torch.bfloat16, enabled=dev == "cuda"):
                y = net(x)
            loss = compute_loss(y, t, o, gm, cm, fl)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(), 10.0, error_if_nonfinite=True)
            opt.step()
            sched.step()
            losses.append(float(loss.detach()))
        val = evaluate_real_val(net, corpus, dev)
        rec = dict(
            epoch=epoch + 1,
            train_loss=round(float(np.mean(losses)), 4),
            sec=round(time.monotonic() - t0, 1),
            **val,
        )
        history.append(rec)
        print(json.dumps(rec), flush=True)
        if val["score"] >= best_score:
            best_score = val["score"]
            torch.save(
                dict(
                    state=net.state_dict(),
                    epoch=epoch + 1,
                    val_score=best_score,
                    val=val,
                    params=n_params,
                    manifest=digest(OUT / "manifest.json"),
                ),
                OUT_CKPT,
            )
        (OUT / "train_history.json").write_text(json.dumps(history, indent=2))
    print(f"Training done. Best val_score={best_score}", flush=True)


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
        arch="FieldsV2_ResSE_stride32",
    )
    (OUT / "export.json").write_text(json.dumps(meta, indent=2))
    print(json.dumps(meta, indent=2), flush=True)


if __name__ == "__main__":
    if "--export" in sys.argv:
        export()
    elif "--feasibility_test" in sys.argv:
        train(smoke=True)
    else:
        ep = 36
        st = 260
        for arg in sys.argv[1:]:
            if arg.startswith("--epochs="):
                ep = int(arg.split("=")[1])
            elif arg.startswith("--steps="):
                st = int(arg.split("=")[1])
        train(smoke=False, epochs=ep, steps=st, resume="--resume" in sys.argv)
