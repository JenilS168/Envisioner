import { describe, expect, it } from 'vitest';
import { assembleReviewedProject, detectRooms } from '../utils/planToEnvisioner';
import { floorRoomLoops } from '../utils/geometry';
import { designToProject, normaliseProject, projectToDesign } from '../utils/project';
import { buildExportScene } from '../utils/exportGlb';
import { getStairPolygons } from '../utils/stairs';

const corners = [[0,0],[5,0],[5,5],[0,5]];
const walls = corners.map(([x,y], i) => {
  const [ex,ey] = corners[(i+1)%4];
  return {id:'wall'+i, start:{x,y}, end:{x:ex,y:ey}, height:3, thickness:.2};
});
const rooms = detectRooms(walls).rooms;
const openings = ['door','window'].map((type,i) => ({
  type, wallId:walls[i].id, id:type, position:.5,width:.8,height:1.5,sillHeight:0,
}));
function roundTrip(w, r, deleted = [], items = []) {
  const {design} = assembleReviewedProject(w,r,openings,items,new Set(deleted),false);
  return projectToDesign(normaliseProject(designToProject(design)).project);
}

describe('Reviewed conversion through save, reload and GLB scene construction', () => {
  it('keeps a deleted room out of the editor, slabs and roofs even with all walls retained', () => {
    const design = roundTrip(walls,[],[rooms[0].id]);
    expect(design.floors[0].rooms).toEqual([]);
    expect(floorRoomLoops(design.floors[0])).toEqual([]);
    const kinds = [];
    buildExportScene(design).traverse(o => kinds.push(o.userData.kind));
    expect(kinds).not.toContain('floor-slab');
    expect(kinds).not.toContain('flat-roof');
    expect(design.floors[0].walls).toHaveLength(4);
  });
  it('drops only the openings attached to disabled walls', () => {
    const w = walls.map((wall,i) => ({...wall,_disabled:i===0}));
    const floor = roundTrip(w,rooms).floors[0];
    expect(floor.doors).toHaveLength(0);
    expect(floor.windows.map(x => x.wallId)).toEqual(['wall1']);
  });
  it.each(['l_shape','u_shape'])('retains %s direction and landing geometry in 3D', type => {
    const stair = {id:'turn',type,x:2,y:2,width:.8,run:2.4,landingLength:.8,
      flightGap:.55, rotation:90, turnDirection:'left',stepCount:13,needsReview:true};
    const design = roundTrip(walls,[{...rooms[0],name:'Bedroom'}],[],[stair]);
    const floor = design.floors[0];
    expect(floor.rooms[0].name).toBe('Bedroom');
    expect(floor.furniture).toEqual([]);
    expect(floor.stairs).toHaveLength(1);
    expect(getStairPolygons(floor.stairs[0])).toHaveLength(3);
    const scene = buildExportScene(design);
    let staircase;
    scene.traverse(obj => { if (obj.userData.kind==='staircase') staircase=obj; });
    expect(staircase.children).toHaveLength(stair.stepCount);
    expect(staircase.rotation.y).toBeCloseTo(-Math.PI/2);
    if (type==='u_shape') {
      const flights = staircase.children;
      expect(Math.abs(flights[0].position.x-flights.at(-1).position.x)).toBeCloseTo(1.35);
    }
  });
});
