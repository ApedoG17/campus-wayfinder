import test from 'node:test';
import assert from 'node:assert/strict';
import { twoPointState, diffTwoPoint, createTwistGate, wheelFactor, TILT_DEG_PER_PX } from '../src/map3d/gestures.js';

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('twoPointState: centre, distance and angle', () => {
  const s = twoPointState({ x: 0, y: 0 }, { x: 100, y: 0 });
  assert.equal(s.dist, 100);
  assert.equal(s.angle, 0);
  assert.equal(s.cx, 50);
  assert.equal(s.cy, 0);
  assert.ok(near(twoPointState({ x: 0, y: 0 }, { x: 0, y: 50 }).angle, 90));
});

test('diffTwoPoint: spreading 100 -> 200 px is scale 2, no rotate/tilt', () => {
  const a = twoPointState({ x: 0, y: 0 }, { x: 100, y: 0 });
  const b = twoPointState({ x: -50, y: 0 }, { x: 150, y: 0 });
  const d = diffTwoPoint(a, b);
  assert.ok(near(d.scale, 2));
  assert.ok(near(d.rotateDeg, 0));
  assert.equal(d.tiltDeg, 0);
  assert.ok(near(d.panDx, 0) && near(d.panDy, 0));
});

test('diffTwoPoint: a quarter twist is rotateDeg 90', () => {
  const a = twoPointState({ x: 0, y: 0 }, { x: 100, y: 0 });
  const b = twoPointState({ x: 50, y: -50 }, { x: 50, y: 50 });
  const d = diffTwoPoint(a, b);
  assert.ok(near(d.rotateDeg, 90), `rotate ${d.rotateDeg}`);
  assert.ok(near(d.scale, 1));
  assert.equal(d.tiltDeg, 0);
});

test('diffTwoPoint: twist across the +/-180 seam takes the short way', () => {
  const a = { cx: 0, cy: 0, dist: 100, angle: 179 };
  const b = { cx: 0, cy: 0, dist: 100, angle: -179 };
  assert.ok(near(diffTwoPoint(a, b).rotateDeg, 2));
});

test('diffTwoPoint: both points moving down 40 px together is a 10 deg tilt', () => {
  const a = twoPointState({ x: 0, y: 100 }, { x: 100, y: 100 });
  const b = twoPointState({ x: 0, y: 140 }, { x: 100, y: 140 });
  const d = diffTwoPoint(a, b);
  assert.ok(near(d.tiltDeg, 10));
  assert.ok(near(d.scale, 1));
  assert.equal(d.rotateDeg, 0);
  assert.equal(d.panDx, 0);
  assert.equal(d.panDy, 0);
  assert.equal(TILT_DEG_PER_PX, 0.25);
  // moving up tilts the other way
  const up = diffTwoPoint(a, twoPointState({ x: 0, y: 60 }, { x: 100, y: 60 }));
  assert.ok(near(up.tiltDeg, -10));
});

test('diffTwoPoint: a two-finger drag that also pinches is a pan, not a tilt', () => {
  const a = twoPointState({ x: 0, y: 100 }, { x: 100, y: 100 });
  // midpoint moves 40 px down, spread grows by 30 px (|dcy| 40 <= 2*30)
  const b = twoPointState({ x: -15, y: 140 }, { x: 115, y: 140 });
  const d = diffTwoPoint(a, b);
  assert.equal(d.tiltDeg, 0);
  assert.ok(near(d.panDy, 40));
  assert.ok(near(d.panDx, 0));
  assert.ok(near(d.scale, 1.3));
});

test('diffTwoPoint: a vertical move while twisting (>= 5 deg) is not a tilt', () => {
  const a = { cx: 50, cy: 100, dist: 100, angle: 0 };
  const b = { cx: 50, cy: 140, dist: 100, angle: 6 };
  const d = diffTwoPoint(a, b);
  assert.equal(d.tiltDeg, 0);
  assert.ok(near(d.rotateDeg, 6));
  assert.ok(near(d.panDy, 40));
});

test('diffTwoPoint: a sideways two-finger move pans', () => {
  const a = twoPointState({ x: 0, y: 0 }, { x: 100, y: 0 });
  const b = twoPointState({ x: 30, y: 0 }, { x: 130, y: 0 });
  const d = diffTwoPoint(a, b);
  assert.ok(near(d.panDx, 30) && near(d.panDy, 0));
  assert.equal(d.tiltDeg, 0);
});

test('createTwistGate: small twists are held back until the threshold, then pass through', () => {
  const g = createTwistGate(8);
  assert.equal(g.push(3), 0);
  assert.equal(g.push(-2), 0);
  assert.equal(g.push(4), 0); // accumulated 5
  assert.ok(near(g.push(5), 10)); // accumulated 10 > 8: release everything so far
  assert.ok(near(g.push(1.5), 1.5)); // open: passes straight through
  g.reset();
  assert.equal(g.push(2), 0);
});

test('wheelFactor: 1.0015^deltaY, line mode scaled to pixels', () => {
  assert.ok(near(wheelFactor(100, 0), Math.pow(1.0015, 100)));
  assert.ok(near(wheelFactor(-100, 0), Math.pow(1.0015, -100)));
  assert.ok(near(wheelFactor(3, 1), Math.pow(1.0015, 48)));
});

test('gestures.js imports in Node without touching the DOM', async () => {
  const m = await import('../src/map3d/gestures.js');
  assert.equal(typeof m.attachGestures, 'function');
});

test('diffTwoPoint: a mostly sideways diagonal two-finger drag pans instead of tilting', () => {
  const a = { cx: 50, cy: 100, dist: 100, angle: 0 };
  const b = { cx: 110, cy: 140, dist: 100, angle: 0 };
  const d = diffTwoPoint(a, b);
  assert.equal(d.tiltDeg, 0);
  assert.ok(near(d.panDx, 60) && near(d.panDy, 40));
});

test('createGestureSession: a tap (down, no live move, up) never calls start', async () => {
  const { createGestureSession, TAP_SLOP_PX } = await import('../src/map3d/gestures.js');
  let starts = 0;
  const s = createGestureSession(() => starts++);
  // tap: pointer down, a couple of jittery moves inside the slop, pointer up
  assert.equal(s.begin(), true);
  assert.equal(s.live({ x: 10, y: 10 }, { x: 12, y: 11 }), false);
  assert.equal(s.live({ x: 10, y: 10 }, { x: 10 + TAP_SLOP_PX, y: 10 }), false);
  s.end();
  assert.equal(starts, 0);
  // long-press: down, nothing, up
  s.begin();
  s.end();
  assert.equal(starts, 0);
});

test('createGestureSession: start fires once, just before the first real callback of each gesture', async () => {
  const { createGestureSession } = await import('../src/map3d/gestures.js');
  const log = [];
  const s = createGestureSession(() => log.push('start'));
  s.begin();
  assert.equal(s.begin(), false); // second finger joins the same gesture
  assert.equal(s.live({ x: 0, y: 0 }, { x: 0, y: 7 }), true); // beyond slop
  s.emit();
  log.push('pan');
  s.emit();
  log.push('zoom');
  assert.deepEqual(log, ['start', 'pan', 'zoom']);
  assert.equal(s.live({ x: 0, y: 0 }, { x: 0, y: 1 }), true); // once started every move counts
  s.end();
  // next gesture announces again; a wheel emits without an explicit begin
  s.emit();
  log.push('wheel-zoom');
  s.emit();
  assert.deepEqual(log, ['start', 'pan', 'zoom', 'start', 'wheel-zoom']);
});
