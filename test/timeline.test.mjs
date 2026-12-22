import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packLanes, barGeometry, captureScroll, restoreScroll } from '../docs/ui/bundle.js';

const row = (id, claimed, ended, enqueued = 0) => ({ id, claimed, ended, enqueued });

test('packs by execution overlap, not queue wait; touching endpoints share a lane', () => {
  const result = packLanes([row(4, 40, 50), row(2, 10, 30), row(1, 0, 10), row(3, 15, 20)], 0, 60, 60);
  assert.equal(result.count, 2);
  assert.deepEqual(result.jobs.map(j => [j.id, j.lane]), [[1, 0], [2, 0], [3, 1], [4, 0]]);
});

test('lane count equals peak concurrency for many overlapping intervals', () => {
  const rows = Array.from({ length: 200 }, (_, i) => row(i, (i * 17) % 97, (i * 17) % 97 + 1 + (i * 13) % 30));
  const peak = Math.max(...Array.from({ length: 128 }, (_, t) => rows.filter(j => j.claimed <= t && j.ended > t).length));
  const result = packLanes(rows, 0, 128, 128);
  assert.equal(result.count, peak);
  for (const a of result.jobs) for (const b of result.jobs) {
    if (a.id !== b.id && a.lane === b.lane) assert.ok(a.finish <= b.claimed || b.finish <= a.claimed);
  }
});

test('missing claims stay out of lanes and bounded missing ends do not grow to now', () => {
  const result = packLanes([row(1, null, 40), row(2, 10, 20), row(3, 15, null)], 0, 100, 50);
  assert.equal(result.jobs.length, 2);
  assert.equal(result.jobs.find(j => j.id === 2).finish, 20);
  assert.equal(result.jobs.find(j => j.id === 3).finish, 50);
});

test('window clipping preserves the wall-clock scale and clips long wait tails', () => {
  const j = { ...row(1, 12, 80, -100), finish: 80 };
  assert.deepEqual(barGeometry(j, 10, 50, 400), { x: 20, width: 380, waitX: 0, waitWidth: 20 });
  assert.equal(packLanes([row(1, 100, 200), row(2, 0, 5)], 10, 50, 50).jobs.length, 0);
});

test('detail scroll restoration follows each named region', () => {
  const before = [{ dataset: { scroll: 'detail' }, scrollTop: 300 }, { dataset: { scroll: 'result' }, scrollTop: 45 }];
  const after = [{ dataset: { scroll: 'result' }, scrollTop: 0 }, { dataset: { scroll: 'detail' }, scrollTop: 0 }];
  restoreScroll(after, captureScroll(before));
  assert.deepEqual(after.map(x => x.scrollTop), [45, 300]);
});

test('runs ending exactly at the window boundary do not consume lanes', () => {
  const result = packLanes([row(1, 0, 10), row(2, 1, 10), row(3, 2, 10)], 10, 20, 20);
  assert.equal(result.count, 0);
});

test('unknown or zero-duration runs stay in the table without inflating concurrency', () => {
  assert.equal(packLanes([row(1, 10, 10), row(2, 10, 5)], 0, 20, 20).count, 0);
});
