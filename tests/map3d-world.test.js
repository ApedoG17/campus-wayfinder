import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import {
  STYLE,
  AREA_ORDER,
  ROAD_WIDTH,
  Y,
  worldDataFromPlaces,
  createWorld,
  BUILDING_CHUNK,
  ROAD_CHUNK,
} from '../src/map3d/world.js';

const ORIGIN = { lat: 5.6506, lng: -0.1869 };

// A small square outline (lat/lng pairs) offset north of origin by dLat.
const square = (dLat, dLng, s = 0.0002) => [
  [ORIGIN.lat + dLat, ORIGIN.lng + dLng],
  [ORIGIN.lat + dLat, ORIGIN.lng + dLng + s],
  [ORIGIN.lat + dLat + s, ORIGIN.lng + dLng + s],
  [ORIGIN.lat + dLat + s, ORIGIN.lng + dLng],
];

const PLACES = [
  { id: 'h', name: 'Some Hall', category: 'hall', lat: 0, lng: 0, outline: square(0.001, 0) },
  { id: 'b', name: 'Some Bank', category: 'bank', lat: 0, lng: 0, outline: square(0.002, 0) },
  { id: 'l', name: 'Lecture Block', category: 'lecture', lat: 0, lng: 0, outline: square(0.003, 0) },
  { id: 'x', name: 'No Outline', category: 'other', lat: 0, lng: 0, outline: [] },
];

// Flat ring helper: axis-aligned rectangle [x0,z0]-[x1,z1], unclosed.
const rect = (x0, z0, x1, z1) => [x0, z0, x1, z0, x1, z1, x0, z1];

const FIXTURE = {
  version: 1,
  origin: ORIGIN,
  buildings: [
    [10, 'Plain Block', rect(0, 0, 20, 20), []],
    // 40 x 40 with a 20 x 20 courtyard in the middle (centre 70, 20).
    [15, null, rect(50, 0, 90, 40), [rect(60, 10, 80, 30)]],
  ],
  areas: [
    ['grass', rect(-100, -100, 100, 100), []],
    ['water', rect(200, 200, 260, 260), []],
  ],
  roads: [
    ['road', 'Main Road', [-50, 50, 0, 60, 50, 50]],
    ['path', null, [0, -50, 10, -80]],
  ],
};

function buildAll(world, budget = 1e9) {
  let calls = 0;
  while (!world.step(budget)) {
    calls++;
    assert.ok(calls < 1000, 'step never finished');
  }
  return calls;
}

test('exports constants from the spec', () => {
  assert.deepEqual(AREA_ORDER, ['builtup', 'parking', 'grass', 'wood', 'park', 'pitch', 'water']);
  assert.deepEqual(ROAD_WIDTH, { trunk: 16, major: 12, road: 7, service: 4.5, path: 2.2 });
  assert.equal(STYLE.land, 0xe9ebee);
  assert.equal(STYLE.bldTop, 0xf6f7f9);
  assert.equal(STYLE.bldSide, 0xd8dbe1);
  assert.equal(STYLE.bldEdge, 0xc3c7cf);
  assert.equal(STYLE.destTop, 0x8fa5ff);
  assert.equal(STYLE.destSide, 0x5d78f5);
  assert.equal(STYLE.water, 0xaad3f7);
  // Area heights follow AREA_ORDER, roads sit above all areas, fill above casing.
  for (let i = 1; i < AREA_ORDER.length; i++) assert.ok(Y.area(AREA_ORDER[i]) > Y.area(AREA_ORDER[i - 1]));
  const topArea = Y.area('water');
  for (const cls of Object.keys(ROAD_WIDTH)) {
    assert.ok(Y.roadCasing(cls) > topArea);
    assert.ok(Y.roadFill(cls) > Y.roadCasing(cls));
  }
});

test('worldDataFromPlaces: buildings from outlines with category heights', () => {
  const d = worldDataFromPlaces(PLACES, ORIGIN);
  assert.deepEqual(d.areas, []);
  assert.deepEqual(d.roads, []);
  assert.deepEqual(d.origin, ORIGIN);
  assert.equal(d.buildings.length, 3);
  assert.deepEqual(d.buildings.map((b) => b[0]), [20, 8, 12]);
  assert.deepEqual(d.buildings.map((b) => b[1]), ['Some Hall', 'Some Bank', 'Lecture Block']);
  for (const [, , ring, holes] of d.buildings) {
    assert.equal(ring.length, 8); // 4 points, flat
    assert.deepEqual(holes, []);
    // north of origin -> negative z
    for (let i = 1; i < ring.length; i += 2) assert.ok(ring[i] < 0);
  }
});

test('createWorld: group holds ground, areas per class, roads per class, buildings, edges', () => {
  const world = createWorld(THREE, BufferGeometryUtils, FIXTURE);
  buildAll(world);
  const kids = world.group.children;
  const byRole = (r) => kids.filter((o) => o.userData.role === r);
  assert.equal(byRole('ground').length, 1);
  assert.equal(byRole('area').length, 2);
  assert.deepEqual(byRole('area').map((o) => o.userData.cls).sort(), ['grass', 'water']);
  const roads = byRole('road').map((o) => `${o.userData.cls}:${o.userData.part}`).sort();
  assert.deepEqual(roads, ['path:casing', 'path:fill', 'road:casing', 'road:fill']);
  assert.equal(byRole('buildings').length, 1);
  assert.equal(byRole('edges').length, 1);
  assert.equal(kids.length, 1 + 2 + 4 + 1 + 1);
  const bMesh = byRole('buildings')[0];
  assert.ok(bMesh.geometry.getAttribute('color'));
  assert.ok(bMesh.castShadow && bMesh.receiveShadow);
  assert.ok(byRole('edges')[0].isLineSegments);
  assert.equal(byRole('edges')[0].material.opacity, 0.55);
  for (const o of [...byRole('area'), ...byRole('road'), ...byRole('ground')]) {
    assert.ok(o.receiveShadow);
    assert.ok(!o.castShadow);
  }
  assert.equal(world.buildings.length, 2);
  const [a, b] = world.buildings;
  assert.equal(a.name, 'Plain Block');
  assert.equal(a.h, 10);
  assert.ok(Math.abs(a.centroid.x - 10) < 1e-6 && Math.abs(a.centroid.z - 10) < 1e-6);
  assert.deepEqual(a.outline[0], { x: 0, z: 0 });
  assert.equal(b.name, null);
  assert.equal(b.holes.length, 1);
  assert.equal(b.holes[0].length, 4);
  assert.ok(Math.abs(b.centroid.x - 70) < 1e-6 && Math.abs(b.centroid.z - 20) < 1e-6);
  // Further steps are no-ops that keep reporting done.
  assert.equal(world.step(1e9), true);
  assert.equal(world.group.children.length, kids.length);
});

test('createWorld: building geometry sits in x/z with tops at h', () => {
  const world = createWorld(THREE, BufferGeometryUtils, FIXTURE);
  buildAll(world);
  const bMesh = world.group.children.find((o) => o.userData.role === 'buildings');
  bMesh.geometry.computeBoundingBox();
  const bb = bMesh.geometry.boundingBox;
  assert.ok(Math.abs(bb.min.x - 0) < 1e-4 && Math.abs(bb.max.x - 90) < 1e-4);
  assert.ok(Math.abs(bb.min.z - 0) < 1e-4 && Math.abs(bb.max.z - 40) < 1e-4);
  assert.ok(Math.abs(bb.min.y - 0) < 1e-4 && Math.abs(bb.max.y - 15) < 1e-4);
});

test('createWorld: a courtyard hole has no roof (raycast down hits nothing)', () => {
  const world = createWorld(THREE, BufferGeometryUtils, FIXTURE);
  buildAll(world);
  world.group.updateMatrixWorld(true);
  const bMesh = world.group.children.find((o) => o.userData.role === 'buildings');
  const down = new THREE.Vector3(0, -1, 0);
  const ray = new THREE.Raycaster(new THREE.Vector3(70, 100, 20), down);
  assert.equal(ray.intersectObject(bMesh).length, 0);
  // Sanity: the solid ring of the same building is hit at its roof height.
  const ray2 = new THREE.Raycaster(new THREE.Vector3(55, 100, 20), down);
  const hits = ray2.intersectObject(bMesh);
  assert.ok(hits.length > 0);
  assert.ok(Math.abs(hits[0].point.y - 15) < 1e-4);
  // Roof vertices are coloured bldTop, walls bldSide.
  const top = new THREE.Color(STYLE.bldTop);
  const side = new THREE.Color(STYLE.bldSide);
  const col = bMesh.geometry.getAttribute('color');
  const nrm = bMesh.geometry.getAttribute('normal');
  let tops = 0, walls = 0;
  for (let i = 0; i < col.count; i++) {
    const want = nrm.getY(i) > 0.5 ? top : side;
    assert.ok(Math.abs(col.getX(i) - want.r) < 1e-6 && Math.abs(col.getZ(i) - want.b) < 1e-6);
    if (nrm.getY(i) > 0.5) tops++;
    else if (Math.abs(nrm.getY(i)) < 0.1) walls++;
  }
  assert.ok(tops > 0 && walls > 0);
});

test('createWorld: flat layers face up (visible from above with front-face culling)', () => {
  const world = createWorld(THREE, BufferGeometryUtils, FIXTURE);
  buildAll(world);
  world.group.updateMatrixWorld(true);
  const down = new THREE.Vector3(0, -1, 0);
  const get = (role, cls, part) =>
    world.group.children.find((o) => o.userData.role === role && o.userData.cls === cls && o.userData.part === part);
  const hitAt = (obj, x, z) => new THREE.Raycaster(new THREE.Vector3(x, 100, z), down).intersectObject(obj).length > 0;
  // Mid-segment (ribbon) and at a vertex (disc) of 'Main Road'.
  assert.ok(hitAt(get('road', 'road', 'fill'), -25, 55));
  assert.ok(hitAt(get('road', 'road', 'casing'), -25, 55));
  assert.ok(hitAt(get('road', 'road', 'fill'), 50, 50));
  assert.ok(hitAt(get('area', 'grass'), 0, 0));
  assert.ok(hitAt(get('ground'), 1234, -987));
  // Fill is the class width: 7 m wide, so 3 m off the centreline hits, 5 m misses.
  assert.ok(hitAt(get('road', 'road', 'fill'), 25, 55 - 3));
  assert.ok(!hitAt(get('road', 'road', 'fill'), 25, 55 - 5));
});

test('createWorld: round discs at road ends and real turns only', () => {
  const tris = (roads) => {
    const w = createWorld(THREE, BufferGeometryUtils, { origin: ORIGIN, buildings: [], roads });
    buildAll(w);
    const fill = w.group.children.find((o) => o.userData.part === 'fill');
    return fill.geometry.index.count / 3;
  };
  const DISC = 12; // triangles per disc
  // Straight 3-point line: ribbon (2 quads = 4 tris) + 2 end discs.
  assert.equal(tris([['service', null, [0, 0, 10, 0, 20, 0]]]), 4 + 2 * DISC);
  // Gentle 10° bend: still no disc at the bend.
  const b = 10 * (Math.PI / 180);
  assert.equal(tris([['service', null, [0, 0, 10, 0, 10 + 10 * Math.cos(b), 10 * Math.sin(b)]]]), 4 + 2 * DISC);
  // Right-angle turn: a disc at the corner too.
  assert.equal(tris([['service', null, [0, 0, 10, 0, 10, 10]]]), 4 + 3 * DISC);
});

test('createWorld: roads are built over several steps when there are many', () => {
  const roads = [];
  for (let i = 0; i < 450; i++) roads.push(['path', null, [i * 5, 0, i * 5, 40]]);
  const w = createWorld(THREE, BufferGeometryUtils, { origin: ORIGIN, buildings: [], roads });
  const none = buildAll(createWorld(THREE, BufferGeometryUtils, { origin: ORIGIN, buildings: [], roads: [] }), 0);
  const falses = buildAll(w, 0);
  // one unit per ROAD_CHUNK roads on top of the same fixed units
  assert.equal(ROAD_CHUNK, 50);
  assert.equal(falses - none, Math.ceil(450 / ROAD_CHUNK));
  const parts = w.group.children.filter((o) => o.userData.role === 'road').map((o) => o.userData.part);
  assert.deepEqual(parts, ['casing', 'fill']);
});

test('createWorld: step(0) builds in chunks of 50 buildings', () => {
  const buildings = [];
  for (let i = 0; i < 450; i++) {
    const x = (i % 30) * 30;
    const z = Math.floor(i / 30) * 30;
    buildings.push([6, null, rect(x, z, x + 10, z + 10), []]);
  }
  const world = createWorld(THREE, BufferGeometryUtils, { ...FIXTURE, buildings });
  const none = buildAll(createWorld(THREE, BufferGeometryUtils, { ...FIXTURE, buildings: [] }), 0);
  const falses = buildAll(world, 0);
  assert.equal(BUILDING_CHUNK, 50);
  assert.equal(falses - none, Math.ceil(450 / BUILDING_CHUNK));
  assert.equal(world.buildings.length, 450);
  const bMesh = world.group.children.find((o) => o.userData.role === 'buildings');
  bMesh.geometry.computeBoundingBox();
  assert.ok(Math.abs(bMesh.geometry.boundingBox.max.x - 880) < 1e-4);
  assert.equal(world.group.children.filter((o) => o.userData.role === 'buildings').length, 1);
});

test('createWorld: setShadows and setEdgesVisible toggle flags, also before the build ends', () => {
  const world = createWorld(THREE, BufferGeometryUtils, FIXTURE);
  world.setShadows(false);
  world.setEdgesVisible(false);
  buildAll(world);
  const find = (r) => world.group.children.filter((o) => o.userData.role === r);
  const meshes = world.group.children.filter((o) => o.isMesh);
  for (const m of meshes) assert.ok(!m.castShadow && !m.receiveShadow);
  assert.equal(find('edges')[0].visible, false);
  world.setShadows(true);
  world.setEdgesVisible(true);
  assert.ok(find('buildings')[0].castShadow && find('buildings')[0].receiveShadow);
  assert.ok(find('ground')[0].receiveShadow && !find('ground')[0].castShadow);
  assert.ok(find('road').every((o) => o.receiveShadow && !o.castShadow));
  assert.equal(find('edges')[0].visible, true);
});

test('createWorld: copes with no areas, roads or buildings (fallback-shaped data)', () => {
  const world = createWorld(THREE, BufferGeometryUtils, { origin: ORIGIN, buildings: [] });
  buildAll(world);
  assert.equal(world.group.children.length, 1); // ground only
  assert.deepEqual(world.buildings, []);
  const fb = createWorld(THREE, BufferGeometryUtils, worldDataFromPlaces(PLACES, ORIGIN));
  buildAll(fb);
  assert.equal(fb.buildings.length, 3);
  assert.equal(fb.group.children.filter((o) => o.userData.role === 'buildings').length, 1);
});
