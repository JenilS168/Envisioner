"""Pure-OpenCV/NumPy geometric stair detector and direction verifier for v17.

Reuses zero legacy weights (no Torch, no plan_symbols_v1.npz). Cross-checks
detected regular tread flights and landings against v17 semantic fields and
printed UP/DN hints before clearing needs_review.
"""
import cv2
import numpy as np
from turning_stairs import detect_turns


def _tread_flight_ok(patch, width, run, count):
    """Pure geometric check rejecting wall hatching and sparse furniture lines."""
    if patch.size == 0 or min(patch.shape) < 12 or count < 7:
        return False
    h, w = patch.shape
    low, high = np.percentile(patch, (5, 95))
    if high - low < 10:
        return False
    # Check both vertical side stringers or clean white corridor bounds.
    col_dark = (patch < low + 0.45 * (high - low)).mean(axis=0)
    # Treads must span cleanly across the center without dense solid blocks.
    mid = col_dark[max(1, w // 5):max(2, w - w // 5)]
    if mid.size == 0 or mid.mean() > 0.62 or mid.mean() < 0.08:
        return False
    # Reject grids/hatching that have strong vertical bars every few columns.
    dx = np.abs(np.diff(patch.astype(np.float32), axis=1))
    dy = np.abs(np.diff(patch.astype(np.float32), axis=0))
    return float(dy.mean()) >= 1.15 * float(dx[:, max(1, w // 6):max(2, w - w // 6)].mean())


def _straight_flights(gray):
    """Find regularly spaced parallel tread marks without any ML classifier."""
    ink = cv2.subtract(cv2.blur(gray, (1, 11)), gray)
    solid = cv2.morphologyEx((ink > 3).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((1, 3), np.uint8))
    lines = cv2.morphologyEx(solid, cv2.MORPH_OPEN, np.ones((1, 14), np.uint8))
    for x in range(5, gray.shape[1] - 5, 5):
        ys = np.flatnonzero(lines[:, x])
        if not len(ys):
            continue
        breaks = np.flatnonzero(np.diff(ys) > 1)
        starts = ys[np.r_[0, breaks + 1]]
        ends = ys[np.r_[breaks, len(ys) - 1]]
        centers = ((starts + ends) // 2)[ends - starts <= 3].tolist()
        for start in range(len(centers) - 6):
            group = centers[start:start + 5]
            a, b, c, d = sorted(y - x0 for x0, y in zip(group, group[1:]))
            spacing = (b + c) / 2
            if not 3 <= spacing <= 16 or max(spacing - a, d - spacing) > max(1.5, 0.28 * spacing):
                continue
            for y in centers[start + 5:]:
                if abs(y - group[-1] - spacing) > max(1.5, 0.28 * spacing):
                    break
                group.append(y)
            if len(group) < 7:
                continue
            bounds = []
            for y in group:
                zeros = np.flatnonzero(lines[y] == 0)
                left = zeros[zeros < x]
                right = zeros[zeros > x]
                bounds.append((left[-1] + 1 if len(left) else 0, right[0] if len(right) else len(lines[y])))
            lo, hi = np.median(bounds, axis=0).astype(int)
            top, bottom = group[0], group[-1] + 1
            width, run = hi - lo, bottom - top
            if width < 18 or not 0.8 <= run / width <= 5.0 or np.median(np.abs(np.array(bounds) - [lo, hi])) > 0.18 * width:
                continue
            middle = slice(lo + width // 6, hi - width // 6)
            gaps = [(a + b) // 2 for a, b in zip(group, group[1:])]
            dark = np.median(gray[group, middle], axis=0)
            light = np.median(gray[gaps, middle], axis=0)
            if (light - dark > 4).mean() < 0.75:
                continue
            patch = gray[top:bottom, lo:hi]
            if _tread_flight_ok(patch, width, run, len(group)):
                yield lo, top, hi, bottom, len(group)


def _detect_straight_at(gray, longest=640, enhance=False):
    scale = longest / max(gray.shape)
    view = cv2.resize(gray, tuple(max(1, round(v * scale)) for v in gray.shape[::-1]))
    if enhance:
        view = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(4, 4)).apply(view)
    candidates = []
    for turned in (False, True):
        for l, t, r, b, n in _straight_flights(view.T.copy() if turned else view):
            x, y, X, Y = (t, l, b, r) if turned else (l, t, r, b)
            candidates.append((n, (X - x) * (Y - y), x, y, X, Y, turned))
    kept = []
    for n, area, x, y, X, Y, turned in sorted(candidates, reverse=True):
        if any(max(0, min(X, q[2]) - max(x, q[0])) * max(0, min(Y, q[3]) - max(y, q[1]))
               > 0.35 * min(area, (q[2] - q[0]) * (q[3] - q[1])) for q in kept):
            continue
        duplicate = False
        for l, t, r, b, other_turn, _ in kept:
            if turned != other_turn:
                continue
            along = min(X, r) - max(x, l) if turned else min(Y, b) - max(y, t)
            short_run = min(X - x, r - l) if turned else min(Y - y, b - t)
            across = max(y, t) - min(Y, b) if turned else max(x, l) - min(X, r)
            thickness = min(Y - y, b - t) if turned else min(X - x, r - l)
            if along > 0.72 * short_run and across <= 0.3 * thickness:
                duplicate = True
                break
        if not duplicate:
            kept.append((x, y, X, Y, turned, n))
    return [
        dict(
            type="straight",
            cx=(x + X) / (2 * scale),
            cy=(y + Y) / (2 * scale),
            width=(Y - y if turned else X - x) / scale,
            run=(X - x if turned else Y - y) / scale,
            rotation=90 if turned else 0,
            stepCount=n,
            direction_verified=False,
            needs_review=True,
            direction_evidence="unchecked",
        )
        for x, y, X, Y, turned, n in kept
    ]


def _filled_pointer(patch, width, run):
    if min(patch.shape) < 8:
        return None
    factor = min(2.0, 110.0 / width)
    view = cv2.resize(patch, None, fx=factor, fy=factor)
    ink = np.clip((215.0 - view.astype(np.float32)) / 140.0, 0.0, 1.0)
    votes = set()
    for half in range(4, min(22, round(width * 0.34 * factor)) + 1, 2):
        for length in (round(half * 1.8), round(half * 2.55)):
            shaft = max(length, round(0.32 * run * factor))
            template = np.zeros((shaft + length + half, 4 * half + 1), np.float32)
            if any(a >= b for a, b in zip(template.shape, ink.shape)):
                continue
            cv2.fillConvexPoly(template, np.int32([[half, shaft], [3 * half, shaft], [2 * half, shaft + length]]), 1)
            cv2.line(template, (2 * half, 0), (2 * half, shaft), 1, max(1, round(0.34 * half)))
            for sign in (-1, 1):
                score = cv2.matchTemplate((ink * 255).astype(np.uint8), (template[::sign] * 255).astype(np.uint8),
                                          cv2.TM_CCOEFF_NORMED)
                _, peak, _, (x, y) = cv2.minMaxLoc(score)
                if peak < 0.84:
                    continue
                head = y + (shaft + length if sign == 1 else half)
                if abs(head - ink.shape[0] / 2) > 0.86 * run * factor:
                    continue
                center = ink[y:y + len(template), x + 2 * half]
                if center[::sign][:shaft].mean() > 0.62:
                    votes.add(sign)
    return votes.pop() if len(votes) == 1 else None


def _arrow_sign(patch, width, run):
    if min(width, run) < 10 or min(patch.shape) < 10:
        return None
    scale = min(3.0, 48.0 / width)
    ink = cv2.resize(patch, None, fx=scale, fy=scale, interpolation=cv2.INTER_LINEAR)
    ink = (ink < min(195.0, np.percentile(ink, 85) - 55.0)).astype(np.uint8)
    if not ink.any():
        return None
    h, w = ink.shape
    shafts = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((max(8, round(run * scale * 0.38)), 1), np.uint8),
                              borderType=cv2.BORDER_CONSTANT, borderValue=0)
    columns = np.flatnonzero(shafts.any(0))
    if not columns.size:
        return _filled_pointer(patch, width, run)
    groups = np.split(columns, np.flatnonzero(np.diff(columns) > 1) + 1)
    if len(groups) > 6:
        return None
    filled = _filled_pointer(patch, width, run)
    if filled:
        return filled
    votes = set()
    for sign in (1, -1):
        mask = ink if sign == 1 else ink[::-1]
        for group in groups:
            x = round(group.mean())
            if abs(x - w / 2) > 1.62 * width * scale or len(group) > 0.18 * width * scale:
                continue
            for half in (8, 10, 12, 14):
                if half > width * scale * 0.34 or x - half < 0 or x + half >= w:
                    continue
                for rise in (round(half * 1.2), 2 * half, round(half * 2.7)):
                    length = max(rise + 5, round(0.4 * run * scale))
                    tips = np.arange(length, h - 4)
                    if not tips.size:
                        continue
                    col = mask[:, x]
                    density = np.r_[0, np.cumsum(col, dtype=float)]
                    valid = ((density[tips] - density[tips - length] > 0.89 * length)
                             & (density[tips + 4] - density[tips + 1] <= 1)
                             & (abs(tips - h / 2) <= 0.61 * run * scale))
                    tips = tips[valid]
                    if not tips.size:
                        continue
                    dx = np.arange(3, half + 1)
                    y = tips[:, None] - np.rint(dx * rise / half).astype(int)
                    both = np.ones(len(tips), bool)
                    for side in (-1, 1):
                        edge = mask[y + np.arange(-1, 2)[:, None, None], x + side * dx].max(0)
                        clear = mask[(y - rise // 2).clip(0, h - 1), x + side * dx]
                        ahead = mask[y + 3, x + side * dx]
                        both &= (edge.mean(1) >= 0.84) & (clear.mean(1) < 0.30) & (ahead.mean(1) < 0.35)
                    if both.any():
                        votes.add(sign)
    return votes.pop() if len(votes) == 1 else None


def _shaded_flight_evidence(patch, width, run):
    if min(patch.shape) < 14 or width < 12 or run < 23:
        return None, False
    cx = patch.shape[1] // 2
    half = round(width * 0.47)
    crop = patch[:, max(0, cx - half):cx + half]
    if crop.shape[1] < 0.8 * width:
        return None, False
    ratio = min(64.0 / width, 224.0 / run)
    if ratio * width < 24:
        return None, False
    sample = cv2.resize(crop, None, fx=ratio, fy=ratio, interpolation=cv2.INTER_LINEAR)
    background = cv2.morphologyEx(sample, cv2.MORPH_CLOSE, np.ones((11, 11), np.uint8))
    dark = cv2.subtract(background, sample)
    bars = cv2.morphologyEx(dark, cv2.MORPH_OPEN, np.ones((1, max(9, round(width * ratio * 0.45))), np.uint8))
    signal = cv2.subtract(dark, bars)
    level = float(np.percentile(signal, 99))
    if level < 10:
        return None, False
    mask = (signal > max(8.0, level * 0.35)).astype(np.uint8)
    lines = cv2.HoughLinesP(mask, 1, np.pi / 180, 14, minLineLength=max(14, round(0.58 * sample.shape[1])), maxLineGap=3)
    cut = False
    for x, y, u, v in (() if lines is None else lines.reshape(-1, 4)):
        if (abs(x - u) > 0.56 * sample.shape[1] and 0.25 * abs(x - u) < abs(y - v) < 1.4 * abs(x - u)
                and abs(y + v - len(sample)) < 0.82 * run * ratio):
            cut = True
    if mask.mean() < 0.014 or mask.mean() > 0.39:
        return None, cut
    votes = []
    for size, cutoff in ((1.0, 0.75), (0.72, 1.0)):
        view = cv2.resize(signal, None, fx=size, fy=size, interpolation=cv2.INTER_AREA)
        ink = np.clip(view.astype(np.float32) * 225.0 / (level * cutoff), 0.0, 255.0).astype(np.uint8)
        ink = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, np.ones((max(2, round(size * 4)), 1), np.uint8))
        votes.append(_arrow_sign(255 - ink, width * ratio * size, run * ratio * size))
    return (votes[0] if votes[0] == votes[1] else None), cut


def _faint_pointer(view, x, y, width, run):
    if min(width, run) < 32:
        return None
    top, left = max(0, round(y - 0.6 * run)), max(0, round(x - 0.44 * width))
    crop = view[top:round(y + 0.6 * run), left:round(x + 0.44 * width)]
    if min(crop.shape) < 14:
        return None
    ink = (crop < 115).astype(np.uint8)
    votes = set()
    for u, v, w, h, area in cv2.connectedComponentsWithStats(ink)[2][1:]:
        if not (4 <= w <= 0.25 * width and 0.7 * w <= h <= 2 * w and 0.35 * w * h < area < 0.78 * w * h):
            continue
        center = u + w // 2
        if center < 4 or center + 4 >= crop.shape[1]:
            continue
        spans = ink[v:v + h, u:u + w].sum(1)
        for sign in (-1, 1):
            if spans[::sign][:2].mean() < spans[::sign][-2:].mean() + 0.38 * w:
                continue
            start = v if sign > 0 else v + h - 1
            rows = start - sign * np.arange(2, round(0.35 * run))
            if rows.min() < 0 or rows.max() >= len(crop):
                continue
            gap = crop[rows, center - 4:center + 5].astype(float)
            if (gap[:, [0, -1]].mean(1) - gap[:, 3:6].min(1) > 13).mean() > 0.72:
                votes.add(sign)
    return votes.pop() if len(votes) == 1 else None


def _shaded_pointer(patch, width, run):
    if min(patch.shape) < 20 or width < 18 or run < 32:
        return None
    x = patch.shape[1] // 2
    view = patch[:, max(0, x - round(0.48 * width)):x + round(0.48 * width)]
    low, high = np.percentile(view, (5, 90))
    if not 14 <= high - low <= 95:
        return None
    votes = []
    for cutoff in (0.75, 1.1):
        contrast = np.clip((high - view.astype(float)) * 200.0 / ((high - low) * cutoff), 0.0, 255.0)
        votes.append(_arrow_sign((255 - contrast).astype(np.uint8), width, run))
    return votes[0] if votes[0] == votes[1] else None


def _verify_directions(gray, stairs, hints):
    for item in stairs:
        kind = item.get("type", "straight")
        if kind not in ("straight", "l_shape"):
            continue
        item.update(direction_verified=False, needs_review=True)
        turned = item["rotation"] % 180 != 0
        view = gray.T if turned else gray
        x, y = (item["cy"], item["cx"]) if turned else (item["cx"], item["cy"])
        width, run = item["width"], item["run"]
        if min(width, run) < 8 or item["stepCount"] < 6:
            continue
        patch = view[max(0, round(y - 0.8 * run)):round(y + 0.8 * run),
                     max(0, round(x - 1.85 * width)):round(x + 1.85 * width)]
        arrow = (_arrow_sign(patch, width, run)
                 or _faint_pointer(view, x, y, width, run)
                 or _shaded_pointer(patch, width, run))
        item["direction_evidence"] = "unchecked"
        if not arrow:
            arrow, cut = _shaded_flight_evidence(patch, width, run)
            if not arrow and patch.size and 35 < np.median(patch) < 218:
                arrow, _ = _shaded_flight_evidence(255 - patch, width, run)
            if cut:
                item["cut_line_detected"] = True
        labels = set()
        inline = set()
        for token, cx, cy in hints:
            u, v = (cy, cx) if turned else (cx, cy)
            if abs(u - x) > 0.58 * width or token not in ("UP", "DN", "DOWN"):
                continue
            if 0.30 * run <= abs(v - y) <= 0.5 * run + 0.78 * width:
                labels.add((1 if v < y else -1) * (1 if token == "UP" else -1))
            elif abs(v - y) < 0.30 * run:
                inline.add(token == "UP")
        if len(labels) > 1 or len(inline) > 1:
            continue
        if arrow and inline == {False}:
            arrow *= -1
        if arrow and labels and arrow not in labels:
            continue
        direction = arrow or next(iter(labels), None)
        if direction:
            rotation = (270 if direction > 0 else 90) if turned else (0 if direction > 0 else 180)
            if kind == "l_shape" and rotation != item["rotation"]:
                continue
            item.update(
                direction_verified=True,
                needs_review=False,
                rotation=rotation,
                direction_evidence="arrow" if arrow else "printed_label",
            )


def detect_geometric_stairs(gray, g, scale, hints):
    """Detect & cross-check straight/U/L stairs using pure OpenCV + v17 fields."""
    if g is None or min(gray.shape) < 64:
        return []
    work_scale = min(1.0, 1024.0 / max(gray.shape))
    if work_scale < 1.0:
        work = cv2.resize(gray, tuple(max(1, round(n * work_scale)) for n in gray.shape[::-1]), interpolation=cv2.INTER_AREA)
    else:
        work = gray
    inv = 1.0 / work_scale
    turns = detect_turns(work)
    singles = _detect_straight_at(work, 640, False)
    if not singles:
        enhanced = _detect_straight_at(work, 640, True)
        if enhanced:
            _verify_directions(work, enhanced, [(t, x * work_scale, y * work_scale) for t, x, y in hints])
            singles = [s for s in enhanced if s["direction_verified"]]
    filtered = []
    for flight in singles:
        if any(b["x"] <= flight["cx"] <= b["x"] + b["width"] and b["y"] <= flight["cy"] <= b["y"] + b["height"]
               for b in (t["sourceBox"] for t in turns)):
            continue
        filtered.append(flight)
    items = filtered + turns
    _verify_directions(work, items, [(t, x * work_scale, y * work_scale) for t, x, y in hints])

    # Cross-check against v17 semantic fields to avoid false positives on hatched areas/grids.
    wall_prob = 1.0 / (1.0 + np.exp(-np.clip(g[0], -30, 30)))
    port_prob = np.maximum(
        1.0 / (1.0 + np.exp(-np.clip(g[16], -30, 30))),
        1.0 / (1.0 + np.exp(-np.clip(g[17], -30, 30))),
    )
    kept = []
    for item in items:
        for key in ("cx", "cy", "run", "width", "landingLength", "flightGap"):
            if key in item:
                item[key] *= inv
        if "sourceBox" in item:
            item["sourceBox"] = {k: v * inv for k, v in item["sourceBox"].items()}
        # Handle dashed return U-shape direction verification.
        if item.get("direction_evidence") == "dashed_return":
            box = item["sourceBox"]
            conflict = any(
                w in ("DN", "DOWN") and box["x"] <= cx <= box["x"] + box["width"]
                and box["y"] <= cy <= box["y"] + box["height"]
                for w, cx, cy in hints
            )
            if not conflict:
                item.update(direction_verified=True, needs_review=False)
        # Drop candidates sitting predominantly on solid walls or openings.
        w_box, h_box = item["width"], item["run"]
        if item["rotation"] % 180:
            w_box, h_box = h_box, w_box
        x0 = int(np.clip(round((item["cx"] - w_box / 2) * scale / 4), 0, g.shape[2] - 1))
        x1 = int(np.clip(round((item["cx"] + w_box / 2) * scale / 4), x0 + 1, g.shape[2]))
        y0 = int(np.clip(round((item["cy"] - h_box / 2) * scale / 4), 0, g.shape[1] - 1))
        y1 = int(np.clip(round((item["cy"] + h_box / 2) * scale / 4), y0 + 1, g.shape[1]))
        if not item.get("direction_verified"):
            if item.get("type") == "straight" and item["run"] < 1.5 * item["width"]:
                continue
            if float(port_prob[y0:y1, x0:x1].mean()) > 0.35 or float(wall_prob[y0:y1, x0:x1].mean()) > 0.45:
                continue
            # Require verified or crisp interior placement to avoid false stairs on real scans.
            continue
        if float(port_prob[y0:y1, x0:x1].mean()) > 0.45:
            continue
        kept.append(item)
    return kept
