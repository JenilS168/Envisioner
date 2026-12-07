// Replay the seven source panels and the independently marked control through HTTP,
// the review adapter, project serialization and the same GLB exporter as the editor.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createServer } from 'vite';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

const port = Number(process.argv[2] ?? '7437');
const endpoint = `http://127.0.0.1:${port}`;
const health = await (await fetch(endpoint+'/health')).json();
assert.equal(health.pipeline_version,'plan-symbols-5');
const out = resolve('ml/training/external_cache/release');
await mkdir(out,{recursive:true});
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) { this.result = await blob.arrayBuffer(); this.onload?.(); this.onloadend?.(); }
};
const app = await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,hmr:false},
  optimizeDeps:{noDiscovery:true,include:[]}});
try {
  const {adaptMlResponse} = await app.ssrLoadModule('/src/utils/mlAdapter.js');
  const {assembleReviewedProject} = await app.ssrLoadModule('/src/utils/planToEnvisioner.js');
  const {normaliseProject,designToProject,projectToDesign} = await app.ssrLoadModule('/src/utils/project.js');
  const {buildExportScene} = await app.ssrLoadModule('/src/utils/exportGlb.js');
  const calibrations = [[346,55*.3048],[309,25.5*.3048],[115,12*.3048],[219,32*.3048],
    [258,28*.3048],[27,1],[99,(15+1/12)*.3048],[266,32*.3048]];
  const results = [];
  for (const [index,[px,meters]] of calibrations.entries()) {
    const name = index < 7 ? 'plan'+(index+1) : 'control';
    const path = index<7 ? 'ml/regression/style_review/'+name+'.png' : 'ml/fixtures/plan_a_colored_residential.jpg';
    const form = new FormData();
    form.append('image',new Blob([await readFile(path)],{type:index<7?'image/png':'image/jpeg'}),path.split('/').pop());
    const response = await fetch(endpoint+'/convert',{method:'POST',body:form});
    assert.ok(response.ok,`Conversion of ${name} returned ${response.status}`);
    const raw = await response.json();
    await writeFile(join(out,name+'.raw.json'),JSON.stringify(raw));
    const draft = adaptMlResponse(raw,{refLine:{x1:0,y1:0,x2:px,y2:0},refLengthMeters:meters},name);
    const items = [...draft.furniture,...draft.stairs].map(item=>({...item,excluded:item.needsReview}));
    const {design}=assembleReviewedProject(draft.walls,draft.rooms,draft.openings,items,new Set(),true);
    const project=normaliseProject(designToProject(design,{projectName:name})).project;
    const floor=project.floors[0];
    assert.ok([...floor.doors,...floor.windows].every(o=>floor.walls.some(w=>w.id===o.wallId)));
    await writeFile(join(out,name+'.envisioner.json'),JSON.stringify(project,null,2));
    const scene=buildExportScene(projectToDesign(project));
    const buffer=Buffer.from(await new GLTFExporter().parseAsync(scene,{binary:true}));
    assert.equal(buffer.readUInt32LE(0),0x46546c67);
    assert.equal(buffer.readUInt32LE(8),buffer.length);
    await writeFile(join(out,name+'.glb'),buffer);
    const imgScale=raw.input.processing_width/raw.input.original_width;
    const hosted=draft.openings.map(o=>{
      const wall=draft.walls.find(w=>w.id===o.wallId);
      const from=draft.xform.worldToProc(wall.start.x,wall.start.y);
      const to=draft.xform.worldToProc(wall.end.x,wall.end.y);
      return {type:o.type, x:(from.x+(to.x-from.x)*o.position)/imgScale,
        y:(from.y+(to.y-from.y)*o.position)/imgScale, angle:Math.atan2(to.y-from.y,to.x-from.x)*180/Math.PI};
    });
    await writeFile(join(out,name+'.hosts.json'),JSON.stringify(hosted));
    const row={name,walls:floor.walls.length,rooms:floor.rooms.length,doors:floor.doors.length,
      windows:floor.windows.length,offered:draft.furniture.length,imported:floor.furniture.length,
      stairs: draft.stairs.map(s=>({type:s.type,review:s.needsReview})),bytes:buffer.length};
    results.push(row);
    console.log(JSON.stringify(row));
  }
  await writeFile(join(out,'replay.json'),JSON.stringify(results,null,2));
} finally {await app.close();}
