/**
 * planToEnvisioner.js — Convert detected image-space geometry into the
 * Envisioner project schema (world coordinates, walls, rooms, doors, windows).
 *
 * =============================================================================
 * COORDINATE CHAIN (explicit, single definition)
 * =============================================================================
 *
 *   original image pixels  (what the user drew the reference line on)
 *     ↓  × imageMeta.scale        (scale = processingW / originalW)
 *   processing image pixels (what loadImageFile returned after resize)
 *     ↓  subtract imageCenter, divide by pixelsPerMeter (in PROCESSING space)
 *   world metres            (Envisioner coordinate system)
 *     axis: image right and down follow the editor's positive X and Y
 *
 * The reference line is drawn in ORIGINAL pixel space.
 * pixelsPerMeter = referencePixelLength_ORIGINAL / realMeters
 * But all pixel arrays are in PROCESSING space.
 * Therefore when converting processing pixels → world:
 *   ppm_processing = pixelsPerMeter * imageMeta.scale
 *
 * This file exposes the single transform object `makeCoordTransform` that
 * encapsulates all of this so callers never reimplement it.
 *
 * Dependencies:
 *   - findClosedLoops  from ./geometry
 */

import { STAIR_CATALOG } from './stairs';
import { findClosedLoops, pointInPolygon } from './geometry';

// ---------------------------------------------------------------------------
// 0. Coordinate Transform (the single source of truth)
// ---------------------------------------------------------------------------

/**
 * Build the explicit transformation chain from processing pixels ↔ world metres.
 *
 * @param {number} pixelsPerMeterOriginal - from calculatePixelsPerMeter() (in original-image space)
 * @param {number} procWidth              - processing image width (after resize)
 * @param {number} procHeight             - processing image height (after resize)
 * @param {number} imageScale             - loadImageFile().scale (original→processing)
 * @returns {{
 *   ppm: number,                   processing-space pixels per metre
 *   cx: number, cy: number,        processing-image centre
 *   procToWorld: (px,py) => {x,y}, convert processing pixel → world metre
 *   worldToProc: (wx,wy) => {x,y}  convert world metre → processing pixel
 * }}
 */
export function makeCoordTransform(pixelsPerMeterOriginal, procWidth, procHeight, imageScale) {
  const ppm = pixelsPerMeterOriginal * imageScale; // processing-space ppm
  const cx  = procWidth  / 2;
  const cy  = procHeight / 2;

  return {
    ppm,
    cx, cy,
    procToWorld(px, py) {
      return {
        x:  _r3((px - cx) / ppm),
        y:  _r3((py - cy) / ppm),
      };
    },
    worldToProc(wx, wy) {
      return {
        x:  wx * ppm + cx,
        y: wy * ppm + cy,
      };
    },
  };
}

function _r3(v) { return Math.round(v * 1000) / 1000; }

// ---------------------------------------------------------------------------
// 1. Scale Calibration
// ---------------------------------------------------------------------------

/**
 * Calculate the number of ORIGINAL-image pixels per real-world metre.
 * Both refLine endpoints are in original-image pixel space.
 *
 * @param {{ x1, y1, x2, y2 }} referenceLine - two points in original image pixels
 * @param {number} realLengthMeters
 * @returns {{ pixelsPerMeter: number, error?: string }}
 */
export function calculatePixelsPerMeter(referenceLine, realLengthMeters) {
  if (!referenceLine) return { error: 'No reference line provided.' };
  if (typeof realLengthMeters !== 'number' || realLengthMeters <= 0) {
    return { error: 'Reference length must be a positive number.' };
  }
  if (realLengthMeters < 0.1) {
    return { error: 'Reference length must be at least 0.1 metres.' };
  }

  const pixelLength = Math.hypot(
    referenceLine.x2 - referenceLine.x1,
    referenceLine.y2 - referenceLine.y1
  );

  if (pixelLength < 5) {
    return { error: 'Reference line is too short. Draw a longer line on the image.' };
  }

  const pixelsPerMeter = pixelLength / realLengthMeters;

  if (pixelsPerMeter < 5)   return { error: 'Reference line is too short. Try a larger measurement.' };
  if (pixelsPerMeter > 2000) return { error: 'Reference length appears too small. Try a larger value.' };

  return { pixelsPerMeter };
}

// ---------------------------------------------------------------------------
// 2. Pixel-to-World Conversion (using the coord transform)
// ---------------------------------------------------------------------------

/**
 * Convert processing-image-pixel segments to Envisioner world-metre coordinates.
 *
 * @param {Array<{x1,y1,x2,y2}>} segments        - processing image pixels
 * @param {ReturnType<makeCoordTransform>} xform
 * @returns {Array<{x1,y1,x2,y2,length,angle}>}   world metres
 */
export function convertSegmentsToWorld(segments, xform) {
  return segments.map((s) => {
    const p1 = xform.procToWorld(s.x1, s.y1);
    const p2 = xform.procToWorld(s.x2, s.y2);
    const length = _r3(Math.hypot(p2.x - p1.x, p2.y - p1.y));
    const angle  = Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180 / Math.PI;
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, length, angle };
  });
}

// ---------------------------------------------------------------------------
// 3. Wall Creation
// ---------------------------------------------------------------------------

/**
 * Convert world-metre segments to Envisioner wall objects.
 * Snaps close endpoints together and removes near-duplicate walls.
 *
 * @param {Array<{x1,y1,x2,y2}>} worldSegments
 * @param {object} options
 * @returns {Array<Wall>}
 */
export function createWallsFromSegments(worldSegments, options = {}) {
  const {
    thickness = 0.2,
    height    = 2.8,
    color     = '#D9D4CB',
    material  = 'plaster',
    snapTol   = 0.12, // metres — wider for imperfect detection
    minLength = 0.2,  // metres — discard very short segments
    maxWalls  = 600,
  } = options;

  let walls = worldSegments
    .filter((s) => s.length >= minLength)
    .map((s, i) => ({
      id:        `w-ai-${i + 1}`,
      start:     { x: s.x1, y: s.y1 },
      end:       { x: s.x2, y: s.y2 },
      thickness,
      height,
      material:  { color, preset: material },
      _length:   s.length,
      _angle:    s.angle,
    }));

  walls = _snapEndpoints(walls, snapTol);
  walls = _deduplicateWalls(walls, snapTol);

  // Cap at maxWalls, keeping longest
  if (walls.length > maxWalls) {
    walls.sort((a, b) => b._length - a._length);
    walls = walls.slice(0, maxWalls);
  }

  walls.forEach((w, i) => { w.id = `w-ai-${i + 1}`; });
  return walls.map(({ _length: _l, _angle: _a, ...w }) => w);
}

function _snapEndpoints(walls, tol) {
  // Proper Union-Find clustering: collect all endpoints, build clusters of
  // mutually-within-tol points, replace each with the centroid of its cluster.
  // This is order-independent unlike a linear-scan approach.
  const pts = [];
  for (const w of walls) {
    pts.push(w.start);
    pts.push(w.end);
  }

  // Union-Find
  const parent = pts.map((_, i) => i);
  function find(i) {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  }
  function union(i, j) {
    const ri = find(i), rj = find(j);
    if (ri !== rj) parent[ri] = rj;
  }

  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) <= tol) {
        union(i, j);
      }
    }
  }

  // Compute centroid per cluster root
  const sums = new Map(); // root → {sx, sy, n}
  for (let i = 0; i < pts.length; i++) {
    const r = find(i);
    if (!sums.has(r)) sums.set(r, { sx: 0, sy: 0, n: 0 });
    const s = sums.get(r);
    s.sx += pts[i].x; s.sy += pts[i].y; s.n++;
  }
  const centroids = new Map();
  for (const [r, { sx, sy, n }] of sums) {
    centroids.set(r, { x: sx / n, y: sy / n });
  }

  // Assign centroid to every point in-place (walls share point objects)
  for (let i = 0; i < pts.length; i++) {
    const c = centroids.get(find(i));
    pts[i].x = c.x; pts[i].y = c.y;
  }

  return walls;
}

function _deduplicateWalls(walls, tol) {
  const unique = [];
  for (const w of walls) {
    const dup = unique.some((u) =>
      (dist2(u.start, w.start) <= tol && dist2(u.end, w.end) <= tol) ||
      (dist2(u.start, w.end)   <= tol && dist2(u.end, w.start) <= tol)
    );
    if (!dup) unique.push(w);
  }
  return unique;
}

function dist2(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

// ---------------------------------------------------------------------------
// 4. Room Detection
// ---------------------------------------------------------------------------

/**
 * Detect rooms from walls using findClosedLoops.
 *
 * @param {Array<Wall>} walls
 * @param {{ minArea?: number, maxRooms?: number, tolerance?: number }} options
 * @returns {{ rooms: Array<Room>, loops: Array<Loop> }}
 */
export function detectRooms(walls, options = {}) {
  const {
    minArea   = 0.8,  // m² — small bathrooms are ~1.5m²; keep small
    maxRooms  = 60,
    tolerance = 0.15, // m — forwarded to findClosedLoops; callers may override
  } = options;

  const loops = findClosedLoops(walls, tolerance);
  const candidates = loops.filter(loop => loop.area >= minArea);
  const validLoops = (options.primitiveOnly ? candidates.filter(outer =>
    !candidates.some(inner => inner.area < outer.area &&
      inner.points.every(point => pointInPolygon(point, outer.points)) &&
      // Adjacent faces can share every vertex around a rectangular recess.
      // A shared boundary alone is insufficient evidence of containment.
      inner.points.every((a, i) => {
        const b = inner.points[(i + 1) % inner.points.length];
        return pointInPolygon({ x: (a.x + b.x)/2, y: (a.y + b.y)/2 }, outer.points);
      }))
  ) : candidates).slice(0, maxRooms);

  const rooms = validLoops.map((loop, i) => ({
    id:         loop.id,
    name:       loop.area > 60 ? 'Open Area' : `Room ${i + 1}`,
    floorColor: '#C9BFAF',
    roof: {
      enabled: true,
      type:    'flat',
      height:  0.18,
      color:   '#2A2E37',
      preset:  'plain',
    },
  }));

  return { rooms, loops: validLoops };
}

// ---------------------------------------------------------------------------
// 5. Opening Detection — fixed wall-perpendicular scan (Fix A7)
// ---------------------------------------------------------------------------

/**
 * Detect doors and windows by finding gaps along wall segments.
 * Band scan is now properly perpendicular to the wall direction.
 *
 * @param {Array<Wall>}  walls
 * @param {Array<Loop>}  loops
 * @param {Uint8Array}   binary         - processing-image binary mask
 * @param {number}       imageWidth     - processing image width
 * @param {number}       imageHeight    - processing image height
 * @param {ReturnType<makeCoordTransform>} xform
 * @param {object}       options
 * @returns {Array<Opening>}
 */
export function detectOpenings(
  walls, loops, binary, imageWidth, imageHeight, xform, options = {}
) {
  const {
    minDoorWidth   = 0.65,
    maxDoorWidth   = 2.4,
    minWindowWidth = 0.5,
    maxWindowWidth = 3.5,
  } = options;

  const MAX_OPENINGS = 120;
  const GAP_MIN_FRAC = 0.06; // minimum gap as fraction of wall length

  // Classify exterior walls (belong to the largest closed loop)
  const sortedLoops = [...loops].sort((a, b) => b.area - a.area);
  const outerWallIds = new Set(sortedLoops[0]?.id.split(',') ?? []);

  const openings = [];
  let doorCount = 0, winCount = 0;

  for (const wall of walls) {
    if (openings.length >= MAX_OPENINGS) break;

    const wallLen = dist2(wall.start, wall.end);
    if (wallLen < 0.4) continue;

    const gaps = _findGapsAlongWall(
      wall, binary, imageWidth, imageHeight, xform, GAP_MIN_FRAC
    );

    const isExterior = outerWallIds.has(wall.id);

    for (const gap of gaps) {
      if (openings.length >= MAX_OPENINGS) break;

      // Skip gaps at endpoints (T-junctions register as gaps)
      if (gap.tStart < 0.04 || gap.tEnd > 0.96) continue;

      const gapWidthM = gap.lengthM;
      let type = null, width, height, sillHeight;

      if (isExterior && gapWidthM >= minWindowWidth && gapWidthM <= maxWindowWidth) {
        type = 'window'; width = _r3(gapWidthM); height = 1.2; sillHeight = 0.9; winCount++;
      } else if (gapWidthM >= minDoorWidth && gapWidthM <= maxDoorWidth) {
        type = 'door'; width = _r3(Math.min(gapWidthM, 1.0)); height = 2.1; sillHeight = 0; doorCount++;
      }

      if (!type) continue;

      const idPrefix = type === 'door' ? 'door-ai' : 'window-ai';
      const count    = type === 'door' ? doorCount : winCount;

      openings.push({
        id:         `${idPrefix}-${count}`,
        type,
        wallId:     wall.id,
        position:   _r3((gap.tStart + gap.tEnd) / 2),
        width,
        height,
        sillHeight,
        isOpen:     false,
        _detected:  true,
      });
    }
  }

  return openings;
}

/**
 * Find gaps along a wall by sampling the binary image perpendicular to the wall.
 * Returns gaps as { tStart, tEnd, lengthM } in [0,1] wall-parametric space.
 *
 * The key fix (A7): the perpendicular sample band is now rotated to match the
 * wall's actual direction, so vertical walls are scanned correctly.
 *
 * @private
 */
function _findGapsAlongWall(wall, binary, imgW, imgH, xform, gapMinFrac) {
  // Convert wall endpoints from world → processing pixels
  const p1 = xform.worldToProc(wall.start.x, wall.start.y);
  const p2 = xform.worldToProc(wall.end.x,   wall.end.y);

  const pixLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (pixLen < 4) return [];

  const STEPS    = Math.max(12, Math.round(pixLen));
  const bandW    = 3; // pixels either side of centreline (perpendicular)

  // Unit tangent and normal of the wall
  const tx = (p2.x - p1.x) / pixLen;
  const ty = (p2.y - p1.y) / pixLen;
  const nx = -ty; // normal = perpendicular to tangent
  const ny =  tx;

  const gaps = [];
  let inGap  = false, gapStart = 0;

  for (let step = 0; step <= STEPS; step++) {
    const t  = step / STEPS;
    const bx = p1.x + t * (p2.x - p1.x);
    const by = p1.y + t * (p2.y - p1.y);

    // Sample perpendicular band (correct direction, not always vertical)
    let darkCount = 0, total = 0;
    for (let b = -bandW; b <= bandW; b++) {
      const sx = Math.round(bx + b * nx);
      const sy = Math.round(by + b * ny);
      if (sx < 0 || sx >= imgW || sy < 0 || sy >= imgH) continue;
      total++;
      if (binary[sy * imgW + sx] === 1) darkCount++;
    }

    const isDark = total > 0 && (darkCount / total) > 0.15;

    if (!isDark) {
      if (!inGap) { inGap = true; gapStart = t; }
    } else {
      if (inGap) {
        const gapFrac = t - gapStart;
        if (gapFrac >= gapMinFrac) {
          const lengthM = _r3(gapFrac * dist2(wall.start, wall.end));
          gaps.push({ tStart: gapStart, tEnd: t, lengthM });
        }
        inGap = false;
      }
    }
  }

  // Close trailing gap
  if (inGap) {
    const gapFrac = 1.0 - gapStart;
    if (gapFrac >= gapMinFrac) {
      const lengthM = _r3(gapFrac * dist2(wall.start, wall.end));
      gaps.push({ tStart: gapStart, tEnd: 1.0, lengthM });
    }
  }

  return gaps;
}

// ---------------------------------------------------------------------------
// 6. Assemble Full Envisioner Project
// ---------------------------------------------------------------------------

/**
 * Build a complete Envisioner floor design from detected geometry.
 *
 * @param {Array<Wall>}    walls
 * @param {Array<Room>}    rooms
 * @param {Array<Opening>} openings
 * @param {object}         meta      - { projectName }
 * @returns {{ design, projectName }}
 */
export function assembleReviewedProject(walls, rooms, openings, items, deletedIds, primitiveOnly) {
  const active = walls.filter(w => !w._disabled).map(({ _disabled, ...wall }) => wall);
  const detected = detectRooms(active, { minArea: 0.6, primitiveOnly });
  const reviewed = new Map(rooms.map(room => [room.id, room]));
  const remaining = detected.rooms.filter(room => !deletedIds.has(room.id)).map(room => {
    const { _loop, ...properties } = reviewed.get(room.id) ?? room;
    return properties;
  });
  const allowed = new Set(remaining.map(room => room.id));
  const accepted = items.filter(item => !item.excluded)
    .map(({ excluded, needsReview, sourceBox, ...item }) => item);
  const project = assembleEnvisionerProject(active, remaining, openings, {
    loops: detected.loops.filter(loop => allowed.has(loop.id)),
    furniture: accepted.filter(item => !Object.hasOwn(STAIR_CATALOG, item.type)),
    stairs: accepted.filter(item => Object.hasOwn(STAIR_CATALOG, item.type)),
  });
  // The editor and GLB exporter independently discover loops from editable walls.
  const suppressed = findClosedLoops(active).filter(loop => !allowed.has(loop.id));
  if (suppressed.length) project.design.floors[0].excludedRoomIds = suppressed.map(loop => loop.id);
  return project;
}

export function assembleEnvisionerProject(walls, rooms, openings, meta = {}) {
  const wallIds = new Set(walls.map(wall => wall.id));
  const hosted = openings.filter(opening => wallIds.has(opening.wallId));
  const doors   = hosted.filter((o) => o.type === 'door')
    .map(({ _detected: _d, type: _t, ...o }) => ({ ...o }));
  const windows = hosted.filter((o) => o.type === 'window')
    .map(({ _detected: _d, type: _t, ...o }) => ({ ...o }));

  const cleanWalls = walls.map(({ _angle: _a, _length: _l, ...w }) => w);

  const floor = {
    id:        'floor-0',
    label:     'Ground Floor',
    walls:     cleanWalls,
    doors,
    windows,
    rooms,
    materials: {
      wallColor:        '#d6c2a1',
      wallPreset:       'plain',
      doorFrameColor:   '#4b2e1e',
      doorPanelColor:   '#8b5a2b',
      windowFrameColor: '#eeeeee',
      windowGlassColor: '#78c7e8',
      roofColor:        '#555555',
      roofPreset:       'plain',
    },
    furniture: (meta.furniture ?? []).map(item => {
      const room = meta.loops?.find(loop => pointInPolygon(item, loop.points));
      return room ? { ...item, roomId: room.id } : item;
    }),
    stairs:    meta.stairs ?? [],
  };

  return {
    design: { floors: [floor] },
    projectName: meta.projectName || 'AI Floor Plan',
  };
}
