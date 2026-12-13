import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highwayClass, buildGraph } from '../scripts/paths-lib.js';
import { distance } from '../src/geo.js';

const O = { lat: 5.65, lng: -0.18 };
// Point x metres east, y metres north of O.
const m = (x, y) => ({ lat: O.lat + y / 110540, lon: O.lng + x / (111320 * Math.cos((O.lat * Math.PI) / 180)) });
// way(id, [[nodeId, x, y], ...], tags)
const way = (id, pts, tags = { highway: 'footway' }) => ({
  type: 'way', id, tags,
  nodes: pts.map((p) => p[0]),
  geometry: pts.map((p) => m(p[1], p[2])),
});
const line = (coords, props) => ({
  type: 'Feature', properties: props,
  geometry: { type: 'LineString', coordinates: coords.map(([x, y]) => { const p = m(x, y); return [p.lon, p.lat]; }) },
});
const fc = (...features) => ({ type: 'FeatureCollection', features });
const none = fc();

// Union-find over a built graph; returns a function comp(i) -> root.
function components(g) {
  const parent = g.nodes.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const [a, b] of g.edges) parent[find(a)] = find(b);
  return find;
}
const nearestIdx = (g, x, y) => {
  const p = m(x, y);
  let best = -1, bd = Infinity;
  g.nodes.forEach(([lat, lng], i) => {
    const d = distance({ lat, lng }, { lat: p.lat, lng: p.lon });
    if (d < bd) { bd = d; best = i; }
  });
  return { i: best, d: bd };
};

test('highwayClass maps walkable classes and rejects the rest', () => {
  assert.equal(highwayClass({ highway: 'trunk' }), null);
  assert.equal(highwayClass({ highway: 'footway', foot: 'no' }), null);
  assert.equal(highwayClass({ highway: 'service', access: 'private' }), null);
  assert.equal(highwayClass({ highway: 'service', access: 'private', foot: 'yes' }), 'minor');
  assert.equal(highwayClass({ highway: 'tertiary_link' }), 'tertiary');
  assert.equal(highwayClass({ highway: 'pedestrian', area: 'yes' }), null);
  assert.equal(highwayClass({ highway: 'path' }), 'footway');
  assert.equal(highwayClass({ highway: 'pedestrian' }), 'footway');
  assert.equal(highwayClass({ highway: 'steps' }), 'steps');
  assert.equal(highwayClass({ highway: 'residential' }), 'minor');
  assert.equal(highwayClass({ highway: 'living_street' }), 'minor');
  assert.equal(highwayClass({ highway: 'unclassified' }), 'track');
  assert.equal(highwayClass({ highway: 'track' }), 'track');
  assert.equal(highwayClass({ highway: 'secondary_link' }), 'secondary');
  assert.equal(highwayClass({ highway: 'motorway' }), null);
  assert.equal(highwayClass({}), null);
});

test('two crossing ways sharing a node give one component with 4 edges', () => {
  const els = [
    way(1, [[1, -20, 0], [2, 0, 0], [3, 20, 0]]),
    way(2, [[4, 0, -20], [2, 0, 0], [5, 0, 20]], { highway: 'service' }),
  ];
  const g = buildGraph(els, none);
  assert.equal(g.nodes.length, 5);
  assert.equal(g.edges.length, 4);
  const find = components(g);
  assert.equal(new Set(g.nodes.map((_, i) => find(i))).size, 1);
  assert.deepEqual(g.edges.map((e) => e[2]).sort(), ['footway', 'footway', 'minor', 'minor']);
});

test('an island within 15 m is joined, one 40 m away is dropped', () => {
  const main = way(1, [[1, 0, 0], [2, 30, 0], [3, 60, 0]]);
  const near = way(2, [[4, 0, 10], [5, 10, 10]]);
  const far = way(3, [[6, 0, 40], [7, 10, 40]]);
  const g = buildGraph([main, near, far], none);
  assert.equal(g.nodes.length, 5);
  const find = components(g);
  assert.equal(new Set(g.nodes.map((_, i) => find(i))).size, 1);
  assert.ok(g.edges.some((e) => e[2] === 'footway'));
  assert.ok(nearestIdx(g, 0, 10).d < 0.5);
  assert.ok(nearestIdx(g, 0, 40).d > 5);
});

test('an add override snapping to two edges connects previously separate ends', () => {
  const a = way(1, [[1, 0, 0], [2, 30, 0], [3, 60, 0]]);
  const b = way(2, [[4, 0, 30], [5, 30, 30]]);
  const before = buildGraph([a, b], none);
  assert.equal(before.nodes.length, 3); // b dropped: 30 m away
  const ov = fc(line([[15, 2], [15, 28]], { action: 'add', note: 'test' }));
  const g = buildGraph([a, b], ov);
  assert.equal(g.nodes.length, 7);
  const find = components(g);
  const ia = nearestIdx(g, 0, 0).i, ib = nearestIdx(g, 0, 30).i;
  assert.ok(nearestIdx(g, 0, 30).d < 0.5);
  assert.equal(find(ia), find(ib));
  assert.equal(new Set(g.nodes.map((_, i) => find(i))).size, 1);
});

test('an add override crossing an edge splits it at the crossing', () => {
  const a = way(1, [[1, 0, 0], [2, 60, 0]]);
  const b = way(2, [[3, 0, 20], [4, 60, 20]]);
  // Vertical line from below a to above b, crossing both.
  const g = buildGraph([a, b], fc(line([[30, -10], [30, 30]], { action: 'add' })));
  const find = components(g);
  assert.equal(new Set(g.nodes.map((_, i) => find(i))).size, 1);
  assert.ok(nearestIdx(g, 30, 0).d < 0.5);
  assert.ok(nearestIdx(g, 30, 20).d < 0.5);
});

test('a block override removes the edge it covers', () => {
  const a = way(1, [[1, 0, 0], [2, 30, 0], [3, 60, 0]]);
  const g = buildGraph([a], fc(line([[-1, 1], [31, 1]], { action: 'block' })));
  assert.equal(g.edges.length, 1);
  assert.equal(g.nodes.length, 2);
});

test('output has at most 6 decimals and every edge index is valid', () => {
  const els = [
    way(1, [[1, -20.123, 0.456], [2, 0, 0], [3, 20.789, 3.21]]),
    way(2, [[4, 0, -20], [2, 0, 0], [5, 0, 20]], { highway: 'steps' }),
  ];
  const g = buildGraph(els, fc(line([[5.5, 5.5], [9.1, 17.3]], { action: 'add', kind: 'track' })));
  const decimals = (x) => (String(x).split('.')[1] || '').length;
  for (const [lat, lng] of g.nodes) {
    assert.ok(decimals(lat) <= 6 && decimals(lng) <= 6);
  }
  for (const [a, b, c] of g.edges) {
    assert.ok(Number.isInteger(a) && a >= 0 && a < g.nodes.length);
    assert.ok(Number.isInteger(b) && b >= 0 && b < g.nodes.length);
    assert.equal(typeof c, 'string');
  }
});
