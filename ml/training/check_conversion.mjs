// Replay the source panels and the independently marked control through HTTP,
// the review adapter, project serialization and the same GLB exporter as the editor.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createServer } from 'vite';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

// Source-panel coordinates, including the two bevels of the family room.
function checkShadedExterior(segments) {
  const marked = [[15,244,111,244], [332,61,332,103], [332,59,348,45],
    [350,45,408,45], [409,45,424,61]];
  for (const [x,y,X,Y] of marked) {
    const dx = X-x, dy = Y-y, length = Math.hypot(dx,dy);
    const samples = Math.ceil(length);
    let hits = 0;
    for (let i = 0; i <= samples; i++) {
      const px = x+i*dx/samples, py = y+i*dy/samples;
      if (segments.some(({x1,y1,x2,y2}) => {
        const vx = x2-x1, vy = y2-y1, size = Math.hypot(vx,vy);
        if (!size || Math.abs(vx*dx+vy*dy) < 0.97*size*length) return false;
        const t = Math.max(0,Math.min(1,((px-x1)*vx+(py-y1)*vy)/(size*size)));
        return Math.hypot(px-x1-t*vx,py-y1-t*vy) <= 4;
      })) hits++;
    }
    assert.ok(hits/(samples+1) >= 0.9, `Missing shaded exterior at (${x}, ${y})`);
  }
}

const port = Number(process.argv[2] ?? '7437');
const endpoint = `http://127.0.0.1:${port}`;
const extra = process.argv.includes('--phase2-extra');
const candidate = process.argv.includes('--v17');
const failures = [];
const saved = extra || process.argv.includes('--saved');
if (!saved) {
  const health = await (await fetch(endpoint+'/health')).json();
  assert.equal(health.pipeline_version,'plan-symbols-16');
}
if (candidate && !extra) throw new Error('Use the saved v17 replay with --phase2-extra');
const out = resolve('ml/training/external_cache', extra ? `phase2/plan-symbols-${candidate ? 17 : 16}/calibrated` : 'release');
await mkdir(out,{recursive:true});
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) { this.result = await blob.arrayBuffer(); this.onload?.(); this.onloadend?.(); }
};
const app = await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,hmr:false,watch:null},
  optimizeDeps:{noDiscovery:true,include:[]}});
try {
  const {adaptMlResponse} = await app.ssrLoadModule('/src/utils/mlAdapter.js');
  const {assembleReviewedProject} = await app.ssrLoadModule('/src/utils/planToEnvisioner.js');
  const {normaliseProject,designToProject,projectToDesign} = await app.ssrLoadModule('/src/utils/project.js');
  const {buildExportScene} = await app.ssrLoadModule('/src/utils/exportGlb.js');
  const calibrations = [[346,55*.3048],[309,25.5*.3048],[115,12*.3048],[219,32*.3048],
    [258,28*.3048],[27,1],[99,(15+1/12)*.3048],[266,32*.3048]];
  const plans = calibrations.map(([px, meters], index) => index < 7
    ? { name: 'plan'+(index+1), path: 'ml/regression/style_review/plan'+(index+1)+'.png', px, meters }
    : { name: 'control', path: 'ml/fixtures/plan_a_colored_residential.jpg', px, meters });
  // Approximate garage width for the screenshot-derived review project.
  plans.push({name:'shaded-family',path:'ml/fixtures/shaded_family_plan.png',px:96,meters:6.4});
  if (candidate) plans.push({name:'complex-color',px:320,meters:6.858});
  const results = [];
  for (const {name,path,px,meters} of plans) {
    const key = name === 'control' ? 'color' : name === 'shaded-family' ? 'shaded' :
      name === 'complex-color' ? name : 'style-'+name;
    const rawPath = extra ? join(out,'../extra',key+'.raw.json') : join(out,name+'.raw.json');
    let raw;
    if (saved) {
      raw = JSON.parse(await readFile(rawPath));
      if (extra) await writeFile(join(out,name+'.raw.json'),JSON.stringify(raw));
    } else {
      const form = new FormData();
      form.append('image',new Blob([await readFile(path)],{type:path.endsWith('.png')?'image/png':'image/jpeg'}),path.split('/').pop());
      const response = await fetch(endpoint+'/convert',{method:'POST',body:form});
      assert.ok(response.ok,`Conversion of ${name} returned ${response.status}`);
      raw = await response.json();
      await writeFile(rawPath,JSON.stringify(raw));
    }
    if (name === 'shaded-family') {
      try { checkShadedExterior(raw.segments_original_px); }
      catch (err) { if (!candidate) throw err; failures.push(err.message); }
    }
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
    const gltf = JSON.parse(buffer.subarray(20,20+buffer.readUInt32LE(12)).toString());
    for (const [kind,objects] of [['furniture',floor.furniture],['staircase',floor.stairs]]) {
      const nodes = gltf.nodes.filter(node=>node.extras?.kind===kind);
      assert.deepEqual(nodes.map(node=>node.extras.entityId ?? node.extras.stairId).sort(),
        objects.map(item=>item.id).sort());
    }
    await writeFile(join(out,name+'.glb'),buffer);
    const verifiedTurn = raw.stair_candidates.some(s => s.type==='u_shape' && s.direction_verified && !s.needs_review);
    if (name === 'plan6' && candidate && !verifiedTurn) failures.push('Missing verified U-shaped stair');
    if (name === 'plan6' && (!candidate || verifiedTurn)) {
      const turn = draft.stairs.find(stair=>stair.type==='u_shape');
      const evidence = raw.stair_candidates.find(stair=>stair.type==='u_shape');
      const corroborated = candidate
        ? ((['oriented_arrow','arrow_and_text'].includes(evidence?.direction_evidence) && evidence.arrow_orig_px?.length===2)
            || evidence?.direction_evidence==='dashed_return')
        : evidence?.direction_evidence==='dashed_return';
      assert.ok(turn && !turn.needsReview && evidence?.direction_verified && corroborated,
        'Direction evidence must corroborate the U-shaped stair');
      assert.ok(floor.stairs.some(stair=>stair.id===turn.id && stair.type==='u_shape'));
      const withoutTurn = items.map(item=>item.id===turn.id ? {...item,excluded:true} : item);
      const rejected = assembleReviewedProject(draft.walls,draft.rooms,draft.openings,withoutTurn,new Set(),true);
      assert.ok(!normaliseProject(designToProject(rejected.design)).project.floors[0].stairs.some(stair=>stair.id===turn.id));
      const withTurn = items.map(item=>item.id===turn.id ? {...item,excluded:false} : item);
      const reviewed = assembleReviewedProject(draft.walls,draft.rooms,draft.openings,withTurn,new Set(),true);
      const accepted = normaliseProject(designToProject(reviewed.design,{projectName:'Plan 6 with reviewed stair'})).project;
      assert.ok(accepted.floors[0].stairs.some(stair=>stair.id===turn.id && stair.type==='u_shape'));
      const sceneWithTurn = buildExportScene(projectToDesign(accepted));
      const glb = Buffer.from(await new GLTFExporter().parseAsync(sceneWithTurn,{binary:true}));
      const nodes = JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString()).nodes;
      assert.ok(nodes.some(n=>n.extras?.stairId===turn.id && n.children?.length===turn.stepCount));
      await writeFile(join(out,'plan6-reviewed-stair.envisioner.json'),JSON.stringify(accepted,null,2));
      await writeFile(join(out,'plan6-reviewed-stair.glb'),glb);
    }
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
  if (candidate) await writeFile(join(out,'regressions.json'),JSON.stringify(failures));
  assert.deepEqual(failures,[]);
} finally {await app.close();}
