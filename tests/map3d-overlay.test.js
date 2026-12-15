import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { makeProjector } from '../src/map3d/camera.js';
import {
  buildingsInPlace,
  routeStyle,
  splitLastBit,
  widthBand,
  markerScales,
  createOverlay,
  STYLE,
} from '../src/map3d/overlay.js';

const square = (cx, cz, half) => [
  { x: cx - half, z: cz - half },
  { x: cx + half, z: cz - half },
  { x: cx + half, z: cz + half },
  { x: cx - half, z: cz + half },
];
const bld = (cx, cz, half, extra = {}) => ({
  outline: square(cx, cz, half),
  holes: [],
  h: 6.5,
  centroid: { x: cx, z: cz },
  name: null,
  ...extra,
});
const len = (pts) => {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return s;
};

// ---------- buildingsInPlace ----------

test('buildingsInPlace: building centroid inside the place outline is matched', () => {
  const buildings = [bld(0, 0, 5), bld(100, 100, 5)];
  const place = { outline: square(0, 0, 20), centroid: { x: 50, z: 50 } };
  assert.deepEqual(buildingsInPlace(buildings, place), [0]);
});

test('buildingsInPlace: building containing the place centroid is matched though its centroid is outside the outline', () => {
  // Big building centred at (0,0) spanning ±40; place outline is a small square at (30,30)
  // that does not hold (0,0), but the place centroid (30,30) is inside the building.
  const buildings = [bld(0, 0, 40), bld(200, 0, 5)];
  const place = { outline: square(30, 30, 5), centroid: { x: 30, z: 30 } };
  assert.deepEqual(buildingsInPlace(buildings, place), [0]);
});

test('buildingsInPlace: neighbour outside the outline and not containing the centroid is not matched', () => {
  const buildings = [bld(0, 0, 5), bld(30, 0, 5)];
  const place = { outline: square(0, 0, 10), centroid: { x: 0, z: 0 } };
  assert.deepEqual(buildingsInPlace(buildings, place), [0]);
});

test('buildingsInPlace: empty outline and centroid in no building -> []', () => {
  const buildings = [bld(0, 0, 5), bld(30, 0, 5)];
  assert.deepEqual(buildingsInPlace(buildings, { outline: [], centroid: { x: 15, z: 0 } }), []);
});

test('buildingsInPlace: empty outline uses only the contains-centroid rule', () => {
  const buildings = [bld(0, 0, 5), bld(30, 0, 5)];
  assert.deepEqual(buildingsInPlace(buildings, { outline: [], centroid: { x: 31, z: 2 } }), [1]);
});

test('buildingsInPlace: a centroid inside a courtyard hole is not contained', () => {
  const ring = bld(0, 0, 30, { holes: [square(0, 0, 10)], centroid: { x: 100, z: 100 } });
  assert.deepEqual(buildingsInPlace([ring], { outline: [], centroid: { x: 0, z: 0 } }), []);
});

// ---------- routeStyle ----------

const pts = [{ lat: 5.65, lng: -0.187 }, { lat: 5.651, lng: -0.187 }];

test('routeStyle: null for no route or destId mismatch', () => {
  assert.equal(routeStyle(null, 'a'), null);
  assert.equal(routeStyle({ destId: 'a', points: pts, fallback: false }, 'b'), null);
});

test("routeStyle: 'fallback' for fallback routes, 'solid' otherwise", () => {
  assert.equal(routeStyle({ destId: 'a', points: pts, fallback: true }, 'a'), 'fallback');
  assert.equal(routeStyle({ destId: 'a', points: pts, fallback: false }, 'a'), 'solid');
});

// ---------- splitLastBit ----------

const line = [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }]; // 200 m

test('splitLastBit: lastBitM 30 -> dashed empty, solid is the whole line', () => {
  const r = splitLastBit(line, 30);
  assert.deepEqual(r.dashed, []);
  assert.deepEqual(r.solid, line);
});

test('splitLastBit: lastBitM 60 -> dashed starts 60 m from the end', () => {
  const r = splitLastBit(line, 60);
  assert.deepEqual(r.dashed[0], { x: 100, z: 40 });
  assert.deepEqual(r.dashed[r.dashed.length - 1], { x: 100, z: 100 });
  assert.ok(Math.abs(len(r.dashed) - 60) < 1e-9);
  assert.deepEqual(r.solid[r.solid.length - 1], { x: 100, z: 40 });
  assert.ok(Math.abs(len(r.solid) - 140) < 1e-9);
});

test('splitLastBit: lastBitM longer than the line -> all dashed', () => {
  const r = splitLastBit(line, 500);
  assert.deepEqual(r.dashed, line);
  assert.ok(r.solid.length < 2);
});

// ---------- widthBand ----------

test('widthBand: 700 -> 1, 701 -> 2', () => {
  assert.equal(widthBand(700), 1);
  assert.equal(widthBand(701), 2);
});

// ---------- createOverlay ----------

const origin = { lat: 5.6506, lng: -0.1869 };
const project = makeProjector(origin);
const make = () => createOverlay(THREE, BufferGeometryUtils, project);
const destMeshes = (ov) => ov.group.getObjectByName('destination').children.filter((c) => c.isMesh);
const meshesIn = (ov, name) => {
  const out = [];
  ov.group.getObjectByName(name).traverse((o) => o.isMesh && out.push(o));
  return out;
};

test('createOverlay: setDestination with no match and an outline -> one extruded highlight mesh', () => {
  const ov = make();
  const place = {
    id: 'p',
    lat: 5.6506,
    lng: -0.1869,
    outline: [
      [5.6505, -0.187],
      [5.6505, -0.1868],
      [5.6507, -0.1868],
      [5.6507, -0.187],
    ],
  };
  ov.setDestination(place, [bld(500, 500, 5)]);
  const m = destMeshes(ov);
  assert.equal(m.length, 1);
  m[0].geometry.computeBoundingBox();
  assert.ok(m[0].geometry.boundingBox.max.y >= 14);
});

test('createOverlay: setDestination with no match and no outline -> none', () => {
  const ov = make();
  ov.setDestination({ id: 'p', lat: 5.6506, lng: -0.1869, outline: [] }, [bld(500, 500, 5)]);
  assert.equal(destMeshes(ov).length, 0);
});

test('createOverlay: matched buildings are drawn again at >= 14 m in the destination colours', () => {
  const ov = make();
  ov.setDestination({ id: 'p', lat: 5.6506, lng: -0.1869, outline: [] }, [bld(0, 0, 10), bld(500, 500, 5)]);
  const m = destMeshes(ov);
  assert.equal(m.length, 1);
  const g = m[0].geometry;
  g.computeBoundingBox();
  assert.ok(g.boundingBox.max.y >= 14);
  assert.ok(g.boundingBox.max.x <= 10.001 && g.boundingBox.min.x >= -10.001);
  const col = g.getAttribute('color');
  const top = new THREE.Color(STYLE.destTop);
  let sawTop = false;
  for (let i = 0; i < col.count; i++) if (Math.abs(col.getX(i) - top.r) < 1e-6) sawTop = true;
  assert.ok(sawTop);
  ov.setDestination(null);
  assert.equal(destMeshes(ov).length, 0);
});

const routeOf = (extra = {}) => ({
  destId: 'd',
  points: [
    { lat: 5.6506, lng: -0.1869 },
    { lat: 5.6516, lng: -0.1869 },
    { lat: 5.6516, lng: -0.1859 },
  ],
  fallback: false,
  lastBitM: 0,
  ...extra,
});

test('createOverlay: setRoute draws a route; mismatch or null clears it', () => {
  const ov = make();
  ov.setRoute(routeOf(), 'd');
  assert.ok(meshesIn(ov, 'route').length >= 2); // casing + fill
  ov.setRoute(routeOf(), 'other');
  assert.equal(meshesIn(ov, 'route').length, 0);
  ov.setRoute(routeOf(), 'd');
  ov.setRoute(null, 'd');
  assert.equal(meshesIn(ov, 'route').length, 0);
});

test('createOverlay: route is unlit, above roads, in the route colours', () => {
  const ov = make();
  ov.setRoute(routeOf(), 'd');
  const ms = meshesIn(ov, 'route');
  for (const m of ms) assert.ok(m.material.isMeshBasicMaterial);
  const colours = ms.map((m) => m.material.color.getHex());
  assert.ok(colours.includes(STYLE.route) && colours.includes(STYLE.casing));
  for (const m of ms) {
    m.geometry.computeBoundingBox();
    assert.ok(m.geometry.boundingBox.min.y >= 0.3);
  }
});

test('createOverlay: flat layers draw in a fixed renderOrder without writing depth', () => {
  const ov = make();
  ov.setRoute(routeOf({ lastBitM: 100 }), 'd'); // solid + dashed parts
  ov.setUser({ lat: 5.6516, lng: -0.1869, heading: 90 });
  const user = ov.group.getObjectByName('user');
  const expected = {
    'route-casing': 10,
    'route-fill': 11,
    halo: 12,
    cone: 13,
    ring: 14,
    dot: 15,
  };
  const layers = [...meshesIn(ov, 'route'), ...['halo', 'cone', 'ring', 'dot'].map((n) => user.getObjectByName(n))];
  assert.equal(layers.length, 6);
  for (const m of layers) {
    assert.equal(m.renderOrder, expected[m.name], m.name);
    assert.equal(m.material.depthWrite, false, m.name);
    // ring and dot stay visible through buildings; everything else is hidden by them
    assert.equal(m.material.depthTest, !['ring', 'dot'].includes(m.name), m.name);
  }
});

test('createOverlay: band 2 doubles the route width; same band does not rebuild', () => {
  const ov = make();
  ov.setRoute(routeOf(), 'd');
  const width = () => {
    const fill = meshesIn(ov, 'route').find((m) => m.material.color.getHex() === STYLE.route);
    fill.geometry.computeBoundingBox();
    const b = fill.geometry.boundingBox; // first leg runs north along x = 0
    return b.max.x - b.min.x;
  };
  const w1 = width();
  const before = meshesIn(ov, 'route')[0];
  ov.setBand(1);
  assert.equal(meshesIn(ov, 'route')[0], before);
  ov.setBand(2);
  // the route bends east, so the x span grows by the half-width change on each side
  const w2 = width();
  assert.ok(Math.abs(w2 - w1 - STYLE.fillW) < 1e-3, `${w1} -> ${w2}`);
});

test('createOverlay: same route identity does not rebuild; setProgressRest does', () => {
  const ov = make();
  const r = routeOf();
  ov.setRoute(r, 'd');
  const before = meshesIn(ov, 'route')[0];
  ov.setRoute(r, 'd');
  assert.equal(meshesIn(ov, 'route')[0], before);
  ov.setProgressRest([{ lat: 5.6516, lng: -0.1869 }, { lat: 5.6516, lng: -0.1859 }]);
  const after = meshesIn(ov, 'route');
  assert.notEqual(after[0], before);
  const fill = after.find((m) => m.material.color.getHex() === STYLE.route);
  fill.geometry.computeBoundingBox();
  // the walked first leg (z from 0 to about -110) is gone
  assert.ok(fill.geometry.boundingBox.max.z < -100);
});

const A = { lat: 5.6506, lng: -0.1869 };
const C = { lat: 5.6516, lng: -0.1859 };
const fillBox = (o) => {
  const fill = meshesIn(o, 'route').find((m) => m.material.color.getHex() === STYLE.route);
  if (!fill) return null;
  fill.geometry.computeBoundingBox();
  return fill.geometry.boundingBox;
};

test('createOverlay: fallback route is drawn as a dashed straight line you -> destination (several pieces, gaps undrawn)', () => {
  const ov = make();
  ov.setRoute(routeOf({ fallback: true }), 'd');
  assert.equal(meshesIn(ov, 'route').length, 0); // no position yet: nothing, as on the Map
  ov.setStraight(A, C);
  const solid = make();
  solid.setRoute(routeOf({ points: [A, C] }), 'd');
  const area = (o) => {
    const fill = meshesIn(o, 'route').find((m) => m.material.color.getHex() === STYLE.route);
    const g = fill.geometry.index ? fill.geometry.toNonIndexed() : fill.geometry;
    const p = g.getAttribute('position');
    let a = 0;
    for (let i = 0; i < p.count; i += 3) {
      const ax = p.getX(i), az = p.getZ(i);
      const bx = p.getX(i + 1) - ax, bz = p.getZ(i + 1) - az;
      const cx = p.getX(i + 2) - ax, cz = p.getZ(i + 2) - az;
      a += Math.abs(bx * cz - bz * cx) / 2;
    }
    return a;
  };
  const ratio = area(ov) / area(solid);
  assert.ok(ratio > 0.4 && ratio < 0.65, `dash area ratio ${ratio}`);
  // it runs along the diagonal, not the route's corner at (lat 5.6516, lng -0.1869)
  const corner = project(5.6516, -0.1869);
  const b = fillBox(ov);
  const pa = project(A.lat, A.lng), pc = project(C.lat, C.lng);
  const mid = { x: (pa.x + pc.x) / 2, z: (pa.z + pc.z) / 2 };
  assert.ok(Math.abs(b.min.x - corner.x) > 1 || Math.abs(b.min.z - corner.z) > 1);
  assert.ok(b.min.x <= mid.x && b.max.x >= mid.x && b.min.z <= mid.z && b.max.z >= mid.z);
});

test('createOverlay: no route -> straight line follows you; cleared without an end; a real route wins', () => {
  const ov = make();
  ov.setRoute(null, 'd');
  ov.setStraight(A, C);
  const first = meshesIn(ov, 'route')[0];
  assert.ok(first);
  ov.setStraight({ ...A }, { ...C }); // same ends: no rebuild
  assert.equal(meshesIn(ov, 'route')[0], first);
  const B = { lat: 5.6496, lng: -0.1879 }; // you moved south-west
  ov.setStraight(B, C);
  const pb = project(B.lat, B.lng);
  assert.ok(fillBox(ov).min.x < pb.x + 3 && fillBox(ov).max.z > pb.z - 3);
  assert.notEqual(meshesIn(ov, 'route')[0], first);
  ov.setStraight(null, C);
  assert.equal(meshesIn(ov, 'route').length, 0);
  ov.setStraight(A, C);
  // a route for another place is no route: the straight line stays
  ov.setRoute(routeOf(), 'other');
  assert.ok(meshesIn(ov, 'route').length >= 2);
  // a real route replaces it and later straight updates leave it alone
  const r = routeOf();
  ov.setRoute(r, 'd');
  const routeMesh = meshesIn(ov, 'route')[0];
  ov.setStraight(B, C);
  assert.equal(meshesIn(ov, 'route')[0], routeMesh);
  // back to no route: the latest straight line
  ov.setRoute(null, 'd');
  assert.ok(fillBox(ov).min.x < pb.x + 3);
});

test('createOverlay: setUser places the marker; heading null -> no cone', () => {
  const ov = make();
  const user = ov.group.getObjectByName('user');
  assert.equal(user.visible, false);
  ov.setUser({ lat: 5.6516, lng: -0.1869, heading: 90 });
  assert.equal(user.visible, true);
  const p = project(5.6516, -0.1869);
  assert.ok(Math.abs(user.position.x - p.x) < 1e-9 && Math.abs(user.position.z - p.z) < 1e-9);
  assert.equal(user.getObjectByName('cone').visible, true);
  ov.setUser({ lat: 5.6516, lng: -0.1869, heading: null });
  assert.equal(user.getObjectByName('cone').visible, false);
  ov.setUser(null);
  assert.equal(user.visible, false);
});

test('createOverlay: user marker colours and opacities', () => {
  const ov = make();
  const user = ov.group.getObjectByName('user');
  assert.equal(user.getObjectByName('dot').material.color.getHex(), STYLE.user);
  assert.equal(user.getObjectByName('ring').material.color.getHex(), 0xffffff);
  assert.equal(user.getObjectByName('halo').material.opacity, 0.16);
  assert.equal(user.getObjectByName('cone').material.opacity, 0.22);
});

// three draws the opaque pass before the transparent one whatever the
// renderOrder, so ring and dot must be transparent (opacity 1) to land on
// top of the transparent halo and cone.
test('createOverlay: ring and dot are in the transparent pass, above halo and cone', () => {
  const ov = make();
  const user = ov.group.getObjectByName('user');
  for (const name of ['halo', 'cone', 'ring', 'dot']) {
    assert.equal(user.getObjectByName(name).material.transparent, true, name);
  }
  assert.equal(user.getObjectByName('ring').material.opacity, 1);
  assert.equal(user.getObjectByName('dot').material.opacity, 1);
});

// ---------- markerScales ----------

test('markerScales: dot and ring keep their screen size; halo and cone never grow past spec size', () => {
  const at560 = markerScales(560);
  assert.equal(at560.dot, 1);
  assert.equal(at560.halo, 1);
  const far = markerScales(1600);
  assert.ok(Math.abs(far.dot - 1600 / 560) < 1e-12);
  assert.equal(far.halo, 1); // 16 m halo, 30 m cone at most
  const near = markerScales(140);
  assert.equal(near.dot, 0.25);
  assert.equal(near.halo, 0.25); // shrink with the dot when zoomed in
});

test('createOverlay: setMarkerScale scales ring/dot by dot, halo/cone by halo', () => {
  const ov = make();
  const user = ov.group.getObjectByName('user');
  ov.setMarkerScale(1600);
  const k = 1600 / 560;
  for (const n of ['ring', 'dot']) {
    const s = user.getObjectByName(n).scale;
    assert.ok(Math.abs(s.x - k) < 1e-12 && s.y === 1 && Math.abs(s.z - k) < 1e-12, n);
  }
  for (const n of ['halo', 'cone']) {
    const s = user.getObjectByName(n).scale;
    assert.ok(s.x === 1 && s.y === 1 && s.z === 1, n);
  }
});
