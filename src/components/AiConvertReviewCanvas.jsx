/**
 * AiConvertReviewCanvas.jsx — 2D wireframe review canvas for AI-detected geometry.
 *
 * Renders walls, rooms, doors, and windows as an interactive 2D wireframe.
 * Supports zoom and pan. Clicking selects items for inspection.
 * Does NOT allow dragging geometry — corrections via the inspector panel only.
 */

import React, { useRef, useEffect, useCallback, useState, useMemo } from 'react';

import { STAIR_CATALOG, getStairOutline } from '../utils/stairs';
import { furnitureCorners } from '../utils/furniture';

// Color scheme for review canvas
const COLORS = {
  wall:     '#6BA3D6',   // blue
  wallDis:  '#4a5568',   // disabled wall
  room:     'rgba(72, 187, 120, 0.18)', // translucent green
  roomBdr:  'rgba(72, 187, 120, 0.5)',
  door:     '#F6AD55',   // orange
  window:   '#63E5E0',   // cyan
  ignored:  '#718096',   // gray
  selected: '#14B8A6',   // accent teal
  endpoint: '#90CDF4',
};

const CANVAS_BG     = '#12141A';
const GRID_COLOR    = 'rgba(255,255,255,0.04)';
const LABEL_COLOR   = '#A0AEC0';

// ---------------------------------------------------------------------------
export default function AiConvertReviewCanvas({
  walls         = [],
  rooms         = [],
  furniture     = [],
  openings      = [],  // { type, wallId, position, width, ... }
  imageWidth    = 1,   // original image dimensions (for world↔canvas scaling)
  imageHeight   = 1,
  selectedId,
  onSelect,
  // Review mutation callbacks
  onToggleWall,      // (wallId) → toggle enabled/disabled
  onChangeOpening,   // (id, newType) → 'door' | 'window' | 'ignore'
  onRenameRoom,      // (roomId, name)
  onDeleteRoom,      // (roomId)
}) {
  const canvasRef  = useRef(null);
  const stateRef   = useRef({
    pan:    { x: 0, y: 0 },
    zoom:   1,
    isPanning: false,
    panStart: null,
    panOrigin: null,
  });
  const [, forceUpdate] = useState(0);

  // Compute world bounds from walls
  const worldBounds = useMemo(() => {
    if (!walls.length) return { minX: -5, maxX: 5, minY: -5, maxY: 5 };
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const w of walls) {
      minX = Math.min(minX, w.start.x, w.end.x);
      maxX = Math.max(maxX, w.start.x, w.end.x);
      minY = Math.min(minY, w.start.y, w.end.y);
      maxY = Math.max(maxY, w.start.y, w.end.y);
    }
    const pad = Math.max((maxX - minX), (maxY - minY)) * 0.1 + 0.5;
    return { minX: minX - pad, maxX: maxX + pad, minY: minY - pad, maxY: maxY + pad };
  }, [walls]);

  // ---- Coordinate transforms ----
  function worldToCanvas(wx, wy, canvas) {
    const { pan, zoom } = stateRef.current;
    const { minX, maxX, minY, maxY } = worldBounds;
    const scale = Math.min(canvas.width, canvas.height) / Math.max(maxX - minX, maxY - minY, 1);
    const cx = canvas.width / 2 + (wx - (minX + maxX) / 2) * scale * zoom + pan.x;
    const cy = canvas.height / 2 + (wy - (minY + maxY) / 2) * scale * zoom + pan.y;
    return { x: cx, y: cy };
  }

  function canvasToWorld(cx, cy, canvas) {
    const { pan, zoom } = stateRef.current;
    const { minX, maxX, minY, maxY } = worldBounds;
    const scale = Math.min(canvas.width, canvas.height) / Math.max(maxX - minX, maxY - minY, 1);
    const wx = (cx - canvas.width / 2 - pan.x) / (scale * zoom) + (minX + maxX) / 2;
    const wy = ((cy - canvas.height / 2 - pan.y) / (scale * zoom)) + (minY + maxY) / 2;
    return { x: wx, y: wy };
  }

  // Disabled wall set
  const disabledWalls = useMemo(() => {
    const s = new Set();
    walls.forEach((w) => { if (w._disabled) s.add(w.id); });
    return s;
  }, [walls]);

  // Ignored openings
  const ignoredOpenings = useMemo(() => {
    const s = new Set();
    openings.forEach((o) => { if (o.type === 'ignore') s.add(o.id); });
    return s;
  }, [openings]);

  // ---- Draw ----
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const { width: W, height: H } = canvas;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = CANVAS_BG;
    ctx.fillRect(0, 0, W, H);

    // Grid
    _drawGrid(ctx, W, H, worldBounds, stateRef.current);

    // Room fills
    for (const room of rooms) {
      const loop = room._loop;
      if (!loop || !loop.points) continue;
      const pts = loop.points.map((p) => worldToCanvas(p.x, p.y, canvas));
      if (pts.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      ctx.fillStyle   = room.id === selectedId ? 'rgba(20,184,166,0.18)' : COLORS.room;
      ctx.strokeStyle = room.id === selectedId ? COLORS.selected : COLORS.roomBdr;
      ctx.lineWidth   = 1;
      ctx.fill();
      ctx.stroke();
    }

    for (const item of furniture) {
      const footprint = STAIR_CATALOG[item.type] ? getStairOutline(item) : furnitureCorners(item);
      const points = footprint.map(p => worldToCanvas(p.x, p.y, canvas));
      ctx.beginPath();
      points.forEach((p,i) => i === 0 ? ctx.moveTo(p.x,p.y) : ctx.lineTo(p.x,p.y));
      ctx.closePath();
      const pending = item.needsReview && item.excluded;
      ctx.setLineDash(pending ? [4, 3] : []);
      ctx.strokeStyle = pending ? '#e9bb70' : '#d5a5f1';
      ctx.stroke();
      ctx.setLineDash([]);
      const center = worldToCanvas(item.x, item.y, canvas);
      ctx.fillStyle = '#e7c8f8';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      const label = STAIR_CATALOG[item.type] ? 'stairs' : item.type;
      ctx.fillText(pending ? label + '?' : label, center.x, center.y);
    }

    // Walls
    for (const wall of walls) {
      const s = worldToCanvas(wall.start.x, wall.start.y, canvas);
      const e = worldToCanvas(wall.end.x,   wall.end.y,   canvas);
      const disabled  = disabledWalls.has(wall.id);
      const isSelected = wall.id === selectedId;

      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(e.x, e.y);
      ctx.strokeStyle = isSelected ? COLORS.selected : (disabled ? COLORS.wallDis : COLORS.wall);
      ctx.lineWidth   = isSelected ? 3 : (disabled ? 1 : 2);
      ctx.globalAlpha = disabled ? 0.4 : 1;
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Endpoints
      ctx.beginPath();
      ctx.arc(s.x, s.y, 3, 0, Math.PI * 2);
      ctx.arc(e.x, e.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = isSelected ? COLORS.selected : COLORS.endpoint;
      ctx.fill();
    }

    // Openings (doors and windows)
    for (const op of openings) {
      const wall = walls.find((w) => w.id === op.wallId);
      if (!wall) continue;

      const s  = worldToCanvas(wall.start.x, wall.start.y, canvas);
      const e  = worldToCanvas(wall.end.x,   wall.end.y,   canvas);
      const t  = op.position;
      const cx = s.x + t * (e.x - s.x);
      const cy = s.y + t * (e.y - s.y);

      const wallLenPx = Math.hypot(e.x - s.x, e.y - s.y);
      const wallLenM  = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
      const scale     = wallLenM > 0 ? wallLenPx / wallLenM : 1;
      const halfW     = (op.width / 2) * scale;

      const dx = (e.x - s.x) / (wallLenPx || 1);
      const dy = (e.y - s.y) / (wallLenPx || 1);
      const nx = -dy;
      const ny =  dx;

      const ignored  = ignoredOpenings.has(op.id) || op.type === 'ignore';
      const isSelected = op.id === selectedId;
      let color = ignored ? COLORS.ignored : (op.type === 'door' ? COLORS.door : COLORS.window);
      if (isSelected) color = COLORS.selected;

      // Draw opening marker
      ctx.beginPath();
      ctx.moveTo(cx - halfW * dx, cy - halfW * dy);
      ctx.lineTo(cx + halfW * dx, cy + halfW * dy);
      ctx.strokeStyle = color;
      ctx.lineWidth   = isSelected ? 4 : 3;
      ctx.stroke();

      // Perpendicular tick marks
      const TICK = 6;
      ctx.beginPath();
      ctx.moveTo(cx - halfW * dx + nx * TICK, cy - halfW * dy + ny * TICK);
      ctx.lineTo(cx - halfW * dx - nx * TICK, cy - halfW * dy - ny * TICK);
      ctx.moveTo(cx + halfW * dx + nx * TICK, cy + halfW * dy + ny * TICK);
      ctx.lineTo(cx + halfW * dx - nx * TICK, cy + halfW * dy - ny * TICK);
      ctx.stroke();

      // Icon label
      const icon = ignored ? '⊗' : (op.type === 'door' ? '🚪' : '🪟');
      ctx.font         = '11px Inter, sans-serif';
      ctx.fillStyle    = color;
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(icon, cx + nx * 12, cy + ny * 12);
    }

    // Room labels
    for (const room of rooms) {
      const loop = room._loop;
      if (!loop || !loop.bounds) continue;
      const centre = worldToCanvas(loop.bounds.centerX, loop.bounds.centerY, canvas);
      ctx.font         = '11px Inter, sans-serif';
      ctx.fillStyle    = LABEL_COLOR;
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(room.name || 'Room', centre.x, centre.y);
      if (room._loop?.area) {
        ctx.font      = '9px Inter, sans-serif';
        ctx.fillStyle = 'rgba(160,174,192,0.6)';
        ctx.fillText(`${room._loop.area.toFixed(1)} m²`, centre.x, centre.y + 14);
      }
    }
  }, [walls, rooms, furniture, openings, selectedId, disabledWalls, ignoredOpenings, worldBounds]);

  // ---- Resize observer ----
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => {
      canvas.width  = canvas.offsetWidth;
      canvas.height = canvas.offsetHeight;
      draw();
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [draw]);

  // Redraw on prop changes
  useEffect(() => { draw(); }, [draw]);

  // ---- Mouse interactions ----
  const handleMouseDown = useCallback((e) => {
    if (e.button !== 0) return;
    const canvas = canvasRef.current;
    const rect   = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    // Try to select an item first
    const hit = _hitTest(mx, my, walls, rooms, openings, worldBounds, stateRef.current, canvas);
    if (hit) {
      onSelect?.(hit);
      return;
    }

    // Otherwise start panning
    stateRef.current.isPanning  = true;
    stateRef.current.panStart   = { x: mx, y: my };
    stateRef.current.panOrigin  = { ...stateRef.current.pan };
    onSelect?.(null);
  }, [walls, rooms, openings, worldBounds, onSelect]);

  const handleMouseMove = useCallback((e) => {
    const s = stateRef.current;
    if (!s.isPanning) return;
    const canvas = canvasRef.current;
    const rect   = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    s.pan = {
      x: s.panOrigin.x + (mx - s.panStart.x),
      y: s.panOrigin.y + (my - s.panStart.y),
    };
    draw();
  }, [draw]);

  const handleMouseUp = useCallback(() => {
    stateRef.current.isPanning = false;
  }, []);

  const handleWheel = useCallback((e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.91;
    stateRef.current.zoom = Math.max(0.1, Math.min(20, stateRef.current.zoom * factor));
    draw();
  }, [draw]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: '100%', height: '100%', display: 'block', cursor: 'crosshair' }}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onWheel={handleWheel}
    />
  );
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

function _drawGrid(ctx, W, H, worldBounds, state) {
  const { pan, zoom } = state;
  const { minX, maxX, minY, maxY } = worldBounds;
  const scale = Math.min(W, H) / Math.max(maxX - minX, maxY - minY, 1);
  const gridSpacing = 1; // 1 metre

  ctx.strokeStyle = GRID_COLOR;
  ctx.lineWidth   = 1;

  const startX = Math.floor(minX) - 1;
  const endX   = Math.ceil(maxX)  + 1;
  const startY = Math.floor(minY) - 1;
  const endY   = Math.ceil(maxY)  + 1;

  for (let wx = startX; wx <= endX; wx += gridSpacing) {
    const cx = W / 2 + (wx - (minX + maxX) / 2) * scale * zoom + pan.x;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, H);
    ctx.stroke();
  }
  for (let wy = startY; wy <= endY; wy += gridSpacing) {
    const cy = H / 2 + (wy - (minY + maxY) / 2) * scale * zoom + pan.y;
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(W, cy);
    ctx.stroke();
  }
}

function _hitTest(mx, my, walls, rooms, openings, worldBounds, state, canvas) {
  const HIT_WALL  = 8;  // px
  const HIT_OP    = 12; // px
  const HIT_ROOM  = 0;  // use point-in-polygon

  function wc(wx, wy) {
    const { pan, zoom } = state;
    const { minX, maxX, minY, maxY } = worldBounds;
    const scale = Math.min(canvas.width, canvas.height) / Math.max(maxX - minX, maxY - minY, 1);
    return {
      x: canvas.width / 2 + (wx - (minX + maxX) / 2) * scale * zoom + pan.x,
      y: canvas.height / 2 + (wy - (minY + maxY) / 2) * scale * zoom + pan.y,
    };
  }

  // Test openings first (smaller targets)
  for (const op of openings) {
    const wall = walls.find((w) => w.id === op.wallId);
    if (!wall) continue;
    const s = wc(wall.start.x, wall.start.y);
    const e = wc(wall.end.x,   wall.end.y);
    const cx = s.x + op.position * (e.x - s.x);
    const cy = s.y + op.position * (e.y - s.y);
    if (Math.hypot(mx - cx, my - cy) <= HIT_OP) return op.id;
  }

  // Test walls
  for (const wall of walls) {
    const s = wc(wall.start.x, wall.start.y);
    const e = wc(wall.end.x,   wall.end.y);
    const d = _pointToSegDist(mx, my, s.x, s.y, e.x, e.y);
    if (d <= HIT_WALL) return wall.id;
  }

  // Test rooms (point-in-polygon on canvas coords)
  for (const room of rooms) {
    const loop = room._loop;
    if (!loop?.points) continue;
    const pts = loop.points.map((p) => wc(p.x, p.y));
    if (_pipCanvas(mx, my, pts)) return room.id;
  }

  return null;
}

function _pointToSegDist(px, py, x1, y1, x2, y2) {
  const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
  if (l2 < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2));
  return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
}

function _pipCanvas(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y;
    const xj = pts[j].x, yj = pts[j].y;
    if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}
