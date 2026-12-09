/**
 * cad.js — Pure 2D CAD snap, orthogonal lock, object-snap (OSNAP),
 * numeric wall targeting, and tape-measure math.
 */

export const SNAP_PRESETS = [
  { label: '0.10m', shortLabel: '0.10m', value: 0.1 },
  { label: '0.25m', shortLabel: '0.25m', value: 0.25 },
  { label: '0.50m', shortLabel: '0.50m', value: 0.5 },
  { label: 'Free', shortLabel: 'FREE', value: 0 },
];

/**
 * Round a numeric coordinate cleanly to avoid binary float artifacts.
 */
function roundClean(val) {
  return Math.round(val * 10000) / 10000;
}

/**
 * Snaps a coordinate to the nearest grid increment (`step` metres).
 * When step <= 0, returns the raw value rounded cleanly to 0.01m precision.
 */
export function snapValue(raw, step = 0.5) {
  if (!Number.isFinite(raw)) return 0;
  if (!step || step <= 0) return Math.round(raw * 100) / 100;
  return roundClean(Math.round(raw / step) * step);
}

/**
 * Constrains vector from `start` to `target` to the nearest 45-degree axis
 * while preserving the projected length along that snapped ray.
 */
export function applyOrthoConstraint(start, target) {
  if (!start || !target) return target;
  const dx = target.x - start.x;
  const dy = target.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: start.x, y: start.y };

  const stepRad = Math.PI / 4; // 45 deg
  const rawAngle = Math.atan2(dy, dx);
  const snappedAngle = Math.round(rawAngle / stepRad) * stepRad;
  const ux = Math.cos(snappedAngle);
  const uy = Math.sin(snappedAngle);
  const projLen = Math.max(0, dx * ux + dy * uy);

  return {
    x: roundClean(start.x + ux * projLen),
    y: roundClean(start.y + uy * projLen),
  };
}

/**
 * Finds the nearest existing wall endpoint (`end`) or midpoint (`mid`) within `thresholdWorld` metres.
 * Endpoints are prioritized over midpoints on ties so loop closure remains crisp.
 */
export function findObjectSnapTarget(
  worldPt,
  walls = [],
  { thresholdWorld = 0.35, excludeWallId = null, excludeWhichEnd = null } = {}
) {
  if (!worldPt || !Array.isArray(walls) || walls.length === 0) return null;

  let bestEnd = null;
  let bestEndDist = thresholdWorld;
  let bestMid = null;
  let bestMidDist = thresholdWorld;

  for (const w of walls) {
    if (!w?.start || !w?.end) continue;

    if (!(w.id === excludeWallId && excludeWhichEnd === 'start')) {
      const dStart = Math.hypot(worldPt.x - w.start.x, worldPt.y - w.start.y);
      if (dStart <= bestEndDist) {
        bestEndDist = dStart;
        bestEnd = { kind: 'end', wallId: w.id, x: w.start.x, y: w.start.y, distance: dStart };
      }
    }

    if (!(w.id === excludeWallId && excludeWhichEnd === 'end')) {
      const dEnd = Math.hypot(worldPt.x - w.end.x, worldPt.y - w.end.y);
      if (dEnd <= bestEndDist) {
        bestEndDist = dEnd;
        bestEnd = { kind: 'end', wallId: w.id, x: w.end.x, y: w.end.y, distance: dEnd };
      }
    }

    if (w.id !== excludeWallId) {
      const mx = (w.start.x + w.end.x) / 2;
      const my = (w.start.y + w.end.y) / 2;
      const dMid = Math.hypot(worldPt.x - mx, worldPt.y - my);
      if (dMid <= bestMidDist) {
        bestMidDist = dMid;
        bestMid = { kind: 'mid', wallId: w.id, x: mx, y: my, distance: dMid };
      }
    }
  }

  return bestEnd || bestMid || null;
}

/**
 * Computes the resolved drafting coordinate given raw cursor position,
 * wall OSNAP targets, grid increment, and optional Shift ortho-lock.
 */
export function resolveDraftPoint({
  rawWorld,
  walls = [],
  gridStep = 0.5,
  orthoLock = false,
  startPoint = null,
  thresholdWorld = 0.32,
  excludeWallId = null,
  excludeWhichEnd = null,
}) {
  if (!rawWorld) return { point: { x: 0, y: 0 }, osnap: null };

  const osnap = findObjectSnapTarget(rawWorld, walls, {
    thresholdWorld,
    excludeWallId,
    excludeWhichEnd,
  });

  if (osnap) {
    return {
      point: { x: roundClean(osnap.x), y: roundClean(osnap.y) },
      osnap,
    };
  }

  let candidate = {
    x: snapValue(rawWorld.x, gridStep),
    y: snapValue(rawWorld.y, gridStep),
  };

  if (orthoLock && startPoint) {
    const rawConstrained = applyOrthoConstraint(startPoint, rawWorld);
    candidate = gridStep > 0
      ? applyOrthoConstraint(startPoint, {
          x: snapValue(rawConstrained.x, gridStep),
          y: snapValue(rawConstrained.y, gridStep),
        })
      : rawConstrained;
  }

  return { point: candidate, osnap: null };
}

/**
 * Given a start point, an aimed target point, and an explicit positive length (metres),
 * returns an exact endpoint along that ray. Defaults to +X if points coincide.
 */
export function computePointAtDistanceAndAngle(start, target, lengthMeters) {
  if (!start || !Number.isFinite(lengthMeters) || lengthMeters <= 0) return target || start;
  const dx = target ? target.x - start.x : 1;
  const dy = target ? target.y - start.y : 0;
  const rawLen = Math.hypot(dx, dy);
  const angle = rawLen > 1e-6 ? Math.atan2(dy, dx) : 0;
  return {
    x: roundClean(start.x + Math.cos(angle) * lengthMeters),
    y: roundClean(start.y + Math.sin(angle) * lengthMeters),
  };
}

/**
 * Computes distance, horizontal/vertical deltas, midpoint, and azimuth angle between two world points.
 */
export function computeTapeMeasurement(p1, p2) {
  if (!p1 || !p2) return null;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const length = Math.hypot(dx, dy);
  const angleDeg = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360);
  return {
    dx: roundClean(dx),
    dy: roundClean(dy),
    absDx: roundClean(Math.abs(dx)),
    absDy: roundClean(Math.abs(dy)),
    length: roundClean(length),
    angleDeg,
    midX: (p1.x + p2.x) / 2,
    midY: (p1.y + p2.y) / 2,
  };
}
