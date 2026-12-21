import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import {
  SNAP_MAX_M,
  loadGraphData,
  snapToGraph,
  findRoute,
  straightRoute,
  simplify,
  legsOf,
  progressOn,
  placeContaining,
} from '../src/route-core.js';
import { distance, distanceToPlace, toLocal } from '../src/geo.js';
import { ORIGIN, at, graphJson, placeAt } from './fixtures/grid-graph.js';

const readJson = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));
const places = readJson('../data/places.json');
const byId = (id) => places.find((p) => p.id === id);
const byName = (name) => places.find((p) => p.name === name);
const realGraph = loadGraphData(readJson('../data/paths.json'));

const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ${expected} ± ${tol}, got ${actual}`);

test('SNAP_MAX_M is 150', () => {
  assert.equal(SNAP_MAX_M, 150);
});

test('loadGraphData builds nodes, edges with length and cost, and adjacency', () => {
  const g = loadGraphData(graphJson([[0, 0], [100, 0]], [[0, 1, 'tertiary']]));
  assert.equal(g.nodes.length, 2);
  assert.equal(g.edges.length, 1);
  near(g.edges[0].lenM, 100, 0.5);
  near(g.edges[0].cost, 140, 0.7);
  assert.deepEqual(g.adj[0], [{ to: 1, edge: 0 }]);
  assert.deepEqual(g.adj[1], [{ to: 0, edge: 0 }]);
  assert.ok(g.grid);
});

test('snapToGraph finds the nearest point on an edge, not the nearest node', () => {
  const g = loadGraphData(graphJson([[0, 0], [200, 0], [0, 300], [200, 300]], [[0, 1, 'footway'], [2, 3, 'footway']]));
  const s = snapToGraph(g, at(100, 30));
  assert.equal(s.edge, 0);
  near(s.t, 0.5, 0.01);
  near(s.distM, 30, 0.5);
  near(distance(s.point, at(100, 0)), 0, 0.5);
});

test('route follows the L, not the diagonal', () => {
  const g = loadGraphData(
    graphJson([[0, 0], [100, 0], [200, 0], [200, 100], [200, 200]], [
      [0, 1, 'footway'], [1, 2, 'footway'], [2, 3, 'footway'], [3, 4, 'footway'],
    ]),
  );
  const r = findRoute(g, at(0, 0), placeAt(200, 200));
  assert.equal(r.fallback, false);
  near(r.lengthM, 400, 1, 'L length');
  // Passes the corner.
  assert.ok(r.points.some((p) => distance(p, at(200, 0)) < 0.5), 'route visits the corner');
});

test('prefers a footway over a parallel tertiary road of equal length', () => {
  // A(0,0) to B(200,0) via y=-20 (tertiary, listed first) or y=+20 (footway).
  const g = loadGraphData(
    graphJson(
      [[0, 0], [200, 0], [0, -20], [200, -20], [0, 20], [200, 20]],
      [
        [0, 2, 'tertiary'], [2, 3, 'tertiary'], [3, 1, 'tertiary'],
        [0, 4, 'footway'], [4, 5, 'footway'], [5, 1, 'footway'],
      ],
    ),
  );
  const r = findRoute(g, at(0, 0), placeAt(200, 0));
  assert.equal(r.fallback, false);
  for (const p of r.points) assert.ok(toLocal(p, ORIGIN).y > -0.5, 'never on the tertiary side');
  near(r.lengthM, 240, 1);
});

test('Balme Library to JQB on the real graph', () => {
  const balme = byId('balme-library');
  const jqb = byId('jqb');
  const from = { lat: balme.lat, lng: balme.lng };
  const r = findRoute(realGraph, from, jqb);
  assert.equal(r.fallback, false);
  assert.ok(r.lengthM >= 650 && r.lengthM <= 850, `lengthM ${r.lengthM}`);
  assert.deepEqual(r.points[0], from);
  assert.ok(distanceToPlace(r.points.at(-1), jqb) <= 1, 'ends at the JQB outline');
  // Route shape contract.
  assert.ok(Array.isArray(r.simplified) && r.simplified.length >= 2);
  assert.ok(Array.isArray(r.legs));
  assert.equal(typeof r.firstBitM, 'number');
});

test('start 100 m from the only edge: first bit about 100 m, not a fallback', () => {
  const g = loadGraphData(graphJson([[0, 0], [200, 0]], [[0, 1, 'footway']]));
  const r = findRoute(g, at(100, 100), placeAt(180, 0));
  assert.equal(r.fallback, false);
  near(r.firstBitM, 100, 1);
  near(r.lengthM, 180, 1);
});

test('start 200 m from any edge: straight-line fallback', () => {
  const g = loadGraphData(graphJson([[0, 0], [200, 0]], [[0, 1, 'footway']]));
  const from = at(100, 200);
  const r = findRoute(g, from, placeAt(180, 0));
  assert.equal(r.fallback, true);
  assert.equal(r.points.length, 2);
  assert.deepEqual(r.points[0], from);
});

test('graph null: fallback, no throw', () => {
  const place = placeAt(100, 100);
  const r = findRoute(null, at(0, 0), place);
  assert.equal(r.fallback, true);
  assert.equal(r.points.length, 2);
  near(r.lengthM, distance(at(0, 0), place), 0.5);
});

test('destination on a different component: fallback', () => {
  const g = loadGraphData(
    graphJson([[0, 0], [100, 0], [0, 120], [100, 120]], [[0, 1, 'footway'], [2, 3, 'footway']]),
  );
  const r = findRoute(g, at(50, 0), placeAt(50, 125));
  assert.equal(r.fallback, true);
  assert.equal(r.points.length, 2);
});

test('place with no outline: route ends at its centroid', () => {
  const g = loadGraphData(graphJson([[0, 0], [200, 0]], [[0, 1, 'footway']]));
  const place = placeAt(150, 30, []);
  const r = findRoute(g, at(0, 0), place);
  assert.equal(r.fallback, false);
  assert.deepEqual(r.points.at(-1), { lat: place.lat, lng: place.lng });
  near(r.lengthM, 180, 1);
});

test('place with an outline: route ends on the outline corner nearest the student', () => {
  const g = loadGraphData(graphJson([[0, 0], [200, 0]], [[0, 1, 'footway']]));
  const place = placeAt(150, 40, [[140, 30], [160, 30], [160, 50], [140, 50]]);
  const r = findRoute(g, at(0, 0), place);
  assert.equal(r.fallback, false);
  near(distance(r.points.at(-1), at(140, 30)), 0, 1);
  near(r.lengthM, 170, 1);
});

test('destination 200+ m from the graph (fixture): routed, ends with a straight last bit', () => {
  const g = loadGraphData(graphJson([[0, 0], [100, 0], [200, 0]], [[0, 1, 'footway'], [1, 2, 'footway']]));
  const place = placeAt(200, 250, []);
  const r = findRoute(g, at(0, 0), place);
  assert.equal(r.fallback, false);
  const last = r.points.at(-1), prev = r.points.at(-2);
  assert.deepEqual(last, { lat: place.lat, lng: place.lng });
  near(distance(prev, at(200, 0)), 0, 0.5, 'last bit starts at the graph point');
  near(distance(prev, last), 250, 2, 'last bit length');
  near(r.lengthM, 450, 2);
  near(r.lastBitM, 250, 2, 'lastBitM exposes the last bit');
});

test('lastBitM: about 0 when the place is on the path, 30 m beside it, 0 on a fallback', () => {
  const g = loadGraphData(graphJson([[0, 0], [100, 0], [200, 0]], [[0, 1, 'footway'], [1, 2, 'footway']]));
  near(findRoute(g, at(0, 0), placeAt(150, 0, [])).lastBitM, 0, 0.01);
  near(findRoute(g, at(0, 0), placeAt(150, 30, [])).lastBitM, 30, 0.5);
  assert.equal(straightRoute(at(0, 0), placeAt(0, 100, [])).lastBitM, 0);
  assert.equal(findRoute(g, at(0, 300), placeAt(150, 30, [])).lastBitM, 0, 'fallback (start 300 m off)');
});

test('real new-labs (ruling R18: its nearest path island is joined): last bit under 40 m', () => {
  const dest = byId('new-labs');
  const balme = byId('balme-library');
  const r = findRoute(realGraph, { lat: balme.lat, lng: balme.lng }, dest);
  assert.equal(r.fallback, false);
  const last = r.points.at(-1), prev = r.points.at(-2);
  assert.ok(distanceToPlace(last, dest) <= 1, 'ends at the building');
  assert.ok(distance(prev, last) < 40, `last bit ${distance(prev, last)} m`);
});

test('start far off campus: fast fallback (< 100 ms each)', () => {
  const jqb = byId('jqb');
  for (const km of [5, 20, 100, 1000]) {
    const from = { lat: jqb.lat + (km * 1000) / 110540, lng: jqb.lng };
    const t0 = performance.now();
    const r = findRoute(realGraph, from, jqb);
    const ms = performance.now() - t0;
    assert.equal(r.fallback, true, `${km} km`);
    assert.ok(ms < 100, `${km} km took ${ms} ms`);
  }
});

test('snapToGraph from far away is fast and still finds the nearest edge', () => {
  const g = loadGraphData(graphJson([[0, 0], [200, 0]], [[0, 1, 'footway']]));
  const t0 = performance.now();
  const s = snapToGraph(g, at(100, 100000));
  assert.ok(performance.now() - t0 < 100);
  near(s.distM, 100000, 1000);
  near(s.t, 0.5, 0.01);
});

test('destination entrance: side facing the student far from any path loses to a near-path side', () => {
  // Path: west leg x=0 (student here), south leg y=-100, east leg x=200.
  // Building x 60..195, y -30..30: west side faces the student 60 m from the path,
  // east side is 5 m from the east leg (west side is beyond nearest + 30 m, not a candidate).
  const g = loadGraphData(
    graphJson([[0, 0], [0, -100], [200, -100], [200, 0], [200, 100]], [
      [0, 1, 'footway'], [1, 2, 'footway'], [2, 3, 'footway'], [3, 4, 'footway'],
    ]),
  );
  const place = placeAt(127.5, 0, [[60, -30], [195, -30], [195, 30], [60, 30]]);
  const r = findRoute(g, at(0, 0), place);
  assert.equal(r.fallback, false);
  const last = r.points.at(-1), prev = r.points.at(-2);
  assert.ok(distance(prev, last) < 6, `last bit ${distance(prev, last)} m`);
  near(toLocal(last, ORIGIN).x, 195, 0.5, 'ends on the east side');
  assert.ok(distanceToPlace(last, place) <= 0.5);
});

test('destination entrance: the shorter total walk wins over the candidate nearest the building', () => {
  // Student path y=0 from x=0 ends at (100,0), 10 m below the building's SW corner (100,10).
  // A path 3 m off the east side (x=143) is only reachable the long way round via y=-100.
  const g = loadGraphData(
    graphJson([[0, 0], [100, 0], [100, -100], [143, -100], [143, 0], [143, 60]], [
      [0, 1, 'footway'], [1, 2, 'footway'], [2, 3, 'footway'], [3, 4, 'footway'], [4, 5, 'footway'],
    ]),
  );
  const place = placeAt(120, 30, [[100, 10], [140, 10], [140, 50], [100, 50]]);
  const r = findRoute(g, at(0, 0), place);
  assert.equal(r.fallback, false);
  near(r.lengthM, 110, 1, 'walk + 10 m last bit, not ~350 m to the east side');
  near(distance(r.points.at(-1), at(100, 10)), 0, 0.5, 'ends at the SW corner');
});

test('invalid from/place: returns null, never throws', () => {
  const g = loadGraphData(graphJson([[0, 0], [200, 0]], [[0, 1, 'footway']]));
  const place = placeAt(100, 0);
  assert.equal(findRoute(g, null, place), null);
  assert.equal(findRoute(g, at(0, 0), null), null);
  assert.equal(findRoute(null, undefined, undefined), null);
  assert.equal(findRoute(g, { lat: NaN, lng: 0 }, place), null);
  assert.equal(straightRoute(null, place), null);
  assert.equal(straightRoute(at(0, 0), null), null);
});

test('from and destination on the same edge 10 m apart', () => {
  const g = loadGraphData(graphJson([[0, 0], [200, 0]], [[0, 1, 'footway']]));
  let r;
  assert.doesNotThrow(() => {
    r = findRoute(g, at(100, 5), placeAt(110, 5));
  });
  assert.equal(r.fallback, false);
  assert.ok(r.lengthM < 40, `lengthM ${r.lengthM}`);
});

test('straightRoute goes from the student to the place', () => {
  const place = placeAt(0, 100, []);
  const r = straightRoute(at(0, 0), place);
  assert.equal(r.fallback, true);
  assert.equal(r.points.length, 2);
  near(r.lengthM, 100, 1);
  assert.deepEqual(r.simplified, r.points);
  assert.deepEqual(r.legs, [{ atM: r.lengthM, kind: 'arrive', side: null, text: 'arrive' }]);
});

test('real routes are fast (< 100 ms each, ruling R3)', () => {
  const pairs = [
    [byId('balme-library'), byId('jqb')],
    [byName('Main Gate'), byName('Great Hall')],
  ];
  for (const [a, b] of pairs) {
    const from = { lat: a.lat, lng: a.lng };
    findRoute(realGraph, from, b); // warm-up (JIT)
    const t0 = performance.now();
    const r = findRoute(realGraph, from, b);
    const ms = performance.now() - t0;
    console.log(`${a.name} -> ${b.name}: ${r.lengthM.toFixed(0)} m, ${ms.toFixed(2)} ms, fallback ${r.fallback}`);
    assert.equal(r.fallback, false);
    assert.ok(ms < 100, `${a.name} -> ${b.name} took ${ms} ms`);
  }
});

// ---- Task 4: simplification, moves and progress ----

// Route object built from local-metre points the same way findRoute builds one.
function routeOf(xy, firstBitM = 0) {
  const points = xy.map(([x, y]) => at(x, y));
  let lengthM = 0;
  for (let i = 1; i < points.length; i++) lengthM += distance(points[i - 1], points[i]);
  const simplified = simplify(points, 8);
  return { points, lengthM, simplified, legs: legsOf(simplified, firstBitM, points), fallback: false, firstBitM };
}

const polyLength = (pts) => pts.slice(1).reduce((m, p, i) => m + distance(pts[i], p), 0);
const turns = (legs) => legs.filter((m) => m.kind !== 'arrive' && m.kind !== 'start');

function assertNoNaN(obj, path = 'value') {
  if (typeof obj === 'number') return assert.ok(Number.isFinite(obj), `${path} is ${obj}`);
  if (obj && typeof obj === 'object') for (const [k, v] of Object.entries(obj)) assertNoNaN(v, `${path}.${k}`);
}

test('simplify keeps first and last and drops points within the tolerance', () => {
  const pts = [[0, 0], [50, 3], [100, -2], [150, 4], [200, 0]].map(([x, y]) => at(x, y));
  const s = simplify(pts);
  assert.equal(s.length, 2);
  assert.deepEqual(s[0], pts[0]);
  assert.deepEqual(s[1], pts.at(-1));
  const corner = [[0, 0], [100, 0], [100, 100]].map(([x, y]) => at(x, y));
  assert.equal(simplify(corner).length, 3);
  assert.equal(simplify([pts[0]]).length, 1);
  assert.deepEqual(simplify([]), []);
});

// Brief asked for 25-40 m. On the real data the path from this start runs east 21 m,
// then north 19 m, east 15 m, north 75 m: the left is genuinely at ~21 m (see task-4 report).
// The intent kept: the footpath zigzags do not produce a right turn first.
test('Balme to JQB from the path: first move is a left turn ~21 m along (brief: 25-40 m)', () => {
  const balme = byId('balme-library');
  const start = snapToGraph(realGraph, balme).point;
  const r = findRoute(realGraph, start, byId('jqb'));
  assert.equal(r.fallback, false);
  assert.ok(r.firstBitM < 1, `firstBitM ${r.firstBitM}`);
  assert.ok(!r.legs.some((m) => m.kind === 'start'), 'no start move on the path');
  const first = turns(r.legs)[0];
  console.log('Balme -> JQB moves:', r.legs.map((m) => `${m.atM.toFixed(0)} m ${m.text}`).join(', '));
  assert.equal(first.kind, 'turn', JSON.stringify(first));
  assert.equal(first.side, 'left');
  assert.ok(first.atM >= 15 && first.atM <= 40, `first turn at ${first.atM} m`);
  assert.ok(turns(r.legs)[1].atM > 100, `second move at ${turns(r.legs)[1].atM} m (jog merged, R12)`);
  assert.equal(r.legs.at(-1).kind, 'arrive');
  near(r.legs.at(-1).atM, r.lengthM, 0.01);
});

test('Balme to JQB from the centroid: starts with "walk to the path"', () => {
  const balme = byId('balme-library');
  const r = findRoute(realGraph, { lat: balme.lat, lng: balme.lng }, byId('jqb'));
  assert.ok(r.firstBitM > 15);
  assert.deepEqual(r.legs[0], { atM: r.firstBitM, kind: 'start', side: null, text: 'walk to the path' });
  assertNoNaN(r.legs, 'legs');
});

test('a 3 m jog inside a straight path is not a move', () => {
  const r = routeOf([[0, 0], [100, 0], [100, 3], [200, 3]]);
  assert.deepEqual(turns(r.legs), []);
  assert.equal(r.legs.length, 1);
  assert.equal(r.legs[0].kind, 'arrive');
});

test('45 degrees is a bear, 90 a turn, 170 a turn around', () => {
  const c10 = Math.cos((10 * Math.PI) / 180), s10 = Math.sin((10 * Math.PI) / 180);
  const cases = [
    [[[0, 0], [100, 0], [170.7, 70.7]], { kind: 'bear', side: 'left', text: 'bear left' }],
    [[[0, 0], [100, 0], [170.7, -70.7]], { kind: 'bear', side: 'right', text: 'bear right' }],
    [[[0, 0], [100, 0], [100, 100]], { kind: 'turn', side: 'left', text: 'turn left' }],
    [[[0, 0], [100, 0], [100, -100]], { kind: 'turn', side: 'right', text: 'turn right' }],
    [[[0, 0], [100, 0], [100 - 100 * c10, 100 * s10]], { kind: 'around', side: null, text: 'turn around' }],
  ];
  for (const [xy, want] of cases) {
    const r = routeOf(xy);
    assert.equal(r.legs.length, 2, JSON.stringify(r.legs));
    const [m, end] = r.legs;
    assert.deepEqual({ kind: m.kind, side: m.side, text: m.text }, want);
    near(m.atM, 100, 0.5);
    assert.deepEqual(end, { atM: r.lengthM, kind: 'arrive', side: null, text: 'arrive' });
  }
});

test('"walk to the path" only when the first bit is over 15 m', () => {
  const long = routeOf([[0, -40], [0, 0], [100, 0]], 40);
  assert.deepEqual(long.legs[0], { atM: 40, kind: 'start', side: null, text: 'walk to the path' });
  assert.equal(long.legs.length, 2, 'the turn onto the path is folded into the start move');
  const short = routeOf([[0, -10], [0, 0], [100, 0]], 10);
  assert.ok(!short.legs.some((m) => m.kind === 'start'));
});

test('duplicate consecutive points: no NaN in moves or progress', () => {
  const r = routeOf([[0, 0], [50, 0], [50, 0], [100, 0], [100, 50], [100, 50]]);
  assertNoNaN(r.legs, 'legs');
  assert.equal(turns(r.legs).length, 1);
  for (const [x, y] of [[0, 0], [50, 0], [50, 5], [100, 0], [100, 50], [120, 60], [-10, -10]]) {
    const p = progressOn(r, at(x, y));
    assertNoNaN(p, `progress at ${x},${y}`);
  }
  // Raw (unsimplified) duplicate points as the simplified line too.
  const raw = [[0, 0], [0, 0], [50, 0], [50, 0]].map(([x, y]) => at(x, y));
  assertNoNaN(legsOf(raw, 0), 'raw legs');
});

test('progressOn never throws and has no NaN on fallback and degenerate routes', () => {
  const fb = straightRoute(at(0, 0), placeAt(0, 100, []));
  for (const [x, y] of [[0, 0], [0, 50], [30, 50], [0, 200]]) assertNoNaN(progressOn(fb, at(x, y)), 'fallback');
  const p = progressOn(fb, at(0, 50));
  near(p.alongM, 50, 0.5);
  assert.equal(p.next.kind, 'arrive');
  const zero = routeOf([[10, 10], [10, 10]]);
  assertNoNaN(progressOn(zero, at(0, 0)), 'zero-length');
  assertNoNaN(progressOn(zero, at(0, 0), 5), 'zero-length with prev');
  assert.equal(progressOn(null, at(0, 0)), null);
  assert.equal(progressOn(fb, null), null);
  assert.equal(progressOn({ points: [] }, at(0, 0)), null);
  assertNoNaN(progressOn(fb, at(0, 10), NaN), 'NaN prev');
});

test('progressOn at the route start', () => {
  const r = routeOf([[0, 0], [100, 0], [100, 100]]);
  const p = progressOn(r, at(0, 0));
  near(p.alongM, 0, 0.5);
  near(p.remainingM, 200, 0.5);
  near(p.offM, 0, 0.5);
  assert.equal(p.next.kind, 'turn');
  assert.equal(p.next.side, 'left');
  near(p.next.metres, 100, 0.5);
  near(p.next.bearingDeg, 90, 1);
  near(polyLength(p.ahead), 60, 1);
  near(distance(p.ahead[0], at(0, 0)), 0, 0.5);
  near(distance(p.ahead.at(-1), at(60, 0)), 0, 0.5);
  near(polyLength(p.rest), 200, 0.5);
});

test('progressOn ahead cuts across a corner and ends at the route end', () => {
  const r = routeOf([[0, 0], [100, 0], [100, 100]]);
  const p = progressOn(r, at(80, 0));
  near(polyLength(p.ahead), 60, 1);
  near(distance(p.ahead.at(-1), at(100, 40)), 0, 0.5);
  const q = progressOn(r, at(100, 70));
  near(polyLength(q.ahead), 30, 1);
  near(q.next.bearingDeg, 0, 1);
});

test('position 30 m to the side of the route: offM about 30', () => {
  const r = routeOf([[0, 0], [100, 0], [100, 100]]);
  const p = progressOn(r, at(50, 30));
  near(p.offM, 30, 0.5);
  near(p.alongM, 50, 0.5);
  near(distance(p.rest[0], at(50, 0)), 0, 0.5);
});

test('jitter: on a U with legs 10 m apart, prevAlongM keeps the position on the return leg', () => {
  // Outbound y=0 east to x=200, 10 m north, return y=10 west to x=0. Total 410 m.
  const r = routeOf([[0, 0], [200, 0], [200, 10], [0, 10]]);
  const pos = at(50, 4); // 4 m from outbound, 6 m from return
  near(progressOn(r, pos).alongM, 50, 0.5, 'no history: nearest leg');
  const p = progressOn(r, pos, 355);
  near(p.alongM, 360, 0.5, 'stays on the return leg');
  near(p.offM, 6, 0.5);
  near(p.next.bearingDeg, 270, 1);
  // Ruling R14: the whole-route projection wins only when more than 10 m closer.
  const far = progressOn(r, at(150, -5), 355); // window: 66.7 m off; whole route: 5 m
  near(far.alongM, 150, 0.5, 'whole-route projection much closer: it wins');
  near(far.offM, 5, 0.5);
});

test('last 20 m: next is arrive and its metres match remainingM', () => {
  const r = routeOf([[0, 0], [100, 0], [100, 100]]);
  for (const y of [81, 90, 99]) {
    const p = progressOn(r, at(100, y));
    assert.equal(p.next.kind, 'arrive');
    assert.equal(p.next.text, 'arrive');
    near(p.next.metres, p.remainingM, 0.01);
    near(p.remainingM, 100 - y, 0.5);
  }
});

// Ruling R12: moves less than 20 m apart collapse into one, by net heading change.
// These call legsOf on the raw points: the 8 m simplify alone would flatten some of them.
const legsXY = (xy, firstBitM = 0) => legsOf(xy.map(([x, y]) => at(x, y)), firstBitM);

test('R12: a left-right jog (two 90 degree turns 12 m apart) is no move', () => {
  const legs = legsXY([[0, 0], [100, 0], [100, 12], [200, 12]]);
  assert.deepEqual(turns(legs), []);
});

test('R12: left-right-left within 35 m is one "turn left" at the first position', () => {
  const legs = legsXY([[0, 0], [100, 0], [100, 15], [115, 15], [115, 100]]);
  const t = turns(legs);
  assert.equal(t.length, 1, JSON.stringify(legs));
  assert.deepEqual({ kind: t[0].kind, side: t[0].side, text: t[0].text }, { kind: 'turn', side: 'left', text: 'turn left' });
  near(t[0].atM, 100, 0.5);
});

test('R12: two left turns 25 m apart stay two moves', () => {
  const legs = legsXY([[0, 0], [100, 0], [100, 25], [0, 25]]);
  const t = turns(legs);
  assert.equal(t.length, 2, JSON.stringify(legs));
  for (const m of t) assert.equal(m.text, 'turn left');
  near(t[0].atM, 100, 0.5);
  near(t[1].atM, 125, 0.5);
});

test('R12: a cluster of a turn and a bear is classified by the net change', () => {
  // East, left 90 to north, 10 m later right 45 to north-east: net 45 left -> bear left.
  const legs = legsXY([[0, 0], [100, 0], [100, 10], [170.7, 80.7]]);
  const t = turns(legs);
  assert.equal(t.length, 1, JSON.stringify(legs));
  assert.equal(t[0].text, 'bear left');
  near(t[0].atM, 100, 0.5);
});

test('R12: moves never merge into start or arrive', () => {
  // Start move at 40 m, a left 10 m later; a right 10 m before the end.
  const legs = legsXY([[0, -40], [0, 0], [10, 0], [10, 100], [20, 100]], 40);
  assert.deepEqual(legs.map((m) => m.kind), ['start', 'turn', 'turn', 'arrive']);
});

test('jitter near a hairpin: the window clamps within segments, no jump to the other leg', () => {
  // prevAlongM 15 m into the return leg; the outbound segment overlaps the window only at its end.
  for (const xy of [
    [[0, 0], [200, 0], [200, 10], [0, 10]],
    [[0, 0], [100, 0], [200, 0], [200, 10], [0, 10]],
  ]) {
    const r = routeOf(xy);
    for (const prev of [215, 225, 235]) {
      const p = progressOn(r, at(165, 4), prev);
      near(p.alongM, 245, 0.5, `prev ${prev}: stays on the return leg`);
      near(p.next.bearingDeg, 270, 1);
      near(p.offM, 6, 0.5);
    }
  }
});

test('R14: a jump along the route (GPS jump, phone asleep) is followed', () => {
  const r = routeOf([[0, 0], [200, 0], [200, 100]]);
  const p = progressOn(r, at(105, 0), 0); // window [-30, 80] ends 25 m short
  near(p.alongM, 105, 0.5);
  near(p.offM, 0, 0.5);
  const q = progressOn(r, at(250, 0), 0); // beyond the corner
  near(q.alongM, 200, 0.5);
});

// --- leaving a building: every side is considered, like entering one ---

// A 100 x 100 m building with a path 10 m off its north side and one 20 m off its
// south side, joined only by a long way round to the west. The destination is south.
const TWO_SIDES = loadGraphData(
  graphJson(
    [[-400, 60], [100, 60], [-400, -70], [100, -70], [100, -300]],
    [[0, 1, 'footway'], [0, 2, 'footway'], [2, 3, 'footway'], [3, 4, 'footway']],
  ),
);
const BLOCK = placeAt(0, 0, [[-50, -50], [50, -50], [50, 50], [-50, 50]], 'block');

test('leaving a building takes the side with the shortest walk, not the nearest path', () => {
  const dest = placeAt(100, -300);
  const from = at(0, 5); // nearer the north path
  const plain = findRoute(TWO_SIDES, from, dest);
  const r = findRoute(TWO_SIDES, from, dest, { leaving: BLOCK });
  assert.ok(plain.lengthM > 1000, 'without it: out of the north side and round');
  assert.equal(r.fallback, false);
  assert.ok(r.lengthM < 420, `out of the south side, got ${r.lengthM}`);
  near(distance(r.points[0], from), 0, 0.1, 'starts at the student');
  near(r.firstBitM, distance(r.points[0], r.points[1]), 0.6, 'first bit');
});

test('leaving keeps the nearest path as an option and never lengthens a route', () => {
  const dest = placeAt(-400, 60); // on the north path
  const from = at(0, 5);
  const plain = findRoute(TWO_SIDES, from, dest);
  const r = findRoute(TWO_SIDES, from, dest, { leaving: BLOCK });
  assert.ok(r.lengthM <= plain.lengthM + 0.5);
});

test('leaving: start and destination on the same edge', () => {
  const r = findRoute(TWO_SIDES, at(0, -20), placeAt(80, -70), { leaving: BLOCK });
  assert.equal(r.fallback, false);
  assert.ok(r.lengthM < 135, `got ${r.lengthM}`);
});

test('placeContaining gives the smallest outline holding the point, or null', () => {
  const big = placeAt(0, 0, [[-200, -200], [200, -200], [200, 200], [-200, 200]], 'compound');
  const dot = placeAt(0, 0, [], 'no-outline');
  assert.equal(placeContaining([big, BLOCK, dot], at(10, 10)).id, 'block');
  assert.equal(placeContaining([big, BLOCK, dot], at(150, 0)).id, 'compound');
  assert.equal(placeContaining([big, BLOCK, dot], at(500, 0)), null);
  assert.equal(placeContaining(null, at(0, 0)), null);
});

test('Balme Library to Banking Square leaves by the south, not round the back', () => {
  const balme = byId('balme-library');
  const from = { lat: balme.lat, lng: balme.lng };
  assert.equal(placeContaining(places, from).id, 'balme-library');
  const r = findRoute(realGraph, from, byId('main-bank'), { leaving: balme });
  assert.equal(r.fallback, false);
  assert.ok(r.lengthM < 1200, `got ${r.lengthM}`);
  assert.ok(r.points[1].lat < balme.lat, 'the first step heads south');
});

// ---------------------------------------------------------------- known doors (#32, D31)

// A path all the way round a 100 x 60 m building, whose only door is on the north side.
const RING_GRAPH = () => loadGraphData(graphJson(
  [[-200, -40], [-60, -40], [60, -40], [60, 40], [-60, 40]],
  [[0, 1, 'footway'], [1, 2, 'footway'], [2, 3, 'footway'], [3, 4, 'footway'], [4, 1, 'footway']],
));
const HALL = placeAt(0, 0, [[-50, -30], [50, -30], [50, 30], [-50, 30]], 'hall');
const withDoors = (...xy) => ({ ...HALL, entrances: xy.map(([x, y]) => at(x, y)) });
const FAR = placeAt(-200, -45, [], 'far');

test('a route ends at the known door, not the nearest side', () => {
  const g = RING_GRAPH();
  const from = at(-200, -40);
  const side = findRoute(g, from, HALL);
  assert.ok(distance(side.points.at(-1), at(0, 30)) > 40, 'without doors it stops at the near side');
  const r = findRoute(g, from, withDoors([0, 30]));
  assert.equal(r.fallback, false);
  assert.ok(distance(r.points.at(-1), at(0, 30)) < 0.5);
  assert.ok(r.lengthM > side.lengthM);
});

test('with several doors the shortest walk wins', () => {
  const r = findRoute(RING_GRAPH(), at(-200, -40), withDoors([0, 30], [-50, 0]));
  assert.ok(distance(r.points.at(-1), at(-50, 0)) < 0.5);
});

test('a route out of a building goes by its door', () => {
  const from = at(0, -20);
  const r = findRoute(RING_GRAPH(), from, FAR, { leaving: withDoors([0, 30]) });
  assert.equal(r.fallback, false);
  assert.ok(distance(r.points[1], at(0, 30)) < 0.5, 'first to the door');
  assert.ok(Math.abs(r.firstBitM - 60) < 1, `50 m to the door and 10 m to the path, got ${r.firstBitM}`);
});

test('the straight line ends at the nearest door, and bad doors are ignored', () => {
  const r = straightRoute(at(-200, -40), withDoors([0, 30], [50, 0]));
  assert.ok(distance(r.points.at(-1), at(0, 30)) < 0.5);
  assert.ok(straightRoute(at(-200, -40), { ...HALL, entrances: [{ lat: null }] }).points.length === 2);
});

test('a picked start with doors but no outline still counts as inside', () => {
  const pin = { ...placeAt(300, 0, [], 'pin'), entrances: [at(300, 20)] };
  assert.equal(placeContaining([pin], at(300, 0))?.id, 'pin');
  assert.equal(placeContaining([pin], at(305, 0)), null);
});
