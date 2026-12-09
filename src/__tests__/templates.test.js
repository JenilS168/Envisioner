/**
 * templates.test.js — Strict structural, collision, roof, and schema verification
 * for every starter blueprint in src/data/templates.js.
 */

import { describe, it, expect } from 'vitest';
import { TEMPLATE_CATALOG } from '../data/templates';
import { normaliseProject, projectToDesign } from '../utils/project';
import { floorRoomLoops, pointInPolygon } from '../utils/geometry';
import { computeFloorValidations } from '../utils/validation';
import { checkStairWallOverlap, checkStairFurnitureOverlap, checkStairOverlap } from '../utils/stairs';
import { computeProjectSchedule } from '../utils/schedule';

describe('Starter Architectural Templates (templates.js)', () => {
  it('contains three valid v1 schema projects that normalise cleanly', () => {
    expect(TEMPLATE_CATALOG.length).toBe(3);

    for (const tpl of TEMPLATE_CATALOG) {
      const { project, warnings } = normaliseProject(tpl.project);
      expect(warnings).toEqual([]);
      expect(project.floors.length).toBe(tpl.floors);

      const sched = computeProjectSchedule(projectToDesign(project));
      expect(Math.round(sched.totals.totalAreaSqm)).toBe(tpl.areaSqm);
    }
  });

  it('produces zero spatial collisions, zero unsupported walls, and valid stairwell clearance across all floors', () => {
    for (const tpl of TEMPLATE_CATALOG) {
      const floors = tpl.project.floors;

      for (let i = 0; i < floors.length; i++) {
        const floor = floors[i];
        const loops = floorRoomLoops(floor);
        const belowFloorLoops = i > 0 ? floorRoomLoops(floors[i - 1]) : [];

        // At least 1 clean enclosed room loop on every floor
        expect(loops.length).toBeGreaterThan(0);

        // Every configured room ID must correspond to a real detected room loop
        const detectedIds = new Set(loops.map((l) => l.id));
        for (const roomMeta of floor.rooms || []) {
          expect(detectedIds.has(roomMeta.id)).toBe(true);
        }

        // Run full Scene Validator -> zero issues allowed
        const validation = computeFloorValidations({
          activeFloorId: floor.id,
          walls: floor.walls || [],
          furniture: floor.furniture || [],
          stairs: floor.stairs || [],
          closedLoops: loops,
          belowFloorLoops,
          isGroundFloor: i === 0,
          allFloors: floors,
        });

        expect([...validation.invalidStairIds]).toEqual([]);
        expect([...validation.overlappingFurnIds]).toEqual([]);
        expect([...validation.unsupportedWallIds]).toEqual([]);

        // Every furniture item must reside strictly inside one of the floor's closed rooms
        for (const item of floor.furniture || []) {
          const insideAny = loops.some((l) => pointInPolygon({ x: item.x, y: item.y }, l.points));
          expect(insideAny).toBe(true);
        }

        // Upper-floor stairwell clearance check: stairs coming from floor i-1 must NOT
        // collide with walls, furniture, or stairs on floor i
        if (i > 0) {
          const incomingStairs = (floors[i - 1].stairs || []).filter((s) => s.toFloorId === floor.id);
          for (const incoming of incomingStairs) {
            for (const wall of floor.walls || []) {
              expect(checkStairWallOverlap(incoming, wall)).toBe(false);
            }
            for (const item of floor.furniture || []) {
              expect(checkStairFurnitureOverlap(incoming, item)).toBe(false);
            }
            for (const upperStair of floor.stairs || []) {
              expect(checkStairOverlap(incoming, upperStair)).toBe(false);
            }
          }
        }
      }
    }
  });
});
