/**
 * src/__tests__/walkPhysics.test.js — Tests for wall/window/furniture collisions,
 * doorway pass-through, staircase climbing across all 5 stair types, and multi-floor transitions.
 */

import { describe, it, expect } from 'vitest';
import {
  buildWalkCollider,
  findSurfaceYAt,
  resolveWalkStep,
} from '../utils/walkPhysics';

function makeTwoFloorHouse(stair) {
  return {
    floors: [
      {
        id: 'floor-0',
        label: 'Ground Floor',
        walls: [
          { id: 'w1', start: { x: 0, y: 0 }, end: { x: 8, y: 0 }, height: 3, thickness: 0.2 },
          { id: 'w2', start: { x: 8, y: 0 }, end: { x: 8, y: 8 }, height: 3, thickness: 0.2 },
          { id: 'w3', start: { x: 8, y: 8 }, end: { x: 0, y: 8 }, height: 3, thickness: 0.2 },
          { id: 'w4', start: { x: 0, y: 8 }, end: { x: 0, y: 0 }, height: 3, thickness: 0.2 },
          // Interior partition with 1 doorway and 1 glass window
          { id: 'w5', start: { x: 0, y: 4 }, end: { x: 8, y: 4 }, height: 3, thickness: 0.2 },
        ],
        doors: [
          { id: 'd1', wallId: 'w5', position: 0.5, width: 1.0, height: 2.1, isOpen: false, sillHeight: 0 },
        ],
        windows: [
          { id: 'win1', wallId: 'w5', position: 0.85, width: 1.0, height: 1.2, sillHeight: 0.9 },
        ],
        furniture: [
          { id: 'f-table', type: 'table', x: 2.0, y: 2.0, rotation: 45, scale: 1 },
          { id: 'f-rug', type: 'rug', x: 2.0, y: 6.0, rotation: 0, scale: 1 },
        ],
        stairs: stair ? [stair] : [],
        rooms: [],
      },
      {
        id: 'floor-1',
        label: '1st Floor',
        walls: [
          { id: 'u1', start: { x: 0, y: 0 }, end: { x: 8, y: 0 }, height: 3, thickness: 0.2 },
          { id: 'u2', start: { x: 8, y: 0 }, end: { x: 8, y: 8 }, height: 3, thickness: 0.2 },
          { id: 'u3', start: { x: 8, y: 8 }, end: { x: 0, y: 8 }, height: 3, thickness: 0.2 },
          { id: 'u4', start: { x: 0, y: 8 }, end: { x: 0, y: 0 }, height: 3, thickness: 0.2 },
          // Interior wall ONLY on upper floor (should not block ground floor walker)
          { id: 'u5', start: { x: 2, y: 0 }, end: { x: 2, y: 8 }, height: 3, thickness: 0.2 },
        ],
        doors: [],
        windows: [],
        furniture: [],
        stairs: [],
        rooms: [],
      },
    ],
    floorBaseYs: [0, 3],
  };
}

describe('Walk Physics — Walls, Doorways, Windows, & Furniture', () => {
  it('blocks solid walls and closed glass windows while passing freely through doorways', () => {
    const house = makeTwoFloorHouse(null);
    const collider = buildWalkCollider(house);

    // 1. Walking into solid wall at x=1.5, z=3.75 -> trying z=4.3 stops before wall face
    const hitWall = resolveWalkStep({
      collider,
      x: 1.5,
      z: 3.7,
      footY: 0,
      targetX: 1.5,
      targetZ: 4.3,
    });
    expect(hitWall.blocked).toBe(true);
    expect(hitWall.z).toBeLessThan(3.8);

    // 2. Walking straight through doorway at x=4.0 (wall w5 mid = 0.5*8 = 4.0, width 1.0)
    let x = 4.0;
    let z = 3.6;
    for (let step = 0; step < 8; step++) {
      const res = resolveWalkStep({ collider, x, z, footY: 0, targetX: x, targetZ: z + 0.1 });
      x = res.x;
      z = res.z;
      expect(res.blocked).toBe(false);
    }
    expect(z).toBeCloseTo(4.4, 4);

    // 3. Walking into window pane at x=6.8 (0.85*8 = 6.8) is blocked
    const hitWindow = resolveWalkStep({
      collider,
      x: 6.8,
      z: 3.7,
      footY: 0,
      targetX: 6.8,
      targetZ: 4.3,
    });
    expect(hitWindow.blocked).toBe(true);
    expect(hitWindow.z).toBeLessThan(3.8);
  });

  it('pushes smoothly around solid rotated furniture while walking straight over rugs', () => {
    const house = makeTwoFloorHouse(null);
    const collider = buildWalkCollider(house);

    // Try walking straight into table center (2.0, 2.0) from side
    const hitTable = resolveWalkStep({
      collider,
      x: 1.15,
      z: 2.0,
      footY: 0,
      targetX: 1.9,
      targetZ: 2.0,
    });
    expect(hitTable.blocked).toBe(true);
    expect(hitTable.x).toBeLessThan(1.65);
    expect(Math.abs(hitTable.z - 2.0)).toBeGreaterThan(0.1);

    // Walk right over area rug at (2.0, 6.0) with no obstruction
    const overRug = resolveWalkStep({
      collider,
      x: 2.0,
      z: 5.8,
      footY: 0,
      targetX: 2.0,
      targetZ: 6.2,
    });
    expect(overRug.blocked).toBe(false);
    expect(overRug.z).toBeCloseTo(6.2, 5);
  });

  it('isolates floor wall colliders vertically (upper wall never blocks ground walker)', () => {
    const house = makeTwoFloorHouse(null);
    const collider = buildWalkCollider(house);

    // Floor 1 has an interior wall u5 along x=2, y=0..8; walking across x=2 at ground footY=0 passes freely
    const groundPass = resolveWalkStep({
      collider,
      x: 1.85,
      z: 5.5,
      footY: 0,
      targetX: 2.15,
      targetZ: 5.5,
    });
    expect(groundPass.blocked).toBe(false);
    expect(groundPass.x).toBeCloseTo(2.15, 5);

    // Whereas walking across x=2 while standing on 1st floor (footY=3) IS blocked by u5!
    const upperBlock = resolveWalkStep({
      collider,
      x: 1.75,
      z: 5.5,
      footY: 3,
      targetX: 2.1,
      targetZ: 5.5,
    });
    expect(upperBlock.blocked).toBe(true);
    expect(upperBlock.x).toBeLessThan(1.9);
  });
});

describe('Walk Physics — Stair Climbing & Multi-Floor Transitions', () => {
  it('climbs straight staircase tread-by-tread onto 1st Floor slab and walks back down', () => {
    const straightStair = {
      id: 'st-1',
      type: 'straight',
      x: 5.0,
      y: 2.0,
      rotation: 0, // runs -Z (-0.5 -> +0.5 -> 3.5) along local +Z from y-1.5=0.5 to y+1.5=3.5
      width: 1.0,
      run: 3.0,
      stepCount: 15,
    };
    const house = makeTwoFloorHouse(straightStair);
    const collider = buildWalkCollider(house);

    // Start cleanly in front of stair bottom (x=5.0, z=0.35), walk straight +Z up steps to z=3.9 onto 1st Floor
    let x = 5.0;
    let z = 0.35;
    let footY = 0;
    let floorIdx = 0;
    for (let i = 0; i < 40; i++) {
      const next = resolveWalkStep({
        collider,
        x,
        z,
        footY,
        targetX: x,
        targetZ: z + 0.09,
        deltaSec: 0.04,
      });
      x = next.x;
      z = next.z;
      footY = next.footY;
      floorIdx = next.floorIdx;
    }

    expect(z).toBeGreaterThan(3.6);
    expect(footY).toBeCloseTo(3.0, 2);
    expect(floorIdx).toBe(1);

    // Now walk backwards down the staircase back onto ground floor!
    for (let i = 0; i < 42; i++) {
      const down = resolveWalkStep({
        collider,
        x,
        z,
        footY,
        targetX: x,
        targetZ: z - 0.09,
        deltaSec: 0.04,
      });
      x = down.x;
      z = down.z;
      footY = down.footY;
      floorIdx = down.floorIdx;
    }
    expect(z).toBeLessThan(0.5);
    expect(footY).toBeCloseTo(0, 2);
    expect(floorIdx).toBe(0);
  });

  it('blocks walking through the tall side/back of a staircase from ground level', () => {
    const straightStair = {
      id: 'st-back',
      type: 'straight',
      x: 5.0,
      y: 2.0,
      rotation: 0,
      width: 1.0,
      run: 3.0,
      stepCount: 15,
    };
    const house = makeTwoFloorHouse(straightStair);
    const collider = buildWalkCollider(house);

    // Approaching tall top end at z=3.75 from ground floor (footY=0) is blocked!
    const blocked = resolveWalkStep({
      collider,
      x: 5.0,
      z: 3.7,
      footY: 0,
      targetX: 5.0,
      targetZ: 3.2,
    });
    expect(blocked.blocked).toBe(true);
    expect(blocked.footY).toBe(0);
  });

  it('builds walkable rising steps across l_shape, u_shape, winder, and spiral staircases', () => {
    for (const type of ['l_shape', 'u_shape', 'winder', 'spiral']) {
      const stair = {
        id: `st-${type}`,
        type,
        x: 4.5,
        y: 5.5,
        rotation: 0,
        width: 1.0,
        run: 3.0,
        landingLength: 1.0,
        turnDirection: 'right',
        stepCount: 14,
      };
      const collider = buildWalkCollider(makeTwoFloorHouse(stair));
      const walkable = collider.stairSteps.filter((s) => !s.nonWalkable);
      expect(walkable.length).toBeGreaterThanOrEqual(14);
      const maxTopY = Math.max(...walkable.map((s) => s.maxY));
      expect(maxTopY).toBeCloseTo(3.0, 2);

      // Verify ground -> upper floor slab exists at x=2.5, z=6.0 once elevated above 2.6m
      const surf = findSurfaceYAt({
        collider,
        x: 2.5,
        z: 6.0,
        curFootY: 2.7,
      });
      expect(surf).toBeCloseTo(3.0, 2);
    }
  });
});
