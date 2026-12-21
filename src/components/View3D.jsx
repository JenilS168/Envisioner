import React, { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { Canvas, useThree, useFrame } from '@react-three/fiber';
import { OrbitControls, Grid } from '@react-three/drei';
import { ArrowDownToLine, Camera, Compass, Eye, Footprints, Glasses, Grid3x3, RotateCcw, Scan, Scissors, Sun, X } from 'lucide-react';
import * as THREE from 'three';
import { FURNITURE_CATALOG, furnitureFootprint, checkFurnitureOverlap, checkFurnitureWallOverlap } from '../utils/furniture';
import { floorRoomLoops, computePolygonOverhang, computeSupportFraction, pointInPolygon } from '../utils/geometry';
import { STAIR_CATALOG, getStairPolygons, getStairOutline, getSpiralRadius } from '../utils/stairs';
import { getDoorStyleId, getWindowStyleId } from '../utils/openings';
import { DEFAULT_SUN_CONFIG, SUN_PRESETS, computeSunLighting, formatSolarTime } from '../utils/lighting';
import {
  buildAllFloorRoomTargets,
  buildRoomCameraTargets,
  checkXrSupport,
  computeBuildingBounds,
  computeWalkMotion,
  createDoubleTapDetector,
  detectStaticXrHints,
} from '../utils/xrStudio';
import { buildWalkCollider, resolveWalkStep } from '../utils/walkPhysics';
import { PhoneVrRig, SectionClippingSync, WebXrManager, pickWalkGoalFromPointer } from './SceneXrRig';
import {
  ArSessionOverlay,
  PhoneVrOverlay,
  RoomPresetsPopover,
  SectionCutPopover,
  TouchWalkOverlay,
  WalkMiniMap,
  WalkRoomBar,
  XrStudioPopover,
} from './StudioXrControls';


// ---------------------------------------------------------------------------
// Procedural canvas textures — no external images, works offline
// ---------------------------------------------------------------------------

function makeBrickTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#b5651d';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#c8753e';
  const brickW = 64, brickH = 32, gap = 4;
  for (let row = 0; row < size / brickH; row++) {
    const offsetX = (row % 2 === 0) ? 0 : brickW / 2;
    for (let col = -1; col < size / brickW + 1; col++) {
      ctx.fillRect(col * brickW + offsetX + gap / 2, row * brickH + gap / 2, brickW - gap, brickH - gap);
    }
  }
  ctx.strokeStyle = '#8b4513';
  ctx.lineWidth = gap;
  return new THREE.CanvasTexture(canvas);
}

function makeConcreteTexture(tint = '#94a3b8') {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 4000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = Math.random() * 2;
    const alpha = Math.random() * 0.12;
    ctx.fillStyle = `rgba(0,0,0,${alpha})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return new THREE.CanvasTexture(canvas);
}

function makeWoodTexture(tint = '#8b5a2b') {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, size, size);
  const grainCount = 18;
  for (let i = 0; i < grainCount; i++) {
    const y = (i / grainCount) * size;
    const grainWidth = 1 + Math.random() * 2;
    ctx.strokeStyle = `rgba(0,0,0,${0.08 + Math.random() * 0.1})`;
    ctx.lineWidth = grainWidth;
    ctx.beginPath();
    ctx.moveTo(0, y + Math.random() * 4);
    ctx.bezierCurveTo(size * 0.3, y + Math.random() * 8, size * 0.7, y - Math.random() * 8, size, y + Math.random() * 4);
    ctx.stroke();
  }
  return new THREE.CanvasTexture(canvas);
}

function makeTilesTexture(tint = '#555555') {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, size, size);
  const tileW = 64, tileH = 40, gap = 3;
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = gap;
  for (let row = 0; row < size / tileH + 1; row++) {
    for (let col = 0; col < size / tileW + 1; col++) {
      ctx.strokeRect(col * tileW + gap / 2, row * tileH + gap / 2, tileW - gap, tileH - gap);
    }
  }
  return new THREE.CanvasTexture(canvas);
}

function makeMetalTexture(tint = '#708090') {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, tint);
  grad.addColorStop(0.5, '#c0c8d0');
  grad.addColorStop(1, tint);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 16; i++) {
    const y = (i / 16) * size;
    ctx.fillStyle = `rgba(255,255,255,0.07)`;
    ctx.fillRect(0, y, size, 6);
  }
  return new THREE.CanvasTexture(canvas);
}

// ---------------------------------------------------------------------------
// makeTexture — builds a texture for a given preset + color combo.
// Called once per unique (preset, color) combination via memoization in components.
// ---------------------------------------------------------------------------
function makeTexture(preset, color) {
  switch (preset) {
    case 'brick':    return makeBrickTexture();
    case 'concrete': return makeConcreteTexture(color);
    case 'wood':     return makeWoodTexture(color);
    case 'tiles':    return makeTilesTexture(color);
    case 'metal':    return makeMetalTexture(color);
    default:         return null;
  }
}

// ---------------------------------------------------------------------------
// darkenColor — multiplies an RGB hex toward black by the given factor.
// Used to derive dark-shade colours for furniture component accents.
// ---------------------------------------------------------------------------
function darkenColor(hex, factor = 0.62) {
  const num = parseInt((hex || '#888888').replace('#', ''), 16);
  const r = Math.max(0, Math.floor(((num >> 16) & 0xff) * factor));
  const g = Math.max(0, Math.floor(((num >> 8) & 0xff) * factor));
  const b = Math.max(0, Math.floor((num & 0xff) * factor));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// WallSegment — a single box slab (part of a wall)
// Memoizes its own texture by (preset, color) so each wall is independent.
// ---------------------------------------------------------------------------
function WallSegment({
  position, angle, length, height, thickness,
  isSelected, isUnsupported, onClick, wallColor, wallPreset,
  wallOpacity = 1, wallTransparent = false, wallWireframe = false,
}) {
  if (length <= 0 || height <= 0) return null;

  // Memoize texture per unique (preset, color) combo for this segment
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const wallTexture = useMemo(
    () => makeTexture(wallPreset, wallColor),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [wallPreset, wallColor]
  );

  const materialProps = isUnsupported ? {
    color: '#ef4444',
    emissive: '#ef4444',
    emissiveIntensity: 0.5,
  } : {
    color: isSelected ? '#14B8A6' : wallColor,
    map: (!isSelected && !wallWireframe) ? wallTexture : null,
  };

  return (
    <mesh position={position} rotation={[0, -angle, 0]} castShadow receiveShadow onClick={onClick}>
      <boxGeometry args={[length, height, thickness]} />
      {/* key includes wallTransparent and wallWireframe so Three.js rebuilds material on mode toggle */}
      <meshStandardMaterial
        key={`wall-mat-${wallTransparent ? 'xray' : 'solid'}-${wallWireframe ? 'wf' : 'solid'}-${isUnsupported ? 'warn' : 'ok'}`}
        {...materialProps}
        roughness={0.7}
        wireframe={wallWireframe}
        transparent={wallTransparent || isUnsupported}
        opacity={isUnsupported ? Math.max(0.7, wallOpacity) : wallOpacity}
        depthWrite={!wallTransparent && !wallWireframe}
      />
    </mesh>
  );
}

// ---------------------------------------------------------------------------
// Door3D — frame + openable panel
// ---------------------------------------------------------------------------
function Door3D({ door, floorId = null, wallStart, wallAngle, wallUx, wallUz, wallLength, wallThickness, isSelected, onClick, frameColor, panelColor }) {
  const { position: tPos, width: doorW, height: doorH, isOpen, hingeSide = 'left', swingDir = 1 } = door;
  const style = getDoorStyleId(door);
  const centreMetre = tPos * wallLength;
  const worldX = wallStart.x + wallUx * centreMetre;
  const worldZ = wallStart.y + wallUz * centreMetre;

  const frameThick = 0.04;
  const frameDepth = wallThickness + 0.02;
  const panelW = doorW - frameThick * 2;
  const panelH = doorH - frameThick * 2;
  const panelDepth = 0.04;
  const isRightHinge = hingeSide === 'right';
  const dirSign = swingDir === -1 ? -1 : 1;
  const hingeAngle = isOpen ? (isRightHinge ? -1 : 1) * dirSign * ((85 * Math.PI) / 180) : 0;
  const color = isSelected ? '#a3e635' : panelColor;
  const frameCol = isSelected ? '#6b9c45' : frameColor;

  const renderDoorLeaves = () => {
    if (style === 'sliding') {
      const sashW = panelW * 0.52;
      const slideShift = isOpen ? panelW * 0.36 : 0;
      return (
        <>
          {[-panelW * 0.24, panelW * 0.24 - slideShift].map((sx, idx) => (
            <group key={idx} position={[sx, frameThick, idx === 0 ? -0.02 : 0.02]}>
              <mesh position={[-sashW / 2 + 0.025, panelH / 2, 0]} castShadow><boxGeometry args={[0.05, panelH, 0.025]} /><meshStandardMaterial color={frameCol} roughness={0.6} /></mesh>
              <mesh position={[ sashW / 2 - 0.025, panelH / 2, 0]} castShadow><boxGeometry args={[0.05, panelH, 0.025]} /><meshStandardMaterial color={frameCol} roughness={0.6} /></mesh>
              <mesh position={[0, panelH - 0.03, 0]}><boxGeometry args={[sashW, 0.06, 0.025]} /><meshStandardMaterial color={frameCol} roughness={0.6} /></mesh>
              <mesh position={[0, 0.03, 0]}><boxGeometry args={[sashW, 0.06, 0.025]} /><meshStandardMaterial color={frameCol} roughness={0.6} /></mesh>
              <mesh position={[0, panelH / 2, 0]}>
                <boxGeometry args={[sashW - 0.1, panelH - 0.12, 0.012]} />
                <meshStandardMaterial color="#cce6ff" transparent opacity={0.35} roughness={0.1} metalness={0.1} />
              </mesh>
            </group>
          ))}
        </>
      );
    }

    if (style === 'pocket') {
      const shift = isOpen ? (isRightHinge ? panelW * 0.68 : -panelW * 0.68) : 0;
      const pullX = shift + (isRightHinge ? -panelW * 0.42 : panelW * 0.42);
      return (
        <>
          <mesh position={[shift, frameThick + panelH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[panelW, panelH, panelDepth]} />
            <meshStandardMaterial color={color} roughness={0.5} />
          </mesh>
          <mesh position={[pullX, frameThick + panelH / 2, 0]}>
            <boxGeometry args={[0.03, 0.14, panelDepth + 0.015]} />
            <meshStandardMaterial color="#c0c0c0" metalness={0.8} roughness={0.2} />
          </mesh>
        </>
      );
    }

    if (style === 'double' || style === 'bifold') {
      const halfW = (panelW - 0.01) / 2;
      const openDeg = style === 'bifold' ? 68 : 85;
      const angL = isOpen ? dirSign * ((openDeg * Math.PI) / 180) : 0;
      const angR = isOpen ? -dirSign * ((openDeg * Math.PI) / 180) : 0;
      return (
        <>
          <group position={[-panelW / 2, frameThick, 0]} rotation={[0, angL, 0]}>
            <mesh position={[halfW / 2, panelH / 2, 0]} castShadow receiveShadow>
              <boxGeometry args={[halfW, panelH, panelDepth]} />
              <meshStandardMaterial color={color} roughness={0.5} />
            </mesh>
            <mesh position={[halfW - 0.07, panelH / 2, (panelDepth / 2 + 0.015) * dirSign]}>
              <sphereGeometry args={[0.026, 10, 10]} />
              <meshStandardMaterial color="#c0c0c0" metalness={0.8} roughness={0.2} />
            </mesh>
          </group>
          <group position={[panelW / 2, frameThick, 0]} rotation={[0, angR, 0]}>
            <mesh position={[-halfW / 2, panelH / 2, 0]} castShadow receiveShadow>
              <boxGeometry args={[halfW, panelH, panelDepth]} />
              <meshStandardMaterial color={color} roughness={0.5} />
            </mesh>
            <mesh position={[-(halfW - 0.07), panelH / 2, (panelDepth / 2 + 0.015) * dirSign]}>
              <sphereGeometry args={[0.026, 10, 10]} />
              <meshStandardMaterial color="#c0c0c0" metalness={0.8} roughness={0.2} />
            </mesh>
          </group>
        </>
      );
    }

    if (style === 'entry') {
      const sideW = Math.max(0.14, panelW * 0.18);
      const mainW = Math.max(0.55, panelW - sideW * 2 - frameThick * 2);
      const hingeX = isRightHinge ? mainW / 2 : -mainW / 2;
      const leafOffsetX = isRightHinge ? -mainW / 2 : mainW / 2;
      const handleOffsetX = isRightHinge ? -(mainW - 0.08) : mainW - 0.08;
      return (
        <>
          <mesh position={[-mainW / 2 - frameThick / 2, frameThick + panelH / 2, 0]} castShadow>
            <boxGeometry args={[frameThick, panelH, frameDepth]} /><meshStandardMaterial color={frameCol} roughness={0.8} />
          </mesh>
          <mesh position={[mainW / 2 + frameThick / 2, frameThick + panelH / 2, 0]} castShadow>
            <boxGeometry args={[frameThick, panelH, frameDepth]} /><meshStandardMaterial color={frameCol} roughness={0.8} />
          </mesh>
          <mesh position={[-panelW / 2 + sideW / 2, frameThick + panelH / 2, 0]}>
            <boxGeometry args={[sideW, panelH, 0.015]} /><meshStandardMaterial color="#cce6ff" transparent opacity={0.35} roughness={0.1} />
          </mesh>
          <mesh position={[panelW / 2 - sideW / 2, frameThick + panelH / 2, 0]}>
            <boxGeometry args={[sideW, panelH, 0.015]} /><meshStandardMaterial color="#cce6ff" transparent opacity={0.35} roughness={0.1} />
          </mesh>
          <group position={[hingeX, frameThick, 0]} rotation={[0, hingeAngle, 0]}>
            <mesh position={[leafOffsetX, panelH / 2, 0]} castShadow receiveShadow>
              <boxGeometry args={[mainW, panelH, panelDepth]} />
              <meshStandardMaterial color={color} roughness={0.5} />
            </mesh>
            <mesh position={[handleOffsetX, panelH / 2, (panelDepth / 2 + 0.015) * dirSign]}>
              <sphereGeometry args={[0.03, 12, 12]} />
              <meshStandardMaterial color="#c0c0c0" metalness={0.8} roughness={0.2} />
            </mesh>
          </group>
        </>
      );
    }

    const hingeX = isRightHinge ? panelW / 2 : -panelW / 2;
    const leafOffsetX = isRightHinge ? -panelW / 2 : panelW / 2;
    const handleOffsetX = isRightHinge ? -(panelW - 0.08) : panelW - 0.08;
    return (
      <group position={[hingeX, frameThick, 0]} rotation={[0, hingeAngle, 0]}>
        <mesh position={[leafOffsetX, panelH / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[panelW, panelH, panelDepth]} />
          <meshStandardMaterial color={color} roughness={0.5} />
        </mesh>
        <mesh position={[handleOffsetX, panelH / 2, (panelDepth / 2 + 0.015) * dirSign]}>
          <sphereGeometry args={[0.03, 12, 12]} />
          <meshStandardMaterial color="#c0c0c0" metalness={0.8} roughness={0.2} />
        </mesh>
      </group>
    );
  };

  return (
    <group
      position={[worldX, 0, worldZ]}
      rotation={[0, -wallAngle, 0]}
      userData={{ kind: 'door', doorId: door.id, floorId }}
      onClick={(e) => { e.stopPropagation(); onClick && onClick(); }}
    >
      <mesh position={[-doorW / 2 + frameThick / 2, doorH / 2, 0]} castShadow>
        <boxGeometry args={[frameThick, doorH, frameDepth]} />
        <meshStandardMaterial color={frameCol} roughness={0.8} />
      </mesh>
      <mesh position={[doorW / 2 - frameThick / 2, doorH / 2, 0]} castShadow>
        <boxGeometry args={[frameThick, doorH, frameDepth]} />
        <meshStandardMaterial color={frameCol} roughness={0.8} />
      </mesh>
      <mesh position={[0, doorH - frameThick / 2, 0]} castShadow>
        <boxGeometry args={[doorW, frameThick, frameDepth]} />
        <meshStandardMaterial color={frameCol} roughness={0.8} />
      </mesh>
      <mesh position={[0, frameThick / 2, 0]} castShadow>
        <boxGeometry args={[doorW, frameThick, frameDepth]} />
        <meshStandardMaterial color={frameCol} roughness={0.8} />
      </mesh>
      {!door.passage && renderDoorLeaves()}
    </group>
  );
}

// ---------------------------------------------------------------------------
// Window3D — frame + style-aware semi-transparent glass panes
// ---------------------------------------------------------------------------
function Window3D({ win, floorId = null, wallStart, wallAngle, wallUx, wallUz, wallLength, wallThickness, isSelected, onClick, frameColor, glassColor }) {
  const { position: tPos, width: winW, height: winH, sillHeight, isOpen = false } = win;
  const style = getWindowStyleId(win);
  const centreMetre = tPos * wallLength;
  const worldX = wallStart.x + wallUx * centreMetre;
  const worldZ = wallStart.y + wallUz * centreMetre;

  const frameThick = 0.035;
  const frameDepth = wallThickness + 0.02;
  const glassW = winW - frameThick * 2;
  const glassH = winH - frameThick * 2;
  const glassDepth = 0.01;

  const frameCol = isSelected ? '#86efac' : frameColor;
  const glassCol = isSelected ? '#bbf7d0' : glassColor;

  const renderWindowInterior = () => {
    if (style === 'bay') {
      const bayD = Math.min(0.45, Math.max(0.24, winW * 0.2));
      const frontW = winW * 0.56;
      const wingLen = Math.hypot((winW - frontW) / 2, bayD);
      const wingAngle = Math.atan2(bayD, (winW - frontW) / 2);
      const frontSwing = isOpen ? -(55 * Math.PI) / 180 : 0;
      return (
        <>
          <mesh position={[0, frameThick / 2, bayD / 2]}>
            <boxGeometry args={[winW, frameThick, bayD + frameDepth * 0.5]} />
            <meshStandardMaterial color={frameCol} roughness={0.4} />
          </mesh>
          <mesh position={[0, winH - frameThick / 2, bayD / 2]}>
            <boxGeometry args={[winW, frameThick, bayD + frameDepth * 0.5]} />
            <meshStandardMaterial color={frameCol} roughness={0.4} />
          </mesh>
          <group position={[-frontW / 2, winH / 2, bayD]} rotation={[0, frontSwing, 0]}>
            <mesh position={[frontW / 2, 0, 0]}>
              <boxGeometry args={[frontW, glassH, glassDepth]} />
              <meshStandardMaterial color={glassCol} transparent opacity={0.35} roughness={0.1} metalness={0.1} />
            </mesh>
          </group>
          <mesh position={[-frontW / 2, winH / 2, bayD]}>
            <boxGeometry args={[frameThick, winH, frameThick]} /><meshStandardMaterial color={frameCol} roughness={0.4} />
          </mesh>
          <mesh position={[frontW / 2, winH / 2, bayD]}>
            <boxGeometry args={[frameThick, winH, frameThick]} /><meshStandardMaterial color={frameCol} roughness={0.4} />
          </mesh>
          <mesh position={[-(winW + frontW) / 4, winH / 2, bayD / 2]} rotation={[0, wingAngle, 0]}>
            <boxGeometry args={[wingLen, glassH, glassDepth]} />
            <meshStandardMaterial color={glassCol} transparent opacity={0.35} roughness={0.1} metalness={0.1} />
          </mesh>
          <mesh position={[(winW + frontW) / 4, winH / 2, bayD / 2]} rotation={[0, -wingAngle, 0]}>
            <boxGeometry args={[wingLen, glassH, glassDepth]} />
            <meshStandardMaterial color={glassCol} transparent opacity={0.35} roughness={0.1} metalness={0.1} />
          </mesh>
        </>
      );
    }

    if (style === 'sliding') {
      const paneW = glassW * 0.53;
      const slideOffset = isOpen ? glassW * 0.42 : 0;
      return (
        <>
          <mesh position={[0, winH / 2, 0]}>
            <boxGeometry args={[frameThick * 0.85, glassH, frameDepth * 0.4]} />
            <meshStandardMaterial color={frameCol} roughness={0.4} />
          </mesh>
          <mesh position={[-glassW * 0.24, winH / 2, -0.015]}>
            <boxGeometry args={[paneW, glassH, glassDepth]} />
            <meshStandardMaterial color={glassCol} transparent opacity={0.35} roughness={0.1} metalness={0.1} />
          </mesh>
          <mesh position={[glassW * 0.24 - slideOffset, winH / 2, 0.015]}>
            <boxGeometry args={[paneW, glassH, glassDepth]} />
            <meshStandardMaterial color={glassCol} transparent opacity={0.35} roughness={0.1} metalness={0.1} />
          </mesh>
        </>
      );
    }

    if (style === 'picture') {
      const hopperAngle = isOpen ? (24 * Math.PI) / 180 : 0;
      return (
        <group position={[0, frameThick, 0]} rotation={[hopperAngle, 0, 0]}>
          <mesh position={[0, glassH / 2, 0]}>
            <boxGeometry args={[glassW, glassH, glassDepth]} />
            <meshStandardMaterial color={glassCol} transparent opacity={0.35} roughness={0.1} metalness={0.1} />
          </mesh>
        </group>
      );
    }

    if (style === 'clerestory') {
      const awningTilt = isOpen ? -(42 * Math.PI) / 180 : 0;
      return (
        <group position={[0, winH - frameThick, 0]} rotation={[awningTilt, 0, 0]}>
          <mesh position={[-glassW / 6, -glassH / 2, 0]}>
            <boxGeometry args={[frameThick * 0.7, glassH, frameDepth * 0.75]} /><meshStandardMaterial color={frameCol} roughness={0.4} />
          </mesh>
          <mesh position={[glassW / 6, -glassH / 2, 0]}>
            <boxGeometry args={[frameThick * 0.7, glassH, frameDepth * 0.75]} /><meshStandardMaterial color={frameCol} roughness={0.4} />
          </mesh>
          <mesh position={[0, -glassH / 2, 0]}>
            <boxGeometry args={[glassW, glassH, glassDepth]} />
            <meshStandardMaterial color={glassCol} transparent opacity={0.35} roughness={0.1} metalness={0.1} />
          </mesh>
        </group>
      );
    }

    if (style === 'arched') {
      const sashSwing = isOpen ? -(60 * Math.PI) / 180 : 0;
      return (
        <>
          <mesh position={[0, winH - winW * 0.12, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[1, 1, 0.35]}>
            <cylinderGeometry args={[winW / 2, winW / 2, frameDepth * 0.65, 16]} />
            <meshStandardMaterial color={frameCol} roughness={0.4} />
          </mesh>
          <group position={[-glassW / 2, winH / 2, 0]} rotation={[0, sashSwing, 0]}>
            <mesh position={[glassW / 2, winH * 0.16, 0]}>
              <boxGeometry args={[glassW, frameThick * 0.8, frameDepth * 0.85]} /><meshStandardMaterial color={frameCol} roughness={0.4} />
            </mesh>
            <mesh position={[glassW / 2, 0, 0]}>
              <boxGeometry args={[frameThick * 0.7, glassH, frameDepth * 0.8]} /><meshStandardMaterial color={frameCol} roughness={0.4} />
            </mesh>
            <mesh position={[glassW / 2, 0, 0]}>
              <boxGeometry args={[glassW, glassH, glassDepth]} />
              <meshStandardMaterial color={glassCol} transparent opacity={0.35} roughness={0.1} metalness={0.1} />
            </mesh>
          </group>
        </>
      );
    }

    // Default / Casement — dual swing outward on click
    const halfPaneW = glassW / 2;
    const leftAngle = isOpen ? (68 * Math.PI) / 180 : 0;
    const rightAngle = isOpen ? -(68 * Math.PI) / 180 : 0;
    return (
      <>
        <group position={[-glassW / 2, winH / 2, 0]} rotation={[0, leftAngle, 0]}>
          <mesh position={[halfPaneW / 2, 0, 0]}>
            <boxGeometry args={[halfPaneW, glassH, glassDepth]} />
            <meshStandardMaterial color={glassCol} transparent opacity={0.35} roughness={0.1} metalness={0.1} />
          </mesh>
          <mesh position={[halfPaneW, 0, 0]}>
            <boxGeometry args={[frameThick * 0.6, glassH, frameDepth * 0.7]} />
            <meshStandardMaterial color={frameCol} roughness={0.4} />
          </mesh>
        </group>
        <group position={[glassW / 2, winH / 2, 0]} rotation={[0, rightAngle, 0]}>
          <mesh position={[-halfPaneW / 2, 0, 0]}>
            <boxGeometry args={[halfPaneW, glassH, glassDepth]} />
            <meshStandardMaterial color={glassCol} transparent opacity={0.35} roughness={0.1} metalness={0.1} />
          </mesh>
        </group>
      </>
    );
  };

  return (
    <group
      position={[worldX, sillHeight, worldZ]}
      rotation={[0, -wallAngle, 0]}
      userData={{ kind: 'window', windowId: win.id, floorId }}
      onClick={(e) => { e.stopPropagation(); onClick && onClick(); }}
    >
      <mesh position={[-winW / 2 + frameThick / 2, winH / 2, 0]}>
        <boxGeometry args={[frameThick, winH, frameDepth]} />
        <meshStandardMaterial color={frameCol} roughness={0.4} />
      </mesh>
      <mesh position={[winW / 2 - frameThick / 2, winH / 2, 0]}>
        <boxGeometry args={[frameThick, winH, frameDepth]} />
        <meshStandardMaterial color={frameCol} roughness={0.4} />
      </mesh>
      <mesh position={[0, winH - frameThick / 2, 0]}>
        <boxGeometry args={[winW, frameThick, frameDepth]} />
        <meshStandardMaterial color={frameCol} roughness={0.4} />
      </mesh>
      <mesh position={[0, frameThick / 2, 0]}>
        <boxGeometry args={[winW, frameThick, frameDepth]} />
        <meshStandardMaterial color={frameCol} roughness={0.4} />
      </mesh>
      {renderWindowInterior()}
    </group>
  );
}

// ---------------------------------------------------------------------------
// FlatRoof3D — extruded flat slab over a closed wall loop
// ---------------------------------------------------------------------------
function FlatRoof3D({ loop, wallHeight = 3, roofColor, roofPreset, hidden = false, stairHoles = [] }) {
  const { points } = loop;

  const roofTexture = useMemo(
    () => makeTexture(roofPreset, roofColor),
    [roofPreset, roofColor]
  );

  const shape = useMemo(() => {
    const s = new THREE.Shape();
    if (!points || points.length < 3) return s;
    s.moveTo(points[0].x, -points[0].y);
    for (let i = 1; i < points.length; i++) {
      s.lineTo(points[i].x, -points[i].y);
    }
    s.closePath();

    if (stairHoles && stairHoles.length > 0) {
      for (const holePoly of stairHoles) {
        if (!holePoly || holePoly.length < 3) continue;
        if (!pointInPolygon(holePoly[0], points)) continue;
        const h = new THREE.Path();
        h.moveTo(holePoly[0].x, -holePoly[0].y);
        for (let i = 1; i < holePoly.length; i++) {
          h.lineTo(holePoly[i].x, -holePoly[i].y);
        }
        h.closePath();
        s.holes.push(h);
      }
    }

    return s;
  }, [points, stairHoles]);

  // Slab depth — occupies [wallHeight - SLAB_DEPTH, wallHeight], keeping the
  // top face exactly at wall-height and the bottom face 0.18 m below.
  // Previously the slab was positioned at wallHeight and extruded UPWARD,
  // which caused it to reach wallHeight+0.18 and penetrate the furniture of
  // the floor above (which also starts at worldY = wallHeight). Bevel removed
  // so no geometry exceeds the wallHeight boundary.
  const SLAB_DEPTH = 0.18;
  const extrudeSettings = useMemo(
    () => ({ depth: SLAB_DEPTH, bevelEnabled: false }),
    []
  );

  return (
    <group visible={!hidden}>
      {/* Position at wallHeight minus SLAB_DEPTH so extrusion occupies [wallHeight-0.18, wallHeight].
          The top face is flush with the ceiling; no geometry reaches above wallHeight. */}
      <mesh position={[0, wallHeight - SLAB_DEPTH, 0]} rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow>
        <extrudeGeometry args={[shape, extrudeSettings]} />
        <meshStandardMaterial
          color={roofColor}
          map={roofTexture || null}
          roughness={0.6}
          metalness={0.1}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// GableRoof3D — hip-style pitched roof
// ---------------------------------------------------------------------------
function GableRoof3D({ loop, wallHeight = 3, roofHeight = 1.5, roofColor, roofPreset, hidden = false }) {
  const { points } = loop;

  const roofTexture = useMemo(
    () => makeTexture(roofPreset, roofColor),
    [roofPreset, roofColor]
  );

  const roofGeometry = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    if (!points || points.length < 3) return geom;

    let cx = 0, cy = 0;
    points.forEach(p => { cx += p.x; cy += p.y; });
    cx /= points.length;
    cy /= points.length;

    const overhang = 0.25;
    const roofPositions = [];
    const peakY = wallHeight + roofHeight;
    const eaveY = wallHeight;

    for (let i = 0; i < points.length; i++) {
      const p1 = points[i];
      const p2 = points[(i + 1) % points.length];

      const dx1 = p1.x - cx; const dz1 = p1.y - cy;
      const len1 = Math.hypot(dx1, dz1);
      const ex1 = len1 > 0 ? p1.x + (dx1 / len1) * overhang : p1.x;
      const ez1 = len1 > 0 ? p1.y + (dz1 / len1) * overhang : p1.y;

      const dx2 = p2.x - cx; const dz2 = p2.y - cy;
      const len2 = Math.hypot(dx2, dz2);
      const ex2 = len2 > 0 ? p2.x + (dx2 / len2) * overhang : p2.x;
      const ez2 = len2 > 0 ? p2.y + (dz2 / len2) * overhang : p2.y;

      roofPositions.push(cx, peakY, cy, ex2, eaveY, ez2, ex1, eaveY, ez1);
    }

    geom.setAttribute('position', new THREE.Float32BufferAttribute(roofPositions, 3));
    geom.computeVertexNormals();
    return geom;
  }, [points, wallHeight, roofHeight]);

  return (
    <group visible={!hidden}>
      <mesh geometry={roofGeometry} castShadow receiveShadow>
        <meshStandardMaterial
          color={roofColor}
          map={roofTexture || null}
          roughness={0.55}
          metalness={0.15}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// CantileverSlab3D — a flat ceiling extension rendered on a lower floor at
// the same height as that floor's existing ceiling, covering the overhang
// area where an upper-floor closed structure extends beyond the lower ceiling.
//
// `strips`   — array of { x0, y0, x1, y1 } rectangles in plan-space metres,
//              produced by computePolygonOverhang() in geometry.js.
// `wallHeight` — Y world position matching the lower floor's ceiling (metres).
// `isExtreme`  — true when < 30% of the upper footprint is supported; shows
//              a red-emissive overlay as a structural warning in the 3D view
//              (the 2D orange-dashed wall warning still fires independently).
// ---------------------------------------------------------------------------
function CantileverSlab3D({ strips, wallHeight = 3, roofColor, roofPreset, isExtreme, hidden = false }) {
  const roofTexture = useMemo(
    () => makeTexture(roofPreset, roofColor),
    [roofPreset, roofColor]
  );

  // Build a single merged BufferGeometry from all overhang strips.
  // Each strip contributes top-face and bottom-face triangles with explicit
  // normals so the slab is lit correctly from both above and below.
  //
  // Coordinate mapping (matches FlatRoof3D / Floor3D convention):
  //   plan X → Three.js X  (unchanged)
  //   plan Y → Three.js Z  (unchanged sign — verified against FlatRoof3D rotation)
  //
  // FlatRoof3D slab top is at world Y = wallHeight (corrected from earlier where
  // it was positioned at wallHeight and extruded upward — now it is lowered by
  // SLAB_DEPTH = 0.18m so the slab occupies [wallHeight-0.18, wallHeight]).
  // CantileverSlab3D builds its own geometry starting from wallHeight upward by
  // THICKNESS (the 0.18m constant below) so it must remain at wallHeight.
  const slabGeometry = useMemo(() => {
    if (!strips || strips.length === 0) return null;
    const THICKNESS = 0.18; // metres — matches FlatRoof3D extrusion depth
    const positions = [];
    const normals   = [];

    for (const s of strips) {
      const { x0, x1, y0, y1 } = s;

      // Top face — winding for +Y normal (CCW from above)
      positions.push(
        x0, THICKNESS, y0,  x1, THICKNESS, y1,  x1, THICKNESS, y0,
        x0, THICKNESS, y0,  x0, THICKNESS, y1,  x1, THICKNESS, y1,
      );
      normals.push(
        0, 1, 0,  0, 1, 0,  0, 1, 0,
        0, 1, 0,  0, 1, 0,  0, 1, 0,
      );

      // Bottom face — reversed winding for -Y normal
      positions.push(
        x0, 0, y0,  x1, 0, y0,  x1, 0, y1,
        x0, 0, y0,  x1, 0, y1,  x0, 0, y1,
      );
      normals.push(
        0, -1, 0,  0, -1, 0,  0, -1, 0,
        0, -1, 0,  0, -1, 0,  0, -1, 0,
      );
    }

    if (positions.length === 0) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('normal',   new THREE.Float32BufferAttribute(normals,   3));
    return geom;
  }, [strips]);

  if (!slabGeometry) return null;

  return (
    // Position at the lower floor's ceiling height (same Y as FlatRoof3D)
    <group position={[0, wallHeight, 0]} visible={!hidden}>
      {/* Main cantilever slab — same material as the lower floor's ceiling */}
      <mesh geometry={slabGeometry} castShadow receiveShadow>
        <meshStandardMaterial
          color={roofColor}
          map={roofTexture || null}
          roughness={0.6}
          metalness={0.1}
        />
      </mesh>

      {/* Extreme-overhang 3D warning: red emissive glow when < 30% supported.
          The slight Y offset (5 mm) prevents z-fighting with the slab surface. */}
      {isExtreme && (
        <mesh geometry={slabGeometry} position={[0, 0.005, 0]}>
          <meshStandardMaterial
            color="#ef4444"
            emissive="#ef4444"
            emissiveIntensity={0.55}
            transparent
            opacity={0.38}
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  );
}

// ---------------------------------------------------------------------------
// Wall3D — renders one wall with cutouts for both doors AND windows.
// Resolves per-wall material (wall.material) with fallback to globals.
// ---------------------------------------------------------------------------
function Wall3D({
  floorId = null, wall, wallDoors, wallWindows, isSelected, isUnsupported, selectedId,
  onWallClick, onDoorClick, onWindowClick,
  globalMaterials,
  wallOpacity = 1, wallTransparent = false, wallWireframe = false,
}) {
  const { start, end, height, thickness } = wall;

  // Resolve this wall's effective color and preset (per-wall overrides global)
  const wallColor  = wall.material?.color  ?? globalMaterials.wallColor;
  const wallPreset = wall.material?.preset ?? globalMaterials.wallPreset;

  const geom = useMemo(() => {
    const dx = end.x - start.x;
    const dz = end.y - start.y;
    const length = Math.hypot(dx, dz);
    const angle = Math.atan2(dz, dx);
    const ux = length > 0 ? dx / length : 0;
    const uz = length > 0 ? dz / length : 0;
    return { dx, dz, length, angle, ux, uz };
  }, [start, end]);

  const cuts = useMemo(() => {
    const allOpenings = [
      ...wallDoors.map((d) => ({
        position: d.position, width: d.width,
        yBottom: 0, yTop: d.height, source: d,
      })),
      ...wallWindows.map((w) => ({
        position: w.position, width: w.width,
        yBottom: w.sillHeight, yTop: w.sillHeight + w.height, source: w,
      })),
    ];

    return allOpenings
      .map((op) => {
        const centreMetre = op.position * geom.length;
        const halfWidth = op.width / 2;
        return {
          start: Math.max(0, centreMetre - halfWidth),
          end: Math.min(geom.length, centreMetre + halfWidth),
          yBottom: op.yBottom,
          yTop: Math.min(op.yTop, height),
          source: op.source,
        };
      })
      .sort((a, b) => a.start - b.start);
  }, [wallDoors, wallWindows, geom, height]);

  const segments = useMemo(() => {
    const result = [];
    let cursor = 0;
    for (const cut of cuts) {
      if (cursor < cut.start) {
        result.push({ from: cursor, to: cut.start, yBottom: 0, yTop: height });
      }
      if (cut.yBottom > 0) {
        result.push({ from: cut.start, to: cut.end, yBottom: 0, yTop: cut.yBottom });
      }
      if (cut.yTop < height) {
        result.push({ from: cut.start, to: cut.end, yBottom: cut.yTop, yTop: height });
      }
      cursor = cut.end;
    }
    if (cursor < geom.length) {
      result.push({ from: cursor, to: geom.length, yBottom: 0, yTop: height });
    }
    return result;
  }, [cuts, geom, height]);

  function segmentMidPosition(from, to, yBottom, yTop) {
    const midAlong = (from + to) / 2;
    const midY = yBottom + (yTop - yBottom) / 2;
    const x = start.x + geom.ux * midAlong;
    const z = start.y + geom.uz * midAlong;
    return [x, midY, z];
  }

  const segmentProps = {
    angle: geom.angle,
    thickness,
    isSelected,
    isUnsupported,
    wallColor,
    wallPreset,
    wallOpacity,
    wallTransparent,
    wallWireframe,
    onClick: (e) => { e.stopPropagation(); onWallClick && onWallClick(); },
  };

  const wallOpenings = (
    <>
      {wallDoors.map((door) => (
        <Door3D
          key={door.id}
          door={door}
          floorId={floorId}
          wallStart={start} wallAngle={geom.angle}
          wallUx={geom.ux} wallUz={geom.uz}
          wallLength={geom.length} wallThickness={thickness}
          isSelected={door.id === selectedId}
          frameColor={globalMaterials.doorFrameColor}
          panelColor={globalMaterials.doorPanelColor}
          onClick={() => onDoorClick && onDoorClick(door.id)}
        />
      ))}

      {wallWindows.map((win) => (
        <Window3D
          key={win.id}
          win={win}
          floorId={floorId}
          wallStart={start} wallAngle={geom.angle}
          wallUx={geom.ux} wallUz={geom.uz}
          wallLength={geom.length} wallThickness={thickness}
          isSelected={win.id === selectedId}
          frameColor={globalMaterials.windowFrameColor}
          glassColor={globalMaterials.windowGlassColor}
          onClick={() => onWindowClick && onWindowClick(win.id)}
        />
      ))}
    </>
  );

  if (cuts.length === 0) {
    const midX = start.x + (end.x - start.x) / 2;
    const midZ = start.y + (end.y - start.y) / 2;
    return (
      <>
        <WallSegment
          position={[midX, height / 2, midZ]}
          length={geom.length}
          height={height}
          {...segmentProps}
        />
        {wallOpenings}
      </>
    );
  }

  return (
    <>
      {segments.map((seg, i) => (
        <WallSegment
          key={`seg-${i}`}
          position={segmentMidPosition(seg.from, seg.to, seg.yBottom, seg.yTop)}
          length={seg.to - seg.from}
          height={seg.yTop - seg.yBottom}
          {...segmentProps}
        />
      ))}
      {wallOpenings}
    </>
  );
}

// ---------------------------------------------------------------------------
// Furniture3D — renders one furniture item using basic box / cylinder geometry.
// ---------------------------------------------------------------------------
function Furniture3D({ item, isSelected, isOverlapping, snapRotation, onClick, onRotateStart, onRotate, onRotateCommit }) {
  const cat = FURNITURE_CATALOG[item.type] || FURNITURE_CATALOG.table;
  const s        = item.scale ?? 1.0;
  const mainColor  = isSelected ? '#86efac' : (item.color || cat.color);
  const darkColor  = darkenColor(mainColor);
  const lightColor = '#f0ece4';
  const metalColor = '#c8c8c8';
  const rotRad = (-(item.rotation ?? 0) * Math.PI) / 180; // Negate: SVG CW-positive → Three.js CCW-positive

  // Refs for 3D rotate handle drag
  const isDraggingHandle  = useRef(false);
  const handleDragRef     = useRef({ startX: 0, startRot: 0, latestRot: 0 });

  const clickHandler = (e) => { e.stopPropagation(); onClick && onClick(); };
  const mp = { castShadow: true, receiveShadow: true, onClick: clickHandler };

  let content;
  switch (item.type) {
    case 'bed':
      content = (
        <>
          {/* Bed frame */}
          <mesh {...mp} position={[0, 0.12, 0]}>
            <boxGeometry args={[1.58, 0.22, 1.98]} />
            <meshStandardMaterial color={darkColor} roughness={0.9} />
          </mesh>
          {/* Mattress */}
          <mesh {...mp} position={[0, 0.28, 0.05]}>
            <boxGeometry args={[1.42, 0.14, 1.7]} />
            <meshStandardMaterial color={lightColor} roughness={0.95} />
          </mesh>
          {/* Headboard */}
          <mesh {...mp} position={[0, 0.62, -0.88]}>
            <boxGeometry args={[1.52, 0.82, 0.1]} />
            <meshStandardMaterial color={darkColor} roughness={0.8} />
          </mesh>
          {/* Pillow 1 */}
          <mesh position={[-0.3, 0.38, -0.38]}>
            <boxGeometry args={[0.48, 0.1, 0.38]} />
            <meshStandardMaterial color="#e8e0d0" roughness={0.98} />
          </mesh>
          {/* Pillow 2 */}
          <mesh position={[0.3, 0.38, -0.38]}>
            <boxGeometry args={[0.48, 0.1, 0.38]} />
            <meshStandardMaterial color="#e8e0d0" roughness={0.98} />
          </mesh>
        </>
      );
      break;

    case 'sofa':
      content = (
        <>
          {/* Seat cushion */}
          <mesh {...mp} position={[0, 0.22, 0.05]}>
            <boxGeometry args={[1.72, 0.32, 0.52]} />
            <meshStandardMaterial color={mainColor} roughness={0.88} />
          </mesh>
          {/* Seat cushion top */}
          <mesh {...mp} position={[0, 0.39, 0.05]}>
            <boxGeometry args={[1.65, 0.08, 0.48]} />
            <meshStandardMaterial color={mainColor} roughness={0.9} />
          </mesh>
          {/* Back rest */}
          <mesh {...mp} position={[0, 0.58, -0.27]}>
            <boxGeometry args={[1.72, 0.44, 0.16]} />
            <meshStandardMaterial color={darkColor} roughness={0.88} />
          </mesh>
          {/* Left arm */}
          <mesh {...mp} position={[-0.88, 0.38, 0]}>
            <boxGeometry args={[0.18, 0.45, 0.7]} />
            <meshStandardMaterial color={mainColor} roughness={0.88} />
          </mesh>
          {/* Right arm */}
          <mesh {...mp} position={[0.88, 0.38, 0]}>
            <boxGeometry args={[0.18, 0.45, 0.7]} />
            <meshStandardMaterial color={mainColor} roughness={0.88} />
          </mesh>
          {/* Feet */}
          {[[-0.8, -0.3], [0.8, -0.3], [-0.8, 0.3], [0.8, 0.3]].map(([lx, lz], i) => (
            <mesh key={i} position={[lx, 0.04, lz]}>
              <cylinderGeometry args={[0.04, 0.04, 0.08, 6]} />
              <meshStandardMaterial color="#222" roughness={0.4} metalness={0.5} />
            </mesh>
          ))}
        </>
      );
      break;

    case 'table':
      content = (
        <>
          {/* Tabletop */}
          <mesh {...mp} position={[0, 0.76, 0]}>
            <boxGeometry args={[1.18, 0.05, 0.78]} />
            <meshStandardMaterial color={mainColor} roughness={0.55} />
          </mesh>
          {/* Front apron */}
          <mesh position={[0, 0.7, 0.34]}>
            <boxGeometry args={[1.0, 0.07, 0.03]} />
            <meshStandardMaterial color={darkColor} roughness={0.7} />
          </mesh>
          {/* Back apron */}
          <mesh position={[0, 0.7, -0.34]}>
            <boxGeometry args={[1.0, 0.07, 0.03]} />
            <meshStandardMaterial color={darkColor} roughness={0.7} />
          </mesh>
          {/* Legs */}
          {[[-0.52, -0.32], [0.52, -0.32], [-0.52, 0.32], [0.52, 0.32]].map(([lx, lz], i) => (
            <mesh key={i} position={[lx, 0.365, lz]}>
              <cylinderGeometry args={[0.04, 0.04, 0.73, 8]} />
              <meshStandardMaterial color={darkColor} roughness={0.7} />
            </mesh>
          ))}
        </>
      );
      break;

    case 'chair':
      // Standard dining-chair proportions:
      //   Leg height: 0.41 m → legs span Y 0.00–0.41 (bottom flush with floor)
      //   Seat:       0.08 m thick, center at Y 0.45 (bottom at 0.41, top at 0.49)
      //   Back panel: 0.40 m tall, center at Y 0.69 (bottom at 0.49 = seat top, top at 0.89)
      //   Top rail:   0.05 m tall, center at Y 0.915
      content = (
        <>
          {/* Seat */}
          <mesh {...mp} position={[0, 0.45, 0.02]}>
            <boxGeometry args={[0.48, 0.08, 0.46]} />
            <meshStandardMaterial color={mainColor} roughness={0.8} />
          </mesh>
          {/* Back panel */}
          <mesh {...mp} position={[0, 0.69, -0.2]}>
            <boxGeometry args={[0.48, 0.40, 0.07]} />
            <meshStandardMaterial color={darkColor} roughness={0.8} />
          </mesh>
          {/* Top rail */}
          <mesh position={[0, 0.915, -0.2]}>
            <boxGeometry args={[0.48, 0.05, 0.09]} />
            <meshStandardMaterial color={darkColor} roughness={0.75} />
          </mesh>
          {/* Legs — 0.41 m tall, center at Y 0.205, bottom at Y 0.00 */}
          {[[-0.2, 0.2], [0.2, 0.2], [-0.2, -0.2], [0.2, -0.2]].map(([lx, lz], i) => (
            <mesh key={i} position={[lx, 0.205, lz]}>
              <cylinderGeometry args={[0.025, 0.025, 0.41, 6]} />
              <meshStandardMaterial color={darkColor} roughness={0.7} />
            </mesh>
          ))}
        </>
      );
      break;

    case 'wardrobe':
      content = (
        <>
          {/* Main body */}
          <mesh {...mp} position={[0, 1.05, 0]}>
            <boxGeometry args={[1.17, 2.0, 0.57]} />
            <meshStandardMaterial color={mainColor} roughness={0.7} />
          </mesh>
          {/* Left door panel */}
          <mesh position={[-0.3, 1.05, 0.29]}>
            <boxGeometry args={[0.54, 1.86, 0.025]} />
            <meshStandardMaterial color={darkColor} roughness={0.65} />
          </mesh>
          {/* Right door panel */}
          <mesh position={[0.3, 1.05, 0.29]}>
            <boxGeometry args={[0.54, 1.86, 0.025]} />
            <meshStandardMaterial color={darkColor} roughness={0.65} />
          </mesh>
          {/* Left handle */}
          <mesh position={[-0.08, 1.05, 0.31]}>
            <boxGeometry args={[0.04, 0.14, 0.03]} />
            <meshStandardMaterial color={metalColor} metalness={0.7} roughness={0.3} />
          </mesh>
          {/* Right handle */}
          <mesh position={[0.08, 1.05, 0.31]}>
            <boxGeometry args={[0.04, 0.14, 0.03]} />
            <meshStandardMaterial color={metalColor} metalness={0.7} roughness={0.3} />
          </mesh>
          {/* Crown molding */}
          <mesh position={[0, 2.07, 0]}>
            <boxGeometry args={[1.22, 0.07, 0.62]} />
            <meshStandardMaterial color={darkColor} roughness={0.6} />
          </mesh>
        </>
      );
      break;

    case 'dining_set':
      content = (
        <>
          {/* Main dining tabletop */}
          <mesh {...mp} position={[0, 0.76, 0]}>
            <boxGeometry args={[1.45, 0.05, 0.90]} />
            <meshStandardMaterial color={mainColor} roughness={0.55} />
          </mesh>
          {[[-0.64, -0.37], [0.64, -0.37], [-0.64, 0.37], [0.64, 0.37]].map(([lx, lz], i) => (
            <mesh key={`dl-${i}`} position={[lx, 0.37, lz]}>
              <cylinderGeometry args={[0.035, 0.035, 0.74, 8]} />
              <meshStandardMaterial color={darkColor} roughness={0.7} />
            </mesh>
          ))}
          {/* Four tucked dining chairs */}
          {[
            { cx: -0.38, cz: -0.56, ry: 0 },
            { cx:  0.38, cz: -0.56, ry: 0 },
            { cx: -0.38, cz:  0.56, ry: Math.PI },
            { cx:  0.38, cz:  0.56, ry: Math.PI },
          ].map((c, idx) => (
            <group key={`dc-${idx}`} position={[c.cx, 0, c.cz]} rotation={[0, c.ry, 0]}>
              <mesh {...mp} position={[0, 0.45, 0]}>
                <boxGeometry args={[0.42, 0.06, 0.40]} />
                <meshStandardMaterial color={mainColor} roughness={0.78} />
              </mesh>
              <mesh {...mp} position={[0, 0.70, -0.18]}>
                <boxGeometry args={[0.42, 0.44, 0.05]} />
                <meshStandardMaterial color={darkColor} roughness={0.75} />
              </mesh>
              {[[-0.17, -0.16], [0.17, -0.16], [-0.17, 0.16], [0.17, 0.16]].map(([lx, lz], j) => (
                <mesh key={j} position={[lx, 0.21, lz]}>
                  <cylinderGeometry args={[0.02, 0.02, 0.42, 6]} />
                  <meshStandardMaterial color={darkColor} roughness={0.7} />
                </mesh>
              ))}
            </group>
          ))}
        </>
      );
      break;

    case 'desk':
      content = (
        <>
          {/* Desk slab */}
          <mesh {...mp} position={[0, 0.74, 0]}>
            <boxGeometry args={[1.38, 0.045, 0.68]} />
            <meshStandardMaterial color={mainColor} roughness={0.55} />
          </mesh>
          {/* Left steel legs */}
          {[-0.28, 0.28].map((lz, i) => (
            <mesh key={`dleg-${i}`} position={[-0.62, 0.36, lz]}>
              <boxGeometry args={[0.045, 0.72, 0.045]} />
              <meshStandardMaterial color="#27272a" roughness={0.4} metalness={0.6} />
            </mesh>
          ))}
          {/* Right drawer pedestal */}
          <mesh {...mp} position={[0.45, 0.36, 0]}>
            <boxGeometry args={[0.42, 0.72, 0.62]} />
            <meshStandardMaterial color={darkColor} roughness={0.72} />
          </mesh>
          {/* Monitor stand + display */}
          <mesh position={[0, 0.84, -0.18]}>
            <boxGeometry args={[0.08, 0.16, 0.06]} />
            <meshStandardMaterial color="#18181b" roughness={0.3} metalness={0.7} />
          </mesh>
          <mesh {...mp} position={[0, 1.04, -0.18]}>
            <boxGeometry args={[0.64, 0.36, 0.03]} />
            <meshStandardMaterial color="#111827" roughness={0.25} metalness={0.4} />
          </mesh>
        </>
      );
      break;

    case 'coffee_table':
      content = (
        <>
          {/* Top */}
          <mesh {...mp} position={[0, 0.41, 0]}>
            <boxGeometry args={[1.08, 0.045, 0.62]} />
            <meshStandardMaterial color={mainColor} roughness={0.45} />
          </mesh>
          {/* Lower shelf */}
          <mesh position={[0, 0.16, 0]}>
            <boxGeometry args={[0.96, 0.03, 0.50]} />
            <meshStandardMaterial color={darkColor} roughness={0.65} />
          </mesh>
          {[[-0.48, -0.25], [0.48, -0.25], [-0.48, 0.25], [0.48, 0.25]].map(([lx, lz], i) => (
            <mesh key={i} position={[lx, 0.20, lz]}>
              <cylinderGeometry args={[0.028, 0.022, 0.40, 8]} />
              <meshStandardMaterial color="#27272a" roughness={0.4} metalness={0.5} />
            </mesh>
          ))}
        </>
      );
      break;

    case 'toilet':
      content = (
        <>
          {/* Base pedestal */}
          <mesh {...mp} position={[0, 0.18, 0.06]}>
            <cylinderGeometry args={[0.16, 0.14, 0.36, 14]} />
            <meshStandardMaterial color={mainColor} roughness={0.18} metalness={0.05} />
          </mesh>
          {/* Bowl */}
          <mesh {...mp} position={[0, 0.39, 0.08]}>
            <cylinderGeometry args={[0.20, 0.18, 0.08, 16]} />
            <meshStandardMaterial color={mainColor} roughness={0.15} metalness={0.05} />
          </mesh>
          {/* Cistern tank */}
          <mesh {...mp} position={[0, 0.56, -0.22]}>
            <boxGeometry args={[0.42, 0.42, 0.19]} />
            <meshStandardMaterial color={mainColor} roughness={0.18} metalness={0.05} />
          </mesh>
          {/* Chrome flush button */}
          <mesh position={[0, 0.78, -0.22]}>
            <cylinderGeometry args={[0.025, 0.025, 0.02, 10]} />
            <meshStandardMaterial color={metalColor} metalness={0.85} roughness={0.2} />
          </mesh>
        </>
      );
      break;

    case 'sink':
      content = (
        <>
          {/* Vanity cabinet */}
          <mesh {...mp} position={[0, 0.40, 0]}>
            <boxGeometry args={[0.72, 0.80, 0.48]} />
            <meshStandardMaterial color={darkColor} roughness={0.65} />
          </mesh>
          {/* Counter slab */}
          <mesh {...mp} position={[0, 0.82, 0.01]}>
            <boxGeometry args={[0.75, 0.04, 0.52]} />
            <meshStandardMaterial color={mainColor} roughness={0.2} metalness={0.05} />
          </mesh>
          {/* Porcelain basin */}
          <mesh position={[0, 0.85, 0.04]}>
            <boxGeometry args={[0.46, 0.04, 0.34]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.12} />
          </mesh>
          {/* Mixer faucet */}
          <mesh position={[0, 0.92, -0.16]}>
            <cylinderGeometry args={[0.02, 0.02, 0.16, 10]} />
            <meshStandardMaterial color={metalColor} metalness={0.9} roughness={0.15} />
          </mesh>
          <mesh position={[0, 0.99, -0.10]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.014, 0.014, 0.12, 8]} />
            <meshStandardMaterial color={metalColor} metalness={0.9} roughness={0.15} />
          </mesh>
        </>
      );
      break;

    case 'shower':
      content = (
        <>
          {/* Curb tray */}
          <mesh {...mp} position={[0, 0.05, 0]}>
            <boxGeometry args={[0.98, 0.10, 0.98]} />
            <meshStandardMaterial color={mainColor} roughness={0.35} />
          </mesh>
          {/* Chrome floor drain */}
          <mesh position={[0, 0.105, 0]}>
            <cylinderGeometry args={[0.06, 0.06, 0.01, 12]} />
            <meshStandardMaterial color={metalColor} metalness={0.85} roughness={0.25} />
          </mesh>
          {/* Tempered glass partition panels */}
          <mesh position={[0, 1.05, 0.47]}>
            <boxGeometry args={[0.96, 1.90, 0.02]} />
            <meshStandardMaterial color="#bae6fd" transparent opacity={0.28} roughness={0.1} metalness={0.1} />
          </mesh>
          <mesh position={[0.47, 1.05, 0]}>
            <boxGeometry args={[0.02, 1.90, 0.96]} />
            <meshStandardMaterial color="#bae6fd" transparent opacity={0.28} roughness={0.1} metalness={0.1} />
          </mesh>
          {/* Riser pipe & overhead shower head */}
          <mesh position={[0, 1.15, -0.42]}>
            <cylinderGeometry args={[0.018, 0.018, 2.0, 10]} />
            <meshStandardMaterial color={metalColor} metalness={0.9} roughness={0.2} />
          </mesh>
          <mesh position={[0, 2.08, -0.26]}>
            <cylinderGeometry args={[0.10, 0.08, 0.03, 14]} />
            <meshStandardMaterial color={metalColor} metalness={0.9} roughness={0.2} />
          </mesh>
        </>
      );
      break;

    case 'l_sofa':
      content = (
        <>
          <mesh {...mp} position={[0, 0.21, -0.38]}><boxGeometry args={[2.25, 0.30, 0.82]} /><meshStandardMaterial color={mainColor} roughness={0.88} /></mesh>
          <mesh {...mp} position={[-0.70, 0.21, 0.40]}><boxGeometry args={[0.86, 0.30, 0.86]} /><meshStandardMaterial color={mainColor} roughness={0.88} /></mesh>
          <mesh {...mp} position={[0, 0.56, -0.74]}><boxGeometry args={[2.25, 0.44, 0.16]} /><meshStandardMaterial color={darkColor} roughness={0.85} /></mesh>
          <mesh {...mp} position={[-1.06, 0.52, -0.02]}><boxGeometry args={[0.16, 0.44, 1.56]} /><meshStandardMaterial color={darkColor} roughness={0.85} /></mesh>
          <mesh {...mp} position={[1.06, 0.44, -0.38]}><boxGeometry args={[0.16, 0.44, 0.84]} /><meshStandardMaterial color={mainColor} roughness={0.85} /></mesh>
        </>
      );
      break;

    case 'armchair':
      content = (
        <>
          <mesh {...mp} position={[0, 0.22, 0.04]}><boxGeometry args={[0.62, 0.28, 0.62]} /><meshStandardMaterial color={mainColor} roughness={0.88} /></mesh>
          <mesh {...mp} position={[0, 0.55, -0.30]}><boxGeometry args={[0.76, 0.42, 0.14]} /><meshStandardMaterial color={darkColor} roughness={0.85} /></mesh>
          <mesh {...mp} position={[-0.34, 0.41, 0]}><boxGeometry args={[0.12, 0.38, 0.72]} /><meshStandardMaterial color={mainColor} roughness={0.85} /></mesh>
          <mesh {...mp} position={[0.34, 0.41, 0]}><boxGeometry args={[0.12, 0.38, 0.72]} /><meshStandardMaterial color={mainColor} roughness={0.85} /></mesh>
        </>
      );
      break;

    case 'tv_console':
      content = (
        <>
          <mesh {...mp} position={[0, 0.27, 0.02]}><boxGeometry args={[1.75, 0.42, 0.42]} /><meshStandardMaterial color={darkColor} roughness={0.65} /></mesh>
          <mesh {...mp} position={[0, 0.49, 0.02]}><boxGeometry args={[1.78, 0.03, 0.44]} /><meshStandardMaterial color={mainColor} roughness={0.5} /></mesh>
          <mesh position={[0, 0.58, -0.04]}><boxGeometry args={[0.12, 0.18, 0.08]} /><meshStandardMaterial color={metalColor} metalness={0.7} roughness={0.3} /></mesh>
          <mesh {...mp} position={[0, 1.02, -0.04]}><boxGeometry args={[1.36, 0.76, 0.04]} /><meshStandardMaterial color="#111827" roughness={0.2} metalness={0.45} /></mesh>
        </>
      );
      break;

    case 'bookshelf':
      content = (
        <>
          <mesh {...mp} position={[-0.66, 0.94, 0]}><boxGeometry args={[0.04, 1.88, 0.34]} /><meshStandardMaterial color={darkColor} roughness={0.7} /></mesh>
          <mesh {...mp} position={[0.66, 0.94, 0]}><boxGeometry args={[0.04, 1.88, 0.34]} /><meshStandardMaterial color={darkColor} roughness={0.7} /></mesh>
          <mesh position={[0, 0.94, -0.15]}><boxGeometry args={[1.36, 1.88, 0.03]} /><meshStandardMaterial color={darkColor} roughness={0.7} /></mesh>
          {[0.10, 0.52, 0.94, 1.36, 1.84].map((sy, i) => (
            <mesh key={i} {...mp} position={[0, sy, 0]}>
              <boxGeometry args={[1.32, 0.035, 0.32]} />
              <meshStandardMaterial color={mainColor} roughness={0.65} />
            </mesh>
          ))}
        </>
      );
      break;

    case 'rug':
      content = (
        <>
          <mesh receiveShadow onClick={clickHandler} position={[0, 0.01, 0]}>
            <boxGeometry args={[2.34, 0.015, 1.54]} />
            <meshStandardMaterial color={mainColor} roughness={0.96} />
          </mesh>
          <mesh receiveShadow onClick={clickHandler} position={[0, 0.012, 0]}>
            <boxGeometry args={[2.14, 0.018, 1.34]} />
            <meshStandardMaterial color={lightColor} roughness={0.96} />
          </mesh>
        </>
      );
      break;

    case 'king_bed':
      content = (
        <>
          <mesh {...mp} position={[0, 0.16, 0]}><boxGeometry args={[1.98, 0.24, 2.08]} /><meshStandardMaterial color={darkColor} roughness={0.9} /></mesh>
          <mesh {...mp} position={[0, 0.38, 0.02]}><boxGeometry args={[1.90, 0.22, 1.98]} /><meshStandardMaterial color={lightColor} roughness={0.95} /></mesh>
          <mesh {...mp} position={[0, 0.47, 0.28]}><boxGeometry args={[1.92, 0.14, 1.38]} /><meshStandardMaterial color={mainColor} roughness={0.85} /></mesh>
          <mesh {...mp} position={[0, 0.55, -1.00]}><boxGeometry args={[2.04, 1.05, 0.10]} /><meshStandardMaterial color={darkColor} roughness={0.8} /></mesh>
          {[-0.48, 0.48].map((px, i) => (
            <mesh key={i} position={[px, 0.54, -0.72]}>
              <boxGeometry args={[0.75, 0.12, 0.42]} />
              <meshStandardMaterial color={lightColor} roughness={0.95} />
            </mesh>
          ))}
        </>
      );
      break;

    case 'nightstand':
      content = (
        <>
          <mesh {...mp} position={[0, 0.26, 0]}><boxGeometry args={[0.46, 0.48, 0.42]} /><meshStandardMaterial color={darkColor} roughness={0.7} /></mesh>
          <mesh {...mp} position={[0, 0.51, 0]}><boxGeometry args={[0.48, 0.03, 0.44]} /><meshStandardMaterial color={mainColor} roughness={0.6} /></mesh>
          <mesh position={[0, 0.36, 0.22]}><boxGeometry args={[0.06, 0.04, 0.04]} /><meshStandardMaterial color={metalColor} metalness={0.7} roughness={0.25} /></mesh>
          <mesh position={[0, 0.61, 0]}><cylinderGeometry args={[0.04, 0.05, 0.18, 10]} /><meshStandardMaterial color={metalColor} metalness={0.7} roughness={0.25} /></mesh>
          <mesh position={[0, 0.76, 0]}><cylinderGeometry args={[0.09, 0.14, 0.18, 12]} /><meshStandardMaterial color="#fef3c7" roughness={0.6} /></mesh>
        </>
      );
      break;

    case 'dresser':
      content = (
        <>
          <mesh {...mp} position={[0, 0.44, 0]}><boxGeometry args={[1.26, 0.84, 0.46]} /><meshStandardMaterial color={darkColor} roughness={0.7} /></mesh>
          <mesh {...mp} position={[0, 0.88, 0]}><boxGeometry args={[1.30, 0.04, 0.48]} /><meshStandardMaterial color={mainColor} roughness={0.55} /></mesh>
          {[0.22, 0.46, 0.70].map((dy, i) => (
            <group key={i}>
              <mesh position={[0, dy, 0.24]}><boxGeometry args={[1.16, 0.18, 0.02]} /><meshStandardMaterial color={lightColor} roughness={0.65} /></mesh>
              <mesh position={[0, dy, 0.26]}><boxGeometry args={[0.18, 0.025, 0.03]} /><meshStandardMaterial color={metalColor} metalness={0.7} roughness={0.25} /></mesh>
            </group>
          ))}
        </>
      );
      break;

    case 'dining_round':
      content = (
        <>
          <mesh {...mp} position={[0, 0.75, 0]}><cylinderGeometry args={[0.58, 0.58, 0.05, 20]} /><meshStandardMaterial color={mainColor} roughness={0.5} /></mesh>
          <mesh {...mp} position={[0, 0.38, 0]}><cylinderGeometry args={[0.07, 0.07, 0.70, 12]} /><meshStandardMaterial color={darkColor} roughness={0.7} /></mesh>
          <mesh position={[0, 0.02, 0]}><cylinderGeometry args={[0.30, 0.32, 0.04, 16]} /><meshStandardMaterial color={darkColor} roughness={0.7} /></mesh>
          {[0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].map((a, i) => (
            <mesh key={i} position={[Math.cos(a) * 0.56, 0.44, Math.sin(a) * 0.56]} rotation={[0, -a, 0]}>
              <boxGeometry args={[0.36, 0.06, 0.36]} />
              <meshStandardMaterial color={darkColor} roughness={0.75} />
            </mesh>
          ))}
        </>
      );
      break;

    case 'kitchen_island':
      content = (
        <>
          <mesh {...mp} position={[0, 0.43, -0.06]}><boxGeometry args={[2.05, 0.86, 0.74]} /><meshStandardMaterial color={mainColor} roughness={0.7} /></mesh>
          <mesh {...mp} position={[0, 0.89, 0.01]}><boxGeometry args={[2.18, 0.05, 0.98]} /><meshStandardMaterial color={lightColor} roughness={0.22} /></mesh>
          {[-0.52, 0.52].map((sx, i) => (
            <group key={i} position={[sx, 0, 0.36]}>
              <mesh position={[0, 0.65, 0]}><cylinderGeometry args={[0.17, 0.17, 0.05, 14]} /><meshStandardMaterial color={darkColor} roughness={0.7} /></mesh>
              <mesh position={[0, 0.32, 0]}><cylinderGeometry args={[0.03, 0.03, 0.63, 10]} /><meshStandardMaterial color={metalColor} metalness={0.8} roughness={0.25} /></mesh>
            </group>
          ))}
        </>
      );
      break;

    case 'fridge':
      content = (
        <>
          <mesh {...mp} position={[0, 0.92, -0.02]}><boxGeometry args={[0.82, 1.82, 0.72]} /><meshStandardMaterial color={mainColor} roughness={0.35} metalness={0.25} /></mesh>
          <mesh {...mp} position={[-0.20, 1.24, 0.35]}><boxGeometry args={[0.39, 1.15, 0.04]} /><meshStandardMaterial color={lightColor} roughness={0.25} metalness={0.2} /></mesh>
          <mesh {...mp} position={[0.20, 1.24, 0.35]}><boxGeometry args={[0.39, 1.15, 0.04]} /><meshStandardMaterial color={lightColor} roughness={0.25} metalness={0.2} /></mesh>
          <mesh position={[0, 0.32, 0.35]}><boxGeometry args={[0.80, 0.58, 0.04]} /><meshStandardMaterial color={darkColor} roughness={0.3} metalness={0.2} /></mesh>
          {[-0.05, 0.05].map((hx, i) => (
            <mesh key={i} position={[hx, 1.24, 0.39]}><boxGeometry args={[0.025, 0.48, 0.04]} /><meshStandardMaterial color={metalColor} metalness={0.85} roughness={0.2} /></mesh>
          ))}
        </>
      );
      break;

    case 'stove':
      content = (
        <>
          <mesh {...mp} position={[0, 0.43, 0]}><boxGeometry args={[0.76, 0.86, 0.64]} /><meshStandardMaterial color={mainColor} roughness={0.35} metalness={0.3} /></mesh>
          <mesh position={[0, 0.98, -0.29]}><boxGeometry args={[0.76, 0.24, 0.06]} /><meshStandardMaterial color={darkColor} roughness={0.4} metalness={0.4} /></mesh>
          <mesh position={[0, 0.40, 0.33]}><boxGeometry args={[0.60, 0.38, 0.03]} /><meshStandardMaterial color="#18181b" roughness={0.2} metalness={0.6} /></mesh>
          {[[-0.18, -0.14], [0.18, -0.14], [-0.18, 0.14], [0.18, 0.14]].map(([bx, bz], i) => (
            <mesh key={i} position={[bx, 0.87, bz]}>
              <cylinderGeometry args={[0.09, 0.09, 0.02, 12]} />
              <meshStandardMaterial color="#18181b" roughness={0.4} metalness={0.6} />
            </mesh>
          ))}
        </>
      );
      break;

    case 'double_vanity':
      content = (
        <>
          <mesh {...mp} position={[0, 0.40, 0]}><boxGeometry args={[1.36, 0.80, 0.50]} /><meshStandardMaterial color={darkColor} roughness={0.65} /></mesh>
          <mesh {...mp} position={[0, 0.82, 0.01]}><boxGeometry args={[1.39, 0.04, 0.54]} /><meshStandardMaterial color={mainColor} roughness={0.2} /></mesh>
          {[-0.35, 0.35].map((vx, i) => (
            <group key={i} position={[vx, 0, 0]}>
              <mesh position={[0, 0.85, 0.04]}><boxGeometry args={[0.46, 0.04, 0.34]} /><meshStandardMaterial color="#f8fafc" roughness={0.12} /></mesh>
              <mesh position={[0, 0.92, -0.16]}><cylinderGeometry args={[0.02, 0.02, 0.16, 10]} /><meshStandardMaterial color={metalColor} metalness={0.9} roughness={0.15} /></mesh>
            </group>
          ))}
        </>
      );
      break;

    case 'bathtub':
      content = (
        <>
          <mesh {...mp} position={[0, 0.28, 0]}><boxGeometry args={[1.66, 0.54, 0.76]} /><meshStandardMaterial color="#f8fafc" roughness={0.15} /></mesh>
          <mesh position={[0, 0.54, 0]}><boxGeometry args={[1.42, 0.06, 0.56]} /><meshStandardMaterial color="#bae6fd" roughness={0.1} transparent opacity={0.5} /></mesh>
          <mesh position={[-0.72, 0.38, -0.28]}><cylinderGeometry args={[0.025, 0.025, 0.72, 10]} /><meshStandardMaterial color={metalColor} metalness={0.9} roughness={0.2} /></mesh>
        </>
      );
      break;

    case 'washer_dryer':
      content = (
        <>
          {[-0.33, 0.33].map((wx, i) => (
            <group key={i} position={[wx, 0, 0]}>
              <mesh {...mp} position={[0, 0.44, 0]}><boxGeometry args={[0.62, 0.86, 0.62]} /><meshStandardMaterial color="#e2e8f0" roughness={0.3} /></mesh>
              <mesh position={[0, 0.42, 0.31]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.20, 0.20, 0.04, 16]} />
                <meshStandardMaterial color="#1e293b" roughness={0.2} metalness={0.5} />
              </mesh>
            </group>
          ))}
        </>
      );
      break;

    case 'indoor_plant':
      content = (
        <>
          <mesh {...mp} position={[0, 0.18, 0]}><cylinderGeometry args={[0.20, 0.15, 0.36, 14]} /><meshStandardMaterial color="#b45309" roughness={0.8} /></mesh>
          <mesh position={[0, 0.62, 0]}><cylinderGeometry args={[0.03, 0.04, 0.65, 8]} /><meshStandardMaterial color={darkColor} roughness={0.8} /></mesh>
          <mesh {...mp} position={[0, 1.05, 0]}><sphereGeometry args={[0.24, 12, 10]} /><meshStandardMaterial color="#3f7d4d" roughness={0.75} /></mesh>
          <mesh position={[0.12, 0.88, 0.08]}><sphereGeometry args={[0.18, 10, 8]} /><meshStandardMaterial color="#3f7d4d" roughness={0.75} /></mesh>
        </>
      );
      break;

    case 'piano':
      content = (
        <>
          <mesh {...mp} position={[0, 0.59, -0.10]}><boxGeometry args={[1.46, 1.18, 0.38]} /><meshStandardMaterial color="#1f1b1a" roughness={0.25} metalness={0.15} /></mesh>
          <mesh {...mp} position={[0, 0.74, 0.14]}><boxGeometry args={[1.46, 0.12, 0.32]} /><meshStandardMaterial color="#1f1b1a" roughness={0.25} metalness={0.15} /></mesh>
          <mesh position={[0, 0.80, 0.16]}><boxGeometry args={[1.36, 0.03, 0.20]} /><meshStandardMaterial color="#f8fafc" roughness={0.3} /></mesh>
          <mesh {...mp} position={[0, 0.24, 0.52]}><boxGeometry args={[0.84, 0.45, 0.34]} /><meshStandardMaterial color="#1f1b1a" roughness={0.3} /></mesh>
        </>
      );
      break;

    case 'patio_lounger':
      content = (
        <>
          <mesh {...mp} position={[0, 0.28, 0.26]}><boxGeometry args={[0.76, 0.08, 1.32]} /><meshStandardMaterial color={darkColor} roughness={0.75} /></mesh>
          <mesh position={[0, 0.35, 0.26]}><boxGeometry args={[0.72, 0.07, 1.28]} /><meshStandardMaterial color={lightColor} roughness={0.92} /></mesh>
          <mesh {...mp} position={[0, 0.48, -0.58]}><boxGeometry args={[0.76, 0.08, 0.62]} /><meshStandardMaterial color={mainColor} roughness={0.8} /></mesh>
        </>
      );
      break;

    case 'kitchen_counter':
    default:
      content = (
        <>
          {/* Cabinet body */}
          <mesh {...mp} position={[0, 0.43, 0]}>
            <boxGeometry args={[2.37, 0.85, 0.57]} />
            <meshStandardMaterial color={mainColor} roughness={0.7} />
          </mesh>
          {/* Countertop */}
          <mesh {...mp} position={[0, 0.875, 0.03]}>
            <boxGeometry args={[2.4, 0.04, 0.63]} />
            <meshStandardMaterial color={lightColor} roughness={0.25} metalness={0.05} />
          </mesh>
          {/* Cabinet door dividers */}
          {[-0.78, 0, 0.78].map((dx, i) => (
            <mesh key={i} position={[dx, 0.43, 0.295]}>
              <boxGeometry args={[0.02, 0.72, 0.02]} />
              <meshStandardMaterial color={darkColor} roughness={0.6} />
            </mesh>
          ))}
          {/* Drawer handles */}
          {[-0.78, 0, 0.78].map((dx, i) => (
            <mesh key={`h${i}`} position={[dx, 0.6, 0.31]}>
              <boxGeometry args={[0.22, 0.03, 0.03]} />
              <meshStandardMaterial color={metalColor} metalness={0.7} roughness={0.25} />
            </mesh>
          ))}
          {/* Backsplash */}
          <mesh position={[0, 1.2, -0.25]}>
            <boxGeometry args={[2.37, 0.65, 0.03]} />
            <meshStandardMaterial color={darkColor} roughness={0.4} metalness={0.05} />
          </mesh>
        </>
      );
      break;
  }

  return (
    <group position={[item.x, 0, item.y]} rotation={[0, rotRad, 0]} scale={[s, s, s]}>
      {content}

      {/* Overlap warning — semi-transparent red volume surrounding the item */}
      {isOverlapping && (
        <mesh position={[0, 1.0, 0]}>
          <boxGeometry args={[cat.footprintW * 1.06, 2.2, cat.footprintD * 1.06]} />
          <meshStandardMaterial color="#ef4444" transparent opacity={0.14} depthWrite={false} />
        </mesh>
      )}

      {/* Rotate handle — guide stick + sphere, visible when selected */}
      {isSelected && (
        <>
          {/* Guide stick */}
          <mesh position={[0, 1.8, -(cat.footprintD / 2) - 0.1]}>
            <boxGeometry args={[0.04, 0.04, 0.22]} />
            <meshStandardMaterial color="#a78bfa" transparent opacity={0.55} />
          </mesh>
          {/* Draggable handle sphere */}
          <mesh
            position={[0, 1.8, -(cat.footprintD / 2) - 0.25]}
            onPointerDown={(e) => {
              e.stopPropagation();
              isDraggingHandle.current = true;
              const startRot = item.rotation ?? 0;
              handleDragRef.current = { startX: e.clientX, startRot, latestRot: startRot };
              // Snapshot BEFORE rotate drag begins
              onRotateStart && onRotateStart();
            }}
            onPointerMove={(e) => {
              if (!isDraggingHandle.current) return;
              e.stopPropagation();
              const dx = e.clientX - handleDragRef.current.startX;
              let newRot = ((handleDragRef.current.startRot + dx * 0.5) % 360 + 360) % 360;
              if (snapRotation) newRot = (Math.round(newRot / 15) * 15) % 360;
              handleDragRef.current.latestRot = newRot;
              // Live update — no history entry
              onRotate && onRotate(item.id, newRot);
            }}
            onPointerUp={() => {
              if (!isDraggingHandle.current) return;
              isDraggingHandle.current = false;
              // Commit — single history entry
              onRotateCommit && onRotateCommit(item.id, handleDragRef.current.latestRot);
            }}
          >
            <sphereGeometry args={[0.13, 12, 8]} />
            <meshStandardMaterial color="#a78bfa" emissive="#7c3aed" emissiveIntensity={0.5} />
          </mesh>
        </>
      )}
    </group>
  );
}

// ---------------------------------------------------------------------------
// Floor3D — a clickable slab representing the floor of a closed loop/room
// ---------------------------------------------------------------------------
function Floor3D({ loop, isSelected, onClick, floorColor, stairHoles = [] }) {
  const { points } = loop;

  const shape = useMemo(() => {
    const s = new THREE.Shape();
    if (!points || points.length < 3) return s;
    s.moveTo(points[0].x, -points[0].y);
    for (let i = 1; i < points.length; i++) {
      s.lineTo(points[i].x, -points[i].y);
    }
    s.closePath();

    if (stairHoles && stairHoles.length > 0) {
      for (const holePoly of stairHoles) {
        if (!holePoly || holePoly.length < 3) continue;
        if (!pointInPolygon(holePoly[0], points)) continue;
        const h = new THREE.Path();
        h.moveTo(holePoly[0].x, -holePoly[0].y);
        for (let i = 1; i < holePoly.length; i++) {
          h.lineTo(holePoly[i].x, -holePoly[i].y);
        }
        h.closePath();
        s.holes.push(h);
      }
    }

    return s;
  }, [points, stairHoles]);

  const extrudeSettings = useMemo(() => ({ depth: 0.05, bevelEnabled: false }), []);
  const baseColor = floorColor || '#94a3b8';

  return (
    <mesh
      position={[0, 0, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      receiveShadow
      onClick={(e) => { e.stopPropagation(); onClick && onClick(); }}
    >
      <extrudeGeometry args={[shape, extrudeSettings]} />
      <meshStandardMaterial
        color={isSelected ? '#86efac' : baseColor}
        roughness={0.9}
        transparent
        opacity={isSelected ? 0.8 : 0.55}
      />
    </mesh>
  );
}

// ---------------------------------------------------------------------------
// Stair3D — rendering the 3D stairs
// ---------------------------------------------------------------------------
function Stair3D({ stair, floorHeight, isSelected, isOverlapping, onClick }) {
  const { type, x, y, rotation, width, run, landingLength, turnDirection, stepCount, color } = stair;
  const w = width ?? 1.0;
  const d = run ?? 3.0;
  const l = landingLength ?? 1.0;
  const N = stepCount ?? 15;
  const riser = floorHeight / N;
  
  const rotRad = (-(rotation ?? 0) * Math.PI) / 180; // Negative because Three.js Y-up vs Canvas2D Y-down

  const stairMaterialProps = isOverlapping ? {
    color: '#ef4444',
    emissive: '#ef4444',
    emissiveIntensity: 0.5,
  } : {
    color: color || '#8b6b45',
  };

  const renderSteps = () => {
    const steps = [];
    if (type === 'straight') {
      const tread = d / N;
      for (let i = 0; i < N; i++) {
        const h = (i + 1) * riser;
        steps.push(
          <mesh key={`s-${i}`} position={[0, h/2, -d/2 + tread/2 + i * tread]}>
            <boxGeometry args={[w, h, tread]} />
            <meshStandardMaterial {...stairMaterialProps} />
          </mesh>
        );
      }
    } else if (type === 'l_shape') {
      const f1Run = d/2;
      const f2Run = d/2;
      const N1 = Math.floor((N - 1) / 2);
      const N2 = N - 1 - N1;
      const t1 = f1Run / N1;
      const t2 = f2Run / N2;
      
      for (let i = 0; i < N1; i++) {
        const h = (i + 1) * riser;
        steps.push(
          <mesh key={`f1-${i}`} position={[0, h/2, -f1Run/2 + t1/2 + i * t1]}>
            <boxGeometry args={[w, h, t1]} />
            <meshStandardMaterial {...stairMaterialProps} />
          </mesh>
        );
      }
      
      const hLand = (N1 + 1) * riser;
      const landingCenterZ = f1Run/2 + l/2;
      steps.push(
        <mesh key="landing" position={[0, hLand/2, landingCenterZ]}>
          <boxGeometry args={[w, hLand, l]} />
          <meshStandardMaterial {...stairMaterialProps} />
        </mesh>
      );
      
      const dir = turnDirection === 'left' ? -1 : 1;
      for (let i = 0; i < N2; i++) {
        const h = (N1 + 1 + i + 1) * riser;
        const cx = (dir * w/2) + (dir * t2/2) + (dir * i * t2);
        steps.push(
          <mesh key={`f2-${i}`} position={[cx, h/2, landingCenterZ]}>
            <boxGeometry args={[t2, h, w]} />
            <meshStandardMaterial {...stairMaterialProps} />
          </mesh>
        );
      }
    } else if (type === 'u_shape') {
      const gap = stair.flightGap ?? 0.2;
      const f1Run = d/2;
      const f2Run = d/2;
      const N1 = Math.floor((N - 1) / 2);
      const N2 = N - 1 - N1;
      const t1 = f1Run / N1;
      const t2 = f2Run / N2;
      
      const f1OffsetX = turnDirection === 'left' ? (w/2 + gap/2) : -(w/2 + gap/2);
      
      for (let i = 0; i < N1; i++) {
        const h = (i + 1) * riser;
        steps.push(
          <mesh key={`f1-${i}`} position={[f1OffsetX, h/2, -f1Run/2 + t1/2 + i * t1]}>
            <boxGeometry args={[w, h, t1]} />
            <meshStandardMaterial {...stairMaterialProps} />
          </mesh>
        );
      }
      
      const hLand = (N1 + 1) * riser;
      const landingCenterZ = f1Run/2 + l/2;
      const totalLandingW = w * 2 + gap;
      steps.push(
        <mesh key="landing" position={[0, hLand/2, landingCenterZ]}>
          <boxGeometry args={[totalLandingW, hLand, l]} />
          <meshStandardMaterial {...stairMaterialProps} />
        </mesh>
      );
      
      const f2OffsetX = turnDirection === 'left' ? -(w/2 + gap/2) : (w/2 + gap/2);
      for (let i = 0; i < N2; i++) {
        const h = (N1 + 1 + i + 1) * riser;
        steps.push(
          <mesh key={`f2-${i}`} position={[f2OffsetX, h/2, landingCenterZ - l/2 - t2/2 - i * t2]}>
            <boxGeometry args={[w, h, t2]} />
            <meshStandardMaterial {...stairMaterialProps} />
          </mesh>
        );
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
        steps.push(
          <mesh key={`f1-${i}`} position={[0, h / 2, -f1Run / 2 + t1 / 2 + i * t1]}>
            <boxGeometry args={[w, h, t1]} />
            <meshStandardMaterial {...stairMaterialProps} />
          </mesh>
        );
      }

      const pivotX = dir * (w / 2);
      const pivotZ = f1Run / 2;
      steps.push(
        <mesh key="winder-post" position={[pivotX, (floorHeight + 0.05) / 2, pivotZ]}>
          <cylinderGeometry args={[0.06, 0.06, floorHeight + 0.05, 10]} />
          <meshStandardMaterial {...stairMaterialProps} />
        </mesh>
      );
      for (let k = 0; k < Nw; k++) {
        const h = (N1 + k + 1) * riser;
        const frac = (k + 0.5) / Nw;
        const angle = frac * (Math.PI / 2);
        const rMid = w * 0.52;
        const sx = pivotX - dir * Math.cos(angle) * rMid;
        const sz = pivotZ + Math.sin(angle) * rMid;
        steps.push(
          <mesh key={`wd-${k}`} position={[sx, h / 2, sz]} rotation={[0, dir * angle, 0]}>
            <boxGeometry args={[w * 0.90, h, w * 0.34]} />
            <meshStandardMaterial {...stairMaterialProps} />
          </mesh>
        );
      }

      const f2Z = f1Run / 2 + w / 2;
      for (let i = 0; i < N2; i++) {
        const h = (N1 + Nw + i + 1) * riser;
        const cx = (dir * w / 2) + (dir * t2 / 2) + (dir * i * t2);
        steps.push(
          <mesh key={`f2-${i}`} position={[cx, h / 2, f2Z]}>
            <boxGeometry args={[t2, h, w]} />
            <meshStandardMaterial {...stairMaterialProps} />
          </mesh>
        );
      }
    } else if (type === 'spiral') {
      const R = getSpiralRadius(stair);
      const dirSign = turnDirection === 'left' ? -1 : 1;
      const chord = (2 * Math.PI * R * 0.52) / Math.max(8, N) * 1.25;
      steps.push(
        <mesh key="spiral-pole" position={[0, (floorHeight + 0.06) / 2, 0]}>
          <cylinderGeometry args={[0.09, 0.09, floorHeight + 0.06, 14]} />
          <meshStandardMaterial color={isOverlapping ? '#ef4444' : '#334155'} metalness={0.7} roughness={0.35} />
        </mesh>
      );
      for (let i = 0; i < N; i++) {
        const hTop = (i + 1) * riser;
        const theta = dirSign * (i / N) * Math.PI * 1.75;
        const cx = Math.cos(theta) * R * 0.52;
        const cz = Math.sin(theta) * R * 0.52;
        steps.push(
          <mesh key={`sp-${i}`} position={[cx, hTop - 0.03, cz]} rotation={[0, -theta, 0]}>
            <boxGeometry args={[R * 0.88, 0.06, chord]} />
            <meshStandardMaterial {...stairMaterialProps} />
          </mesh>
        );
      }
    }
    return steps;
  };

  return (
    <group
      position={[x, 0, y]}
      rotation={[0, rotRad, 0]}
      userData={{ kind: 'staircase', stairId: stair.id }}
      onClick={(e) => {
        e.stopPropagation();
        if (onClick) onClick(stair.id);
      }}
    >
      {renderSteps()}
      {/* Visual marker for extreme overhangs, or selection ring */}
      {isSelected && (
        <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[w * 1.5, d * 1.5]} />
          <meshBasicMaterial color="#22c55e" wireframe={true} />
        </mesh>
      )}
    </group>
  );
}

// ---------------------------------------------------------------------------
// FloorScene — renders a single complete floor (walls, rooms, furniture)
// ---------------------------------------------------------------------------
function FloorScene({
  floorId = null,
  walls = [],
  doors = [],
  windows = [],
  rooms = [],
  closedLoops = [],
  furniture = [],
  stairs = [],
  materials = {},
  selectedId,
  mode,
  snapRotation,
  isActive,             // whether this is the currently-edited floor
  baseY = 0,            // world Y offset for this floor
  floorHeight = 3,      // world Y offset for next floor relative to this one
  onWallClick,
  onDoorClick,
  onWindowClick,
  onRoomClick,
  onFurnClick,
  onFurnRotateStart,
  onSetFurnitureRotation,
  onCommitFurnitureRotation,
  overlappingFurnIds,
  invalidStairIds,
  unsupportedWallIds,
  globalMaterials,
  // Cantilever ceiling extensions: parts of upper-floor overhangs that need
  // a supporting slab rendered at this floor's ceiling height.
  // Each entry: { strips, wallHeight, roofColor, roofPreset, isExtreme }
  cantileverSlabs = [],
  ceilingHoles = [],
  floorHoles = [],
  // 3D Viewing Controls
  viewMode = 'normal',   // 'normal' | 'xray' | 'hidden'
  isAboveActive = false, // true when this floor is above the active floor (all-floors mode)
  hasFloorAbove = false, // true when there is a floor stacked above this one (all-floors mode)
}) {
  // Derived closed loops (computed externally and passed in)
  const loops = closedLoops || [];

  // Opacity modifier for background floors
  const dimOpacity = isActive ? 1 : 0.45;

  // ---------------------------------------------------------------------------
  // View-mode derived props — only affect the ACTIVE floor.
  // Inactive floors are always fully rendered (dimmed via dimOpacity).
  // ---------------------------------------------------------------------------
  const wallsHidden    = isActive && viewMode === 'hidden';
  const wallsXray      = isActive && viewMode === 'xray';
  const wallsWireframe = isActive && viewMode === 'wireframe';
  const roofsHidden    = isActive && (viewMode === 'xray' || viewMode === 'hidden' || viewMode === 'wireframe');
  const gablesHidden   = roofsHidden || hasFloorAbove;
  const wallOpacity    = wallsXray ? 0.28 : (wallsWireframe ? 0.35 : 1);
  const wallTransparent = wallsXray || wallsWireframe;

  // Floors above the active floor are fully hidden in xray/hidden/wireframe modes so they
  // don't block the camera's view down into the active floor's interior.
  const fullyHide = isAboveActive && viewMode !== 'normal';

  return (
    <group position={[0, baseY, 0]} visible={!fullyHide}>
      {/* Walls, Doors, Windows */}
      {/* visible=false removes these from raycasting so furniture clicks pass through in hidden mode */}
      <group visible={!wallsHidden}>
        {walls.map((wall) => {
          const wd = doors.filter((d) => d.wallId === wall.id);
          const ww = windows.filter((w) => w.wallId === wall.id);
          const isSel = isActive && wall.id === selectedId;
          const isUnsupported = isActive && unsupportedWallIds && unsupportedWallIds.has(wall.id);
          return (
            <Wall3D
              key={wall.id}
              floorId={floorId}
              wall={wall}
              wallDoors={wd}
              wallWindows={ww}
              isSelected={isSel}
              isUnsupported={isUnsupported}
              selectedId={isActive ? selectedId : null}
              globalMaterials={globalMaterials}
              wallOpacity={wallOpacity}
              wallTransparent={wallTransparent}
              wallWireframe={wallsWireframe}
              onWallClick={() => isActive && onWallClick && onWallClick(wall.id)}
              onDoorClick={(id) => onDoorClick && onDoorClick(id, floorId)}
              onWindowClick={(id) => onWindowClick && onWindowClick(id, floorId)}
            />
          );
        })}
      </group>

      {/* Floors & Roofs per closed loop */}
      {loops.map((loop) => {
        // ----------------------------------------------------------------
        // Robust room resolution — handles ID format mismatches between
        // template room IDs and the sorted-comma-joined IDs from findClosedLoops.
        // findClosedLoops encodes wall IDs in loop.id as a sorted comma-joined
        // string, e.g. "w-s1,w-s2,w-s3,w-s4". Templates may use different
        // formats like "room-w-s1-w-s2-w-s3-w-s4".
        // ----------------------------------------------------------------
        let room = rooms.find((r) => r.id === loop.id);

        if (!room) {
          // Derive the canonical wall ID set from the loop ID
          const loopWallSet = new Set(loop.id.split(','));

          room = rooms.find((r) => {
            // Normalise template room ID to a set of wall IDs.
            // Handles formats: "room-w1-w2-w3", "w1,w2,w3", or explicit r.wallIds
            let rWalls;
            if (r.wallIds && r.wallIds.length) {
              rWalls = r.wallIds;
            } else {
              // Strip leading "room-" prefix, then split on comma or hyphen
              const stripped = r.id.replace(/^room-/, '');
              // Prefer comma-split first; fall back to hyphen-split for IDs that
              // don't contain hyphens within individual wall IDs.
              rWalls = stripped.includes(',')
                ? stripped.split(',')
                : stripped.split('-').reduce((acc, seg, i, arr) => {
                    // Reconstruct hyphenated wall IDs like "w-s1", "pw-m2"
                    // by joining pairs that start with a single letter prefix.
                    if (i % 2 === 0 && arr[i + 1]) {
                      acc.push(`${seg}-${arr[i + 1]}`);
                    }
                    return acc;
                  }, []);
            }
            if (!rWalls.length) return false;
            const rWallSet = new Set(rWalls);
            // Match if either set is a subset of the other (handles sub-rooms)
            const allLoopInRoom = [...loopWallSet].every((w) => rWallSet.has(w));
            const allRoomInLoop = [...rWallSet].every((w) => loopWallSet.has(w));
            return allLoopInRoom || allRoomInLoop;
          });
        }

        room = room || {};
        const explicitRoof = room.roof;
        const isSel        = isActive && loop.id === selectedId;

        // ----------------------------------------------------------------
        // Determine effective roof configuration.
        // Guaranteed ceiling rule: if a floor above exists, we ALWAYS render
        // a flat slab ceiling — even when no explicit roof config is found.
        // ----------------------------------------------------------------
        let effectiveRoof;
        if (explicitRoof && explicitRoof.enabled) {
          // Explicit opt-in from Sidebar or template
          effectiveRoof = explicitRoof;
        } else if (hasFloorAbove) {
          // Structural guarantee: every room on an intermediate floor must
          // have a ceiling slab so the space above isn't open-sky.
          effectiveRoof = {
            enabled: true,
            type: 'flat',
            height: 0.18,
            color: globalMaterials?.roofColor ?? '#2A2E37',
            preset: globalMaterials?.roofPreset ?? 'plain',
          };
        } else {
          // No roof — only floor slab rendered (topmost open floors, terraces)
          effectiveRoof = null;
        }

        const roofColor  = effectiveRoof?.color  ?? globalMaterials?.roofColor;
        const roofPreset = effectiveRoof?.preset ?? globalMaterials?.roofPreset;

        return (
          <group key={`room-${loop.id}`}>
            <Floor3D
              loop={loop}
              isSelected={isSel}
              floorColor={room.floorColor}
              stairHoles={floorHoles}
              onClick={() => isActive && onRoomClick && onRoomClick(loop.id)}
            />
            {effectiveRoof && effectiveRoof.enabled && (
              effectiveRoof.type === 'gable' ? (
                <GableRoof3D
                  loop={loop}
                  wallHeight={floorHeight}
                  roofHeight={effectiveRoof.height || 1.5}
                  roofColor={roofColor}
                  roofPreset={roofPreset}
                  hidden={gablesHidden}
                />
              ) : (
                <FlatRoof3D
                  loop={loop}
                  wallHeight={floorHeight}
                  roofColor={roofColor}
                  roofPreset={roofPreset}
                  hidden={roofsHidden}
                  stairHoles={ceilingHoles}
                />
              )
            )}
          </group>
        );
      })}


      {/* Furniture items */}
      {furniture.map((item) => (
        <Furniture3D
          key={item.id}
          item={item}
          isSelected={isActive && item.id === selectedId}
          isOverlapping={isActive && overlappingFurnIds && overlappingFurnIds.has(item.id)}
          snapRotation={snapRotation}
          onClick={() => { if (isActive && mode === 'select') onFurnClick && onFurnClick(item.id); }}
          onRotateStart={isActive ? onFurnRotateStart : null}
          onRotate={isActive ? onSetFurnitureRotation : null}
          onRotateCommit={isActive ? onCommitFurnitureRotation : null}
        />
      ))}

      {/* Stair items */}
      {stairs.map((item) => (
        <Stair3D
          key={item.id}
          stair={item}
          floorHeight={floorHeight}
          isSelected={isActive && item.id === selectedId}
          isOverlapping={isActive && invalidStairIds && invalidStairIds.has(item.id)}
          onClick={() => { if (isActive && mode === 'select') onFurnClick && onFurnClick(item.id); }}
        />
      ))}

      {/* Cantilever ceiling extensions — rendered at this floor's ceiling Y.
          Generated automatically whenever the upper floor's walls change. */}
      {cantileverSlabs.map((slab, idx) => (
        <CantileverSlab3D
          key={`cantilever-${idx}`}
          strips={slab.strips}
          wallHeight={slab.wallHeight}
          roofColor={slab.roofColor}
          roofPreset={slab.roofPreset}
          isExtreme={slab.isExtreme}
          hidden={roofsHidden}
        />
      ))}
    </group>
  );
}

// ---------------------------------------------------------------------------
// CameraFocusHelper — lives inside the Canvas so it can call useThree/useFrame.
// The outer View3D overlay button writes to triggerRef.current() to start the
// smooth animated transition to frame the active floor.
// ---------------------------------------------------------------------------
function CameraFocusHelper({ triggerRef, activeFloorWalls, activeBaseY }) {
  const { camera } = useThree();

  // Animation state kept in a plain ref — no re-renders needed.
  const anim = useRef({
    active:    false,
    elapsed:   0,
    duration:  0.42,           // seconds — ~400 ms ease-out
    startPos:  new THREE.Vector3(),
    endPos:    new THREE.Vector3(),
    startLook: new THREE.Vector3(),
    endLook:   new THREE.Vector3(),
    controls:  null,           // populated from useFrame state
  });

  // Expose a stable trigger function via the ref so the overlay button can call
  // it without needing to be inside Canvas.
  // Accepts 'orbit' | 'top' | 'dollhouse' | { type: 'room', target }.
  triggerRef.current = useCallback((viewSpec) => {
    const a = anim.current;

    // Compute bounding box of the active floor walls in plan coordinates.
    let cx = 0, cz = 0, size = 6;
    const walls = activeFloorWalls || [];
    if (walls.length > 0) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const w of walls) {
        minX = Math.min(minX, w.start.x, w.end.x);
        maxX = Math.max(maxX, w.start.x, w.end.x);
        minZ = Math.min(minZ, w.start.y, w.end.y);
        maxZ = Math.max(maxZ, w.start.y, w.end.y);
      }
      cx = (minX + maxX) / 2;
      cz = (minZ + maxZ) / 2;
      size = Math.max(maxX - minX, maxZ - minZ, 4);
    }

    if (viewSpec && typeof viewSpec === 'object' && viewSpec.type === 'room' && viewSpec.target) {
      const [ox, oy, oz] = viewSpec.target.orbitPos;
      const [tx, ty, tz] = viewSpec.target.orbitTarget;
      a.endPos.set(ox, oy, oz);
      a.endLook.set(tx, ty, tz);
    } else if (viewSpec === 'top') {
      const dist = Math.max(size * 1.5, 14);
      a.endPos.set(cx, activeBaseY + dist, cz + 0.001);
      a.endLook.set(cx, activeBaseY, cz);
    } else if (viewSpec === 'dollhouse') {
      const dist = Math.max(size * 1.28, 10);
      a.endPos.set(cx + dist * 0.72, activeBaseY + dist * 1.05, cz + dist * 0.72);
      a.endLook.set(cx, activeBaseY + 1.0, cz);
    } else {
      // Default: angled isometric-ish view
      const dist = size * 1.15;
      a.endPos.set(cx + dist * 0.55, activeBaseY + dist * 0.85, cz + dist * 1.05);
      a.endLook.set(cx, activeBaseY + 1.4, cz);
    }

    // Snapshot where the camera is right now
    a.startPos.copy(camera.position);
    a.startLook.copy(
      a.controls?.target ?? new THREE.Vector3(cx, activeBaseY, cz)
    );

    a.elapsed = 0;
    a.active = true;
  }, [activeFloorWalls, activeBaseY, camera]);

  useFrame((state, delta) => {
    const a = anim.current;
    // Keep the controls ref up to date every frame (they mount after Canvas)
    a.controls = state.controls ?? a.controls;

    if (!a.active) return;

    a.elapsed += delta;
    const t = Math.min(a.elapsed / a.duration, 1);
    // Cubic ease-out: fast start, gentle finish
    const e = 1 - Math.pow(1 - t, 3);

    camera.position.lerpVectors(a.startPos, a.endPos, e);

    if (a.controls?.target) {
      a.controls.target.lerpVectors(a.startLook, a.endLook, e);
      a.controls.update();
    }

    if (t >= 1) a.active = false;
  });

  return null;
}

/**
 * Exposes synchronous WebGL PNG capture by rendering once immediately before readback.
 */
function SnapshotHelper({ snapshotRef }) {
  const { gl, scene, camera } = useThree();
  useEffect(() => {
    if (!snapshotRef) return undefined;
    snapshotRef.current = () => {
      gl.render(scene, camera);
      return gl.domElement.toDataURL('image/png');
    };
    return () => {
      snapshotRef.current = null;
    };
  }, [gl, scene, camera, snapshotRef]);
  return null;
}

/**
 * First-person eye-level walkthrough camera controller (`WASD`/Arrows + Drag Look + Touch Joysticks).
 * Enforces solid walls/windows/furniture and supports seamless staircase climbing across all floors.
 */
function WalkthroughControls({
  active,
  sceneRootRef = null,
  activeFloorLoops = [],
  roomTargets = [],
  activeWalls = [],
  activeBaseY = 0,
  walkCollider = null,
  virtualInputRef = null,
  walkCmdRef = null,
  onWalkHudChange,
}) {
  const { camera, gl } = useThree();
  const keysRef = useRef(new Set());
  const lookRef = useRef({ yaw: 0, pitch: -0.04, eyeOffset: 1.65 });
  const bodyRef = useRef({ footY: activeBaseY, smoothY: activeBaseY, floorIdx: 0 });
  const dragRef = useRef(null);
  const wasActiveRef = useRef(false);
  const hudSyncRef = useRef({ t: 0, floorIdx: -1, eye: -1, x: Infinity, z: Infinity, yaw: Infinity });
  const walkGoalRef = useRef({ active: false, x: 0, z: 0, stallSec: 0, elapsed: 0 });
  const raycasterRef = useRef(null);
  if (!raycasterRef.current) raycasterRef.current = new THREE.Raycaster();
  const latestRef = useRef({ sceneRootRef, walkCollider, activeBaseY, onWalkHudChange });

  useEffect(() => {
    latestRef.current = { sceneRootRef, walkCollider, activeBaseY, onWalkHudChange };
  }, [sceneRootRef, walkCollider, activeBaseY, onWalkHudChange]);

  useEffect(() => {
    if (!walkCmdRef) return undefined;
    walkCmdRef.current = {
      teleportTo(target) {
        if (!target) return;
        const eye = lookRef.current.eyeOffset;
        const targetFootY = target.baseY ?? latestRef.current.activeBaseY ?? 0;
        bodyRef.current.footY = targetFootY;
        bodyRef.current.smoothY = targetFootY;
        bodyRef.current.floorIdx = target.floorIdx ?? 0;
        camera.position.set(target.centerX, targetFootY + eye, target.centerZ);
        camera.rotation.order = 'YXZ';
        camera.rotation.set(lookRef.current.pitch, lookRef.current.yaw, 0);
        latestRef.current.onWalkHudChange?.({
          x: target.centerX,
          z: target.centerZ,
          yaw: lookRef.current.yaw,
          footY: targetFootY,
          floorIdx: bodyRef.current.floorIdx,
          eyeOffset: eye,
        });
      },
      lookDelta(dx, dy) {
        const nextYaw = lookRef.current.yaw - dx * 0.005;
        const nextPitch = Math.max(-1.25, Math.min(1.25, lookRef.current.pitch - dy * 0.005));
        lookRef.current.yaw = nextYaw;
        lookRef.current.pitch = nextPitch;
        camera.rotation.order = 'YXZ';
        camera.rotation.set(nextPitch, nextYaw, 0);
      },
      adjustEye(deltaY) {
        const nextEye = Math.max(0.75, Math.min(9.0, lookRef.current.eyeOffset + deltaY));
        lookRef.current.eyeOffset = nextEye;
        camera.position.y = bodyRef.current.smoothY + nextEye;
        latestRef.current.onWalkHudChange?.({
          x: camera.position.x,
          z: camera.position.z,
          yaw: lookRef.current.yaw,
          footY: bodyRef.current.footY,
          floorIdx: bodyRef.current.floorIdx,
          eyeOffset: nextEye,
        });
      },
    };
    return () => {
      walkCmdRef.current = null;
    };
  }, [walkCmdRef, camera]);

  useEffect(() => {
    if (!active) {
      wasActiveRef.current = false;
      keysRef.current.clear();
      dragRef.current = null;
      return undefined;
    }

    if (!wasActiveRef.current) {
      wasActiveRef.current = true;
      let sx = 0;
      let sz = 4;
      let spawnY = latestRef.current.activeBaseY ?? 0;
      let spawnFloorIdx = 0;
      const yaw = 0;

      const sameFloorTargets = roomTargets.filter((r) => Math.abs((r.baseY ?? 0) - spawnY) < 0.25);
      const pool = sameFloorTargets.length > 0 ? sameFloorTargets : roomTargets;
      if (pool.length > 0) {
        const largest = [...pool].sort((a, b) => (b.area || 0) - (a.area || 0))[0];
        if (largest) {
          sx = largest.centerX;
          sz = largest.centerZ;
          spawnY = largest.baseY ?? spawnY;
          spawnFloorIdx = largest.floorIdx ?? 0;
        }
      } else if (activeFloorLoops.length > 0) {
        const largest = [...activeFloorLoops].sort((a, b) => (b.area || 0) - (a.area || 0))[0];
        if (largest?.bounds) {
          sx = largest.bounds.centerX;
          sz = largest.bounds.centerY;
        }
      } else if (activeWalls.length > 0) {
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const w of activeWalls) {
          minX = Math.min(minX, w.start.x, w.end.x);
          maxX = Math.max(maxX, w.start.x, w.end.x);
          minZ = Math.min(minZ, w.start.y, w.end.y);
          maxZ = Math.max(maxZ, w.start.y, w.end.y);
        }
        sx = (minX + maxX) / 2;
        sz = (minZ + maxZ) / 2 + 4.5;
      }

      lookRef.current = { yaw, pitch: -0.04, eyeOffset: 1.65 };
      bodyRef.current = { footY: spawnY, smoothY: spawnY, floorIdx: spawnFloorIdx };
      camera.position.set(sx, spawnY + 1.65, sz);
      camera.rotation.order = 'YXZ';
      camera.rotation.set(-0.04, yaw, 0);
      latestRef.current.onWalkHudChange?.({
        x: sx,
        z: sz,
        yaw,
        footY: spawnY,
        floorIdx: spawnFloorIdx,
        eyeOffset: 1.65,
      });
    }

    const dom = gl.domElement;
    const tapDetector = createDoubleTapDetector();
    const onPointerDown = (e) => {
      tapDetector.onDown(e.clientX, e.clientY);
      dragRef.current = {
        x: e.clientX,
        y: e.clientY,
        yaw: lookRef.current.yaw,
        pitch: lookRef.current.pitch,
      };
    };
    const onPointerMove = (e) => {
      if (!dragRef.current) return;
      const dx = e.clientX - dragRef.current.x;
      const dy = e.clientY - dragRef.current.y;
      const nextYaw = dragRef.current.yaw - dx * 0.0045;
      const nextPitch = Math.max(-1.25, Math.min(1.25, dragRef.current.pitch - dy * 0.0045));
      lookRef.current.yaw = nextYaw;
      lookRef.current.pitch = nextPitch;
      camera.rotation.order = 'YXZ';
      camera.rotation.set(nextPitch, nextYaw, 0);
    };
    const onPointerUp = (e) => {
      dragRef.current = null;
      if (tapDetector.onUp(e.clientX, e.clientY, e.timeStamp || performance.now())) {
        const goal = pickWalkGoalFromPointer({
          clientX: e.clientX,
          clientY: e.clientY,
          domElement: dom,
          camera,
          raycaster: raycasterRef.current,
          sceneRoot: latestRef.current.sceneRootRef?.current,
          playerX: camera.position.x,
          playerZ: camera.position.z,
        });
        if (goal) {
          walkGoalRef.current = { active: true, x: goal.x, z: goal.z, stallSec: 0, elapsed: 0 };
        }
      }
    };
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      keysRef.current.add(e.key.toLowerCase());
    };
    const onKeyUp = (e) => {
      keysRef.current.delete(e.key.toLowerCase());
    };

    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      tapDetector.reset();
      walkGoalRef.current.active = false;
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [active, activeFloorLoops, roomTargets, activeWalls, camera, gl]);

  useFrame((_, delta) => {
    if (!active) return;
    const dt = Math.min(delta, 0.05);
    const keys = keysRef.current;
    const vInput = virtualInputRef?.current;
    const hasStick = Boolean(vInput && (Math.abs(vInput.moveX) > 0.02 || Math.abs(vInput.moveY) > 0.02));
    const body = bodyRef.current;
    const goal = walkGoalRef.current;

    if (keys.size > 0 || hasStick) {
      goal.active = false;
      const speed = keys.has('shift') ? 5.2 : 2.6;
      let keyMoveX = 0;
      let keyMoveY = 0;
      if (keys.has('w') || keys.has('arrowup')) keyMoveY += 1;
      if (keys.has('s') || keys.has('arrowdown')) keyMoveY -= 1;
      if (keys.has('d') || keys.has('arrowright')) keyMoveX += 1;
      if (keys.has('a') || keys.has('arrowleft')) keyMoveX -= 1;

      const combinedX = Math.max(-1, Math.min(1, keyMoveX + (vInput?.moveX || 0)));
      const combinedY = Math.max(-1, Math.min(1, keyMoveY + (vInput?.moveY || 0)));

      const { dx, dz } = computeWalkMotion({
        yaw: lookRef.current.yaw,
        moveX: combinedX,
        moveY: combinedY,
        deltaSec: dt,
        speedMps: speed,
      });

      if (dx !== 0 || dz !== 0) {
        const resolved = resolveWalkStep({
          collider: latestRef.current.walkCollider,
          x: camera.position.x,
          z: camera.position.z,
          footY: body.footY,
          targetX: camera.position.x + dx,
          targetZ: camera.position.z + dz,
          deltaSec: dt,
        });
        camera.position.x = resolved.x;
        camera.position.z = resolved.z;
        body.footY = resolved.footY;
        body.floorIdx = resolved.floorIdx;
      }

      let dy = 0;
      if (keys.has('e')) dy += 1.6 * dt;
      if (keys.has('q')) dy -= 1.6 * dt;
      if (dy !== 0) {
        lookRef.current.eyeOffset = Math.max(0.75, Math.min(9.0, lookRef.current.eyeOffset + dy));
      }
    } else if (goal.active) {
      goal.elapsed += dt;
      const gx = goal.x - camera.position.x;
      const gz = goal.z - camera.position.z;
      const dist = Math.hypot(gx, gz);
      if (dist <= 0.25 || goal.elapsed > 7.5) {
        goal.active = false;
      } else {
        const travel = Math.min(dist, 2.9 * dt);
        const resolved = resolveWalkStep({
          collider: latestRef.current.walkCollider,
          x: camera.position.x,
          z: camera.position.z,
          footY: body.footY,
          targetX: camera.position.x + (gx / dist) * travel,
          targetZ: camera.position.z + (gz / dist) * travel,
          deltaSec: dt,
        });
        const moved = Math.hypot(resolved.x - camera.position.x, resolved.z - camera.position.z);
        camera.position.x = resolved.x;
        camera.position.z = resolved.z;
        body.footY = resolved.footY;
        body.floorIdx = resolved.floorIdx;
        if (moved < 0.005) {
          goal.stallSec += dt;
          if (goal.stallSec > 0.35) goal.active = false;
        } else {
          goal.stallSec = 0;
        }
      }
    }

    body.smoothY += (body.footY - body.smoothY) * (1 - Math.exp(-16 * dt));
    camera.position.y = body.smoothY + lookRef.current.eyeOffset;

    hudSyncRef.current.t += dt;
    if (hudSyncRef.current.t >= 0.06) {
      const movedEnough =
        hudSyncRef.current.floorIdx !== body.floorIdx ||
        Math.abs(hudSyncRef.current.eye - lookRef.current.eyeOffset) > 0.04 ||
        Math.hypot(hudSyncRef.current.x - camera.position.x, hudSyncRef.current.z - camera.position.z) > 0.03 ||
        Math.abs(hudSyncRef.current.yaw - lookRef.current.yaw) > 0.02;
      if (movedEnough) {
        hudSyncRef.current = {
          t: 0,
          floorIdx: body.floorIdx,
          eye: lookRef.current.eyeOffset,
          x: camera.position.x,
          z: camera.position.z,
          yaw: lookRef.current.yaw,
        };
        latestRef.current.onWalkHudChange?.({
          x: camera.position.x,
          z: camera.position.z,
          yaw: lookRef.current.yaw,
          footY: body.footY,
          floorIdx: body.floorIdx,
          eyeOffset: lookRef.current.eyeOffset,
        });
      } else {
        hudSyncRef.current.t = 0;
      }
    }
  });

  return null;
}

/**
 * Subtle floor teleport ring pads displayed only during Phone Stereo VR for hands-free gaze hopping.
 */
function VrTeleportBeacons({ visible, roomTargets = [], activeFloorIdx = 0 }) {
  if (!visible || !roomTargets || roomTargets.length < 2) return null;
  return (
    <group name="vr-teleport-beacons">
      {roomTargets.map((room) => {
        const sameFloor = room.floorIdx === activeFloorIdx;
        return (
          <group
            key={room.id}
            position={[room.centerX, (room.baseY ?? 0) + 0.025, room.centerZ]}
            userData={{ kind: 'vr-beacon', target: room }}
          >
            {/* Invisible generous hit cylinder so gaze ray hits reliably without clutter */}
            <mesh position={[0, 0.35, 0]}>
              <cylinderGeometry args={[0.52, 0.52, 0.7, 16]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.32, 0.48, 28]} />
              <meshBasicMaterial
                color={sameFloor ? '#2dd4bf' : '#38bdf8'}
                transparent
                opacity={0.78}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.24, 24]} />
              <meshBasicMaterial
                color="#0d9488"
                transparent
                opacity={0.28}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

// ---------------------------------------------------------------------------
// View3D — top-level 3D scene
// ---------------------------------------------------------------------------

const GLOBAL_DEFAULTS = {
  wallColor: '#d6c2a1',
  wallPreset: 'plain',
  doorFrameColor: '#4b2e1e',
  doorPanelColor: '#8b5a2b',
  windowFrameColor: '#eeeeee',
  windowGlassColor: '#78c7e8',
  roofColor: '#555555',
  roofPreset: 'plain',
};

export default function View3D({
  // Active floor data (always provided)
  walls = [],
  doors = [],
  windows = [],
  rooms = [],
  closedLoops = [],
  materials: materialsProp = {},
  furniture = [],
  stairs = [],
  invalidStairIds = new Set(),
  overlappingFurnIds = new Set(),
  unsupportedWallIds = new Set(),
  // Multi-floor props
  allFloors = [],
  activeFloorId,
  floorBaseYs = [],
  showAllFloors = false,
  // UI
  selectedId,
  mode,
  snapRotation = true,
  onSelect,
  onToggleDoor,
  onToggleWindow,
  // Furniture rotate handle — three-phase
  onFurnRotateStart,
  onSetFurnitureRotation,
  onCommitFurnitureRotation,
  snapshotRef = null,
  onTakeSnapshot = null,
  onExportUsdz = null,
  walkMode = false,
  onWalkModeChange = null,
  theme = 'dark',
}) {
  const isLight = theme === 'light';
  // Merge with defaults for backward compatibility
  const globalMaterials = { ...GLOBAL_DEFAULTS, ...materialsProp };

  // ---------------------------------------------------------------------------
  // 3D Viewing Controls — display-only state, never written to design JSON.
  // ---------------------------------------------------------------------------
  const [viewMode, setViewMode] = useState('normal'); // 'normal' | 'xray' | 'wireframe'
  const [localWalkMode, setLocalWalkMode] = useState(false);
  const [walkHud, setWalkHud] = useState({ x: 0, z: 4, yaw: 0, footY: 0, floorIdx: 0, eyeOffset: 1.65 });
  const [activePopover, setActivePopover] = useState(null); // null | 'sun' | 'cut' | 'rooms' | 'xr'
  const [sunConfig, setSunConfig] = useState(DEFAULT_SUN_CONFIG);
  const [sectionCutEnabled, setSectionCutEnabled] = useState(false);
  const [sectionCutHeight, setSectionCutHeight] = useState(1.2);
  const [touchPadsEnabled, setTouchPadsEnabled] = useState(() => detectStaticXrHints().isTouchDevice);
  const [phoneVrActive, setPhoneVrActive] = useState(false);
  const [phoneVrAutoWalk, setPhoneVrAutoWalk] = useState(false);
  const [stepSensorEnabled, setStepSensorEnabled] = useState(true);
  const [phoneVrHud, setPhoneVrHud] = useState({
    footY: 0,
    floorIdx: 0,
    stepCount: 0,
    hasGyro: false,
    gazeProgress: 0,
    gazeLabel: '',
  });
  const [xrSupport, setXrSupport] = useState(() => ({
    ...detectStaticXrHints(),
    vrSupported: false,
    arSupported: false,
  }));
  const [xrState, setXrState] = useState({
    active: false,
    mode: null,
    arPlaced: false,
    hasHit: false,
    arScalePct: 100,
  });
  const [xrError, setXrError] = useState('');
  const [arScaleMode, setArScaleMode] = useState('tabletop');
  const [usdzExporting, setUsdzExporting] = useState(false);

  const studioContainerRef = useRef(null);
  const focusTriggerRef = useRef(null);
  const localSnapshotRef = useRef(null);
  const effectiveSnapshotRef = snapshotRef || localSnapshotRef;
  const sceneRootRef = useRef(null);
  const xrApiRef = useRef(null);
  const arDomOverlayRef = useRef(null);
  const virtualInputRef = useRef({ moveX: 0, moveY: 0 });
  const walkCmdRef = useRef(null);
  const holdWalkRef = useRef({ active: false });
  const phoneVrCmdRef = useRef(null);

  const isWalkActive = onWalkModeChange ? walkMode : localWalkMode;
  const setWalkActive = useCallback((nextVal) => {
    if (onWalkModeChange) onWalkModeChange(nextVal);
    else setLocalWalkMode(nextVal);
  }, [onWalkModeChange]);

  const effectiveShowAllFloors = Boolean(showAllFloors || isWalkActive || xrState.active || phoneVrActive) && allFloors.length > 0;

  const togglePopover = useCallback((panel) => {
    setXrError('');
    setActivePopover((prev) => (prev === panel ? null : panel));
  }, []);

  useEffect(() => {
    let alive = true;
    checkXrSupport().then((caps) => {
      if (alive) setXrSupport(caps);
    });
    return () => { alive = false; };
  }, []);

  const sunLighting = useMemo(
    () => computeSunLighting({ ...sunConfig, theme }),
    [sunConfig, theme]
  );

  // Determine which floor index is active (for isAboveActive / activeBaseY)
  const activeFloorIdx = allFloors.findIndex((f) => f.id === activeFloorId);
  const activeBaseY = effectiveShowAllFloors ? (floorBaseYs[activeFloorIdx] ?? 0) : 0;
  const activeWalls = effectiveShowAllFloors
    ? (allFloors[activeFloorIdx]?.walls || walls)
    : walls;

  const floorLabels = useMemo(
    () => allFloors.map((f, idx) => f.label || (idx === 0 ? 'Ground Floor' : `${idx}F`)),
    [allFloors]
  );

  const floorHeights = useMemo(() => {
    return allFloors.map((f, idx) => {
      if (idx + 1 < allFloors.length) {
        return (floorBaseYs[idx + 1] ?? 0) - (floorBaseYs[idx] ?? 0);
      }
      return f.walls?.length > 0 ? Math.max(...f.walls.map(w => w.height ?? 3)) : 3;
    });
  }, [allFloors, floorBaseYs]);

  const activeFloorHeight = floorHeights[activeFloorIdx] ?? 3;

  const buildingBounds = useMemo(
    () => computeBuildingBounds({ allFloors, activeFloorId, floorBaseYs, showAllFloors: effectiveShowAllFloors, walls }),
    [allFloors, activeFloorId, floorBaseYs, effectiveShowAllFloors, walls]
  );

  const roomTargets = useMemo(
    () => (
      effectiveShowAllFloors
        ? buildAllFloorRoomTargets({ allFloors, floorBaseYs, singleFloorData: { closedLoops, rooms } })
        : buildRoomCameraTargets({ closedLoops, rooms, activeBaseY })
    ),
    [effectiveShowAllFloors, allFloors, floorBaseYs, closedLoops, rooms, activeBaseY]
  );

  const defaultWalkSpawn = useMemo(() => {
    const activeFloorRooms = roomTargets.filter((r) => Math.abs((r.baseY ?? 0) - activeBaseY) < 0.25);
    const pool = activeFloorRooms.length > 0 ? activeFloorRooms : roomTargets;
    if (pool.length > 0) {
      const largest = [...pool].sort((a, b) => (b.area || 0) - (a.area || 0))[0];
      return { x: largest.centerX, z: largest.centerZ };
    }
    return { x: buildingBounds.centerX, z: buildingBounds.centerZ + 4 };
  }, [roomTargets, activeBaseY, buildingBounds]);

  const handleViewportExportUsdz = useCallback(async ({ quickLook = false } = {}) => {
    if (usdzExporting) return;
    setUsdzExporting(true);
    setXrError('');
    try {
      if (onExportUsdz) {
        await onExportUsdz({ quickLook });
      } else {
        const fallbackDesign = {
          floors: allFloors.length > 0
            ? allFloors
            : [{ id: activeFloorId || 'floor-1', walls, doors, windows, rooms, materials: materialsProp, furniture, stairs }],
        };
        const { exportUsdz } = await import('../utils/exportUsdz');
        await exportUsdz(fallbackDesign, null, { quickLook });
      }
    } catch (err) {
      setXrError(err?.message || 'Unable to generate USDZ AR file.');
    } finally {
      setUsdzExporting(false);
    }
  }, [usdzExporting, onExportUsdz, allFloors, activeFloorId, walls, doors, windows, rooms, materialsProp, furniture, stairs]);

  const handleTeleportToRoom = useCallback((target) => {
    if (!target) return;
    if (phoneVrActive) {
      phoneVrCmdRef.current?.teleportTo(target);
      return;
    }
    if (xrState.active && xrState.mode === 'vr') {
      xrApiRef.current?.teleportVrToRoom(target);
      return;
    }
    if (!isWalkActive) {
      setWalkActive(true);
      setTimeout(() => walkCmdRef.current?.teleportTo(target), 60);
    } else {
      walkCmdRef.current?.teleportTo(target);
    }
  }, [phoneVrActive, xrState, isWalkActive, setWalkActive]);

  const handleStartPhoneVr = useCallback(async () => {
    setXrError('');
    // iOS 13+ requires sensor permissions inside the user tap gesture
    try {
      if (typeof window !== 'undefined') {
        if (typeof window.DeviceOrientationEvent?.requestPermission === 'function') {
          await window.DeviceOrientationEvent.requestPermission();
        }
        if (typeof window.DeviceMotionEvent?.requestPermission === 'function') {
          await window.DeviceMotionEvent.requestPermission();
        }
      }
    } catch {
      // Fall back smoothly if permission dismissed (drag/auto-walk still works)
    }

    if (isWalkActive) setWalkActive(false);
    if (xrState.active) await xrApiRef.current?.endSession();
    setActivePopover(null);
    setPhoneVrAutoWalk(false);
    holdWalkRef.current.active = false;
    setPhoneVrActive(true);

    try {
      const targetEl = studioContainerRef.current || document.documentElement;
      if (targetEl?.requestFullscreen && !document.fullscreenElement) {
        await targetEl.requestFullscreen();
      }
    } catch { /* iOS Safari blocks JS fullscreen */ }
    try {
      if (window.screen?.orientation?.lock) {
        await window.screen.orientation.lock('landscape');
      }
    } catch { /* Ignore orientation lock rejection */ }
  }, [isWalkActive, setWalkActive, xrState.active]);

  const handleExitPhoneVr = useCallback(() => {
    setPhoneVrActive(false);
    setPhoneVrAutoWalk(false);
    holdWalkRef.current.active = false;
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen?.();
      }
    } catch { /* noop */ }
    try {
      window.screen?.orientation?.unlock?.();
    } catch { /* noop */ }
  }, []);

  const handleFocusRoomOrbit = useCallback((target) => {
    if (phoneVrActive) handleExitPhoneVr();
    if (isWalkActive) setWalkActive(false);
    focusTriggerRef.current?.({ type: 'room', target });
  }, [phoneVrActive, handleExitPhoneVr, isWalkActive, setWalkActive]);

  // Pre-compute closed loops for all floors when showing all
  const allFloorLoops = useMemo(() => {
    if (!effectiveShowAllFloors) return [];
    return allFloors.map((floor) => floorRoomLoops(floor));
  }, [effectiveShowAllFloors, allFloors]);

  // ---------------------------------------------------------------------------
  // Cantilever slab data — keyed by lower-floor index.
  //
  // For each adjacent floor pair (lowerIdx, upperIdx=lowerIdx+1) we find which
  // upper closed loops overhang the lower floor's ceiling polygon, compute the
  // difference strips via computePolygonOverhang(), and package material/height
  // info so FloorScene can render the extending slab without extra props.
  //
  // Re-runs automatically whenever allFloors changes (i.e. any wall edit on any
  // floor), fulfilling the "live update" requirement.
  // ---------------------------------------------------------------------------
  const cantileverSlabsByFloor = useMemo(() => {
    if (!effectiveShowAllFloors || allFloors.length < 2) return {};

    // Compute loops for every floor (self-contained so this memo is independent)
    const loopsPerFloor = allFloors.map((f) => floorRoomLoops(f));
    const result = {};

    for (let upperIdx = 1; upperIdx < allFloors.length; upperIdx++) {
      const lowerIdx   = upperIdx - 1;
      const upperLoops = loopsPerFloor[upperIdx] || [];
      const lowerLoops = loopsPerFloor[lowerIdx] || [];

      // Need both floors to have closed structures for an overhang to exist
      if (!upperLoops.length || !lowerLoops.length) continue;

      const slabs = [];

      for (const upperLoop of upperLoops) {
        // Overhang strips: parts of this upper loop outside all lower ceilings
        const strips = computePolygonOverhang(upperLoop.points, lowerLoops);
        if (!strips.length) continue; // fully within lower ceiling — nothing to extend

        // Support fraction: how much of the upper area is actually over the lower ceiling.
        // < 30% → extreme overhang → show red 3D warning in addition to 2D orange dashes.
        const supportFraction = computeSupportFraction(upperLoop.points, lowerLoops);
        const isExtreme = supportFraction < 0.30;

        // Ceiling height for the lower floor (matches getFloorBaseY logic)
        const lowerWalls  = allFloors[lowerIdx].walls || [];
        const wallHeight  = lowerWalls.length > 0
          ? Math.max(...lowerWalls.map((w) => w.height ?? 3))
          : 3;

        // Material: use the lower floor's roof colour/preset so the slab looks
        // like a seamless extension of the existing ceiling.
        const lowerMats = { ...GLOBAL_DEFAULTS, ...(allFloors[lowerIdx].materials || {}) };

        slabs.push({
          strips,
          isExtreme,
          wallHeight,
          roofColor:  lowerMats.roofColor,
          roofPreset: lowerMats.roofPreset,
        });
      }

      if (slabs.length) result[lowerIdx] = slabs;
    }

    return result;
  }, [effectiveShowAllFloors, allFloors]);

  const walkColliderFloors = useMemo(
    () => (
      allFloors.length > 0
        ? allFloors
        : [{ id: activeFloorId || 'floor-1', walls, doors, windows, rooms, furniture, stairs }]
    ),
    [allFloors, activeFloorId, walls, doors, windows, rooms, furniture, stairs]
  );

  const walkColliderBaseYs = useMemo(
    () => (allFloors.length > 0 && floorBaseYs.length === allFloors.length ? floorBaseYs : [0]),
    [allFloors, floorBaseYs]
  );

  const walkCollider = useMemo(
    () => buildWalkCollider({ floors: walkColliderFloors, floorBaseYs: walkColliderBaseYs, cantileverSlabsByFloor }),
    [walkColliderFloors, walkColliderBaseYs, cantileverSlabsByFloor]
  );

  const stairHolesByFloor = useMemo(() => {
    const ceilingHoles = {}; 
    const floorHoles = {};
    
    if (effectiveShowAllFloors) {
      for (let i = 0; i < allFloors.length; i++) {
        const floorStairs = allFloors[i].stairs || [];
        const outlines = [];
        for (const s of floorStairs) {
          const outline = getStairOutline(s);
          if (outline.length >= 3) outlines.push(outline);
        }
        if (outlines.length > 0) {
          ceilingHoles[i] = outlines;
          if (i + 1 < allFloors.length) {
            floorHoles[i + 1] = outlines;
          }
        }
      }
    } else {
      const outlines = [];
      for (const s of (stairs || [])) {
        const outline = getStairOutline(s);
        if (outline.length >= 3) outlines.push(outline);
      }
      ceilingHoles[0] = outlines;
      
      const activeIdx = allFloors.findIndex((f) => f.id === activeFloorId);
      if (activeIdx > 0 && allFloors[activeIdx - 1]) {
        const belowStairs = allFloors[activeIdx - 1].stairs || [];
        const lowerOutlines = [];
        for (const s of belowStairs) {
          const outline = getStairOutline(s);
          if (outline.length >= 3) lowerOutlines.push(outline);
        }
        floorHoles[0] = lowerOutlines;
      }
    }
    
    return { ceilingHoles, floorHoles };
  }, [effectiveShowAllFloors, allFloors, stairs, activeFloorId]);

  function handleRoomClick(roomId) {
    if (mode === 'select') onSelect && onSelect(roomId);
  }

  function handleWallClick(wallId) {
    if (mode === 'select') onSelect && onSelect(wallId);
  }

  function handleDoorClick(doorId, floorId) {
    onToggleDoor && onToggleDoor(doorId, floorId);
    if (mode === 'select' && !isWalkActive && !phoneVrActive && (!floorId || floorId === activeFloorId)) {
      onSelect && onSelect(doorId);
    }
  }

  function handleWindowClick(windowId, floorId) {
    onToggleWindow && onToggleWindow(windowId, floorId);
    if (mode === 'select' && !isWalkActive && !phoneVrActive && (!floorId || floorId === activeFloorId)) {
      onSelect && onSelect(windowId);
    }
  }

  const handleVrGazeAction = useCallback((action) => {
    if (!action) return;
    if (action.kind === 'door' && action.doorId) {
      onToggleDoor && onToggleDoor(action.doorId, action.floorId ?? null);
    } else if (action.kind === 'window' && action.windowId) {
      onToggleWindow && onToggleWindow(action.windowId, action.floorId ?? null);
    }
  }, [onToggleDoor, onToggleWindow]);

  return (
    <div ref={studioContainerRef} className="view3d-stage" style={{ width: '100%', height: '100%', position: 'relative' }}>

      {/* ---- 3D Viewing Controls overlay (Atelier CAD Pill) ---- */}
      {!phoneVrActive && (
      <div className="view3d-overlay">
        {/* Segmented 3D Mode Switch */}
        <div className="view3d-seg-control" role="toolbar" aria-label="3D View Mode">
          <button
            type="button"
            className={`view3d-seg-btn${viewMode === 'normal' ? ' active' : ''}`}
            onClick={() => setViewMode('normal')}
            title="Normal View — opaque surfaces & roofs"
          >
            <Eye size={12} aria-hidden="true" />
            <span>Shaded</span>
          </button>
          <button
            type="button"
            className={`view3d-seg-btn${viewMode === 'xray' ? ' active' : ''}`}
            onClick={() => setViewMode('xray')}
            title="X-Ray — translucent walls, exposed interior"
          >
            <Scan size={12} aria-hidden="true" />
            <span>X-Ray</span>
          </button>
          <button
            type="button"
            className={`view3d-seg-btn${viewMode === 'wireframe' ? ' active' : ''}`}
            onClick={() => setViewMode('wireframe')}
            title="Wireframe — structural outlines"
          >
            <Grid3x3 size={12} aria-hidden="true" />
            <span>Wire</span>
          </button>
          <button
            type="button"
            className={`view3d-seg-btn${(activePopover === 'cut' || sectionCutEnabled) ? ' active' : ''}`}
            onClick={() => togglePopover('cut')}
            aria-expanded={activePopover === 'cut'}
            title="Horizontal 3D Section Cutaway"
          >
            <Scissors size={12} aria-hidden="true" />
            <span>Cut</span>
          </button>
        </div>

        <div className="view3d-divider" />

        {/* Floating Camera Presets, Walk, Sun, AR/VR Studio & Snapshot */}
        <div className="view3d-camera-group">
          <button
            type="button"
            className="view3d-tool-btn"
            onClick={() => {
              if (isWalkActive) setWalkActive(false);
              focusTriggerRef.current?.('orbit');
            }}
            title="Reset Orbit — perspective framing of active floor"
          >
            <RotateCcw size={12} aria-hidden="true" />
            <span>Orbit</span>
          </button>
          <button
            type="button"
            className="view3d-tool-btn"
            onClick={() => {
              if (isWalkActive) setWalkActive(false);
              focusTriggerRef.current?.('top');
            }}
            title="Top-Down — look directly down from above"
          >
            <ArrowDownToLine size={12} aria-hidden="true" />
            <span>Top</span>
          </button>
          <button
            type="button"
            className={`view3d-tool-btn${activePopover === 'rooms' ? ' active' : ''}`}
            onClick={() => togglePopover('rooms')}
            aria-expanded={activePopover === 'rooms'}
            title="Dollhouse View & Per-Room Camera Jumps"
          >
            <Compass size={12} aria-hidden="true" />
            <span>Rooms</span>
          </button>
          <button
            type="button"
            className={`view3d-tool-btn${isWalkActive ? ' active' : ''}`}
            onClick={() => setWalkActive(!isWalkActive)}
            aria-pressed={isWalkActive}
            title="First-Person Walkthrough (WASD + Touch + Room Teleport)"
          >
            <Footprints size={12} aria-hidden="true" />
            <span>Walk</span>
          </button>
          <button
            type="button"
            className={`view3d-tool-btn${(activePopover === 'sun' || sunConfig.enabled) ? ' active' : ''}`}
            onClick={() => togglePopover('sun')}
            aria-expanded={activePopover === 'sun'}
            title="Solar Time-of-Day & Shadow Study"
          >
            <Sun size={12} aria-hidden="true" />
            <span>Sun</span>
          </button>
          <button
            type="button"
            className={`view3d-tool-btn view3d-xr-launch${(activePopover === 'xr' || xrState.active) ? ' active' : ''}`}
            onClick={() => togglePopover('xr')}
            aria-expanded={activePopover === 'xr'}
            title="True AR / VR Mode — WebXR Headset VR, Mobile Camera AR, & iOS AR Quick Look (.USDZ)"
          >
            <Glasses size={12} aria-hidden="true" />
            <span>AR / VR</span>
          </button>
          <button
            type="button"
            className="view3d-tool-btn"
            onClick={() => {
              if (onTakeSnapshot) {
                onTakeSnapshot();
              } else {
                const url = effectiveSnapshotRef.current?.();
                if (url) {
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'envisioner-3d-snapshot.png';
                  a.click();
                }
              }
            }}
            title="Download 3D Viewport Snapshot (.PNG)"
            aria-label="Download 3D Snapshot PNG"
          >
            <Camera size={12} aria-hidden="true" />
            <span>Snap</span>
          </button>
        </div>
      </div>
      )}

      {/* Collapsible Sun Time-of-Day & Azimuth Popover */}
      {activePopover === 'sun' && (
        <div className="view3d-sun-popover" role="region" aria-label="Sun and shadow controls">
          <div className="view3d-sun-head">
            <span className="view3d-sun-title">
              <Sun size={13} aria-hidden="true" />
              <span>Solar &amp; Shadow Study</span>
            </span>
            <button
              type="button"
              className="view3d-sun-close"
              onClick={() => setActivePopover(null)}
              aria-label="Close solar controls"
            >
              <X size={13} />
            </button>
          </div>

          <div className="view3d-sun-presets">
            {SUN_PRESETS.map((preset) => {
              const isPresetActive =
                sunConfig.enabled &&
                Math.abs(sunConfig.hour - preset.hour) < 0.3 &&
                Math.abs(sunConfig.azimuthDeg - preset.azimuthDeg) < 10;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`view3d-sun-chip${isPresetActive ? ' active' : ''}`}
                  onClick={() =>
                    setSunConfig({ enabled: true, hour: preset.hour, azimuthDeg: preset.azimuthDeg })
                  }
                >
                  {preset.label}
                </button>
              );
            })}
            <button
              type="button"
              className={`view3d-sun-chip${!sunConfig.enabled ? ' active' : ''}`}
              onClick={() => setSunConfig(DEFAULT_SUN_CONFIG)}
            >
              Studio
            </button>
          </div>

          <div className="view3d-sun-sliders">
            <label className="view3d-sun-row">
              <div className="view3d-sun-label">
                <span>Time of Day</span>
                <strong>{formatSolarTime(sunConfig.hour)} · {sunLighting.elevationDeg}° elev</strong>
              </div>
              <input
                type="range"
                min="5.5"
                max="21.5"
                step="0.25"
                value={sunConfig.hour}
                onChange={(e) =>
                  setSunConfig((prev) => ({ ...prev, enabled: true, hour: parseFloat(e.target.value) }))
                }
                className="form-slider"
                style={{ '--range-pct': `${((sunConfig.hour - 5.5) / 16) * 100}%` }}
              />
            </label>

            <label className="view3d-sun-row">
              <div className="view3d-sun-label">
                <span>Sun Azimuth</span>
                <strong>{Math.round(sunConfig.azimuthDeg)}°</strong>
              </div>
              <input
                type="range"
                min="0"
                max="360"
                step="5"
                value={sunConfig.azimuthDeg}
                onChange={(e) =>
                  setSunConfig((prev) => ({ ...prev, enabled: true, azimuthDeg: parseFloat(e.target.value) }))
                }
                className="form-slider"
                style={{ '--range-pct': `${(sunConfig.azimuthDeg / 360) * 100}%` }}
              />
            </label>
          </div>
        </div>
      )}

      {/* Collapsible 3D Section Cutaway Popover */}
      {activePopover === 'cut' && (
        <SectionCutPopover
          enabled={sectionCutEnabled}
          cutHeight={sectionCutHeight}
          maxHeight={buildingBounds.maxHeight}
          activeBaseY={activeBaseY}
          onToggle={setSectionCutEnabled}
          onChangeHeight={setSectionCutHeight}
          onClose={() => setActivePopover(null)}
        />
      )}

      {/* Collapsible Room Camera Presets & Dollhouse Popover */}
      {activePopover === 'rooms' && (
        <RoomPresetsPopover
          roomTargets={roomTargets}
          onFocusDollhouse={() => {
            if (isWalkActive) setWalkActive(false);
            focusTriggerRef.current?.('dollhouse');
          }}
          onFocusRoomOrbit={handleFocusRoomOrbit}
          onTeleportRoomWalk={handleTeleportToRoom}
          onClose={() => setActivePopover(null)}
        />
      )}

      {/* Collapsible AR / VR Studio Popover */}
      {activePopover === 'xr' && !phoneVrActive && (
        <XrStudioPopover
          xrSupport={xrSupport}
          arScaleMode={arScaleMode}
          onChangeArScaleMode={setArScaleMode}
          isWalkActive={isWalkActive}
          phoneVrActive={phoneVrActive}
          touchPadsEnabled={touchPadsEnabled}
          onToggleTouchPads={setTouchPadsEnabled}
          stepSensorEnabled={stepSensorEnabled}
          onToggleStepSensor={setStepSensorEnabled}
          onStartVr={() => xrApiRef.current?.startSession('immersive-vr')}
          onStartPhoneVr={handleStartPhoneVr}
          onStartAr={() => xrApiRef.current?.startSession('immersive-ar')}
          onStartDesktopWalk={() => {
            setWalkActive(!isWalkActive);
            setActivePopover(null);
          }}
          onExportUsdz={handleViewportExportUsdz}
          usdzExporting={usdzExporting}
          xrError={xrError}
          onClose={() => setActivePopover(null)}
        />
      )}

      {/* Live WebXR AR DOM Overlay */}
      <ArSessionOverlay
        overlayRef={arDomOverlayRef}
        xrState={xrState}
        arScaleMode={arScaleMode}
        onChangeArScaleMode={setArScaleMode}
        onPlaceHere={() => xrApiRef.current?.placeAtCurrentHit()}
        onResetPlacement={() => xrApiRef.current?.resetArPlacement()}
        onRotateAr={(dYaw) => xrApiRef.current?.rotateAr(dYaw)}
        onScaleAr={(mult) => xrApiRef.current?.scaleArBy(mult)}
        onResetArAdjust={() => xrApiRef.current?.resetArAdjustments()}
        onExitAr={() => xrApiRef.current?.endSession()}
      />

      {/* Live Phone-in-Box Stereo Cardboard VR Overlay */}
      <PhoneVrOverlay
        visible={phoneVrActive}
        hudState={phoneVrHud}
        autoWalk={phoneVrAutoWalk}
        stepSensorEnabled={stepSensorEnabled}
        floorLabels={floorLabels}
        onToggleAutoWalk={() => setPhoneVrAutoWalk((v) => !v)}
        onToggleStepSensor={() => setStepSensorEnabled((v) => !v)}
        onRecenter={() => phoneVrCmdRef.current?.recenter()}
        onSetHoldWalk={(down) => { holdWalkRef.current.active = down; }}
        onExit={handleExitPhoneVr}
      />

      {/* Room quick-teleport strip + Touch Joysticks during First-Person Walk */}
      <WalkRoomBar
        visible={isWalkActive && !xrState.active && !phoneVrActive}
        roomTargets={roomTargets}
        onTeleportRoom={handleTeleportToRoom}
      />
      <TouchWalkOverlay
        visible={isWalkActive && touchPadsEnabled && !xrState.active && !phoneVrActive}
        virtualInputRef={virtualInputRef}
        onAdjustEyeHeight={(dy) => walkCmdRef.current?.adjustEye(dy)}
        onLookDragDelta={(dx, dy) => walkCmdRef.current?.lookDelta(dx, dy)}
      />

      {/* First-Person Walkthrough HUD Bar + Live 2D Corner Mini-Map */}
      <WalkMiniMap
        visible={isWalkActive && !xrState.active && !phoneVrActive}
        floors={walkColliderFloors}
        loopsByFloor={effectiveShowAllFloors && allFloorLoops.length > 0 ? allFloorLoops : [closedLoops]}
        floorIdx={walkHud.floorIdx}
        floorLabel={floorLabels[walkHud.floorIdx] || 'Ground Floor'}
        walker={walkHud}
      />

      {isWalkActive && !xrState.active && !phoneVrActive && (
        <div className="view3d-walk-hud" role="status">
          <Footprints size={13} className="view3d-walk-icon" aria-hidden="true" />
          <span className="view3d-walk-text">
            <strong>{floorLabels[walkHud.floorIdx] || 'WALK'}</strong> · +{(walkHud.footY + walkHud.eyeOffset).toFixed(2)}m · <kbd>WASD</kbd> Move · Stairs Climb
          </span>
          <button
            type="button"
            className="view3d-walk-pad-toggle"
            onClick={() => setTouchPadsEnabled((v) => !v)}
            title="Toggle On-Screen Touch Joysticks"
          >
            {touchPadsEnabled ? 'Hide Pads' : 'Touch Pads'}
          </button>
          <button
            type="button"
            className="view3d-walk-exit"
            onClick={() => {
              setWalkActive(false);
              focusTriggerRef.current?.('orbit');
            }}
          >
            Exit
          </button>
        </div>
      )}

      <Canvas
        shadows
        gl={{ alpha: true, antialias: true }}
        camera={{ position: [0, 10, 15], fov: 50 }}
        dpr={Math.min(window.devicePixelRatio, 2)}
        performance={{ min: 1 }}
      >
        <SnapshotHelper snapshotRef={effectiveSnapshotRef} />
        {!(xrState.active && xrState.mode === 'ar') && (
          <>
            <color attach="background" args={[sunLighting.skyBg]} />
            <Grid
              infiniteGrid
              fadeDistance={50}
              sectionColor={isLight ? '#C9C6BC' : '#252B2E'}
              cellColor={isLight ? '#DCDBD2' : '#181C1F'}
              sectionSize={1}
              cellSize={0.5}
            />
          </>
        )}
        <hemisphereLight args={[sunLighting.hemiSkyColor, sunLighting.hemiGroundColor, sunLighting.hemiIntensity]} />
        <ambientLight intensity={sunLighting.ambientIntensity} />
        <directionalLight
          position={sunLighting.sunPosition}
          intensity={sunLighting.sunIntensity}
          color={sunLighting.sunColor}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-far={65}
          shadow-camera-left={-24}
          shadow-camera-right={24}
          shadow-camera-top={24}
          shadow-camera-bottom={-24}
        />

        <WalkthroughControls
          active={isWalkActive && !xrState.active && !phoneVrActive}
          sceneRootRef={sceneRootRef}
          activeFloorLoops={closedLoops}
          roomTargets={roomTargets}
          activeWalls={activeWalls}
          activeBaseY={activeBaseY}
          walkCollider={walkCollider}
          virtualInputRef={virtualInputRef}
          walkCmdRef={walkCmdRef}
          onWalkHudChange={setWalkHud}
        />

        {phoneVrActive && !xrState.active && (
          <PhoneVrRig
            sceneRootRef={sceneRootRef}
            walkCollider={walkCollider}
            spawnPoint={defaultWalkSpawn}
            activeBaseY={activeBaseY}
            holdWalkRef={holdWalkRef}
            autoWalk={phoneVrAutoWalk}
            stepSensorEnabled={stepSensorEnabled}
            vrCmdRef={phoneVrCmdRef}
            onGazeAction={handleVrGazeAction}
            onHudUpdate={setPhoneVrHud}
          />
        )}

        <SectionClippingSync
          sceneRootRef={sceneRootRef}
          enabled={sectionCutEnabled}
          cutY={activeBaseY + sectionCutHeight}
          syncKey={`${viewMode}-${effectiveShowAllFloors}-${activeFloorId}-${walls.length}-${rooms.length}-${furniture.length}-${stairs.length}`}
        />

        <WebXrManager
          sceneRootRef={sceneRootRef}
          xrApiRef={xrApiRef}
          domOverlayRef={arDomOverlayRef}
          bounds={buildingBounds}
          activeBaseY={activeBaseY}
          spawnPoint={defaultWalkSpawn}
          arScaleMode={arScaleMode}
          walkCollider={walkCollider}
          skyBg={sunLighting.skyBg}
          onXrStateChange={setXrState}
          onXrError={setXrError}
        />

        {/* Camera focus animation — must be inside Canvas to use useThree/useFrame */}
        <CameraFocusHelper
          triggerRef={focusTriggerRef}
          activeFloorWalls={activeWalls}
          activeBaseY={activeBaseY}
        />

        <group ref={sceneRootRef}>
        {xrState.active && xrState.mode === 'ar' && (
          <mesh
            name="ar-shadow-catcher"
            rotation={[-Math.PI / 2, 0, 0]}
            position={[buildingBounds.centerX, buildingBounds.minY - 0.004, buildingBounds.centerZ]}
            receiveShadow
          >
            <planeGeometry
              args={[
                Math.max(12, buildingBounds.width * 2.2),
                Math.max(12, buildingBounds.depth * 2.2),
              ]}
            />
            <shadowMaterial transparent opacity={0.34} />
          </mesh>
        )}

        <VrTeleportBeacons
          visible={phoneVrActive && !xrState.active}
          roomTargets={roomTargets}
          activeFloorIdx={phoneVrHud.floorIdx ?? 0}
        />

        {effectiveShowAllFloors && allFloors.length > 0 ? (
          // ---- Show All Floors: stack every floor at its computed base Y ----
          allFloors.map((floor, idx) => {
            const isActive = floor.id === activeFloorId;
            const baseY = floorBaseYs[idx] ?? 0;
            const floorLoops = allFloorLoops[idx] || [];
            const floorGlobals = { ...GLOBAL_DEFAULTS, ...(floor.materials || {}) };
            const isAboveActive = idx > activeFloorIdx;
            return (
              <FloorScene
                key={floor.id}
                floorId={floor.id}
                walls={floor.walls || []}
                doors={floor.doors || []}
                windows={floor.windows || []}
                rooms={floor.rooms || []}
                closedLoops={floorLoops}
                materials={floor.materials || {}}
                furniture={floor.furniture || []}
                stairs={floor.stairs || []}
                selectedId={isActive ? selectedId : null}
                mode={mode}
                snapRotation={snapRotation}
                isActive={isActive}
                baseY={baseY}
                floorHeight={floorHeights[idx] ?? 3}
                onWallClick={handleWallClick}
                onDoorClick={handleDoorClick}
                onWindowClick={handleWindowClick}
                onRoomClick={handleRoomClick}
                onFurnClick={(id) => { if (mode === 'select') onSelect && onSelect(id); }}
                onFurnRotateStart={onFurnRotateStart}
                onSetFurnitureRotation={onSetFurnitureRotation}
                onCommitFurnitureRotation={onCommitFurnitureRotation}
                overlappingFurnIds={isActive ? overlappingFurnIds : new Set()}
                invalidStairIds={isActive ? invalidStairIds : new Set()}
                unsupportedWallIds={isActive ? unsupportedWallIds : new Set()}
                globalMaterials={floorGlobals}
                cantileverSlabs={cantileverSlabsByFloor[idx] || []}
                ceilingHoles={stairHolesByFloor.ceilingHoles[idx] || []}
                floorHoles={stairHolesByFloor.floorHoles[idx] || []}
                viewMode={viewMode}
                isAboveActive={isAboveActive}
                hasFloorAbove={idx < allFloors.length - 1}
              />
            );
          })
        ) : (
          // ---- Single floor: render only the active floor at Y=0 (same as before) ----
          <FloorScene
            floorId={activeFloorId}
            walls={walls}
            doors={doors}
            windows={windows}
            rooms={rooms}
            closedLoops={closedLoops}
            materials={materialsProp}
            furniture={furniture}
            stairs={stairs}
            selectedId={selectedId}
            mode={mode}
            snapRotation={snapRotation}
            isActive={true}
            baseY={0}
            floorHeight={activeFloorHeight}
            onWallClick={handleWallClick}
            onDoorClick={handleDoorClick}
            onWindowClick={handleWindowClick}
            onRoomClick={handleRoomClick}
            onFurnClick={(id) => { if (mode === 'select') onSelect && onSelect(id); }}
            onFurnRotateStart={onFurnRotateStart}
            onSetFurnitureRotation={onSetFurnitureRotation}
            onCommitFurnitureRotation={onCommitFurnitureRotation}
            overlappingFurnIds={overlappingFurnIds}
            invalidStairIds={invalidStairIds}
            unsupportedWallIds={unsupportedWallIds}
            globalMaterials={globalMaterials}
            ceilingHoles={stairHolesByFloor.ceilingHoles[0] || []}
            floorHoles={stairHolesByFloor.floorHoles[0] || []}
            viewMode={viewMode}
            isAboveActive={false}
          />
        )}
        </group>

        {/* Blur fix:
             1. Canvas dpr= pins to the device pixel ratio (max 2) as a fixed value,
                preventing fractional-DPR sub-pixel jitter on Windows HiDPI displays
                (e.g., 125% scaling → DPR=1.25 caused drawing-buffer shimmer).
             2. performance={{ min:1 }} prevents R3F's performance.current from ever
                dropping below 1.0, future-proofing against adaptive-DPR components.
             3. enableDamping={false} makes the camera stop immediately when the user
                releases the mouse. The default enableDamping=true + dampingFactor=0.05
                caused the camera to keep easing for ~2-3 s after release, which is
                what appeared as "blurry for a while after stopping." */}
        <OrbitControls enabled={!isWalkActive && !xrState.active && !phoneVrActive} makeDefault enableDamping={false} />
      </Canvas>
    </div>
  );
}
