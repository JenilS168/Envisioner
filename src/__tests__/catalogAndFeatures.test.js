import { describe, it, expect } from 'vitest';
import {
  DOOR_CATALOG,
  WINDOW_CATALOG,
  DOOR_STYLE_OPTIONS,
  WINDOW_STYLE_OPTIONS,
  getDoorSpec,
  getWindowSpec,
} from '../utils/openings';
import {
  FURNITURE_CATEGORIES,
  FURNITURE_CATALOG,
  checkFurnitureOverlap,
  checkFurnitureWallOverlap,
} from '../utils/furniture';
import {
  STAIR_CATALOG,
  getSpiralRadius,
  getStairPolygons,
  getStairOutline,
  checkStairWallOverlap,
  checkStairInRoom,
} from '../utils/stairs';
import { findClosedLoops, filterMinimalRoomLoops, floorRoomLoops } from '../utils/geometry';
import { computeProjectSchedule, scheduleToCsv } from '../utils/schedule';
import { buildBlueprintSvg } from '../utils/blueprintExport';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { buildExportScene } from '../utils/exportGlb';
import { sendPasswordResetEmail, updateUserPassword } from '../utils/supabaseClient';
import { buildShareUrl, setCloudProjectShare, fetchSharedProject } from '../utils/cloudProjects';
import { normalizeMlBaseUrl, resolveMlBaseUrl } from '../utils/mlConfig';

describe('Expanded Door & Window Catalog (openings.js)', () => {
  it('provides 6 valid door styles and 6 valid window styles with fallback safety', () => {
    expect(DOOR_STYLE_OPTIONS.length).toBe(6);
    expect(WINDOW_STYLE_OPTIONS.length).toBe(6);

    for (const d of DOOR_STYLE_OPTIONS) {
      expect(d.defaultWidth).toBeGreaterThan(0.4);
      expect(d.defaultHeight).toBeGreaterThan(1.5);
    }
    for (const w of WINDOW_STYLE_OPTIONS) {
      expect(w.defaultWidth).toBeGreaterThan(0.4);
      expect(w.defaultHeight).toBeGreaterThan(0.3);
      expect(w.defaultSillHeight).toBeGreaterThanOrEqual(0.1);
    }

    expect(getDoorSpec({}).id).toBe('single');
    expect(getDoorSpec('sliding').id).toBe('sliding');
    expect(getWindowSpec({}).id).toBe('casement');
    expect(getWindowSpec('bay').id).toBe('bay');
  });
});

describe('Expanded Architectural Furniture Catalog (furniture.js)', () => {
  it('assigns every catalog item to a valid category with clean dimensions and rug layering', () => {
    const types = Object.keys(FURNITURE_CATALOG);
    expect(types.length).toBeGreaterThanOrEqual(28);

    for (const t of types) {
      const item = FURNITURE_CATALOG[t];
      expect(FURNITURE_CATEGORIES).toContain(item.category);
      expect(item.footprintW).toBeGreaterThan(0.2);
      expect(item.footprintD).toBeGreaterThan(0.2);
      expect(item.height).toBeGreaterThan(0);
      expect(item.shortCode).toBeTruthy();
    }

    // Area rug beneath a sofa should NOT report collision
    const rug = { id: 'r1', type: 'rug', x: 2, y: 2, rotation: 0 };
    const sofa = { id: 's1', type: 'sofa', x: 2, y: 2, rotation: 0 };
    const rug2 = { id: 'r2', type: 'rug', x: 2.1, y: 2, rotation: 0 };
    expect(checkFurnitureOverlap(rug, sofa)).toBe(false);
    // Two overlapping rugs DO collide
    expect(checkFurnitureOverlap(rug, rug2)).toBe(true);
    // Rug colliding with wall still flags wall intersection
    const wall = { start: { x: 2, y: 0 }, end: { x: 2, y: 4 }, thickness: 0.2 };
    expect(checkFurnitureWallOverlap(rug, wall)).toBe(true);
  });
});

describe('Expanded Staircase Catalog (Spiral & Winder)', () => {
  it('computes valid collision polygons and Earcut-safe outline loops for spiral and winder stairs', () => {
    expect(Object.keys(STAIR_CATALOG)).toEqual(
      expect.arrayContaining(['straight', 'l_shape', 'u_shape', 'winder', 'spiral'])
    );

    const roomPoly = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];

    const spiral = { id: 'st-sp', type: 'spiral', x: 5, y: 5, width: 1.0, run: 3.0, stepCount: 15 };
    expect(getSpiralRadius(spiral)).toBeCloseTo(0.9, 4);
    const spPolys = getStairPolygons(spiral);
    expect(spPolys).toHaveLength(1);
    expect(spPolys[0].length).toBe(12);
    expect(getStairOutline(spiral).length).toBe(12);
    expect(checkStairInRoom(spiral, roomPoly)).toBe(true);

    const winder = { id: 'st-wd', type: 'winder', x: 4, y: 4, width: 1.0, run: 3.0, turnDirection: 'right', stepCount: 14 };
    const wdPolys = getStairPolygons(winder);
    expect(wdPolys).toHaveLength(3);
    expect(getStairOutline(winder).length).toBeGreaterThanOrEqual(6);
    expect(checkStairInRoom(winder, roomPoly)).toBe(true);

    const wall = { start: { x: 5, y: 0 }, end: { x: 5, y: 10 }, thickness: 0.2 };
    expect(checkStairWallOverlap(spiral, wall)).toBe(true);
  });
});

describe('Automatic Partition Compound-Loop Deduplication (geometry.js)', () => {
  it('suppresses outer compound wall cycles created by interior partitions while preserving free-standing rooms', () => {
    // 10x6 rectangle split down the middle into two 5x6 rooms
    const partitionedWalls = [
      { id: 'w1', start: { x: 0, y: 0 }, end: { x: 5, y: 0 } },
      { id: 'w2', start: { x: 5, y: 0 }, end: { x: 10, y: 0 } },
      { id: 'w3', start: { x: 10, y: 0 }, end: { x: 10, y: 6 } },
      { id: 'w4', start: { x: 10, y: 6 }, end: { x: 5, y: 6 } },
      { id: 'w5', start: { x: 5, y: 6 }, end: { x: 0, y: 6 } },
      { id: 'w6', start: { x: 0, y: 6 }, end: { x: 0, y: 0 } },
      { id: 'w7', start: { x: 5, y: 0 }, end: { x: 5, y: 6 } },
    ];

    const rawLoops = findClosedLoops(partitionedWalls);
    expect(rawLoops.length).toBe(3); // left 30m², right 30m², outer compound 60m²

    const cleanLoops = floorRoomLoops({ walls: partitionedWalls });
    expect(cleanLoops.length).toBe(2);
    expect(cleanLoops.reduce((s, l) => s + l.area, 0)).toBeCloseTo(60, 2);

    // 2x2 grid splits a 10x10 room into 4 rooms of 25m²
    const gridWalls = [
      { id: 'g1', start: { x: 0, y: 0 }, end: { x: 5, y: 0 } },
      { id: 'g2', start: { x: 5, y: 0 }, end: { x: 10, y: 0 } },
      { id: 'g3', start: { x: 10, y: 0 }, end: { x: 10, y: 5 } },
      { id: 'g4', start: { x: 10, y: 5 }, end: { x: 10, y: 10 } },
      { id: 'g5', start: { x: 10, y: 10 }, end: { x: 5, y: 10 } },
      { id: 'g6', start: { x: 5, y: 10 }, end: { x: 0, y: 10 } },
      { id: 'g7', start: { x: 0, y: 10 }, end: { x: 0, y: 5 } },
      { id: 'g8', start: { x: 0, y: 5 }, end: { x: 0, y: 0 } },
      { id: 'gh1', start: { x: 0, y: 5 }, end: { x: 5, y: 5 } },
      { id: 'gh2', start: { x: 5, y: 5 }, end: { x: 10, y: 5 } },
      { id: 'gv1', start: { x: 5, y: 0 }, end: { x: 5, y: 5 } },
      { id: 'gv2', start: { x: 5, y: 5 }, end: { x: 5, y: 10 } },
    ];
    const gridMinimal = filterMinimalRoomLoops(findClosedLoops(gridWalls));
    expect(gridMinimal).toHaveLength(4);
    expect(gridMinimal.reduce((s, l) => s + l.area, 0)).toBeCloseTo(100, 2);

    // Free-standing tiny pods inside a huge room (<90% coverage) do NOT remove outer room
    const withPodsWalls = [
      { id: 'o1', start: { x: 0, y: 0 }, end: { x: 12, y: 0 } },
      { id: 'o2', start: { x: 12, y: 0 }, end: { x: 12, y: 12 } },
      { id: 'o3', start: { x: 12, y: 12 }, end: { x: 0, y: 12 } },
      { id: 'o4', start: { x: 0, y: 12 }, end: { x: 0, y: 0 } },
      { id: 'p1', start: { x: 2, y: 2 }, end: { x: 4, y: 2 } },
      { id: 'p2', start: { x: 4, y: 2 }, end: { x: 4, y: 4 } },
      { id: 'p3', start: { x: 4, y: 4 }, end: { x: 2, y: 4 } },
      { id: 'p4', start: { x: 2, y: 4 }, end: { x: 2, y: 2 } },
      { id: 'q1', start: { x: 7, y: 2 }, end: { x: 9, y: 2 } },
      { id: 'q2', start: { x: 9, y: 2 }, end: { x: 9, y: 4 } },
      { id: 'q3', start: { x: 9, y: 4 }, end: { x: 7, y: 4 } },
      { id: 'q4', start: { x: 7, y: 4 }, end: { x: 7, y: 2 } },
    ];
    const podLoops = floorRoomLoops({ walls: withPodsWalls });
    expect(podLoops.length).toBe(3); // Outer 144m² room + 2 pods all preserved
  });
});

describe('Room Naming, Blueprint Export & Full 3D GLB Catalog Parity', () => {
  it('propagates custom room names to schedule CSV & SVG blueprint, and exports valid GLB with all new types', async () => {
    const walls = [
      { id: 'w1', start: { x: 0, y: 0 }, end: { x: 12, y: 0 }, height: 3, thickness: 0.2 },
      { id: 'w2', start: { x: 12, y: 0 }, end: { x: 12, y: 10 }, height: 3, thickness: 0.2 },
      { id: 'w3', start: { x: 12, y: 10 }, end: { x: 0, y: 10 }, height: 3, thickness: 0.2 },
      { id: 'w4', start: { x: 0, y: 10 }, end: { x: 0, y: 0 }, height: 3, thickness: 0.2 },
    ];
    const loopId = findClosedLoops(walls)[0].id;

    const doors = Object.keys(DOOR_CATALOG).map((style, i) => ({
      id: `d-${style}`,
      wallId: 'w1',
      position: 0.1 + i * 0.15,
      width: DOOR_CATALOG[style].defaultWidth * 0.7,
      height: 2.1,
      style,
      isOpen: i % 2 === 1,
    }));

    const windows = Object.keys(WINDOW_CATALOG).map((style, i) => ({
      id: `win-${style}`,
      wallId: 'w2',
      position: 0.1 + i * 0.15,
      width: 1.0,
      height: 1.1,
      sillHeight: 0.9,
      style,
    }));

    const furniture = Object.keys(FURNITURE_CATALOG).map((type, i) => ({
      id: `f-${type}`,
      type,
      roomId: loopId,
      x: 1.5 + (i % 5) * 2.1,
      y: 1.5 + Math.floor(i / 5) * 1.4,
      rotation: (i * 15) % 360,
      scale: 1,
    }));

    const stairs = [
      { id: 'st-sp', type: 'spiral', x: 9, y: 5, width: 1.0, run: 3.0, stepCount: 14, rotation: 0 },
      { id: 'st-wd', type: 'winder', x: 5, y: 8, width: 1.0, run: 2.6, turnDirection: 'right', stepCount: 14, rotation: 0 },
    ];

    const floor = {
      id: 'floor-0',
      label: 'Ground Floor',
      walls,
      doors,
      windows,
      rooms: [{ id: loopId, name: 'Grand Studio Hall', floorColor: '#94a3b8', roof: { enabled: true, type: 'flat' } }],
      materials: {},
      furniture,
      stairs,
    };

    const floorAbove = {
      id: 'floor-1',
      label: 'Upper Level',
      walls: [
        { id: 'u1', start: { x: 0, y: 0 }, end: { x: 12, y: 0 }, height: 3, thickness: 0.2 },
        { id: 'u2', start: { x: 12, y: 0 }, end: { x: 12, y: 10 }, height: 3, thickness: 0.2 },
        { id: 'u3', start: { x: 12, y: 10 }, end: { x: 0, y: 10 }, height: 3, thickness: 0.2 },
        { id: 'u4', start: { x: 0, y: 10 }, end: { x: 0, y: 0 }, height: 3, thickness: 0.2 },
      ],
      doors: [],
      windows: [],
      rooms: [],
      materials: {},
      furniture: [],
      stairs: [],
    };

    const design = { floors: [floor, floorAbove] };

    // 1. Schedule + CSV preserves custom room name
    const sched = computeProjectSchedule(design);
    expect(sched.rooms[0].roomName).toBe('Grand Studio Hall');
    const csv = scheduleToCsv(sched, 'Villa');
    expect(csv).toContain('Grand Studio Hall');

    // 2. Blueprint SVG renders uppercase zone name + all door/window/spiral shapes cleanly without NaN
    const svg = buildBlueprintSvg(floor, { projectName: 'Villa' });
    expect(svg).toContain('GRAND STUDIO HALL');
    expect(svg).not.toContain('NaN');

    // 3. Three.js Export Scene & binary GLB export succeed cleanly across all 30 furniture types, 6 door styles, 6 window styles, spiral & winder
    const scene = buildExportScene(design);
    expect(scene.children.length).toBe(2);

    let meshCount = 0;
    scene.traverse((obj) => {
      if (obj.isMesh) {
        meshCount += 1;
        expect(Number.isFinite(obj.position.x)).toBe(true);
        expect(Number.isFinite(obj.position.y)).toBe(true);
        expect(Number.isFinite(obj.position.z)).toBe(true);
      }
    });
    expect(meshCount).toBeGreaterThan(150);

    const prevFileReader = globalThis.FileReader;
    if (typeof globalThis.FileReader === 'undefined') {
      globalThis.FileReader = class {
        readAsArrayBuffer(blob) {
          Promise.resolve(blob.arrayBuffer ? blob.arrayBuffer() : blob._data).then((buf) => {
            this.result = buf;
            this.onload?.({ target: this });
            this.onloadend?.({ target: this });
          });
        }
      };
    }
    try {
      const glb = await new Promise((resolve, reject) => {
        new GLTFExporter().parse(scene, resolve, reject, { binary: true });
      });
      expect(glb).toBeInstanceOf(ArrayBuffer);
      expect(glb.byteLength).toBeGreaterThan(20000);
      expect(String.fromCharCode(...new Uint8Array(glb, 0, 4))).toBe('glTF');
    } finally {
      if (prevFileReader === undefined) delete globalThis.FileReader;
    }
  });
});

describe('Auth Reset & Public Client Share Links', () => {
  it('safely handles password reset without throwing and builds/toggles share URLs cleanly', async () => {
    const res = await sendPasswordResetEmail('user@example.com');
    expect(res.error).toBeTruthy();

    const upd = await updateUserPassword('newSecret123');
    expect(upd.error).toBeTruthy();

    expect(buildShareUrl('abc123xyz', 'https://envisioner.app')).toBe('https://envisioner.app/?share=abc123xyz');

    const stored = {
      id: 'row-1',
      project_key: 'proj-1',
      project_name: 'Model Home',
      active_floor_id: 'floor-0',
      floor_count: 1,
      wall_count: 4,
      room_count: 1,
      total_area_sqm: 48,
      is_public: false,
      share_slug: null,
      project_data: { schemaVersion: 1, projectId: 'proj-1', floors: [{ id: 'floor-0', walls: [], doors: [], windows: [], rooms: [], furniture: [], stairs: [] }] },
    };

    const fakeSupabase = {
      from() {
        return {
          update(patch) {
            Object.assign(stored, patch);
            return {
              eq() { return this; },
              select() { return this; },
              async single() { return { data: stored, error: null }; },
            };
          },
          select() {
            return {
              eq(col, val) {
                this[col] = val;
                return this;
              },
              async single() {
                if (stored.is_public && stored.share_slug === this.share_slug) {
                  return { data: stored, error: null };
                }
                return { data: null, error: { message: 'Not public' } };
              },
            };
          },
        };
      },
    };

    const pub = await setCloudProjectShare(fakeSupabase, 'user-1', 'proj-1', true);
    expect(pub.isPublic).toBe(true);
    expect(pub.shareSlug).toBeTruthy();

    const fetched = await fetchSharedProject(fakeSupabase, pub.shareSlug);
    expect(fetched.error).toBeNull();
    expect(fetched.project?.projectName).toBe('Model Home');

    const revoked = await setCloudProjectShare(fakeSupabase, 'user-1', 'proj-1', false, pub.shareSlug);
    expect(revoked.isPublic).toBe(false);
    const blocked = await fetchSharedProject(fakeSupabase, pub.shareSlug);
    expect(blocked.project).toBeNull();
  });

  it('normalizes and resolves VITE_ML_API_URL with safe local default fallback', () => {
    expect(normalizeMlBaseUrl('https://ml.example.com/convert/')).toBe('https://ml.example.com');
    expect(normalizeMlBaseUrl('https://ml.example.com/health')).toBe('https://ml.example.com');
    expect(resolveMlBaseUrl({})).toBe('http://127.0.0.1:7437');
    expect(resolveMlBaseUrl({ VITE_ML_API_URL: 'https://ml.example.com/' })).toBe('https://ml.example.com');
  });
});
