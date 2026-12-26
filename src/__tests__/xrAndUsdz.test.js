/**
 * src/__tests__/xrAndUsdz.test.js — Unit tests for XR studio helpers and Apple .USDZ export.
 */

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  buildAllFloorRoomTargets,
  buildRoomCameraTargets,
  checkXrSupport,
  computeArPivotTransform,
  computeArScenePlacement,
  computeBuildingBounds,
  computeDeviceOrientationQuaternion,
  computeRelativeSensorQuaternion,
  computeWalkMotion,
  computeWalkTargetFromHit,
  createDoubleTapDetector,
  createGazeFuseController,
  createStepWalkDetector,
  detectStaticXrHints,
  findRayTargetUserData,
  findSafeRoomPoint,
  integrateDeviceRotationRate,
  resolveRoomMetaForLoop,
} from '../utils/xrStudio';
import {
  prepareSceneForUsdz,
  buildUsdzBuffer,
  buildUsdzBlob,
} from '../utils/exportUsdz';
import { pointInPolygon } from '../utils/geometry';

const FLOOR0_ROOM_ID = 'w1,w2,w3,w4';
const FLOOR1_ROOM_ID = 'w5,w6,w7,w8';

const multiFloorDesign = {
  _projectMeta: { projectName: 'Villa / Prototype!', projectId: 'villa-1' },
  floors: [
    {
      id: 'floor-0',
      label: 'Ground Floor',
      walls: [
        { id: 'w1', start: { x: 0, y: 0 }, end: { x: 6, y: 0 }, height: 3, thickness: 0.2 },
        { id: 'w2', start: { x: 6, y: 0 }, end: { x: 6, y: 5 }, height: 3, thickness: 0.2 },
        { id: 'w3', start: { x: 6, y: 5 }, end: { x: 0, y: 5 }, height: 3, thickness: 0.2 },
        { id: 'w4', start: { x: 0, y: 5 }, end: { x: 0, y: 0 }, height: 3, thickness: 0.2 },
      ],
      doors: [
        { id: 'd1', wallId: 'w1', position: 0.5, width: 0.9, height: 2.1, isOpen: false, sillHeight: 0 },
      ],
      windows: [
        { id: 'win1', wallId: 'w2', position: 0.5, width: 1.0, height: 1.2, sillHeight: 0.9 },
      ],
      rooms: [
        { id: FLOOR0_ROOM_ID, name: 'Living Room', roof: { enabled: true, type: 'flat', color: '#888888' }, floorColor: '#aaaaaa' },
      ],
      furniture: [
        { id: 'f1', type: 'table', x: 2, y: 2, rotation: 0, scale: 1, color: '#8b5a2b' },
        { id: 'f2', type: 'sofa', x: 4, y: 2, rotation: 90, scale: 1 },
      ],
      stairs: [
        { id: 's1', type: 'l_shape', x: 1.5, y: 1.2, rotation: 0, width: 1.0, run: 2.8, landingLength: 1.0, turnDirection: 'right', stepCount: 15, color: '#7a5c38' },
      ],
    },
    {
      id: 'floor-1',
      label: 'Upper Floor',
      walls: [
        { id: 'w5', start: { x: 0, y: 0 }, end: { x: 6, y: 0 }, height: 3, thickness: 0.2 },
        { id: 'w6', start: { x: 6, y: 0 }, end: { x: 6, y: 5 }, height: 3, thickness: 0.2 },
        { id: 'w7', start: { x: 6, y: 5 }, end: { x: 0, y: 5 }, height: 3, thickness: 0.2 },
        { id: 'w8', start: { x: 0, y: 5 }, end: { x: 0, y: 0 }, height: 3, thickness: 0.2 },
      ],
      doors: [],
      windows: [],
      rooms: [
        { id: FLOOR1_ROOM_ID, name: 'Primary Suite', roof: { enabled: true, type: 'gable', height: 1.4, color: '#666666' }, floorColor: '#bbbbbb' },
      ],
      furniture: [
        { id: 'f3', type: 'bed', x: 3, y: 3, rotation: 0, scale: 1 },
      ],
      stairs: [],
    },
  ],
};

describe('detectStaticXrHints() & checkXrSupport()', () => {
  it('safely returns false hints in environments without navigator.xr or DOM', () => {
    const hints = detectStaticXrHints({ nav: { userAgent: 'Mozilla/5.0' }, win: {}, doc: {} });
    expect(hints).toEqual({
      hasWebXrApi: false,
      isTouchDevice: false,
      isIosQuickLook: false,
    });
  });

  it('detects touch devices and Apple AR Quick Look support', () => {
    const mockDoc = {
      createElement: () => ({ relList: { supports: (rel) => rel === 'ar' } }),
    };
    const hints = detectStaticXrHints({
      nav: {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
        maxTouchPoints: 5,
        xr: { isSessionSupported: async () => true },
      },
      win: { matchMedia: () => ({ matches: true }) },
      doc: mockDoc,
    });
    expect(hints.hasWebXrApi).toBe(true);
    expect(hints.isTouchDevice).toBe(true);
    expect(hints.isIosQuickLook).toBe(true);
  });

  it('queries WebXR support cleanly and handles rejections without throwing', async () => {
    const ok = await checkXrSupport({
      userAgent: 'Quest Browser',
      maxTouchPoints: 0,
      xr: {
        isSessionSupported: async (mode) => mode === 'immersive-vr',
      },
    });
    expect(ok.vrSupported).toBe(true);
    expect(ok.arSupported).toBe(false);

    const errFallback = await checkXrSupport({
      userAgent: 'Blocked Context',
      xr: {
        isSessionSupported: async () => {
          throw new Error('Permissions-Policy disabled');
        },
      },
    });
    expect(errFallback.vrSupported).toBe(false);
    expect(errFallback.arSupported).toBe(false);
  });
});

describe('Room targets & non-convex safe interior points', () => {
  it('resolves matching room metadata by direct id or subset wallIds', () => {
    const rooms = [
      { id: 'room-custom', wallIds: ['w1', 'w2', 'w3', 'w4'], name: 'Great Hall' },
    ];
    expect(resolveRoomMetaForLoop({ id: 'w1,w2,w3,w4' }, rooms)?.name).toBe('Great Hall');
    expect(resolveRoomMetaForLoop({ id: 'w9,w10' }, rooms)).toBeNull();
  });

  it('places safe eye/teleport point strictly inside L-shaped polygons', () => {
    // L-shaped room whose bounding-box center (3, 3) lies OUTSIDE the polygon.
    const lPolygon = [
      { x: 0, y: 0 },
      { x: 6, y: 0 },
      { x: 6, y: 2 },
      { x: 2, y: 2 },
      { x: 2, y: 6 },
      { x: 0, y: 6 },
    ];
    expect(pointInPolygon({ x: 3, y: 3 }, lPolygon)).toBe(false);

    const pt = findSafeRoomPoint({ id: 'l-room', points: lPolygon });
    expect(pointInPolygon({ x: pt.x, y: pt.z }, lPolygon)).toBe(true);
  });

  it('builds camera orbit and first-person eye targets respecting activeBaseY', () => {
    const targets = buildRoomCameraTargets({
      closedLoops: [
        {
          id: FLOOR1_ROOM_ID,
          area: 30,
          points: [
            { x: 0, y: 0 },
            { x: 6, y: 0 },
            { x: 6, y: 5 },
            { x: 0, y: 5 },
          ],
          bounds: { minX: 0, maxX: 6, minY: 0, maxY: 5, width: 6, depth: 5, centerX: 3, centerY: 2.5 },
        },
        {
          id: 'unlabeled',
          area: 12,
          points: [
            { x: 0, y: 0 },
            { x: 4, y: 0 },
            { x: 4, y: 3 },
            { x: 0, y: 3 },
          ],
        },
      ],
      rooms: [{ id: FLOOR1_ROOM_ID, name: 'Primary Suite' }],
      activeBaseY: 3.15,
    });

    expect(targets).toHaveLength(2);
    expect(targets[0].name).toBe('Primary Suite');
    expect(targets[0].eyePos).toEqual([3, 3.15 + 1.65, 2.5]);
    expect(targets[0].orbitTarget[1]).toBeCloseTo(3.15 + 0.9, 5);
    expect(targets[1].name).toBe('Room 2');
  });
});

describe('Building bounds, AR placement scaling, & Walk motion', () => {
  it('computes default bounds for empty floors and stacked bounds across all floors', () => {
    const fallback = computeBuildingBounds({ walls: [] });
    expect(fallback.span).toBe(8);
    expect(fallback.maxHeight).toBe(3);

    const stacked = computeBuildingBounds({
      allFloors: multiFloorDesign.floors,
      activeFloorId: 'floor-0',
      floorBaseYs: [0, 3.15],
      showAllFloors: true,
    });
    expect(stacked.width).toBeCloseTo(6, 5);
    expect(stacked.depth).toBeCloseTo(5, 5);
    expect(stacked.span).toBeCloseTo(6, 5);
    expect(stacked.minY).toBe(0);
    expect(stacked.maxY).toBeCloseTo(6.15, 5);
    expect(stacked.maxHeight).toBeCloseTo(6.15, 5);
  });

  it('computes tabletop (~85 cm) and 1:1 life-size AR transforms', () => {
    const bounds = { minX: 0, maxX: 10, minZ: 0, maxZ: 6, minY: 0, maxY: 3, centerX: 5, centerZ: 3, width: 10, depth: 6, span: 10, maxHeight: 3 };
    const tabletop = computeArScenePlacement({ bounds, scaleMode: 'tabletop', tabletopTargetM: 0.85 });
    expect(tabletop.scale).toBeCloseTo(0.085, 5);
    expect(tabletop.offset[0]).toBeCloseTo(-0.425, 5);
    expect(tabletop.offset[1]).toBe(0);
    expect(tabletop.offset[2]).toBeCloseTo(-0.255, 5);
    expect(tabletop.scaleLabel).toBe('Tabletop (~85 cm)');

    const lifesize = computeArScenePlacement({ bounds, scaleMode: 'lifesize' });
    expect(lifesize.scale).toBe(1);
    expect(lifesize.offset).toEqual([-5, 0, -3]);
    expect(lifesize.scaleLabel).toBe('1:1 Life-Size');
  });

  it('computes yaw-aligned directional walk motion with diagonal normalization', () => {
    const fwd = computeWalkMotion({ yaw: 0, moveX: 0, moveY: 1, deltaSec: 0.1, speedMps: 2.0 });
    expect(fwd.dx).toBeCloseTo(0, 6);
    expect(fwd.dz).toBeCloseTo(-0.2, 6);

    const strafe = computeWalkMotion({ yaw: 0, moveX: 1, moveY: 0, deltaSec: 0.1, speedMps: 2.0 });
    expect(strafe.dx).toBeCloseTo(0.2, 6);
    expect(strafe.dz).toBeCloseTo(0, 6);

    const diag = computeWalkMotion({ yaw: 0, moveX: 1, moveY: 1, deltaSec: 0.5, speedMps: 2.0 });
    // deltaSec capped at 0.1s and vector normalized to unit magnitude => distance = 0.2m
    expect(Math.hypot(diag.dx, diag.dz)).toBeCloseTo(0.2, 5);
  });
});

describe('Apple AR .USDZ Export Pipeline', () => {
  it('prepareSceneForUsdz populates missing vertex normals before USDZExporter serialization', () => {
    const scene = new THREE.Scene();
    const geom = new THREE.BoxGeometry(1, 1, 1);
    geom.deleteAttribute('normal');
    expect(geom.attributes.normal).toBeUndefined();
    scene.add(new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: '#cccccc' })));

    prepareSceneForUsdz(scene);
    expect(geom.attributes.normal).toBeDefined();
    expect(geom.attributes.normal.count).toBeGreaterThan(0);
  });

  it('builds a valid uncompressed .usdz ZIP archive containing model.usda', async () => {
    const buf = await buildUsdzBuffer(multiFloorDesign);
    expect(buf).toBeInstanceOf(Uint8Array);
    expect(buf.byteLength).toBeGreaterThan(200);

    // ZIP local file header magic: PK\x03\x04 (0x50, 0x4b, 0x03, 0x04)
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4b);
    expect(buf[2]).toBe(0x03);
    expect(buf[3]).toBe(0x04);

    // Uncompressed USDZ archive exposes ASCII 'model.usda' header + USD prims directly
    const ascii = new TextDecoder('latin1').decode(buf);
    expect(ascii).toContain('model.usda');
    expect(ascii).toContain('#usda 1.0');
  });

  it('exports empty designs safely and creates canonical model/vnd.usdz+zip Blob', async () => {
    const { blob, filename, byteLength } = await buildUsdzBlob(
      { floors: [] },
      { projectName: 'Seaside/Concept!' },
    );
    expect(filename).toBe('SeasideConcept.usdz');
    expect(blob.type).toBe('model/vnd.usdz+zip');
    expect(byteLength).toBeGreaterThan(0);
  });
});

describe('Phone Stereo VR — Multi-Floor Room Targets, Orientation Quaternions, & Step Detector', () => {
  it('builds stacked room targets across all floors with unique composite IDs and baseY', () => {
    const targets = buildAllFloorRoomTargets({
      allFloors: multiFloorDesign.floors,
      floorBaseYs: [0, 3.15],
    });
    expect(targets).toHaveLength(2);
    expect(targets[0].id).toBe(`floor-0:${FLOOR0_ROOM_ID}`);
    expect(targets[0].name).toBe('Living Room · GF');
    expect(targets[0].baseY).toBe(0);
    expect(targets[1].id).toBe(`floor-1:${FLOOR1_ROOM_ID}`);
    expect(targets[1].name).toBe('Primary Suite · 1F');
    expect(targets[1].baseY).toBeCloseTo(3.15, 5);
  });

  it('produces normalized deviceorientation quaternions in both portrait and landscape', () => {
    const portrait = computeDeviceOrientationQuaternion({ alpha: 0, beta: 90, gamma: 0, screenAngle: 0 });
    expect(Math.hypot(...portrait)).toBeCloseTo(1, 5);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(...portrait));
    // Looking forward upright horizontally (-Z) -> vertical y component ~ 0
    expect(Math.abs(forward.y)).toBeLessThan(1e-5);

    const landscape = computeDeviceOrientationQuaternion({ alpha: 35, beta: 10, gamma: -88, screenAngle: 90 });
    expect(Math.hypot(...landscape)).toBeCloseTo(1, 5);
  });

  it('detects real walking step impulses while filtering resting gravity & rapid bounce', () => {
    const detector = createStepWalkDetector({ thresholdMps2: 2.0, minIntervalMs: 300, boostDurationSec: 0.6 });
    // Resting gravity baseline initialization -> no step triggered
    expect(detector.pushSample(0, 9.81, 0, 100, false)).toBe(false);
    expect(detector.pushSample(0.05, 9.79, 0.02, 150, false)).toBe(false);

    // Physical footstep peak (+3.5 m/s² vertical linear impulse)
    expect(detector.pushSample(0, 3.5, 0, 500, true)).toBe(true);
    expect(detector.getStepCount()).toBe(1);
    expect(detector.consumeFactor(0.1)).toBeGreaterThan(0.5);

    // Rapid bounce within 300ms cooldown does not double-count
    expect(detector.pushSample(0, 4.0, 0, 620, true)).toBe(false);
    expect(detector.getStepCount()).toBe(1);

    // After returning near rest & waiting past cooldown, next step fires
    expect(detector.pushSample(0, 0.1, 0, 800, true)).toBe(false);
    expect(detector.pushSample(0, 3.2, 0, 950, true)).toBe(true);
    expect(detector.getStepCount()).toBe(2);
  });

  it('ignores accelerometer spikes while rotating phone and resolves left/right/back step direction', () => {
    const detector = createStepWalkDetector({
      thresholdMps2: 2.6,
      minIntervalMs: 360,
      boostDurationSec: 0.4,
      maxRotDegPerSec: 38,
      rotCooldownMs: 220,
    });

    // Establish portrait gravity (+9.81 Y) cleanly
    expect(detector.pushSample(0, 0, 0, 100, true, { gravX: 0, gravY: 9.81, gravZ: 0 })).toBe(false);

    // Turning phone (rotBeta = 85 deg/s) suppresses step even with large acceleration
    expect(
      detector.pushSample(0, 4.0, 0, 200, true, {
        gravX: 0, gravY: 13.81, gravZ: 0,
        rotAlpha: 0, rotBeta: 85, rotGamma: 0,
      })
    ).toBe(false);
    expect(detector.getStepCount()).toBe(0);

    // Within rotation cooldown (280ms < 200+220ms), still suppressed
    expect(
      detector.pushSample(0, 4.0, 0, 280, true, {
        gravX: 0, gravY: 13.81, gravZ: 0,
        rotAlpha: 0, rotBeta: 0, rotGamma: 0,
      })
    ).toBe(false);
    expect(detector.getStepCount()).toBe(0);

    // Sideways step RIGHT (+X push-off followed by vertical impact) in landscape-left (+X up, -Y right!)
    const landDet = createStepWalkDetector({ thresholdMps2: 2.6, minIntervalMs: 360, boostDurationSec: 0.4 });
    landDet.pushSample(0, 0, 0, 100, true, { gravX: 9.81, gravY: 0, gravZ: 0 });
    // Push-off toward physical RIGHT in landscape-left (-Y_phone)
    landDet.pushSample(0.2, -2.1, 0, 160, true, { gravX: 10.01, gravY: -2.1, gravZ: 0 });
    // Vertical footstep impact (+X_phone)
    expect(
      landDet.pushSample(3.2, -1.6, 0, 210, true, { gravX: 13.01, gravY: -1.6, gravZ: 0 })
    ).toBe(true);
    const sideMotion = landDet.consumeMotion(0.05);
    expect(sideMotion.moveX).toBeGreaterThan(0.5);
    expect(sideMotion.moveY).toBe(0);

    // Gentle indoor Phone-VR walking step (~1.45 m/s²) with natural head bob (~55 deg/s) triggers smoothly with defaults
    const gentleDet = createStepWalkDetector();
    gentleDet.pushSample(0, 0, 0, 100, true, { gravX: 0, gravY: 9.81, gravZ: 0, rotBeta: 20 });
    expect(
      gentleDet.pushSample(0, 1.48, -0.3, 250, true, { gravX: 0, gravY: 11.29, gravZ: -0.3, rotBeta: 55 })
    ).toBe(true);
    expect(gentleDet.consumeMotion(0.05).moveY).toBeGreaterThan(0.5);

    // Step BACKWARD (+Z_phone) moves backward cleanly (moveY < 0, moveX === 0)
    const backDet = createStepWalkDetector({ thresholdMps2: 2.6, minIntervalMs: 360, boostDurationSec: 0.4 });
    backDet.pushSample(0, 0, 0, 100, true, { gravX: 0, gravY: 9.81, gravZ: 0 });
    backDet.pushSample(0, 0.3, 2.2, 160, true, { gravX: 0, gravY: 10.11, gravZ: 2.2 });
    expect(backDet.pushSample(0, 3.3, 1.4, 210, true, { gravX: 0, gravY: 13.11, gravZ: 1.4 })).toBe(true);
    const backMotion = backDet.consumeMotion(0.05);
    expect(backMotion.moveX).toBe(0);
    expect(backMotion.moveY).toBeLessThan(-0.5);
  });

  it('computes floor & furniture double-tap destination targets safely', () => {
    // Floor surface hit -> exact target
    expect(computeWalkTargetFromHit({
      point: { x: 4.2, y: 0, z: 3.1 },
      faceNormal: { x: 0, y: 1, z: 0 },
    })).toEqual({ x: 4.2, z: 3.1 });

    // Vertical sofa front face -> stops 0.72m in front of the sofa
    const dest = computeWalkTargetFromHit({
      point: { x: 2.0, y: 0.4, z: 3.0 },
      faceNormal: { x: 0, y: 0, z: -1 },
      standOffDist: 0.72,
    });
    expect(dest.x).toBeCloseTo(2.0, 5);
    expect(dest.z).toBeCloseTo(2.28, 5);
  });

  it('recognizes fast double-taps while ignoring long drags and slow taps', () => {
    const tap = createDoubleTapDetector({ maxDelayMs: 350, maxDistPx: 45, maxDragPx: 14 });
    // First quick tap
    tap.onDown(100, 200);
    expect(tap.onUp(102, 202, 1000)).toBe(false);
    // Second quick tap within 220ms and 10px
    tap.onDown(108, 198);
    expect(tap.onUp(110, 198, 1220)).toBe(true);

    // Drag-look gesture (> 14px drag) does not trigger tap
    tap.onDown(100, 200);
    expect(tap.onUp(150, 200, 1400)).toBe(false);
    tap.onDown(150, 200);
    expect(tap.onUp(151, 201, 1550)).toBe(false);
  });

  it('keeps AR pivot world anchor stationary across rotation and pinch scaling', () => {
    const anchor = { x: 1.5, y: 0.8, z: -2.2 };
    const pivot = { x: 4.0, y: 0.0, z: 3.0 };
    const applyRoot = (t, lx, ly, lz) => {
      const sx = lx * t.scale;
      const sy = ly * t.scale;
      const sz = lz * t.scale;
      const c = Math.cos(t.rotationY);
      const s = Math.sin(t.rotationY);
      return {
        x: t.position[0] + sx * c + sz * s,
        y: t.position[1] + sy,
        z: t.position[2] - sx * s + sz * c,
      };
    };

    for (const [scale, yawRad] of [[0.2, 0], [0.5, 1.1], [1.6, -2.35], [0.85, Math.PI]]) {
      const tr = computeArPivotTransform({ anchor, pivot, scale, yawRad });
      const worldPivot = applyRoot(tr, pivot.x, pivot.y, pivot.z);
      expect(worldPivot.x).toBeCloseTo(anchor.x, 5);
      expect(worldPivot.y).toBeCloseTo(anchor.y, 5);
      expect(worldPivot.z).toBeCloseTo(anchor.z, 5);
    }
  });

  it('walks Object3D ancestors to resolve door, window, and VR beacon ray targets', () => {
    const doorGroup = new THREE.Group();
    doorGroup.userData = { kind: 'door', doorId: 'd-1', floorId: 'f-1' };
    const handleMesh = new THREE.Mesh();
    const leafGroup = new THREE.Group();
    leafGroup.add(handleMesh);
    doorGroup.add(leafGroup);

    expect(findRayTargetUserData(handleMesh)).toEqual({
      kind: 'door',
      doorId: 'd-1',
      floorId: 'f-1',
    });

    const plainWall = new THREE.Mesh();
    expect(findRayTargetUserData(plainWall)).toBeNull();
  });

  it('drives gaze dwell fuse progress, triggers once per cooldown, and resets cleanly on target switch', () => {
    const gaze = createGazeFuseController({ fuseDurationSec: 1.0, cooldownSec: 2.0 });
    const payload = { kind: 'door', doorId: 'd-1' };

    // Single huge deltaSec is clamped to 0.1s so frame hitches cannot misfire
    let state = gaze.update({ targetKey: 'door:d-1', payload, deltaSec: 2.5, nowSec: 0.1 });
    expect(state.progress).toBeCloseTo(0.1, 5);
    expect(state.triggered).toBeNull();

    // Switching targets restarts dwell from 0
    state = gaze.update({ targetKey: 'window:w-1', payload: { kind: 'window', windowId: 'w-1' }, deltaSec: 0.1, nowSec: 0.2 });
    expect(state.progress).toBeCloseTo(0.1, 5);

    // Dwell on door across steady frames until fuse fires at 1.0s
    let triggered = null;
    for (let i = 1; i <= 12; i++) {
      state = gaze.update({ targetKey: 'door:d-1', payload, deltaSec: 0.1, nowSec: 1.0 + i * 0.1 });
      if (state.triggered) {
        triggered = state.triggered;
        break;
      }
    }
    expect(triggered).toEqual(payload);
    expect(state.progress).toBe(1);

    // Cooldown suppresses re-trigger immediately afterwards, then recovers after cooldown expires
    const cooled = gaze.update({ targetKey: 'door:d-1', payload, deltaSec: 0.1, nowSec: 2.5 });
    expect(cooled).toEqual({ progress: 0, triggered: null });

    const rearmed = gaze.update({ targetKey: 'door:d-1', payload, deltaSec: 0.1, nowSec: 4.5 });
    expect(rearmed.progress).toBeGreaterThan(0);
    expect(rearmed.triggered).toBeNull();
  });

  it('integrates MEMS gyro rotationRate accurately in portrait and landscape VR and preserves yaw during horizon stabilization', () => {
    // 1. Portrait yaw turn left: +90 deg/s around +Y for 0.5s -> ~45 deg CCW left look (-X forward)
    let q = [0, 0, 0, 1];
    for (let i = 0; i < 10; i++) {
      q = integrateDeviceRotationRate({
        quat: q,
        rotAlphaDeg: 0,
        rotBetaDeg: 0,
        rotGammaDeg: 90,
        screenAngle: 0,
        deltaSec: 0.05,
      });
    }
    const fwdPortrait = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(...q));
    expect(fwdPortrait.x).toBeCloseTo(-Math.SQRT1_2, 3);
    expect(fwdPortrait.z).toBeCloseTo(-Math.SQRT1_2, 3);

    // 2. Landscape-left (screenAngle=90): yaw turn left rotates around phone +X (+90 deg/s) -> ~45 deg CCW (-X forward)
    let qLand = [0, 0, 0, 1];
    for (let i = 0; i < 10; i++) {
      qLand = integrateDeviceRotationRate({
        quat: qLand,
        rotAlphaDeg: 0,
        rotBetaDeg: 90,
        rotGammaDeg: 0,
        screenAngle: 90,
        deltaSec: 0.05,
        gravX: 9.81,
        gravY: 0,
        gravZ: 0,
        horizonBlend: 0.08,
      });
    }
    const fwdLand = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(...qLand));
    expect(fwdLand.x).toBeCloseTo(-Math.SQRT1_2, 2);
    expect(fwdLand.z).toBeCloseTo(-Math.SQRT1_2, 2);
    expect(Math.abs(fwdLand.y)).toBeLessThan(0.02);

    // 3. RelativeOrientationSensor quaternion conversion produces unit camera orientation
    const rel = computeRelativeSensorQuaternion({ x: 0, y: 0, z: 0, w: 1, screenAngle: 90 });
    expect(Math.hypot(...rel)).toBeCloseTo(1, 5);
  });

  it('tracks gentle multi-frame sideways, backward, diagonal, and raw-gravity steps accurately', () => {
    // Gentle real-world sideways LEFT step in landscape-left (+X up, -Y right -> +Y is LEFT, push-off only 0.42 m/s²)
    const leftDet = createStepWalkDetector();
    leftDet.pushSample(0, 0, 0, 0, true, { gravX: 9.81, gravY: 0, gravZ: 0 });
    for (let ms = 20; ms <= 200; ms += 20) {
      expect(leftDet.pushSample(0.05, 0.42, 0, ms, true, { gravX: 9.86, gravY: 0.42, gravZ: 0 })).toBe(false);
    }
    // Soft heel impact (+1.45 m/s² vertical)
    expect(leftDet.pushSample(1.45, -0.3, 0, 220, true, { gravX: 11.26, gravY: -0.3, gravZ: 0 })).toBe(true);
    const leftMot = leftDet.consumeMotion(0.05);
    expect(leftMot.moveX).toBeLessThan(-0.7);
    expect(leftMot.moveY).toBe(0);

    // Gentle sideways RIGHT step using raw accelerationIncludingGravity only (no e.acceleration)
    const rawDet = createStepWalkDetector();
    rawDet.pushSample(9.81, 0, 0, 0, false);
    for (let ms = 20; ms <= 180; ms += 20) {
      rawDet.pushSample(9.81, -0.55, 0, ms, false);
    }
    expect(rawDet.pushSample(11.35, -0.1, 0, 200, false)).toBe(true);
    const rawRight = rawDet.consumeMotion(0.05);
    expect(rawRight.moveX).toBeGreaterThan(0.7);
    expect(rawRight.moveY).toBe(0);

    // Gentle BACKWARD step (+Z linear accel in landscape-left)
    const backDet = createStepWalkDetector();
    backDet.pushSample(0, 0, 0, 0, true, { gravX: 9.81, gravY: 0, gravZ: 0 });
    for (let ms = 20; ms <= 180; ms += 20) {
      backDet.pushSample(0.05, 0, 0.5, ms, true, { gravX: 9.86, gravY: 0, gravZ: 0.5 });
    }
    expect(backDet.pushSample(1.45, 0, -0.1, 200, true, { gravX: 11.26, gravY: 0, gravZ: -0.1 })).toBe(true);
    const backMot = backDet.consumeMotion(0.05);
    expect(backMot.moveX).toBe(0);
    expect(backMot.moveY).toBeLessThan(-0.7);

    // Diagonal forward-right step (+X/right and -Z/forward in landscape-left)
    const diagDet = createStepWalkDetector();
    diagDet.pushSample(0, 0, 0, 0, true, { gravX: 9.81, gravY: 0, gravZ: 0 });
    for (let ms = 20; ms <= 180; ms += 20) {
      diagDet.pushSample(0.05, -0.45, -0.45, ms, true, { gravX: 9.86, gravY: -0.45, gravZ: -0.45 });
    }
    expect(diagDet.pushSample(1.45, 0, 0, 200, true, { gravX: 11.26, gravY: 0, gravZ: 0 })).toBe(true);
    const diagMot = diagDet.consumeMotion(0.05);
    expect(diagMot.moveX).toBeGreaterThan(0.45);
    expect(diagMot.moveY).toBeGreaterThan(0.45);
  });
});
