import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeadingFilter, classifyAccuracy } from '../src/heading.js';

const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test('smoothing across the 359 -> 1 wrap stays near 0', () => {
  const f = createHeadingFilter({});
  let t = 0;
  for (let i = 0; i < 20; i++) {
    const s = f.push(i % 2 ? 1 : 359, (t += 50));
    assert.ok(angDiff(s, 0) < 5, `got ${s}`);
  }
});

test('smoothing is time-based (tau ~0.4 s): a step from 0 to 90 settles in about 1 s', () => {
  const f = createHeadingFilter({});
  f.push(0, 0);
  let s;
  for (let t = 1000 / 60; t <= 200; t += 1000 / 60) s = f.push(90, t);
  assert.ok(s > 20 && s < 50, `after 0.2 s: ${s}`);
  for (let t = 200 + 1000 / 60; t <= 1000; t += 1000 / 60) s = f.push(90, t);
  assert.ok(s > 80 && s <= 90, `after 1 s: ${s}`);
});

test('the same step gives about the same heading at 20 Hz and 60 Hz', () => {
  const at = (hz) => {
    const f = createHeadingFilter({});
    f.push(0, 0);
    let s;
    for (let i = 1; i <= hz / 2; i++) s = f.push(90, (i * 1000) / hz);
    return s;
  };
  const a = at(20), b = at(60);
  assert.ok(Math.abs(a - b) < 2, `20 Hz ${a}, 60 Hz ${b}`);
});

test('a long gap snaps to the new reading', () => {
  const f = createHeadingFilter({});
  for (let i = 0; i < 5; i++) f.push(0, i * 50);
  assert.equal(Math.round(f.push(120, 5000)), 120);
});

test('spread is null with fewer than 5 samples', () => {
  const f = createHeadingFilter({});
  for (let i = 0; i < 4; i++) f.push(10, i * 50);
  assert.equal(f.spreadDeg(), null);
});

test('spread of identical readings is 0', () => {
  const f = createHeadingFilter({});
  for (let i = 0; i < 8; i++) f.push(123, i * 50);
  assert.ok(f.spreadDeg() < 0.01);
});

test('spread of readings alternating +-30 is > 25', () => {
  const f = createHeadingFilter({});
  for (let i = 0; i < 10; i++) f.push(i % 2 ? 30 : 330, i * 50);
  assert.ok(f.spreadDeg() > 25, `got ${f.spreadDeg()}`);
});

test('old samples fall out of the window', () => {
  const f = createHeadingFilter({ windowMs: 1000 });
  for (let i = 0; i < 10; i++) f.push(i % 2 ? 30 : 330, i * 50);
  for (let i = 0; i < 6; i++) f.push(100, 5000 + i * 50);
  assert.ok(f.spreadDeg() < 0.01);
});

test('classifyAccuracy thresholds', () => {
  assert.equal(classifyAccuracy({ iosAccuracy: -1 }), 'poor');
  assert.equal(classifyAccuracy({ iosAccuracy: 0 }), 'good');
  assert.equal(classifyAccuracy({ iosAccuracy: 24.9 }), 'good');
  assert.equal(classifyAccuracy({ iosAccuracy: 25 }), 'fair');
  assert.equal(classifyAccuracy({ iosAccuracy: 44.9 }), 'fair');
  assert.equal(classifyAccuracy({ iosAccuracy: 45 }), 'poor');
  assert.equal(classifyAccuracy({ iosAccuracy: 5, spreadDeg: 90 }), 'good');
  assert.equal(classifyAccuracy({ spreadDeg: 9.9 }), 'good');
  assert.equal(classifyAccuracy({ spreadDeg: 10 }), 'fair');
  assert.equal(classifyAccuracy({ spreadDeg: 24.9 }), 'fair');
  assert.equal(classifyAccuracy({ spreadDeg: 25 }), 'poor');
  assert.equal(classifyAccuracy({ iosAccuracy: null, spreadDeg: null }), null);
  assert.equal(classifyAccuracy({}), null);
});

// Seeded random numbers, so the noise tests are repeatable.
function rng(seed) {
  let x = seed;
  const u = () => (x = (x * 16807) % 2147483647) / 2147483647;
  return { gauss: () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u()) };
}

// Feeds 60 Hz readings from fn(seconds) for durS seconds; returns every class after 0.5 s.
function classesFor(fn, durS) {
  const f = createHeadingFilter({});
  const out = [];
  for (let t = 0; t <= durS * 1000; t += 1000 / 60) {
    f.push(((fn(t / 1000) % 360) + 360) % 360, t);
    if (t > 500) out.push(classifyAccuracy({ spreadDeg: f.spreadDeg() }));
  }
  return out;
}

test('a steady 90 degree turn over 1 s with low noise stays good', () => {
  const r = rng(7);
  const cls = classesFor((s) => 10 + (s < 1.5 ? 0 : s < 2.5 ? 90 * (s - 1.5) : 90) + r.gauss(), 5);
  assert.deepEqual([...new Set(cls)], ['good']);
});

test('walking sway (+-8 degrees at 2 Hz) stays good or fair', () => {
  const r = rng(11);
  const cls = classesFor((s) => 200 + 8 * Math.sin(2 * Math.PI * 2 * s) + r.gauss(), 5);
  assert.ok(cls.every((c) => c === 'good' || c === 'fair'), [...new Set(cls)].join());
});

test('noisy readings (+-40 degrees random) around a steady heading give poor', () => {
  const r = rng(3);
  const cls = classesFor(() => 50 + 40 * r.gauss(), 5);
  assert.equal(cls.at(-1), 'poor');
  assert.ok(cls.filter((c) => c === 'poor').length > 0.9 * cls.length, [...new Set(cls)].join());
});
