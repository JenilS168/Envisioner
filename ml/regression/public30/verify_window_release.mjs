// Exercise the running release on the original benchmark inputs, including GLB export.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const endpoint = 'http://127.0.0.1:' + Number(process.argv[2] || 7437);
const health = await (await fetch(endpoint+'/health')).json();
assert.equal(health.pipeline_version, 'plan-symbols-7');
const inputs = resolve('ml/training/external_cache/public30');
const study = resolve('ml/training/external_cache/window_study/public30');
const live = join(study,'live');
await mkdir(live,{recursive:true});
const keys = JSON.parse(await readFile(join(study,'keys.json')));
assert.equal(new Set(keys).size,30);
for (const key of keys) {
  const filename = key+'.png';
  const form = new FormData();
  form.append('image',new Blob([await readFile(join(inputs,filename))],{type:'image/png'}),filename);
  const response = await fetch(endpoint+'/convert',{method:'POST',body:form});
  assert.ok(response.ok, key+' returned '+response.status);
  await writeFile(join(live,key+'.raw.json'),JSON.stringify(await response.json()));
  console.log(key);
}
execFileSync(process.execPath,['ml/regression/public30/export.mjs',live,join(study,'keys.json')]);
for (const key of keys) {
  const file = key+'.geometry.json';
  assert.deepEqual(JSON.parse(await readFile(join(live,file))),
                   JSON.parse(await readFile(join(study,'candidate',file))),key);
}
console.log('Verified all 30 live exports on',health.pipeline_version,health.device);
