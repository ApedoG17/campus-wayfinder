import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeProjector,
  LIMITS,
  clampRig,
  easeRig,
  cameraPose,
  followRig,
  cameraModeReducer,
  initialCameraMode,
  showRecentre,
} from '../src/map3d/camera.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// Plain-maths perspective projection of a world point through a camera at
// `position` looking at `target` (world up = +y), vertical fov in degrees.
// Returns canvas px for a canvas `height` tall and `height*aspect` wide.
function projectPoint(pose, fovDeg, aspect, height, p) {
  const { position: c, target: t } = pose;
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
  const norm = (a) => {
    const l = Math.hypot(a.x, a.y, a.z);
    return { x: a.x / l, y: a.y / l, z: a.z / l };
  };
  const f = norm(sub(t, c));
  const r = norm(cross(f, { x: 0, y: 1, z: 0 }));
  const u = cross(r, f);
  const v = sub(p, c);
  const zc = dot(v, f);
  const k = Math.tan((fovDeg * Math.PI) / 360);
  const ndcX = dot(v, r) / (zc * k * aspect);
  const ndcY = dot(v, u) / (zc * k);
  return { x: ((ndcX + 1) / 2) * height * aspect, y: ((1 - ndcY) / 2) * height, depth: zc };
}

test('makeProjector: metres east (x) and south (z) from the origin', () => {
  const origin = { lat: 5.65, lng: -0.19 };
  const proj = makeProjector(origin);
  const o = proj(5.65, -0.19);
  assert.ok(near(o.x, 0) && near(o.z, 0));
  const p = proj(5.651, -0.189);
  assert.ok(near(p.x, 0.001 * 111320 * Math.cos((5.65 * Math.PI) / 180), 1e-6));
  assert.ok(near(p.z, -0.001 * 110540, 1e-6));
});

test('LIMITS are the spec values', () => {
  assert.deepEqual(LIMITS, { minDist: 120, maxDist: 1600, minPitch: 25, maxPitch: 70 });
});

test('clampRig clamps distance and pitch to the limits', () => {
  const a = clampRig({ tx: 1, tz: 2, dist: 50, heading: 30, pitch: 90 });
  assert.equal(a.dist, 120);
  assert.equal(a.pitch, 70);
  assert.equal(a.tx, 1);
  assert.equal(a.tz, 2);
  assert.equal(a.heading, 30);
  const b = clampRig({ tx: 0, tz: 0, dist: 5000, heading: 0, pitch: 10 });
  assert.equal(b.dist, 1600);
  assert.equal(b.pitch, 25);
});

test('clampRig normalises heading into [0, 360)', () => {
  assert.equal(clampRig({ tx: 0, tz: 0, dist: 300, heading: -90, pitch: 40 }).heading, 270);
  assert.equal(clampRig({ tx: 0, tz: 0, dist: 300, heading: 720, pitch: 40 }).heading, 0);
});

test('easeRig: endpoints, and heading eases the short way round', () => {
  const a = { tx: 0, tz: 0, dist: 200, heading: 350, pitch: 30 };
  const b = { tx: 100, tz: -50, dist: 400, heading: 10, pitch: 50 };
  assert.deepEqual(easeRig(a, b, 0), a);
  assert.deepEqual(easeRig(a, b, 1), b);
  const m = easeRig(a, b, 0.5);
  assert.ok(near(m.heading, 0, 1e-9), `heading ${m.heading}`);
  assert.ok(near(m.tx, 50) && near(m.tz, -25) && near(m.dist, 300) && near(m.pitch, 40));
  // the other way round too
  assert.ok(near(easeRig(b, a, 0.5).heading, 0, 1e-9));
});

test('cameraPose: straight down at pitch 90 (pose does not clamp)', () => {
  const p = cameraPose({ tx: 0, tz: 0, dist: 100, heading: 0, pitch: 90 });
  assert.ok(near(p.position.x, 0, 1e-9) && near(p.position.y, 100, 1e-9) && near(p.position.z, 0, 1e-9));
  assert.deepEqual(p.target, { x: 0, y: 0, z: 0 });
});

test('cameraPose: heading 0 looks north (-z), camera sits south of the target', () => {
  const p = cameraPose({ tx: 10, tz: 20, dist: 200, heading: 0, pitch: 30 });
  assert.ok(near(p.position.x, 10, 1e-9));
  assert.ok(near(p.position.y, 100, 1e-9));
  assert.ok(near(p.position.z, 20 + 200 * Math.cos(Math.PI / 6), 1e-9));
});

const BAND = { top: 100, bottom: 260, height: 900 };
const FOV = 38;
const ASPECT = 0.56;

test('followRig: heading-up east, user in the lower part of the visible band', () => {
  const rig = followRig({ user: { x: 0, z: 0 }, headingDeg: 90, dest: null, band: BAND, fovDeg: FOV, aspect: ASPECT });
  assert.equal(rig.heading, 90);
  assert.ok(rig.dist >= LIMITS.minDist && rig.dist <= LIMITS.maxDist);
  assert.ok(rig.pitch >= LIMITS.minPitch && rig.pitch <= LIMITS.maxPitch);
  const pose = cameraPose(rig);
  // view direction is east: target lies +x of the camera, no z component
  const dx = pose.target.x - pose.position.x;
  const dz = pose.target.z - pose.position.z;
  assert.ok(dx > 0 && Math.abs(dz) < 1e-6, `view dir ${dx},${dz}`);
  const s = projectPoint(pose, FOV, ASPECT, BAND.height, { x: 0, y: 0, z: 0 });
  const visible = BAND.height - BAND.bottom - BAND.top;
  const rel = (s.y - BAND.top) / visible;
  assert.ok(rel >= 0.6 && rel <= 0.8, `user at ${rel} of the band (y=${s.y})`);
  assert.ok(near(s.x, (BAND.height * ASPECT) / 2, 1e-6), 'user horizontally centred');
});

test('followRig: a destination 300 m ahead projects inside the band', () => {
  const dest = { x: 300, z: 0 };
  const rig = followRig({ user: { x: 0, z: 0 }, headingDeg: 90, dest, band: BAND, fovDeg: FOV, aspect: ASPECT });
  const pose = cameraPose(rig);
  const s = projectPoint(pose, FOV, ASPECT, BAND.height, { x: dest.x, y: 0, z: dest.z });
  assert.ok(s.depth > 0);
  assert.ok(s.y >= BAND.top && s.y <= BAND.height - BAND.bottom, `dest y ${s.y}`);
  assert.ok(s.x >= 0 && s.x <= BAND.height * ASPECT, `dest x ${s.x}`);
  // the user is still in the lower part of the band
  const u = projectPoint(pose, FOV, ASPECT, BAND.height, { x: 0, y: 0, z: 0 });
  const rel = (u.y - BAND.top) / (BAND.height - BAND.bottom - BAND.top);
  assert.ok(rel >= 0.6 && rel <= 0.8, `user at ${rel}`);
});

test('followRig: a destination off to the side, north-heading user, also fits', () => {
  const dest = { x: 150, z: -250 };
  const rig = followRig({ user: { x: 20, z: 30 }, headingDeg: 0, dest, band: BAND, fovDeg: FOV, aspect: ASPECT });
  const s = projectPoint(cameraPose(rig), FOV, ASPECT, BAND.height, { x: dest.x, y: 0, z: dest.z });
  assert.ok(s.y >= BAND.top && s.y <= BAND.height - BAND.bottom, `dest y ${s.y}`);
  assert.ok(s.x >= 0 && s.x <= BAND.height * ASPECT, `dest x ${s.x}`);
});

test('followRig: a farther destination needs a larger distance', () => {
  const args = { user: { x: 0, z: 0 }, headingDeg: 90, band: BAND, fovDeg: FOV, aspect: ASPECT };
  const nearRig = followRig({ ...args, dest: { x: 300, z: 0 } });
  const farRig = followRig({ ...args, dest: { x: 900, z: 0 } });
  assert.ok(farRig.dist > nearRig.dist, `${farRig.dist} > ${nearRig.dist}`);
});

test('followRig: a destination that cannot fit by maxDist uses maxDist * 0.6', () => {
  const rig = followRig({
    user: { x: 0, z: 0 }, headingDeg: 90, dest: { x: 20000, z: 0 }, band: BAND, fovDeg: FOV, aspect: ASPECT,
  });
  assert.ok(near(rig.dist, LIMITS.maxDist * 0.6, 1e-9), `dist ${rig.dist}`);
});

test('followRig: null heading keeps the previous heading the caller passes', () => {
  const rig = followRig({
    user: { x: 0, z: 0 }, headingDeg: null, prevHeading: 135, dest: null, band: BAND, fovDeg: FOV, aspect: ASPECT,
  });
  assert.equal(rig.heading, 135);
  const rig0 = followRig({ user: { x: 0, z: 0 }, headingDeg: null, dest: null, band: BAND, fovDeg: FOV, aspect: ASPECT });
  assert.ok(angDiff(rig0.heading, 0) < 1e-9);
});

test('cameraModeReducer: follow/free transitions and showRecentre', () => {
  let s = initialCameraMode;
  assert.deepEqual(s, { mode: 'free', hasFix: false });
  assert.equal(showRecentre(s), false);

  // without a fix, recentre/destination/simulate stay free
  assert.equal(cameraModeReducer(s, { type: 'recentre' }).mode, 'free');
  assert.equal(cameraModeReducer(s, { type: 'destination' }).mode, 'free');
  assert.equal(cameraModeReducer(s, { type: 'simulate' }).mode, 'free');

  s = cameraModeReducer(s, { type: 'fix', hasFix: true });
  assert.deepEqual(s, { mode: 'free', hasFix: true });
  assert.equal(showRecentre(s), true);

  s = cameraModeReducer(s, { type: 'recentre' });
  assert.equal(s.mode, 'follow');
  assert.equal(showRecentre(s), false);

  s = cameraModeReducer(s, { type: 'gesture' });
  assert.equal(s.mode, 'free');
  assert.equal(showRecentre(s), true);

  s = cameraModeReducer(s, { type: 'destination' });
  assert.equal(s.mode, 'follow');

  s = cameraModeReducer(s, { type: 'gesture' });
  s = cameraModeReducer(s, { type: 'simulate' });
  assert.equal(s.mode, 'follow');

  // a fix update in follow mode leaves follow alone
  assert.equal(cameraModeReducer(s, { type: 'fix', hasFix: true }).mode, 'follow');
  // unknown events are ignored, state is not mutated
  const before = { ...s };
  assert.equal(cameraModeReducer(s, { type: 'nope' }), s);
  assert.deepEqual(s, before);
});
