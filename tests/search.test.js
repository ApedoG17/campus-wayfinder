import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { searchPlaces, nearHints, withWalk, walkMinutes } from '../src/search.js';
import { distance } from '../src/geo.js';
import { at, placeAt } from './fixtures/grid-graph.js';

const A = placeAt(100, 0, [], 'a');
const B = placeAt(200, 0, [], 'b');
const origin = at(0, 0);

test('withWalk uses the walking route, and the straight line when there is none', () => {
  const rows = withWalk([A, B], origin, (p) => (p.id === 'a' ? 640 : null));
  assert.equal(rows[0].metres, 640);
  assert.equal(rows[1].metres, distance(origin, B));
});

test('withWalk keeps the order given unless asked to sort by distance', () => {
  const metres = (p) => (p.id === 'a' ? 640 : 250);
  assert.deepEqual(withWalk([A, B], origin, metres).map((r) => r.place.id), ['a', 'b']);
  assert.deepEqual(withWalk([A, B], origin, metres, { byDistance: true }).map((r) => r.place.id), ['b', 'a']);
});

test('walkMinutes is metres / 80 rounded up, at least 1', () => {
  assert.equal(walkMinutes(5), 1);
  assert.equal(walkMinutes(1120), 14);
  assert.equal(walkMinutes(1121), 15);
});

const places = JSON.parse(readFileSync(new URL('../data/places.json', import.meta.url), 'utf8'));
const names = (q, opts) => searchPlaces(places, q, opts).map((p) => p.name);

test('misspelt names still find the place', () => {
  assert.equal(names('commonwelth')[0], 'Commonwealth Hall');
  assert.equal(names('akuafoo')[0].startsWith('Akuafo Hall'), true);
  assert.equal(names('balme libary')[0], 'Balme Library');
  assert.equal(names('nigth market')[0], 'Night Market');
});

test('short codes must be exact, and real matches are never mixed with guesses', () => {
  assert.equal(names('jqb')[0], 'Jones Quartey Building');
  assert.equal(names('nnb')[0], 'New N Block');
  assert.deepEqual(names('jqx'), []);
  assert.ok(names('volta').every((n) => /volta/i.test(n)));
});

test('Lecture halls holds lecture blocks, not schools that only sound like one', () => {
  const l = names('', { category: 'lecture' });
  assert.ok(l.includes('New N Block') && l.includes('Jones Quartey Building'));
  for (const n of ['University of Ghana Basic School', 'SRC Union Building', 'College of Health Sciences']) assert.ok(!l.includes(n), n);
});

test('a place can be in two categories', () => {
  for (const category of ['lecture', 'academic']) assert.ok(names('', { category }).includes('University of Ghana Business School'), category);
});

test('one place mapped twice shows once; far-apart branches both show, told apart', () => {
  const origin = { lat: 5.65205, lng: -0.18704 };
  assert.equal(names('soil science', { origin }).filter((n) => n === 'Soil Science').length, 1);
  const absa = searchPlaces(places, 'absa', { origin }).filter((p) => p.name === 'Absa');
  assert.equal(absa.length, 2);
  const hints = nearHints(absa, places);
  assert.match(hints.get(absa[0].id), /^near /);
  assert.notEqual(hints.get(absa[0].id), hints.get(absa[1].id));
});
