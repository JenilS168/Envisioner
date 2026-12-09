import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
const backup=process.argv[2];
const previous = {
  name: 'converter-regression-before',
  resolveId(id) { if (id === 'previous-adapter' || id === 'previous-plan') return '\0'+id; },
  load(id) {
    if (id === '\0previous-adapter') return readFileSync(backup+'/mlAdapter.js','utf8').replace("'./planToEnvisioner'","'previous-plan'");
    if (id === '\0previous-plan') return readFileSync(backup+'/planToEnvisioner.js','utf8').replace("'./geometry'","'/src/utils/geometry.js'");
  },
};
const vite = await createServer({plugins:backup?[previous]:[],server:{middlewareMode:true,hmr:false},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
try {
  const { adaptMlResponse } = await vite.ssrLoadModule('/src/utils/mlAdapter.js');
  const { assembleEnvisionerProject } = await vite.ssrLoadModule('/src/utils/planToEnvisioner.js');
  const {normaliseProject,projectToDesign} = await vite.ssrLoadModule("/src/utils/project.js");
  const previousAdapter = backup ? (await vite.ssrLoadModule("previous-adapter")).adaptMlResponse : adaptMlResponse;
  const result = {};
  for (const [name, ppm] of Object.entries({compact:335/(25.5*.3048),stairs:281/(32*.3048),color:320/(22.25*.3048),garage:27})) {
    result[name]={};
    for (const version of ['before','after']) {
      const response=JSON.parse(readFileSync(new URL(version+'_'+name+'.json',import.meta.url)));
      const calibration={refLine:{x1:0,y1:0,x2:100,y2:0},refLengthMeters:100/ppm};
      const draft=(version==="before" ? previousAdapter : adaptMlResponse)(response,calibration,name);
      const floor=assembleEnvisionerProject(draft.walls,draft.rooms.map(({_loop,...room})=>room),draft.openings,{furniture:draft.furniture,loops:draft.rooms.map(room=>room._loop)}).design.floors[0];
      const project=normaliseProject({schemaVersion:1,projectId:name,projectName:name,units:"meters",floors:[floor]}).project;
      const imported=projectToDesign(project);
      if (version === 'after') writeFileSync(new URL(name+'.envisioner.json',import.meta.url),JSON.stringify(project,null,2));
      assert.deepEqual(imported.floors[0].furniture,floor.furniture);
      assert.equal(floor.furniture.length,response.furniture_candidates?.length??0);
      assert.ok(floor.furniture.every(f=>Number.isFinite(f.x)&&Number.isFinite(f.y)));
      result[name][version]={walls:floor.walls.length,rooms:floor.rooms.length,openings:floor.doors.length+floor.windows.length,furniture:floor.furniture.length,dangling:response.counts.graph_true_dangling};
    }
  }
  console.log(JSON.stringify(result));
  writeFileSync(new URL('import_results.json',import.meta.url),JSON.stringify(result,null,2));
} finally {await vite.close()}
