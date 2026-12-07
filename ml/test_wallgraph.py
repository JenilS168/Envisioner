"""
test_wallgraph.py — Unit tests for wallgraph.py

Runs with: D:\Envisioner\ml_env2\Scripts\python.exe ml\test_wallgraph.py

Covers:
  - Simple closed rectangle (4 segments → 4 vertices, 4 edges, 0 dangling)
  - T-junction: partition hits outer wall interior → split + 0 dangling
  - Intersection: two crossing segments → 4 sub-edges
  - Near-miss corners: endpoints within snap_px → merged
  - Endpoints outside snap_px: NOT merged (walls stay separate)
  - True diagonal preserved
  - Collinear duplicate removed
  - Opening candidate extraction from mock icon_seg
"""

import sys
import os
import math
import numpy as np

# Add ml/ to path so wallgraph imports work
sys.path.insert(0, os.path.join(os.path.dirname(__file__)))

from wallgraph import build_wall_graph, extract_opening_candidates, group_opening_candidates

PASS = "✓"
FAIL = "✗"
_errors: list[str] = []


def _ok(cond: bool, msg: str) -> None:
    if cond:
        print(f"  {PASS} {msg}")
    else:
        print(f"  {FAIL} {msg}")
        _errors.append(msg)


def _r3(v: float) -> float:
    return round(v * 1000) / 1000


# ---------------------------------------------------------------------------
# Test 1: Closed rectangle (4 wall segments, no near-miss corners)
# ---------------------------------------------------------------------------
def test_rectangle():
    print("Test 1: Closed rectangle")
    # 10×10 pixel square — corners exactly touch
    segs = [
        [0, 0, 10, 0],   # bottom
        [10, 0, 10, 10], # right
        [10, 10, 0, 10], # top
        [0, 10, 0, 0],   # left
    ]
    vertices, graph_segs, stats = build_wall_graph(segs, snap_px=1.0, min_len_px=2.0)
    _ok(stats.vertices == 4, f"vertices=4, got {stats.vertices}")
    _ok(stats.edges == 4, f"edges=4, got {stats.edges}")
    _ok(stats.true_dangling == 0, f"true_dangling=0, got {stats.true_dangling}")


# ---------------------------------------------------------------------------
# Test 2: Near-miss corners (endpoints within snap_px → merged)
# ---------------------------------------------------------------------------
def test_near_miss_corners():
    print("Test 2: Near-miss corners")
    # Horizontal wall: (0,0)→(100,0)
    # Vertical wall:   (98,2)→(98,100)   — corner is 2px from (100,0) and 2px from (98,0)
    segs = [
        [0, 0, 100, 0],
        [98, 2, 98, 100],
    ]
    vertices, graph_segs, stats = build_wall_graph(segs, snap_px=5.0, min_len_px=2.0)
    # With snap_px=5, the gap between (100,0) and (98,2) is sqrt(4+4)≈2.83 → should snap
    _ok(stats.vertices == 3, f"vertices=3 (bottom-left, top-right shared, top-right V), got {stats.vertices}")
    _ok(stats.true_dangling <= 2, f"true_dangling≤2 (open ends only), got {stats.true_dangling}")


# ---------------------------------------------------------------------------
# Test 3: Endpoints outside snap_px (must NOT merge)
# ---------------------------------------------------------------------------
def test_no_spurious_merge():
    print("Test 3: Endpoints outside snap_px — no spurious merge")
    # Two parallel walls 20px apart — their endpoints are >10px apart
    segs = [
        [0, 0, 100, 0],
        [0, 20, 100, 20],
    ]
    vertices, graph_segs, stats = build_wall_graph(segs, snap_px=5.0, min_len_px=2.0)
    _ok(stats.vertices == 4, f"vertices=4 (all separate), got {stats.vertices}")
    _ok(stats.edges == 2, f"edges=2, got {stats.edges}")
    _ok(stats.true_dangling == 4, f"true_dangling=4 (all ends open), got {stats.true_dangling}")


# ---------------------------------------------------------------------------
# Test 4: T-junction — partition hits outer wall interior
# ---------------------------------------------------------------------------
def test_tjunction():
    print("Test 4: T-junction (partition endpoint close to wall interior)")
    # Outer wall: (0,0)→(100,0)
    # Partition:  (50,8)→(50,80)  — top endpoint is 8px from (50,0) on outer wall
    segs = [
        [0, 0, 100, 0],
        [50, 8, 50, 80],
    ]
    vertices, graph_segs, stats = build_wall_graph(segs, snap_px=10.0, min_len_px=2.0)
    # The T-junction splitter should detect (50,8) is within 10px of (50,0) on outer wall
    # and either snap the endpoint to (50,0) or split the outer wall at (50,0)
    # Result: outer wall is split into two halves, partition connects to the junction
    _ok(stats.vertices >= 4, f"vertices≥4 (corners + junction), got {stats.vertices}")
    _ok(stats.edges >= 3, f"edges≥3 (split outer + partition), got {stats.edges}")
    _ok(stats.true_dangling <= 3, f"true_dangling≤3, got {stats.true_dangling}")


# ---------------------------------------------------------------------------
# Test 5: Intersection — two crossing segments
# ---------------------------------------------------------------------------
def test_intersection():
    print("Test 5: Intersection (crossing segments)")
    # Horizontal: (0,50)→(100,50)
    # Vertical:   (50,0)→(50,100)
    segs = [
        [0, 50, 100, 50],
        [50, 0, 50, 100],
    ]
    vertices, graph_segs, stats = build_wall_graph(segs, snap_px=2.0, min_len_px=2.0)
    # They cross at (50,50): each should be split into 2 sub-segments → 4 edges, 5 vertices
    _ok(stats.splits_at_intersections >= 2, f"splits_at_intersections≥2, got {stats.splits_at_intersections}")
    _ok(stats.vertices == 5, f"vertices=5 (4 ends + 1 crossing), got {stats.vertices}")
    _ok(stats.edges == 4, f"edges=4 (4 half-segments), got {stats.edges}")
    _ok(stats.true_dangling == 4, f"true_dangling=4 (4 open outer ends), got {stats.true_dangling}")


# ---------------------------------------------------------------------------
# Test 6: Collinear duplicate removed
# ---------------------------------------------------------------------------
def test_duplicate_removed():
    print("Test 6: Collinear duplicate removed")
    # Same segment twice (identical endpoints)
    segs = [
        [0, 0, 100, 0],
        [0, 0, 100, 0],
    ]
    vertices, graph_segs, stats = build_wall_graph(segs, snap_px=2.0, min_len_px=2.0)
    _ok(stats.edges == 1, f"edges=1 (duplicate removed), got {stats.edges}")


# ---------------------------------------------------------------------------
# Test 7: True diagonal preserved
# ---------------------------------------------------------------------------
def test_diagonal_preserved():
    print("Test 7: True diagonal preserved")
    segs = [
        [0, 0, 100, 100],  # 45° diagonal
    ]
    vertices, graph_segs, stats = build_wall_graph(segs, snap_px=2.0, min_len_px=2.0)
    _ok(stats.edges == 1, f"edges=1 (diagonal kept), got {stats.edges}")
    if graph_segs:
        ori = graph_segs[0][4]
        _ok(ori == "D", f"orientation='D', got '{ori}'")


# ---------------------------------------------------------------------------
# Test 8: Closed rectangle with near-miss corners (realistic case)
# ---------------------------------------------------------------------------
def test_rectangle_near_miss():
    print("Test 8: Rectangle with near-miss corners (Hough drift simulation)")
    # Simulate real Hough output: each corner is ~5px off
    # Bottom: ends at x=98 instead of x=100
    # Right: starts at x=102 instead of x=100 (2px gap from bottom end)
    # etc.
    segs = [
        [2,  2,  98, 2 ],   # bottom  (should connect at left≈(0,0) and right≈(100,0))
        [102, 3, 102, 97],  # right
        [100, 100, 3, 100], # top (reversed direction)
        [0,  98, 0,  4],   # left
    ]
    vertices, graph_segs, stats = build_wall_graph(segs, snap_px=8.0, min_len_px=2.0)
    _ok(stats.vertices == 4, f"vertices=4 (corners merged), got {stats.vertices}")
    _ok(stats.edges == 4, f"edges=4, got {stats.edges}")
    _ok(stats.true_dangling == 0, f"true_dangling=0 (fully closed), got {stats.true_dangling}")


# ---------------------------------------------------------------------------
# Test 9: Opening candidates from mock icon_seg
# ---------------------------------------------------------------------------
def test_opening_candidates():
    print("Test 9: Opening candidates from icon_seg")
    # 50×50 icon seg, all Empty(0) except:
    #   - 5×5 block at (10,10): Door (class 2)
    #   - 3×5 block at (30,20): Window (class 1)
    icon_seg = np.zeros((50, 50), dtype=np.int32)
    icon_seg[10:15, 10:15] = 2   # door
    icon_seg[20:25, 30:33] = 1   # window

    cands = extract_opening_candidates(icon_seg, scale=0.5, orig_w=100, orig_h=100, min_area_px=4)
    types = [c["type"] for c in cands]
    _ok("door" in types, f"door candidate found, types={types}")
    _ok("window" in types, f"window candidate found, types={types}")

    door = next((c for c in cands if c["type"] == "door"), None)
    if door:
        # Centroid at proc (12,12) → orig (12/0.5=24, 24)
        _ok(abs(door["centroid_orig_px"]["x"] - 24) <= 2, f"door centroid_orig_px.x≈24, got {door['centroid_orig_px']['x']}")
        _ok(door["evidence"] == "icon_segmentation_argmax", f"evidence field set")

    window = next((c for c in cands if c["type"] == "window"), None)
    if window:
        _ok(window["area_proc_px"] == 15, f"window area=15px, got {window['area_proc_px']}")


# ---------------------------------------------------------------------------
# Test 10: group_opening_candidates — deduplication of overlapping same-type
# ---------------------------------------------------------------------------
def test_group_opening_candidates_dedup():
    print("Test 10: group_opening_candidates — same-type overlap dedup")
    # Two heavily-overlapping door candidates (IoU > 0.3)
    def _cand(type_, x1, y1, x2, y2, area):
        return {
            "type": type_,
            "icon_class": 2 if type_ == "door" else 1,
            "centroid_proc_px": {"x": (x1+x2)/2, "y": (y1+y2)/2},
            "centroid_orig_px": {"x": (x1+x2)/2, "y": (y1+y2)/2},
            "bbox_proc_px": {"x1": x1, "y1": y1, "x2": x2, "y2": y2},
            "bbox_orig_px": {"x1": x1, "y1": y1, "x2": x2, "y2": y2},
            "area_proc_px": area,
            "evidence": "icon_segmentation_argmax",
        }

    cands = [
        _cand("door", 10, 10, 30, 30, 400),  # large door
        _cand("door", 12, 12, 28, 28, 256),  # smaller door, heavily overlapping
        _cand("window", 60, 60, 80, 80, 400),  # separate window (no overlap)
    ]
    grouped = group_opening_candidates(cands, overlap_iou_thr=0.3)
    _ok(len(grouped) == 2, f"2 groups (1 door group + 1 window), got {len(grouped)}")
    door_group = next((g for g in grouped if g["type"] == "door"), None)
    _ok(door_group is not None, "door group present")
    if door_group:
        _ok(door_group["group_size"] == 2, f"door group_size=2, got {door_group['group_size']}")
        _ok(door_group["area_proc_px"] == 400, f"largest door selected (area=400), got {door_group['area_proc_px']}")
        _ok(door_group["ambiguous"] is False, f"not ambiguous (same type), got {door_group['ambiguous']}")


# ---------------------------------------------------------------------------
# Test 11: group_opening_candidates — ambiguous door/window conflict
# ---------------------------------------------------------------------------
def test_group_opening_candidates_ambiguous():
    print("Test 11: group_opening_candidates — ambiguous door/window conflict")
    def _cand(type_, x1, y1, x2, y2, area):
        return {
            "type": type_,
            "icon_class": 2 if type_ == "door" else 1,
            "centroid_proc_px": {"x": (x1+x2)/2, "y": (y1+y2)/2},
            "centroid_orig_px": {"x": (x1+x2)/2, "y": (y1+y2)/2},
            "bbox_proc_px": {"x1": x1, "y1": y1, "x2": x2, "y2": y2},
            "bbox_orig_px": {"x1": x1, "y1": y1, "x2": x2, "y2": y2},
            "area_proc_px": area,
            "evidence": "icon_segmentation_argmax",
        }

    cands = [
        _cand("door",   10, 10, 30, 30, 300),
        _cand("window", 12, 12, 28, 28, 256),  # overlaps door → conflict
    ]
    grouped = group_opening_candidates(cands, overlap_iou_thr=0.3)
    _ok(len(grouped) == 1, f"1 group (merged door+window), got {len(grouped)}")
    if grouped:
        g = grouped[0]
        _ok(g["ambiguous"] is True, f"ambiguous=True for door/window conflict, got {g['ambiguous']}")
        _ok("ambiguous_types" in g, f"ambiguous_types field present")
        _ok(g["group_size"] == 2, f"group_size=2, got {g['group_size']}")
        _ok(g["type"] == "door", f"largest (door, area=300) selected, got {g['type']}")


# ---------------------------------------------------------------------------
# Run all tests
# ---------------------------------------------------------------------------

def test_fragmented_run():
    pieces = [[10*i, 0, 10*(i+1), 0] for i in range(64)]
    _, _, stats = build_wall_graph(pieces, snap_px=1)
    _ok(stats.edges == 1 and stats.vertices == 2, "64 straight fragments form one wall")
    pieces.append([320, 0, 320, 50])
    _, _, stats = build_wall_graph(pieces, snap_px=1)
    _ok(stats.edges == 3 and stats.degree_hist.get(3) == 1, "T-junction survives simplification")


if __name__ == "__main__":
    print("=" * 60)
    print("wallgraph unit tests")
    print("=" * 60)

    test_fragmented_run()
    test_rectangle()
    test_near_miss_corners()
    test_no_spurious_merge()
    test_tjunction()
    test_intersection()
    test_duplicate_removed()
    test_diagonal_preserved()
    test_rectangle_near_miss()
    test_opening_candidates()
    test_group_opening_candidates_dedup()
    test_group_opening_candidates_ambiguous()

    print("=" * 60)
    if _errors:
        print(f"FAILED: {len(_errors)} assertion(s):")
        for e in _errors:
            print(f"  {FAIL} {e}")
        sys.exit(1)
    else:
        print(f"ALL PASSED (12 tests)")

