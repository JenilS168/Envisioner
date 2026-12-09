"""
extract_walls.py — Wall centerline extraction from CubiCasa5K predictions.

Inputs:
  raw_predictions.npz  from run_20261106b
  metadata.json        from run_20261106b
  Original fixture image (for overlay)

Pipeline:
  1. Load wall-class mask (room_seg == 2) at resized resolution (212×255)
  2. Morphological close to fill small gaps in the wall mask
  3. Zhang-Suen thinning → 1-pixel-wide skeleton
  4. HoughLinesP on skeleton → line segments at resized resolution
  5. Back-project segments to original image coordinates (divide by scale)
  6. Merge near-collinear overlapping segments
  7. Snap segments to H/V grid (tolerance configurable)
  8. Save outputs:
       wall_mask.png          — binary wall mask at resized res
       skeleton.png           — thinned skeleton
       segments_resized.png   — raw HoughLinesP segments overlaid at resized res
       segments_original.png  — back-projected segments on original image
       segments_snapped.png   — H/V snapped segments on original image
       wall_segments.json     — segment list in original image coordinates

Usage:
  python ml/extract_walls.py \\
      --npz  ml/smoke_test_output/run_20261106b/plan_a_colored_residential/raw_predictions.npz \\
      --meta ml/smoke_test_output/run_20261106b/plan_a_colored_residential/metadata.json \\
      --image ml/fixtures/plan_a_colored_residential.jpg \\
      --output ml/smoke_test_output/run_20261106d
"""

import argparse
import json
import os
import sys
import time
from pathlib import Path

import cv2
import numpy as np
import scipy.ndimage as ndi
from PIL import Image


# ---------------------------------------------------------------------------
# Zhang-Suen thinning (pure NumPy)
# ---------------------------------------------------------------------------

def _zs_step(img, step):
    """Single iteration step of Zhang-Suen thinning.
    img: uint8 binary (0 or 1), step: 0 or 1
    Returns boolean mask of pixels to remove."""
    # 8-neighbours: P2..P9 in clockwise order starting top-centre
    P2 = np.roll(img, -1, axis=0)        # North
    P3 = np.roll(np.roll(img, -1, axis=0), -1, axis=1)  # NE
    P4 = np.roll(img,  0, axis=0)
    P4 = np.roll(img, -1, axis=1)        # East
    P5 = np.roll(np.roll(img,  1, axis=0), -1, axis=1)  # SE
    P6 = np.roll(img,  1, axis=0)        # South
    P7 = np.roll(np.roll(img,  1, axis=0),  1, axis=1)  # SW
    P8 = np.roll(img,  0, axis=0)
    P8 = np.roll(img,  1, axis=1)        # West
    P9 = np.roll(np.roll(img, -1, axis=0),  1, axis=1)  # NW

    neighbours = [P2, P3, P4, P5, P6, P7, P8, P9]

    # Number of non-zero neighbours
    N = sum(neighbours)

    # Number of 0→1 transitions in ordered sequence
    transitions = (
        ((P2 == 0) & (P3 == 1)).astype(int) +
        ((P3 == 0) & (P4 == 1)).astype(int) +
        ((P4 == 0) & (P5 == 1)).astype(int) +
        ((P5 == 0) & (P6 == 1)).astype(int) +
        ((P6 == 0) & (P7 == 1)).astype(int) +
        ((P7 == 0) & (P8 == 1)).astype(int) +
        ((P8 == 0) & (P9 == 1)).astype(int) +
        ((P9 == 0) & (P2 == 1)).astype(int)
    )

    cond_common = (img == 1) & (N >= 2) & (N <= 6) & (transitions == 1)

    if step == 0:
        # Step 1: P2*P4*P6 == 0 and P4*P6*P8 == 0
        cond = cond_common & (P2 * P4 * P6 == 0) & (P4 * P6 * P8 == 0)
    else:
        # Step 2: P2*P4*P8 == 0 and P2*P6*P8 == 0
        cond = cond_common & (P2 * P4 * P8 == 0) & (P2 * P6 * P8 == 0)

    return cond


def zhang_suen_thin(binary_mask):
    """Thin a boolean/uint8 binary mask to a 1-pixel-wide skeleton.
    Returns uint8 array (0 or 1) same shape as input."""
    img = (binary_mask > 0).astype(np.uint8)
    prev = np.zeros_like(img)
    for iteration in range(500):  # safety cap
        changed = False
        for step in [0, 1]:
            remove = _zs_step(img, step)
            if remove.any():
                img[remove] = 0
                changed = True
        if not changed:
            break
        if np.array_equal(img, prev):
            break
        prev = img.copy()
    return img


# ---------------------------------------------------------------------------
# Segment merging helpers
# ---------------------------------------------------------------------------

def _seg_length(seg):
    x1, y1, x2, y2 = seg
    return np.hypot(x2 - x1, y2 - y1)


def _seg_angle_deg(seg):
    x1, y1, x2, y2 = seg
    return np.degrees(np.arctan2(y2 - y1, x2 - x1)) % 180


def merge_collinear_segments(segments, angle_tol_deg=5.0, dist_tol_px=4.0):
    """Group near-collinear segments and merge overlapping ones.
    Returns list of merged [x1,y1,x2,y2] segments."""
    if not segments:
        return []

    segs = np.array(segments, dtype=float)

    # Sort by angle bucket, then by position
    merged = []
    used = np.zeros(len(segs), dtype=bool)

    for i in range(len(segs)):
        if used[i]:
            continue
        a_i = _seg_angle_deg(segs[i])
        group = [i]
        for j in range(i + 1, len(segs)):
            if used[j]:
                continue
            a_j = _seg_angle_deg(segs[j])
            da = abs(a_i - a_j)
            da = min(da, 180 - da)
            if da > angle_tol_deg:
                continue
            # Check if endpoints are within dist_tol of each other's lines
            # Simple check: midpoint distance
            mx1 = (segs[i][0] + segs[i][2]) / 2
            my1 = (segs[i][1] + segs[i][3]) / 2
            mx2 = (segs[j][0] + segs[j][2]) / 2
            my2 = (segs[j][1] + segs[j][3]) / 2
            if abs(a_i) < 45 or abs(a_i - 90) > 45:
                # Roughly horizontal — check vertical proximity
                if abs(my1 - my2) > dist_tol_px:
                    continue
            else:
                # Roughly vertical — check horizontal proximity
                if abs(mx1 - mx2) > dist_tol_px:
                    continue
            group.append(j)

        # Merge group: take extremal endpoints
        pts = []
        for idx in group:
            pts.append((segs[idx][0], segs[idx][1]))
            pts.append((segs[idx][2], segs[idx][3]))
            used[idx] = True

        pts = np.array(pts)
        # Project onto the dominant direction
        a_rad = np.radians(a_i)
        dx, dy = np.cos(a_rad), np.sin(a_rad)
        projections = pts[:, 0] * dx + pts[:, 1] * dy
        min_idx = np.argmin(projections)
        max_idx = np.argmax(projections)
        merged.append([
            round(pts[min_idx, 0]), round(pts[min_idx, 1]),
            round(pts[max_idx, 0]), round(pts[max_idx, 1])
        ])

    return merged


def snap_hv(segments, h_tol_deg=10.0, v_tol_deg=10.0):
    """Snap segments within h_tol of horizontal to exactly horizontal,
    and within v_tol of vertical to exactly vertical.
    Returns (snapped_list, unsnapped_list)."""
    snapped = []
    unsnapped = []
    for seg in segments:
        x1, y1, x2, y2 = seg
        angle = _seg_angle_deg(seg)
        angle_norm = min(angle, 180 - angle)  # 0–90 range
        if angle_norm <= h_tol_deg:
            # Snap to horizontal: average y
            y_avg = round((y1 + y2) / 2)
            snapped.append([x1, y_avg, x2, y_avg, 'H'])
        elif abs(angle_norm - 90) <= v_tol_deg:
            # Snap to vertical: average x
            x_avg = round((x1 + x2) / 2)
            snapped.append([x_avg, y1, x_avg, y2, 'V'])
        else:
            unsnapped.append(seg + ['D'])  # diagonal
    return snapped, unsnapped


# ---------------------------------------------------------------------------
# Drawing helpers
# ---------------------------------------------------------------------------

def draw_segments(img_bgr, segments, color=(0, 255, 0), thickness=2, label=False):
    out = img_bgr.copy()
    for i, seg in enumerate(segments):
        x1, y1, x2, y2 = int(seg[0]), int(seg[1]), int(seg[2]), int(seg[3])
        cv2.line(out, (x1, y1), (x2, y2), color, thickness)
        if label:
            mx, my = (x1 + x2) // 2, (y1 + y2) // 2
            cv2.putText(out, str(i), (mx, my), cv2.FONT_HERSHEY_SIMPLEX,
                        0.35, (255, 255, 0), 1)
    return out


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description='Wall centerline extraction')
    parser.add_argument('--npz', required=True)
    parser.add_argument('--meta', required=True)
    parser.add_argument('--image', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--hough-rho', type=float, default=1.0,
                        help='HoughLinesP rho (pixels)')
    parser.add_argument('--hough-theta', type=float, default=np.pi / 180,
                        help='HoughLinesP theta (radians)')
    parser.add_argument('--hough-threshold', type=int, default=10,
                        help='HoughLinesP accumulator threshold')
    parser.add_argument('--hough-min-line', type=float, default=5.0,
                        help='HoughLinesP minLineLength')
    parser.add_argument('--hough-max-gap', type=float, default=4.0,
                        help='HoughLinesP maxLineGap')
    parser.add_argument('--snap-tol', type=float, default=10.0,
                        help='Angle tolerance (deg) for H/V snap')
    args = parser.parse_args()

    t0 = time.time()
    out_dir = Path(args.output) / 'plan_a_colored_residential'
    out_dir.mkdir(parents=True, exist_ok=True)

    # --- Load inputs ---
    print('[1/8] Loading inputs...')
    data = np.load(args.npz)
    with open(args.meta) as f:
        meta = json.load(f)

    room_seg = data['room_seg']          # (255, 212) int64
    scale = meta['scale_info']['scale']  # 0.5214
    orig_w = meta['scale_info']['orig_w']
    orig_h = meta['scale_info']['orig_h']
    rh = meta['scale_info']['resized_h']
    rw = meta['scale_info']['resized_w']

    # Load original image (RGB)
    orig_img = np.array(Image.open(args.image).convert('RGB'))
    orig_bgr = cv2.cvtColor(orig_img, cv2.COLOR_RGB2BGR)

    # Resized image for overlay (resize original to match prediction space)
    resized_bgr = cv2.resize(orig_bgr, (rw, rh), interpolation=cv2.INTER_LINEAR)

    # --- Wall mask ---
    print('[2/8] Extracting wall mask (class index 2)...')
    WALL_CLASS = 2
    wall_mask = (room_seg == WALL_CLASS).astype(np.uint8)  # (255, 212)

    wall_pixel_count = int(wall_mask.sum())
    print(f'       Wall pixels: {wall_pixel_count} / {rh*rw} = '
          f'{100*wall_pixel_count/(rh*rw):.1f}%')

    # Save raw mask
    wall_mask_vis = (wall_mask * 255).astype(np.uint8)
    cv2.imwrite(str(out_dir / 'wall_mask.png'), wall_mask_vis)

    # --- Morphological close to fill gaps ---
    print('[3/8] Morphological close (5×5 kernel, 2 iterations)...')
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    wall_closed = cv2.morphologyEx(wall_mask, cv2.MORPH_CLOSE, kernel, iterations=2)
    closed_pixels = int(wall_closed.sum())
    print(f'       After close: {closed_pixels} pixels (+{closed_pixels - wall_pixel_count} filled)')

    # --- Zhang-Suen thinning ---
    print('[4/8] Thinning wall mask (Zhang-Suen)...')
    skeleton = zhang_suen_thin(wall_closed)
    skel_pixels = int(skeleton.sum())
    print(f'       Skeleton pixels: {skel_pixels}')

    skel_vis = (skeleton * 255).astype(np.uint8)
    cv2.imwrite(str(out_dir / 'skeleton.png'), skel_vis)

    # --- HoughLinesP on skeleton ---
    print('[5/8] Hough line detection on skeleton...')
    lines = cv2.HoughLinesP(
        skel_vis,
        rho=args.hough_rho,
        theta=args.hough_theta,
        threshold=args.hough_threshold,
        minLineLength=args.hough_min_line,
        maxLineGap=args.hough_max_gap
    )

    raw_segs = []
    if lines is not None:
        # cv2 5.x returns (N, 4); older versions return (N, 1, 4)
        lines_arr = lines.reshape(-1, 4)
        for ln in lines_arr:
            x1, y1, x2, y2 = ln.tolist()
            raw_segs.append([x1, y1, x2, y2])

    print(f'       Raw Hough segments: {len(raw_segs)}')

    # Overlay on resized image
    resized_hough = draw_segments(resized_bgr, raw_segs,
                                  color=(0, 255, 0), thickness=1)
    cv2.imwrite(str(out_dir / 'segments_resized.png'), resized_hough)

    # --- Merge collinear segments ---
    print('[6/8] Merging collinear segments...')
    merged_segs = merge_collinear_segments(raw_segs,
                                           angle_tol_deg=5.0,
                                           dist_tol_px=4.0)
    print(f'       After merge: {len(merged_segs)} segments '
          f'(from {len(raw_segs)} raw)')

    # --- Back-project to original image coordinates ---
    print('[7/8] Back-projecting to original image coordinates...')
    # orig_pixel = resized_pixel / scale
    orig_segs = []
    for x1, y1, x2, y2 in merged_segs:
        ox1 = round(x1 / scale)
        oy1 = round(y1 / scale)
        ox2 = round(x2 / scale)
        oy2 = round(y2 / scale)
        # Clamp to image bounds
        ox1 = max(0, min(orig_w - 1, ox1))
        oy1 = max(0, min(orig_h - 1, oy1))
        ox2 = max(0, min(orig_w - 1, ox2))
        oy2 = max(0, min(orig_h - 1, oy2))
        orig_segs.append([ox1, oy1, ox2, oy2])

    orig_overlay = draw_segments(orig_bgr, orig_segs,
                                 color=(0, 255, 0), thickness=2, label=True)
    cv2.imwrite(str(out_dir / 'segments_original.png'), orig_overlay)

    # --- H/V snap ---
    print('[8/8] Snapping to H/V grid...')
    snapped_segs, diag_segs = snap_hv(orig_segs, h_tol_deg=args.snap_tol,
                                      v_tol_deg=args.snap_tol)

    n_h = sum(1 for s in snapped_segs if s[4] == 'H')
    n_v = sum(1 for s in snapped_segs if s[4] == 'V')
    print(f'       H segments: {n_h}  V segments: {n_v}  Diagonal: {len(diag_segs)}')

    snapped_overlay = orig_bgr.copy()
    for seg in snapped_segs:
        x1, y1, x2, y2, orientation = seg
        color = (255, 100, 0) if orientation == 'H' else (0, 100, 255)
        cv2.line(snapped_overlay, (x1, y1), (x2, y2), color, 2)
    for seg in diag_segs:
        x1, y1, x2, y2, _ = seg
        cv2.line(snapped_overlay, (x1, y1), (x2, y2), (100, 255, 100), 1)
    cv2.imwrite(str(out_dir / 'segments_snapped.png'), snapped_overlay)

    # --- Save JSON ---
    segments_out = {
        'source_npz': str(args.npz),
        'source_image': str(args.image),
        'scale': scale,
        'resized_size': [rw, rh],
        'original_size': [orig_w, orig_h],
        'wall_class_index': WALL_CLASS,
        'wall_pixel_count': wall_pixel_count,
        'raw_hough_count': len(raw_segs),
        'merged_count': len(merged_segs),
        'h_count': n_h,
        'v_count': n_v,
        'diagonal_count': len(diag_segs),
        'processing_time_s': round(time.time() - t0, 3),
        'segments_original_coords': [
            {'x1': int(s[0]), 'y1': int(s[1]), 'x2': int(s[2]), 'y2': int(s[3])}
            for s in orig_segs
        ],
        'segments_snapped': [
            {'x1': int(s[0]), 'y1': int(s[1]), 'x2': int(s[2]), 'y2': int(s[3]),
             'orientation': s[4]}
            for s in snapped_segs
        ],
        'segments_diagonal': [
            {'x1': int(s[0]), 'y1': int(s[1]), 'x2': int(s[2]), 'y2': int(s[3]),
             'orientation': s[4]}
            for s in diag_segs
        ]
    }

    json_path = out_dir / 'wall_segments.json'
    with open(json_path, 'w') as f:
        json.dump(segments_out, f, indent=2)

    # --- Summary ---
    elapsed = time.time() - t0
    print()
    print('=' * 60)
    print('WALL CENTERLINE EXTRACTION COMPLETE')
    print(f'  Output directory : {out_dir}')
    print(f'  Wall mask pixels : {wall_pixel_count}')
    print(f'  Skeleton pixels  : {skel_pixels}')
    print(f'  Raw Hough segs   : {len(raw_segs)}')
    print(f'  Merged segs      : {len(merged_segs)}')
    print(f'  H segments       : {n_h}')
    print(f'  V segments       : {n_v}')
    print(f'  Diagonal segs    : {len(diag_segs)}')
    print(f'  Elapsed          : {elapsed:.2f}s')
    print(f'  Outputs:')
    for fname in ['wall_mask.png', 'skeleton.png', 'segments_resized.png',
                  'segments_original.png', 'segments_snapped.png', 'wall_segments.json']:
        p = out_dir / fname
        size = p.stat().st_size if p.exists() else 0
        print(f'    {fname:30s} {size:>8} bytes')
    print('=' * 60)


if __name__ == '__main__':
    main()
