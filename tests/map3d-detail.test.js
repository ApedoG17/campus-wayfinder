import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import * as BGU from 'three/addons/utils/BufferGeometryUtils.js';
import { DETAIL, insideRing, placeTrees, rectsOf, roofFaces, roofGeometry, wallGeometry } from '../src/map3d/detail.js';
import { ROAD_WIDTH, createWorld } from '../src/map3d/world.js';
import { createOverlay } from '../src/map3d/overlay.js';
import { makeProjector } from '../src/map3d/camera.js';
import { MODELS } from '../src/map3d/models/index.js';
import { ORIGIN } from '../src/map3d/models/parts.js';

const data = JSON.parse(readFileSync(new URL('../data/map3d.json', import.meta.url), 'utf8'));
const ring = (f) => f.reduce((r, v, i) => (i % 2 ? r[r.length - 1].z = v : r.push({ x: v, z: 0 }), r), []);
const real = data.buildings.map(([h, , o, hs]) => ({ h, outline: ring(o), holes: hs.map(ring) }));
const L = ring([0, 0, 40, 0, 40, 10, 10, 10, 10, 30, 0, 30]);
const turned = (r, a) => r.map((p) => ({ x: p.x * Math.cos(a) - p.z * Math.sin(a), z: p.x * Math.sin(a) + p.z * Math.cos(a) }));
const down = (mesh, x, z) => new THREE.Raycaster(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0)).intersectObject(mesh)[0]?.point.y;
const mesh = (g) => new THREE.Mesh(g, new THREE.MeshBasicMaterial());
const red = new THREE.Color(1, 0, 0);

test('an L-shaped building is two wings, however it is turned', () => {
  for (const a of [0, 0.3, 1.2, 2.9]) assert.equal(rectsOf(turned(L, a)).rects.length, 2);
  assert.equal(rectsOf(ring([0, 0, 30, 0, 45, 25, 10, 40, -8, 20])), null);
});

test('a roof rises from the walls to a ridge, and the inner corner is a valley', () => {
  const m = mesh(roofGeometry(THREE, { outline: L, holes: [], h: 6 }, red));
  assert.ok(Math.abs(down(m, 25, 0.001) - 6) < 0.01, 'meets the wall top');
  const ridge = down(m, 30, 5);
  assert.ok(ridge > 7.5 && ridge < 6 + DETAIL.maxRise);
  assert.ok(Math.abs(down(m, 5, 20) - ridge) < 0.01, 'both wings reach the same height');
  assert.equal(down(m, 25, 20), undefined, 'nothing over the yard');
});

test('a courtyard stays open, and a slanted building still gets a roof', () => {
  const yard = { outline: ring([0, 0, 40, 0, 40, 40, 0, 40]), holes: [ring([10, 10, 30, 10, 30, 30, 10, 30])], h: 6 };
  const m = mesh(roofGeometry(THREE, yard, red));
  assert.equal(down(m, 20, 20), undefined);
  assert.ok(down(m, 5, 20) > 7);
  const kite = mesh(roofGeometry(THREE, { outline: ring([0, 0, 20, 4, 24, 20, 2, 14]), holes: [], h: 6 }, red));
  assert.ok(down(kite, 11, 9.5) > 7);
});

test('walls face out, with whole windows', () => {
  for (const o of [L, [...L].reverse()]) {
    const g = wallGeometry(THREE, { outline: o, holes: [], h: 9.9 });
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = g.getAttribute('uv');
    for (let i = 0; i < p.count; i += 6) {
      const x = (p.getX(i) + p.getX(i + 1)) / 2 + n.getX(i) * 0.1, z = (p.getZ(i) + p.getZ(i + 1)) / 2 + n.getZ(i) * 0.1;
      assert.ok(!insideRing(x, z, L));
      const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(p, i + k));
      assert.ok(b.sub(a).cross(c.sub(a)).dot(new THREE.Vector3().fromBufferAttribute(n, i)) > 0, 'drawn from the outside');
      assert.equal(uv.getX(i + 1) % 1, 0);
      assert.equal(uv.getY(i + 1), 3);
    }
  }
});

test('the real campus: nearly every building has a roof, none taller than it should be', () => {
  let roofs = 0;
  for (const b of real) {
    const f = roofFaces(b);
    if (!f) continue;
    roofs++;
    for (const v of f.flat()) assert.ok(Number.isFinite(v.x + v.y + v.z) && v.y < b.h + DETAIL.maxRise + 0.5 && v.y > b.h - 1);
  }
  assert.ok(roofs / real.length > 0.95, `${roofs} of ${real.length}`);
});

test('trees: the same every time, and never on a building, road, pitch or water', () => {
  const input = { buildings: real, areas: data.areas, roads: data.roads, roadWidth: ROAD_WIDTH };
  const trees = placeTrees(input);
  assert.deepEqual(placeTrees(input), trees);
  assert.ok(trees.length > 1500 && trees.length <= DETAIL.maxTrees, String(trees.length));
  const no = [...real.map((b) => b.outline), ...data.areas.filter(([c]) => ['pitch', 'water', 'parking'].includes(c)).map(([, r]) => ring(r))];
  for (const t of trees) assert.ok(!no.some((r) => insideRing(t.x, t.z, r)));
  for (const [cls, , line] of data.roads) {
    const pts = ring(line);
    for (const p of pts) for (const t of trees) assert.ok(Math.hypot(p.x - t.x, p.z - t.z) > ROAD_WIDTH[cls] / 2);
  }
});

test('the world with detail: the destination swaps its red roof for a blue one, and trees leave the route', () => {
  const w = createWorld(THREE, BGU, { buildings: [[6, 'A', [0, 0, 40, 0, 40, 12, 0, 12], []]], areas: [['park', [100, 0, 300, 0, 300, 200, 100, 200], []]], roads: [] }, { detail: true });
  while (!w.step(1e9));
  const roof = w.group.children.find((o) => o.userData.role === 'roofs');
  const trees = w.group.children.find((o) => o.userData.role === 'trees');
  const before = down(roof, 20, 6);
  assert.ok(before > 7);
  const overlay = createOverlay(THREE, BGU, (lat, lng) => ({ x: lng, z: -lat }));
  const found = overlay.setDestination({ lat: -6, lng: 20, outline: [] }, w.buildings, { roofs: true });
  assert.deepEqual(found, [0]);
  w.hideRoofs(found);
  roof.geometry.computeBoundingSphere();
  assert.ok(!(down(roof, 20, 6) > 0));
  overlay.group.updateMatrixWorld(true);
  assert.ok(down(overlay.group.getObjectByName('destination-highlight'), 20, 6) > 15);
  w.hideRoofs(overlay.setDestination(null, w.buildings));
  roof.geometry.computeBoundingSphere();
  assert.ok(Math.abs(down(roof, 20, 6) - before) < 0.001);

  const m = new THREE.Matrix4();
  const shown = () => trees.children.filter((_, i) => i % 2 === 0).flatMap((t) => Array.from({ length: t.count }, (_, i) => { t.getMatrixAt(i, m); return [...m.elements]; }).filter((e) => Math.hypot(e[0], e[1], e[2]) > 0).map((e) => [e[12], e[14]]));
  const all = shown().length;
  w.clearTrees([{ x: 100, z: 100 }, { x: 300, z: 100 }]);
  assert.ok(shown().length < all && shown().length > 0);
  assert.ok(shown().every(([, z]) => Math.abs(z - 100) >= 9));
  w.clearTrees(null);
  assert.equal(shown().length, all);
  w.setEdgesVisible(false);
  assert.equal(trees.visible, false);
});

test('hand-made buildings: each stands on its real footprint, faces outward, and stays small', () => {
  const w = createWorld(THREE, BGU, data, { detail: true });
  while (!w.step(1e9));
  const models = w.group.children.filter((o) => o.userData.role === 'model');
  assert.equal(models.length, MODELS.length, 'every model found its building');
  assert.equal(new Set(models.map((g) => g.userData.id)).size, MODELS.length);
  assert.deepEqual(ORIGIN, data.origin);
  const project = makeProjector(data.origin);
  let total = 0, covered = 0;
  for (const m of MODELS) {
    const g = models.find((o) => o.userData.id === m.id);
    total += g.userData.triangles;
    assert.ok(g.userData.triangles < 8000, `${m.id} ${g.userData.triangles}`);
    const box = new THREE.Box3().setFromObject(g);
    assert.ok(box.min.y > -0.5 && Number.isFinite(box.max.y), m.id);
    const union = new THREE.Box3();
    for (const { lat, lng } of [m.at, ...(m.also || [])]) {
      const p = project(lat, lng), i = w.buildings.findIndex((b) => insideRing(p.x, p.z, b.outline));
      assert.ok(i >= 0 && w.isModelled(i), `${m.id} misses a footprint`);
      covered++;
      for (const q of w.buildings[i].outline) { assert.ok(box.min.x - 1 < q.x && q.x < box.max.x + 1 && box.min.z - 1 < q.z && q.z < box.max.z + 1, m.id); union.expandByPoint(new THREE.Vector3(q.x, 0, q.z)); }
    }
    // and it doesn't spill far off its plot (steps, eaves and a forecourt are allowed)
    if (m.id !== 'balme-library') for (const a of ['x', 'z']) assert.ok(box.min[a] > union.min[a] - 9 && box.max[a] < union.max[a] + 9, `${m.id} spills ${a}`);
  }
  assert.equal(w.buildings.filter((_, k) => w.isModelled(k)).length, covered, 'no two models share a footprint');
  assert.ok(total < 60000, String(total));
  // Its automatic walls and roof are gone, and it is not covered in blue as a destination.
  const i = w.buildings.findIndex((b) => b.name === 'The Balme Library');
  assert.ok(w.isModelled(i));
  const roofs = w.group.children.find((o) => o.userData.role === 'roofs');
  assert.equal(down(roofs, -74, -140), undefined);
  assert.ok(down(models[0].children[0], -74, -140) > 8);
  const overlay = createOverlay(THREE, BGU, project);
  overlay.setDestination({ lat: 5.65205, lng: -0.187044, outline: [] }, w.buildings, { roofs: true, isModelled: w.isModelled });
  assert.equal(overlay.group.getObjectByName('destination-highlight'), undefined);
  assert.ok(overlay.group.getObjectByName('destination-band'));
});
