import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyStore, exportText, formatFixes, mergeCollected, photoFiles, readExport } from '../src/collect-core.js';
import { applyFixes } from '../scripts/place-fixes.js';
import { parseRoomCode, roomWords } from '../src/room-codes.js';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
const places = read('places.json');
const base = () => ({ places, placeFixes: { _help: 'x', add: {}, fixes: {} }, rooms: { _about: 'x' } });
const door = (o = {}) => ({ id: 'd', name: 'main door', lat: 5.65212, lng: -0.18219, acc: 5, ...o });
const room = (o = {}) => ({ id: 'r', room: '19', aka: '', floor: 'First floor', door: 'main door', hint: 'Left of the stairs', ...o });
const jqb = (o = {}) => ({ id: 'jqb', name: 'Jones Quartey Building', names: '', doors: [door()], rooms: [room()], ...o });

test('what a phone sends reaches search and the last step of the walk', () => {
  const store = { ...emptyStore(), buildings: { jqb: jqb({ names: 'JQB, The Jay' }), empty: { id: 'n-block', name: 'N Block', names: '', doors: [], rooms: [] } } };
  const sent = readExport(`Here you go: ${exportText(store)}`);
  assert.equal(sent.length, 1, 'untouched buildings are left out');
  const r = mergeCollected([sent], base());
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.count, { doors: 1, rooms: 1, names: 1, places: 0 });
  const next = applyFixes(structuredClone(places), r.placeFixes.fixes, r.placeFixes.add).places;
  assert.deepEqual(next.find((p) => p.id === 'jqb').entrances, [{ lat: 5.65212, lng: -0.18219, name: 'main door' }]);
  const hit = parseRoomCode('JQB 19', read('venue-aliases.json').rules, r.rooms, next);
  assert.equal(roomWords(hit), 'Go in by the main door. Room 19 is on the first floor. Left of the stairs');
});

test('the same notes sent twice, or by two phones, are added once', () => {
  const once = mergeCollected([[jqb()]], base());
  const again = mergeCollected([[jqb()], [jqb({ doors: [door({ lat: 5.65216 })] })]], { places, ...once });
  assert.deepEqual(again.count, { doors: 0, rooms: 0, names: 0, places: 0 });
  assert.deepEqual([again.placeFixes, again.rooms, again.problems], [once.placeFixes, once.rooms, []]);
});

test('two phones that disagree are reported, and blanks are filled in', () => {
  const r = mergeCollected([[jqb({ rooms: [room({ floor: '' })] })], [jqb({ rooms: [room({ room: 'Room 19' })] })], [jqb({ rooms: [room({ floor: 'Second floor' })] })]], base());
  assert.equal(r.rooms.jqb['19'].floor, 'First floor');
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /Second floor/);
});

test('doors that are far away or have no location are not used', () => {
  const r = mergeCollected([[jqb({ doors: [door({ lat: 5.66 }), door({ name: 'back', lat: null })] })]], base());
  assert.equal(r.count.doors, 0);
  assert.equal(r.problems.length, 2);
  assert.deepEqual(r.placeFixes.fixes, {});
});

test('a building that is not in the app is added with its door as the pin', () => {
  const lkb = { id: 'new-1', isNew: true, name: 'LKB Test Block', names: 'LKB', at: { lat: 5.6512, lng: -0.1834 }, doors: [door({ lat: 5.6512, lng: -0.1834 })], rooms: [room({ aka: 'LT1' })] };
  const r = mergeCollected([[lkb]], base());
  assert.deepEqual(r.problems, []);
  const p = applyFixes(structuredClone(places), r.placeFixes.fixes, r.placeFixes.add).places.find((x) => x.id === 'lkb-test-block');
  assert.deepEqual([p.name, p.aliases, p.entrances.length], ['LKB Test Block', ['LKB'], 1]);
  assert.deepEqual(Object.keys(r.rooms['lkb-test-block']), ['19', 'LT1']);
});

test('the hand-edited file keeps its layout, and other files are refused', () => {
  const text = readFileSync(new URL('../data/place-fixes.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const out = formatFixes(JSON.parse(text));
  assert.deepEqual(JSON.parse(out), JSON.parse(text));
  assert.ok(Math.abs(out.split('\n').length - text.split('\n').length) <= 1);
  assert.throws(() => readExport('{"a":1}'));
  assert.throws(() => readExport('hello'));
});

test('door photos travel inside the file and come out named, and never reach the data', () => {
  const doors = [door(), door({ id: 'd2', name: '../Back door!' }), door({ id: 'd3', name: 'side' })];
  const store = { ...emptyStore(), buildings: { jqb: jqb({ doors }) } };
  const sent = readExport(exportText(store, new Date(), { d: 'data:image/jpeg;base64,AAAA', d2: 'data:image/jpeg;base64,BBBB', d3: 'data:text/html;base64,CCCC' }));
  assert.deepEqual(photoFiles(sent), [
    { name: 'jones-quartey-building--main-door.jpg', base64: 'AAAA' },
    { name: 'jones-quartey-building--back-door.jpg', base64: 'BBBB' },
  ]);
  assert.doesNotMatch(JSON.stringify(mergeCollected([sent], base())), /AAAA|BBBB/);
  assert.doesNotMatch(exportText(store), /photo/);
});
