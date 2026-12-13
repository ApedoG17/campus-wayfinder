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

test('a step from 0 to 90 reaches > 80 within 10 pushes', () => {
  const f = createHeadingFilter({});
  f.push(0, 0);
  let s;
  for (let i = 1; i <= 10; i++) s = f.push(90, i * 50);
  assert.ok(s > 80 && s <= 90, `got ${s}`);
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
