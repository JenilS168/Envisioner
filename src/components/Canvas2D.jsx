import React, { useState, useRef, useMemo, useEffect } from 'react';
import { Maximize2, Minus, Plus, Ruler, Tag, X, Compass } from 'lucide-react';
import { pointInPolygon } from '../utils/geometry';
import {
  SNAP_PRESETS,
  snapValue,
  resolveDraftPoint,
  computePointAtDistanceAndAngle,
  computeTapeMeasurement,
} from '../utils/cad';
import {
  FURNITURE_CATALOG,
  furnitureFootprint,
  furnitureCorners,
  furnitureCornersAt,
  checkFurnitureOverlap,
  checkFurnitureWallOverlap,
} from '../utils/furniture';
import {
  STAIR_CATALOG,
  getStairPolygons,
  getSpiralRadius,
  checkStairOverlap,
  checkStairWallOverlap,
  checkStairFurnitureOverlap,
  checkStairInRoom
} from '../utils/stairs';
import {
  getDoorStyleId,
  getDoorSpec,
  getWindowStyleId,
  getWindowSpec,
} from '../utils/openings';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const SCALE = 40;          // pixels per metre
const SNAP  = 20;          // pixels per snap-grid cell (0.5 m)
const HIT_THRESHOLD    = 12; // px — max distance for wall / opening click
const ENDPOINT_RADIUS  = 8;  // px — radius around wall endpoints
const ROTATE_HANDLE_OFFSET = 24; // px beyond half-depth edge to handle centre
const ROTATE_HANDLE_HIT    = 10; // px hit radius for the rotate grip circle

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function snapCoord(raw) { return Math.round(raw / SNAP) * SNAP; }

function pointToSegmentInfo(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { distance: Math.hypot(px - ax, py - ay), t: 0 };
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return { distance: Math.hypot(px - (ax + t * dx), py - (ay + t * dy)), t };
}

function getRotateHandlePixelPos(item) {
  const { d } = furnitureFootprint(item);
  const halfD_px = (d * SCALE) / 2;
  const rad = ((item.rotation ?? 0) * Math.PI) / 180;
  return {
    x: item.x * SCALE + (halfD_px + ROTATE_HANDLE_OFFSET) * Math.sin(rad),
    y: item.y * SCALE - (halfD_px + ROTATE_HANDLE_OFFSET) * Math.cos(rad),
  };
}

// ---------------------------------------------------------------------------
// Canvas2D
// ---------------------------------------------------------------------------
/**
 * All pointer interactions use the three-phase pattern:
 *   pointerdown  → call onXxxStart() (saves snapshot in App)
 *   pointermove  → call onXxx() live handler (setStateOnly — no undo entry)
 *   pointerup    → call onCommitXxx() (pushState with snapshot — one undo entry)
 */
export default function Canvas2D({
  walls        = [],
  doors        = [],
  windows      = [],
  rooms        = [],
  closedLoops  = [],
  materials    = {},
  furniture    = [],
  stairs       = [],
  selectedDoorStyle = 'single',
  selectedWindowStyle = 'casement',
  selectedFurnitureType = 'bed',
  selectedStairType = 'straight',
  snapRotation = true,
  mode,
  selectedId,
  invalidStairIds = new Set(),
  overlappingFurnIds = new Set(),
  unsupportedWallIds = new Set(),
  // Below-floor reference (for upper floors only)
  belowFloorWalls  = [],
  belowFloorLoops  = [],
  isGroundFloor    = true,
  onAddWall,
  onAddDoor,
  onAddWindow,
  onAddFurniture,
  onSelect,
  // Door move
  onDoorMoveStart,
  onMoveDoor,
  onCommitMoveDoor,
  // Window move
  onWindowMoveStart,
  onMoveWindow,
  onCommitMoveWindow,
  // Wall endpoint
  onEndpointStart,
  onMoveWallEndpoint,
  onCommitWallEndpoint,
  // Furniture move
  onFurnMoveStart,
  onMoveFurniture,
  onCommitMoveFurniture,
  // Furniture rotate
  onFurnRotateStart,
  onSetFurnitureRotation,
  onCommitFurnitureRotation,
  // Stair move
  onAddStair,
  onStairMoveStart,
  onMoveStair,
  onCommitMoveStair,
  // Stair rotate
  onStairRotateStart,
  onSetStairRotation,
  onCommitStairRotation,
  // Misc
  onToggleDoor,
  // Auto-center: increment to trigger a fit-to-view of all walls
  centerTrigger = 0,
  // Drafting HUD controls
  gridStep = 0.5,
  onChangeGridStep,
  showAnnotations = true,
  onToggleAnnotations,
  // Empty canvas quick-start guidance
  hasContent = true,
  hintDismissed = false,
  onDismissHint,
  theme = 'dark',
}) {
  const isLight = theme === 'light';
  const selAccent   = isLight ? '#0D9488' : '#2FC497';
  const selHover    = isLight ? '#0F766E' : '#3FD6A8';
  const selFillTint = isLight ? 'rgba(13, 148, 136, 0.14)' : 'rgba(47, 196, 151, 0.14)';
  const doorAccent  = isLight ? '#B45309' : '#F59E0B';
  const doorBgFill  = isLight ? '#F6F5F0' : '#141719';
  const winColor    = isLight ? '#0284C7' : '#38BDF8';
  const epFillColor = isLight ? '#181A18' : '#E3E7E6';
  const roomBase    = isLight ? 'rgba(24, 26, 24, 0.035)' : 'rgba(255, 255, 255, 0.03)';
  const itemBdr     = isLight ? 'rgba(24, 26, 24, 0.45)' : 'rgba(255, 255, 255, 0.35)';

  const containerRef = useRef(null);
  // ---- Pan & Zoom state ----
  const [pan, setPan]   = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1.0);
  const [cursorWorld, setCursorWorld] = useState(null);
  const [containerSize, setContainerSize] = useState({ w: 800, h: 600 });
  const MIN_ZOOM = 0.15;
  const MAX_ZOOM = 4.0;
  // Pan-drag internal ref — tracks active middle/right/space+left drag
  const panDragRef = useRef(null); // { startX, startY, startPanX, startPanY }
  const spaceHeldRef = useRef(false);

  // Wall-drawing state
  const [isDrawing,    setIsDrawing]    = useState(false);
  const [startPoint,   setStartPoint]   = useState(null);
  const [currentPoint, setCurrentPoint] = useState(null);
  const [lengthInput,  setLengthInput]  = useState('');
  const [osnapTarget,  setOsnapTarget]  = useState(null);
  const [orthoHeld,    setOrthoHeld]    = useState(false);

  // Tape measure tool state ({ p1, p2, pinned } | null)
  const [measureState, setMeasureState] = useState(null);

  // Hover state
  const [hoveredWallId, setHoveredWallId] = useState(null);

  // Ghost preview for furniture mode
  const [ghostPos,    setGhostPos]    = useState(null);
  const [ghostLoopId, setGhostLoopId] = useState(null);

  const [dragTarget, setDragTarget] = useState(null);

  // Track container size reactively for SVG transform
  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerSize({ w: entry.contentRect.width, h: entry.contentRect.height });
      }
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  // Auto-fit: when centerTrigger increments, fit all walls into view with padding
  useEffect(() => {
    if (!centerTrigger || walls.length === 0) return;
    // Wait one frame for container size to settle
    requestAnimationFrame(() => {
      const cw = containerRef.current?.getBoundingClientRect().width  || containerSize.w;
      const ch = containerRef.current?.getBoundingClientRect().height || containerSize.h;
      // Compute bounding box of all wall endpoints in world metres
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const wall of walls) {
        minX = Math.min(minX, wall.start.x, wall.end.x);
        maxX = Math.max(maxX, wall.start.x, wall.end.x);
        minY = Math.min(minY, wall.start.y, wall.end.y);
        maxY = Math.max(maxY, wall.start.y, wall.end.y);
      }
      const spanX = (maxX - minX) * SCALE;
      const spanY = (maxY - minY) * SCALE;
      if (spanX === 0 || spanY === 0) return;
      // Choose zoom that fits with 15% padding on each side
      const newZoom = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, Math.min(
          (cw * 0.7) / spanX,
          (ch * 0.7) / spanY,
        ))
      );
      // Pan so the bounding box centre sits at the canvas centre
      const centreWorldX = (minX + maxX) / 2;
      const centreWorldY = (minY + maxY) / 2;
      setZoom(newZoom);
      setPan({
        x: -centreWorldX * SCALE * newZoom,
        y: -centreWorldY * SCALE * newZoom,
      });
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerTrigger]);

  // Reset mode-specific transient states when switching tools
  useEffect(() => {
    if (mode !== 'wall') {
      setIsDrawing(false);
      setStartPoint(null);
      setCurrentPoint(null);
      setLengthInput('');
    }
    if (mode !== 'measure') {
      setMeasureState(null);
    }
    if (mode !== 'wall' && mode !== 'measure' && mode !== 'select') {
      setOsnapTarget(null);
    }
  }, [mode]);

  // Keyboard: track Space (pan), Shift (45 deg ortho), numeric wall length entry & Esc
  useEffect(() => {
    const onKeyDown = (e) => {
      const inInput =
        e.target.tagName === 'INPUT' ||
        e.target.tagName === 'TEXTAREA' ||
        e.target.tagName === 'SELECT';

      if (e.key === 'Shift') {
        setOrthoHeld(true);
      }

      if (e.code === 'Space' && !inInput && e.target === document.body) {
        spaceHeldRef.current = true;
        e.preventDefault();
        return;
      }

      if (inInput) return;

      if (mode === 'measure' && e.key === 'Escape' && measureState) {
        e.preventDefault();
        setMeasureState(null);
        setOsnapTarget(null);
        return;
      }

      if (mode === 'wall' && isDrawing && startPoint) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setIsDrawing(false);
          setStartPoint(null);
          setCurrentPoint(null);
          setLengthInput('');
          setOsnapTarget(null);
          return;
        }
        if (/^[0-9.]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (e.key === '.' && lengthInput.includes('.')) return;
          e.preventDefault();
          setLengthInput((prev) => (prev.length < 7 ? prev + e.key : prev));
          return;
        }
        if (e.key === 'Backspace' && lengthInput.length > 0) {
          e.preventDefault();
          setLengthInput((prev) => prev.slice(0, -1));
          return;
        }
        if (e.key === 'Enter' && lengthInput.length > 0) {
          const parsedLen = Number(lengthInput);
          if (Number.isFinite(parsedLen) && parsedLen >= 0.1 && parsedLen <= 500) {
            e.preventDefault();
            const exactEnd = computePointAtDistanceAndAngle(startPoint, currentPoint, parsedLen);
            onAddWall({
              start: { x: startPoint.x, y: startPoint.y },
              end:   { x: exactEnd.x,   y: exactEnd.y },
              height: 3, thickness: 0.2,
            });
            setIsDrawing(false);
            setStartPoint(null);
            setCurrentPoint(null);
            setLengthInput('');
            setOsnapTarget(null);
          }
          return;
        }
      }
    };
    const onKeyUp = (e) => {
      if (e.code === 'Space') spaceHeldRef.current = false;
      if (e.key === 'Shift') setOrthoHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [mode, isDrawing, startPoint, currentPoint, lengthInput, measureState, onAddWall]);

  useEffect(() => {
    function handleBlur() {
      setIsDrawing(false);
      setStartPoint(null);
      setCurrentPoint(null);
      setLengthInput('');
      setOsnapTarget(null);
      setOrthoHeld(false);
      setDragTarget(null);
      panDragRef.current = null;
      spaceHeldRef.current = false;
    }
    window.addEventListener('blur', handleBlur);
    return () => window.removeEventListener('blur', handleBlur);
  }, []);

  // ---------------------------------------------------------------------------
  // Coordinate helpers — pan/zoom aware
  // ---------------------------------------------------------------------------
  // Returns raw screen pixel position relative to SVG container top-left
  function getRawScreenCoords(e) {
    if (!containerRef.current) return { rx: 0, ry: 0 };
    const rect = containerRef.current.getBoundingClientRect();
    return { rx: e.clientX - rect.left, ry: e.clientY - rect.top };
  }
  // Convert screen pixel → world metres, accounting for pan + zoom
  function screenToWorld(screenX, screenY) {
    if (!containerRef.current) return { x: 0, y: 0 };
    const rect = containerRef.current.getBoundingClientRect();
    const cx = rect.width  / 2;
    const cy = rect.height / 2;
    const wx = (screenX - cx - pan.x) / (SCALE * zoom);
    const wy = (screenY - cy - pan.y) / (SCALE * zoom);
    return { x: wx, y: wy };
  }
  // Convert world metres → screen pixel (for hit testing)
  function worldToScreen(wx, wy) {
    if (!containerRef.current) return { x: 0, y: 0 };
    const rect = containerRef.current.getBoundingClientRect();
    const cx = rect.width  / 2;
    const cy = rect.height / 2;
    return {
      x: wx * SCALE * zoom + cx + pan.x,
      y: wy * SCALE * zoom + cy + pan.y,
    };
  }
  // Resolve pointer coordinate with grid snap, Shift ortho lock, and wall OSNAP
  function resolvePointerWorld(e, extraOpts = {}) {
    const { rx, ry } = getRawScreenCoords(e);
    const rawWorld = screenToWorld(rx, ry);
    const thresholdWorld = 14 / (SCALE * zoom);
    return resolveDraftPoint({
      rawWorld,
      walls,
      gridStep,
      orthoLock: Boolean(e.shiftKey || orthoHeld),
      startPoint: extraOpts.startPoint !== undefined ? extraOpts.startPoint : null,
      thresholdWorld,
      excludeWallId: extraOpts.excludeWallId ?? null,
      excludeWhichEnd: extraOpts.excludeWhichEnd ?? null,
    });
  }
  // Legacy compat — returns snapped screen px (used for drawing wall start/end only)
  function getRawCoords(e) {
    const { rx, ry } = getRawScreenCoords(e);
    return { rx, ry };
  }

  // ---------------------------------------------------------------------------
  // Hit-testing helpers
  // All hit-test helpers work in "display pixel" space = world * SCALE.
  // Convert screen coords to display-px with: displayX = (screenX - cx - panX) / zoom
  // ---------------------------------------------------------------------------
  function screenToDisplayPx(rx, ry) {
    if (!containerRef.current) return { dpx: rx, dpy: ry };
    const rect = containerRef.current.getBoundingClientRect();
    const cx = rect.width  / 2;
    const cy = rect.height / 2;
    return { dpx: (rx - cx - pan.x) / zoom, dpy: (ry - cy - pan.y) / zoom };
  }

  function findNearestWall(dpx, dpy) {
    let best = null, bestDist = HIT_THRESHOLD / zoom;
    for (const wall of walls) {
      const { distance, t } = pointToSegmentInfo(
        dpx, dpy,
        wall.start.x * SCALE, wall.start.y * SCALE,
        wall.end.x   * SCALE, wall.end.y   * SCALE,
      );
      if (distance < bestDist) { bestDist = distance; best = { wall, t }; }
    }
    return best;
  }

  function findNearestDoor(dpx, dpy) {
    let best = null, bestDist = (HIT_THRESHOLD + 8) / zoom;
    for (const door of doors) {
      const wall = walls.find((w) => w.id === door.wallId);
      if (!wall) continue;
      const cx = wall.start.x * SCALE + door.position * (wall.end.x - wall.start.x) * SCALE;
      const cy = wall.start.y * SCALE + door.position * (wall.end.y - wall.start.y) * SCALE;
      const dist = Math.hypot(dpx - cx, dpy - cy);
      if (dist < bestDist) { bestDist = dist; best = door; }
    }
    return best;
  }

  function findNearestWindow(dpx, dpy) {
    let best = null, bestDist = (HIT_THRESHOLD + 8) / zoom;
    for (const win of windows) {
      const wall = walls.find((w) => w.id === win.wallId);
      if (!wall) continue;
      const cx = wall.start.x * SCALE + win.position * (wall.end.x - wall.start.x) * SCALE;
      const cy = wall.start.y * SCALE + win.position * (wall.end.y - wall.start.y) * SCALE;
      const dist = Math.hypot(dpx - cx, dpy - cy);
      if (dist < bestDist) { bestDist = dist; best = win; }
    }
    return best;
  }

  function findNearestEndpoint(dpx, dpy) {
    const hitR = ENDPOINT_RADIUS / zoom;
    for (const wall of walls) {
      const sx = wall.start.x * SCALE, sy = wall.start.y * SCALE;
      if (Math.hypot(dpx - sx, dpy - sy) < hitR)
        return { wallId: wall.id, whichEnd: 'start' };
      const ex = wall.end.x * SCALE, ey = wall.end.y * SCALE;
      if (Math.hypot(dpx - ex, dpy - ey) < hitR)
        return { wallId: wall.id, whichEnd: 'end' };
    }
    return null;
  }

  function findNearestFurniture(dpx, dpy) {
    for (let i = furniture.length - 1; i >= 0; i--) {
      const item = furniture[i];
      const cornersPx = furnitureCorners(item).map((c) => ({ x: c.x * SCALE, y: c.y * SCALE }));
      if (pointInPolygon({ x: dpx, y: dpy }, cornersPx)) return item;
    }
    return null;
  }

  function findNearestStair(dpx, dpy) {
    for (let i = stairs.length - 1; i >= 0; i--) {
      const s = stairs[i];
      const polys = getStairPolygons(s);
      for (const poly of polys) {
        const polyPx = poly.map(p => ({ x: p.x * SCALE, y: p.y * SCALE }));
        if (pointInPolygon({ x: dpx, y: dpy }, polyPx)) return s;
      }
    }
    return null;
  }

  function getStairRotateHandlePixelPos(s) {
    const halfD_px = s.type === 'spiral' ? getSpiralRadius(s) * SCALE : ((s.run ?? 3) * SCALE) / 2;
    const rad = ((s.rotation ?? 0) * Math.PI) / 180;
    return {
      x: s.x * SCALE + (halfD_px + ROTATE_HANDLE_OFFSET) * Math.sin(rad),
      y: s.y * SCALE - (halfD_px + ROTATE_HANDLE_OFFSET) * Math.cos(rad),
    };
  }

  function findLoopAtPoint(wx, wy) {
    const sorted = [...closedLoops].sort((a, b) => a.area - b.area);
    for (const loop of sorted) {
      if (pointInPolygon({ x: wx, y: wy }, loop.points)) return loop;
    }
    return null;
  }

  function allCornersInLoop(cx, cy, rotation, scale, type, loop) {
    const corners = furnitureCornersAt(cx, cy, rotation, scale ?? 1.0, type);
    return corners.every((c) => pointInPolygon(c, loop.points));
  }

  // ---------------------------------------------------------------------------
  // Opening clamp helper
  // ---------------------------------------------------------------------------
  function clampOpeningPosition(openingId, wallId, rawT, openingWidth) {
    const wall = walls.find((w) => w.id === wallId);
    if (!wall) return rawT;
    const wallLen = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
    if (wallLen === 0) return rawT;
    const halfW = (openingWidth / 2) / wallLen;
    let t = Math.max(halfW, Math.min(1 - halfW, rawT));
    const siblings = [
      ...doors.filter((d) => d.wallId === wallId && d.id !== openingId),
      ...windows.filter((w) => w.wallId === wallId && w.id !== openingId),
    ];
    for (const sib of siblings) {
      const sibHalf = (sib.width / 2) / wallLen;
      const gap = halfW + sibHalf + 0.001;
      if (Math.abs(t - sib.position) < gap) {
        t = t < sib.position ? sib.position - gap : sib.position + gap;
      }
    }
    return Math.max(halfW, Math.min(1 - halfW, t));
  }

  // ---------------------------------------------------------------------------
  // Wheel handler — zoom toward cursor
  // ---------------------------------------------------------------------------
  function handleWheel(e) {
    e.preventDefault();
    const { rx, ry } = getRawScreenCoords(e);
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setZoom((prevZoom) => {
      const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prevZoom * factor));
      // Adjust pan so the world point under cursor stays fixed
      if (!containerRef.current) return newZoom;
      const rect = containerRef.current.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      // World point under cursor (before zoom change)
      const wx = (rx - cx - pan.x) / prevZoom;
      const wy = (ry - cy - pan.y) / prevZoom;
      // New pan so same world point maps to same screen position
      setPan({
        x: rx - cx - wx * newZoom,
        y: ry - cy - wy * newZoom,
      });
      return newZoom;
    });
  }

  // ---------------------------------------------------------------------------
  // Pointer event handlers
  // ---------------------------------------------------------------------------

  function handlePointerDown(e) {
    const { rx, ry } = getRawScreenCoords(e);
    const { dpx, dpy } = screenToDisplayPx(rx, ry);

    // ---- Pan drag: middle button, right button, or Space+left button ----
    if (e.button === 1 || e.button === 2 || (e.button === 0 && spaceHeldRef.current)) {
      e.preventDefault();
      panDragRef.current = { startX: rx, startY: ry, startPanX: pan.x, startPanY: pan.y };
      e.target.setPointerCapture(e.pointerId);
      return;
    }

    // ---- Wall drawing ----
    if (mode === 'wall') {
      const { point, osnap } = resolvePointerWorld(e);
      setStartPoint(point);
      setCurrentPoint(point);
      setLengthInput('');
      setOsnapTarget(osnap);
      setIsDrawing(true);
      e.target.setPointerCapture(e.pointerId);
      return;
    }

    // ---- Tape Measure ----
    if (mode === 'measure') {
      const activeStart = measureState && !measureState.pinned ? measureState.p1 : null;
      const { point, osnap } = resolvePointerWorld(e, { startPoint: activeStart });
      setOsnapTarget(osnap);
      if (!measureState || measureState.pinned) {
        setMeasureState({ p1: point, p2: point, pinned: false });
      } else {
        setMeasureState({ p1: measureState.p1, p2: point, pinned: true });
      }
      return;
    }

    // ---- Door placement ----
    if (mode === 'door') {
      const hit = findNearestWall(dpx, dpy);
      if (hit) {
        const spec = getDoorSpec(selectedDoorStyle);
        onAddDoor({
          wallId: hit.wall.id,
          position: hit.t,
          width: spec.defaultWidth,
          height: spec.defaultHeight,
          style: spec.id,
          isOpen: false,
        });
      }
      return;
    }

    // ---- Window placement ----
    if (mode === 'window') {
      const hit = findNearestWall(dpx, dpy);
      if (hit) {
        const spec = getWindowSpec(selectedWindowStyle);
        onAddWindow({
          wallId: hit.wall.id,
          position: hit.t,
          width: spec.defaultWidth,
          height: spec.defaultHeight,
          sillHeight: spec.defaultSillHeight,
          style: spec.id,
        });
      }
      return;
    }

    // ---- Furniture placement ----
    if (mode === 'furniture') {
      const { x: mx, y: my } = screenToWorld(rx, ry);
      const loop = findLoopAtPoint(mx, my);
      if (loop && onAddFurniture) {
        const cat = FURNITURE_CATALOG[selectedFurnitureType] || FURNITURE_CATALOG.table;
        onAddFurniture({ type: selectedFurnitureType, roomId: loop.id, x: mx, y: my, rotation: 0, scale: 1.0, color: cat.color });
      }
      return;
    }

    // ---- Stair placement ----
    if (mode === 'stairs') {
      const { x: mx, y: my } = screenToWorld(rx, ry);
      const loop = findLoopAtPoint(mx, my);
      if (loop && onAddStair) {
        onAddStair({ type: selectedStairType, x: mx, y: my, rotation: 0, width: 1.1, run: 3.0, landingLength: 1.1, turnDirection: 'left', color: '#8b6b45' });
      }
      return;
    }

    // ---- Select mode ----
    if (mode === 'select') {
      // 0. Rotate handle — must be tested before furniture body
      if (selectedId) {
        const selFurn = furniture.find((f) => f.id === selectedId);
        if (selFurn) {
          const hp = getRotateHandlePixelPos(selFurn);
          if (Math.hypot(dpx - hp.x, dpy - hp.y) <= ROTATE_HANDLE_HIT / zoom) {
            // Snapshot BEFORE starting the rotate drag
            onFurnRotateStart && onFurnRotateStart();
            const itemCx = selFurn.x * SCALE;
            const itemCy = selFurn.y * SCALE;
            setDragTarget({
              type:               'furniture-rotate',
              furnitureId:         selFurn.id,
              startAngleDeg:       Math.atan2(dpy - itemCy, dpx - itemCx) * 180 / Math.PI,
              itemStartRotation:   selFurn.rotation ?? 0,
              latestDeg:           selFurn.rotation ?? 0,
            });
            e.target.setPointerCapture(e.pointerId);
            return;
          }
        }

        // 0.5 Rotate handle — Stair
        const selStair = stairs.find((s) => s.id === selectedId);
        if (selStair) {
          const hp = getStairRotateHandlePixelPos(selStair);
          if (Math.hypot(dpx - hp.x, dpy - hp.y) <= ROTATE_HANDLE_HIT / zoom) {
            onStairRotateStart && onStairRotateStart();
            const itemCx = selStair.x * SCALE;
            const itemCy = selStair.y * SCALE;
            setDragTarget({
              type:               'stair-rotate',
              stairId:            selStair.id,
              startAngleDeg:       Math.atan2(dpy - itemCy, dpx - itemCx) * 180 / Math.PI,
              itemStartRotation:   selStair.rotation ?? 0,
              latestDeg:           selStair.rotation ?? 0,
            });
            e.target.setPointerCapture(e.pointerId);
            return;
          }
        }

        // Wall endpoint drag
        const ep = findNearestEndpoint(dpx, dpy);
        if (ep && ep.wallId === selectedId) {
          // Snapshot BEFORE endpoint drag
          onEndpointStart && onEndpointStart();
          setDragTarget({ type: 'endpoint', wallId: ep.wallId, whichEnd: ep.whichEnd, latestCoords: null });
          e.target.setPointerCapture(e.pointerId);
          return;
        }
      }

      // 1. Door
      const doorHit = findNearestDoor(dpx, dpy);
      if (doorHit) {
        onSelect(doorHit.id);
        // Snapshot BEFORE door drag
        onDoorMoveStart && onDoorMoveStart();
        setDragTarget({ type: 'door', doorId: doorHit.id, latestPosition: doorHit.position });
        e.target.setPointerCapture(e.pointerId);
        return;
      }

      // 2. Window
      const winHit = findNearestWindow(dpx, dpy);
      if (winHit) {
        onSelect(winHit.id);
        // Snapshot BEFORE window drag
        onWindowMoveStart && onWindowMoveStart();
        setDragTarget({ type: 'window', windowId: winHit.id, latestPosition: winHit.position });
        e.target.setPointerCapture(e.pointerId);
        return;
      }

      // 3. Furniture body
      const furnHit = findNearestFurniture(dpx, dpy);
      if (furnHit) {
        onSelect(furnHit.id);
        // Snapshot BEFORE furniture move drag
        onFurnMoveStart && onFurnMoveStart();
        setDragTarget({
          type:        'furniture',
          furnitureId: furnHit.id,
          offsetX:     furnHit.x - screenToWorld(rx, ry).x,
          offsetY:     furnHit.y - screenToWorld(rx, ry).y,
          latestX:     furnHit.x,
          latestY:     furnHit.y,
        });
        e.target.setPointerCapture(e.pointerId);
        return;
      }

      // 3.5 Stair body
      const stairHit = findNearestStair(dpx, dpy);
      if (stairHit) {
        onSelect(stairHit.id);
        onStairMoveStart && onStairMoveStart();
        setDragTarget({
          type: 'stair', stairId: stairHit.id,
          offsetX: stairHit.x - screenToWorld(rx, ry).x,
          offsetY: stairHit.y - screenToWorld(rx, ry).y,
          latestX: stairHit.x, latestY: stairHit.y,
        });
        e.target.setPointerCapture(e.pointerId);
        return;
      }

      // 4. Wall
      const wallHit = findNearestWall(dpx, dpy);
      if (wallHit) {
        onSelect(wallHit.wall.id);
        const ep = findNearestEndpoint(dpx, dpy);
        if (ep && ep.wallId === wallHit.wall.id) {
          onEndpointStart && onEndpointStart();
          setDragTarget({ type: 'endpoint', wallId: ep.wallId, whichEnd: ep.whichEnd, latestCoords: null });
          e.target.setPointerCapture(e.pointerId);
        }
        return;
      }

      // 5. Room floor
      const { x: wx5, y: wy5 } = screenToWorld(rx, ry);
      const sortedLoops = [...closedLoops].sort((a, b) => a.area - b.area);
      for (const loop of sortedLoops) {
        if (pointInPolygon({ x: wx5, y: wy5 }, loop.points)) {
          onSelect(loop.id);
          return;
        }
      }

      // 6. Empty space
      onSelect(null);
    }
  }

  function handlePointerMove(e) {
    const { rx, ry } = getRawScreenCoords(e);
    const { dpx, dpy } = screenToDisplayPx(rx, ry);
    const worldPt = screenToWorld(rx, ry);
    setCursorWorld({
      x: snapValue(worldPt.x, gridStep),
      y: snapValue(worldPt.y, gridStep),
    });

    // ---- Pan drag ----
    if (panDragRef.current) {
      const { startX, startY, startPanX, startPanY } = panDragRef.current;
      setPan({ x: startPanX + (rx - startX), y: startPanY + (ry - startY) });
      return;
    }

    if (mode === 'wall') {
      const { point, osnap } = resolvePointerWorld(e, {
        startPoint: isDrawing ? startPoint : null,
      });
      setOsnapTarget(osnap);
      if (isDrawing) {
        setCurrentPoint(point);
      }
      return;
    }

    if (mode === 'measure') {
      const activeStart = measureState && !measureState.pinned ? measureState.p1 : null;
      const { point, osnap } = resolvePointerWorld(e, { startPoint: activeStart });
      setOsnapTarget(osnap);
      if (measureState && !measureState.pinned) {
        setMeasureState((prev) => (prev ? { ...prev, p2: point } : null));
      }
      return;
    }

    if (mode === 'door' || mode === 'window') {
      const hit = findNearestWall(dpx, dpy);
      setHoveredWallId(hit ? hit.wall.id : null);
      return;
    }

    if (mode === 'furniture') {
      const { x: mx, y: my } = screenToWorld(rx, ry);
      const loop = findLoopAtPoint(mx, my);
      setGhostPos({ x: mx, y: my });
      setGhostLoopId(loop ? loop.id : null);
      return;
    }

    if (mode === 'stairs') {
      const { x: mx, y: my } = screenToWorld(rx, ry);
      const loop = findLoopAtPoint(mx, my);
      setGhostPos({ x: mx, y: my });
      setGhostLoopId(loop ? loop.id : null);
      return;
    }

    if (mode === 'select' && dragTarget) {
      if (dragTarget.type === 'door') {
        const door = doors.find((d) => d.id === dragTarget.doorId);
        if (!door) return;
        const wall = walls.find((w) => w.id === door.wallId);
        if (!wall) return;
        const { t: rawT } = pointToSegmentInfo(dpx, dpy,
          wall.start.x * SCALE, wall.start.y * SCALE,
          wall.end.x * SCALE, wall.end.y * SCALE);
        const clamped = clampOpeningPosition(door.id, door.wallId, rawT, door.width);
        // Live update — no history
        onMoveDoor && onMoveDoor(door.id, clamped);
        setDragTarget((prev) => ({ ...prev, latestPosition: clamped }));

      } else if (dragTarget.type === 'window') {
        const win = windows.find((w) => w.id === dragTarget.windowId);
        if (!win) return;
        const wall = walls.find((w) => w.id === win.wallId);
        if (!wall) return;
        const { t: rawT } = pointToSegmentInfo(dpx, dpy,
          wall.start.x * SCALE, wall.start.y * SCALE,
          wall.end.x * SCALE, wall.end.y * SCALE);
        const clamped = clampOpeningPosition(win.id, win.wallId, rawT, win.width);
        // Live update — no history
        onMoveWindow && onMoveWindow(win.id, clamped);
        setDragTarget((prev) => ({ ...prev, latestPosition: clamped }));

      } else if (dragTarget.type === 'endpoint') {
        const { point: snapped, osnap } = resolvePointerWorld(e, {
          excludeWallId: dragTarget.wallId,
          excludeWhichEnd: dragTarget.whichEnd,
        });
        setOsnapTarget(osnap);
        // Live update — no history
        onMoveWallEndpoint && onMoveWallEndpoint(dragTarget.wallId, dragTarget.whichEnd, snapped);
        setDragTarget((prev) => ({ ...prev, latestCoords: snapped }));

      } else if (dragTarget.type === 'furniture') {
        const item = furniture.find((f) => f.id === dragTarget.furnitureId);
        if (!item) return;
        const { x: mx, y: my } = screenToWorld(rx, ry);
        const proposedX = mx + dragTarget.offsetX;
        const proposedY = my + dragTarget.offsetY;
        const loop = closedLoops.find((l) => l.id === item.roomId);
        if (!loop) return;
        if (allCornersInLoop(proposedX, proposedY, item.rotation ?? 0, item.scale ?? 1.0, item.type, loop)) {
          // Live update — no history
          onMoveFurniture && onMoveFurniture(item.id, proposedX, proposedY);
          setDragTarget((prev) => ({ ...prev, latestX: proposedX, latestY: proposedY }));
        }

      } else if (dragTarget.type === 'furniture-rotate') {
        const item = furniture.find((f) => f.id === dragTarget.furnitureId);
        if (!item) return;
        const itemCx = item.x * SCALE;
        const itemCy = item.y * SCALE;
        const currentAngleDeg = Math.atan2(dpy - itemCy, dpx - itemCx) * 180 / Math.PI;
        const deltaAngle = currentAngleDeg - dragTarget.startAngleDeg;
        let newRotation = ((dragTarget.itemStartRotation + deltaAngle) % 360 + 360) % 360;
        if (snapRotation) newRotation = (Math.round(newRotation / 15) * 15) % 360;
        const loop = closedLoops.find((l) => l.id === item.roomId);
        const valid = !loop || allCornersInLoop(item.x, item.y, newRotation, item.scale ?? 1.0, item.type, loop);
        if (valid) {
          // Live update — no history
          onSetFurnitureRotation && onSetFurnitureRotation(item.id, newRotation);
          setDragTarget((prev) => ({ ...prev, latestDeg: newRotation }));
        }
      } else if (dragTarget.type === 'stair') {
        const item = stairs.find((s) => s.id === dragTarget.stairId);
        if (!item) return;
        const { x: mx, y: my } = screenToWorld(rx, ry);
        const proposedX = mx + dragTarget.offsetX;
        const proposedY = my + dragTarget.offsetY;

        // Live update — stairs are not physically clamped, just visually marked invalid later
        onMoveStair && onMoveStair(item.id, proposedX, proposedY);
        setDragTarget((prev) => ({ ...prev, latestX: proposedX, latestY: proposedY }));

      } else if (dragTarget.type === 'stair-rotate') {
        const item = stairs.find((s) => s.id === dragTarget.stairId);
        if (!item) return;
        const itemCx = item.x * SCALE;
        const itemCy = item.y * SCALE;
        const currentAngleDeg = Math.atan2(dpy - itemCy, dpx - itemCx) * 180 / Math.PI;
        const deltaAngle = currentAngleDeg - dragTarget.startAngleDeg;
        let newRotation = ((dragTarget.itemStartRotation + deltaAngle) % 360 + 360) % 360;
        if (snapRotation) newRotation = (Math.round(newRotation / 15) * 15) % 360;

        onSetStairRotation && onSetStairRotation(item.id, newRotation);
        setDragTarget((prev) => ({ ...prev, latestDeg: newRotation }));
      }
    }
  }

  function handlePointerUp(e) {
    if (e.target.hasPointerCapture && e.target.hasPointerCapture(e.pointerId)) {
      e.target.releasePointerCapture(e.pointerId);
    }

    // ---- Stop pan drag ----
    if (panDragRef.current) {
      panDragRef.current = null;
      return;
    }

    // ---- Wall drawing commit ----
    if (mode === 'wall' && isDrawing) {
      setIsDrawing(false);
      const { point: resolvedEnd } = resolvePointerWorld(e, { startPoint });
      const typedLen = Number(lengthInput);
      const endPt =
        lengthInput.length > 0 && Number.isFinite(typedLen) && typedLen >= 0.1
          ? computePointAtDistanceAndAngle(startPoint, resolvedEnd, typedLen)
          : resolvedEnd;
      if (startPoint && (startPoint.x !== endPt.x || startPoint.y !== endPt.y)) {
        onAddWall({
          start: { x: startPoint.x, y: startPoint.y },
          end:   { x: endPt.x,      y: endPt.y },
          height: 3, thickness: 0.2,
        });
      }
      setStartPoint(null);
      setCurrentPoint(null);
      setLengthInput('');
      setOsnapTarget(null);
      return;
    }

    if (dragTarget?.type === 'endpoint') {
      setOsnapTarget(null);
    }

    // ---- Drag commit (one history entry) ----
    if (dragTarget) {
      if (dragTarget.type === 'door' && dragTarget.latestPosition != null) {
        const door = doors.find((d) => d.id === dragTarget.doorId);
        if (door) onCommitMoveDoor && onCommitMoveDoor(door.id, dragTarget.latestPosition);

      } else if (dragTarget.type === 'window' && dragTarget.latestPosition != null) {
        const win = windows.find((w) => w.id === dragTarget.windowId);
        if (win) onCommitMoveWindow && onCommitMoveWindow(win.id, dragTarget.latestPosition);

      } else if (dragTarget.type === 'endpoint' && dragTarget.latestCoords != null) {
        onCommitWallEndpoint && onCommitWallEndpoint(
          dragTarget.wallId, dragTarget.whichEnd, dragTarget.latestCoords
        );

      } else if (dragTarget.type === 'furniture' && dragTarget.latestX != null) {
        onCommitMoveFurniture && onCommitMoveFurniture(
          dragTarget.furnitureId, dragTarget.latestX, dragTarget.latestY
        );

      } else if (dragTarget.type === 'furniture-rotate') {
        onCommitFurnitureRotation && onCommitFurnitureRotation(
          dragTarget.furnitureId, dragTarget.latestDeg
        );
      } else if (dragTarget.type === 'stair' && dragTarget.latestX != null) {
        onCommitMoveStair && onCommitMoveStair(
          dragTarget.stairId, dragTarget.latestX, dragTarget.latestY
        );
      } else if (dragTarget.type === 'stair-rotate') {
        onCommitStairRotation && onCommitStairRotation(
          dragTarget.stairId, dragTarget.latestDeg
        );
      }

      setDragTarget(null);
    }
  }

  function handlePointerCancel(e) {
    if (e.target.hasPointerCapture && e.target.hasPointerCapture(e.pointerId)) {
      e.target.releasePointerCapture(e.pointerId);
    }
    setIsDrawing(false);
    setStartPoint(null);
    setCurrentPoint(null);
    setDragTarget(null);
  }

  // ---------------------------------------------------------------------------
  // SVG sub-renders
  // ---------------------------------------------------------------------------

  function renderDoorIcon(door, key) {
    const wall = walls.find((w) => w.id === door.wallId);
    if (!wall) return null;
    const style = getDoorStyleId(door);
    const ax = wall.start.x * SCALE, ay = wall.start.y * SCALE;
    const bx = wall.end.x   * SCALE, by = wall.end.y   * SCALE;
    const cx = ax + door.position * (bx - ax);
    const cy = ay + door.position * (by - ay);
    const angle  = Math.atan2(by - ay, bx - ax) * (180 / Math.PI);
    const iconW  = door.width * SCALE;
    const iconH  = 16;
    const isSelected = door.id === selectedId;
    const strokeColor = isSelected ? selAccent : doorAccent;
    const fillColor   = isSelected ? selFillTint : doorBgFill;
    const arcAngle    = door.isOpen ? Math.PI / 2 : Math.PI / 3;
    const sx = door.hingeSide === 'right' ? -1 : 1;
    const sy = door.swingDir === -1 ? -1 : 1;

    return (
      <g key={key} transform={`translate(${cx},${cy}) rotate(${angle})`}>
        {isSelected && (
          <circle r={iconW / 2 + 6} fill="none" stroke={selAccent}
            strokeWidth={2} strokeDasharray="4 3" opacity={0.65} />
        )}
        <g transform={`scale(${sx}, ${sy})`}>
          <rect x={-iconW/2} y={-iconH/2} width={iconW} height={iconH}
            fill={fillColor} stroke={strokeColor} strokeWidth={1.5} />

          {style === 'sliding' && (
            <>
              <line x1={-iconW/2} y1={-2.5} x2={3} y2={-2.5} stroke={strokeColor} strokeWidth={2} />
              <line x1={-3} y1={2.5} x2={iconW/2} y2={2.5} stroke={strokeColor} strokeWidth={2} />
            </>
          )}

          {style === 'pocket' && (
            <>
              <rect x={iconW/2} y={-iconH*0.28} width={iconW*0.85} height={iconH*0.56}
                fill="none" stroke={strokeColor} strokeWidth={1} strokeDasharray="3 2" opacity={0.75} />
              <line x1={-iconW/2} y1={0} x2={door.isOpen ? -iconW*0.35 : iconW/2} y2={0}
                stroke={strokeColor} strokeWidth={2.2} />
            </>
          )}

          {(style === 'double' || style === 'bifold') && (() => {
            const halfW = iconW / 2;
            const ex1 = -halfW + halfW * Math.cos(arcAngle);
            const ey1 = halfW * Math.sin(arcAngle);
            const ex2 = halfW - halfW * Math.cos(arcAngle);
            const ey2 = halfW * Math.sin(arcAngle);
            const dash = style === 'bifold' ? '3 2' : undefined;
            return (
              <>
                <path d={`M ${-halfW} 0 A ${halfW} ${halfW} 0 0 1 ${ex1} ${ey1}`}
                  fill="none" stroke={strokeColor} strokeWidth={1.3} strokeDasharray={dash} />
                <line x1={-halfW} y1={0} x2={ex1} y2={ey1} stroke={strokeColor} strokeWidth={1.3} strokeDasharray={dash} />
                <path d={`M ${halfW} 0 A ${halfW} ${halfW} 0 0 0 ${ex2} ${ey2}`}
                  fill="none" stroke={strokeColor} strokeWidth={1.3} strokeDasharray={dash} />
                <line x1={halfW} y1={0} x2={ex2} y2={ey2} stroke={strokeColor} strokeWidth={1.3} strokeDasharray={dash} />
              </>
            );
          })()}

          {!door.passage && (style === 'single' || style === 'entry') && (() => {
            const leafW = style === 'entry' ? iconW * 0.65 : iconW;
            const lx0 = -leafW / 2;
            const ex = lx0 + leafW * Math.cos(arcAngle);
            const ey = leafW * 0.65 * Math.sin(arcAngle);
            return (
              <>
                <path d={`M ${lx0} 0 A ${leafW*0.65} ${leafW*0.65} 0 0 1 ${ex} ${ey}`}
                  fill="none" stroke={strokeColor} strokeWidth={1.5} />
                <line x1={lx0} y1={0} x2={ex} y2={ey}
                  stroke={strokeColor} strokeWidth={door.isOpen ? 1.5 : 1} opacity={door.isOpen ? 0.85 : 0.45} />
                {style === 'entry' && (
                  <>
                    <line x1={-leafW/2} y1={-iconH/2} x2={-leafW/2} y2={iconH/2} stroke={strokeColor} strokeWidth={1.2} />
                    <line x1={leafW/2} y1={-iconH/2} x2={leafW/2} y2={iconH/2} stroke={strokeColor} strokeWidth={1.2} />
                  </>
                )}
              </>
            );
          })()}
        </g>
      </g>
    );
  }

  function renderWindowIcon(win, key) {
    const wall = walls.find((w) => w.id === win.wallId);
    if (!wall) return null;
    const style = getWindowStyleId(win);
    const ax = wall.start.x * SCALE, ay = wall.start.y * SCALE;
    const bx = wall.end.x   * SCALE, by = wall.end.y   * SCALE;
    const cx = ax + win.position * (bx - ax);
    const cy = ay + win.position * (by - ay);
    const angle  = Math.atan2(by - ay, bx - ax) * (180 / Math.PI);
    const iconW  = win.width * SCALE;
    const iconH  = 14;
    const isSelected = win.id === selectedId;
    const strokeColor = isSelected ? selAccent : winColor;
    const fillColor   = isSelected ? selFillTint : (isLight ? 'rgba(2, 132, 199, 0.16)' : 'rgba(56,189,248,0.15)');
    const bayDepth = Math.max(8, Math.min(18, iconW * 0.18));
    return (
      <g key={key} transform={`translate(${cx},${cy}) rotate(${angle})`}>
        {isSelected && (
          <circle r={iconW / 2 + 6} fill="none" stroke={selAccent}
            strokeWidth={2} strokeDasharray="4 3" opacity={0.65} />
        )}
        <rect x={-iconW/2} y={-iconH/2} width={iconW} height={iconH}
          fill={fillColor} stroke={strokeColor} strokeWidth={1.5}
          strokeDasharray={style === 'clerestory' ? '4 2' : undefined} />
        {style === 'bay' && (
          <polygon
            points={`${-iconW/2},${iconH/2} ${-iconW*0.32},${iconH/2 + bayDepth} ${iconW*0.32},${iconH/2 + bayDepth} ${iconW/2},${iconH/2}`}
            fill={fillColor} stroke={strokeColor} strokeWidth={1.5}
          />
        )}
        {style === 'sliding' && (
          <>
            <line x1={-iconW/2} y1={-2} x2={3} y2={-2} stroke={strokeColor} strokeWidth={1.4} />
            <line x1={-3} y1={2} x2={iconW/2} y2={2} stroke={strokeColor} strokeWidth={1.4} />
          </>
        )}
        {style === 'picture' && (
          <line x1={-iconW/2} y1={0} x2={iconW/2} y2={0} stroke={strokeColor} strokeWidth={1.5} />
        )}
        {style === 'arched' && (
          <>
            <path d={`M ${-iconW/2} 0 Q 0 ${-iconH*0.9} ${iconW/2} 0`} fill="none" stroke={strokeColor} strokeWidth={1.2} />
            <line x1={0} y1={-iconH/2} x2={0} y2={iconH/2} stroke={strokeColor} strokeWidth={1} />
          </>
        )}
        {(style === 'casement' || style === 'clerestory') && (
          <>
            <line x1={0} y1={-iconH/2} x2={0} y2={iconH/2} stroke={strokeColor} strokeWidth={1} />
            <line x1={-iconW/2} y1={0} x2={iconW/2} y2={0} stroke={strokeColor} strokeWidth={1} />
          </>
        )}
      </g>
    );
  }

  function renderFurnitureItem(item, key) {
    const { w, d } = furnitureFootprint(item);
    const cx = item.x * SCALE;
    const cy = item.y * SCALE;
    const pw = w * SCALE;
    const ph = d * SCALE;
    const rotDeg = item.rotation ?? 0;
    const isSelected    = item.id === selectedId;
    const isOverlapping = overlappingFurnIds.has(item.id);
    const baseColor = item.color || FURNITURE_CATALOG[item.type]?.color || '#888888';
    const label    = FURNITURE_CATALOG[item.type]?.shortCode || item.type.slice(0, 4).toUpperCase();
    const fontSize = Math.max(7, Math.min(pw, ph) * 0.28);
    const stroke      = isOverlapping ? '#EF4444' : isSelected ? selAccent : itemBdr;
    const strokeWidth = isOverlapping ? 3 : isSelected ? 2.5 : 1;
    const handleOffsetPx = ph / 2 + ROTATE_HANDLE_OFFSET;
    const isRound = item.type === 'dining_round' || item.type === 'indoor_plant';
    return (
      <g key={key} transform={`translate(${cx}, ${cy}) rotate(${rotDeg})`}>
        {isRound ? (
          <ellipse cx={0} cy={0} rx={pw/2} ry={ph/2}
            fill={baseColor} fillOpacity={isSelected ? 0.92 : 0.72}
            stroke={stroke} strokeWidth={strokeWidth} />
        ) : (
          <rect x={-pw/2} y={-ph/2} width={pw} height={ph}
            fill={baseColor} fillOpacity={item.type === 'rug' ? (isSelected ? 0.65 : 0.42) : (isSelected ? 0.92 : 0.72)}
            stroke={stroke} strokeWidth={strokeWidth}
            strokeDasharray={item.type === 'rug' ? '5 3' : undefined} rx={3} />
        )}
        {(item.type === 'bed' || item.type === 'king_bed') && pw > 24 && ph > 24 && (
          <>
            <rect x={-pw*0.38} y={-ph*0.42} width={pw*0.32} height={ph*0.18} rx={2}
              fill="rgba(255,255,255,0.22)" stroke="none" style={{ pointerEvents: 'none' }} />
            <rect x={pw*0.06} y={-ph*0.42} width={pw*0.32} height={ph*0.18} rx={2}
              fill="rgba(255,255,255,0.22)" stroke="none" style={{ pointerEvents: 'none' }} />
          </>
        )}
        {item.type === 'stove' && pw > 16 && ph > 16 && (
          <>
            <circle cx={-pw*0.22} cy={-ph*0.2} r={Math.min(pw,ph)*0.11} fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth={1} />
            <circle cx={pw*0.22} cy={-ph*0.2} r={Math.min(pw,ph)*0.11} fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth={1} />
            <circle cx={-pw*0.22} cy={ph*0.2} r={Math.min(pw,ph)*0.11} fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth={1} />
            <circle cx={pw*0.22} cy={ph*0.2} r={Math.min(pw,ph)*0.11} fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth={1} />
          </>
        )}
        {item.type === 'bathtub' && pw > 24 && ph > 16 && (
          <rect x={-pw*0.4} y={-ph*0.34} width={pw*0.8} height={ph*0.68} rx={ph*0.28}
            fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth={1} style={{ pointerEvents: 'none' }} />
        )}
        {isSelected && !isOverlapping && (
          <rect x={-pw/2-4} y={-ph/2-4} width={pw+8} height={ph+8}
            fill="none" stroke={selAccent} strokeWidth={1.5} strokeDasharray="5 3" rx={4} opacity={0.7} />
        )}
        {isOverlapping && (
          <rect x={-pw/2-4} y={-ph/2-4} width={pw+8} height={ph+8}
            fill="none" stroke="#EF4444" strokeWidth={2} strokeDasharray="5 3" rx={4} opacity={0.75} />
        )}
        <text x={0} y={fontSize * 0.38} textAnchor="middle" fontSize={fontSize}
          fill="rgba(255,255,255,0.92)" fontWeight="700" fontFamily="system-ui, sans-serif"
          style={{ pointerEvents: 'none', userSelect: 'none' }}>
          {label}
        </text>
        {isSelected && mode === 'select' && (
          <>
            <line x1={0} y1={-ph/2} x2={0} y2={-handleOffsetPx}
              stroke={selAccent} strokeWidth={1.5} strokeDasharray="3 3"
              style={{ pointerEvents: 'none' }} />
            <circle cx={0} cy={-handleOffsetPx} r={7}
              fill={selAccent} fillOpacity={0.95} stroke="white" strokeWidth={1.5}
              style={{ cursor: 'grab' }} />
            <text x={11} y={-handleOffsetPx+4} fontSize={9} fill={selAccent}
              fontFamily="JetBrains Mono, monospace" fontWeight="600"
              style={{ pointerEvents: 'none', userSelect: 'none' }}>
              {Math.round(rotDeg)}°
            </text>
          </>
        )}
      </g>
    );
  }

  function renderStairItem(item, key) {
    const isSelected = item.id === selectedId;
    const isInvalid = invalidStairIds.has(item.id);

    const isFiniteNumber = (value) => Number.isFinite(value);
    if (!isFiniteNumber(item.x) || !isFiniteNumber(item.y) || !isFiniteNumber(item.run) || !isFiniteNumber(item.width)) {
      console.warn("Invalid stair dimensions/coordinates:", item);
      return null;
    }

    const polys = getStairPolygons(item);
    const rotDeg = item.rotation ?? 0;
    const isSpiral = item.type === 'spiral';
    const halfTopPx = isSpiral ? getSpiralRadius(item) * SCALE : ((item.run ?? 3) * SCALE) / 2;
    const handleOffsetPx = halfTopPx + ROTATE_HANDLE_OFFSET;
    const stairStroke = isInvalid ? '#EF4444' : isSelected ? selAccent : itemBdr;
    const stairFill = item.color || '#8b6b45';

    return (
      <g key={key}>
        {isSpiral ? (() => {
          const rPx = getSpiralRadius(item) * SCALE;
          const steps = Math.max(10, Math.min(20, item.stepCount ?? 15));
          const spokes = [];
          for (let i = 0; i < steps; i++) {
            const a = (i / steps) * Math.PI * 2;
            spokes.push(
              <line key={i} x1={0} y1={0} x2={Math.cos(a) * rPx} y2={Math.sin(a) * rPx}
                stroke="rgba(255,255,255,0.42)" strokeWidth={1} style={{ pointerEvents: 'none' }} />
            );
          }
          return (
            <g transform={`translate(${item.x * SCALE}, ${item.y * SCALE}) rotate(${rotDeg})`}>
              <circle cx={0} cy={0} r={rPx}
                fill={stairFill} fillOpacity={isSelected ? 0.92 : 0.72}
                stroke={stairStroke} strokeWidth={isInvalid ? 3 : isSelected ? 2.5 : 1.2} />
              {spokes}
              <circle cx={0} cy={0} r={Math.max(4, rPx * 0.14)} fill="rgba(255,255,255,0.75)" stroke={stairStroke} strokeWidth={1} />
            </g>
          );
        })() : polys.map((poly, idx) => {
          const pts = poly.map(p => `${p.x * SCALE},${p.y * SCALE}`).join(' ');
          return (
            <polygon key={idx} points={pts}
              fill={stairFill} fillOpacity={isSelected ? 0.92 : 0.72}
              stroke={stairStroke}
              strokeWidth={isInvalid ? 3 : isSelected ? 2.5 : 1}
            />
          );
        })}
        {isSelected && mode === 'select' && (
          <g transform={`translate(${item.x * SCALE}, ${item.y * SCALE}) rotate(${rotDeg})`}>
            <line x1={0} y1={-halfTopPx} x2={0} y2={-handleOffsetPx} stroke={selAccent} strokeWidth={1.5} strokeDasharray="3 3" />
            <circle cx={0} cy={-handleOffsetPx} r={7} fill={selAccent} fillOpacity={0.95} stroke="white" strokeWidth={1.5} style={{ cursor: 'grab' }} />
            <text x={11} y={-handleOffsetPx+4} fontSize={9} fill={selAccent} fontFamily="JetBrains Mono, monospace" fontWeight="600" style={{ pointerEvents: 'none', userSelect: 'none' }}>
              {Math.round(rotDeg)}°
            </text>
          </g>
        )}
      </g>
    );
  }

  // Ghost preview
  const ghostRect = (() => {
    if (mode === 'furniture' && ghostPos && ghostLoopId && selectedFurnitureType) {
      const cat = FURNITURE_CATALOG[selectedFurnitureType];
      if (!cat) return null;
      const ghostItem = { id: 'ghost', type: selectedFurnitureType, x: ghostPos.x, y: ghostPos.y, rotation: 0, roomId: ghostLoopId };
      const pw = cat.footprintW * SCALE;
      const ph = cat.footprintD * SCALE;
      
      let isGhostInvalid = false;
      for (const wall of walls) {
        if (checkFurnitureWallOverlap(ghostItem, wall)) { isGhostInvalid = true; break; }
      }
      if (!isGhostInvalid) {
        for (const f of furniture) {
          if (f.roomId === ghostLoopId && checkFurnitureOverlap(ghostItem, f)) { isGhostInvalid = true; break; }
        }
      }

      return (
        <rect x={ghostPos.x * SCALE - pw/2} y={ghostPos.y * SCALE - ph/2}
          width={pw} height={ph} fill={isGhostInvalid ? '#EF4444' : cat.color} fillOpacity={0.28}
          stroke={isGhostInvalid ? '#EF4444' : cat.color} strokeWidth={1.5} strokeDasharray="6 3" rx={3}
          style={{ pointerEvents: 'none' }} />
      );
    }
    if (mode === 'stairs' && ghostPos && ghostLoopId && selectedStairType) {
      const cat = STAIR_CATALOG[selectedStairType];
      if (!cat) return null;
      const ghostStair = { id: 'ghost-stair', type: selectedStairType, x: ghostPos.x, y: ghostPos.y, rotation: 0, width: 1.1, run: 3.0, landingLength: 1.1, turnDirection: 'left' };
      
      const isFiniteNumber = (value) => Number.isFinite(value);
      if (!isFiniteNumber(ghostStair.x) || !isFiniteNumber(ghostStair.y)) {
        console.warn("Invalid stair preview coordinates:", ghostStair);
        return null;
      }

      let isGhostInvalid = false;
      for (const wall of walls) {
        if (checkStairWallOverlap(ghostStair, wall)) { isGhostInvalid = true; break; }
      }
      if (!isGhostInvalid) {
        for (const f of furniture) {
          if (checkStairFurnitureOverlap(ghostStair, f)) { isGhostInvalid = true; break; }
        }
      }
      if (!isGhostInvalid) {
        for (const s of stairs) {
          if (checkStairOverlap(ghostStair, s)) { isGhostInvalid = true; break; }
        }
      }
      if (!isGhostInvalid) {
        let inAnyRoom = false;
        for (const loop of closedLoops) {
          if (checkStairInRoom(ghostStair, loop.points)) { inAnyRoom = true; break; }
        }
        if (!inAnyRoom) isGhostInvalid = true;
      }

      const polys = getStairPolygons(ghostStair);
      return (
        <g style={{ pointerEvents: 'none' }}>
          {polys.map((poly, idx) => {
            const pts = poly.map(p => `${p.x * SCALE},${p.y * SCALE}`).join(' ');
            return (
              <polygon key={idx} points={pts}
                fill={isGhostInvalid ? '#EF4444' : '#8b6b45'} fillOpacity={0.28}
                stroke={isGhostInvalid ? '#EF4444' : '#8b6b45'} strokeWidth={1.5} strokeDasharray="6 3"
              />
            );
          })}
        </g>
      );
    }
    return null;
  })();

  let cursorStyle = 'crosshair';
  if (mode === 'door' || mode === 'window') cursorStyle = hoveredWallId ? 'cell' : 'not-allowed';
  else if (mode === 'furniture' || mode === 'stairs') cursorStyle = ghostLoopId ? 'copy' : 'not-allowed';
  else if (mode === 'measure') cursorStyle = 'crosshair';
  else if (mode === 'select') {
    if (dragTarget?.type === 'furniture-rotate' || dragTarget?.type === 'stair-rotate') cursorStyle = 'grab';
    else if (dragTarget) cursorStyle = 'grabbing';
    else cursorStyle = 'default';
  }

  // Dynamic CSS grid alignment matching active zoom, pan & snap increment
  const effectiveGridStep = gridStep > 0 ? gridStep : 0.25;
  let fineGridPx = effectiveGridStep * SCALE * zoom;
  while (fineGridPx < 8) fineGridPx *= 2;
  let boldGridPx = (effectiveGridStep === 0.5 ? 2.5 : 1.0) * SCALE * zoom;
  while (boldGridPx < fineGridPx * 2) boldGridPx *= 2;

  const coordDecimals = gridStep === 0.5 ? 1 : 2;
  const activeSnapPreset = SNAP_PRESETS.find((p) => p.value === gridStep) || SNAP_PRESETS[2];
  const cycleGridStep = () => {
    if (!onChangeGridStep) return;
    const idx = SNAP_PRESETS.findIndex((p) => p.value === gridStep);
    const next = SNAP_PRESETS[(idx + 1) % SNAP_PRESETS.length];
    onChangeGridStep(next.value);
  };

  // Preview wall endpoint respecting active typed numeric length buffer
  const typedLenNum = Number(lengthInput);
  const drawPreviewEnd =
    isDrawing && startPoint && currentPoint
      ? (lengthInput.length > 0 && Number.isFinite(typedLenNum) && typedLenNum >= 0.1
          ? computePointAtDistanceAndAngle(startPoint, currentPoint, typedLenNum)
          : currentPoint)
      : null;

  const activeMeasureData =
    measureState && measureState.p1 && measureState.p2
      ? computeTapeMeasurement(measureState.p1, measureState.p2)
      : null;

  return (
    <div className="canvas-2d-container" ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={() => {
        setCursorWorld(null);
        if (!isDrawing) setOsnapTarget(null);
      }}
      onWheel={handleWheel}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        touchAction: 'none',
        cursor:
          panDragRef.current ? 'grabbing' :
          (spaceHeldRef.current ? 'grab' : cursorStyle),
        position: 'relative',
        overflow: 'hidden',
        backgroundSize: `${fineGridPx}px ${fineGridPx}px, ${fineGridPx}px ${fineGridPx}px, ${boldGridPx}px ${boldGridPx}px, ${boldGridPx}px ${boldGridPx}px`,
        backgroundPosition: `calc(50% + ${pan.x}px) calc(50% + ${pan.y}px)`,
      }}>
      <svg width="100%" height="100%" style={{ display: 'block' }}>
        {/* Single transform group — all draw coords in world*SCALE space */}
        <g transform={`translate(${containerSize.w / 2 + pan.x}, ${containerSize.h / 2 + pan.y}) scale(${zoom})`}>
        {/* ---- Below-floor reference guide (non-interactive, faded grey dashes) ---- */}
        {!isGroundFloor && belowFloorWalls.map((wall) => (
          <line
            key={`ref-${wall.id}`}
            x1={wall.start.x * SCALE} y1={wall.start.y * SCALE}
            x2={wall.end.x   * SCALE} y2={wall.end.y   * SCALE}
            stroke="#94a3b8"
            strokeWidth={Math.max(1.5, (wall.thickness ?? 0.2) * SCALE * 0.5)}
            strokeLinecap="round"
            strokeDasharray="6 5"
            opacity={0.35}
            style={{ pointerEvents: 'none' }}
          />
        ))}

        {/* Room fills */}
        {closedLoops.map((loop) => (
          <polygon key={loop.id}
            points={loop.points.map((p) => `${p.x * SCALE},${p.y * SCALE}`).join(' ')}
            fill={loop.id === selectedId ? selFillTint : roomBase}
            stroke="none" style={{ pointerEvents: 'none' }} />
        ))}

        {/* Furniture */}
        {furniture.map((item, idx) => renderFurnitureItem(item, `furn-${item.id ?? idx}`))}

        {/* Stairs */}
        {stairs.map((item, idx) => renderStairItem(item, `stair-${item.id ?? idx}`))}

        {/* Ghost preview */}
        {ghostRect}

        {/* Walls */}
        {walls.map((wall) => {
          const isSel = wall.id === selectedId;
          const isHov = wall.id === hoveredWallId;
          const isUnsupported = unsupportedWallIds.has(wall.id);
          const baseColor = wall.material?.color || materials.wallColor || (isLight ? '#232623' : '#E5E7EB');
          const stroke = isSel ? selAccent : isHov ? selHover : baseColor;
          const wallPxW = (wall.thickness ?? 0.2) * SCALE;
          return (
            <React.Fragment key={wall.id}>
              {/* Unsupported-wall warning outline — drawn behind the wall line */}
              {isUnsupported && (
                <line
                  x1={wall.start.x * SCALE} y1={wall.start.y * SCALE}
                  x2={wall.end.x   * SCALE} y2={wall.end.y   * SCALE}
                  stroke="#EF4444"
                  strokeWidth={wallPxW + 6}
                  strokeLinecap="round"
                  strokeDasharray="7 4"
                  opacity={0.75}
                  style={{ pointerEvents: 'none' }}
                />
              )}
              {/* Crisp dark casing stroke in Light Paper mode so pale wall colors remain vivid */}
              {isLight && !isSel && !isHov && (
                <line
                  x1={wall.start.x * SCALE} y1={wall.start.y * SCALE}
                  x2={wall.end.x   * SCALE} y2={wall.end.y   * SCALE}
                  stroke="#363A35"
                  strokeWidth={wallPxW + 2.2}
                  strokeLinecap="round"
                  style={{ pointerEvents: 'none' }}
                />
              )}
              <line
                x1={wall.start.x * SCALE} y1={wall.start.y * SCALE}
                x2={wall.end.x   * SCALE} y2={wall.end.y   * SCALE}
                stroke={stroke} strokeWidth={wallPxW} strokeLinecap="round"
              />
            </React.Fragment>
          );
        })}

        {/* Wall endpoint dots */}
        {walls.map((wall) => {
          const isSel = wall.id === selectedId;
          const r = isSel ? 6 : 4;
          const fill = isSel ? selAccent : epFillColor;
          return (
            <React.Fragment key={`ep-${wall.id}`}>
              <circle cx={wall.start.x * SCALE} cy={wall.start.y * SCALE} r={r} fill={fill} />
              <circle cx={wall.end.x   * SCALE} cy={wall.end.y   * SCALE} r={r} fill={fill} />
            </React.Fragment>
          );
        })}

        {/* Wall-draw preview + Live length & angle CAD readout */}
        {isDrawing && startPoint && drawPreviewEnd && (() => {
          const dx = drawPreviewEnd.x - startPoint.x;
          const dy = drawPreviewEnd.y - startPoint.y;
          const len = Math.hypot(dx, dy);
          const deg = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360);
          const mx = ((startPoint.x + drawPreviewEnd.x) / 2) * SCALE;
          const my = ((startPoint.y + drawPreviewEnd.y) / 2) * SCALE - 18 / zoom;
          const hasTyped = lengthInput.length > 0;
          const badgeLabel = hasTyped
            ? `LEN ${lengthInput}m · ↵`
            : `${len.toFixed(2)}m · ${deg}°${orthoHeld ? ' · ORTHO' : ''}`;
          const badgeW = Math.max(96, badgeLabel.length * 7 + 16);
          return (
            <g style={{ pointerEvents: 'none' }}>
              <line
                x1={startPoint.x * SCALE} y1={startPoint.y * SCALE}
                x2={drawPreviewEnd.x * SCALE} y2={drawPreviewEnd.y * SCALE}
                stroke={selAccent} strokeWidth={0.2 * SCALE} strokeLinecap="round" strokeDasharray="4 4"
              />
              {(len > 0.05 || hasTyped) && (
                <g transform={`translate(${mx}, ${my}) scale(${1 / zoom})`}>
                  <rect x={-badgeW / 2} y={-11} width={badgeW} height={21} rx={3}
                    fill={isLight ? '#181A18' : '#131618'} stroke={selAccent} strokeWidth={1.2} />
                  <text x={0} y={3} textAnchor="middle" fontSize={10.5} fontWeight="600"
                    fontFamily="JetBrains Mono, monospace" fill={isLight ? '#F7F6F2' : '#E3E7E6'}>
                    {badgeLabel}
                  </text>
                </g>
              )}
            </g>
          );
        })()}

        {/* Doors */}
        {doors.map((door, idx) => renderDoorIcon(door, `door-${door.id ?? idx}`))}

        {/* Windows */}
        {windows.map((win, idx) => renderWindowIcon(win, `win-${win.id ?? idx}`))}

        {/* Live CAD Annotations (Wall lengths + Room area tags) */}
        {showAnnotations && (
          <g style={{ pointerEvents: 'none' }}>
            {walls.map((w) => {
              const lenM = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
              if (lenM < 0.45) return null;
              const x1 = w.start.x * SCALE;
              const y1 = w.start.y * SCALE;
              const x2 = w.end.x * SCALE;
              const y2 = w.end.y * SCALE;
              const dx = x2 - x1;
              const dy = y2 - y1;
              const pxLen = Math.hypot(dx, dy) || 1;
              const nx = -dy / pxLen;
              const ny = dx / pxLen;
              const offsetPx = 15 / zoom;
              const mx = (x1 + x2) / 2 + nx * offsetPx;
              const my = (y1 + y2) / 2 + ny * offsetPx;
              let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
              if (deg > 90 || deg < -90) deg += 180;
              return (
                <g key={`dim-${w.id}`} transform={`translate(${mx}, ${my}) rotate(${deg}) scale(${1 / zoom})`}>
                  <rect x={-22} y={-8} width={44} height={15} rx={2}
                    fill={isLight ? 'rgba(246, 245, 240, 0.85)' : 'rgba(16, 19, 21, 0.82)'} />
                  <text x={0} y={2.5} textAnchor="middle" fontSize={9.5} fontWeight="600"
                    fontFamily="JetBrains Mono, monospace" fill={isLight ? '#545852' : '#99A2A1'}>
                    {lenM.toFixed(2)}m
                  </text>
                </g>
              );
            })}

            {closedLoops.map((loop, idx) => {
              if (!loop?.bounds) return null;
              const cx = loop.bounds.centerX * SCALE;
              const cy = loop.bounds.centerY * SCALE;
              const customName = rooms.find((r) => r.id === loop.id)?.name?.trim();
              const prefix = customName || `RM ${String(idx + 1).padStart(2, '0')}`;
              const label = `${prefix} · ${(loop.area || 0).toFixed(1)} m²`;
              const pillW = Math.max(82, label.length * 6.5 + 14);
              return (
                <g key={`rmlbl-${loop.id}`} transform={`translate(${cx}, ${cy}) scale(${1 / zoom})`}>
                  <rect x={-pillW / 2} y={-10} width={pillW} height={19} rx={3}
                    fill={isLight ? 'rgba(247, 246, 242, 0.90)' : 'rgba(19, 22, 24, 0.86)'}
                    stroke={isLight ? 'rgba(13, 148, 136, 0.28)' : 'rgba(47, 196, 151, 0.28)'}
                    strokeWidth={1} />
                  <text x={0} y={2.5} textAnchor="middle" fontSize={9.5} fontWeight="600"
                    fontFamily="JetBrains Mono, monospace" fill={selAccent}>
                    {label}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {/* OSNAP Endpoint / Midpoint Indicator */}
        {osnapTarget && (
          <g transform={`translate(${osnapTarget.x * SCALE}, ${osnapTarget.y * SCALE}) scale(${1 / zoom})`} style={{ pointerEvents: 'none' }}>
            {osnapTarget.kind === 'end' ? (
              <rect x={-6} y={-6} width={12} height={12} fill="none" stroke={selAccent} strokeWidth={2} />
            ) : (
              <polygon points="0,-7 7,0 0,7 -7,0" fill="none" stroke={winColor} strokeWidth={2} />
            )}
            <rect x={9} y={-8} width={28} height={15} rx={2}
              fill={isLight ? '#181A18' : '#131618'} stroke={osnapTarget.kind === 'end' ? selAccent : winColor} strokeWidth={1} />
            <text x={23} y={2.5} textAnchor="middle" fontSize={8.5} fontWeight="700"
              fontFamily="JetBrains Mono, monospace" fill={osnapTarget.kind === 'end' ? selAccent : winColor}>
              {osnapTarget.kind === 'end' ? 'END' : 'MID'}
            </text>
          </g>
        )}

        {/* Interactive Tape Measure Overlay */}
        {mode === 'measure' && measureState && activeMeasureData && (() => {
          const x1 = measureState.p1.x * SCALE;
          const y1 = measureState.p1.y * SCALE;
          const x2 = measureState.p2.x * SCALE;
          const y2 = measureState.p2.y * SCALE;
          const mx = activeMeasureData.midX * SCALE;
          const my = activeMeasureData.midY * SCALE;
          const txt = `${activeMeasureData.length.toFixed(2)}m (ΔX ${activeMeasureData.absDx.toFixed(2)} · ΔY ${activeMeasureData.absDy.toFixed(2)} · ${activeMeasureData.angleDeg}°)`;
          const boxW = Math.max(150, txt.length * 6.4 + 18);
          return (
            <g style={{ pointerEvents: 'none' }}>
              {/* X/Y projection triangle legs */}
              <line x1={x1} y1={y1} x2={x2} y2={y1} stroke={winColor} strokeWidth={1.2 / zoom} strokeDasharray={`${4 / zoom} ${4 / zoom}`} opacity={0.6} />
              <line x1={x2} y1={y1} x2={x2} y2={y2} stroke={winColor} strokeWidth={1.2 / zoom} strokeDasharray={`${4 / zoom} ${4 / zoom}`} opacity={0.6} />
              {/* Primary distance ray */}
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={doorAccent} strokeWidth={2 / zoom} />
              <circle cx={x1} cy={y1} r={4.5 / zoom} fill={doorAccent} />
              <circle cx={x2} cy={y2} r={4.5 / zoom} fill={doorAccent} />
              {activeMeasureData.length > 0.02 && (
                <g transform={`translate(${mx}, ${my - 18 / zoom}) scale(${1 / zoom})`}>
                  <rect x={-boxW / 2} y={-11} width={boxW} height={21} rx={3}
                    fill={isLight ? '#181A18' : '#131618'} stroke={doorAccent} strokeWidth={1.2} />
                  <text x={0} y={3} textAnchor="middle" fontSize={10} fontWeight="600"
                    fontFamily="JetBrains Mono, monospace" fill={isLight ? '#F7F6F2' : '#E3E7E6'}>
                    {txt}
                  </text>
                </g>
              )}
            </g>
          );
        })()}

        </g>{/* end pan/zoom group */}
      </svg>

      {/* ---- Floating 2D Architectural HUD ---- */}
      <div
        className="canvas2d-zoom-dock"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          id="canvas2d-zoom-out"
          className="canvas2d-zoom-btn"
          title="Zoom Out"
          aria-label="Zoom Out"
          onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z / 1.25))}
        >
          <Minus size={13} />
        </button>
        <span className="canvas2d-zoom-pct" title="Current 2D viewport zoom">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          id="canvas2d-zoom-in"
          className="canvas2d-zoom-btn"
          title="Zoom In"
          aria-label="Zoom In"
          onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z * 1.25))}
        >
          <Plus size={13} />
        </button>
        <div className="canvas2d-zoom-sep" aria-hidden="true" />
        <button
          type="button"
          id="canvas2d-zoom-reset"
          className="canvas2d-zoom-btn"
          title="Reset View"
          aria-label="Reset 2D View"
          onClick={() => { setPan({ x: 0, y: 0 }); setZoom(1.0); }}
        >
          <Maximize2 size={12} />
        </button>
      </div>

      {/* Interactive architectural datum bar (Snap preset + Dimensions toggle) */}
      <div
        className="canvas2d-datum-tag canvas2d-datum-bar"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <span>PLAN 2D</span>
        <span className="canvas2d-datum-dot" aria-hidden="true">·</span>
        {onChangeGridStep ? (
          <button
            type="button"
            className="canvas2d-snap-btn"
            onClick={cycleGridStep}
            title="Click to cycle grid snap resolution (0.10m / 0.25m / 0.50m / Free)"
          >
            <span>{gridStep > 0 ? `${activeSnapPreset.shortLabel} SNAP` : 'FREE SNAP'}</span>
          </button>
        ) : (
          <span>0.50m SNAP</span>
        )}
        {onToggleAnnotations && (
          <>
            <span className="canvas2d-datum-dot" aria-hidden="true">·</span>
            <button
              type="button"
              className={`canvas2d-anno-btn ${showAnnotations ? 'active' : ''}`}
              onClick={onToggleAnnotations}
              title="Toggle wall length & room area labels on canvas"
              aria-pressed={showAnnotations}
            >
              <Tag size={10} aria-hidden="true" />
              <span>DIMS</span>
            </button>
          </>
        )}
        {mode === 'measure' && (
          <>
            <span className="canvas2d-datum-dot" aria-hidden="true">·</span>
            <span className="canvas2d-ortho-pill">
              <Ruler size={10} aria-hidden="true" />
              <span>TAPE</span>
            </span>
          </>
        )}
      </div>

      {/* Bottom-right live coordinates + dynamic graphic scale bar */}
      <div className="canvas2d-scale-hud" aria-hidden="true">
        {(orthoHeld && (isDrawing || mode === 'measure' || dragTarget?.type === 'endpoint')) && (
          <span className="canvas2d-ortho-pill">ORTHO 45°</span>
        )}
        {cursorWorld && (
          <span className="canvas2d-coords">
            X {cursorWorld.x >= 0 ? '+' : ''}{cursorWorld.x.toFixed(coordDecimals)}m · Y {cursorWorld.y >= 0 ? '+' : ''}{cursorWorld.y.toFixed(coordDecimals)}m
          </span>
        )}
        <div className="canvas2d-scale-bar-wrap">
          <div className="canvas2d-scale-bar" style={{ width: `${Math.max(24, Math.min(140, SCALE * zoom))}px` }} />
          <span className="canvas2d-scale-lbl">1.0 m</span>
        </div>
      </div>

      {/* Empty Canvas Quick-Start Card */}
      {!hasContent && !hintDismissed && (
        <div
          className="canvas2d-quickstart"
          onPointerDown={(e) => e.stopPropagation()}
          role="region"
          aria-label="Quick start guide"
        >
          <div className="canvas2d-quickstart-head">
            <span className="canvas2d-quickstart-title">
              <Compass size={13} aria-hidden="true" />
              <span>Quick Start</span>
            </span>
            {onDismissHint && (
              <button
                type="button"
                className="canvas2d-quickstart-close"
                onClick={onDismissHint}
                aria-label="Dismiss quick start hint"
              >
                <X size={13} />
              </button>
            )}
          </div>
          <ol className="canvas2d-quickstart-steps">
            <li>Switch to <strong>Wall</strong> (<kbd>W</kbd>) and drag 4 connected segments to enclose a room.</li>
            <li>Select the closed floor in <strong>Select</strong> (<kbd>S</kbd>) to enable a roof or pick finishes.</li>
            <li>Place <strong>Doors</strong> (<kbd>D</kbd>), <strong>Windows</strong> (<kbd>N</kbd>), or furniture inside rooms.</li>
          </ol>
        </div>
      )}
    </div>
  );
}
