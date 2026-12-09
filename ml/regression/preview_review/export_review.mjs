import {createServer} from 'vite';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {GLTFExporter} from 'three/examples/jsm/exporters/GLTFExporter.js';

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(value=>{this.result=value; this.onload?.(); this.onloadend?.();});
  }
};
const app=await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,hmr:false},optimizeDeps:{noDiscovery:true,include:[]}});
try {
  const {adaptMlResponse}=await app.ssrLoadModule('/src/utils/mlAdapter.js');
  const {assembleEnvisionerProject}=await app.ssrLoadModule('/src/utils/planToEnvisioner.js');
  const {normaliseProject,projectToDesign}=await app.ssrLoadModule('/src/utils/project.js');
  const {buildExportScene}=await app.ssrLoadModule('/src/utils/exportGlb.js');
  const path=name=>new URL(name,import.meta.url);
  // Reference spans from visible dimensions or estimated room widths (review scale).
  for (const [name,pixels,meters] of [['plan1',346,55*.3048],['plan2',309,25.5*.3048],['plan3',115,12*.3048],['plan4',219,32*.3048],['plan5',258,28*.3048],['plan6',27,1],['plan7',99,(15+1/12)*.3048]]) {
    const response=JSON.parse(readFileSync(path('../style_review/preview4_'+name+'.json')));
    const draft=adaptMlResponse(response,{refLine:{x1:0,y1:0,x2:pixels,y2:0},refLengthMeters:meters},name);
    assert.ok(draft.xform.procToWorld(0,10).y > draft.xform.procToWorld(0,0).y,
      'Source image and editor must agree on which side of the house is at the top');
    const offered = draft.furniture.map(item => response.furniture_candidates[Number(item.id.split('-').at(-1))-1]);
    writeFileSync(path(name+'.offered.json'), JSON.stringify(offered));
    const rooms=draft.rooms.map(({_loop,...room})=>room);
    const {design}=assembleEnvisionerProject(draft.walls,rooms,draft.openings,{loops:draft.rooms.map(r=>r._loop),furniture:draft.furniture.filter(item=>!item.needsReview).map(({needsReview,sourceBox,...item})=>item),stairs:draft.stairs.filter(item=>!item.needsReview).map(({needsReview,sourceBox,...item})=>item)});
    const project=normaliseProject({schemaVersion:1,projectId:name,projectName:name,units:'meters',floors:design.floors}).project;
    writeFileSync(path(name+'.envisioner.json'),JSON.stringify(project,null,2));
    const floor=project.floors[0];
    const ids=new Set(floor.walls.map(w=>w.id));
    assert.ok([...floor.doors,...floor.windows].every(o=>ids.has(o.wallId)));
    const scene=buildExportScene(projectToDesign(project));
    const buffer=Buffer.from(await new GLTFExporter().parseAsync(scene,{binary:true}));
    assert.equal(buffer.readUInt32LE(0),0x46546c67);
    assert.equal(buffer.readUInt32LE(8),buffer.length);
    const doc=JSON.parse(buffer.subarray(20,20+buffer.readUInt32LE(12)).toString());
    for (const [key,kind] of [['furniture','furniture'],['stairs','staircase']])
      assert.equal(doc.nodes.filter(n=>n.extras?.kind===kind).length,floor[key].length);
    writeFileSync(path(name+'.glb'),buffer);
    console.log(name,JSON.stringify({walls:floor.walls.length,rooms:rooms.length,doors:floor.doors.length,windows:floor.windows.length,furniture:floor.furniture.length,stairs:floor.stairs.length,glbBytes:buffer.length}));
  }
} finally {await app.close();}


