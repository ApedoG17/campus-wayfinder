import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyFixes, teachingCategory } from '../scripts/place-fixes.js';

const P = (id, name, extra = {}) => ({ id, name, aliases: [], category: 'other', lat: 5.65, lng: -0.18, outline: [], description: '', photo: null, ...extra });

test('teachingCategory tells lecture blocks from schools and departments', () => {
  assert.equal(teachingCategory('GCB Lecture Building'), 'lecture');
  assert.equal(teachingCategory('School of Law'), 'academic');
  assert.equal(teachingCategory("Dep't of History"), 'academic');
  assert.equal(teachingCategory('Archeology Lecturers Offices'), null);
  assert.equal(teachingCategory('Night Market'), null);
});

test('fixes rename, retag and merge, keeping old names as aliases', () => {
  const { places, log } = applyFixes(
    [P('a', 'Econ Dept', { outline: [[5.65, -0.18], [5.651, -0.18], [5.651, -0.181]] }), P('b', 'Economics', { aliases: ['Econs'] }), P('c', 'nnb')],
    { a: { into: 'b' }, c: { name: 'New N Block', category: 'lecture', tags: ['academic', 'lecture'] }, zz: { category: 'bank' } },
  );
  assert.deepEqual(places.map((p) => p.id), ['b', 'c']);
  assert.deepEqual(places[0].aliases, ['Econs', 'Econ Dept']);
  assert.equal(places[0].outline.length, 3);
  assert.deepEqual([places[1].name, places[1].category, places[1].tags, places[1].aliases], ['New N Block', 'lecture', ['academic'], ['nnb']]);
  assert.ok(log.some((l) => l.includes('"zz"')));
});

test('drop takes an alias away, and running it twice changes nothing more', () => {
  const fixes = { h: { drop: ['ISH'], aliases: ['ISH2'] } };
  const once = applyFixes([P('h', 'Hostel 2', { aliases: ['ISH'] })], fixes).places;
  assert.deepEqual(once[0].aliases, ['ISH2']);
  assert.deepEqual(applyFixes(structuredClone(once), fixes).places, once);
});

test('places.json already has every fix', () => {
  const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
  const before = read('places.json');
  assert.deepEqual(applyFixes(structuredClone(before), read('place-fixes.json').fixes, read('place-fixes.json').add).places, before);
});

test('a missing place can be added, with doors, and adding it twice changes nothing', () => {
  const add = { lkb: { name: 'LKB', category: 'lecture', aliases: ['L K B'], at: [5.65, -0.18] }, bad: { name: 'No pin' } };
  const fixes = { lkb: { entrances: [[5.6501, -0.18, 'main door'], [5.75, -0.18]] } };
  const once = applyFixes([P('a', 'A')], fixes, add);
  assert.deepEqual(once.places.map((p) => p.id), ['a', 'lkb']);
  assert.deepEqual(once.places[1].entrances, [{ lat: 5.6501, lng: -0.18, name: 'main door' }]);
  assert.equal(once.log.length, 2, 'the place with no pin and the door 11 km away are reported');
  assert.deepEqual(applyFixes(structuredClone(once.places), fixes, add).places, once.places);
});

test('a corrected pin moves, and drops an outline it is no longer in', () => {
  const outline = [[5.65, -0.18], [5.651, -0.18], [5.651, -0.181], [5.65, -0.181]];
  const run = (at) => applyFixes([P('a', 'A', { outline })], { a: { at } }).places[0];
  assert.equal(run([5.6505, -0.1805]).outline.length, 4);
  assert.equal(run([5.66, -0.18]).outline.length, 0);
  assert.equal(run([5.66, -0.18]).lat, 5.66);
});
