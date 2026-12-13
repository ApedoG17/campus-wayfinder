import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  distance,
  toLocal,
  fromLocal,
  nearestOnSegment,
  pointInPolygon,
  distanceToPlace,
} from '../src/geo.js';

const places = JSON.parse(
  readFileSync(new URL('../data/places.json', import.meta.url), 'utf8'),
);
const byId = (id) => places.find((p) => p.id === id);
const origin = { lat: 5.6506, lng: -0.1869 };

test('toLocal/fromLocal round-trip a point 300 m NE', () => {
  const p = fromLocal({ x: 212.13, y: 212.13 }, origin);
  const local = toLocal(p, origin);
  const back = fromLocal(local, origin);
  assert.ok(distance(p, back) < 0.01);
  assert.ok(Math.abs(local.x - 212.13) < 0.01);
  assert.ok(Math.abs(local.y - 212.13) < 0.01);
});

test('nearestOnSegment: mid-segment perpendicular and beyond end', () => {
  const a = origin;
  const b = fromLocal({ x: 100, y: 0 }, origin);
  const mid = fromLocal({ x: 50, y: 10 }, origin);
  const r = nearestOnSegment(mid, a, b);
  assert.ok(Math.abs(r.t - 0.5) < 0.01);
  assert.ok(Math.abs(r.distM - 10) < 0.2);
  const beyond = fromLocal({ x: 130, y: 5 }, origin);
  const r2 = nearestOnSegment(beyond, a, b);
  assert.equal(r2.t, 1);
  assert.ok(distance(r2.point, b) < 0.01);
});

test('pointInPolygon against Balme outline', () => {
  const balme = byId('balme-library');
  assert.equal(pointInPolygon(balme, balme.outline), true);
  const far = fromLocal({ x: 200, y: 0 }, balme);
  assert.equal(pointInPolygon(far, balme.outline), false);
});

test('distanceToPlace: inside, near edge, empty outline', () => {
  const jqb = byId('jqb');
  assert.equal(distanceToPlace(jqb, jqb), 0);
  // East edge runs along lng -0.181751/-0.181745; step 20 m east of it.
  const edge = { lat: 5.65233, lng: -0.181748 };
  const p = fromLocal({ x: 20, y: 0 }, edge);
  const d = distanceToPlace(p, jqb);
  assert.ok(Math.abs(d - 20) < 1, `got ${d}`);
  assert.ok(distance(p, jqb) > 40);
  const noOutline = { lat: 5.65, lng: -0.18, outline: [] };
  assert.equal(distanceToPlace(p, noOutline), distance(p, noOutline));
});
