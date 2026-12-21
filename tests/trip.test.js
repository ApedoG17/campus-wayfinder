import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkHere, photoVerdict, saveTrip, loadTrip, clearTrip, TRIP_KEY, TRIP_MAX_AGE_MS } from '../src/trip.js';

const places = JSON.parse(fs.readFileSync(new URL('../data/places.json', import.meta.url), 'utf8'));
const byId = (id) => places.find((p) => p.id === id);
const ish2 = byId('international-students-hostel-2-ish-2');
const bank = byId('main-bank');
const at = (p, accuracy = 10) => ({ lat: p.lat, lng: p.lng, accuracy, picked: null });

test('"I\'m here" for ISH 2 at Banking Square: away, and names Banking Square', () => {
  const r = checkHere(at(bank), ish2, places);
  assert.equal(r.verdict, 'away');
  assert.equal(r.near.id, 'main-bank');
  assert.ok(r.metres > 90 && r.metres < 150, `${r.metres} m`);
});

test('"I\'m here" at the destination is believed', () => {
  assert.deepEqual(checkHere(at(ish2), ish2, places), { verdict: 'here' });
});

test('no GPS, a picked start, or no accuracy: unsure', () => {
  assert.equal(checkHere({ lat: null, lng: null, accuracy: null }, ish2, places).verdict, 'unsure');
  assert.equal(checkHere({ ...at(ish2), picked: { id: ish2.id } }, ish2, places).verdict, 'unsure');
  assert.equal(checkHere(at(ish2, null), ish2, places).verdict, 'unsure');
});

test('a rough fix cannot confirm, but can still rule out somewhere far away', () => {
  assert.equal(checkHere(at(ish2, 150), ish2, places).verdict, 'unsure');
  assert.equal(checkHere(at(bank, 150), ish2, places).verdict, 'unsure');
  assert.equal(checkHere(at(byId('balme-library'), 150), ish2, places).verdict, 'away');
});

test('away with no place close by names none', () => {
  assert.equal(checkHere(at(bank), ish2, []).near, null);
});

test('a place with only a pin gets more room than one with an outline', () => {
  const pin = { id: 'x', lat: 5.65, lng: -0.187, outline: [] };
  const north = (m) => ({ lat: 5.65 + m / 111195, lng: -0.187, accuracy: 5, picked: null });
  assert.equal(checkHere(north(50), pin).verdict, 'here');
  assert.equal(checkHere(north(80), pin).verdict, 'away');
});

test('photo reply: only a sure match is a yes, and only a sure no is a no', () => {
  assert.equal(photoVerdict({ match: true, confidence: 0.9 }), 'yes');
  assert.equal(photoVerdict({ match: true, confidence: 0.4 }), 'unsure');
  assert.equal(photoVerdict({ match: true }), 'unsure');
  assert.equal(photoVerdict({ match: false, confidence: 0.9 }), 'no');
  assert.equal(photoVerdict({ match: false, confidence: 0.75 }), 'no');
  assert.equal(photoVerdict({ match: false, confidence: 0.7 }), 'unsure');
  assert.equal(photoVerdict({ match: false }), 'no');
  assert.equal(photoVerdict(null), 'no');
});

function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
}
const trip = { destId: 'jqb', room: null, pickedId: 'balme-library', fromName: 'Balme', t0: 500, routeM: 380 };

test('a trip is saved, read back and cleared', () => {
  const s = fakeStorage();
  assert.equal(loadTrip(s), null);
  saveTrip(s, trip, 1000);
  assert.deepEqual(loadTrip(s, 2000), trip);
  clearTrip(s);
  assert.equal(loadTrip(s, 2000), null);
});

test('the room rides along, and a broken one is dropped', () => {
  const s = fakeStorage();
  const room = { room: 'Room 19', floor: 'First floor', entrance: 'north door', note: null };
  saveTrip(s, { ...trip, room: { ...room, lat: 5.6 } }, 1000);
  assert.deepEqual(loadTrip(s, 2000).room, room);
  for (const bad of ['19', {}, { room: 19 }]) {
    saveTrip(s, { ...trip, room: bad }, 1000);
    assert.equal(loadTrip(s, 2000).room, null);
  }
});

test('a trip older than 2 hours is not offered', () => {
  const s = fakeStorage();
  saveTrip(s, trip, 1000);
  assert.ok(loadTrip(s, 1000 + TRIP_MAX_AGE_MS));
  assert.equal(loadTrip(s, 1001 + TRIP_MAX_AGE_MS), null);
});

test('no position is saved, even if one is passed in', () => {
  const s = fakeStorage();
  saveTrip(s, { ...trip, lat: 5.6, lng: -0.1, start: { lat: 5.6, lng: -0.1 } }, 1000);
  assert.doesNotMatch(s.getItem(TRIP_KEY), /lat|lng|start/);
});

test('broken data or no storage gives no trip and never throws', () => {
  const s = fakeStorage();
  for (const bad of ['{', 'null', '{"v":9,"destId":"jqb","savedAt":1}', '{"v":1,"savedAt":1}']) {
    s.setItem(TRIP_KEY, bad);
    assert.equal(loadTrip(s, 2), null);
  }
  assert.equal(loadTrip(undefined), null);
  saveTrip(undefined, trip);
  clearTrip(undefined);
});

test('arriving means reaching a known door, not the back of the building', async () => {
  const { metresToArrive } = await import('../src/trip.js');
  const outline = [[5.65, -0.18], [5.651, -0.18], [5.651, -0.181], [5.65, -0.181]];
  const dest = { id: 'x', lat: 5.6505, lng: -0.1805, outline };
  const back = { lat: 5.64995, lng: -0.1805 };
  assert.ok(metresToArrive(back, dest) < 10);
  assert.ok(metresToArrive(back, { ...dest, entrances: [{ lat: 5.651, lng: -0.1805 }] }) > 100);
});
