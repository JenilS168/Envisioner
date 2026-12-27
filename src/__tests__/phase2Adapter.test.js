import { describe, expect, it } from 'vitest';
import { adaptMlResponse } from '../utils/mlAdapter';

function convert(overrides = {}) {
  const input = {
    processing_width: 512, processing_height: 512, original_width: 1024,
    original_height: 1024, scale: .5, dark_canvas_normalized: true, detail_tiles: 2,
  };
  const corners = [[100,100],[900,100],[900,900],[100,900]];
  const segments = corners.map(([x1,y1],i) => {
    const [x2,y2] = corners[(i+1)%4];
    return { x1,y1,x2,y2,orientation: x1 === x2 ? 'V' : 'H', length_px: 800 };
  });
  return adaptMlResponse({
    schema_version:'1.1', input, segments_original_px: segments, counts:{},timings:{},...overrides,
  }, { refLine:{ x1:12,y1:100,x2:12,y2:900 }, refLengthMeters:8 }, 'v10');
}

describe('Phase 2 source coordinates and import defaults', () => {
  it('resolves the server host by geometry even after a short wall is dropped', () => {
    const segments_original_px = [
      {x1:5,y1:5,x2:7,y2:5,orientation:'H',length_px:2},
      {x1:100,y1:100,x2:900,y2:100,orientation:'H',length_px:800},
      {x1:100,y1:130,x2:900,y2:130,orientation:'H',length_px:800},
    ];
    const host = {wall_index:1,t:.45,width_orig_px:85,segment_orig_px:[100,100,900,100]};
    const opening = {type:'door',centroid_proc_px:{x:245,y:64},area_proc_px:400,
      bbox_orig_px:{x1:445,y1:122,x2:535,y2:134},host};
    const run = () => convert({segments_original_px,opening_candidates:[opening]});
    const draft = run();
    expect(draft.openings[0]).toMatchObject({wallId:draft.walls[0].id,position:.45,width:.85});
    host.wall_index=99;
    const fallback = run();
    expect(fallback.openings[0].wallId).toBe(fallback.walls[1].id);
  });
  it('requires a clear, well supported placement at an unassigned label', () => {
    const segments_original_px = [
      {x1:100,y1:100,x2:900,y2:100,orientation:'H',length_px:800},
      {x1:100,y1:100,x2:100,y2:900,orientation:'V',length_px:800},
      {x1:900,y1:100,x2:900,y2:900,orientation:'V',length_px:800},
    ];
    const label = {name:'Bedroom',cx:500,cy:500,confidence:.95};
    const check = l => convert({segments_original_px,room_labels:[l,l]}).layoutIdeas;
    expect(check(label)).toHaveLength(1);
    expect(check({...label,confidence:.5})).toHaveLength(0);
    expect(check({...label,cx:135})).toHaveLength(0);
  });
  it('keeps room-based ideas separate from detections and off by default', () => {
    const room_labels = [{ name:'Bedroom',cx:500,cy:500 }];
    const {layoutIdeas, furniture, diagData} = convert({room_labels});
    expect(furniture).toHaveLength(0);
    expect(diagData.counts.furniture).toBe(0);
    expect(layoutIdeas).toHaveLength(1);
    expect(layoutIdeas[0]).toMatchObject({type:'bed',excluded:true,layoutIdea:true,needsReview:true});
    expect(layoutIdeas[0].sourceBox.x).toBeCloseTo(420);
    expect(convert({room_labels,furniture_candidates:[
      {type:'desk',cx:200,cy:250,width:120,height:70,rotation:0}
    ]}).layoutIdeas).toHaveLength(0);
  });
  it('preserves a measured open passage without adding a swinging leaf', () => {
    const { openings } = convert({ opening_candidates: [{
      type: 'door', evidence: 'opposed_jamb_passage', area_proc_px: 220,
      centroid_proc_px: { x: 250, y: 50 }, centroid_orig_px: { x: 500, y: 100 },
      bbox_orig_px: { x1: 350, y1: 96, x2: 650, y2: 104 },
    }] });
    expect(openings).toHaveLength(1);
    expect(openings[0]).toMatchObject({ type: 'door', isOpen: true, passage: true, width: 3 });
  });

  it('accepts only an explicitly verified straight flight with no outstanding review', () => {
    const flight = { cx:500,cy:400,run:300,width:100,stepCount:12,rotation:270 };
    const raw = [true,false,undefined,'false'].map(direction_verified => ({ ...flight,direction_verified }));
    raw.push({ ...flight,direction_verified:true,needs_review:true });
    const { stairs } = convert({ stair_candidates:raw });
    expect(stairs.map(s=>s.needsReview)).toEqual([false,true,true,true,true]);
    expect(stairs[0]).toMatchObject({ width:1,run:3,rotation:270,sourceBox:{ x:350,y:350,width:300,height:100 } });
  });

  it('assigns labels inside loops and keeps unverified visual suggestions unchecked', () => {
    const types = ['desk','wardrobe','tv_console','washer_dryer','fridge','stove'];
    const { rooms,furniture,diagData } = convert({
      room_labels:[{ name:'Master Bedroom',cx:500,cy:500 },{ name:'Hallway',cx:10,cy:10 }],
      furniture_candidates:types.map(type=>({ type,cx:200,cy:250,width:120,height:70,rotation:0,needs_review:true })),
    });
    expect(rooms.map(r=>r.name)).toEqual(['Master Bedroom']);
    expect(furniture.filter(item=>item.needsReview).map(item=>item.type)).toEqual(types);
    expect(diagData.counts).toMatchObject({ normalizedDarkCanvas:true, detailTiles:2 });
  });
});

