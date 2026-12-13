"""
wallgraph.py — Canonical wall-graph builder for the CubiCasa ML pipeline.

Converts raw HoughLinesP segments (in model processing-pixel space) into a
topologically-correct planar graph with:
  • Endpoint clustering (Union-Find, snap_px tolerance)
  • T-junction detection and segment splitting
  • Segment-segment intersection detection and splitting
  • Duplicate/degenerate edge removal
  • Opening-candidate extraction from icon segmentation
  • Degree-distribution connectivity diagnostics

All geometry is performed in PROCESSING-pixel space (before back-projection to
original-image coordinates) so that pixel distances are meaningful and consistent.

Usage::

    from wallgraph import build_wall_graph, extract_opening_candidates, group_opening_candidates

    vertices, graph_segs, stats = build_wall_graph(
        raw_segs_proc_px,   # list of [x1,y1,x2,y2]
        snap_px=10.0,
        min_len_px=5.0,
        t_junction_snap_px=8.0,
    )
    opening_candidates = extract_opening_candidates(
        icon_seg, scale, orig_w, orig_h,
        min_area_px=4,
    )
"""

from __future__ import annotations

import math
from typing import NamedTuple

import cv2
import numpy as np


# ---------------------------------------------------------------------------
# Public types
# ---------------------------------------------------------------------------

class Vertex(NamedTuple):
    x: float
    y: float


class GraphSegment(NamedTuple):
    u: int     # vertex index
    v: int     # vertex index
    x1: float
    y1: float
    x2: float
    y2: float
    orientation: str   # "H" | "V" | "D"
    length_px: float


class GraphStats(NamedTuple):
    raw_input_count: int
    after_intersection_split: int
    after_tjunction_split: int
    vertices: int
    edges: int
    degree_hist: dict  # degree → count
    splits_at_intersections: int
    splits_at_tjunctions: int
    # Degree-aware dangling: endpoints with vertex degree == 1
    true_dangling: int


# ---------------------------------------------------------------------------
# Internal geometry helpers
# ---------------------------------------------------------------------------

_EPS = 1e-8


def _seg_angle_deg(x1: float, y1: float, x2: float, y2: float) -> float:
    """Angle of segment in degrees, normalized to [0, 180)."""
    return math.degrees(math.atan2(y2 - y1, x2 - x1)) % 180


def _orientation(x1: float, y1: float, x2: float, y2: float,
                 h_tol: float = 10.0, v_tol: float = 10.0) -> str:
    angle = _seg_angle_deg(x1, y1, x2, y2)
    angle_norm = min(angle, 180 - angle)
    if angle_norm <= h_tol:
        return "H"
    if abs(angle_norm - 90) <= v_tol:
        return "V"
    return "D"


def _seg_seg_intersect(
    ax1: float, ay1: float, ax2: float, ay2: float,
    bx1: float, by1: float, bx2: float, by2: float,
    endpoint_eps: float = 0.1,
) -> tuple[float, float] | None:
    """
    Parametric intersection (tA, tB) of segments A and B.
    Returns None if parallel or if the intersection is at or beyond an endpoint
    The fractional exclusion is capped at two processing pixels so a long
    exterior wall cannot hide a printed junction near the end of a partition.
    """
    dx1, dy1 = ax2 - ax1, ay2 - ay1
    dx2, dy2 = bx2 - bx1, by2 - by1
    denom = dx1 * dy2 - dy1 * dx2
    if abs(denom) < _EPS:
        return None  # parallel or collinear
    dx3 = bx1 - ax1
    dy3 = by1 - ay1
    tA = (dx3 * dy2 - dy3 * dx2) / denom
    tB = (dx3 * dy1 - dy3 * dx1) / denom
    eps_a = min(endpoint_eps, 2 / math.hypot(dx1, dy1))
    eps_b = min(endpoint_eps, 2 / math.hypot(dx2, dy2))
    if eps_a < tA < 1 - eps_a and eps_b < tB < 1 - eps_b:
        return tA, tB
    return None


def _point_to_seg_dist_and_t(
    px: float, py: float,
    ax: float, ay: float,
    bx: float, by: float,
) -> tuple[float, float]:
    """
    Returns (distance, t) of point P projected onto segment [A,B].
    t is parametric position on AB; distance is perpendicular distance.
    """
    dx, dy = bx - ax, by - ay
    len_sq = dx * dx + dy * dy
    if len_sq < _EPS:
        return math.hypot(px - ax, py - ay), 0.0
    t = ((px - ax) * dx + (py - ay) * dy) / len_sq
    t_clamped = max(0.0, min(1.0, t))
    proj_x = ax + t_clamped * dx
    proj_y = ay + t_clamped * dy
    dist = math.hypot(px - proj_x, py - proj_y)
    return dist, t


# ---------------------------------------------------------------------------
# Step 1: Intersection splitting
# ---------------------------------------------------------------------------

def _split_at_intersections(
    segs: list[list[float]],
    endpoint_eps: float = 0.1,
) -> list[list[float]]:
    """
    For every pair of segments that cross in their interiors, split both
    segments at the intersection point.
    Returns the expanded list (possibly with more segments than input).
    """
    result = [list(s) for s in segs]
    changed = True

    while changed:
        changed = False
        new_result: list[list[float]] = []
        for i, si in enumerate(result):
            ax1, ay1, ax2, ay2 = si[:4]
            split_ts: list[float] = []
            for j, sj in enumerate(result):
                if i == j:
                    continue
                bx1, by1, bx2, by2 = sj[:4]
                hit = _seg_seg_intersect(ax1, ay1, ax2, ay2, bx1, by1, bx2, by2,
                                         endpoint_eps=endpoint_eps)
                if hit is not None:
                    split_ts.append(hit[0])

            if split_ts:
                # Split si at all t values
                split_ts_sorted = sorted(set(split_ts))
                prev_t = 0.0
                sub = []
                for t in split_ts_sorted:
                    ix = ax1 + t * (ax2 - ax1)
                    iy = ay1 + t * (ay2 - ay1)
                    px = ax1 + prev_t * (ax2 - ax1)
                    py = ay1 + prev_t * (ay2 - ay1)
                    sub.append([px, py, ix, iy])
                    prev_t = t
                sub.append([ax1 + prev_t * (ax2 - ax1), ay1 + prev_t * (ay2 - ay1), ax2, ay2])
                # Only keep sub-segments with meaningful length
                for s in sub:
                    if math.hypot(s[2] - s[0], s[3] - s[1]) > 1.0:
                        new_result.append(s)
                changed = True
            else:
                new_result.append(si)
        result = new_result

    return result


# ---------------------------------------------------------------------------
# Step 2: T-junction splitting
# ---------------------------------------------------------------------------

def _split_at_tjunctions(
    segs: list[list[float]],
    snap_px: float,
    endpoint_exclusion: float = 0.05,
) -> list[list[float]]:
    """
    For every endpoint E of any segment, check if E lies within snap_px
    of the INTERIOR (not at endpoints) of any other segment S.
    If so, split S at the projection of E onto S.

    endpoint_exclusion: fraction of S length from either end that is NOT
    considered interior (avoids splitting nearly-endpoint contacts).
    """
    changed = True
    result = [list(s) for s in segs]

    while changed:
        changed = False
        new_result: list[list[float]] = []

        # Collect all endpoints
        endpoints: list[tuple[float, float]] = []
        for s in result:
            endpoints.append((s[0], s[1]))
            endpoints.append((s[2], s[3]))

        # Spatial buckets discard endpoints outside the expanded segment box.
        # Preserve input order on ties so the same junction is chosen on every pass.
        cell = max(16., 2*snap_px)
        buckets = {}
        for idx,(x,y) in enumerate(endpoints):
            key = math.floor(x/cell), math.floor(y/cell)
            buckets.setdefault(key,[]).append(idx)

        for si in result:
            ax1, ay1, ax2, ay2 = si[:4]
            len_si = math.hypot(ax2 - ax1, ay2 - ay1)
            if len_si < _EPS:
                continue

            best_t: float | None = None
            x0 = math.floor((min(ax1,ax2)-snap_px)/cell)
            x1 = math.floor((max(ax1,ax2)+snap_px)/cell)
            y0 = math.floor((min(ay1,ay2)-snap_px)/cell)
            y1 = math.floor((max(ay1,ay2)+snap_px)/cell)
            if (x1-x0+1)*(y1-y0+1) > len(endpoints):
                candidates = range(len(endpoints))
            else:
                candidates = sorted(i for x in range(x0,x1+1) for y in range(y0,y1+1)
                                    for i in buckets.get((x,y),()))
            for idx in candidates:
                px, py = endpoints[idx]
                # Skip if ep is an endpoint of si itself
                if (math.hypot(px - ax1, py - ay1) < 1.0 or
                        math.hypot(px - ax2, py - ay2) < 1.0):
                    continue
                dist, t = _point_to_seg_dist_and_t(px, py, ax1, ay1, ax2, ay2)
                if dist > snap_px:
                    continue
                if t < endpoint_exclusion or t > 1.0 - endpoint_exclusion:
                    continue
                if best_t is None or abs(t - 0.5) < abs(best_t - 0.5):
                    best_t = t

            if best_t is not None:
                ix = ax1 + best_t * (ax2 - ax1)
                iy = ay1 + best_t * (ay2 - ay1)
                seg_a = [ax1, ay1, ix, iy]
                seg_b = [ix, iy, ax2, ay2]
                for s in [seg_a, seg_b]:
                    if math.hypot(s[2] - s[0], s[3] - s[1]) > 1.0:
                        new_result.append(s)
                changed = True
            else:
                new_result.append(si)

        result = new_result

    return result


# ---------------------------------------------------------------------------
# Step 3: Endpoint clustering (Union-Find)
# ---------------------------------------------------------------------------

class _UF:
    """Path-compressed Union-Find."""
    def __init__(self, n: int):
        self.parent = list(range(n))
        self.rank   = [0] * n

    def find(self, i: int) -> int:
        while self.parent[i] != i:
            self.parent[i] = self.parent[self.parent[i]]
            i = self.parent[i]
        return i

    def union(self, i: int, j: int) -> None:
        ri, rj = self.find(i), self.find(j)
        if ri == rj:
            return
        if self.rank[ri] < self.rank[rj]:
            ri, rj = rj, ri
        self.parent[rj] = ri
        if self.rank[ri] == self.rank[rj]:
            self.rank[ri] += 1


def _cluster_endpoints(
    segs: list[list[float]],
    snap_px: float,
) -> tuple[list[tuple[float, float]], list[tuple[int, int]]]:
    """
    Cluster all segment endpoints within snap_px using Union-Find.
    Returns:
        vertices: list of canonical (x, y) positions (mean of cluster)
        edges:    list of (u_idx, v_idx) pairs referencing vertices
    """
    # Collect endpoints
    pts: list[tuple[float, float]] = []
    for s in segs:
        pts.append((float(s[0]), float(s[1])))
        pts.append((float(s[2]), float(s[3])))

    n = len(pts)
    if n == 0:
        return [], []

    uf = _UF(n)
    for i in range(n):
        for j in range(i + 1, n):
            if math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) <= snap_px:
                uf.union(i, j)

    # Build cluster → members
    clusters: dict[int, list[int]] = {}
    for i in range(n):
        r = uf.find(i)
        clusters.setdefault(r, []).append(i)

    # Canonical vertex positions (mean of cluster)
    root_to_vidx: dict[int, int] = {}
    vertices: list[tuple[float, float]] = []
    for r, members in clusters.items():
        cx = sum(pts[m][0] for m in members) / len(members)
        cy = sum(pts[m][1] for m in members) / len(members)
        root_to_vidx[r] = len(vertices)
        vertices.append((cx, cy))

    # Build edges
    edges: list[tuple[int, int]] = []
    for i, _ in enumerate(segs):
        u = root_to_vidx[uf.find(2 * i)]
        v = root_to_vidx[uf.find(2 * i + 1)]
        edges.append((u, v))

    return vertices, edges


# ---------------------------------------------------------------------------
# Step 4: Deduplication and stats
# ---------------------------------------------------------------------------

def _deduplicate_edges(
    edges: list[tuple[int, int]],
) -> list[tuple[int, int]]:
    seen: set[tuple[int, int]] = set()
    result: list[tuple[int, int]] = []
    for u, v in edges:
        if u == v:
            continue  # degenerate
        key = (min(u, v), max(u, v))
        if key not in seen:
            seen.add(key)
            result.append((u, v))
    return result


def _simplify_collinear(vertices, edges):
    """Remove only through-vertices on a straight run. Preserve corners and branches."""
    neighbors = [set() for _ in vertices]
    for u, v in edges:
        neighbors[u].add(v)
        neighbors[v].add(u)
    pending = list(range(len(vertices)))
    while pending:
        mid = pending.pop()
        if len(neighbors[mid]) != 2:
            continue
        a, b = sorted(neighbors[mid])
        if b in neighbors[a]:
            continue
        ax, ay = vertices[a]
        bx, by = vertices[b]
        x, y = vertices[mid]
        dist, t = _point_to_seg_dist_and_t(x, y, ax, ay, bx, by)
        # One processing pixel of drift and at most a three-degree bend.
        cross = abs((ax-x)*(by-y) - (ay-y)*(bx-x))
        lengths = math.hypot(ax-x, ay-y) * math.hypot(bx-x, by-y)
        if not 0 < t < 1 or dist > 1 or cross > math.sin(math.radians(3)) * lengths:
            continue
        neighbors[mid].clear()
        neighbors[a].remove(mid)
        neighbors[b].remove(mid)
        neighbors[a].add(b)
        neighbors[b].add(a)
        pending.extend((a, b))
    active = [i for i, adjacent in enumerate(neighbors) if adjacent]
    ids = {old: new for new, old in enumerate(active)}
    return ([vertices[i] for i in active],
            [(ids[i], ids[j]) for i in active for j in sorted(neighbors[i]) if i < j])


def _degree_distribution(
    n_vertices: int,
    edges: list[tuple[int, int]],
) -> dict[int, int]:
    deg = [0] * n_vertices
    for u, v in edges:
        deg[u] += 1
        deg[v] += 1
    hist: dict[int, int] = {}
    for d in deg:
        hist[d] = hist.get(d, 0) + 1
    return hist


# ---------------------------------------------------------------------------
# Public: build_wall_graph
# ---------------------------------------------------------------------------

def build_wall_graph(
    raw_segs_proc_px: list[list[float]],
    snap_px: float = 10.0,
    min_len_px: float = 5.0,
    t_junction_snap_px: float | None = None,
    intersection_endpoint_eps: float = 0.1,
) -> tuple[list[tuple[float, float]], list[list[float]], GraphStats]:
    """
    Build a topologically-correct wall graph from raw HoughLinesP segments.

    Parameters
    ----------
    raw_segs_proc_px :
        List of [x1, y1, x2, y2] in processing-pixel coordinates.
    snap_px :
        Radius within which endpoint pairs are merged into one vertex.
        Recommended: 8–12 px for CubiCasa model at 512-box resolution.
    min_len_px :
        Discard graph edges shorter than this after graph building.
    t_junction_snap_px :
        Radius for T-junction detection (endpoint close to segment interior).
        Defaults to snap_px.
    intersection_endpoint_eps :
        Fraction of segment length from either end that is excluded from
        interior-intersection detection (avoids spurious endpoint splits).

    Returns
    -------
    vertices :
        List of canonical (x, y) positions in processing-pixel space.
    graph_segs :
        List of [x1, y1, x2, y2, orientation, length_px] for each graph edge,
        using canonical vertex positions.
    stats :
        GraphStats named tuple.
    """
    if t_junction_snap_px is None:
        t_junction_snap_px = snap_px

    raw_count = len(raw_segs_proc_px)
    if raw_count == 0:
        empty_stats = GraphStats(
            raw_input_count=0, after_intersection_split=0,
            after_tjunction_split=0, vertices=0, edges=0,
            degree_hist={}, splits_at_intersections=0,
            splits_at_tjunctions=0, true_dangling=0,
        )
        return [], [], empty_stats

    # Step 1: Intersection splitting
    segs_after_isect = _split_at_intersections(
        raw_segs_proc_px, endpoint_eps=intersection_endpoint_eps,
    )
    n_splits_isect = len(segs_after_isect) - raw_count

    # Step 2: T-junction splitting
    segs_after_tj = _split_at_tjunctions(segs_after_isect, snap_px=t_junction_snap_px)
    n_splits_tj = len(segs_after_tj) - len(segs_after_isect)

    # Step 3: Endpoint clustering
    vertices, edges = _cluster_endpoints(segs_after_tj, snap_px=snap_px)

    # Step 4: Deduplication
    edges = _deduplicate_edges(edges)

    # Step 5: Filter short edges
    final_edges: list[tuple[int, int]] = []
    for u, v in edges:
        x1, y1 = vertices[u]
        x2, y2 = vertices[v]
        length = math.hypot(x2 - x1, y2 - y1)
        if length >= min_len_px:
            final_edges.append((u, v))

    vertices, final_edges = _simplify_collinear(vertices, final_edges)

    # Build output segment list with canonical positions
    graph_segs: list[list[float]] = []
    for u, v in final_edges:
        x1, y1 = vertices[u]
        x2, y2 = vertices[v]
        length = math.hypot(x2 - x1, y2 - y1)
        ori = _orientation(x1, y1, x2, y2)
        graph_segs.append([x1, y1, x2, y2, ori, length])

    # Degree distribution and diagnostics
    deg_hist = _degree_distribution(len(vertices), final_edges)
    true_dangling = deg_hist.get(1, 0)  # degree-1 vertices

    stats = GraphStats(
        raw_input_count=raw_count,
        after_intersection_split=len(segs_after_isect),
        after_tjunction_split=len(segs_after_tj),
        vertices=len(vertices),
        edges=len(final_edges),
        degree_hist=deg_hist,
        splits_at_intersections=n_splits_isect,
        splits_at_tjunctions=n_splits_tj,
        true_dangling=true_dangling,
    )

    return vertices, graph_segs, stats


# ---------------------------------------------------------------------------
# Public: extract_opening_candidates
# ---------------------------------------------------------------------------

# Official CubiCasa5K icon class indices (verified against floortrans codebase)
ICON_WINDOW = 1
ICON_DOOR   = 2
ICON_CLOSET = 3
ICON_TOILET = 5
ICON_SINK   = 6
ICON_BATHTUB = 9

ICON_NAMES = {
    0: "Empty", 1: "Window", 2: "Door", 3: "Closet",
    4: "Electrical Appliance", 5: "Toilet", 6: "Sink",
    7: "Sauna Bench", 8: "Fireplace", 9: "Bathtub", 10: "Chimney",
}


def extract_opening_candidates(
    icon_seg: np.ndarray,
    scale: float,
    orig_w: int,
    orig_h: int,
    min_area_px: int = 4,
) -> list[dict]:
    """
    Extract spatial door and window candidates from the icon segmentation.

    Uses connected-component analysis on the argmax icon segmentation to find
    contiguous regions of door (class 2) and window (class 1) pixels, then
    back-projects their centroids and bounding boxes to original-image coordinates.

    Parameters
    ----------
    icon_seg :
        2D array (proc_h, proc_w) of argmax icon class indices.
    scale :
        Processing-to-original scale factor (proc_pixel = orig_pixel * scale).
        Back-project: orig_pixel = proc_pixel / scale.
    orig_w, orig_h :
        Original image dimensions (for clamping back-projected coordinates).
    min_area_px :
        Minimum component area in processing pixels to retain.

    Returns
    -------
    List of candidate dicts::

        {
          "type": "door" | "window",
          "icon_class": int,
          "centroid_proc_px": {"x": float, "y": float},
          "centroid_orig_px": {"x": float, "y": float},
          "bbox_proc_px": {"x1": int, "y1": int, "x2": int, "y2": int},
          "bbox_orig_px": {"x1": int, "y1": int, "x2": int, "y2": int},
          "area_proc_px": int,
          "evidence": "icon_segmentation_argmax",
        }
    """
    candidates: list[dict] = []

    target_classes = {
        ICON_WINDOW: "window",
        ICON_DOOR:   "door",
    }

    for icon_cls, cand_type in target_classes.items():
        binary = (icon_seg == icon_cls).astype(np.uint8)
        if binary.sum() == 0:
            continue

        # Connected components
        num_labels, labels, stats_cc, centroids = cv2.connectedComponentsWithStats(
            binary, connectivity=8,
        )

        for lbl in range(1, num_labels):  # skip background label 0
            area = int(stats_cc[lbl, cv2.CC_STAT_AREA])
            if area < min_area_px:
                continue

            # Bounding box in proc-pixel space
            px1 = int(stats_cc[lbl, cv2.CC_STAT_LEFT])
            py1 = int(stats_cc[lbl, cv2.CC_STAT_TOP])
            pw  = int(stats_cc[lbl, cv2.CC_STAT_WIDTH])
            ph  = int(stats_cc[lbl, cv2.CC_STAT_HEIGHT])
            px2 = px1 + pw
            py2 = py1 + ph

            cx_proc = float(centroids[lbl, 0])
            cy_proc = float(centroids[lbl, 1])

            # Back-project to original-image coordinates
            def _back(v: float, limit: int) -> int:
                return max(0, min(limit - 1, round(v / scale)))

            cx_orig = _back(cx_proc, orig_w)
            cy_orig = _back(cy_proc, orig_h)
            ox1 = _back(px1, orig_w)
            oy1 = _back(py1, orig_h)
            ox2 = _back(px2, orig_w)
            oy2 = _back(py2, orig_h)

            candidates.append({
                "type":             cand_type,
                "icon_class":       icon_cls,
                "centroid_proc_px": {"x": round(cx_proc, 1), "y": round(cy_proc, 1)},
                "centroid_orig_px": {"x": cx_orig, "y": cy_orig},
                "bbox_proc_px":     {"x1": px1, "y1": py1, "x2": px2, "y2": py2},
                "bbox_orig_px":     {"x1": ox1, "y1": oy1, "x2": ox2, "y2": oy2},
                "area_proc_px":     area,
                "evidence":         "icon_segmentation_argmax",
            })

    # Sort by area descending (largest/most confident first)
    candidates.sort(key=lambda c: c["area_proc_px"], reverse=True)
    return candidates


# ---------------------------------------------------------------------------
# Public: fixture icon-class name from verified CubiCasa5K list
# ---------------------------------------------------------------------------

def icon_class_names() -> list[str]:
    """Return the verified CubiCasa5K icon class name list (11 classes, indices 0–10)."""
    return [ICON_NAMES.get(i, f"class_{i}") for i in range(11)]


# ---------------------------------------------------------------------------
# Public: opening candidate grouping (deduplicate overlapping candidates)
# ---------------------------------------------------------------------------

def _bbox_iou(a: dict, b: dict) -> float:
    """Compute IoU between two bbox_orig_px dicts."""
    ax1, ay1, ax2, ay2 = a["x1"], a["y1"], a["x2"], a["y2"]
    bx1, by1, bx2, by2 = b["x1"], b["y1"], b["x2"], b["y2"]
    ix1 = max(ax1, bx1); iy1 = max(ay1, by1)
    ix2 = min(ax2, bx2); iy2 = min(ay2, by2)
    iw = max(0, ix2 - ix1); ih = max(0, iy2 - iy1)
    inter = iw * ih
    if inter == 0:
        return 0.0
    area_a = max(1, (ax2 - ax1) * (ay2 - ay1))
    area_b = max(1, (bx2 - bx1) * (by2 - by1))
    return inter / (area_a + area_b - inter)


def group_opening_candidates(
    candidates: list[dict],
    overlap_iou_thr: float = 0.3,
) -> list[dict]:
    """
    Group overlapping opening candidates and return one representative per group.

    Within each group:
    - If all candidates share the same type → keep the largest-area one.
    - If types conflict (door vs window) → prefer the larger-area one and set
      ``"ambiguous": True`` so the reviewer can inspect.

    Parameters
    ----------
    candidates :
        Output list from ``extract_opening_candidates()``.
    overlap_iou_thr :
        IoU threshold (original-pixel bbox) above which two candidates are
        considered the same opening and merged.  Default 0.3.

    Returns
    -------
    Deduplicated list of candidate dicts.  Each dict keeps all original keys
    plus:
    - ``"group_size"``: int – how many raw candidates were merged.
    - ``"ambiguous"``: bool – True when merged candidates had conflicting types.
    """
    if not candidates:
        return []

    n = len(candidates)
    # Union-Find
    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(i: int, j: int) -> None:
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[ri] = rj

    for i in range(n):
        for j in range(i + 1, n):
            iou = _bbox_iou(
                candidates[i]["bbox_orig_px"],
                candidates[j]["bbox_orig_px"],
            )
            if iou >= overlap_iou_thr:
                union(i, j)

    # Collect groups
    groups: dict[int, list[int]] = {}
    for i in range(n):
        root = find(i)
        groups.setdefault(root, []).append(i)

    result: list[dict] = []
    for indices in groups.values():
        group_cands = [candidates[i] for i in indices]
        # Pick representative: largest area
        rep = max(group_cands, key=lambda c: c["area_proc_px"])
        types_in_group = {c["type"] for c in group_cands}
        ambiguous = len(types_in_group) > 1
        out = dict(rep)  # shallow copy
        out["group_size"] = len(group_cands)
        out["ambiguous"] = ambiguous
        if ambiguous:
            out["ambiguous_types"] = sorted(types_in_group)
        result.append(out)

    # Restore sort: largest area first
    result.sort(key=lambda c: c["area_proc_px"], reverse=True)
    return result

