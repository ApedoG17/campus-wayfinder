// Room-code search (#36): typed codes and real STS spellings, unknown codes, floor only from rooms.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRoomCode, readRoom, roomKey, lookupRoom, roomDetail, roomWords } from '../src/room-codes.js';
import { roomResult } from '../src/search.js';
import { arrivalWords } from '../src/guide.js';

const rules = JSON.parse(readFileSync(new URL('../data/venue-aliases.json', import.meta.url))).rules;
const places = JSON.parse(readFileSync(new URL('../data/places.json', import.meta.url)));
const roomsFile = JSON.parse(readFileSync(new URL('../data/rooms.json', import.meta.url)));
const stsVenues = JSON.parse(readFileSync(new URL('./fixtures/sts-venues.json', import.meta.url)));
const ids = new Set(places.map((p) => p.id));
const parse = (q, rooms = {}) => parseRoomCode(q, rules, rooms, places);
const brief = (q, rooms) => {
  const r = parse(q, rooms);
  return r && [r.place_id, r.room];
};

test('typed room codes: building first, then the room', () => {
  assert.deepEqual(brief('JQB 19'), ['jqb', 'Room 19']);
  assert.deepEqual(brief('JQB19'), ['jqb', 'Room 19']);
  assert.deepEqual(brief('jqb  19'), ['jqb', 'Room 19']);
  assert.deepEqual(brief('JQB room 19'), ['jqb', 'Room 19']);
  assert.deepEqual(brief('NNB LT1'), ['new-n-block-nnb', 'LT1']);
  assert.deepEqual(brief('nnb lt 1'), ['new-n-block-nnb', 'LT1']);
  assert.deepEqual(brief('KAB F2'), ['k-a-busia-building-kab', 'F2']); // KAB: a place alias, not a venue rule
  assert.deepEqual(brief('N block 2'), ['n-block', 'Room 2']);
  assert.deepEqual(brief('UGCS lab 3'), ['university-of-ghana-computing-systems-ugcs', 'Lab 3']);
  assert.deepEqual(brief('Balme 2'), ['balme-library', 'Room 2']);
});

test('real STS spellings from tests/fixtures/sts-venues.json', () => {
  const cases = {
    'JONES QUARTEY BUILDING (ROOM 9)': ['jqb', 'Room 9'],
    'JONES QUARTEY BUILDING(ROOM 11)': ['jqb', 'Room 11'],
    'UGCS LAB 3 MAIN': ['university-of-ghana-computing-systems-ugcs', 'Lab 3'],
    'UGCS Lab 3 - Main': ['university-of-ghana-computing-systems-ugcs', 'Lab 3'],
    'UGCS Lab 3 - Main -Batch 2': ['university-of-ghana-computing-systems-ugcs', 'Lab 3'],
    'UGCS: LAB 2': ['university-of-ghana-computing-systems-ugcs', 'Lab 2'],
    'UGITD Lab 3 Main': ['university-of-ghana-computing-systems-ugcs', 'Lab 3'],
    'TOP OF BOOKSHOP : 29)': ['university-of-ghana-bookshop', 'Room 29'],
    'Engineering SF-F1': ['school-of-engineering-sciences', 'SF-F1'],
    'LECTURE ROOM 2 SCHOOL OF LAW': ['school-of-law', 'Room 2'],
    'UG SCHOOL OF LAW (FIRST FLOOR - ROOM 2F)': ['school-of-law', 'Room 2F'],
    'INFORMATION STUDIES LAB 1': ['information-studies-labs', 'Lab 1'],
    'Dept. of Information Studies - Lab 2': ['information-studies-labs', 'Lab 2'],
  };
  for (const [venue, want] of Object.entries(cases)) {
    assert.ok(stsVenues.includes(venue), `fixture has ${venue}`);
    assert.deepEqual(brief(venue), want, venue);
  }
  // Every fixture spelling either reads as a room in a real place, or not at all. Never a crash.
  let read = 0;
  for (const v of stsVenues) {
    const r = parse(v);
    if (!r) continue;
    read += 1;
    assert.ok(ids.has(r.place_id), `${v} -> ${r.place_id}`);
    assert.match(r.room, /^(Room |Lab |LT)?[A-Z0-9-]+$/i, v);
  }
  assert.ok(read >= 20, `${read} fixture spellings read as rooms`);
});

test('not room codes: a building alone, unknown buildings, course codes, words we can’t read', () => {
  for (const q of ['JQB', 'Jones Quartey Building', 'NEW BLOCK 2', 'Akuafo Hall Computer Lab', 'Volta Hall', 'DCIT204', 'DCIT 204',
    'XYZ 19', '19', 'room 19', 'JQB 19 20 21', 'DEPT. OF MATHS/STATS - ROOM 002 & 202', 'CENTRAL CAFETERIA', '', '   ']) {
    assert.equal(parse(q), null, q);
  }
  assert.equal(parseRoomCode('JQB 19', [], {}, []), null, 'no rules and no places: nothing');
  assert.equal(readRoom('ROOM 9 AND 10'), null);
});

test('the floor and door show only when rooms.json has the room', () => {
  // rooms.json ships empty (#35 isn't collected yet) and documents its shape.
  assert.deepEqual(Object.keys(roomsFile), ['_about']);
  assert.match(roomsFile._about, /floor/);
  assert.match(roomsFile._about, /entrance/);
  const unknown = parse('JQB 19', roomsFile);
  assert.deepEqual([unknown.floor, unknown.entrance], [null, null]);
  assert.equal(roomDetail(unknown), 'Room 19 (floor not known yet)');
  assert.equal(roomWords(unknown), 'Room 19: floor not known yet.');

  const rooms = { jqb: { 'Room 19': { floor: 'First floor', entrance: 'north door, facing the car park' }, LT1: { floor: 'Ground floor' } }, _x: {} };
  const known = parse('jqb19', rooms);
  assert.deepEqual([known.floor, known.entrance], ['First floor', 'north door, facing the car park']);
  assert.equal(roomDetail(known), 'Room 19 · First floor');
  assert.equal(roomWords(known), 'Go in by the north door, facing the car park. Room 19 is on the first floor.');
  assert.equal(parse('JQB 20', rooms).floor, null, 'another room in the same building');
  assert.equal(parse('NNB LT1', rooms).floor, null, 'the same room in another building');
  assert.equal(roomKey('Room 19'), '19');
  assert.equal(roomKey('lt 1'), 'LT1');
  assert.equal(lookupRoom(rooms, 'jqb', 'lt1').floor, 'Ground floor');
  assert.equal(lookupRoom(null, 'jqb', '19'), null);
});

test('search: a room code puts its building first; the route’s last step names the room', () => {
  const hit = roomResult('JQB 19', places, rules, {});
  assert.equal(hit.place.id, 'jqb');
  assert.equal(hit.place.name, 'Jones Quartey Building');
  assert.equal(hit.room.room, 'Room 19');
  assert.equal(roomResult('Balme Library', places, rules, {}), null);
  assert.equal(roomResult('JQB 19', places, [], {}).place.id, 'jqb', 'the alias works before the rules load');

  const room = { room: 'Room 19', floor: 'First floor', entrance: 'north door' };
  assert.deepEqual(arrivalWords({ name: 'JQB', metres: 30, lastBitM: 10, compassOn: true, pt: 'north', room }),
    { metres: 30, dir: 'JQB is ahead. Go in by the north door. Room 19 is on the first floor.' });
  assert.deepEqual(arrivalWords({ name: 'JQB', metres: 30, lastBitM: 10, compassOn: false, pt: 'north', room: { room: 'LT1', floor: null } }),
    { metres: 30, dir: 'Head north to JQB. LT1: floor not known yet.' });
  assert.deepEqual(arrivalWords({ name: 'JQB', metres: 30, lastBitM: 10, compassOn: true, pt: 'north' }), { metres: 30, dir: 'JQB is ahead' }, 'no room: as before');
});
