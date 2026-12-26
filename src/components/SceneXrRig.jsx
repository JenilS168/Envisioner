import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import {
  computeArPivotTransform,
  computeArScenePlacement,
  computeDeviceOrientationQuaternion,
  computeRelativeSensorQuaternion,
  computeWalkMotion,
  computeWalkTargetFromHit,
  createDoubleTapDetector,
  createGazeFuseController,
  createStepWalkDetector,
  findRayTargetUserData,
  integrateDeviceRotationRate,
} from '../utils/xrStudio';
import { resolveWalkStep } from '../utils/walkPhysics';

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const _rayTmpNormal = new THREE.Vector3();
const _rayTmpNormMat = new THREE.Matrix3();

/**
 * Raycasts from a pointer tap into `sceneRoot` (using left/right stereo eye when `stereoCam` is supplied)
 * and resolves a walkable `(x, z)` destination using `computeWalkTargetFromHit`.
 */
export function pickWalkGoalFromPointer({
  clientX,
  clientY,
  domElement,
  camera,
  stereoCam = null,
  raycaster,
  sceneRoot,
  playerX = 0,
  playerZ = 0,
}) {
  if (!domElement || !sceneRoot || !raycaster) return null;
  const rect = domElement.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;

  const relX = clientX - rect.left;
  const relY = clientY - rect.top;
  let eyeCam = camera;
  let ndcX = (relX / rect.width) * 2 - 1;
  const ndcY = -(relY / rect.height) * 2 + 1;

  if (stereoCam?.cameraL && stereoCam?.cameraR) {
    const halfW = rect.width / 2;
    if (relX < halfW) {
      ndcX = (relX / Math.max(1, halfW)) * 2 - 1;
      eyeCam = stereoCam.cameraL;
    } else {
      ndcX = ((relX - halfW) / Math.max(1, halfW)) * 2 - 1;
      eyeCam = stereoCam.cameraR;
    }
  }
  if (!eyeCam) return null;

  raycaster.setFromCamera({ x: ndcX, y: ndcY }, eyeCam);
  const hits = raycaster.intersectObject(sceneRoot, true);
  const hit = hits.find((h) => h.object?.visible && h.distance >= 0.25 && h.distance <= 45);
  if (!hit) return null;

  let worldNormal = { x: 0, y: 1, z: 0 };
  if (hit.face?.normal) {
    _rayTmpNormMat.getNormalMatrix(hit.object.matrixWorld);
    _rayTmpNormal.copy(hit.face.normal).applyMatrix3(_rayTmpNormMat).normalize();
    worldNormal = { x: _rayTmpNormal.x, y: _rayTmpNormal.y, z: _rayTmpNormal.z };
  }

  return computeWalkTargetFromHit({
    point: hit.point,
    faceNormal: worldNormal,
    playerX,
    playerZ,
  });
}

/**
 * Applies a horizontal world-Y clipping plane (`y <= cutoffY`) exclusively to
 * architectural meshes inside `sceneRootRef.current` so grid & guides stay unclipped.
 */
export function SectionClippingSync({ sceneRootRef, enabled, cutY, syncKey }) {
  const { gl } = useThree();
  const plane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, -1, 0), 3), []);

  useEffect(() => {
    gl.localClippingEnabled = Boolean(enabled);
    plane.constant = Number.isFinite(cutY) ? cutY : 3;

    const root = sceneRootRef?.current;
    if (!root) return;

    root.traverse((obj) => {
      if (!obj?.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        const nextPlanes = enabled ? [plane] : null;
        const changed = (Boolean(mat.clippingPlanes) !== Boolean(nextPlanes)) || Boolean(mat.clipShadows) !== Boolean(enabled);
        mat.clippingPlanes = nextPlanes;
        mat.clipShadows = Boolean(enabled);
        if (changed) mat.needsUpdate = true;
      }
    });
  }, [gl, plane, enabled, cutY, sceneRootRef, syncKey]);

  return null;
}

/**
 * Native WebXR VR Walkthrough (`immersive-vr`) & Camera AR (`immersive-ar`) Manager.
 * Runs inside `<Canvas>` and safely exposes imperative controls via `xrApiRef`.
 */
export function WebXrManager({
  sceneRootRef,
  xrApiRef,
  domOverlayRef,
  bounds,
  activeBaseY = 0,
  spawnPoint = { x: 0, z: 4 },
  arScaleMode = 'tabletop',
  walkCollider = null,
  skyBg,
  onXrStateChange,
  onXrError,
}) {
  const { gl, scene } = useThree();
  const reticleRef = useRef(null);
  const vrBeamGroupRef = useRef(null);
  const stateRef = useRef({
    active: false,
    mode: null,
    session: null,
    refSpace: null,
    hitTestSource: null,
    hitMatrix: new THREE.Matrix4(),
    hasHit: false,
    arPlaced: false,
    arAnchor: new THREE.Vector3(0, 0, -2.5),
    arScaleMode: 'tabletop',
    arYaw: 0,
    arScaleFactor: 1,
    savedBg: null,
    raycaster: new THREE.Raycaster(),
    tempMat: new THREE.Matrix4(),
    headQuat: new THREE.Quaternion(),
    headEuler: new THREE.Euler(0, 0, 0, 'YXZ'),
    headPos: new THREE.Vector3(),
    vrPlayer: { x: 0, z: 4, footY: 0, lastHeadX: null, lastHeadZ: null },
    ctrlCleanups: [],
  });
  const latestRef = useRef({
    bounds,
    activeBaseY,
    spawnPoint,
    walkCollider,
    skyBg,
    onXrStateChange,
    onXrError,
  });

  useEffect(() => {
    latestRef.current = {
      bounds,
      activeBaseY,
      spawnPoint,
      walkCollider,
      skyBg,
      onXrStateChange,
      onXrError,
    };
  }, [bounds, activeBaseY, spawnPoint, walkCollider, skyBg, onXrStateChange, onXrError]);

  const applyArTransform = (root) => {
    if (!root) return;
    const st = stateRef.current;
    const { bounds: b, spawnPoint: sp, activeBaseY: baseY } = latestRef.current;
    const isLifesize = st.arScaleMode === 'lifesize';
    const baseScale = isLifesize ? 1 : computeArScenePlacement({ bounds: b, scaleMode: 'tabletop' }).scale;
    const pivot = isLifesize
      ? { x: sp?.x ?? 0, y: baseY ?? 0, z: sp?.z ?? 4 }
      : { x: b?.centerX ?? 0, y: b?.minY ?? 0, z: b?.centerZ ?? 0 };
    const tr = computeArPivotTransform({
      anchor: st.arAnchor,
      pivot,
      scale: baseScale * st.arScaleFactor,
      yawRad: st.arYaw,
    });
    root.scale.setScalar(tr.scale);
    root.rotation.set(0, tr.rotationY, 0);
    root.position.set(tr.position[0], tr.position[1], tr.position[2]);
  };

  useEffect(() => {
    stateRef.current.arScaleMode = arScaleMode;
    const st = stateRef.current;
    const root = sceneRootRef?.current;
    if (st.active && st.mode === 'ar' && root) {
      applyArTransform(root);
    }
  }, [arScaleMode, bounds, sceneRootRef]);

  useEffect(() => {
    const st = stateRef.current;

    const cleanupSession = () => {
      if (st.hitTestSource) {
        try { st.hitTestSource.cancel(); } catch { /* noop */ }
        st.hitTestSource = null;
      }
      if (st.ctrlCleanups.length > 0) {
        st.ctrlCleanups.forEach((fn) => fn());
        st.ctrlCleanups = [];
      }
      st.session = null;
      st.refSpace = null;
      st.active = false;
      st.mode = null;
      st.hasHit = false;
      st.arPlaced = false;

      gl.xr.enabled = false;
      gl.setClearAlpha(1);
      if (st.savedBg) {
        scene.background = st.savedBg;
        st.savedBg = null;
      } else if (latestRef.current.skyBg) {
        scene.background = new THREE.Color(latestRef.current.skyBg);
      }

      const root = sceneRootRef?.current;
      if (root) {
        root.position.set(0, 0, 0);
        root.rotation.set(0, 0, 0);
        root.scale.setScalar(1);
        root.visible = true;
      }
      st.arYaw = 0;
      st.arScaleFactor = 1;
      if (reticleRef.current) reticleRef.current.visible = false;
      vrBeamGroupRef.current?.clear();
      latestRef.current.onXrStateChange?.({ active: false, mode: null, arPlaced: false, hasHit: false, arScalePct: 100 });
    };

    const anchorArAt = (point) => {
      const root = sceneRootRef?.current;
      if (!root) return;
      st.arAnchor.copy(point);
      st.arPlaced = true;
      applyArTransform(root);
      root.visible = true;
      if (reticleRef.current) reticleRef.current.visible = false;
      latestRef.current.onXrStateChange?.({
        active: true,
        mode: 'ar',
        arPlaced: true,
        hasHit: st.hasHit,
        arScalePct: Math.round(st.arScaleFactor * 100),
      });
    };

    const handleVrTeleport = (controller) => {
      const root = sceneRootRef?.current;
      if (!root || st.mode !== 'vr') return;
      st.tempMat.identity().extractRotation(controller.matrixWorld);
      st.raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
      st.raycaster.ray.direction.set(0, 0, -1).applyMatrix4(st.tempMat);

      const hits = st.raycaster.intersectObject(root, true);
      const validHit = hits.find((h) => h.face && h.face.normal.y > 0.45 && h.distance >= 0.4 && h.distance <= 30);
      if (!validHit) return;

      const xrCam = gl.xr.getCamera();
      st.headPos.setFromMatrixPosition(xrCam.matrixWorld);
      const localHitX = validHit.point.x - root.position.x;
      const localHitY = validHit.point.y - root.position.y;
      const localHitZ = validHit.point.z - root.position.z;
      st.vrPlayer = {
        x: localHitX,
        z: localHitZ,
        footY: localHitY,
        lastHeadX: st.headPos.x,
        lastHeadZ: st.headPos.z,
      };
      root.position.set(
        st.headPos.x - localHitX,
        -localHitY,
        st.headPos.z - localHitZ
      );
    };

    const attachVrControllers = () => {
      const group = vrBeamGroupRef.current;
      if (!group) return;
      if (st.ctrlCleanups.length > 0) {
        st.ctrlCleanups.forEach((fn) => fn());
        st.ctrlCleanups = [];
      }
      group.clear();
      const lineGeom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 0, -5),
      ]);
      const lineMat = new THREE.LineBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0.75 });
      for (let i = 0; i < 2; i++) {
        const ctrl = gl.xr.getController(i);
        const beam = new THREE.Line(lineGeom, lineMat);
        ctrl.add(beam);
        const onSelectEnd = () => {
          if (st.mode === 'vr') {
            handleVrTeleport(ctrl);
          } else if (st.mode === 'ar' && st.hasHit) {
            const p = new THREE.Vector3().setFromMatrixPosition(st.hitMatrix);
            anchorArAt(p);
          }
        };
        ctrl.addEventListener('selectend', onSelectEnd);
        st.ctrlCleanups.push(() => {
          ctrl.removeEventListener('selectend', onSelectEnd);
          ctrl.remove(beam);
        });
        group.add(ctrl);
      }
      st.ctrlCleanups.push(() => {
        lineGeom.dispose();
        lineMat.dispose();
      });
    };

    const api = {
      async startSession(mode) {
        if (!navigator?.xr?.requestSession) {
          latestRef.current.onXrError?.('WebXR is not supported in this browser.');
          return false;
        }
        if (st.session) {
          try { await st.session.end(); } catch { /* noop */ }
        }

        try {
          const isAr = mode === 'immersive-ar';
          const sessionInit = isAr
            ? {
                optionalFeatures: ['hit-test', 'local-floor', 'dom-overlay'],
                ...(domOverlayRef?.current ? { domOverlay: { root: domOverlayRef.current } } : {}),
              }
            : {
                optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
              };

          const session = await navigator.xr.requestSession(mode, sessionInit);
          st.session = session;
          st.active = true;
          st.mode = isAr ? 'ar' : 'vr';
          st.arPlaced = false;
          st.hasHit = false;

          gl.xr.enabled = true;
          gl.xr.setReferenceSpaceType('local-floor');
          await gl.xr.setSession(session);

          const root = sceneRootRef?.current;
          const { spawnPoint: sp, activeBaseY: baseY } = latestRef.current;
          if (isAr) {
            st.savedBg = scene.background instanceof THREE.Color ? scene.background.clone() : null;
            scene.background = null;
            gl.setClearAlpha(0);

            try {
              const viewerSpace = await session.requestReferenceSpace('viewer');
              st.hitTestSource = await session.requestHitTestSource({ space: viewerSpace });
            } catch {
              st.hitTestSource = null;
            }
            try {
              st.refSpace = await session.requestReferenceSpace('local-floor');
            } catch {
              st.refSpace = await session.requestReferenceSpace('local');
            }

            if (root) {
              if (st.arScaleMode === 'lifesize') {
                // Start at floor level right inside the active room for 1:1 physical walking
                anchorArAt(new THREE.Vector3(0, 0, 0));
              } else {
                // Anchor tabletop preview cleanly 2m ahead until user confirms a surface tap.
                anchorArAt(new THREE.Vector3(0, -0.35, -2.0));
                st.arPlaced = false;
              }
            }
          } else {
            st.vrPlayer = {
              x: sp?.x ?? 0,
              z: sp?.z ?? 4,
              footY: baseY ?? 0,
              lastHeadX: null,
              lastHeadZ: null,
            };
            if (root) {
              root.scale.setScalar(1);
              root.position.set(-(sp?.x ?? 0), -(baseY ?? 0), -(sp?.z ?? 4));
              root.visible = true;
            }
          }

          attachVrControllers();
          session.addEventListener('end', cleanupSession, { once: true });
          latestRef.current.onXrStateChange?.({ active: true, mode: st.mode, arPlaced: st.arPlaced, hasHit: false });
          return true;
        } catch (err) {
          cleanupSession();
          latestRef.current.onXrError?.(err?.message || `Unable to start ${mode} session.`);
          return false;
        }
      },

      placeAtCurrentHit() {
        if (!st.active || st.mode !== 'ar') return;
        const pt = st.hasHit
          ? new THREE.Vector3().setFromMatrixPosition(st.hitMatrix)
          : st.arScaleMode === 'lifesize'
          ? new THREE.Vector3(0, 0, 0)
          : new THREE.Vector3(0, -0.35, -2.0);
        anchorArAt(pt);
      },

      resetArPlacement() {
        if (!st.active || st.mode !== 'ar') return;
        st.arPlaced = false;
        if (reticleRef.current) reticleRef.current.visible = st.hasHit;
        latestRef.current.onXrStateChange?.({
          active: true,
          mode: 'ar',
          arPlaced: false,
          hasHit: st.hasHit,
          arScalePct: Math.round(st.arScaleFactor * 100),
        });
      },

      rotateAr(deltaYawRad) {
        const root = sceneRootRef?.current;
        if (!st.active || st.mode !== 'ar' || !root || !Number.isFinite(deltaYawRad)) return;
        st.arYaw += deltaYawRad;
        applyArTransform(root);
      },

      scaleArBy(multiplier) {
        const root = sceneRootRef?.current;
        if (!st.active || st.mode !== 'ar' || !root || !Number.isFinite(multiplier)) return;
        st.arScaleFactor = Math.max(0.2, Math.min(4.0, st.arScaleFactor * multiplier));
        applyArTransform(root);
        latestRef.current.onXrStateChange?.({
          active: true,
          mode: 'ar',
          arPlaced: st.arPlaced,
          hasHit: st.hasHit,
          arScalePct: Math.round(st.arScaleFactor * 100),
        });
      },

      resetArAdjustments() {
        const root = sceneRootRef?.current;
        if (!st.active || st.mode !== 'ar' || !root) return;
        st.arYaw = 0;
        st.arScaleFactor = 1;
        applyArTransform(root);
        latestRef.current.onXrStateChange?.({
          active: true,
          mode: 'ar',
          arPlaced: st.arPlaced,
          hasHit: st.hasHit,
          arScalePct: 100,
        });
      },

      teleportVrToRoom(target) {
        const root = sceneRootRef?.current;
        if (!st.active || st.mode !== 'vr' || !root || !target) return;
        const xrCam = gl.xr.getCamera();
        st.headPos.setFromMatrixPosition(xrCam.matrixWorld);
        const targetFootY = target.baseY ?? latestRef.current.activeBaseY ?? 0;
        st.vrPlayer = {
          x: target.centerX,
          z: target.centerZ,
          footY: targetFootY,
          lastHeadX: st.headPos.x,
          lastHeadZ: st.headPos.z,
        };
        root.position.set(
          st.headPos.x - target.centerX,
          -targetFootY,
          st.headPos.z - target.centerZ
        );
      },

      async endSession() {
        if (st.session) {
          try { await st.session.end(); } catch { cleanupSession(); }
        } else {
          cleanupSession();
        }
      },
    };

    if (xrApiRef) xrApiRef.current = api;
    return () => {
      if (xrApiRef) xrApiRef.current = null;
      if (st.session) {
        try { st.session.end(); } catch { /* noop */ }
      }
      cleanupSession();
    };
  }, [gl, scene, sceneRootRef, xrApiRef, domOverlayRef]);

  useFrame((_, delta, xrFrame) => {
    const st = stateRef.current;
    if (!st.active) return;

    const root = sceneRootRef?.current;
    if (st.mode === 'ar' && xrFrame && st.hitTestSource && st.refSpace) {
      const results = xrFrame.getHitTestResults(st.hitTestSource);
      if (results.length > 0) {
        const pose = results[0].getPose(st.refSpace);
        if (pose) {
          st.hitMatrix.fromArray(pose.transform.matrix);
          if (!st.hasHit) {
            st.hasHit = true;
            latestRef.current.onXrStateChange?.({ active: true, mode: 'ar', arPlaced: st.arPlaced, hasHit: true });
          }
          if (reticleRef.current) {
            reticleRef.current.visible = !st.arPlaced;
            reticleRef.current.matrix.copy(st.hitMatrix);
          }
        }
      }
    }

    if (st.mode === 'vr' && st.session && root) {
      const xrCam = gl.xr.getCamera();
      st.headPos.setFromMatrixPosition(xrCam.matrixWorld);
      st.headQuat.setFromRotationMatrix(xrCam.matrixWorld);
      st.headEuler.setFromQuaternion(st.headQuat, 'YXZ');

      // Track room-scale physical displacement safely
      let dHeadX = 0;
      let dHeadZ = 0;
      if (st.vrPlayer.lastHeadX !== null) {
        const dxH = st.headPos.x - st.vrPlayer.lastHeadX;
        const dzH = st.headPos.z - st.vrPlayer.lastHeadZ;
        if (Math.hypot(dxH, dzH) < 0.8) {
          dHeadX = dxH;
          dHeadZ = dzH;
        }
      }
      st.vrPlayer.lastHeadX = st.headPos.x;
      st.vrPlayer.lastHeadZ = st.headPos.z;

      let stickMoveX = 0;
      let stickMoveZ = 0;
      for (const src of st.session.inputSources || []) {
        const axes = src.gamepad?.axes;
        if (!axes || axes.length < 2) continue;
        const axX = axes.length >= 4 ? axes[2] : axes[0];
        const axY = axes.length >= 4 ? axes[3] : axes[1];
        const deadX = Math.abs(axX) > 0.14 ? axX : 0;
        const deadY = Math.abs(axY) > 0.14 ? -axY : 0;
        if (deadX === 0 && deadY === 0) continue;

        const { dx, dz } = computeWalkMotion({
          yaw: st.headEuler.y,
          moveX: deadX,
          moveY: deadY,
          deltaSec: delta,
          speedMps: 2.8,
        });
        stickMoveX += dx;
        stickMoveZ += dz;
      }

      if (dHeadX !== 0 || dHeadZ !== 0 || stickMoveX !== 0 || stickMoveZ !== 0) {
        const resolved = resolveWalkStep({
          collider: latestRef.current.walkCollider,
          x: st.vrPlayer.x,
          z: st.vrPlayer.z,
          footY: st.vrPlayer.footY,
          targetX: st.vrPlayer.x + dHeadX + stickMoveX,
          targetZ: st.vrPlayer.z + dHeadZ + stickMoveZ,
          deltaSec: delta,
        });
        st.vrPlayer.x = resolved.x;
        st.vrPlayer.z = resolved.z;
        st.vrPlayer.footY = resolved.footY;
        root.position.set(
          st.headPos.x - resolved.x,
          -resolved.footY,
          st.headPos.z - resolved.z
        );
      }
    }
  });

  return (
    <>
      <group ref={vrBeamGroupRef} />
      <group ref={reticleRef} visible={false} matrixAutoUpdate={false}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.14, 0.2, 32]} />
          <meshBasicMaterial color="#14B8A6" side={THREE.DoubleSide} />
        </mesh>
      </group>
    </>
  );
}

/**
 * Phone-in-Box Dual-Eye Stereo VR Rig (`StereoCamera` L/R split + 360° Gyroscope +
 * Physical Step-Walk Pedometer + Touch/Gamepad Walk + Solid Wall/Furniture Collision + Stair Climbing).
 * Mount ONLY while Phone Stereo VR is active so its priority-1 render loop cleanly exits on unmount.
 */
export function PhoneVrRig({
  sceneRootRef = null,
  walkCollider = null,
  spawnPoint = { x: 0, z: 4 },
  activeBaseY = 0,
  holdWalkRef = null,
  autoWalk = false,
  stepSensorEnabled = true,
  eyeHeight = 1.62,
  vrCmdRef = null,
  onGazeAction = null,
  onHudUpdate = null,
}) {
  const { gl, scene, camera } = useThree();
  const stereoRef = useRef(null);
  if (!stereoRef.current) {
    const s = new THREE.StereoCamera();
    s.aspect = 0.5;
    s.eyeSep = 0.064;
    stereoRef.current = s;
  }

  const sizeVecRef = useRef(new THREE.Vector2());
  const posRef = useRef({
    x: spawnPoint?.x ?? 0,
    z: spawnPoint?.z ?? 4,
    footY: activeBaseY ?? 0,
    smoothY: activeBaseY ?? 0,
    floorIdx: 0,
  });
  const gyroRef = useRef({
    hasGyro: false,
    hasRelSensor: false,
    hasAbsOrient: false,
    hasAbsType: false,
    hasGyroMotion: false,
    imuFallbackActive: false,
    quat: new THREE.Quaternion(),
    absQuat: new THREE.Quaternion(),
    imuQuat: new THREE.Quaternion(),
    lastAbsTuple: null,
    lastAbsMoveMs: 0,
    lastAbsYawMoveMs: 0,
    lastMotionMs: 0,
    lastScreenAngle: 0,
    yawOffset: 0,
    manualYaw: 0,
    manualPitch: 0,
    pendingRecenter: false,
  });
  const initPoseRef = useRef({ spawnPoint, activeBaseY });
  const stepDetectorRef = useRef(null);
  if (!stepDetectorRef.current) {
    stepDetectorRef.current = createStepWalkDetector();
  }
  const linActiveRef = useRef(false);
  const keysRef = useRef(new Set());
  const dragRef = useRef(null);
  const hudTimerRef = useRef(0);
  const walkGoalRef = useRef({ active: false, x: 0, z: 0, stallSec: 0, elapsed: 0 });
  const gazeFuseRef = useRef(null);
  if (!gazeFuseRef.current) {
    gazeFuseRef.current = createGazeFuseController({ fuseDurationSec: 1.05, cooldownSec: 2.0 });
  }
  const gazeSampleRef = useRef({ t: 0, key: null, payload: null, label: '' });
  const latestRef = useRef({
    sceneRootRef,
    walkCollider,
    autoWalk,
    stepSensorEnabled,
    eyeHeight,
    onGazeAction,
    onHudUpdate,
  });

  useEffect(() => {
    latestRef.current = {
      sceneRootRef,
      walkCollider,
      autoWalk,
      stepSensorEnabled,
      eyeHeight,
      onGazeAction,
      onHudUpdate,
    };
  }, [sceneRootRef, walkCollider, autoWalk, stepSensorEnabled, eyeHeight, onGazeAction, onHudUpdate]);

  // Temp scratch math objects (zero GC per frame)
  const scratch = useMemo(() => ({
    yawQuat: new THREE.Quaternion(),
    euler: new THREE.Euler(0, 0, 0, 'YXZ'),
    fwd: new THREE.Vector3(),
    raycaster: new THREE.Raycaster(),
  }), []);

  useEffect(() => {
    const prevFov = camera.fov;
    const prevNear = camera.near;
    const cleanupSize = sizeVecRef.current;
    camera.fov = 74;
    camera.near = 0.08;
    camera.updateProjectionMatrix();

    const initSpawn = initPoseRef.current.spawnPoint;
    const initBaseY = initPoseRef.current.activeBaseY ?? 0;
    posRef.current = {
      x: initSpawn?.x ?? 0,
      z: initSpawn?.z ?? 4,
      footY: initBaseY,
      smoothY: initBaseY,
      floorIdx: 0,
    };
    const getScreenAngle = () =>
      window.screen?.orientation?.angle ??
      (typeof window.orientation === 'number' ? window.orientation : 0);
    const mountMs = performance.now();
    gyroRef.current = {
      hasGyro: false,
      hasRelSensor: false,
      hasAbsOrient: false,
      hasAbsType: false,
      hasGyroMotion: false,
      imuFallbackActive: false,
      quat: new THREE.Quaternion(),
      absQuat: new THREE.Quaternion(),
      imuQuat: new THREE.Quaternion(),
      lastAbsTuple: null,
      lastAbsMoveMs: 0,
      lastAbsYawMoveMs: 0,
      lastMotionMs: 0,
      lastScreenAngle: getScreenAngle(),
      yawOffset: 0,
      manualYaw: 0,
      manualPitch: 0,
      pendingRecenter: true,
    };
    stepDetectorRef.current?.reset();
    linActiveRef.current = false;
    gazeFuseRef.current?.reset();

    if (vrCmdRef) {
      vrCmdRef.current = {
        recenter() {
          gyroRef.current.pendingRecenter = true;
          gyroRef.current.manualYaw = 0;
          gyroRef.current.manualPitch = 0;
        },
        teleportTo(target) {
          if (!target) return;
          const base = target.baseY ?? 0;
          posRef.current.x = target.centerX;
          posRef.current.z = target.centerZ;
          posRef.current.footY = base;
          posRef.current.smoothY = base;
        },
      };
    }

    const recordAbsQuat = (qx, qy, qz, qw, sigTuple) => {
      const now = performance.now();
      const g = gyroRef.current;
      g.absQuat.set(qx, qy, qz, qw);
      scratch.euler.setFromQuaternion(g.absQuat, 'YXZ');
      const curYaw = scratch.euler.y;
      const prev = g.lastAbsTuple;
      const moved = !prev || sigTuple.some((v, idx) => Math.abs(v - prev[idx]) > 0.08);
      const yawMoved = !prev || Math.abs(Math.atan2(Math.sin(curYaw - prev[prev.length - 1]), Math.cos(curYaw - prev[prev.length - 1]))) > 0.0025;
      if (moved) {
        g.lastAbsTuple = [...sigTuple, curYaw];
        g.lastAbsMoveMs = now;
      }
      if (yawMoved) {
        g.lastAbsYawMoveMs = now;
      }
      if (!g.hasGyro || g.pendingRecenter) {
        g.quat.copy(g.absQuat);
        g.imuQuat.copy(g.absQuat);
        g.yawOffset = -curYaw;
        g.pendingRecenter = false;
      }
      g.hasAbsOrient = true;
      g.hasGyro = true;
    };

    const onOrientation = (e) => {
      const g = gyroRef.current;
      if (g.hasRelSensor) return;
      if (e.type === 'deviceorientationabsolute' && g.hasAbsType === 'relative') return;
      if (e.alpha == null || e.beta == null) return;
      if (e.type === 'deviceorientation') g.hasAbsType = 'relative';
      const [qx, qy, qz, qw] = computeDeviceOrientationQuaternion({
        alpha: e.alpha,
        beta: e.beta,
        gamma: e.gamma ?? 0,
        screenAngle: getScreenAngle(),
      });
      recordAbsQuat(qx, qy, qz, qw, [e.alpha, e.beta, e.gamma ?? 0]);
    };

    let relSensor = null;
    let onRelReading = null;
    if (typeof window !== 'undefined' && 'RelativeOrientationSensor' in window) {
      try {
        relSensor = new window.RelativeOrientationSensor({ frequency: 60, referenceFrame: 'device' });
        onRelReading = () => {
          const rq = relSensor?.quaternion;
          if (!rq || rq.length < 4) return;
          gyroRef.current.hasRelSensor = true;
          const [qx, qy, qz, qw] = computeRelativeSensorQuaternion({
            x: rq[0],
            y: rq[1],
            z: rq[2],
            w: rq[3],
            screenAngle: getScreenAngle(),
          });
          recordAbsQuat(qx, qy, qz, qw, [rq[0] * 100, rq[1] * 100, rq[2] * 100, rq[3] * 100]);
        };
        relSensor.addEventListener('reading', onRelReading);
        relSensor.start();
      } catch {
        relSensor = null;
      }
    }

    const onScreenOrientationChange = () => {
      const nextAngle = getScreenAngle();
      const g = gyroRef.current;
      if (nextAngle !== g.lastScreenAngle) {
        g.lastScreenAngle = nextAngle;
        if (performance.now() - mountMs < 1800) {
          g.pendingRecenter = true;
        }
      }
    };

    const onMotion = (e) => {
      const now = e.timeStamp || performance.now();
      const lin = e.acceleration;
      const raw = e.accelerationIncludingGravity;
      const rot = e.rotationRate;
      const screenAngle = getScreenAngle();

      // Always keep MEMS gyro rotationRate active as stall-proof head-turn tracker
      const hasRot = Boolean(
        rot && (Number.isFinite(rot.alpha) || Number.isFinite(rot.beta) || Number.isFinite(rot.gamma))
      );
      if (hasRot) {
        const g = gyroRef.current;
        const rotDt = g.lastMotionMs > 0 ? Math.max(0.002, Math.min(0.06, (now - g.lastMotionMs) / 1000)) : 0.016;
        g.lastMotionMs = now;
        const rotMag = Math.hypot(rot.alpha ?? 0, rot.beta ?? 0, rot.gamma ?? 0);
        const absIsLive = g.hasAbsOrient && performance.now() - g.lastAbsMoveMs < 360;

        if (!g.hasAbsOrient && !g.hasGyroMotion) {
          g.imuQuat.set(0, 0, 0, 1);
          g.pendingRecenter = true;
        }
        g.hasGyroMotion = true;
        g.hasGyro = true;

        // Check true horizontal yaw turn rate against gravity direction to detect frozen compasses
        let yawTurnSpeed = rotMag;
        if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y) && Number.isFinite(raw.z)) {
          const gLen = Math.hypot(raw.x, raw.y, raw.z);
          if (gLen > 4) {
            yawTurnSpeed = Math.abs(
              ((rot.beta ?? 0) * raw.x + (rot.gamma ?? 0) * raw.y + (rot.alpha ?? 0) * raw.z) / gLen
            );
          }
        }

        if (g.hasAbsOrient && yawTurnSpeed > 14 && performance.now() - g.lastAbsYawMoveMs >= 260) {
          g.imuFallbackActive = true;
        }

        if (absIsLive && !g.imuFallbackActive) {
          g.imuQuat.copy(g.absQuat);
        } else {
          const [ix, iy, iz, iw] = integrateDeviceRotationRate({
            quat: [g.imuQuat.x, g.imuQuat.y, g.imuQuat.z, g.imuQuat.w],
            rotAlphaDeg: rot.alpha ?? 0,
            rotBetaDeg: rot.beta ?? 0,
            rotGammaDeg: rot.gamma ?? 0,
            screenAngle,
            deltaSec: rotDt,
            gravX: raw?.x,
            gravY: raw?.y,
            gravZ: raw?.z,
          });
          g.imuQuat.set(ix, iy, iz, iw);
        }
      }

      if (!latestRef.current.stepSensorEnabled) return;
      const linValid = Boolean(
        lin && Number.isFinite(lin.x) && Number.isFinite(lin.y) && Number.isFinite(lin.z)
      );
      if (linValid && Math.hypot(lin.x, lin.y, lin.z) > 0.015) {
        linActiveRef.current = true;
      }
      const useLin = (linActiveRef.current && linValid) || (linValid && !raw);
      const vec = useLin ? lin : raw;
      if (!vec) return;
      stepDetectorRef.current?.pushSample(
        vec.x ?? 0,
        vec.y ?? 0,
        vec.z ?? 0,
        now,
        Boolean(useLin),
        {
          gravX: raw?.x,
          gravY: raw?.y,
          gravZ: raw?.z,
          rotAlpha: rot?.alpha ?? 0,
          rotBeta: rot?.beta ?? 0,
          rotGamma: rot?.gamma ?? 0,
        }
      );
    };

    const dom = gl.domElement;
    const tapDetector = createDoubleTapDetector();
    const onPointerDown = (e) => {
      tapDetector.onDown(e.clientX, e.clientY);
      dragRef.current = {
        x: e.clientX,
        y: e.clientY,
        yaw: gyroRef.current.manualYaw,
        pitch: gyroRef.current.manualPitch,
      };
    };
    const onPointerMove = (e) => {
      if (!dragRef.current) return;
      const dx = e.clientX - dragRef.current.x;
      const dy = e.clientY - dragRef.current.y;
      gyroRef.current.manualYaw = dragRef.current.yaw - dx * 0.0045;
      gyroRef.current.manualPitch = Math.max(-1.25, Math.min(1.25, dragRef.current.pitch - dy * 0.0045));
    };
    const onPointerUp = (e) => {
      dragRef.current = null;
      if (tapDetector.onUp(e.clientX, e.clientY, e.timeStamp || performance.now())) {
        const goal = pickWalkGoalFromPointer({
          clientX: e.clientX,
          clientY: e.clientY,
          domElement: dom,
          camera,
          stereoCam: stereoRef.current,
          raycaster: scratch.raycaster,
          sceneRoot: latestRef.current.sceneRootRef?.current,
          playerX: posRef.current.x,
          playerZ: posRef.current.z,
        });
        if (goal) {
          walkGoalRef.current = { active: true, x: goal.x, z: goal.z, stallSec: 0, elapsed: 0 };
        }
      }
    };
    const onKeyDown = (e) => { keysRef.current.add(e.key.toLowerCase()); };
    const onKeyUp = (e) => { keysRef.current.delete(e.key.toLowerCase()); };

    window.addEventListener('deviceorientation', onOrientation);
    window.addEventListener('deviceorientationabsolute', onOrientation);
    window.addEventListener('devicemotion', onMotion);
    window.addEventListener('orientationchange', onScreenOrientationChange);
    window.screen?.orientation?.addEventListener?.('change', onScreenOrientationChange);
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    return () => {
      tapDetector.reset();
      walkGoalRef.current.active = false;
      if (relSensor) {
        try {
          if (onRelReading) relSensor.removeEventListener('reading', onRelReading);
          relSensor.stop?.();
        } catch { /* noop */ }
      }
      window.removeEventListener('deviceorientation', onOrientation);
      window.removeEventListener('deviceorientationabsolute', onOrientation);
      window.removeEventListener('devicemotion', onMotion);
      window.removeEventListener('orientationchange', onScreenOrientationChange);
      window.screen?.orientation?.removeEventListener?.('change', onScreenOrientationChange);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      if (vrCmdRef) vrCmdRef.current = null;

      camera.fov = prevFov;
      camera.near = prevNear;
      camera.updateProjectionMatrix();
      gl.getSize(cleanupSize);
      gl.setScissorTest(false);
      gl.setViewport(0, 0, cleanupSize.width, cleanupSize.height);
    };
  }, [camera, gl, vrCmdRef, scratch]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const g = gyroRef.current;

    if (g.hasGyro) {
      if (g.imuFallbackActive || !g.hasAbsOrient) {
        g.quat.copy(g.imuQuat);
      } else {
        g.quat.copy(g.absQuat);
      }
      if (g.pendingRecenter) {
        scratch.euler.setFromQuaternion(g.quat, 'YXZ');
        g.yawOffset = g.manualYaw - scratch.euler.y;
        g.pendingRecenter = false;
      }
      scratch.yawQuat.setFromAxisAngle(UP_AXIS, g.yawOffset + g.manualYaw);
      camera.quaternion.copy(scratch.yawQuat).multiply(g.quat);
    } else {
      scratch.euler.set(g.manualPitch, g.manualYaw, 0, 'YXZ');
      camera.quaternion.setFromEuler(scratch.euler);
    }

    // Determine horizontal forward yaw from current head direction
    camera.getWorldDirection(scratch.fwd);
    const lookYaw = Math.atan2(-scratch.fwd.x, -scratch.fwd.z);

    // Combine physical footsteps, touch hold-to-walk, auto-walk, keyboard, and Bluetooth gamepad
    let moveX = 0;
    let moveY = 0;
    const keys = keysRef.current;
    if (keys.has('w') || keys.has('arrowup')) moveY += 1;
    if (keys.has('s') || keys.has('arrowdown')) moveY -= 1;
    if (keys.has('d') || keys.has('arrowright')) moveX += 1;
    if (keys.has('a') || keys.has('arrowleft')) moveX -= 1;

    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads() || [];
      for (const pad of pads) {
        if (!pad) continue;
        const ax0 = Math.abs(pad.axes?.[0] ?? 0) > 0.16 ? pad.axes[0] : 0;
        const ax1 = Math.abs(pad.axes?.[1] ?? 0) > 0.16 ? -pad.axes[1] : 0;
        moveX += ax0;
        moveY += ax1;
        if (pad.buttons?.[0]?.pressed || pad.buttons?.[7]?.pressed) moveY += 1;
      }
    }

    const stepVec = latestRef.current.stepSensorEnabled
      ? (stepDetectorRef.current?.consumeMotion(dt) ?? { moveX: 0, moveY: 0 })
      : { moveX: 0, moveY: 0 };
    const isHolding = Boolean(holdWalkRef?.current?.active);
    if (latestRef.current.autoWalk || isHolding) {
      moveY += 1;
    } else if (stepVec.moveX !== 0 || stepVec.moveY !== 0) {
      moveX += stepVec.moveX;
      moveY += stepVec.moveY;
    }

    const pos = posRef.current;
    const hasManualInput = Math.abs(moveX) > 0.01 || Math.abs(moveY) > 0.01;
    const goal = walkGoalRef.current;

    if (hasManualInput) {
      goal.active = false;
      const { dx, dz } = computeWalkMotion({
        yaw: lookYaw,
        moveX: Math.max(-1, Math.min(1, moveX)),
        moveY: Math.max(-1, Math.min(1, moveY)),
        deltaSec: dt,
        speedMps: 2.4,
      });
      const step = resolveWalkStep({
        collider: latestRef.current.walkCollider,
        x: pos.x,
        z: pos.z,
        footY: pos.footY,
        targetX: pos.x + dx,
        targetZ: pos.z + dz,
        deltaSec: dt,
      });
      pos.x = step.x;
      pos.z = step.z;
      pos.footY = step.footY;
      pos.floorIdx = step.floorIdx;
    } else if (goal.active) {
      goal.elapsed += dt;
      const gx = goal.x - pos.x;
      const gz = goal.z - pos.z;
      const dist = Math.hypot(gx, gz);
      if (dist <= 0.25 || goal.elapsed > 7.5) {
        goal.active = false;
      } else {
        const travel = Math.min(dist, 2.9 * dt);
        const step = resolveWalkStep({
          collider: latestRef.current.walkCollider,
          x: pos.x,
          z: pos.z,
          footY: pos.footY,
          targetX: pos.x + (gx / dist) * travel,
          targetZ: pos.z + (gz / dist) * travel,
          deltaSec: dt,
        });
        const movedDist = Math.hypot(step.x - pos.x, step.z - pos.z);
        pos.x = step.x;
        pos.z = step.z;
        pos.footY = step.footY;
        pos.floorIdx = step.floorIdx;
        if (movedDist < 0.005) {
          goal.stallSec += dt;
          if (goal.stallSec > 0.35) goal.active = false;
        } else {
          goal.stallSec = 0;
        }
      }
    }

    pos.smoothY += (pos.footY - pos.smoothY) * (1 - Math.exp(-16 * dt));
    camera.position.set(pos.x, pos.smoothY + (latestRef.current.eyeHeight ?? 1.62), pos.z);

    // Hands-free VR Gaze raycast against Doors, Windows, and Room Teleport Pads
    const gazeSample = gazeSampleRef.current;
    gazeSample.t += dt;
    const rootObj = latestRef.current.sceneRootRef?.current;
    if (rootObj && gazeSample.t >= 0.085) {
      gazeSample.t = 0;
      scratch.raycaster.setFromCamera({ x: 0, y: 0 }, camera);
      const hits = scratch.raycaster.intersectObject(rootObj, true);
      let matched = null;
      let hitDist = Infinity;
      for (const h of hits) {
        if (!h.object?.visible) continue;
        const tag = findRayTargetUserData(h.object);
        if (!tag) continue;
        if (tag.kind === 'vr-beacon' && (h.distance < 1.3 || h.distance > 32)) continue;
        if ((tag.kind === 'door' || tag.kind === 'window') && h.distance > 5.0) continue;
        matched = tag;
        hitDist = h.distance;
        break;
      }
      if (matched && hitDist < Infinity) {
        if (matched.kind === 'door') {
          gazeSample.key = `door:${matched.doorId}`;
          gazeSample.label = 'Door';
          gazeSample.payload = matched;
        } else if (matched.kind === 'window') {
          gazeSample.key = `window:${matched.windowId}`;
          gazeSample.label = 'Window';
          gazeSample.payload = matched;
        } else if (matched.kind === 'vr-beacon' && matched.target) {
          gazeSample.key = `beacon:${matched.target.id}`;
          gazeSample.label = matched.target.name;
          gazeSample.payload = matched;
        }
      } else {
        gazeSample.key = null;
        gazeSample.label = '';
        gazeSample.payload = null;
      }
    }

    const gazeResult = gazeFuseRef.current?.update({
      targetKey: gazeSample.key,
      payload: gazeSample.payload,
      deltaSec: dt,
      nowSec: performance.now() / 1000,
    }) || { progress: 0, triggered: null };

    if (gazeResult.triggered) {
      const trig = gazeResult.triggered;
      if (trig.kind === 'vr-beacon' && trig.target) {
        walkGoalRef.current.active = false;
        const base = trig.target.baseY ?? 0;
        pos.x = trig.target.centerX;
        pos.z = trig.target.centerZ;
        pos.footY = base;
        pos.smoothY = base;
        pos.floorIdx = trig.target.floorIdx ?? 0;
      } else {
        latestRef.current.onGazeAction?.(trig);
      }
    }

    hudTimerRef.current += dt;
    const hudInterval = gazeResult.progress > 0 ? 0.08 : 0.2;
    if (hudTimerRef.current >= hudInterval && latestRef.current.onHudUpdate) {
      hudTimerRef.current = 0;
      latestRef.current.onHudUpdate({
        footY: pos.footY,
        floorIdx: pos.floorIdx,
        stepCount: stepDetectorRef.current?.getStepCount() ?? 0,
        hasGyro: g.hasGyro,
        movingToSpot: goal.active,
        gazeProgress: gazeResult.progress,
        gazeLabel: gazeResult.progress > 0 ? gazeSample.label : '',
      });
    }

    // Side-by-side Stereo Dual-Eye Render
    const stereo = stereoRef.current;
    const sVec = sizeVecRef.current;
    if (scene.matrixWorldAutoUpdate === true) scene.updateMatrixWorld();
    if (camera.parent === null && camera.matrixWorldAutoUpdate === true) camera.updateMatrixWorld();
    stereo.update(camera);
    gl.getSize(sVec);

    const prevAutoClear = gl.autoClear;
    gl.autoClear = false;
    gl.clear();
    gl.setScissorTest(true);

    const halfW = sVec.width / 2;
    gl.setScissor(0, 0, halfW, sVec.height);
    gl.setViewport(0, 0, halfW, sVec.height);
    gl.render(scene, stereo.cameraL);

    gl.setScissor(halfW, 0, halfW, sVec.height);
    gl.setViewport(halfW, 0, halfW, sVec.height);
    gl.render(scene, stereo.cameraR);

    gl.setScissorTest(false);
    gl.autoClear = prevAutoClear;
  }, 1);

  return null;
}
