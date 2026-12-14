import test from 'node:test';
import assert from 'node:assert/strict';
import { createQualityController, QUALITY_STEPS } from '../src/map3d/quality.js';

// Feed frames of the given durations; `now` advances by each frame's length.
function run(q, frames, start = 0) {
  const out = [];
  let now = start;
  for (const ms of frames) {
    now += ms;
    const r = q.push(ms, now);
    if (r) out.push({ r, now });
  }
  return { out, now };
}

const repeat = (ms, totalMs) => Array.from({ length: Math.ceil(totalMs / ms) }, () => ms);

test('quality: steps are shadows, then pixel ratio, then edges', () => {
  assert.deepEqual(QUALITY_STEPS, ['shadows-off', 'pixel-ratio-1', 'edges-off']);
});

test('quality: 50 ms frames for 2.1 s step shadows off exactly once', () => {
  const q = createQualityController({ thresholdMs: 40, windowMs: 2000 });
  const { out } = run(q, repeat(50, 2100));
  assert.equal(out.length, 1);
  assert.equal(out[0].r, 'shadows-off');
  assert.ok(out[0].now >= 2000, 'not before 2 s of slow frames');
});

test('quality: continuing slow frames step down in order, then null forever', () => {
  const q = createQualityController({ thresholdMs: 40, windowMs: 2000 });
  const { out, now } = run(q, repeat(50, 6100));
  assert.deepEqual(
    out.map((o) => o.r),
    ['shadows-off', 'pixel-ratio-1', 'edges-off'],
  );
  // each step needs its own 2 s of slow frames
  assert.ok(out[1].now - out[0].now >= 2000);
  assert.ok(out[2].now - out[1].now >= 2000);
  const more = run(q, repeat(80, 20000), now);
  assert.deepEqual(more.out, []);
});

test('quality: 20 ms frames never step', () => {
  const q = createQualityController({ thresholdMs: 40, windowMs: 2000 });
  assert.deepEqual(run(q, repeat(20, 30000)).out, []);
});

test('quality: alternating 30/50 ms (average 40) never steps', () => {
  const q = createQualityController({ thresholdMs: 40, windowMs: 2000 });
  const frames = [];
  for (let i = 0; i < 1000; i++) frames.push(i % 2 ? 50 : 30);
  assert.deepEqual(run(q, frames).out, []);
  const q2 = createQualityController({ thresholdMs: 40, windowMs: 2000 });
  const frames2 = [];
  for (let i = 0; i < 1000; i++) frames2.push(i % 2 ? 30 : 50);
  assert.deepEqual(run(q2, frames2).out, []);
});

test('quality: a short slow burst between fast frames does not step', () => {
  const q = createQualityController({ thresholdMs: 40, windowMs: 2000 });
  const frames = [...repeat(50, 1500), ...repeat(16, 1000), ...repeat(50, 1500)];
  assert.deepEqual(run(q, frames).out, []);
});

test('quality: a long pause (e.g. hidden tab) is ignored, not counted as a slow frame', () => {
  const q = createQualityController({ thresholdMs: 40, windowMs: 2000 });
  const { now } = run(q, repeat(16, 500));
  assert.equal(q.push(5000, now + 5000), null);
  assert.deepEqual(run(q, repeat(16, 3000), now + 5000).out, []);
});
