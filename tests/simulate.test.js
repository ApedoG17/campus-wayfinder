import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepAlong, simulatedUser, releasedUser, STEP_M } from '../src/simulate.js';
import { distance, bearing, nearestOnSegment } from '../src/geo.js';
import { offsetPoint, alongOf } from '../src/simulate.js';

// L route: 60 m north, then 40 m east.
const A = { lat: 5.65, lng: -0.19 };
const B = offsetPoint(A, 0, 60);
const C = offsetPoint(B, 90, 40);
const L = [A, B, C];

function distToLine(p, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    best = Math.min(best, nearestOnSegment(p, pts[i], pts[i + 1]).distM);
  }
  return best;
}

test('STEP_M is 1.4 m/s * 0.25 s', () => {
  assert.ok(Math.abs(STEP_M - 0.35) < 1e-9);
});

test('stepAlong stays on the L polyline and heads along the current segment', () => {
  let along = 0;
  let r;
  let steps = 0;
  do {
    r = stepAlong(L, along, STEP_M);
    assert.ok(distToLine(r.pos, L) < 0.5, `off line at step ${steps}`);
    const seg = r.alongM <= distance(A, B) - 1e-6 ? [A, B] : [B, C];
    const want = bearing(seg[0], seg[1]);
    const diff = Math.abs(((r.heading - want + 540) % 360) - 180);
    // A step that straddles the corner may report either segment; allow only that one.
    if (Math.abs(r.alongM - distance(A, B)) > STEP_M) assert.ok(diff < 1, `heading ${r.heading} want ${want}`);
    along = r.alongM;
    steps++;
  } while (!r.arrived && steps < 1000);
  assert.ok(r.arrived);
  assert.ok(distance(r.pos, C) < 1e-6);
  assert.ok(Math.abs(along - (distance(A, B) + distance(B, C))) < 0.01);
});

test('stepAlong returns arrived at the last point when the step overshoots', () => {
  const total = distance(A, B) + distance(B, C);
  const r = stepAlong(L, total - 0.1, STEP_M);
  assert.equal(r.arrived, true);
  assert.deepEqual(r.pos, { lat: C.lat, lng: C.lng });
});

test('stepAlong handles degenerate routes', () => {
  assert.equal(stepAlong([A], 0, STEP_M).arrived, true);
  assert.equal(stepAlong([], 0, STEP_M).arrived, true);
});

const U = { lat: 1, lng: 2, heading: 40, headingAccuracy: 'poor', accuracy: 30 };

test('R11: simulating with a heading writes headingAccuracy good', () => {
  const u = simulatedUser(U, A, 90, false);
  assert.equal(u.heading, 90);
  assert.equal(u.headingAccuracy, 'good');
  assert.equal(u.accuracy, 5);
  assert.equal(u.lat, A.lat);
});

test('R11: ?nocompass writes heading null and headingAccuracy null', () => {
  const u = simulatedUser(U, A, 90, true);
  assert.equal(u.heading, null);
  assert.equal(u.headingAccuracy, null);
});

test('R11: a null step heading keeps the previous heading and its accuracy', () => {
  const u = simulatedUser({ ...U, headingAccuracy: 'good' }, A, null, false);
  assert.equal(u.heading, 40);
  assert.equal(u.headingAccuracy, 'good');
});

test('R11: a null step heading with no prior heading leaves accuracy null', () => {
  const u = simulatedUser({ ...U, heading: null, headingAccuracy: null }, A, null, false);
  assert.equal(u.heading, null);
  assert.equal(u.headingAccuracy, null);
});

test('R11: release restores heading and headingAccuracy together', () => {
  assert.deepEqual(
    (({ heading, headingAccuracy }) => ({ heading, headingAccuracy }))(releasedUser(U, 40, 'fair')),
    { heading: 40, headingAccuracy: 'fair' });
  const n = releasedUser(U, null, 'fair');
  assert.equal(n.heading, null);
  assert.equal(n.headingAccuracy, null);
});

test('alongOf projects a position onto the polyline (for adopting a late route)', () => {
  assert.ok(Math.abs(alongOf(L, A)) < 0.01);
  assert.ok(Math.abs(alongOf(L, offsetPoint(A, 0, 30)) - 30) < 0.1, 'on the first leg');
  // 5 m west of the first leg, 20 m up: projects to 20 m along.
  assert.ok(Math.abs(alongOf(L, offsetPoint(offsetPoint(A, 0, 20), 270, 5)) - 20) < 0.1);
  // Beside the second leg, 10 m east of B and 3 m north: 70 m along.
  assert.ok(Math.abs(alongOf(L, offsetPoint(offsetPoint(B, 90, 10), 0, 3)) - 70) < 0.2);
  // stepAlong continues from there along the route.
  const r = stepAlong(L, alongOf(L, offsetPoint(A, 0, 30)), STEP_M);
  assert.ok(distToLine(r.pos, L) < 0.01 && Math.abs(r.alongM - 30 - STEP_M) < 0.1);
});
