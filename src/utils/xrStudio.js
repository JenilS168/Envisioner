/**
 * xrStudio.js — Pure helpers for WebXR AR/VR sessions, Apple AR Quick Look detection,
 * 3D section cutoffs, room camera presets, and virtual/XR locomotion math.
 */

import { Euler, Quaternion, Vector3 } from 'three';
import { computePolygonBounds, floorRoomLoops, pointInPolygon } from './geometry.js';

/**
 * Synchronous capability hints safe to evaluate in React render/effects or JSDOM.
 */
export function detectStaticXrHints({ nav, win, doc } = {}) {
  const safeNav = nav ?? (typeof navigator !== 'undefined' ? navigator : undefined);
  const safeWin = win ?? (typeof window !== 'undefined' ? window : undefined);
  const safeDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);

  const ua = safeNav?.userAgent || '';
  const hasWebXrApi = Boolean(safeNav?.xr && typeof safeNav.xr.isSessionSupported === 'function');
  const isTouchDevice = Boolean(
    (safeNav?.maxTouchPoints ?? 0) > 0 ||
    safeWin?.matchMedia?.('(pointer: coarse)')?.matches
  );

  let supportsRelAr = false;
  try {
    const anchor = safeDoc?.createElement?.('a');
    supportsRelAr = Boolean(anchor?.relList?.supports?.('ar'));
  } catch {
    supportsRelAr = false;
  }

  const isIosUa = /iPad|iPhone|iPod/i.test(ua) || (/Macintosh/i.test(ua) && (safeNav?.maxTouchPoints ?? 0) > 1);
  const isIosQuickLook = Boolean(supportsRelAr || isIosUa);

  return {
    hasWebXrApi,
    isTouchDevice,
    isIosQuickLook,
  };
}

/**
 * Queries browser WebXR support for `immersive-vr` and `immersive-ar`.
 * Never throws in insecure contexts or unsupported browsers.
 */
export async function checkXrSupport(nav) {
  const safeNav = nav ?? (typeof navigator !== 'undefined' ? navigator : undefined);
  const hints = detectStaticXrHints({ nav: safeNav });
  if (!safeNav?.xr || typeof safeNav.xr.isSessionSupported !== 'function') {
    return { ...hints, vrSupported: false, arSupported: false };
  }

  const probe = async (mode) => {
    try {
      return Boolean(await safeNav.xr.isSessionSupported(mode));
    } catch {
      return false;
    }
  };

  const [vrSupported, arSupported] = await Promise.all([
    probe('immersive-vr'),
    probe('immersive-ar'),
  ]);

  return {
    ...hints,
    vrSupported,
    arSupported,
  };
}

/**
 * Resolves room metadata matching a detected wall loop by exact ID or wall-ID subset.
 */
export function resolveRoomMetaForLoop(loop, rooms = []) {
  if (!loop || !Array.isArray(rooms) || rooms.length === 0) return null;
  const direct = rooms.find((r) => r.id === loop.id);
  if (direct) return direct;

  const loopWallSet = new Set(String(loop.id || '').split(',').filter(Boolean));
  if (loopWallSet.size === 0) return null;

  return (
    rooms.find((r) => {
      const rWalls = Array.isArray(r.wallIds) && r.wallIds.length
        ? r.wallIds
        : String(r.id || '').replace(/^room-/, '').split(',').filter(Boolean);
      if (rWalls.length === 0) return false;
      const rWallSet = new Set(rWalls);
      return (
        [...loopWallSet].every((w) => rWallSet.has(w)) ||
        [...rWallSet].every((w) => loopWallSet.has(w))
      );
    }) || null
  );
}

/**
 * Finds an eye/teleport landing point guaranteed inside `loop.points` even for L-shaped rooms.
 */
export function findSafeRoomPoint(loop) {
  const pts = loop?.points;
  if (!Array.isArray(pts) || pts.length < 3) {
    return { x: loop?.bounds?.centerX ?? 0, z: loop?.bounds?.centerY ?? 0 };
  }

  const bounds = loop.bounds || computePolygonBounds(pts);
  const cx = bounds.centerX;
  const cz = bounds.centerY;
  if (pointInPolygon({ x: cx, y: cz }, pts)) {
    return { x: cx, z: cz };
  }

  // Grid-probe inside bounding box and pick interior point closest to bbox center.
  let best = null;
  let bestDistSq = Infinity;
  const steps = 6;
  for (let ix = 1; ix < steps; ix++) {
    for (let iz = 1; iz < steps; iz++) {
      const px = bounds.minX + (bounds.width * ix) / steps;
      const pz = bounds.minY + (bounds.depth * iz) / steps;
      if (!pointInPolygon({ x: px, y: pz }, pts)) continue;
      const distSq = (px - cx) ** 2 + (pz - cz) ** 2;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        best = { x: px, z: pz };
      }
    }
  }
  if (best) return best;

  // Fallback: midpoint to centroid
  const avgX = pts.reduce((acc, p) => acc + p.x, 0) / pts.length;
  const avgZ = pts.reduce((acc, p) => acc + p.y, 0) / pts.length;
  return { x: avgX, z: avgZ };
}

/**
 * Builds Orbit and First-Person camera waypoints for each enclosed room on the active floor.
 */
export function buildRoomCameraTargets({ closedLoops = [], rooms = [], activeBaseY = 0 } = {}) {
  const list = [];
  closedLoops.forEach((loop, index) => {
    const meta = resolveRoomMetaForLoop(loop, rooms);
    const customName = String(meta?.name || '').trim();
    const name = customName || `Room ${index + 1}`;
    const safePt = findSafeRoomPoint(loop);
    const bounds = loop.bounds || computePolygonBounds(loop.points || []);
    const diag = Math.max(bounds.width || 3, bounds.depth || 3, 2.5);

    list.push({
      id: loop.id || `room-${index}`,
      name,
      area: Number((loop.area || 0).toFixed(1)),
      centerX: safePt.x,
      centerZ: safePt.z,
      eyePos: [safePt.x, activeBaseY + 1.65, safePt.z],
      orbitPos: [
        bounds.centerX + diag * 0.65,
        activeBaseY + diag * 0.95 + 1.2,
        bounds.centerY + diag * 0.85,
      ],
      orbitTarget: [bounds.centerX, activeBaseY + 0.9, bounds.centerY],
    });
  });

  return list;
}

/**
 * Computes overall 3D scene bounds for camera framing, AR anchoring, and section cut sliders.
 */
export function computeBuildingBounds({
  allFloors = [],
  activeFloorId = null,
  floorBaseYs = [],
  showAllFloors = false,
  walls = [],
} = {}) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const floorsToScan =
    showAllFloors && allFloors.length > 0
      ? allFloors.map((floor, idx) => ({ floor, baseY: floorBaseYs[idx] ?? 0 }))
      : [
          {
            floor: allFloors.find((f) => f.id === activeFloorId) || { walls },
            baseY: 0,
          },
        ];

  let foundWall = false;
  for (const { floor, baseY } of floorsToScan) {
    const fWalls = floor?.walls || [];
    for (const w of fWalls) {
      if (!w?.start || !w?.end) continue;
      foundWall = true;
      minX = Math.min(minX, w.start.x, w.end.x);
      maxX = Math.max(maxX, w.start.x, w.end.x);
      minZ = Math.min(minZ, w.start.y, w.end.y);
      maxZ = Math.max(maxZ, w.start.y, w.end.y);
      minY = Math.min(minY, baseY);
      maxY = Math.max(maxY, baseY + (w.height ?? 3));
    }
    const loops = floorRoomLoops(floor || {});
    for (const loop of loops) {
      if (!loop?.bounds) continue;
      foundWall = true;
      minX = Math.min(minX, loop.bounds.minX);
      maxX = Math.max(maxX, loop.bounds.maxX);
      minZ = Math.min(minZ, loop.bounds.minY);
      maxZ = Math.max(maxZ, loop.bounds.maxY);
      minY = Math.min(minY, baseY);
      maxY = Math.max(maxY, baseY + 3);
    }
  }

  if (!foundWall) {
    return {
      minX: -4,
      maxX: 4,
      minZ: -4,
      maxZ: 4,
      minY: 0,
      maxY: 3,
      centerX: 0,
      centerZ: 0,
      width: 8,
      depth: 8,
      span: 8,
      maxHeight: 3,
    };
  }

  const width = Math.max(1, maxX - minX);
  const depth = Math.max(1, maxZ - minZ);
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    minY,
    maxY,
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
    width,
    depth,
    span: Math.max(width, depth),
    maxHeight: Math.max(0.5, maxY - minY),
  };
}

/**
 * Computes normalized XR placement transform for Tabletop (~85cm) vs 1:1 Life-Size AR anchoring.
 */
export function computeArScenePlacement({
  bounds,
  scaleMode = 'tabletop',
  tabletopTargetM = 0.85,
} = {}) {
  const b = bounds || computeBuildingBounds();
  const scale =
    scaleMode === 'lifesize'
      ? 1
      : tabletopTargetM / Math.max(b.span || 8, 1);

  return {
    scale,
    offset: [
      (-b.centerX * scale) || 0,
      (-b.minY * scale) || 0,
      (-b.centerZ * scale) || 0,
    ],
    scaleLabel: scaleMode === 'lifesize' ? '1:1 Life-Size' : `Tabletop (~${Math.round(tabletopTargetM * 100)} cm)`,
  };
}

/**
 * Converts virtual joystick / gamepad / directional inputs (`moveX` right, `moveY` forward)
 * and head/camera yaw angle into world XZ displacement in metres.
 */
export function computeWalkMotion({ yaw = 0, moveX = 0, moveY = 0, deltaSec = 0, speedMps = 2.6 } = {}) {
  const mag = Math.hypot(moveX, moveY);
  if (mag <= 1e-4 || deltaSec <= 0) return { dx: 0, dz: 0 };

  const clampedMag = Math.min(1, mag);
  const nx = moveX / mag;
  const ny = moveY / mag;

  const fwdX = -Math.sin(yaw);
  const fwdZ = -Math.cos(yaw);
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);

  const step = speedMps * clampedMag * Math.min(deltaSec, 0.1);
  return {
    dx: (fwdX * ny + rightX * nx) * step,
    dz: (fwdZ * ny + rightZ * nx) * step,
  };
}

/**
 * Builds camera/teleport room targets across all stacked floors.
 */
export function buildAllFloorRoomTargets({
  allFloors = [],
  floorBaseYs = [],
  singleFloorData = null,
} = {}) {
  if (!allFloors || allFloors.length === 0) {
    const fallbackTargets = buildRoomCameraTargets({
      closedLoops: singleFloorData?.closedLoops || [],
      rooms: singleFloorData?.rooms || [],
      activeBaseY: 0,
    });
    return fallbackTargets.map((t) => ({ ...t, floorIdx: 0, baseY: 0, floorLabel: 'Ground Floor' }));
  }

  const multiFloor = allFloors.length > 1;
  const combined = [];
  for (let idx = 0; idx < allFloors.length; idx++) {
    const floor = allFloors[idx];
    const baseY = floorBaseYs[idx] ?? 0;
    const loops = floorRoomLoops(floor);
    const shortTag = idx === 0 ? 'GF' : `${idx}F`;
    const floorLabel = floor.label || (idx === 0 ? 'Ground Floor' : `${idx}F`);
    const targets = buildRoomCameraTargets({
      closedLoops: loops,
      rooms: floor.rooms || [],
      activeBaseY: baseY,
    });
    for (const t of targets) {
      combined.push({
        ...t,
        id: `${floor.id || idx}:${t.id}`,
        name: multiFloor ? `${t.name} · ${shortTag}` : t.name,
        floorIdx: idx,
        baseY,
        floorLabel,
      });
    }
  }
  return combined;
}

const _zee = new Vector3(0, 0, 1);
const _upWorld = new Vector3(0, 1, 0);
const _q1 = new Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 around X
const _euler = new Euler();
const _q0 = new Quaternion();
const _gyroAxis = new Vector3();
const _gyroQ = new Quaternion();
const _gravVec = new Vector3();

/**
 * Converts browser `deviceorientation` angles (degrees) + screen orientation angle
 * into a world-aligned Three.js camera quaternion (`[x, y, z, w]`) safe in portrait & landscape VR.
 */
export function computeDeviceOrientationQuaternion({
  alpha = 0,
  beta = 0,
  gamma = 0,
  screenAngle = 0,
} = {}) {
  const degToRad = Math.PI / 180;
  _euler.set((beta || 0) * degToRad, (alpha || 0) * degToRad, -(gamma || 0) * degToRad, 'YXZ');
  const q = new Quaternion().setFromEuler(_euler);
  q.multiply(_q1);
  q.multiply(_q0.setFromAxisAngle(_zee, -(screenAngle || 0) * degToRad));
  return [q.x, q.y, q.z, q.w];
}

/**
 * Converts a Generic Sensor API `RelativeOrientationSensor` `[x, y, z, w]` quaternion
 * into the world-aligned Three.js camera quaternion for the active `screenAngle`.
 */
export function computeRelativeSensorQuaternion({
  x = 0,
  y = 0,
  z = 0,
  w = 1,
  screenAngle = 0,
} = {}) {
  const degToRad = Math.PI / 180;
  const q = new Quaternion(x || 0, y || 0, z || 0, Number.isFinite(w) ? w : 1).normalize();
  q.multiply(_q1);
  q.multiply(_q0.setFromAxisAngle(_zee, -(screenAngle || 0) * degToRad));
  return [q.x, q.y, q.z, q.w];
}

/**
 * Integrates MEMS `devicemotion.rotationRate` angular velocities (deg/s in phone frame)
 * directly in camera-local space so VR head turning keeps working smoothly even when
 * `deviceorientation` compass/magnetometer readings stall or are blocked by a VR magnet.
 */
export function integrateDeviceRotationRate({
  quat = [0, 0, 0, 1],
  rotAlphaDeg = 0,
  rotBetaDeg = 0,
  rotGammaDeg = 0,
  screenAngle = 0,
  deltaSec = 0,
  gravX,
  gravY,
  gravZ,
  horizonBlend = 0.035,
} = {}) {
  const q = new Quaternion(
    quat[0] || 0,
    quat[1] || 0,
    quat[2] || 0,
    Number.isFinite(quat[3]) ? quat[3] : 1
  ).normalize();
  const degToRad = Math.PI / 180;
  const dt = Math.max(0, Math.min(0.1, deltaSec || 0));

  if (dt > 0) {
    _gyroAxis.set(
      (rotBetaDeg || 0) * degToRad * dt,
      (rotGammaDeg || 0) * degToRad * dt,
      (rotAlphaDeg || 0) * degToRad * dt
    );
    _gyroAxis.applyAxisAngle(_zee, (screenAngle || 0) * degToRad);
    const angle = _gyroAxis.length();
    if (angle > 1e-6) {
      _gyroAxis.divideScalar(angle);
      _gyroQ.setFromAxisAngle(_gyroAxis, angle);
      q.multiply(_gyroQ).normalize();
    }
  }

  // Gently remove pitch/roll gyro drift toward measured gravity UP without changing yaw
  if (Number.isFinite(gravX) && Number.isFinite(gravY) && Number.isFinite(gravZ) && horizonBlend > 0) {
    const gLen = Math.hypot(gravX, gravY, gravZ);
    if (gLen > 7.8 && gLen < 11.8) {
      _gravVec.set(gravX / gLen, gravY / gLen, gravZ / gLen);
      _gravVec.applyAxisAngle(_zee, (screenAngle || 0) * degToRad);
      _gravVec.applyQuaternion(q).normalize();
      if (_gravVec.y > -0.98) {
        _gyroQ.setFromUnitVectors(_gravVec, _upWorld);
        _gyroQ.slerp(new Quaternion(), 1 - Math.max(0, Math.min(0.25, horizonBlend)));
        q.premultiply(_gyroQ).normalize();
      }
    }
  }

  return [q.x, q.y, q.z, q.w];
}

/**
 * Real-life walking / walk-in-place pedometer & direction detector from `devicemotion` samples.
 * - Uses `rotationRate` (deg/s) gating so turning or rotating the phone NEVER causes phantom steps.
 * - Uses Earth gravity vector projection so only true vertical footsteps trigger stepping.
 * - Integrates pre-impact horizontal push-off velocity (`pushVel`) so gentle Forward, Backward,
 *   Left, Right, and diagonal steps always move in the true physical walking direction.
 */
export function createStepWalkDetector({
  thresholdMps2 = 1.32,
  minIntervalMs = 330,
  boostDurationSec = 0.58,
  maxRotDegPerSec = 105,
  rotCooldownMs = 140,
} = {}) {
  let gMagBaseline = null;
  let gVec = null; // Proper acceleration gravity vector (+UP in phone coords)
  let lastStepMs = -Infinity;
  let lastSampleMs = null;
  let rotSuppressUntilMs = -Infinity;
  let boostRemainingSec = 0;
  let activeMoveX = 0;
  let activeMoveY = 0;
  let stepCount = 0;
  let armed = true;
  let onset = null; // { fwd, right, t } captured at push-off before braking recoil
  let velFwd = 0;
  let velRight = 0;
  let pushVel = { fwd: 0, right: 0 };

  const clearDirectionState = () => {
    onset = null;
    velFwd = 0;
    velRight = 0;
    pushVel = { fwd: 0, right: 0 };
  };

  const projectSample = (ax, ay, az, hasLinearAccel, extra = {}) => {
    const { gravX, gravY, gravZ } = extra;
    const hasGrav = Number.isFinite(gravX) && Number.isFinite(gravY) && Number.isFinite(gravZ);

    // Derive pure linear acceleration and Earth +UP unit vector in phone space
    let lx = ax;
    let ly = ay;
    let lz = az;

    if (hasLinearAccel && hasGrav) {
      const gx = gravX - ax;
      const gy = gravY - ay;
      const gz = gravZ - az;
      if (!gVec) gVec = { x: gx, y: gy, z: gz };
      else {
        gVec.x = gVec.x * 0.85 + gx * 0.15;
        gVec.y = gVec.y * 0.85 + gy * 0.15;
        gVec.z = gVec.z * 0.85 + gz * 0.15;
      }
    } else if (!hasLinearAccel) {
      const rawMag = Math.hypot(ax, ay, az);
      if (gMagBaseline === null) {
        gMagBaseline = rawMag;
        gVec = { x: ax, y: ay, z: az };
        return null;
      }
      gMagBaseline = gMagBaseline * 0.88 + rawMag * 0.12;
      gVec = {
        x: gVec.x * 0.9 + ax * 0.1,
        y: gVec.y * 0.9 + ay * 0.1,
        z: gVec.z * 0.9 + az * 0.1,
      };
      lx = ax - gVec.x;
      ly = ay - gVec.y;
      lz = az - gVec.z;
    }

    if (!gVec) {
      // Fallback when caller omits gravity vector completely (e.g. unit tests / basic sensors)
      return {
        aVert: Math.hypot(lx, ly, lz),
        aFwd: -lz,
        aRight: lx,
      };
    }

    const gLen = Math.hypot(gVec.x, gVec.y, gVec.z);
    if (gLen < 2.0) {
      return {
        aVert: Math.hypot(lx, ly, lz),
        aFwd: -lz,
        aRight: lx,
      };
    }

    const ux = gVec.x / gLen;
    const uy = gVec.y / gLen;
    const uz = gVec.z / gLen;

    // Vertical bounce component along Earth +UP
    const aVert = Math.abs(lx * ux + ly * uy + lz * uz);

    // Project camera forward (0, 0, -1) onto horizontal plane orthogonal to upUnit
    const dotFwdUp = -uz;
    let fx = -dotFwdUp * ux;
    let fy = -dotFwdUp * uy;
    let fz = -1 - dotFwdUp * uz;
    const fLen = Math.hypot(fx, fy, fz);
    if (fLen > 0.15) {
      fx /= fLen;
      fy /= fLen;
      fz /= fLen;
    } else {
      fx = 0;
      fy = 0;
      fz = -1;
    }

    // Horizontal Right axis = fwdHoriz x upUnit
    let rx = fy * uz - fz * uy;
    let ry = fz * ux - fx * uz;
    let rz = fx * uy - fy * ux;
    const rLen = Math.hypot(rx, ry, rz);
    if (rLen > 1e-4) {
      rx /= rLen;
      ry /= rLen;
      rz /= rLen;
    }

    return {
      aVert,
      aFwd: lx * fx + ly * fy + lz * fz,
      aRight: lx * rx + ly * ry + lz * rz,
    };
  };

  return {
    pushSample(ax, ay, az, timestampMs = 0, hasLinearAccel = false, extra = {}) {
      if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az)) return false;

      const sampleDt = lastSampleMs === null
        ? 0.02
        : Math.max(0.004, Math.min(0.08, (timestampMs - lastSampleMs) / 1000));
      lastSampleMs = timestampMs;

      const rotAlpha = extra?.rotAlpha ?? 0;
      const rotBeta = extra?.rotBeta ?? 0;
      const rotGamma = extra?.rotGamma ?? 0;
      const rotSpeed = Math.hypot(rotAlpha, rotBeta, rotGamma);

      if (rotSpeed > maxRotDegPerSec) {
        rotSuppressUntilMs = timestampMs + rotCooldownMs;
        clearDirectionState();
        return false;
      }

      const proj = projectSample(ax, ay, az, hasLinearAccel, extra);
      if (!proj) return false;

      if (timestampMs < rotSuppressUntilMs) {
        clearDirectionState();
        return false;
      }

      const { aVert, aFwd, aRight } = proj;
      const horizMag = Math.hypot(aFwd, aRight);
      const stepImpulse = Math.max(aVert, aVert * 0.78 + horizMag * 0.35);

      // Integrate pre-impact horizontal push-off velocity (ignores immediate post-step braking tail)
      const postBrakeTail = timestampMs - lastStepMs < 110;
      const decay = Math.exp(-sampleDt / 0.36);
      velFwd *= decay;
      velRight *= decay;
      if (!postBrakeTail && horizMag < 6.5) {
        velFwd += aFwd * sampleDt;
        velRight += aRight * sampleDt;
      }
      if (!postBrakeTail && stepImpulse < thresholdMps2 * 0.85) {
        pushVel = { fwd: velFwd, right: velRight };
      }

      // Capture peak onset as secondary signal for sharp discrete steps
      if (!postBrakeTail && horizMag >= 0.38 && (!onset || timestampMs - onset.t > 280)) {
        onset = { fwd: aFwd, right: aRight, t: timestampMs };
      }

      if (stepImpulse < thresholdMps2 * 0.52) {
        armed = true;
      }

      if (armed && stepImpulse >= thresholdMps2 && timestampMs - lastStepMs >= minIntervalMs) {
        const pushSpeed = Math.hypot(pushVel.fwd, pushVel.right);
        const ref = pushSpeed >= 0.014
          ? { fwd: pushVel.fwd * 18, right: pushVel.right * 18 }
          : onset && timestampMs - onset.t <= 280
          ? onset
          : { fwd: aFwd, right: aRight };
        const absFwd = Math.abs(ref.fwd);
        const absRight = Math.abs(ref.right);
        const refMag = Math.hypot(ref.fwd, ref.right);

        if (refMag < 0.22) {
          // Pure vertical walk-in-place bounce defaults along look direction
          activeMoveX = 0;
          activeMoveY = 1;
        } else if (absRight >= absFwd * 1.15) {
          activeMoveX = Math.sign(ref.right);
          activeMoveY = 0;
        } else if (absFwd >= absRight * 1.15) {
          activeMoveX = 0;
          activeMoveY = ref.fwd >= 0 ? 1 : -1;
        } else {
          activeMoveX = ref.right / refMag;
          activeMoveY = ref.fwd / refMag;
        }

        lastStepMs = timestampMs;
        boostRemainingSec = boostDurationSec;
        stepCount += 1;
        armed = false;
        clearDirectionState();
        return true;
      }
      return false;
    },

    consumeMotion(deltaSec = 0) {
      if (boostRemainingSec <= 0 || deltaSec <= 0) return { moveX: 0, moveY: 0 };
      const factor = Math.min(1, boostRemainingSec / Math.min(0.24, boostDurationSec));
      boostRemainingSec = Math.max(0, boostRemainingSec - Math.min(deltaSec, 0.1));
      return {
        moveX: activeMoveX * factor,
        moveY: activeMoveY * factor,
      };
    },

    consumeFactor(deltaSec = 0) {
      const m = this.consumeMotion(deltaSec);
      return Math.hypot(m.moveX, m.moveY);
    },

    getStepCount() {
      return stepCount;
    },

    reset() {
      gMagBaseline = null;
      gVec = null;
      lastStepMs = -Infinity;
      lastSampleMs = null;
      rotSuppressUntilMs = -Infinity;
      boostRemainingSec = 0;
      activeMoveX = 0;
      activeMoveY = 0;
      stepCount = 0;
      armed = true;
      clearDirectionState();
    },
  };
}

/**
 * Computes an accessible 2D walk destination from a 3D raycast surface hit.
 * Horizontal surfaces aim directly at the tapped spot; vertical walls/furniture faces
 * position the viewer comfortably `standOffDist` metres in front of the surface.
 */
export function computeWalkTargetFromHit({
  point,
  faceNormal,
  playerX = 0,
  playerZ = 0,
  standOffDist = 0.72,
} = {}) {
  if (!point) return { x: playerX, z: playerZ };
  if (faceNormal && faceNormal.y > 0.55) {
    return { x: point.x, z: point.z };
  }

  let nx = faceNormal?.x ?? 0;
  let nz = faceNormal?.z ?? 0;
  let hLen = Math.hypot(nx, nz);
  if (hLen < 1e-4) {
    nx = playerX - point.x;
    nz = playerZ - point.z;
    hLen = Math.hypot(nx, nz);
  }
  if (hLen < 1e-4) return { x: point.x, z: point.z };

  return {
    x: point.x + (nx / hLen) * standOffDist,
    z: point.z + (nz / hLen) * standOffDist,
  };
}

/**
 * Reliable double-tap / double-click recognizer immune to long drag gestures on touch & mouse.
 */
export function createDoubleTapDetector({
  maxDelayMs = 360,
  maxDistPx = 48,
  maxDragPx = 14,
} = {}) {
  let downPos = null;
  let lastTap = null;

  return {
    onDown(x, y) {
      downPos = { x, y };
    },
    onUp(x, y, nowMs = 0) {
      const wasClick = downPos
        ? Math.hypot(x - downPos.x, y - downPos.y) <= maxDragPx
        : true;
      downPos = null;
      if (!wasClick) {
        lastTap = null;
        return false;
      }
      if (
        lastTap &&
        nowMs - lastTap.t <= maxDelayMs &&
        Math.hypot(x - lastTap.x, y - lastTap.y) <= maxDistPx
      ) {
        lastTap = null;
        return true;
      }
      lastTap = { x, y, t: nowMs };
      return false;
    },
    reset() {
      downPos = null;
      lastTap = null;
    },
  };
}

/**
 * Computes Three.js sceneRoot position, Y-rotation, and uniform scale so that
 * building-local `pivot` stays locked onto world `anchor` at any rotation or pinch scale.
 */
export function computeArPivotTransform({
  anchor = { x: 0, y: 0, z: 0 },
  pivot = { x: 0, y: 0, z: 0 },
  scale = 1,
  yawRad = 0,
} = {}) {
  const s = Math.max(0.01, scale || 1);
  const dx = (pivot.x || 0) * s;
  const dy = (pivot.y || 0) * s;
  const dz = (pivot.z || 0) * s;
  const c = Math.cos(yawRad || 0);
  const si = Math.sin(yawRad || 0);
  // Three.js rotation.y = yaw transforms (dx, dz) -> (dx*c + dz*si, -dx*si + dz*c)
  const rotX = dx * c + dz * si;
  const rotZ = -dx * si + dz * c;
  return {
    position: [
      ((anchor.x || 0) - rotX) || 0,
      ((anchor.y || 0) - dy) || 0,
      ((anchor.z || 0) - rotZ) || 0,
    ],
    rotationY: yawRad || 0,
    scale: s,
  };
}

/**
 * Walks upward along an Object3D ancestor chain looking for interactive XR/VR userData tags
 * (`door`, `window`, or `vr-beacon`).
 */
export function findRayTargetUserData(object, maxDepth = 6) {
  let cur = object;
  for (let i = 0; i < maxDepth && cur; i++) {
    const kind = cur.userData?.kind;
    if (kind === 'door' || kind === 'window' || kind === 'vr-beacon') {
      return cur.userData;
    }
    cur = cur.parent;
  }
  return null;
}

/**
 * State machine for hands-free VR gaze fuse triggers (doors, windows, room pads).
 * Fills `progress` `0..1` while dwelling on a target and enforces post-trigger cooldown.
 */
export function createGazeFuseController({
  fuseDurationSec = 1.05,
  cooldownSec = 2.0,
} = {}) {
  let activeKey = null;
  let elapsedSec = 0;
  let cooldownMap = new Map();

  return {
    update({ targetKey = null, payload = null, deltaSec = 0, nowSec = 0 } = {}) {
      if (!targetKey || deltaSec <= 0) {
        activeKey = null;
        elapsedSec = 0;
        return { progress: 0, triggered: null };
      }

      const coolUntil = cooldownMap.get(targetKey) ?? -Infinity;
      if (nowSec < coolUntil) {
        activeKey = null;
        elapsedSec = 0;
        return { progress: 0, triggered: null };
      }

      if (targetKey !== activeKey) {
        activeKey = targetKey;
        elapsedSec = 0;
      }

      elapsedSec += Math.min(deltaSec, 0.1);
      const progress = Math.min(1, elapsedSec / Math.max(0.2, fuseDurationSec));
      if (elapsedSec >= fuseDurationSec) {
        cooldownMap.set(targetKey, nowSec + cooldownSec);
        activeKey = null;
        elapsedSec = 0;
        return { progress: 1, triggered: payload };
      }

      return { progress, triggered: null };
    },

    reset() {
      activeKey = null;
      elapsedSec = 0;
      cooldownMap.clear();
    },
  };
}
