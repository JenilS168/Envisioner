/**
 * AiConvertReviewCanvas.jsx — 2D wireframe review canvas for AI-detected geometry.
 *
 * Renders walls, rooms, doors, and windows as an interactive 2D wireframe.
 * Supports zoom and pan. Clicking selects items for inspection.
 * Does NOT allow dragging geometry — corrections via the inspector panel only.
 */

import React, { useRef, useEffect, useCallback, useMemo } from 'react';

import { STAIR_CATALOG, getStairOutline } from '../utils/stairs';
import { furnitureCorners } from '../utils/furniture';

// Theme-aware color schemes for review canvas
function getPalette(isLight) {
  return isLight
    ? {
        bg:       '#F6F5F0',
        grid:     'rgba(24, 26, 24, 0.06)',
        label:    '#4B504A',
        subLabel: 'rgba(75, 80, 74, 0.72)',
        wall:     '#1F2937',
        wallDis:  '#9CA3AF',
        room:     'rgba(13, 148, 136, 0.12)',
        roomBdr:  'rgba(13, 148, 136, 0.45)',
        door:     '#B45309',
        window:   '#0284C7',
        ignored:  '#6B7280',
        selected: '#0D9488',
        selRoom:  'rgba(13, 148, 136, 0.22)',
        endpoint: '#181A18',
        furnStroke: '#6D28D9',
        furnPend:   '#B45309',
        furnText:   '#374151',
      }
    : {
        bg:       '#101315',
        grid:     'rgba(255, 255, 255, 0.04)',
        label:    '#99A2A1',
        subLabel: 'rgba(153, 162, 161, 0.65)',
        wall:     '#7DD3FC',
        wallDis:  '#4B5563',
        room:     'rgba(47, 196, 151, 0.13)',
        roomBdr:  'rgba(47, 196, 151, 0.45)',
        door:     '#F59E0B',
        window:   '#38BDF8',
        ignored:  '#6B7280',
        selected: '#2FC497',
        selRoom:  'rgba(47, 196, 151, 0.22)',
        endpoint: '#E3E7E6',
        furnStroke: '#C084FC',
        furnPend:   '#FBBF24',
        furnText:   '#E5E7EB',
      };
}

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
  theme = 'dark',
}) {
  const COLORS = useMemo(() => getPalette(theme === 'light'), [theme]);
  const canvasRef  = useRef(null);
  const stateRef   = useRef({
    pan:    { x: 0, y: 0 },
    zoom:   1,
    isPanning: false,
    panStart: null,
    panOrigin: null,
  });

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
    return projectPoint(wx, wy, canvas, worldBounds, stateRef.current);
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
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, W, H);

    // Grid
    _drawGrid(ctx, canvas, worldBounds, stateRef.current, COLORS.grid);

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
      ctx.fillStyle   = room.id === selectedId ? COLORS.selRoom : COLORS.room;
      ctx.strokeStyle = room.id === selectedId ? COLORS.selected : COLORS.roomBdr;
      ctx.lineWidth   = 1;
      ctx.fill();
      ctx.stroke();
    }

    // Leave every footprint and opening visible. At fit-to-plan zoom, only
    // place text that fits without obscuring another label.
    const labels = [];
    function drawLabel(text, x, y) {
      const half = ctx.measureText(text).width / 2 + 2;
      if (labels.some(p => Math.abs(y - p.y) < 13 && Math.abs(x - p.x) < half + p.half)) return false;
      labels.push({ x, y, half });
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y);
      return true;
    }
    for (const item of furniture) {
      const footprint = STAIR_CATALOG[item.type] ? getStairOutline(item) : furnitureCorners(item);
      const points = footprint.map(p => worldToCanvas(p.x, p.y, canvas));
      ctx.beginPath();
      points.forEach((p,i) => i === 0 ? ctx.moveTo(p.x,p.y) : ctx.lineTo(p.x,p.y));
      ctx.closePath();
      const pending = item.needsReview && item.excluded;
      ctx.setLineDash(pending ? [4, 3] : []);
      ctx.strokeStyle = pending ? COLORS.furnPend : COLORS.furnStroke;
      ctx.stroke();
      ctx.setLineDash([]);
      const center = worldToCanvas(item.x, item.y, canvas);
      ctx.fillStyle = COLORS.furnText;
      ctx.font = '10px Inter, sans-serif';
      ctx.textAlign = 'center';
      const label = STAIR_CATALOG[item.type] ? 'stairs' : item.type.replaceAll('_', ' ');
      drawLabel(pending ? label + '?' : label, center.x, center.y);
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

      // Tag label
      const tag = ignored ? 'IGN' : (op.type === 'door' ? 'DR' : 'WIN');
      ctx.font         = '600 9.5px "JetBrains Mono", monospace';
      ctx.fillStyle    = color;
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      if (!drawLabel(tag, cx + nx * 13, cy + ny * 13)) drawLabel(tag, cx - nx * 13, cy - ny * 13);
    }

    // Room labels
    for (const room of rooms) {
      const loop = room._loop;
      if (!loop || !loop.bounds) continue;
      const centre = worldToCanvas(loop.bounds.centerX, loop.bounds.centerY, canvas);
      ctx.font         = '600 11px Inter, sans-serif';
      ctx.fillStyle    = COLORS.label;
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      if (!drawLabel(room.name || 'Room', centre.x, centre.y)) continue;
      if (room._loop?.area) {
        ctx.font      = '9.5px "JetBrains Mono", monospace';
        ctx.fillStyle = COLORS.subLabel;
        drawLabel(`${room._loop.area.toFixed(1)} m²`, centre.x, centre.y + 14);
      }
    }
  }, [walls, rooms, furniture, openings, selectedId, disabledWalls, ignoredOpenings, worldBounds, COLORS]);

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

  useEffect(() => {
    const canvas = canvasRef.current;
    const handleWheel = (event) => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.1 : 0.91;
      stateRef.current.zoom = Math.max(0.1, Math.min(20, stateRef.current.zoom * factor));
      draw();
    };
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [draw]);

  function fitPlan() {
    stateRef.current.pan = { x: 0, y: 0 };
    stateRef.current.zoom = 1;
    draw();
  }

  return (
    <>
      <canvas
        ref={canvasRef}
        style={{ width: '100%', height: '100%', display: 'block', cursor: 'crosshair' }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      />
      <button type="button" className="btn btn-secondary btn-xs ai-fit-plan" onClick={fitPlan}>
        Fit plan
      </button>
    </>
  );
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

function projectPoint(x, y, canvas, bounds, { pan, zoom }) {
  const { minX, maxX, minY, maxY } = bounds;
  const scale = Math.min(canvas.width / Math.max(1, maxX - minX),
                         canvas.height / Math.max(1, maxY - minY)) * zoom;
  return {
    x: canvas.width / 2 + (x - (minX + maxX) / 2) * scale + pan.x,
    y: canvas.height / 2 + (y - (minY + maxY) / 2) * scale + pan.y,
  };
}

function _drawGrid(ctx, canvas, worldBounds, state, gridColor) {
  const { minX, maxX, minY, maxY } = worldBounds;
  const gridSpacing = 1; // 1 metre

  ctx.strokeStyle = gridColor;
  ctx.lineWidth   = 1;

  const startX = Math.floor(minX) - 1;
  const endX   = Math.ceil(maxX)  + 1;
  const startY = Math.floor(minY) - 1;
  const endY   = Math.ceil(maxY)  + 1;

  for (let wx = startX; wx <= endX; wx += gridSpacing) {
    const cx = projectPoint(wx, 0, canvas, worldBounds, state).x;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, canvas.height);
    ctx.stroke();
  }
  for (let wy = startY; wy <= endY; wy += gridSpacing) {
    const cy = projectPoint(0, wy, canvas, worldBounds, state).y;
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(canvas.width, cy);
    ctx.stroke();
  }
}

function _hitTest(mx, my, walls, rooms, openings, worldBounds, state, canvas) {
  const HIT_WALL  = 8;  // px
  const HIT_OP    = 12; // px
  const HIT_ROOM  = 0;  // use point-in-polygon

  function wc(wx, wy) {
    return projectPoint(wx, wy, canvas, worldBounds, state);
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
