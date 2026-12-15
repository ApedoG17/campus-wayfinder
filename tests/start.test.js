import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startText, startChoices, pickedAt } from '../src/start.js';
import { usableFix, CAMPUS } from '../src/geo.js';

const places = JSON.parse(readFileSync(new URL('../data/places.json', import.meta.url), 'utf8'));
const gps = { ...CAMPUS, accuracy: 8, heading: null };

test('usableFix: good fixes on campus and picked starts, not rough or far ones', () => {
  assert.equal(usableFix(gps), true);
  assert.equal(usableFix({ ...CAMPUS, accuracy: 4000 }), false);
  assert.equal(usableFix({ lat: 5.56, lng: -0.2, accuracy: 10 }), false);
  assert.equal(usableFix({ lat: null, lng: null }), false);
  assert.equal(usableFix(null), false);
  assert.equal(usableFix({ ...CAMPUS, accuracy: null, picked: { id: 'x', name: 'X' } }), true);
});

test('the row asks for a start without usable GPS, and allows another one with it', () => {
  assert.equal(startText(gps).action, 'Change');
  assert.equal(startText({ lat: null, lng: null }).action, 'Choose');
  assert.equal(startText({ lat: 5.56, lng: -0.2, accuracy: 10 }).action, 'Choose');
});

test("picking a place makes it the position and keeps the compass", () => {
  const balme = places.find((p) => p.id === 'balme-library');
  const patch = pickedAt({ lat: null, lng: null, heading: 90, accuracy: null }, balme);
  assert.equal(patch.user.heading, 90);
  assert.equal(patch.user.lat, balme.lat);
  assert.equal(patch.current, balme);
  assert.deepEqual([startText(patch.user).title, startText(patch.user).action], ['Balme Library', 'Change']);
});

test('a start picked over a working GPS is kept; one picked without GPS is not', () => {
  const [a, b] = startChoices(places, '');
  const over = pickedAt(gps, a).user;
  assert.equal(over.picked.keep, true);
  assert.equal(pickedAt(over, b).user.picked.keep, true);
  assert.equal(pickedAt({ lat: null, lng: null }, a).user.picked.keep, false);
});

test('choices start with landmarks, and typing finds any place', () => {
  assert.ok(startChoices(places, '').every((p) => p.description));
  assert.equal(startChoices(places, 'nnb')[0].name, 'New N Block');
});
