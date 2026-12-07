import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { _assignOpeningsToWalls, adaptMlResponse } = await vite.ssrLoadModule('/src/utils/mlAdapter.js');
  const walls = [{ id: 'A', start: {x: 0, y: 0}, end: {x: 10, y: 0} },
                 { id: 'B', start: {x: 0, y: 2}, end: {x: 10, y: 2} }];
  const cand = (type,x,y) => ({type, centroidWorld: {x,y}, evidence: 'test'});
  const candidates = Array.from({length: 42}, () => cand('door', 2, 0));
  candidates.push(cand('window',2.1,0),cand('door',3.1,0),cand('door',2,2));
  const hosted = _assignOpeningsToWalls(candidates, walls);
  assert.equal(hosted.length, 3);
  assert.deepEqual(new Set(hosted[0]._ambigTypes), new Set(['door','window']));
  assert.equal(hosted[0]._needsReview, true);
  assert.equal(hosted[2].wallId, 'B');
  console.log('45 constructed candidates: 3 hosted placements; conflict flagged, neighbors preserved.');
  for (const path of process.argv.slice(2)) {
    const response = JSON.parse(readFileSync(path));
    const review = adaptMlResponse(response, {refLine: {x1:70,y1:24,x2:336,y2:24}, refLengthMeters: 32*.3048}, 'fixture');
    assert.ok(review.walls.length > 0 && review.openings.length > 0);
    console.log(path, JSON.stringify({walls:review.walls.length,rooms:review.rooms.length,openings:review.openings.length}));
  }
} finally {
  await vite.close();
}
