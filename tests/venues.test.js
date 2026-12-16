import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchVenue, normaliseVenue, venueDetail } from '../src/venues.js';

const { rules } = JSON.parse(readFileSync(new URL('../data/venue-aliases.json', import.meta.url)));
const places = JSON.parse(readFileSync(new URL('../data/places.json', import.meta.url)));
const placeIds = new Set(places.map((p) => p.id));
// Every venue name STS listed in December 2026 (its "Exam Venue" filter).
const stsVenues = JSON.parse(readFileSync(new URL('./fixtures/sts-venues.json', import.meta.url)));

test('every rule points at a real place (or none on purpose)', () => {
  for (const r of rules) {
    if (r.place_id !== null) assert.ok(placeIds.has(r.place_id), `unknown place_id ${r.place_id}`);
    assert.doesNotThrow(() => new RegExp(r.match), `bad regex ${r.match}`);
  }
});

test('spellings of one building land on the same place', () => {
  const same = (names, id) => names.forEach((n) => assert.equal(matchVenue(n, rules).place_id, id, n));
  same(['JQB FIRST FLOOR', 'JONES QUARTEY BLDG.(FIRST FLOOR)', 'JONES QUARTER BUILDING (GROUND FLOOR)', 'JQB ROOM12'], 'jqb');
  same(["N' BLOCK / K. FOLSON BLDG.", "N'BLOCK", 'N BLOCK', "N'BLOCK/K.FOLSON BLDG"], 'n-block');
  same(["NEW N' BLOCK", "NEW N'  BLOCK", 'NEW BLOCK 2'], 'new-n-block-nnb');
  same(['K. A. BUSIA BLDG.', 'K.A.BUSIA', 'KA BUSIA', 'K. B. BUSIA BUILDING', 'K. A. BUSIA LECTURE THEATRE'], 'k-a-busia-building-kab');
  same(['LARWAY / ORACCA TETTEH BLDG.', 'LARWAR ORACCA TETTEH', 'ARWAY/ORACCA TETTEH BUILDING'], 'larway-oraca-building');
  same(['CENTRAL CAFETERIA', 'CENTRAL CAFETRIA', 'CENTRL CAFETERIA'], 'central-cafeteria');
  same(['GCB BLDG.', 'GCB LECTURE THEATRE', 'GCB'], 'gcb-lecture-building');
  same(['UGCS Lab 3 - Main', 'UGCS Lab 4A', 'UGITD LAB 4B', 'UGCSLAB4A'], 'university-of-ghana-computing-systems-ugcs');
});

test('STS index ranges and head counts are ignored when matching', () => {
  assert.equal(normaliseVenue('TOP OF BOOKSHOP (22060704-22413094) (T 50)'), 'TOP OF BOOKSHOP');
  assert.equal(matchVenue('TOP OF BOOKSHOP (22060704-22413094) (T 50)', rules).place_id, 'university-of-ghana-bookshop');
});

test('the floor or room is kept as a detail', () => {
  assert.equal(venueDetail('JONES QUARTEY BLDG. (FIRST FLOOR)'), 'First floor');
  assert.equal(venueDetail('JQB GROUND FLOOR'), 'Ground floor');
  assert.equal(venueDetail('JONES QUARTEY BUILDING ROOM 9'), 'Room 9');
  assert.equal(venueDetail('SCHOOL OF AGRIC LT3'), 'LT3');
});

test('online, take-home and department papers have no place, on purpose', () => {
  assert.equal(matchVenue('ONLINE/OFFSITE', rules).kind, 'online');
  assert.equal(matchVenue('TAKE HOME', rules).kind, 'no_venue');
  assert.equal(matchVenue('CONTACT DEPARTMENT', rules).kind, 'department');
  assert.equal(matchVenue('Departments', rules).kind, 'department');
});

test('most real STS venue names are matched (the rest are picked by hand)', () => {
  const unknown = stsVenues.filter((n) => matchVenue(n, rules).kind === 'unknown');
  const share = 1 - unknown.length / stsVenues.length;
  assert.ok(share >= 0.9, `only ${Math.round(share * 100)}% matched; unknown: ${unknown.join(' | ')}`);
});
