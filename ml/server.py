"""
server.py — Local HTTP inference server for the CubiCasa5K floor-plan ML pipeline.

Endpoints
---------
  GET  /health   → {"status":"ready", ...}
  POST /convert  → multipart/form-data, field "image" (PNG/JPEG/WEBP ≤ 15 MB)
                 → JSON result with wall segments, room/icon segmentation, timings

Usage
-----
  python ml/server.py
  python ml/server.py --checkpoint ml/model_best_val_loss_var.pkl --device auto --port 7437

Dependencies: Python stdlib + torch, numpy, Pillow, opencv-python, scipy
"""

from __future__ import annotations

import argparse
import cgi
import errno
import io
import json
import math
import os
import secrets
import shutil
import signal
import socket
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from http.client import HTTPConnection, HTTPException
from pathlib import Path

# ---------------------------------------------------------------------------
# Ensure the ml/ directory is on the path so hg_furukawa_original_raw is found
# ---------------------------------------------------------------------------
_SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(_SCRIPT_DIR))

import cv2
import numpy as np
import torch
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

from hg_furukawa_original_raw import hg_furukawa_original
from structural_lines import host_lines, supported_bridges, supported_tips, printed_partitions, shaded_perimeter
from structural_lines import scan_spans, scan_repairs, remove_scan_frame
from furniture_detection import detect_furniture, merge_suggestions
from cad_furniture import paper_rgb, production_model, suggestions, supplemental_items, catalog_model
from stair_detection import detect_stairs, verify_directions, screen_stairs
from symbol_model import classifier
from opening_alignment import align_openings, screen_openings, partition_doors
from structural_lines import single_wall_tracks, balcony_returns
from window_strips import classifier as window_classifier, refine_windows, separate_glazing
from printed_spans import printed_spans
from wall_alignment import straighten
from junctions import clean_junctions, junction_repairs, add_passages
from dense_symbols import filters as dense_filters, overlaps
from preprocessing import normalize_rgb
from plan_text import read_plan_text, enlarged_print, soft_monochrome
from seating_groups import resolve_seating
from multiscale import refine_masks
from line_drawing import vector_plan, bare_linework
from plan_bands import band_plan, predictor as band_predictor
from preprocessing import normalize_canvas
from catalog_symbols import fixtures, catalog_variants, cad_details, orient_cad
from cad_furniture import infer as infer_cad, plan_input
from cad_furniture import mixed_items, mixed_model
from unified_symbols import sheet_items, load_sheet
from sheet_fusion import reconcile_openings, reconcile_symbols
from wallgraph import (
    build_wall_graph,
    extract_opening_candidates,
    group_opening_candidates,
    icon_class_names as _icon_class_names,
    GraphStats,
)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

MAX_IMAGE_BYTES = 15 * 1024 * 1024          # 15 MB
MAX_IMAGE_DIM   = 8000                       # pixels per side
TARGET_SIZE     = 512                        # resize-to-fit box
PAD_MULTIPLE    = 32
NUM_HEATMAPS    = 21
NUM_ROOMS       = 12
NUM_ICONS       = 11
CHECKPOINT_NAME = "model_best_val_loss_var.pkl"
PIPELINE_VERSION = "plan-symbols-16"

ROOM_CLASSES = [
    "Background", "Outdoor", "Wall", "Kitchen", "Living Room",
    "Bedroom", "Bath", "Hallway", "Railing", "Storage", "Garage", "Other rooms",
]
ICON_CLASSES = _icon_class_names()   # verified CubiCasa5K: Empty,Window,Door,Closet,...

_DEFAULT_ORIGINS = {
    "http://localhost:5173",
    "http://127.0.0.1:5173",
}
_ENV_ORIGINS = {
    o.strip().rstrip("/")
    for o in os.environ.get("ENVISIONER_ALLOWED_ORIGINS", "").split(",")
    if o.strip()
}
ALLOWED_ORIGINS = _DEFAULT_ORIGINS | _ENV_ORIGINS

SCHEMA_VERSION = "1.0"

# ---------------------------------------------------------------------------
# Global state (set by main() before the server starts)
# ---------------------------------------------------------------------------
_model: hg_furukawa_original | None = None
_device: torch.device | None = None
_checkpoint_path: str = ""
_inference_lock = threading.Semaphore(1)


# ===========================================================================
# Zhang-Suen thinning (pure NumPy, inlined from extract_walls.py)
# ===========================================================================

def _thinning_table(step):
    # Same neighbour order as the previous roll-based skeletonizer.
    p = np.unpackbits(np.arange(256,dtype=np.uint8)[:,None],axis=1,bitorder="little")
    n,e,s,w = p[:,::2].T
    transitions = ((p==0) & (np.roll(p,-1,axis=1)==1)).sum(1)
    count = p.sum(1)
    corner = (n*e*s | e*s*w) if step==0 else (n*e*w | n*s*w)
    return ((count>=2)&(count<=6)&(transitions==1)&(corner==0)).astype(np.uint8)


_ZS_TABLES = [_thinning_table(i) for i in (0,1)]
_NEIGHBOURS = np.float32([[32,16,8],[64,0,4],[128,1,2]])


def _zs_step(img: np.ndarray, step: int) -> np.ndarray:
    # Match np.roll at the page boundary too. The convolution is an exact
    # 8-bit neighbourhood index, without eight page-sized integer copies.
    padded = cv2.copyMakeBorder(img,1,1,1,1,cv2.BORDER_WRAP)
    codes = cv2.filter2D(padded,-1,_NEIGHBOURS)[1:-1,1:-1]
    return (img & cv2.LUT(codes,_ZS_TABLES[step])).astype(bool)


def zhang_suen_thin(binary_mask: np.ndarray) -> np.ndarray:
    """Thin a binary mask to a 1-pixel-wide skeleton. Returns uint8 (0 or 1)."""
    img = (binary_mask > 0).astype(np.uint8)
    prev = np.zeros_like(img)
    for _ in range(500):
        changed = False
        for step in [0, 1]:
            remove = _zs_step(img, step)
            if remove.any():
                img[remove] = 0
                changed = True
        if not changed or np.array_equal(img, prev):
            break
        prev = img.copy()
    return img


# ===========================================================================
# Segment geometry helpers (inlined from extract_walls.py)
# ===========================================================================

def _seg_angle_deg(seg: list | tuple) -> float:
    x1, y1, x2, y2 = seg[:4]
    return math.degrees(math.atan2(y2 - y1, x2 - x1)) % 180


def merge_collinear_segments(
    segments: list,
    angle_tol_deg: float = 5.0,
    dist_tol_px: float = 4.0,
) -> list:
    """Group near-collinear segments and merge overlapping ones."""
    if not segments:
        return []

    segs = np.array(segments, dtype=float)
    merged: list = []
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

            mx1 = (segs[i][0] + segs[i][2]) / 2
            my1 = (segs[i][1] + segs[i][3]) / 2
            mx2 = (segs[j][0] + segs[j][2]) / 2
            my2 = (segs[j][1] + segs[j][3]) / 2

            if abs(a_i) < 45 or abs(a_i - 90) > 45:   # roughly horizontal
                if abs(my1 - my2) > dist_tol_px:
                    continue
            else:                                        # roughly vertical
                if abs(mx1 - mx2) > dist_tol_px:
                    continue
            group.append(j)

        pts: list = []
        for idx in group:
            pts.append((segs[idx][0], segs[idx][1]))
            pts.append((segs[idx][2], segs[idx][3]))
            used[idx] = True

        pts_arr = np.array(pts)
        a_rad = math.radians(a_i)
        dx, dy = math.cos(a_rad), math.sin(a_rad)
        projections = pts_arr[:, 0] * dx + pts_arr[:, 1] * dy
        min_idx = int(np.argmin(projections))
        max_idx = int(np.argmax(projections))
        merged.append([
            round(pts_arr[min_idx, 0]), round(pts_arr[min_idx, 1]),
            round(pts_arr[max_idx, 0]), round(pts_arr[max_idx, 1]),
        ])

    return merged


def snap_hv(
    segments: list,
    h_tol_deg: float = 10.0,
    v_tol_deg: float = 10.0,
) -> tuple[list, list]:
    """Snap segments to H/V grid. Returns (snapped, unsnapped)."""
    snapped: list = []
    unsnapped: list = []
    for seg in segments:
        x1, y1, x2, y2 = seg[:4]
        angle = _seg_angle_deg(seg)
        angle_norm = min(angle, 180 - angle)
        if angle_norm <= h_tol_deg:
            y_avg = round((y1 + y2) / 2)
            snapped.append([int(x1), y_avg, int(x2), y_avg, "H"])
        elif abs(angle_norm - 90) <= v_tol_deg:
            x_avg = round((x1 + x2) / 2)
            snapped.append([x_avg, int(y1), x_avg, int(y2), "V"])
        else:
            unsnapped.append([int(x1), int(y1), int(x2), int(y2), "D"])
    return snapped, unsnapped


# ===========================================================================
# Preprocessing / postprocessing
# ===========================================================================

def preprocess(pil_image: Image.Image) -> tuple[torch.Tensor, dict]:
    """
    Resize to fit in TARGET_SIZE × TARGET_SIZE (preserving aspect ratio),
    pad to a multiple of PAD_MULTIPLE, normalise RGB to [-1, 1].
    Returns (tensor [1,3,H,W], scale_info dict).
    """
    orig_w, orig_h = pil_image.size
    scale = TARGET_SIZE / max(orig_w, orig_h)
    new_w = max(1, round(orig_w * scale))
    new_h = max(1, round(orig_h * scale))

    resized = pil_image.resize((new_w, new_h), Image.BILINEAR)

    pad_w = math.ceil(new_w / PAD_MULTIPLE) * PAD_MULTIPLE
    pad_h = math.ceil(new_h / PAD_MULTIPLE) * PAD_MULTIPLE

    padded = Image.new("RGB", (pad_w, pad_h), (255, 255, 255))
    padded.paste(resized, (0, 0))

    tensor = torch.from_numpy(normalize_rgb(padded)).unsqueeze(0)

    scale_info = {
        "orig_w": orig_w, "orig_h": orig_h,
        "new_w": new_w,   "new_h": new_h,
        "scale": scale,
    }
    return tensor, scale_info


def run_wall_extraction(room_seg: np.ndarray, scale: float, orig_w: int, orig_h: int, icon_seg=None, gray=None, vector=None) -> dict:
    """
    Full wall-extraction pipeline at model-output resolution.
    Returns a dict with counts and segment lists (both raw and graph-corrected).
    """
    WALL_CLASS = 2

    # Wall mask
    wall_mask = (room_seg == WALL_CLASS).astype(np.uint8)
    wall_pixels = int(wall_mask.sum())
    rh, rw = room_seg.shape

    # Morphological close
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    wall_closed = cv2.morphologyEx(wall_mask, cv2.MORPH_CLOSE, kernel, iterations=2)

    # Zhang-Suen thinning
    skeleton = zhang_suen_thin(wall_closed)
    skel_pixels = int(skeleton.sum())

    # HoughLinesP on skeleton (uint8 0/255)
    skel_vis = (skeleton * 255).astype(np.uint8)
    lines = cv2.HoughLinesP(
        skel_vis,
        rho=1.0,
        theta=math.pi / 180,
        threshold=10,
        minLineLength=5.0,
        maxLineGap=4.0,
    )

    raw_segs: list = []
    if lines is not None:
        lines_arr = lines.reshape(-1, 4)   # handle both (N,4) and (N,1,4)
        for ln in lines_arr:
            raw_segs.append(ln.tolist())

    # ---- Raw merge (legacy, kept for diagnostics comparison) ----
    merged_segs_legacy = merge_collinear_segments(raw_segs, angle_tol_deg=5.0, dist_tol_px=4.0)

    # ---- Wall graph builder (canonical, topology-correct) ----
    # Graph is built in PROCESSING-pixel space for accurate distance calculations.
    # snap_px=10 handles typical HoughLinesP endpoint drift at 512-box resolution.
    # T-junction snap uses same radius so T-corners are detected and split.
    scan = gray is not None and max(orig_w,orig_h)>=850 and (gray>230).mean()>.58
    portals = []
    if vector is not None:
        _, graph_segs_proc, graph_stats = build_wall_graph(vector[0],snap_px=2,min_len_px=2)
    else:
        _vertices, graph_segs_proc, graph_stats = build_wall_graph(
            host_lines(wall_mask, icon_seg, raw_segs, gray,scan) if icon_seg is not None else raw_segs,
            snap_px=7.0,
            min_len_px=5.0,
            t_junction_snap_px=7.0,
        )

    if vector is None and icon_seg is not None:
        bridges = supported_bridges(graph_segs_proc, wall_mask, icon_seg, gray)
        if gray is not None:
            spans = printed_spans(graph_segs_proc, gray)
            bridges.extend(scan_spans(spans,room_seg,icon_seg) if scan else spans)
            bridges.extend(printed_partitions(gray,wall_mask,graph_segs_proc))
        kept = supported_tips(graph_segs_proc, gray, icon_seg) if gray is not None else graph_segs_proc
        if bridges or len(kept) != len(graph_segs_proc):
            segments = [s[:4] for s in kept] + bridges
            _, graph_segs_proc, repaired = build_wall_graph(segments, snap_px=1.5, min_len_px=1.0)
            graph_stats = graph_stats._replace(
                vertices=repaired.vertices, edges=repaired.edges, degree_hist=repaired.degree_hist,
                true_dangling=repaired.true_dangling,
                splits_at_intersections=graph_stats.splits_at_intersections+repaired.splits_at_intersections,
                splits_at_tjunctions=graph_stats.splits_at_tjunctions+repaired.splits_at_tjunctions,
            )

        if gray is not None:
            # Evaluate free tips after gap repair. A weak short edge may have
            # been the only anchor of a newly closed room.
            kept = supported_tips(graph_segs_proc,gray,icon_seg,wall_mask)
            if scan:
                kept=remove_scan_frame(kept,gray)
            if max(orig_w,orig_h)>=850:
                kept=single_wall_tracks(kept,room_seg,icon_seg,gray)
            extra=scan_repairs(kept,room_seg,icon_seg,gray) if scan else []
            if scan:
                extra.extend(balcony_returns(kept,room_seg,gray))
            edited=False
            if icon_seg is not None:
                kept,edited=clean_junctions(kept,room_seg,icon_seg,gray)
                joins, portals = junction_repairs(kept,room_seg,icon_seg,gray)
                extra.extend(joins)
            if edited or extra or len(kept)!=len(graph_segs_proc):
                _,graph_segs_proc,clean = build_wall_graph([s[:4] for s in kept]+extra,
                    snap_px=2.5 if scan else .25,min_len_px=.25)
                graph_stats = graph_stats._replace(vertices=clean.vertices,edges=clean.edges,
                    degree_hist=clean.degree_hist,true_dangling=clean.true_dangling)

    # Back-project graph segments to original-image coordinates
    graph_segs_orig: list[dict] = []
    n_h = n_v = n_d = 0
    perimeter = shaded_perimeter(gray,wall_mask) if gray is not None and vector is None else []
    for seg in straighten(graph_segs_proc,perimeter if len(perimeter)>=8 else ()):
        x1p, y1p, x2p, y2p, orientation, length_proc = seg
        # Back-project: orig_px = proc_px / scale
        ox1 = max(0, min(orig_w - 1, round(x1p / scale)))
        oy1 = max(0, min(orig_h - 1, round(y1p / scale)))
        ox2 = max(0, min(orig_w - 1, round(x2p / scale)))
        oy2 = max(0, min(orig_h - 1, round(y2p / scale)))
        length_orig = round(math.hypot(ox2 - ox1, oy2 - oy1), 1)
        graph_segs_orig.append({
            "x1": ox1, "y1": oy1, "x2": ox2, "y2": oy2,
            "orientation": orientation,
            "length_px": length_orig,
        })
        if orientation == "H":
            n_h += 1
        elif orientation == "V":
            n_v += 1
        else:
            n_d += 1

    # Legacy snap/snap counts (for diagnostic comparison)
    snapped_legacy, diag_legacy = snap_hv(merged_segs_legacy)
    n_h_legacy = sum(1 for s in snapped_legacy if s[4] == "H")
    n_v_legacy = sum(1 for s in snapped_legacy if s[4] == "V")

    return {
        "wall_pixels":          wall_pixels,
        "wall_pct":             round(100 * wall_pixels / max(1, rh * rw), 2),
        "skeleton_pixels":      skel_pixels,
        "raw_hough_segments":   len(raw_segs),

        # Legacy merge (kept for reference diagnostics)
        "merged_segments":      len(merged_segs_legacy),
        "h_segments":           n_h_legacy,
        "v_segments":           n_v_legacy,
        "diagonal_segments":    len(diag_legacy),

        # Graph-corrected result (use this for wall creation)
        "graph_segments":       len(graph_segs_orig),
        "graph_h":              n_h,
        "graph_v":              n_v,
        "graph_d":              n_d,
        "graph_vertices":       graph_stats.vertices,
        "graph_edges":          graph_stats.edges,
        "graph_true_dangling":  graph_stats.true_dangling,
        "graph_splits_isect":   graph_stats.splits_at_intersections,
        "graph_splits_tj":      graph_stats.splits_at_tjunctions,
        "graph_degree_hist":    graph_stats.degree_hist,

        # Segments
        "segments":             graph_segs_orig,          # graph-corrected (primary)
        "portals":              portals,
        "segments_raw_merged":  _build_legacy_seg_list(merged_segs_legacy, scale, orig_w, orig_h),
    }


# ===========================================================================
# Core inference
# ===========================================================================

def _build_legacy_seg_list(merged_segs: list, scale: float, orig_w: int, orig_h: int) -> list[dict]:
    """Back-project legacy merged segments to original coords (for diagnostics only)."""
    result = []
    snapped, diag = snap_hv(merged_segs)
    for seg in snapped + diag:
        x1, y1, x2, y2, orientation = seg
        length = round(math.hypot(x2 - x1, y2 - y1), 1)
        result.append({"x1": x1, "y1": y1, "x2": x2, "y2": y2,
                        "orientation": orientation, "length_px": length})
    return result

def class_mask(logits):
    """Read contiguous channel planes on CPU. The first label wins ties."""
    if logits.device.type!="cpu" or logits.dtype!=torch.float32:
        return logits.argmax(dim=0).byte().cpu().numpy()
    channels=logits.detach().numpy()
    best=channels[0].copy()
    labels=np.zeros(best.shape,np.uint8)
    for index,plane in enumerate(channels[1:],1):
        np.copyto(labels,index,where=plane>best)
        np.maximum(best,plane,out=best)
    return labels


def _read_annotations(image,gray,stairs,hints,walls,openings=(),normalize=None):
    start = time.perf_counter()
    result = read_plan_text(image,include_symbols=True,stairs=stairs,stair_hints=hints,gray=gray,walls=walls,
                            openings=openings,normalize=normalize)
    return (*result,round((time.perf_counter()-start)*1000))


def _objects(image,original_gray,gray,scale,room_seg,icon_seg,compact=False):
    prepared = plan_input(image,original_gray)
    cad = suggestions(image,prepared)
    if not compact:
        cad = cad_details(image,cad,production_model(),infer_cad)
    furniture = merge_suggestions(detect_furniture(image,original_gray,compact),cad)
    orient_cad(furniture,gray,scale)
    furniture = resolve_seating(original_gray,furniture,room_seg,icon_seg,scale)
    for item in catalog_variants(fixtures(icon_seg,room_seg,1),gray):
        for field in ("cx","cy","width","height"):
            item[field] /= scale
        if not any(overlaps(item,other) for other in furniture):
            furniture.append(item)
    return furniture,prepared


def run_inference(image_bytes: bytes, filename: str) -> dict:
    """Full preprocessing → inference → postprocessing pipeline."""
    run_id = secrets.token_hex(12)
    t_total_start = time.perf_counter()
    warnings_list: list[str] = []

    # --- Preprocess ---
    t0 = time.perf_counter()
    with Image.open(io.BytesIO(image_bytes)) as source:
        # Keep opaque grayscale scans single-channel until each network's
        # input has been resized. Transparent pixels still need white paper.
        pil_image = (source.copy() if source.mode=="L" and "transparency" not in source.info
                     else paper_rgb(source))
    pil_image,inverted = normalize_canvas(pil_image)
    tensor, scale_info = preprocess(pil_image)
    tensor = tensor.to(_device)
    preprocess_ms = round((time.perf_counter() - t0) * 1000)

    orig_w     = scale_info["orig_w"]
    orig_h     = scale_info["orig_h"]
    proc_w     = scale_info["new_w"]
    proc_h     = scale_info["new_h"]
    scale      = scale_info["scale"]

    # --- Inference ---
    t0 = time.perf_counter()
    original_gray = np.asarray(pil_image if pil_image.mode=="L" else pil_image.convert("L"))
    compact = enlarged_print(pil_image,original_gray)
    soft_gray = not compact and soft_monochrome(pil_image,original_gray)
    bands = band_plan(original_gray,scale)
    vector = bands if bands is not None else vector_plan(original_gray,scale)
    bare = bare_linework(original_gray,scale,vector)
    if bare:
        # No unexplained ink beyond the printed walls, rails and swings.
        # The graph comes directly from these primitives, not semantic masks.
        room_seg = np.zeros((proc_h,proc_w),np.uint8)
        icon_seg = np.zeros_like(room_seg)
        junction_count = tiles = 0
        inference_ms = round((time.perf_counter()-t0)*1000)
        del tensor
    else:
        with _inference_lock:
            with torch.inference_mode():
                output = _model(tensor)   # [1, 44, H_padded, W_padded]
        inference_ms = round((time.perf_counter() - t0) * 1000)

        # --- Decode predictions ---
        t0 = time.perf_counter()
        pred = output[0]                             # [44, H_padded, W_padded]
        heatmaps     = pred[:NUM_HEATMAPS, :proc_h, :proc_w]      # already sigmoid
        rooms_logits = pred[NUM_HEATMAPS:NUM_HEATMAPS + NUM_ROOMS, :proc_h, :proc_w]
        icons_logits = pred[NUM_HEATMAPS + NUM_ROOMS:, :proc_h, :proc_w]

        room_seg = class_mask(rooms_logits)
        icon_seg = class_mask(icons_logits)

        # Junction count at thr=0.3
        junction_count = int((heatmaps.amax(dim=0) > 0.3).sum())
        del heatmaps, rooms_logits, icons_logits, pred, output, tensor
        with _inference_lock:
            tiles = 0 if compact else refine_masks(pil_image,room_seg,icon_seg,_model,_device,
                                                    tile_limit=1 if soft_gray else 2)
        inference_ms += round((time.perf_counter()-t0)*1000)
    t0 = time.perf_counter()

    # Room class activity
    room_classes_active: list[str] = []
    for i, name in enumerate(ROOM_CLASSES):
        if int((room_seg == i).sum()) > 0:
            room_classes_active.append(name)

    # Opening counts (icon segmentation pixel-level) + spatial candidates
    door_pixels   = int((icon_seg == 2).sum())
    window_pixels = int((icon_seg == 1).sum())
    opening_candidates_raw = extract_opening_candidates(icon_seg, scale, orig_w, orig_h, min_area_px=4)
    opening_candidates_raw_count = len(opening_candidates_raw)
    opening_candidates = group_opening_candidates(opening_candidates_raw, overlap_iou_thr=0.3)

    # Wall extraction + graph building
    gray = np.asarray(Image.fromarray(original_gray).resize((proc_w, proc_h), Image.BILINEAR))
    wall_data = run_wall_extraction(room_seg, scale, orig_w, orig_h, icon_seg, gray, vector)
    if vector is not None:
        opening_candidates = vector[1]
    else:
        opening_candidates = align_openings(opening_candidates, wall_data["segments"], original_gray, scale)
        opening_candidates = refine_windows(opening_candidates, wall_data["segments"], original_gray, scale)
        opening_candidates = separate_glazing(opening_candidates,original_gray,scale)
        if not inverted and max(orig_w,orig_h)>=850 and (gray>230).mean()>.58:
            opening_candidates=screen_openings(opening_candidates,room_seg,icon_seg,gray,scale)
            opening_candidates=partition_doors(opening_candidates,wall_data["segments"],room_seg,icon_seg,gray,scale)
        add_passages(opening_candidates,wall_data["portals"],scale)
    furniture,stairs,labels,dimensions = [],[],[],[]
    text_ms = 0
    wait_ms = 0
    if not bare:
        # Avoid redundant furniture crops on low-detail enlargements.
        compact = compact or soft_gray
        peaks = sheet_items(original_gray)
        if vector is None:
            opening_candidates=reconcile_openings(opening_candidates,peaks,original_gray,scale,
                                                  not inverted and max(orig_w,orig_h)>=850,room_seg,gray)
        stairs = detect_stairs(Image.fromarray(original_gray))
        hints = []
        printed_items = []
        # One in-flight HTTP image. Overlap the two independent CPU stages
        # only after releasing the large structural logits and tile buffers.
        with ThreadPoolExecutor(max_workers=1) as text_worker:
            text_image=Image.fromarray(original_gray) if soft_gray else pil_image
            task = text_worker.submit(_read_annotations,text_image,original_gray,stairs,hints,wall_data["segments"],
                                      opening_candidates,compact)
            furniture,prepared = _objects(pil_image,original_gray,gray,scale,room_seg,icon_seg,compact)
            waited = time.perf_counter()
            try:
                labels, dimensions, printed_items, text_ms = task.result()
            except (ImportError, RuntimeError, OSError) as exc:
                hints.clear()
                warnings_list.append(f"Plan text unavailable: {exc}")
            wait_ms = round((time.perf_counter()-waited)*1000)
        if hints or (max(orig_w,orig_h)>1024 and any(not s.get("direction_verified") for s in stairs)):
            verify_directions(original_gray,stairs,hints)
        stairs=screen_stairs(stairs,room_seg,icon_seg,scale,hints)
        for item in printed_items:
            if not any(overlaps(item,other) for other in furniture):
                furniture.append(item)
        furniture.extend(supplemental_items(pil_image,furniture,prepared,
                                          (original_gray,labels,icon_seg,scale)))
        furniture=mixed_items(pil_image,furniture,prepared,room_seg,icon_seg,scale,compact)
        reconcile_symbols(peaks,furniture,stairs,original_gray,gray,icon_seg,room_seg,scale)
        for stair in stairs:
            width, height = stair["width"], stair["run"]
            if stair["rotation"] % 180:
                width,height = height,width
            footprint = dict(cx=stair["cx"], cy=stair["cy"], width=width, height=height)
            box = stair.get("sourceBox")
            if box:
                footprint = dict(cx=box["x"]+box["width"]/2, cy=box["y"]+box["height"]/2,
                                 width=box["width"],height=box["height"])
            for item in furniture:
                if overlaps(footprint,item):
                    item["needs_review"] = True
    extraction_ms = max(0,round((time.perf_counter()-t0)*1000)-wait_ms)
    total_ms = round((time.perf_counter() - t_total_start) * 1000)

    result = {
        "schema_version": "1.1",
        "run_id": run_id,
        "provider": "Printed line drawing" if bare else "Local ML (hg_furukawa_original)",
        "model_checkpoint": Path(_checkpoint_path).name or CHECKPOINT_NAME,
        "input": {
            "filename": filename,
            "original_width": orig_w,
            "original_height": orig_h,
            "dark_canvas_normalized": inverted,
            "wall_source": "plan_bands" if bands is not None else "printed_vectors" if vector is not None else "segmentation",
            "semantic_inference": not bare,
            "processing_width": proc_w,
            "processing_height": proc_h,
            "scale": round(scale, 6),
            "coord_convention": (
                "segments_original_px are in ORIGINAL image pixels (graph-corrected). "
                "Back-project formula: orig_pixel = proc_pixel / scale"
            ),
        },
        "timings": {
            "preprocess_ms": preprocess_ms,
            "inference_ms":  inference_ms,
            "extraction_ms": extraction_ms,
            "total_ms":      total_ms,
        },
        "counts": {
            "wall_pixels":                wall_data["wall_pixels"],
            "wall_pct":                   wall_data["wall_pct"],
            "skeleton_pixels":            wall_data["skeleton_pixels"],
            "raw_hough_segments":         wall_data["raw_hough_segments"],
            # Legacy merge (for reference comparison)
            "merged_segments":            wall_data["merged_segments"],
            "h_segments":                 wall_data["h_segments"],
            "v_segments":                 wall_data["v_segments"],
            "diagonal_segments":          wall_data["diagonal_segments"],
            # Graph-corrected counts (what the adapter should use)
            "graph_segments":             wall_data["graph_segments"],
            "graph_h":                    wall_data["graph_h"],
            "graph_v":                    wall_data["graph_v"],
            "graph_d":                    wall_data["graph_d"],
            "graph_vertices":             wall_data["graph_vertices"],
            "graph_edges":                wall_data["graph_edges"],
            "graph_true_dangling":        wall_data["graph_true_dangling"],
            "graph_splits_intersections": wall_data["graph_splits_isect"],
            "graph_splits_tjunctions":    wall_data["graph_splits_tj"],
            "graph_degree_hist":          wall_data["graph_degree_hist"],
            # Other
            "junction_local_maxima_thr03": junction_count,
            "room_classes_active":        room_classes_active,
            "opening_candidates_count":   len(opening_candidates),
            "opening_candidates_before_grouping": opening_candidates_raw_count,
            "opening_candidates_ambiguous": sum(1 for c in opening_candidates if c.get("ambiguous", False)),
        },
        # Graph-corrected segments (primary — use these for wall creation)
        "segments_original_px": wall_data["segments"],
        # Legacy merged segments (secondary — for diagnostic comparison only)
        "segments_raw_merged_px": wall_data.get("segments_raw_merged", []),
        # Spatial opening candidates from icon segmentation
        "opening_candidates": opening_candidates,
        "furniture_candidates": furniture,
        "stair_candidates": stairs,
        "room_segmentation": {
            "class_names": ROOM_CLASSES,
            "note": (
                "argmax of room logits at model output resolution. "
                "Use scale to map to original pixels."
            ),
        },
        "icon_segmentation": {
            "class_names": ICON_CLASSES,
            "note": (
                "argmax of icon logits at model output resolution. "
                "Verified CubiCasa5K classes: "
                "0=Empty, 1=Window, 2=Door, 3=Closet, 4=Electrical Appliance, "
                "5=Toilet, 6=Sink, 7=Sauna Bench, 8=Fireplace, 9=Bathtub, 10=Chimney."
            ),
        },
        "opening_evidence": {
            "door_pixels":   door_pixels,
            "window_pixels": window_pixels,
            "note":          "Pixel counts from icon argmax. Use opening_candidates for spatial placement.",
        },
        "warnings": warnings_list,
        "room_labels": labels,
        "scale_suggestions": dimensions,
        "limitations": [
            "Opening host-wall assignment is done client-side (nearest wall heuristic).",
            "Room polygon reconstruction uses client-side findClosedLoops on the wall graph.",
            "Wall graph connectivity is validated by graph builder but may still have open ends in complex plans.",
        ],
    }
    if bare:
        result["counts"]["room_classes_active"] = []
        for field in ("opening_evidence","room_segmentation","icon_segmentation"):
            result[field]["note"] = "Geometry extracted from printed linework. No semantic scores."
    result["input"]["detail_tiles"] = tiles
    result["timings"]["ocr_ms"] = text_ms
    result["timings"]["ocr_wait_ms"] = wait_ms
    return result


# ===========================================================================
# HTTP Handler
# ===========================================================================

class _Handler(BaseHTTPRequestHandler):
    """Minimal HTTP/1.1 request handler — no Flask/FastAPI dependency."""

    # Silence default access log to keep terminal readable; remove to restore.
    def log_message(self, fmt: str, *args: object) -> None:
        pass

    # ------------------------------------------------------------------
    # CORS helpers
    # ------------------------------------------------------------------

    def _origin(self) -> str:
        return self.headers.get("Origin", "")

    def _origin_allowed(self, origin: str) -> bool:
        if "*" in ALLOWED_ORIGINS:
            return True
        return origin in ALLOWED_ORIGINS

    def _add_cors(self) -> None:
        origin = self._origin()
        if "*" in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin or "*")
            if origin:
                self.send_header("Vary", "Origin")
        elif origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Content-Type, Content-Disposition",
        )
        self.send_header("Access-Control-Max-Age", "3600")

    def _reject_origin(self) -> bool:
        """Return True (and send 403) when Origin is non-empty and not allowed."""
        origin = self._origin()
        if origin and not self._origin_allowed(origin):
            self._send_json({"error": "Origin not allowed"}, 403)
            return True
        return False

    # ------------------------------------------------------------------
    # Response helpers
    # ------------------------------------------------------------------

    def _send_json(self, obj: dict, status: int = 200) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._add_cors()
        self.end_headers()
        self.wfile.write(body)

    # ------------------------------------------------------------------
    # Routing
    # ------------------------------------------------------------------

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._add_cors()
        self.end_headers()

    def do_GET(self) -> None:
        if self.path in ("/", "/health"):
            if self.path == "/health" and self._reject_origin():
                return
            self._handle_health()
        else:
            if self._reject_origin():
                return
            self._send_json({"error": "Not found"}, 404)

    def do_POST(self) -> None:
        if self._reject_origin():
            return
        if self.path == "/convert":
            self._handle_convert()
        else:
            self._send_json({"error": "Not found"}, 404)

    # ------------------------------------------------------------------
    # GET /health
    # ------------------------------------------------------------------

    def _handle_health(self) -> None:
        device_name = str(_device)
        if _device is not None and _device.type == "cuda":
            try:
                gpu_name = torch.cuda.get_device_name(_device)
                device_name = f"cuda ({gpu_name})"
            except Exception:
                device_name = "cuda"
        self._send_json({
            "status": "ready",
            "pipeline_version": PIPELINE_VERSION,
            "model": "hg_furukawa_original",
            "checkpoint": Path(_checkpoint_path).name or CHECKPOINT_NAME,
            "device": device_name,
        })

    # ------------------------------------------------------------------
    # POST /convert
    # ------------------------------------------------------------------

    def _handle_convert(self) -> None:
        run_id = secrets.token_hex(12)

        # --- Check Content-Length early ---
        content_length_hdr = self.headers.get("Content-Length", "")
        if content_length_hdr:
            try:
                cl = int(content_length_hdr)
                if cl > MAX_IMAGE_BYTES + 65536:  # 15 MB + generous header headroom
                    self._send_json(
                        {"error": "Request body too large (max 15 MB image)", "run_id": run_id},
                        400,
                    )
                    return
            except ValueError:
                pass

        # --- Parse multipart/form-data ---
        content_type_hdr = self.headers.get("Content-Type", "")
        if not content_type_hdr.startswith("multipart/form-data"):
            self._send_json(
                {"error": "Expected multipart/form-data", "run_id": run_id}, 400
            )
            return

        # cgi.FieldStorage reads from rfile; wrap headers
        environ = {
            "REQUEST_METHOD": "POST",
            "CONTENT_TYPE": content_type_hdr,
        }
        try:
            form = cgi.FieldStorage(
                fp=self.rfile,
                headers=self.headers,
                environ=environ,
            )
        except Exception as exc:
            self._send_json(
                {"error": f"Failed to parse multipart body: {exc}", "run_id": run_id}, 400
            )
            return

        if "image" not in form:
            self._send_json(
                {"error": "Missing 'image' field in multipart form", "run_id": run_id}, 400
            )
            return

        field = form["image"]
        filename = getattr(field, "filename", None) or "upload"

        # Validate Content-Type of the part
        part_ct = field.headers.get("Content-Type", "") if field.headers else ""
        if part_ct and not part_ct.startswith("image/"):
            self._send_json(
                {"error": f"Unsupported image Content-Type: {part_ct}", "run_id": run_id}, 400
            )
            return

        image_bytes = field.file.read()

        # Size check
        if len(image_bytes) > MAX_IMAGE_BYTES:
            self._send_json(
                {"error": f"Image too large: {len(image_bytes)} bytes (max {MAX_IMAGE_BYTES})", "run_id": run_id},
                400,
            )
            return

        if len(image_bytes) == 0:
            self._send_json({"error": "Empty image file", "run_id": run_id}, 400)
            return

        # Decode and dimension check (use a temp file to satisfy PIL)
        tmpdir = tempfile.mkdtemp(prefix="ml_server_")
        try:
            try:
                pil_check = Image.open(io.BytesIO(image_bytes))
                w, h = pil_check.size
            except Exception as exc:
                self._send_json(
                    {"error": f"Cannot decode image: {exc}", "run_id": run_id}, 400
                )
                return

            max_pixels = int(os.environ.get("ENVISIONER_MAX_PIXELS", MAX_IMAGE_DIM**2))
            if w*h > max_pixels:
                self._send_json({"error": f"Image exceeds {max_pixels:,} pixels. Reduce the resolution and retry.",
                                 "run_id": run_id}, 400)
                return
            if w > MAX_IMAGE_DIM or h > MAX_IMAGE_DIM:
                self._send_json(
                    {
                        "error": (
                            f"Image dimensions {w}×{h} exceed maximum "
                            f"{MAX_IMAGE_DIM}×{MAX_IMAGE_DIM}"
                        ),
                        "run_id": run_id,
                    },
                    400,
                )
                return

            # --- Run inference ---
            try:
                result = run_inference(image_bytes, filename)
            except Exception as exc:
                import traceback
                traceback.print_exc()
                self._send_json(
                    {"error": f"Inference error: {exc}", "run_id": run_id}, 500
                )
                return

        finally:
            shutil.rmtree(tmpdir, ignore_errors=True)

        self._send_json(result, 200)


# ===========================================================================
# Model loading
# ===========================================================================

def load_model(checkpoint_path: str, device: torch.device) -> hg_furukawa_original:
    print(f"[ML Server] Loading model from {checkpoint_path} ...")
    checkpoint = torch.load(checkpoint_path, map_location="cpu", weights_only=False)

    # State dict may be nested (smoke_test uses 'model_state'; spec allows 'model_state_dict')
    if isinstance(checkpoint, dict):
        state_dict = (
            checkpoint.get("model_state_dict")
            or checkpoint.get("model_state")
            or checkpoint
        )
    else:
        state_dict = checkpoint

    # Infer n_classes from checkpoint
    n_classes = state_dict["conv4_.bias"].shape[0]

    model = hg_furukawa_original(n_classes=n_classes)
    model.load_state_dict(state_dict, strict=True)
    model.to(device)
    model.eval()

    n_params = sum(p.numel() for p in model.parameters())
    print(f"[ML Server] Loaded {n_params:,} parameters (strict=True, no missing/unexpected keys)")
    return model


# ===========================================================================
# Server lifecycle
# ===========================================================================

class _StoppableHTTPServer(HTTPServer):
    """HTTPServer with a clean shutdown flag."""

    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._stop_event = threading.Event()

    def serve_until_stopped(self) -> None:
        self.socket.settimeout(1.0)
        while not self._stop_event.is_set():
            try:
                self.handle_request()
            except OSError:
                pass

    def stop(self) -> None:
        self._stop_event.set()


def _resolve_checkpoint(path: str) -> Path:
    """Resolve checkpoint path: absolute or relative to CWD or script dir."""
    p = Path(path)
    if p.is_absolute() and p.exists():
        return p
    if p.exists():
        return p.resolve()
    alt = _SCRIPT_DIR / p
    if alt.exists():
        return alt.resolve()
    raise FileNotFoundError(f"Checkpoint not found: {path}")


def _existing_model_ready(host, port, checkpoint, device):
    connection = HTTPConnection("127.0.0.1" if host in ("", "0.0.0.0") else host,
                                port, timeout=2)
    try:
        connection.request("GET", "/health")
        response = connection.getresponse()
        if response.status != 200:
            return False
        data = json.loads(response.read(4096))
        return (isinstance(data, dict) and data.get("status") == "ready"
                and data.get("model") == "hg_furukawa_original"
                and data.get("pipeline_version") == PIPELINE_VERSION
                and data.get("checkpoint") == checkpoint.name
                and str(data.get("device", "")).split(" ")[0] == device.type)
    except (OSError, HTTPException, ValueError):
        return False
    finally:
        connection.close()


def main() -> None:
    global _model, _device, _checkpoint_path

    parser = argparse.ArgumentParser(
        description="CubiCasa5K Local ML Inference Server"
    )
    parser.add_argument(
        "--checkpoint",
        default=str(_SCRIPT_DIR / "models" / "envisioner_review.pkl"),
        help="Path to .pkl checkpoint file",
    )
    parser.add_argument(
        "--device",
        default="auto",
        choices=["auto", "cuda", "cpu"],
        help="Compute device (default: auto)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("PORT", "7437")),
        help="Port to listen on (default: $PORT or 7437)",
    )
    parser.add_argument(
        "--host",
        default=os.environ.get("HOST", "127.0.0.1"),
        help="Host/bind address (default: $HOST or 127.0.0.1)",
    )
    args = parser.parse_args()

    # --- Resolve device ---
    if args.device == "auto":
        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    else:
        device = torch.device(args.device)
    _device = device

    # --- Resolve checkpoint ---
    try:
        ckpt_path = _resolve_checkpoint(args.checkpoint)
    except FileNotFoundError as exc:
        print(f"[ML Server] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
    _checkpoint_path = str(ckpt_path)

    try:
        server = _StoppableHTTPServer((args.host, args.port), _Handler)
    except OSError as exc:
        address_busy = exc.errno == errno.EADDRINUSE or getattr(exc, "winerror", None) == 10048
        if (address_busy or getattr(exc, "winerror", None) == 10013) and _existing_model_ready(
                args.host, args.port, ckpt_path, device):
            print(f"Envisioner model is already running and ready on port {args.port}.")
            return
        if address_busy:
            sys.exit(f"Port {args.port} is in use. Could not verify the requested Envisioner model there.")
        sys.exit(f"Cannot start Envisioner on {args.host}:{args.port}: {exc}")

    with server:
        _serve_model(server, device)


def _serve_model(server, device):
    global _model
    # --- Load model ---
    try:
        torch.set_num_threads(max(1,int(os.environ.get("ENVISIONER_CPU_THREADS","2"))))
        cv2.setNumThreads(1)
        if device.type=="cpu" and os.environ.get("ENVISIONER_BACKEND")=="onnx":
            from onnx_cpu import structural_predictor
            _model = structural_predictor(_checkpoint_path)
        else:
            _model = load_model(_checkpoint_path, device)
        classifier()
        dense_filters()
        production_model()
        catalog_model()
        mixed_model()
        load_sheet()
        band_predictor()
        window_classifier()
        if device.type=="cpu" and os.environ.get("ENVISIONER_PROFILE_CPU")=="1":
            from cpu_profile import instrument
            instrument(globals(),log=True)
    except Exception as exc:
        import traceback
        print(f"[ML Server] ERROR loading model: {exc}", file=sys.stderr)
        traceback.print_exc()
        sys.exit(1)

    # --- Device label for banner ---
    device_label = str(device)
    if device.type == "cuda":
        try:
            gpu_name = torch.cuda.get_device_name(device)
            device_label = f"cuda ({gpu_name})"
        except Exception:
            device_label = "cuda"

    print(f"[ML Server] Model loaded. Device: {device_label}")
    host, port = server.server_address
    print(f"[ML Server] Listening on http://{host}:{port}")
    print(
        f"[ML Server] Allowed origins: "
        + ", ".join(sorted(ALLOWED_ORIGINS))
    )

    # --- Start server ---

    def _shutdown(sig, frame):
        print("\n[ML Server] Shutting down gracefully...")
        server.stop()

    signal.signal(signal.SIGINT,  _shutdown)
    signal.signal(signal.SIGTERM, _shutdown)

    try:
        server.serve_until_stopped()
    finally:
        print("[ML Server] Stopped.")


if __name__ == "__main__":
    main()
