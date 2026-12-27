// Independently re-open every binary scene, including calibrated and reviewed stairs.
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Box3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const version = process.argv.includes('--v17') ? 17 : 16;
const root = fileURLToPath(new URL(`../training/external_cache/phase2/plan-symbols-${version}/`, import.meta.url));
const results = {};
const loader = new GLTFLoader();
for (const [domain, expected] of [['public30', 30], ['extra', 21], ['calibrated', 10]]) {
  const folder = join(root, domain);
  const files = (await readdir(folder)).filter(path => path.endsWith('.glb')).sort();
  const hasTurn = version===17 && domain==='calibrated' &&
    !(JSON.parse(await readFile(join(folder,'regressions.json'),'utf8'))).includes('Missing verified U-shaped stair');
  assert.equal(files.length, expected + Number(hasTurn), domain);
  for (const name of files) {
    const bytes = await readFile(join(folder, name));
    const { scene } = await loader.parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '',
    );
    const box = new Box3().setFromObject(scene);
    assert.ok(!box.isEmpty() && [...box.min, ...box.max].every(Number.isFinite), name);
    let meshes = 0;
    let triangles = 0;
    scene.traverse(node => {
      if (!node.isMesh) return;
      const { geometry } = node;
      const positions = geometry.getAttribute('position');
      assert.ok(positions.count >= 3 && positions.array.every(Number.isFinite), name);
      if (geometry.index) assert.ok(geometry.index.array.every(i => i < positions.count), name);
      const count = geometry.index?.count ?? positions.count;
      assert.equal(count % 3, 0, name);
      triangles += count / 3;
      meshes++;
    });
    assert.ok(meshes && triangles, name);
    results[domain + '/' + name] = { meshes, triangles, bytes: bytes.length };
  }
}
await writeFile(join(root, 'glb-validation.json'), JSON.stringify(results, null, 2));
console.log('Reopened and validated', Object.keys(results).length, 'GLBs');
