/**
 * schedule.js — Project-wide architectural Quantity Takeoff & Area Schedule.
 *
 * Computes live per-floor and building-wide metrics directly from `design`
 * using the same room-detection and floor-stacking helpers as View3D & GLB export.
 */

import { floorRoomLoops } from './geometry.js';
import { DEFAULT_MATERIALS, getFloorBaseY } from './floors.js';
import { FURNITURE_CATALOG } from './furniture.js';

const WALL_PRESET_LABELS = {
  plain: 'Plain Plaster',
  brick: 'Masonry Brick',
  concrete: 'Architectural Concrete',
  wood: 'Timber Cladding',
};

function computePolygonPerimeter(points = []) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let perim = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    perim += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return perim;
}

/**
 * Computes complete architectural schedule metrics for all floors in `design`.
 */
export function computeProjectSchedule(design) {
  const floors = design?.floors || [];
  const floorRows = [];
  const roomRows = [];
  const finishMap = new Map();
  const furnitureMap = new Map();

  let totalWalls = 0;
  let totalWallLengthM = 0;
  let totalGrossWallAreaSqm = 0;
  let totalOpeningsAreaSqm = 0;
  let totalNetWallAreaSqm = 0;
  let totalRooms = 0;
  let totalFloorAreaSqm = 0;
  let totalPerimeterM = 0;
  let totalDoors = 0;
  let totalWindows = 0;
  let totalStairs = 0;
  let totalFurniture = 0;
  let totalDoorWidthM = 0;
  let totalWindowWidthM = 0;

  for (let idx = 0; idx < floors.length; idx++) {
    const floor = floors[idx];
    const baseY = getFloorBaseY(floors, idx);
    const floorHeightM =
      idx < floors.length - 1 ? getFloorBaseY(floors, idx + 1) - baseY : 3.0;

    const walls = floor.walls || [];
    const doors = floor.doors || [];
    const windows = floor.windows || [];
    const roomsMeta = floor.rooms || [];
    const stairs = floor.stairs || [];
    const furniture = floor.furniture || [];
    const floorMaterials = { ...DEFAULT_MATERIALS, ...(floor.materials || {}) };
    const loops = floorRoomLoops(floor);

    let floorWallLen = 0;
    let floorGrossWallArea = 0;
    let floorOpeningsArea = 0;

    // Group openings by wall for net wall area deduction
    const openingsByWall = new Map();
    for (const d of doors) {
      const area = Math.max(0, (d.width ?? 0.9) * (d.height ?? 2.1));
      openingsByWall.set(d.wallId, (openingsByWall.get(d.wallId) || 0) + area);
      totalDoorWidthM += d.width ?? 0.9;
    }
    for (const w of windows) {
      const area = Math.max(0, (w.width ?? 1.2) * (w.height ?? 1.0));
      openingsByWall.set(w.wallId, (openingsByWall.get(w.wallId) || 0) + area);
      totalWindowWidthM += w.width ?? 1.2;
    }

    for (const wall of walls) {
      const len = Math.hypot(
        (wall.end?.x ?? 0) - (wall.start?.x ?? 0),
        (wall.end?.y ?? 0) - (wall.start?.y ?? 0)
      );
      const h = wall.height ?? floorHeightM ?? 3.0;
      const gross = len * h;
      const deduct = Math.min(gross, openingsByWall.get(wall.id) || 0);
      const net = Math.max(0, gross - deduct);

      floorWallLen += len;
      floorGrossWallArea += gross;
      floorOpeningsArea += deduct;

      const preset = wall.material?.preset || floorMaterials.wallPreset || 'plain';
      const entry = finishMap.get(preset) || {
        preset,
        label: WALL_PRESET_LABELS[preset] || preset,
        count: 0,
        lengthM: 0,
        grossAreaSqm: 0,
        netAreaSqm: 0,
      };
      entry.count += 1;
      entry.lengthM += len;
      entry.grossAreaSqm += gross;
      entry.netAreaSqm += net;
      finishMap.set(preset, entry);
    }

    let floorArea = 0;
    let floorPerim = 0;

    loops.forEach((loop, rIdx) => {
      const area = loop.area || 0;
      const perim = computePolygonPerimeter(loop.points);
      floorArea += area;
      floorPerim += perim;

      const meta = roomsMeta.find((r) => r.id === loop.id);
      const roofEnabled = Boolean(meta?.roof?.enabled);
      const roofType = roofEnabled ? meta?.roof?.type || 'flat' : 'none';
      const roomCode = `L${idx}-R${String(rIdx + 1).padStart(2, '0')}`;
      const roomName = String(meta?.name || '').trim();

      roomRows.push({
        id: `${floor.id}-${loop.id}`,
        floorId: floor.id,
        floorLabel: floor.label || `Level ${idx}`,
        roomCode,
        roomName,
        areaSqm: area,
        perimeterM: perim,
        roofEnabled,
        roofType,
        roofPreset: roofEnabled ? meta?.roof?.preset || floorMaterials.roofPreset || 'plain' : '—',
        floorColor: meta?.floorColor || '#8c8881',
      });
    });

    for (const item of furniture) {
      const type = item.type || 'other';
      const label = FURNITURE_CATALOG[type]?.label || type;
      const entry = furnitureMap.get(type) || { type, label, count: 0 };
      entry.count += 1;
      furnitureMap.set(type, entry);
    }

    const floorNetWallArea = Math.max(0, floorGrossWallArea - floorOpeningsArea);

    floorRows.push({
      floorId: floor.id,
      floorIndex: idx,
      label: floor.label || `Level ${idx}`,
      elevationM: baseY,
      heightM: floorHeightM,
      wallCount: walls.length,
      wallLengthM: floorWallLen,
      grossWallAreaSqm: floorGrossWallArea,
      openingsAreaSqm: floorOpeningsArea,
      netWallAreaSqm: floorNetWallArea,
      roomCount: loops.length,
      totalAreaSqm: floorArea,
      totalPerimeterM: floorPerim,
      doorCount: doors.length,
      windowCount: windows.length,
      stairCount: stairs.length,
      furnitureCount: furniture.length,
    });

    totalWalls += walls.length;
    totalWallLengthM += floorWallLen;
    totalGrossWallAreaSqm += floorGrossWallArea;
    totalOpeningsAreaSqm += floorOpeningsArea;
    totalNetWallAreaSqm += floorNetWallArea;
    totalRooms += loops.length;
    totalFloorAreaSqm += floorArea;
    totalPerimeterM += floorPerim;
    totalDoors += doors.length;
    totalWindows += windows.length;
    totalStairs += stairs.length;
    totalFurniture += furniture.length;
  }

  return {
    floors: floorRows,
    rooms: roomRows,
    wallFinishes: Array.from(finishMap.values()).sort((a, b) => b.netAreaSqm - a.netAreaSqm),
    furnitureSummary: Array.from(furnitureMap.values()).sort((a, b) => b.count - a.count),
    openings: {
      doorCount: totalDoors,
      totalDoorWidthM,
      windowCount: totalWindows,
      totalWindowWidthM,
    },
    totals: {
      floorCount: floors.length,
      wallCount: totalWalls,
      wallLengthM: totalWallLengthM,
      grossWallAreaSqm: totalGrossWallAreaSqm,
      openingsAreaSqm: totalOpeningsAreaSqm,
      netWallAreaSqm: totalNetWallAreaSqm,
      roomCount: totalRooms,
      totalAreaSqm: totalFloorAreaSqm,
      totalPerimeterM,
      doorCount: totalDoors,
      windowCount: totalWindows,
      stairCount: totalStairs,
      furnitureCount: totalFurniture,
    },
  };
}

function csvEscape(cell) {
  const str = String(cell ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function csvRow(cells) {
  return cells.map(csvEscape).join(',');
}

/**
 * Serializes a computed schedule into a multi-section architectural CSV takeoff.
 */
export function scheduleToCsv(schedule, projectName = 'Untitled Project') {
  const lines = [];
  lines.push(csvRow(['Envisioner Quantity & Area Schedule', projectName, new Date().toISOString()]));
  lines.push('');

  lines.push('LEVEL SUMMARY');
  lines.push(csvRow([
    'Level',
    'Elevation (m)',
    'Rooms',
    'Floor Area (m2)',
    'Wall Count',
    'Wall Length (m)',
    'Gross Wall Area (m2)',
    'Openings Area (m2)',
    'Net Wall Area (m2)',
    'Doors',
    'Windows',
    'Stairs',
    'Furniture',
  ]));
  for (const f of schedule.floors) {
    lines.push(csvRow([
      f.label,
      f.elevationM.toFixed(2),
      f.roomCount,
      f.totalAreaSqm.toFixed(2),
      f.wallCount,
      f.wallLengthM.toFixed(2),
      f.grossWallAreaSqm.toFixed(2),
      f.openingsAreaSqm.toFixed(2),
      f.netWallAreaSqm.toFixed(2),
      f.doorCount,
      f.windowCount,
      f.stairCount,
      f.furnitureCount,
    ]));
  }
  const t = schedule.totals;
  lines.push(csvRow([
    'TOTAL',
    '—',
    t.roomCount,
    t.totalAreaSqm.toFixed(2),
    t.wallCount,
    t.wallLengthM.toFixed(2),
    t.grossWallAreaSqm.toFixed(2),
    t.openingsAreaSqm.toFixed(2),
    t.netWallAreaSqm.toFixed(2),
    t.doorCount,
    t.windowCount,
    t.stairCount,
    t.furnitureCount,
  ]));
  lines.push('');

  lines.push('ROOM SCHEDULE');
  lines.push(csvRow(['Level', 'Room Code', 'Room Name', 'Area (m2)', 'Perimeter (m)', 'Roof Type', 'Roof Finish']));
  for (const r of schedule.rooms) {
    lines.push(csvRow([
      r.floorLabel,
      r.roomCode,
      r.roomName || '—',
      r.areaSqm.toFixed(2),
      r.perimeterM.toFixed(2),
      r.roofType,
      r.roofPreset,
    ]));
  }
  lines.push('');

  lines.push('WALL FINISH TAKEOFF');
  lines.push(csvRow(['Material Preset', 'Segments', 'Total Length (m)', 'Gross Area (m2)', 'Net Area (m2)']));
  for (const wf of schedule.wallFinishes) {
    lines.push(csvRow([
      wf.label,
      wf.count,
      wf.lengthM.toFixed(2),
      wf.grossAreaSqm.toFixed(2),
      wf.netAreaSqm.toFixed(2),
    ]));
  }
  lines.push('');

  lines.push('FURNITURE SCHEDULE');
  lines.push(csvRow(['Item Type', 'Quantity']));
  for (const item of schedule.furnitureSummary) {
    lines.push(csvRow([item.label, item.count]));
  }

  return lines.join('\r\n');
}
