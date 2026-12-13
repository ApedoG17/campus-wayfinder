import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromLocal } from '../src/geo.js';
import { dialGeometry, dialRadii, dialTicks } from '../src/dial.js';

const user = { lat: 5.6506, lng: -0.1869 };
// 30 m east, then 40 m north: east along the walkway, then a left turn.
const route = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 40 }].map((p) => fromLocal(p, user));

// "M x y L x y L x y" -> [[x, y], ...]
const points = (d) => d.replace(/^M/, '').split('L').map((s) => s.trim().split(/\s+/).map(Number));

function assertNoNaN(value, where = 'geometry') {
  const json = JSON.stringify(value);
  assert.ok(!/NaN|null/.test(json), `${where} has NaN: ${json}`);
}

test('heading east (upDeg 90): first segment goes up, the left turn goes left', () => {
  const g = dialGeometry({ ahead: route, user, upDeg: 90, size: 156 });
  const [a, b, c] = points(g.pathD);
  assert.ok(Math.abs(b[0] - a[0]) < 0.5, 'first segment is vertical');
  assert.ok(b[1] < a[1] - 10, 'first segment goes up (y decreasing)');
  assert.ok(c[0] < b[0] - 10, 'second segment goes left (x decreasing)');
  assert.ok(Math.abs(c[1] - b[1]) < 0.5, 'second segment is horizontal');
});

test('north-up (upDeg 0): the same route first goes right', () => {
  const g = dialGeometry({ ahead: route, user, upDeg: 0, size: 156 });
  const [a, b] = points(g.pathD);
  assert.ok(b[0] > a[0] + 10, 'first segment goes right (x increasing)');
  assert.ok(Math.abs(b[1] - a[1]) < 0.5);
});

test('user marker sits at the centre, lower third; 60 m = inner radius', () => {
  const size = 156;
  const { c, r } = dialRadii(size);
  const g = dialGeometry({ ahead: route, user, upDeg: 90, size });
  const [a, b] = points(g.pathD);
  assert.ok(Math.abs(a[0] - c) < 0.2 && Math.abs(a[1] - (c + 0.32 * r)) < 0.2, 'path starts at the user marker');
  assert.ok(Math.abs((a[1] - b[1]) - (30 / 60) * r) < 0.3, '30 m is half the inner radius');
  assert.deepEqual(g.user, { x: c, y: +(c + 0.32 * r).toFixed(1) });
});

test('the N cardinal is on the left for upDeg 90, on top for upDeg 0', () => {
  const { c } = dialRadii(156);
  const east = dialGeometry({ ahead: route, user, upDeg: 90, size: 156 });
  const n90 = east.cardinals.find((k) => k.label === 'N');
  assert.ok(n90.x < c - 20 && Math.abs(n90.y - c) < 0.5, `N at left: ${JSON.stringify(n90)}`);
  assert.equal(east.ringRotationDeg, -90);

  const north = dialGeometry({ ahead: route, user, upDeg: 0, size: 156 });
  const n0 = north.cardinals.find((k) => k.label === 'N');
  assert.ok(n0.y < c - 20 && Math.abs(n0.x - c) < 0.5);
  assert.deepEqual(north.cardinals.map((k) => k.label), ['N', 'E', 'S', 'W']);
});

test('tip is at the path end and points along the last segment', () => {
  const up = dialGeometry({ ahead: route, user, upDeg: 90, size: 156 });
  const last = points(up.pathD).at(-1);
  assert.deepEqual([up.tip.x, up.tip.y], last);
  assert.ok(Math.abs(up.tip.angleDeg - -90) < 0.5 || Math.abs(up.tip.angleDeg - 270) < 0.5, `left: ${up.tip.angleDeg}`);

  const flat = dialGeometry({ ahead: route, user, upDeg: 0, size: 156 });
  assert.ok(Math.abs(flat.tip.angleDeg) < 0.5, `up: ${flat.tip.angleDeg}`);
});

test('fewer than 2 points: a straight segment toward the next point, capped at 60 m', () => {
  const far = fromLocal({ x: 400, y: 0 }, user); // 400 m east, e.g. a straight-line fallback
  const { r } = dialRadii(156);
  const g = dialGeometry({ ahead: [far], user, upDeg: 90, size: 156 });
  const pts = points(g.pathD);
  assert.equal(pts.length, 2);
  assert.ok(Math.abs(pts[0][1] - pts[1][1] - r) < 0.3, 'drawn 60 m (inner radius) straight up');
  assert.ok(Math.abs(pts[0][0] - pts[1][0]) < 0.3);
  assertNoNaN(g);
});

test('a route longer than 60 m is cut at 60 m', () => {
  const long = [{ x: 0, y: 0 }, { x: 0, y: 100 }].map((p) => fromLocal(p, user));
  const { r } = dialRadii(156);
  const g = dialGeometry({ ahead: long, user, upDeg: 0, size: 156 });
  const [a, b] = points(g.pathD);
  assert.ok(Math.abs(a[1] - b[1] - r) < 0.3);
});

test('no NaN for normal, empty, duplicate or missing inputs', () => {
  assertNoNaN(dialGeometry({ ahead: route, user, upDeg: 90, size: 156 }), 'normal');
  assertNoNaN(dialGeometry({ ahead: [], user, upDeg: 0, size: 156 }), 'empty');
  assertNoNaN(dialGeometry({ ahead: [user, user], user, upDeg: 0, size: 156 }), 'duplicate');
  assertNoNaN(dialGeometry({ ahead: route, user, upDeg: null, size: 156 }), 'null heading');
  assertNoNaN(dialGeometry({ ahead: route, user: { lat: null, lng: null }, upDeg: 45, size: 156 }), 'no user');
  assertNoNaN(dialGeometry({ ahead: null, user, upDeg: 45 }), 'no ahead');
});

test('ticks: 24 lines, majors every 90 degrees', () => {
  const t = dialTicks(156);
  assert.equal(t.length, 24);
  assert.equal(t.filter((k) => k.major).length, 4);
  assertNoNaN(t, 'ticks');
});

test('dashFromM: the path splits into a solid and a dashed part at that distance', () => {
  // route: 30 m east, then 40 m north; the last bit (dashed) starts 30 m along.
  const g = dialGeometry({ ahead: route, user, upDeg: 90, size: 156, dashFromM: 30 });
  const solid = points(g.solidD), dash = points(g.dashD), all = points(g.pathD);
  assert.deepEqual(solid[0], all[0]);
  assert.deepEqual(solid.at(-1), all[1], 'solid ends at the corner');
  assert.deepEqual(dash[0], all[1], 'dash starts at the corner');
  assert.deepEqual(dash.at(-1), all.at(-1), 'dash ends at the path end');
  assertNoNaN(g);
});

test('dashFromM: 0 dashes everything, null or beyond 60 m dashes nothing', () => {
  const on = dialGeometry({ ahead: route, user, upDeg: 90, size: 156, dashFromM: 0 });
  assert.equal(on.solidD, '');
  assert.equal(on.dashD, on.pathD);
  for (const dashFromM of [null, undefined, 75]) {
    const g = dialGeometry({ ahead: route, user, upDeg: 90, size: 156, dashFromM });
    assert.equal(g.solidD, g.pathD);
    assert.equal(g.dashD, '');
  }
});
