"""
synth_generator.py — Synthetic floor-plan image + label generator.

Generates labelled training samples for the CubiCasa-style segmentation model:
  - RGB floor plan image (white background, black walls, door arcs, window notches)
  - Room segmentation mask (class indices matching CubiCasa5K label format)
  - Icon segmentation mask (door=2, window=1)

Usage:
    python ml/training/synth_generator.py --n 10 --out ml/training/synth_pilot --seed 42

Output (per sample i):
    <out>/
        <i:04d>_image.png       — RGB floor plan
        <i:04d>_room_seg.png    — Room segmentation (H×W uint8, class index)
        <i:04d>_icon_seg.png    — Icon segmentation (H×W uint8, class index)

DO NOT run long batches without approval.
This script does NOT modify model weights.
"""

from __future__ import annotations

import argparse
import math
import os
import random
import sys

import numpy as np

try:
    from PIL import Image, ImageDraw
except ImportError:
    print("ERROR: Pillow not found. Install: pip install Pillow")
    sys.exit(1)


# ---------------------------------------------------------------------------
# CubiCasa5K class constants (verified)
# ---------------------------------------------------------------------------
ROOM_BACKGROUND  = 0
ROOM_WALL = 2
IGNORE_INTERIOR = 255
ICON_EMPTY = 0
ICON_WINDOW = 1
ICON_DOOR = 2


class SynthSample:
    """Single synthetic floor-plan sample."""

    def __init__(self, rng: random.Random, size: int = 512):
        self.rng = rng
        self.size = size
        self.wall_thickness = rng.randint(4, 8)

        # Image arrays
        self.image_arr    = np.full((size, size, 3), 255, dtype=np.uint8)   # white background
        self.room_seg_arr = np.zeros((size, size), dtype=np.uint8)          # background=0
        self.icon_seg_arr = np.zeros((size, size), dtype=np.uint8)          # empty=0

        # Exterior wall inset
        margin = int(size * rng.uniform(0.08, 0.14))
        self.ext_x1 = margin
        self.ext_y1 = margin
        self.ext_x2 = size - margin
        self.ext_y2 = size - margin

        self._rooms: list[dict] = []   # {x1,y1,x2,y2, label}
        self.openings = []
        self.layout_group: str = ""    # set by _gen_grid(); used for split-manifest grouping

    def _gen_grid(self) -> None:
        """Partition exterior rectangle into a simple grid of rooms."""
        rng = self.rng
        ex1, ey1, ex2, ey2 = self.ext_x1, self.ext_y1, self.ext_x2, self.ext_y2
        W = ex2 - ex1
        H = ey2 - ey1

        # Number of columns and rows
        ncols = rng.randint(2, 3)
        nrows = rng.randint(2, 3)

        # Random column/row split points
        col_splits = [(i + rng.uniform(-0.20, 0.20)) / ncols for i in range(1, ncols)]
        row_splits = [(i + rng.uniform(-0.20, 0.20)) / nrows for i in range(1, nrows)]

        # Track layout group for split-manifest grouping.
        # Two samples with the same layout_group share the same topological
        # template (grid dimensions + rounded split fractions) and should land
        # in the same train/val fold to avoid data leakage.
        col_key = "_".join(f"{s:.2f}" for s in col_splits)
        row_key = "_".join(f"{s:.2f}" for s in row_splits)
        self.layout_group = f"{ncols}x{nrows}_c{col_key}_r{row_key}"

        col_xs = [ex1] + [ex1 + int(s * W) for s in col_splits] + [ex2]
        row_ys = [ey1] + [ey1 + int(s * H) for s in row_splits] + [ey2]

        for r in range(nrows):
            for c in range(ncols):
                x1 = col_xs[c];  x2 = col_xs[c+1]
                y1 = row_ys[r];  y2 = row_ys[r+1]
                self._rooms.append({"x1": x1, "y1": y1, "x2": x2, "y2": y2})

    def generate(self):
        """Rasterize each unique wall and its opening in the same local coordinates."""
        self._gen_grid()
        self.room_seg_arr[self.ext_y1:self.ext_y2+1, self.ext_x1:self.ext_x2+1] = IGNORE_INTERIOR
        walls = set()
        for room in self._rooms:
            x1, x2 = room["x1"], room["x2"]
            y1, y2 = room["y1"], room["y2"]
            walls.update([("H", y1, x1, x2), ("H", y2, x1, x2),
                          ("V", x1, y1, y2), ("V", x2, y1, y2)])

        half = self.wall_thickness // 2
        for axis, center, start, end in sorted(walls):
            # All drawing is in along-wall / across-wall coordinates.
            vertical = axis == "V"
            rgb = self.image_arr.swapaxes(0, 1) if vertical else self.image_arr
            room = self.room_seg_arr.T if vertical else self.room_seg_arr
            icon = self.icon_seg_arr.T if vertical else self.icon_seg_arr
            band = slice(center - half, center + half + 1)
            rgb[band, start:end+1] = 0
            room[band, start:end+1] = ROOM_WALL
            exterior = center in ((self.ext_x1, self.ext_x2) if vertical else (self.ext_y1, self.ext_y2))
            width = min(4 * self.wall_thickness, (end - start) // 3)
            if width < 8 or (exterior and self.rng.random() < 0.25):
                continue
            left = (start + end - width) // 2
            right = left + width
            gap = slice(left, right + 1)
            rgb[band, gap] = 255
            room[band, gap] = IGNORE_INTERIOR
            icon[band, gap] = ICON_WINDOW if exterior else ICON_DOOR
            self.openings.append(dict(axis=axis, center=center, left=left, right=right, half=half,
                                      kind="window" if exterior else "door"))
            if exterior:
                rgb[center-half, gap] = 64
                rgb[center+half, gap] = 64
            else:
                direction = self.rng.choice([-1, 1])
                def point(along, across):
                    return (across, along) if vertical else (along, across)
                # Swing from the closed tip to the open tip around the left jamb.
                angles = np.linspace(0, math.pi / 2, width + 1)
                arc = [point(round(left + width * math.cos(a)),
                             round(center + direction * width * math.sin(a))) for a in angles]
                canvas = Image.fromarray(self.image_arr)
                draw = ImageDraw.Draw(canvas)
                draw.line(arc, fill=(0, 0, 0), width=1)
                draw.line([point(left, center), arc[-1]], fill=(0, 0, 0), width=2)
                self.image_arr[:] = np.asarray(canvas)
        return self.image_arr, self.room_seg_arr, self.icon_seg_arr


def run(n: int, out_dir: str, seed: int, size: int) -> None:
    os.makedirs(out_dir, exist_ok=False)
    rng = random.Random(seed)

    for i in range(n):
        sample_seed = rng.randint(0, 2**32)
        sample_rng = random.Random(sample_seed)
        s = SynthSample(sample_rng, size=size)
        img, room_seg, icon_seg = s.generate()

        prefix = os.path.join(out_dir, f"{i:04d}")
        Image.fromarray(img).save(f"{prefix}_image.png")
        Image.fromarray(room_seg, mode="L").save(f"{prefix}_room_seg.png")
        Image.fromarray(icon_seg, mode="L").save(f"{prefix}_icon_seg.png")

        # Write per-sample metadata for layout-group-aware splitting.
        # train.py reads <prefix>_meta.json to group samples before splitting,
        # ensuring all samples from the same topological layout land in the
        # same train or val fold (no cross-contamination via layout variants).
        meta = {
            "sample_index":   i,
            "openings": s.openings,
            "seed_used":      sample_seed,
            "layout_group":   s.layout_group,
            "wall_thickness": s.wall_thickness,
            "image_size":     size,
        }
        import json as _json
        with open(f"{prefix}_meta.json", "w") as mf:
            _json.dump(meta, mf, indent=2)

        room_classes = sorted({int(v) for v in np.unique(room_seg) if v not in (ROOM_BACKGROUND, ROOM_WALL)})
        icon_classes = sorted({int(v) for v in np.unique(icon_seg) if v != ICON_EMPTY})
        print(f"  [{i+1:3d}/{n}] {prefix}_image.png  "
              f"rooms={room_classes}  icons={icon_classes}  layout={s.layout_group}")

    print(f"\nGenerated {n} samples in {out_dir}/")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Synthetic floor plan generator")
    parser.add_argument("--n",    type=int, default=10,  help="Number of samples to generate")
    parser.add_argument("--out",  type=str, default="ml/training/synth_pilot", help="Output directory")
    parser.add_argument("--seed", type=int, default=42,  help="Random seed")
    parser.add_argument("--size", type=int, default=512, help="Image size (pixels)")
    args = parser.parse_args()

    print(f"Generating {args.n} synthetic samples (seed={args.seed}, size={args.size})...")
    run(args.n, args.out, args.seed, args.size)

