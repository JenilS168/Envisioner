/**
 * roomDetectionIntegration.test.js
 * 
 * Integration tests for the full wall-to-room pipeline with realistic
 * ML output simulations. Tests the EXACT chain:
 * 
 *   server segments_original_px
 *     → ×imgScale → processing px
 *     → procToWorld → world metres
 *     → createWallsFromSegments (snapTol=0.05m for schema 1.1)
 *     → detectRooms (minArea=0.6)
 *     → rooms array
 * 
 * This directly tests the mlAdapter.js pipeline path.
 */

import { describe, it, expect } from 'vitest';
import { makeCoordTransform, convertSegmentsToWorld, createWallsFromSegments, detectRooms } from '../utils/planToEnvisioner';
import { findClosedLoops } from '../utils/geometry';

// ---------------------------------------------------------------------------
// Helpers: simulate server segment format
// ---------------------------------------------------------------------------

/** 
 * Build a segment as the server would return it in segments_original_px.
 * x1,y1,x2,y2 are in ORIGINAL image pixels.
 */
function seg(x1, y1, x2, y2, orientation = 'H') {
  const length_px = Math.hypot(x2 - x1, y2 - y1);
  return { x1, y1, x2, y2, orientation, length_px };
}

/**
 * Run the full browser-side pipeline on simulated server output.
 * @param {object[]} serverSegs - segments_original_px
 * @param {number} origW - original image width px
 * @param {number} origH - original image height px
 * @param {number} imgScale - server scale (proc = orig × scale)
 * @param {number} ppmOriginal - pixels per meter in original image space
 * @param {string} schemaVersion - '1.0' or '1.1'
 */
function runPipeline(serverSegs, origW, origH, imgScale, ppmOriginal, schemaVersion = '1.1') {
  const procW = Math.round(origW * imgScale);
  const procH = Math.round(origH * imgScale);

  const xform = makeCoordTransform(ppmOriginal, procW, procH, imgScale);

  // Mirror of mlAdapter.js: convert orig_px → proc_px → world
  const procSegments = serverSegs.map((s) => ({
    x1: s.x1 * imgScale,
    y1: s.y1 * imgScale,
    x2: s.x2 * imgScale,
    y2: s.y2 * imgScale,
    houghAngle: s.orientation === 'H' ? 0 : s.orientation === 'V' ? 90 : null,
    length: (s.length_px ?? 0) * imgScale,
  }));

  const worldSegs = convertSegmentsToWorld(procSegments, xform);
  const snapTol = schemaVersion !== '1.0' ? 0.05 : 0.20;

  const walls = createWallsFromSegments(worldSegs, {
    thickness: 0.2, height: 2.8, color: '#D9D4CB', material: 'plaster',
    snapTol, minLength: 0.2,
  });

  const { rooms, loops } = detectRooms(walls, { minArea: 0.6 });
  const roomsWithLoops = rooms.map((room) => ({
    ...room,
    _loop: loops.find((l) => l.id === room.id),
  }));

  return { walls, rooms: roomsWithLoops, loops, xform, worldSegs };
}

// ---------------------------------------------------------------------------
// Suite 1: Simple rectangular floor plan at realistic scale
// ---------------------------------------------------------------------------

describe('Full pipeline — simple rectangle [REFERENCE INPUT]', () => {
  // A floor plan image: 500×600px original
  // Scale: 512 / max(500,600) ≈ 0.853
  // Plan dimensions: 10m × 12m
  // ppm_original = 500px / 10m = 50px/m (original space)
  //
  // Outer walls in original px:
  //   bottom:  (0,600)→(500,600)  
  //   right:   (500,0)→(500,600)
  //   top:     (0,0)→(500,0)
  //   left:    (0,0)→(0,600)
  //
  // After world conversion: 10×12m rectangle centred at origin

  const ORIG_W = 500, ORIG_H = 600;
  const IMG_SCALE = 512 / Math.max(ORIG_W, ORIG_H);  // ≈0.853
  const PPM_ORIG = 50; // 50px/m in original space → 500px = 10m

  it('exact outer rectangle → 1 room ≈120m²', () => {
    const serverSegs = [
      seg(0, 600, 500, 600, 'H'),   // bottom
      seg(500, 0, 500, 600, 'V'),   // right
      seg(0, 0, 500, 0, 'H'),       // top
      seg(0, 0, 0, 600, 'V'),       // left
    ];

    const { walls, rooms, loops } = runPipeline(serverSegs, ORIG_W, ORIG_H, IMG_SCALE, PPM_ORIG);

    expect(walls.length).toBe(4);
    expect(rooms.length).toBeGreaterThanOrEqual(1);
    // The outer loop area ≈ 10m × 12m = 120m²
    const big = rooms.find((r) => r._loop?.area > 100);
    expect(big).toBeDefined();
    expect(big._loop.area).toBeCloseTo(120, 10); // within 10m²
  });

  it('outer rectangle + 1 partition → ≥2 rooms', () => {
    const serverSegs = [
      seg(0, 600, 500, 600, 'H'),
      seg(500, 0, 500, 600, 'V'),
      seg(0, 0, 500, 0, 'H'),
      seg(0, 0, 0, 600, 'V'),
      seg(0, 300, 500, 300, 'H'),  // partition at y=300 (middle, 6m from top)
    ];

    const { walls, rooms } = runPipeline(serverSegs, ORIG_W, ORIG_H, IMG_SCALE, PPM_ORIG);
    expect(walls.length).toBe(5);
    expect(rooms.length).toBeGreaterThanOrEqual(2);
  });

  it('outer + 1H + 2V partitions → ≥4 rooms', () => {
    const serverSegs = [
      seg(0, 600, 500, 600, 'H'),
      seg(500, 0, 500, 600, 'V'),
      seg(0, 0, 500, 0, 'H'),
      seg(0, 0, 0, 600, 'V'),
      seg(0, 300, 500, 300, 'H'),     // mid horizontal partition
      seg(200, 0, 200, 300, 'V'),     // left vertical partition (top half)
      seg(350, 0, 350, 300, 'V'),     // right vertical partition (top half)
    ];

    const { walls, rooms } = runPipeline(serverSegs, ORIG_W, ORIG_H, IMG_SCALE, PPM_ORIG);
    expect(walls.length).toBe(7);
    expect(rooms.length).toBeGreaterThanOrEqual(4);
  });
});

// ---------------------------------------------------------------------------
// Suite 2: Endpoint drift from server rounding (the actual ML case)
// ---------------------------------------------------------------------------

describe('Full pipeline — endpoint drift [REFERENCE INPUT]', () => {
  const ORIG_W = 500, ORIG_H = 600;
  const IMG_SCALE = 512 / Math.max(ORIG_W, ORIG_H);
  const PPM_ORIG = 50;

  it('1px rounding on each corner still forms 1 room (snapTol=0.05m = 2.5px orig)', () => {
    // Server rounds orig px to nearest integer.
    // 1px drift in original space = 1/PPM_ORIG = 0.02m drift in world.
    // snapTol=0.05m → should snap these together.
    const serverSegs = [
      seg(0, 600, 501, 600, 'H'),    // bottom: right end +1px
      seg(500, 1, 500, 599, 'V'),    // right: both ends ±1px
      seg(0, 0, 500, 0, 'H'),        // top: exact
      seg(1, 0, 1, 601, 'V'),        // left: both ends ±1px and shifted right 1px
    ];

    const { walls, rooms } = runPipeline(serverSegs, ORIG_W, ORIG_H, IMG_SCALE, PPM_ORIG);
    // With 1px drift at 50px/m = 0.02m drift → within snapTol=0.05m
    expect(rooms.length).toBeGreaterThanOrEqual(1);
  });

  it('3px rounding (0.06m at 50ppm) EXCEEDS snapTol=0.05m — rooms may fail', () => {
    // This documents the boundary condition.
    // 3px drift = 3/50 = 0.06m > snapTol=0.05m
    // createWallsFromSegments will NOT snap these → findClosedLoops must bridge
    // findClosedLoops tolerance = 0.15m → should still work
    const serverSegs = [
      seg(0, 600, 503, 597, 'H'),    // bottom: right shifted 3px in both dims
      seg(497, 3, 497, 597, 'V'),    // right: shifted 3px left, 3px in
      seg(0, 0, 500, 0, 'H'),        // top: exact
      seg(0, 0, 0, 600, 'V'),        // left: exact
    ];

    const { walls, rooms } = runPipeline(serverSegs, ORIG_W, ORIG_H, IMG_SCALE, PPM_ORIG);
    // findClosedLoops with 0.15m tolerance bridges the 0.06m gap
    // May find a room (loop) even if createWallsFromSegments didn't snap
    expect(rooms.length).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// Suite 3: Scale calibration sensitivity — does wrong ppm kill rooms?
// ---------------------------------------------------------------------------

describe('Full pipeline — calibration sensitivity [REFERENCE INPUT]', () => {
  const ORIG_W = 500, ORIG_H = 600;
  const IMG_SCALE = 512 / Math.max(ORIG_W, ORIG_H);

  const serverSegs = [
    seg(0, 600, 500, 600, 'H'),
    seg(500, 0, 500, 600, 'V'),
    seg(0, 0, 500, 0, 'H'),
    seg(0, 0, 0, 600, 'V'),
  ];

  it('correct ppm=50 (500px=10m) → rooms pass minArea=0.6m²', () => {
    const { rooms } = runPipeline(serverSegs, ORIG_W, ORIG_H, IMG_SCALE, 50);
    expect(rooms.length).toBeGreaterThanOrEqual(1);
    rooms.forEach((r) => expect(r._loop.area).toBeGreaterThan(0.6));
  });

  it('low ppm=5 (500px=100m!) → rooms still pass (area would be huge)', () => {
    // If user draws reference line = 100m, ppm=5 px/m
    // All world coords are ×10 bigger, area ×100 bigger → still passes minArea filter
    const { rooms } = runPipeline(serverSegs, ORIG_W, ORIG_H, IMG_SCALE, 5);
    expect(rooms.length).toBeGreaterThanOrEqual(1);
  });

  it('very high ppm=500 (500px=1m!) → all walls <0.2m? Or rooms <0.6m²?', () => {
    // If user draws reference = 1m, ppm=500 px/m
    // Plan is 500px × 600px = 1m × 1.2m in world
    // Room area ≈ 1.2m² → barely above minArea=0.6m²
    // But walls might be filtered as < minLength=0.2m (each wall is ~1m)
    const { walls, rooms } = runPipeline(serverSegs, ORIG_W, ORIG_H, IMG_SCALE, 500);
    // walls should still have length > 0.2m (each wall is ~1m at 500ppm)
    expect(walls.length).toBeGreaterThan(0);
    // rooms might or might not form depending on wall topology
    console.log(`ppm=500: ${walls.length} walls, ${rooms.length} rooms, areas:`, 
      rooms.map(r => r._loop?.area));
  });

  it('extremely high ppm=5000 → walls < minLength=0.2m, NO walls, NO rooms', () => {
    // 500px at 5000px/m = 0.1m walls → filtered out as too short
    const { walls, rooms } = runPipeline(serverSegs, ORIG_W, ORIG_H, IMG_SCALE, 5000);
    expect(walls.length).toBe(0);
    expect(rooms.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Suite 4: Realistic ML output — broken topology
// ---------------------------------------------------------------------------

describe('Full pipeline — topology defects [REFERENCE INPUT]', () => {
  const ORIG_W = 500, ORIG_H = 600;
  const IMG_SCALE = 512 / Math.max(ORIG_W, ORIG_H);
  const PPM_ORIG = 50;

  it('missing one wall (open U) → 0 rooms', () => {
    const serverSegs = [
      seg(0, 600, 500, 600, 'H'),   // bottom
      seg(500, 0, 500, 600, 'V'),   // right
      // top is MISSING
      seg(0, 0, 0, 600, 'V'),       // left
    ];
    const { rooms } = runPipeline(serverSegs, ORIG_W, ORIG_H, IMG_SCALE, PPM_ORIG);
    expect(rooms.length).toBe(0);
  });

  it('two overlapping rooms (partition between rooms) → ≥2 rooms', () => {
    const serverSegs = [
      // Left room (5m × 12m)
      seg(0, 0, 0, 600, 'V'),
      seg(0, 0, 250, 0, 'H'),
      seg(250, 0, 250, 600, 'V'),
      seg(0, 600, 250, 600, 'H'),
      // Right room (5m × 12m)
      seg(250, 0, 500, 0, 'H'),
      seg(500, 0, 500, 600, 'V'),
      seg(250, 600, 500, 600, 'H'),
      // The partition at x=250 is shared — already included
    ];
    const { rooms } = runPipeline(serverSegs, ORIG_W, ORIG_H, IMG_SCALE, PPM_ORIG);
    expect(rooms.length).toBeGreaterThanOrEqual(2);
  });
});

