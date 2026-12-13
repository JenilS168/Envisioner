// Export untouched defaults unless an explicit scale and review selection are supplied.
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

const cache = resolve(process.argv[2] ?? 'ml/training/external_cache/public30');
const cases = JSON.parse(await readFile(new URL('manifest.json', import.meta.url)));
const keys = process.argv[3] ? JSON.parse(await readFile(process.argv[3])) :
  cases.flatMap(c => c.source === 'cubi' ? [c.key,c.key+'.scan'] : [c.key]);
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onload?.();
    this.onloadend?.();
  }
};
const app = await createServer({configFile:false,appType:'custom',
  server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true,include:[]}});
try {
  const { adaptMlResponse } = await app.ssrLoadModule('/src/utils/mlAdapter.js');
  const { assembleReviewedProject } = await app.ssrLoadModule('/src/utils/planToEnvisioner.js');
  const { normaliseProject, designToProject, projectToDesign } = await app.ssrLoadModule('/src/utils/project.js');
  const { buildExportScene } = await app.ssrLoadModule('/src/utils/exportGlb.js');
    for (const entry of keys) {
      const { key, source = key, calibration, accepted = [] } = typeof entry === 'string' ? { key: entry } : entry;
      const raw = JSON.parse(await readFile(join(cache,source+'.raw.json')));
      const side = Math.max(raw.input.original_width,raw.input.original_height);
      const draft = adaptMlResponse(raw,calibration ?? {refLine:{x1:0,y1:0,x2:side,y2:0},refLengthMeters:16},key);
      const items = [...draft.furniture,...draft.stairs].map(i => ({...i,excluded:i.needsReview && !accepted.includes(i.id)}));
      for (const id of accepted) assert.ok(items.some(item => item.id === id));
      const { design } = assembleReviewedProject(draft.walls,draft.rooms,draft.openings,items,new Set(),true);
      const project = normaliseProject(designToProject(design,{projectName:key})).project;
      const floor = project.floors[0];
      const frame = p => {
        const {x,y} = draft.xform.worldToProc(p.x,p.y);
        const factor = 1024 / (raw.input.scale*side);
        return [x*factor,y*factor];
      };
      const openings = [];
      for (const [type, objects] of [['door',floor.doors],['window',floor.windows]]) {
        for (const o of objects) {
          const w = floor.walls.find(w => w.id === o.wallId);
          assert.ok(w);
          const a = frame(w.start), b = frame(w.end);
          openings.push({type,center:a.map((v,i)=>v+(b[i]-v)*o.position),start:a,end:b});
        }
      }
      const visibleRooms = new Set(floor.rooms.map(r=>r.id));
      const geometry = {
        walls:floor.walls.map(w=>[frame(w.start),frame(w.end)]), openings,
        rooms:draft.rooms.filter(r=>visibleRooms.has(r.id)).map(r=>r._loop.points.map(frame)),
        furniture:floor.furniture.length,stairs:floor.stairs.length,
      };
      const scene = buildExportScene(projectToDesign(project));
      const glb = Buffer.from(await new GLTFExporter().parseAsync(scene,{binary:true}));
      assert.equal(glb.readUInt32LE(0),0x46546c67);
      assert.equal(glb.readUInt32LE(8),glb.length);
      const json = JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)));
      assert.ok(json.meshes?.length);
      await writeFile(join(cache,key+'.glb'),glb);
      await writeFile(join(cache,key+'.envisioner.json'),JSON.stringify(project));
      await writeFile(join(cache,key+'.geometry.json'),JSON.stringify(geometry));
    }
} finally { await app.close(); }
