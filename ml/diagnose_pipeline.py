"""
diagnose_pipeline.py — Live end-to-end pipeline diagnosis.
Runs against the ML server at port 7437, saves intermediate data,
and reports stage-by-stage counts.

Usage:
    python ml/diagnose_pipeline.py <image_path> [--reflen <metres>]

The script simulates the browser coordinate transform with the same calibration
the user would draw: a reference line across the full image width.
"""

import io
import json
import math
import sys
import time
from pathlib import Path

import requests

PORT = 7437
BASE = f"http://127.0.0.1:{PORT}"

# ---------------------------------------------------------------------------
# 1. Load image and send to server
# ---------------------------------------------------------------------------

def run_inference(image_path: str) -> dict:
    img_bytes = Path(image_path).read_bytes()
    r = requests.post(
        f"{BASE}/convert",
        files={"image": (Path(image_path).name, img_bytes, "image/jpeg")},
        timeout=120,
    )
    r.raise_for_status()
    return r.json()

# ---------------------------------------------------------------------------
# 2. Simulate client-side coordinate transform
# ---------------------------------------------------------------------------

def make_coord_transform(ppm_original: float, proc_w: int, proc_h: int, img_scale: float):
    """Mirror of makeCoordTransform in planToEnvisioner.js"""
    ppm = ppm_original * img_scale
    cx = proc_w / 2
    cy = proc_h / 2

    def proc_to_world(px: float, py: float):
        return {
            "x": round((px - cx) / ppm, 3),
            "y": round(-(py - cy) / ppm, 3),  # Y inverted
        }

    def world_to_proc(wx: float, wy: float):
        return {
            "x": wx * ppm + cx,
            "y": -wy * ppm + cy,
        }

    return {"ppm": ppm, "cx": cx, "cy": cy,
            "proc_to_world": proc_to_world, "world_to_proc": world_to_proc}

def snap_endpoints(walls: list, tol: float) -> list:
    """Mirror of _snapEndpoints in planToEnvisioner.js"""
    points = []
    def snap(p):
        for pt in points:
            if math.hypot(pt["x"] - p["x"], pt["y"] - p["y"]) <= tol:
                return pt
        np_ = {"x": p["x"], "y": p["y"]}
        points.append(np_)
        return np_
    result = []
    for w in walls:
        result.append({**w, "start": dict(snap(w["start"])), "end": dict(snap(w["end"]))})
    return result

def build_world_walls(resp: dict, ppm_original: float) -> tuple:
    """
    Reproduce browser's wall-building from server response.
    Returns (xform, world_walls_before_snap, world_walls_after_snap).
    """
    inp = resp["input"]
    proc_w = inp["processing_width"]
    proc_h = inp["processing_height"]
    img_scale = inp["scale"]

    xform = make_coord_transform(ppm_original, proc_w, proc_h, img_scale)
    segs_orig = resp.get("segments_original_px", [])

    # Convert orig_px → proc_px → world
    world_segs = []
    for s in segs_orig:
        px1 = s["x1"] * img_scale
        py1 = s["y1"] * img_scale
        px2 = s["x2"] * img_scale
        py2 = s["y2"] * img_scale
        p1 = xform["proc_to_world"](px1, py1)
        p2 = xform["proc_to_world"](px2, py2)
        world_segs.append({"start": p1, "end": p2,
                           "length": round(math.hypot(p2["x"]-p1["x"], p2["y"]-p1["y"]), 3)})

    # Filter short
    min_len = 0.2
    world_segs = [s for s in world_segs if s["length"] >= min_len]

    schema_ver = resp.get("schema_version", "1.0")
    snap_tol = 0.05 if schema_ver != "1.0" else 0.20

    snapped = snap_endpoints(world_segs, snap_tol)
    return xform, world_segs, snapped

# ---------------------------------------------------------------------------
# 3. Count unique endpoints and check connectivity
# ---------------------------------------------------------------------------

def endpoint_analysis(walls: list, tol: float) -> dict:
    """Count unique vertices and their degrees."""
    vertices = []
    def find_or_add(p):
        for i, v in enumerate(vertices):
            if math.hypot(v["x"] - p["x"], v["y"] - p["y"]) <= tol:
                return i
        vertices.append({"x": p["x"], "y": p["y"], "degree": 0})
        return len(vertices) - 1

    for w in walls:
        ui = find_or_add(w["start"])
        vi = find_or_add(w["end"])
        if ui != vi:
            vertices[ui]["degree"] += 1
            vertices[vi]["degree"] += 1

    degree_hist = {}
    for v in vertices:
        d = v["degree"]
        degree_hist[d] = degree_hist.get(d, 0) + 1

    dangling = sum(1 for v in vertices if v["degree"] == 1)
    isolated = sum(1 for v in vertices if v["degree"] == 0)

    return {
        "num_vertices": len(vertices),
        "degree_hist": degree_hist,
        "dangling": dangling,
        "isolated": isolated,
        "vertices": vertices,
    }

# ---------------------------------------------------------------------------
# 4. Main
# ---------------------------------------------------------------------------

def main():
    if len(sys.argv) < 2:
        print("Usage: python ml/diagnose_pipeline.py <image_path> [--reflen <metres>]")
        sys.exit(1)

    image_path = sys.argv[1]

    # Reference length: allow override
    ref_len_m = 10.0  # default: assume 10m reference across full image width
    if "--reflen" in sys.argv:
        idx = sys.argv.index("--reflen")
        ref_len_m = float(sys.argv[idx + 1])

    # --- Server health check ---
    try:
        health = requests.get(f"{BASE}/health", timeout=5).json()
        print(f"[A] Server: {health}")
    except Exception as e:
        print(f"[ERROR] Server not reachable: {e}")
        sys.exit(1)

    # --- Run inference ---
    print(f"[B] Running inference on: {image_path}")
    t0 = time.perf_counter()
    resp = run_inference(image_path)
    elapsed = round((time.perf_counter() - t0) * 1000)
    print(f"    Done in {elapsed}ms")

    # --- Server-side counts ---
    counts = resp.get("counts", {})
    inp = resp["input"]
    orig_w = inp["original_width"]
    orig_h = inp["original_height"]
    proc_w = inp["processing_width"]
    proc_h = inp["processing_height"]
    img_scale = inp["scale"]

    print(f"\n[C] Server-side counts:")
    print(f"    Image:          {orig_w}×{orig_h}px → proc {proc_w}×{proc_h}px (scale={img_scale:.4f})")
    print(f"    Raw Hough:      {counts.get('raw_hough_segments', '?')}")
    print(f"    Merged legacy:  {counts.get('merged_segments', '?')}")
    print(f"    Graph segments: {counts.get('graph_segments', '?')}")
    print(f"    Graph vertices: {counts.get('graph_vertices', '?')}")
    print(f"    Graph edges:    {counts.get('graph_edges', '?')}")
    print(f"    True dangling:  {counts.get('graph_true_dangling', '?')}")
    print(f"    Degree hist:    {counts.get('graph_degree_hist', '?')}")
    print(f"    Wall pixels:    {counts.get('wall_pixels', '?')}")
    print(f"    Skeleton px:    {counts.get('skeleton_pixels', '?')}")
    segs = resp.get("segments_original_px", [])
    print(f"    segments_original_px count: {len(segs)}")

    if segs:
        print(f"\n[D] First 5 segments (original px):")
        for s in segs[:5]:
            print(f"    ({s['x1']},{s['y1']}) → ({s['x2']},{s['y2']}) len={s.get('length_px','?'):.1f} orient={s.get('orientation','?')}")

    # --- Simulate browser calibration ---
    # Use full image width as reference line (a horizontal line across the whole image)
    # ppm_original = image_width / ref_len_m
    ppm_original = orig_w / ref_len_m
    print(f"\n[E] Browser simulation:")
    print(f"    Reference: {orig_w}px across the full image = {ref_len_m}m")
    print(f"    ppm_original = {ppm_original:.2f} px/m (original space)")
    ppm_proc = ppm_original * img_scale
    print(f"    ppm_proc     = {ppm_proc:.2f} px/m (processing space)")

    xform, world_before, world_after = build_world_walls(resp, ppm_original)

    print(f"\n[F] World walls (after snap, min_len>=0.2m, snapTol=0.05m):")
    print(f"    Count: {len(world_after)}")
    if world_after:
        xs = [w["start"]["x"] for w in world_after] + [w["end"]["x"] for w in world_after]
        ys = [w["start"]["y"] for w in world_after] + [w["end"]["y"] for w in world_after]
        print(f"    X range: [{min(xs):.2f}, {max(xs):.2f}]m")
        print(f"    Y range: [{min(ys):.2f}, {max(ys):.2f}]m")
        print(f"    Length range: [{min(w['length'] for w in world_after):.2f}, {max(w['length'] for w in world_after):.2f}]m")
        print(f"    First 5 walls (world):")
        for w in world_after[:5]:
            print(f"      ({w['start']['x']:.2f},{w['start']['y']:.2f})→({w['end']['x']:.2f},{w['end']['y']:.2f}) len={w['length']:.2f}m")

    # --- Endpoint analysis ---
    print(f"\n[G] Endpoint analysis (snapTol=0.15m, the findClosedLoops tolerance):")
    ea = endpoint_analysis(world_after, tol=0.15)
    print(f"    Unique vertices: {ea['num_vertices']}")
    print(f"    Degree histogram: {ea['degree_hist']}")
    print(f"    Dangling (deg=1): {ea['dangling']}")
    print(f"    Isolated (deg=0): {ea['isolated']}")

    # Degree-1 vertices indicate open ends that break room closure
    if ea['dangling'] > 0:
        print(f"\n    Dangling endpoint positions:")
        for v in ea['vertices']:
            if v['degree'] == 1:
                print(f"      ({v['x']:.3f}, {v['y']:.3f})")

    # --- Opening candidates ---
    cands = resp.get("opening_candidates", [])
    print(f"\n[H] Opening candidates: {len(cands)}")
    for c in cands[:10]:
        print(f"    type={c['type']} area={c.get('area_proc_px','?')}px²")

    # --- Save full response ---
    out_path = Path(image_path).parent / f"diag_{Path(image_path).stem}.json"
    out_path.write_text(json.dumps(resp, indent=2))
    print(f"\n[I] Full response saved to: {out_path}")

    print(f"\n=== STAGE DIAGNOSIS ===")
    n_segs = len(segs)
    n_walls = len(world_after)
    n_vertices = ea['num_vertices']
    n_dangling = ea['dangling']

    print(f"A. Recognition:   wall_pixels={counts.get('wall_pixels','?')}")
    print(f"B. Extraction:    skeleton={counts.get('skeleton_pixels','?')} → raw_hough={counts.get('raw_hough_segments','?')} → graph_segs={counts.get('graph_segments','?')}")
    print(f"C. Graph:         {n_walls} world walls, {n_vertices} unique vertices, {n_dangling} dangling")
    print(f"D. Adapter:       Can rooms form? {'YES — no isolated vertices' if ea['isolated']==0 else 'UNLIKELY — isolated vertices exist'}")

    if n_dangling == n_vertices * 2 / (n_walls > 0 and n_walls or 1):
        print(f"   ALERT: All endpoints are dangling — walls are disconnected!")
    elif n_dangling > n_walls:
        print(f"   WARNING: Many dangling endpoints — topology likely broken")
    else:
        print(f"   OK: Some dangling is normal (door gaps, exterior wall ends)")


if __name__ == "__main__":
    main()

