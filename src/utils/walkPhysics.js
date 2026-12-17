/**
 * walkPhysics.js — Pure 3D walkthrough collision & multi-floor stair-climbing solver.
 *
 * Precomputes solid wall/window/furniture OBBs, upper-floor slabs (minus stair holes),
 * and per-step treads across all stacked floors so Desktop Walk, Touch Joysticks,
 * Phone Stereo VR, and WebXR VR all share identical physics:
 *   - Walk smoothly through doorways while sliding along solid walls, windows, and furniture
 *   - Climb and descend all 5 stair types (`straight`, `l_shape`, `u_shape`, `winder`, `spiral`)
 *     directly onto upper floor slabs and back down without falling through ceilings
 */

import { FURNITURE_CATALOG } from './furniture.js';
import { floorRoomLoops, pointInPolygon } from './geometry.js';
import { getSpiralRadius, getStairOutline } from './stairs.js';
import { resolveRoomMetaForLoop } from './xrStudio.js';

const DEFAULT_MAX_STEP_UP = 0.62;
const DEFAULT_MAX_STEP_DOWN = 0.62;
const DEFAULT_BODY_HEIGHT = 1.65;

/**
 * Tests whether `(x, z)` lies inside polygon `points` and outside all `holes`.
 */
export function pointInPolygonWithHoles(x, z, points, holes = []) {
  const pt = { x, y: z };
  if (!points || points.length < 3 || !pointInPolygon(pt, points)) return false;
  if (Array.isArray(holes)) {
    for (const h of holes) {
      if (h && h.length >= 3 && pointInPolygon(pt, h)) return false;
    }
  }
  return true;
}

/**
 * Resolves overlap between a 2D circle `(cx, cz, radius)` and an oriented box `obb`.
 * Returns `{ x, z, hit }` pushed cleanly along the shortest separating axis.
 */
export function resolveCircleObb(cx, cz, radius, obb) {
  const dx = cx - obb.cx;
  const dz = cz - obb.cz;
  const localU = dx * obb.ux + dz * obb.uz;
  const localV = dx * obb.vx + dz * obb.vz;

  const clampedU = Math.max(-obb.halfU, Math.min(obb.halfU, localU));
  const clampedV = Math.max(-obb.halfV, Math.min(obb.halfV, localV));

  const diffU = localU - clampedU;
  const diffV = localV - clampedV;
  const distSq = diffU * diffU + diffV * diffV;

  if (distSq >= radius * radius) {
    return { x: cx, z: cz, hit: false };
  }

  let pushU = 0;
  let pushV = 0;
  const dist = Math.sqrt(distSq);
  if (dist > 1e-6) {
    const overlap = radius - dist;
    pushU = (diffU / dist) * overlap;
    pushV = (diffV / dist) * overlap;
  } else {
    // Circle center sits strictly inside the box — push along nearest edge.
    const penU = obb.halfU - Math.abs(localU);
    const penV = obb.halfV - Math.abs(localV);
    if (penU < penV) {
      pushU = (localU >= 0 ? 1 : -1) * (penU + radius);
    } else {
      pushV = (localV >= 0 ? 1 : -1) * (penV + radius);
    }
  }

  return {
    x: cx + pushU * obb.ux + pushV * obb.vx,
    z: cz + pushU * obb.uz + pushV * obb.vz,
    hit: true,
  };
}

function makeWorldBox({ cx, cz, rotY = 0, halfU, halfV, minY, maxY, kind }) {
  return {
    cx,
    cz,
    ux: Math.cos(rotY),
    uz: -Math.sin(rotY),
    vx: Math.sin(rotY),
    vz: Math.cos(rotY),
    halfU: Math.max(0.02, halfU),
    halfV: Math.max(0.02, halfV),
    minY,
    maxY,
    kind,
  };
}

function buildStairStepsForFloor(stair, baseY, floorHeight) {
  const {
    type = 'straight',
    x = 0,
    y = 0,
    rotation = 0,
    width = 1.0,
    run = 3.0,
    landingLength = 1.0,
    turnDirection = 'right',
    stepCount = 15,
  } = stair;

  const w = Math.max(0.4, width);
  const d = Math.max(0.8, run);
  const l = Math.max(0.4, landingLength);
  const N = Math.max(2, stepCount);
  const riser = floorHeight / N;
  const theta = (rotation * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  const steps = [];
  const pushStep = (lx, lz, sizeX, sizeZ, yBottomLocal, yTopLocal, localRotY = 0, { nonWalkable = false } = {}) => {
    const wx = x + lx * cosT - lz * sinT;
    const wz = y + lx * sinT + lz * cosT;
    steps.push({
      ...makeWorldBox({
        cx: wx,
        cz: wz,
        rotY: -theta + localRotY,
        halfU: sizeX / 2,
        halfV: sizeZ / 2,
        minY: baseY + yBottomLocal,
        maxY: baseY + yTopLocal,
        kind: 'stair',
      }),
      nonWalkable,
    });
  };

  if (type === 'straight') {
    const tread = d / N;
    for (let i = 0; i < N; i++) {
      const h = (i + 1) * riser;
      pushStep(0, -d / 2 + tread / 2 + i * tread, w, tread, 0, h);
    }
  } else if (type === 'l_shape') {
    const f1Run = d / 2;
    const f2Run = d / 2;
    const N1 = Math.max(1, Math.floor((N - 1) / 2));
    const N2 = Math.max(1, N - 1 - N1);
    const t1 = f1Run / N1;
    const t2 = f2Run / N2;

    for (let i = 0; i < N1; i++) {
      const h = (i + 1) * riser;
      pushStep(0, -f1Run / 2 + t1 / 2 + i * t1, w, t1, 0, h);
    }
    const hLand = (N1 + 1) * riser;
    const landingCenterZ = f1Run / 2 + l / 2;
    pushStep(0, landingCenterZ, w, l, 0, hLand);

    const dir = turnDirection === 'left' ? -1 : 1;
    for (let i = 0; i < N2; i++) {
      const h = (N1 + 1 + i + 1) * riser;
      const cx = (dir * w) / 2 + (dir * t2) / 2 + dir * i * t2;
      pushStep(cx, landingCenterZ, t2, w, 0, h);
    }
  } else if (type === 'u_shape') {
    const gap = stair.flightGap ?? 0.2;
    const f1Run = d / 2;
    const f2Run = d / 2;
    const N1 = Math.max(1, Math.floor((N - 1) / 2));
    const N2 = Math.max(1, N - 1 - N1);
    const t1 = f1Run / N1;
    const t2 = f2Run / N2;

    const f1OffsetX = turnDirection === 'left' ? w / 2 + gap / 2 : -(w / 2 + gap / 2);
    for (let i = 0; i < N1; i++) {
      const h = (i + 1) * riser;
      pushStep(f1OffsetX, -f1Run / 2 + t1 / 2 + i * t1, w, t1, 0, h);
    }

    const hLand = (N1 + 1) * riser;
    const landingCenterZ = f1Run / 2 + l / 2;
    pushStep(0, landingCenterZ, w * 2 + gap, l, 0, hLand);

    const f2OffsetX = -f1OffsetX;
    for (let i = 0; i < N2; i++) {
      const h = (N1 + 1 + i + 1) * riser;
      pushStep(f2OffsetX, landingCenterZ - l / 2 - t2 / 2 - i * t2, w, t2, 0, h);
    }
  } else if (type === 'winder') {
    const f1Run = d / 2;
    const f2Run = d / 2;
    const dir = turnDirection === 'left' ? -1 : 1;
    const N1 = Math.max(2, Math.floor((N - 3) / 2));
    const Nw = 3;
    const N2 = Math.max(2, N - N1 - Nw);
    const t1 = f1Run / N1;
    const t2 = f2Run / N2;

    for (let i = 0; i < N1; i++) {
      const h = (i + 1) * riser;
      pushStep(0, -f1Run / 2 + t1 / 2 + i * t1, w, t1, 0, h);
    }

    const pivotX = dir * (w / 2);
    const pivotZ = f1Run / 2;
    pushStep(pivotX, pivotZ, 0.14, 0.14, 0, floorHeight + 0.05, 0, { nonWalkable: true });

    for (let k = 0; k < Nw; k++) {
      const h = (N1 + k + 1) * riser;
      const frac = (k + 0.5) / Nw;
      const angle = frac * (Math.PI / 2);
      const rMid = w * 0.52;
      const sx = pivotX - dir * Math.cos(angle) * rMid;
      const sz = pivotZ + Math.sin(angle) * rMid;
      pushStep(sx, sz, w * 0.9, w * 0.34, 0, h, dir * angle);
    }

    const f2Z = f1Run / 2 + w / 2;
    for (let i = 0; i < N2; i++) {
      const h = (N1 + Nw + i + 1) * riser;
      const cx = (dir * w) / 2 + (dir * t2) / 2 + dir * i * t2;
      pushStep(cx, f2Z, t2, w, 0, h);
    }
  } else if (type === 'spiral') {
    const R = getSpiralRadius(stair);
    const dirSign = turnDirection === 'left' ? -1 : 1;
    const chord = ((2 * Math.PI * R * 0.52) / Math.max(8, N)) * 1.25;
    pushStep(0, 0, 0.18, 0.18, 0, floorHeight + 0.06, 0, { nonWalkable: true });

    for (let i = 0; i < N; i++) {
      const hTop = (i + 1) * riser;
      const thetaStep = dirSign * (i / N) * Math.PI * 1.75;
      const cx = Math.cos(thetaStep) * R * 0.52;
      const cz = Math.sin(thetaStep) * R * 0.52;
      pushStep(cx, cz, R * 0.88, chord, Math.max(0, hTop - 0.06), hTop, -thetaStep);
    }
  }

  return steps;
}

/**
 * Precomputes solid colliders and walkable surfaces across all stacked floors.
 */
export function buildWalkCollider({
  floors = [],
  floorBaseYs = [],
  cantileverSlabsByFloor = {},
} = {}) {
  const wallBoxes = [];
  const furnBoxes = [];
  const stairSteps = [];
  const floorSlabs = [];

  for (let idx = 0; idx < floors.length; idx++) {
    const floor = floors[idx] || {};
    const baseY = floorBaseYs[idx] ?? 0;
    const nextBaseY = idx + 1 < floors.length ? floorBaseYs[idx + 1] : null;
    const fWalls = floor.walls || [];
    const defaultWallH = fWalls.length > 0 ? Math.max(...fWalls.map((w) => w.height ?? 3)) : 3;
    const floorHeight = nextBaseY != null ? Math.max(1.5, nextBaseY - baseY) : defaultWallH;

    // 1. Solid wall segments (splitting cleanly at doorways while keeping windows solid)
    const fDoors = floor.doors || [];
    const fWindows = floor.windows || [];
    for (const wall of fWalls) {
      if (!wall?.start || !wall?.end) continue;
      const dx = wall.end.x - wall.start.x;
      const dz = wall.end.y - wall.start.y;
      const length = Math.hypot(dx, dz);
      if (length < 1e-4) continue;

      const ux = dx / length;
      const uz = dz / length;
      const vx = -uz;
      const vz = ux;
      const wHeight = wall.height ?? 3;
      const halfThick = Math.max(0.08, (wall.thickness ?? 0.2) / 2);

      const cuts = [
        ...fDoors
          .filter((d) => d.wallId === wall.id)
          .map((d) => ({
            start: Math.max(0, (d.position ?? 0.5) * length - (d.width ?? 0.9) / 2),
            end: Math.min(length, (d.position ?? 0.5) * length + (d.width ?? 0.9) / 2),
            yBottom: d.sillHeight ?? 0,
            yTop: Math.min(wHeight, (d.sillHeight ?? 0) + (d.height ?? 2.1)),
            isDoor: true,
          })),
        ...fWindows
          .filter((w) => w.wallId === wall.id)
          .map((w) => ({
            start: Math.max(0, (w.position ?? 0.5) * length - (w.width ?? 1.0) / 2),
            end: Math.min(length, (w.position ?? 0.5) * length + (w.width ?? 1.0) / 2),
            yBottom: w.sillHeight ?? 0.9,
            yTop: Math.min(wHeight, (w.sillHeight ?? 0.9) + (w.height ?? 1.2)),
            isDoor: false,
          })),
      ].sort((a, b) => a.start - b.start);

      const pushWallPart = (from, to, yMinLocal, yMaxLocal) => {
        if (to - from < 0.04 || yMaxLocal - yMinLocal < 0.05) return;
        const midAlong = (from + to) / 2;
        wallBoxes.push({
          cx: wall.start.x + ux * midAlong,
          cz: wall.start.y + uz * midAlong,
          ux,
          uz,
          vx,
          vz,
          halfU: (to - from) / 2,
          halfV: halfThick,
          minY: baseY + yMinLocal,
          maxY: baseY + yMaxLocal,
          kind: 'wall',
        });
      };

      let cursor = 0;
      for (const cut of cuts) {
        if (cursor < cut.start) {
          pushWallPart(cursor, cut.start, 0, wHeight);
        }
        if (cut.isDoor) {
          if (cut.yBottom > 0.05) pushWallPart(cut.start, cut.end, 0, cut.yBottom);
          if (cut.yTop < wHeight - 0.05) pushWallPart(cut.start, cut.end, cut.yTop, wHeight);
        } else {
          // Windows block walking across the entire cut span.
          pushWallPart(cut.start, cut.end, 0, wHeight);
        }
        cursor = Math.max(cursor, cut.end);
      }
      if (cursor < length) {
        pushWallPart(cursor, length, 0, wHeight);
      }
    }

    // 2. Furniture solid colliders (excluding thin floor rugs)
    for (const item of floor.furniture || []) {
      if (!item || item.type === 'rug') continue;
      const cat = FURNITURE_CATALOG[item.type] || { footprintW: 1.0, footprintD: 1.0, height: 0.8 };
      const scale = item.scale ?? 1;
      const theta = ((item.rotation ?? 0) * Math.PI) / 180;
      furnBoxes.push(
        makeWorldBox({
          cx: item.x ?? 0,
          cz: item.y ?? 0,
          rotY: -theta,
          halfU: (cat.footprintW * scale) / 2,
          halfV: (cat.footprintD * scale) / 2,
          minY: baseY,
          maxY: baseY + (cat.height ?? 0.8) * scale,
          kind: 'furniture',
        })
      );
    }

    // 3. Stair step geometry
    const fStairs = floor.stairs || [];
    for (const stair of fStairs) {
      stairSteps.push(...buildStairStepsForFloor(stair, baseY, floorHeight));
    }

    // 4. Upper-floor walkable slabs + flat roof decks (excluding stair cutouts)
    const loops = floorRoomLoops(floor);
    if (idx > 0) {
      const belowStairs = floors[idx - 1]?.stairs || [];
      const holes = belowStairs.map((s) => getStairOutline(s)).filter((o) => o.length >= 3);
      for (const loop of loops) {
        if (!loop?.points || loop.points.length < 3) continue;
        floorSlabs.push({
          points: loop.points,
          holes,
          topY: baseY,
          floorIdx: idx,
        });
      }

      const lowerCants = cantileverSlabsByFloor[idx - 1] || [];
      for (const cant of lowerCants) {
        for (const strip of cant.strips || []) {
          if (strip?.length >= 3) {
            floorSlabs.push({
              points: strip,
              holes,
              topY: baseY,
              floorIdx: idx,
            });
          }
        }
      }
    }

    // Also include walkable flat roof terraces / ceiling decks at baseY + floorHeight
    const ceilingHoles = fStairs.map((s) => getStairOutline(s)).filter((o) => o.length >= 3);
    const fRooms = floor.rooms || [];
    for (const loop of loops) {
      if (!loop?.points || loop.points.length < 3) continue;
      const meta = resolveRoomMetaForLoop(loop, fRooms) || {};
      const explicitRoof = meta.roof;
      const isWalkableRoof =
        (explicitRoof?.enabled && explicitRoof.type !== 'gable') ||
        idx + 1 < floors.length;
      if (isWalkableRoof) {
        floorSlabs.push({
          points: loop.points,
          holes: ceilingHoles,
          topY: baseY + floorHeight,
          floorIdx: idx + 1,
        });
      }
    }
  }

  return {
    groundY: floorBaseYs[0] ?? 0,
    floorBaseYs,
    wallBoxes,
    furnBoxes,
    stairSteps,
    floorSlabs,
  };
}

function pointInsideWorldObb(x, z, obb, margin = 0) {
  const dx = x - obb.cx;
  const dz = z - obb.cz;
  const u = dx * obb.ux + dz * obb.uz;
  const v = dx * obb.vx + dz * obb.vz;
  return Math.abs(u) <= obb.halfU + margin && Math.abs(v) <= obb.halfV + margin;
}

/**
 * Finds the highest walkable floor/stair surface under `(x, z)` reachable from `curFootY`.
 */
export function findSurfaceYAt({
  collider,
  x,
  z,
  curFootY = 0,
  maxStepUp = DEFAULT_MAX_STEP_UP,
  probeRadius = 0.14,
} = {}) {
  if (!collider) return curFootY;
  let bestY = collider.groundY ?? 0;

  const sampleOffsets = probeRadius > 0
    ? [
        [0, 0],
        [probeRadius, 0],
        [-probeRadius, 0],
        [0, probeRadius],
        [0, -probeRadius],
      ]
    : [[0, 0]];

  // Check upper floor slabs outside stair cutouts
  for (const slab of collider.floorSlabs || []) {
    if (slab.topY > curFootY + maxStepUp) continue;
    for (const [ox, oz] of sampleOffsets) {
      if (pointInPolygonWithHoles(x + ox, z + oz, slab.points, slab.holes)) {
        if (slab.topY > bestY) bestY = slab.topY;
        break;
      }
    }
  }

  // Check walkable stair treads
  for (const step of collider.stairSteps || []) {
    if (step.nonWalkable) continue;
    if (step.maxY > curFootY + maxStepUp) continue;
    for (const [ox, oz] of sampleOffsets) {
      if (pointInsideWorldObb(x + ox, z + oz, step, 0.04)) {
        if (step.maxY > bestY) bestY = step.maxY;
        break;
      }
    }
  }

  return bestY;
}

/**
 * Resolves horizontal collisions against walls/windows/furniture/non-steppable stairs
 * using swept sub-steps (preventing wall tunneling even on large movement deltas)
 * and updates vertical elevation cleanly as you climb or descend stairs across floors.
 */
export function resolveWalkStep({
  collider,
  x,
  z,
  footY = 0,
  targetX,
  targetZ,
  deltaSec = 0.016,
  bodyRadius = 0.19,
  maxStepUp = DEFAULT_MAX_STEP_UP,
  maxStepDown = DEFAULT_MAX_STEP_DOWN,
} = {}) {
  if (!collider) {
    return { x: targetX, z: targetZ, footY, surfaceY: footY, blocked: false, floorIdx: 0 };
  }

  const totalDx = targetX - x;
  const totalDz = targetZ - z;
  const totalDist = Math.hypot(totalDx, totalDz);
  const subSteps = Math.max(1, Math.min(24, Math.ceil(totalDist / 0.07)));
  const stepDx = totalDx / subSteps;
  const stepDz = totalDz / subSteps;
  const subDt = deltaSec / subSteps;

  let resX = x;
  let resZ = z;
  let curFootY = footY;
  let supportY = curFootY;
  let blocked = false;

  for (let sub = 0; sub < subSteps; sub++) {
    let subX = resX + stepDx;
    let subZ = resZ + stepDz;

    const preSurfaceY = findSurfaceYAt({
      collider,
      x: subX,
      z: subZ,
      curFootY,
      maxStepUp,
      probeRadius: 0.14,
    });
    const effectiveFootY = preSurfaceY > curFootY && preSurfaceY - curFootY <= maxStepUp
      ? preSurfaceY
      : curFootY;

    const bodyBottom = effectiveFootY + 0.28;
    const bodyTop = effectiveFootY + DEFAULT_BODY_HEIGHT - 0.08;

    // Iterative horizontal circle-vs-OBB push-out (3 passes resolve corners smoothly)
    for (let pass = 0; pass < 3; pass++) {
      for (const wall of collider.wallBoxes) {
        if (wall.maxY <= bodyBottom || wall.minY >= bodyTop) continue;
        const out = resolveCircleObb(subX, subZ, bodyRadius, wall);
        if (out.hit) {
          subX = out.x;
          subZ = out.z;
          blocked = true;
        }
      }

      for (const furn of collider.furnBoxes) {
        if (furn.maxY <= bodyBottom || furn.minY >= bodyTop) continue;
        const out = resolveCircleObb(subX, subZ, Math.min(bodyRadius, 0.16), furn);
        if (out.hit) {
          subX = out.x;
          subZ = out.z;
          blocked = true;
        }
      }

      for (const step of collider.stairSteps) {
        if (!step.nonWalkable && step.maxY <= effectiveFootY + maxStepUp) continue;
        if (step.maxY <= bodyBottom || step.minY >= bodyTop) continue;
        const out = resolveCircleObb(subX, subZ, 0.09, step);
        if (out.hit) {
          subX = out.x;
          subZ = out.z;
          blocked = true;
        }
      }
    }

    supportY = findSurfaceYAt({
      collider,
      x: subX,
      z: subZ,
      curFootY: effectiveFootY,
      maxStepUp,
      probeRadius: 0.14,
    });

    if (supportY >= curFootY) {
      curFootY = supportY;
    } else if (curFootY - supportY <= maxStepDown) {
      curFootY = supportY;
    } else {
      const fallStep = 6.5 * Math.min(subDt, 0.1);
      curFootY = Math.max(supportY, curFootY - fallStep);
    }

    resX = subX;
    resZ = subZ;
  }

  // Identify current floor index from footY
  const baseYs = collider.floorBaseYs || [0];
  let floorIdx = 0;
  for (let i = 0; i < baseYs.length; i++) {
    if (curFootY + 0.35 >= baseYs[i]) {
      floorIdx = i;
    }
  }

  return {
    x: resX,
    z: resZ,
    footY: curFootY,
    surfaceY: supportY,
    blocked,
    floorIdx,
  };
}
