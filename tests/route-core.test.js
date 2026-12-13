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
});

test('destination 200+ m from the graph (real new-labs): routed, ends with a straight last bit', () => {
  const dest = byId('new-labs');
  const endSnap = snapToGraph(realGraph, dest);
  assert.ok(endSnap.distM > 200, `new-labs is ${endSnap.distM} m from the graph`);
  const balme = byId('balme-library');
  const r = findRoute(realGraph, { lat: balme.lat, lng: balme.lng }, dest);
  assert.equal(r.fallback, false);
  const last = r.points.at(-1), prev = r.points.at(-2);
  assert.ok(distanceToPlace(last, dest) <= 1, 'ends at the building');
  assert.ok(distance(prev, last) > 150, `last bit ${distance(prev, last)} m`);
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
  assert.deepEqual(r.legs, []);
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
