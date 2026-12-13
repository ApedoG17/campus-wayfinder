import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildingHeight, areaClass, roadClass, projectRing, ringArea, simplifyRing, buildMap3d,
} from '../scripts/map3d-lib.js';

const ORIGIN = { lat: 5.6506, lng: -0.1869 };
const M = 1 / 111194.93; // degrees of latitude per metre
const COS = Math.cos((ORIGIN.lat * Math.PI) / 180);

// Square of side s metres whose SW corner is dx m east, dz m south of ORIGIN (closed, Overpass-style).
const square = (dx, dz, s) => {
  const lat0 = ORIGIN.lat - dz * M;
  const lon0 = ORIGIN.lng + (dx * M) / COS;
  const c = [[0, 0], [s, 0], [s, s], [0, s], [0, 0]];
  return c.map(([x, y]) => ({ lat: lat0 - y * M, lon: lon0 + (x * M) / COS }));
};
const way = (id, tags, geometry) => ({ type: 'way', id, tags, geometry });
const decimals = (n) => (String(n).split('.')[1] || '').length;

test('buildingHeight', () => {
  assert.equal(buildingHeight({ height: '20' }, 100), 20);
  assert.equal(buildingHeight({ 'building:levels': '4' }, 100), 13.2);
  assert.equal(buildingHeight({ 'building:levels': '40' }, 100), 39.6);
  assert.equal(buildingHeight({ building: 'dormitory' }, 100), 16);
  assert.equal(buildingHeight({}, 3000), 12);
  assert.equal(buildingHeight({}, 1000), 9);
  assert.equal(buildingHeight({}, 300), 6.5);
  assert.equal(buildingHeight({}, 100), 4.5);
});

test('areaClass', () => {
  assert.equal(areaClass({ landuse: 'grass' }), 'grass');
  assert.equal(areaClass({ leisure: 'pitch' }), 'pitch');
  assert.equal(areaClass({ leisure: 'swimming_pool' }), 'water');
  assert.equal(areaClass({ natural: 'water' }), 'water');
  assert.equal(areaClass({ amenity: 'parking' }), 'parking');
  assert.equal(areaClass({ landuse: 'residential' }), 'builtup');
  assert.equal(areaClass({ landuse: 'forest' }), 'wood');
  assert.equal(areaClass({ leisure: 'garden' }), 'park');
  assert.equal(areaClass({ building: 'yes' }), null);
});

test('roadClass', () => {
  const c = (highway, extra) => roadClass({ highway, ...extra });
  assert.equal(c('trunk_link'), 'trunk');
  assert.equal(c('primary'), 'trunk');
  assert.equal(c('tertiary'), 'major');
  assert.equal(c('secondary_link'), 'major');
  assert.equal(c('residential'), 'road');
  assert.equal(c('service'), 'service');
  assert.equal(c('track'), 'service');
  assert.equal(c('cycleway'), 'path');
  assert.equal(c('steps'), 'path');
  assert.equal(c('primary', { tunnel: 'yes' }), null);
  assert.equal(c('proposed'), null);
});

test('projectRing: east is +x, north is -z, rounded, closing point dropped', () => {
  const flat = projectRing(square(10, 20, 5), ORIGIN);
  assert.equal(flat.length, 8);
  assert.ok(Math.abs(flat[0] - 10) < 0.1 && Math.abs(flat[1] - 20) < 0.1);
  assert.ok(flat.every((v) => decimals(v) <= 1));
});

test('ringArea and simplifyRing', () => {
  assert.equal(ringArea([0, 0, 10, 0, 10, 10, 0, 10]), 100);
  assert.equal(ringArea([0, 0, 0, 10, 10, 10, 10, 0]), 100);
  const noisy = [0, 0, 5, 0.1, 10, 0, 10, 10, 0, 10];
  assert.deepEqual(simplifyRing(noisy, 0.5), [0, 0, 10, 0, 10, 10, 0, 10]);
  assert.deepEqual(simplifyRing(noisy, 0), noisy);
});

test('buildMap3d: buildings, areas, roads', () => {
  const tile = [
    way(1, { building: 'yes', name: 'Big' }, square(0, 0, 5)),
    way(2, { building: 'yes' }, square(50, 0, 3)), // 9 m2, dropped
    way(3, { landuse: 'grass' }, square(100, 0, 50)),
    way(4, { highway: 'residential', name: 'Main Rd' }, [
      { lat: ORIGIN.lat + 10 * M, lon: ORIGIN.lng }, { lat: ORIGIN.lat + 20 * M, lon: ORIGIN.lng },
    ]),
    way(5, { highway: 'primary', tunnel: 'yes' }, [
      { lat: ORIGIN.lat, lon: ORIGIN.lng }, { lat: ORIGIN.lat + 5 * M, lon: ORIGIN.lng },
    ]),
  ];
  const json = buildMap3d([tile, [], [], []], ORIGIN, {});
  assert.equal(json.version, 1);
  assert.deepEqual(json.origin, ORIGIN);
  assert.equal(json.buildings.length, 1);
  const [h, name, outer, holes] = json.buildings[0];
  assert.equal(h, 4.5);
  assert.equal(name, 'Big');
  assert.equal(outer.length, 8);
  assert.deepEqual(holes, []);
  assert.equal(json.areas.length, 1);
  assert.equal(json.areas[0][0], 'grass');
  assert.equal(json.roads.length, 1);
  assert.deepEqual(json.roads[0].slice(0, 2), ['road', 'Main Rd']);
  assert.ok(json.roads[0][2][1] < 0, 'north of origin has negative z');
  const all = [json.buildings[0][2], json.areas[0][1], json.roads[0][2]].flat();
  assert.ok(all.every((v) => decimals(v) <= 1));
});

test('buildMap3d: elements seen in two tiles are kept once', () => {
  const b = way(1, { building: 'yes' }, square(0, 0, 5));
  const json = buildMap3d([[b], [b], [], []], ORIGIN, {});
  assert.equal(json.buildings.length, 1);
});

test('buildMap3d: relation with inner ring keeps a hole; ways are joined', () => {
  const outerA = [
    { lat: 0, lon: 0 }, { lat: 0, lon: 40 }, { lat: -40, lon: 40 },
  ];
  const toLL = (p) => ({ lat: ORIGIN.lat + (-p.lat) * M, lon: ORIGIN.lng + (p.lon * M) / COS });
  const outer1 = [{ lat: 0, lon: 0 }, { lat: 0, lon: 40 }, { lat: 40, lon: 40 }].map(toLL);
  const outer2 = [{ lat: 40, lon: 40 }, { lat: 40, lon: 0 }, { lat: 0, lon: 0 }].map(toLL);
  void outerA;
  const inner = [{ lat: 10, lon: 10 }, { lat: 10, lon: 20 }, { lat: 20, lon: 20 }, { lat: 20, lon: 10 }, { lat: 10, lon: 10 }].map(toLL);
  const rel = {
    type: 'relation', id: 9, tags: { building: 'yes', name: 'Court' },
    members: [
      { type: 'way', role: 'outer', geometry: outer1 },
      { type: 'way', role: 'outer', geometry: outer2 },
      { type: 'way', role: 'inner', geometry: inner },
    ],
  };
  const json = buildMap3d([[rel], [], [], []], ORIGIN, {});
  assert.equal(json.buildings.length, 1);
  const [, name, outer, holes] = json.buildings[0];
  assert.equal(name, 'Court');
  assert.equal(outer.length, 8);
  assert.equal(holes.length, 1);
  assert.equal(holes[0].length, 8);
});

test('buildMap3d throws naming the tile when a tile is missing', () => {
  assert.throws(() => buildMap3d([[], null, [], []], ORIGIN, {}), /tile 1/);
});
