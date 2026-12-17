// Exam reminders (#40): leave times, skip rules, keys, the start, the text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  leaveTimes, planReminders, walkFor, startPoint, spotFromFix, spotName, readSpot, readSettings,
  assignKeys, newKey, validKey, sittingKey, clock, SEAT_MIN, NOTIFY_BEFORE_MIN, STRAIGHT_FACTOR, startLabel, skipNote,
} from '../src/reminders-core.js';
import { CAMPUS, distance } from '../src/geo.js';
import { walkMinutes } from '../src/search.js';

const MIN = 60000;
const NOW = Date.UTC(2027, 0, 20, 12, 0); // three days before the paper below
const random = (n) => new Uint8Array(randomBytes(n));

const HALL = { id: 'hall', name: 'Commonwealth Hall', lat: CAMPUS.lat, lng: CAMPUS.lng, description: 'A hall' };
const LAB = { id: 'lab', name: 'UGCS', lat: CAMPUS.lat + 0.006, lng: CAMPUS.lng, description: 'Computing' };
const PLACES = [HALL, LAB];
const placeOf = (v) => PLACES.find((p) => p.id === v.place_id) || null;
const routeOf = (m) => () => m; // a walking route of m metres

const paper = (over = {}) => ({
  id: 'p1', course: 'DCIT204', code: 'DCIT204', title: 'Data Structures', date: '2027-01-23', time: '07:30',
  venues: [{ name: 'UGCS Lab 3', from: null, to: null, place_id: 'lab', kind: 'place', note: null, detail: null }],
  src: null, manual: false, checked: true, edited: {}, venue: null, pick: null, mine: false, deleted: false, ...over,
});
const fromHall = startPoint({ kind: 'place', id: 'hall', name: 'Commonwealth Hall' }, { places: PLACES });

const planOf = (papers, over = {}) => planReminders({ papers, index: '', now: NOW, start: fromHall, placeOf, metresTo: routeOf(960), keys: {}, random, ...over });

test('leave = start - walk - 15 min; notify = leave - 10 min', () => {
  const start = Date.UTC(2027, 0, 23, 7, 30);
  const { leaveAt, notifyAt } = leaveTimes(start, 12);
  assert.equal(SEAT_MIN, 15);
  assert.equal(NOTIFY_BEFORE_MIN, 10);
  assert.equal(leaveAt, start - 27 * MIN);
  assert.equal(notifyAt, start - 37 * MIN);
  assert.equal(clock(leaveAt), '7:03');
  assert.equal(clock(Date.UTC(2027, 0, 23, 13, 5)), '1:05');
  assert.equal(clock(Date.UTC(2027, 0, 23, 0, 0)), '12:00');
});

test('a reminder: text, send time and nothing private in what is synced', () => {
  const { reminders, leave } = planOf([paper()]);
  assert.equal(reminders.length, 1);
  const r = reminders[0];
  assert.equal(r.title, 'Leave by 7:03 for DCIT204'); // 07:30 - 12 min walk (960 m) - 15 min
  assert.equal(r.body, 'UGCS Lab 3 · 12 min walk from Commonwealth Hall');
  assert.equal(r.send_at, new Date(Date.UTC(2027, 0, 23, 6, 53)).toISOString());
  assert.equal(r.paperId, 'p1');
  assert.ok(validKey(r.key));
  assert.deepEqual(leave.p1, { leaveAt: Date.UTC(2027, 0, 23, 7, 3), walkMin: 12, text: 'Leave by 7:03' });
});

test('the walk: the real route when there is one, else the straight line x 1.3', () => {
  assert.deepEqual(walkFor(HALL, LAB, routeOf(400)), { metres: 400, minutes: 5, route: true });
  const straight = walkFor(HALL, LAB, () => null);
  assert.equal(straight.route, false);
  assert.equal(straight.metres, distance(HALL, LAB) * STRAIGHT_FACTOR);
  assert.equal(straight.minutes, walkMinutes(distance(HALL, LAB) * 1.3));
  assert.equal(walkFor(HALL, LAB, () => { throw new Error('no graph'); }).route, false);
  assert.equal(walkFor(HALL, LAB).route, false);
});

test('skips past, folded, unroutable, undated papers and reminder times already gone', () => {
  const index = '10980665';
  const papers = [
    paper({ id: 'past', date: '2027-01-19' }),
    paper({ id: 'notmine', venues: [{ name: 'Great Hall', from: '22000000', to: '22999999', place_id: 'lab' }] }),
    paper({ id: 'resit', title: 'DATA STRUCTURES (SUPPLEMENTARY)' }),
    paper({ id: 'novenue', venues: [{ name: 'Somewhere', from: null, to: null, place_id: null }] }),
    paper({ id: 'unknownplace', venues: [{ name: 'Gone', from: null, to: null, place_id: 'nowhere' }] }),
    paper({ id: 'notime', time: null }),
    paper({ id: 'soon', date: '2027-01-20', time: '12:30' }), // leave 12:03, notify 11:53: gone
    paper({ id: 'far', date: '2027-08-01' }), // over 120 days ahead
    paper({ id: 'deleted', deleted: true }),
    paper({ id: 'ok' }),
  ];
  const { reminders, skipped, leave } = planOf(papers, { index });
  assert.deepEqual(reminders.map((r) => r.paperId), ['ok']);
  assert.deepEqual(skipped, {
    past: 'past', notmine: 'folded', resit: 'folded', novenue: 'no_venue', unknownplace: 'no_venue',
    notime: 'no_time', soon: 'too_late', far: 'too_far_ahead',
  });
  // Its reminder time has gone, but the list still says when to leave.
  assert.equal(leave.soon.text, 'Leave by 12:03');
  // "This is mine" brings a folded paper back.
  assert.equal(planOf([paper({ id: 'notmine', mine: true, venues: [{ name: 'Great Hall', from: '22000000', to: '22999999', place_id: 'lab' }] })], { index }).reminders.length, 1);
  // No start: no reminders.
  assert.deepEqual(planOf([paper()], { start: null }).skipped, { p1: 'no_start' });
});

test('keys are random per sitting and stable across re-syncs', () => {
  const first = planOf([paper(), paper({ id: 'p2', code: 'DCIT208', date: '2027-01-24' })]);
  const again = planOf([paper(), paper({ id: 'p2', code: 'DCIT208', date: '2027-01-24' })], { keys: first.keys, metresTo: routeOf(2000) });
  assert.deepEqual(again.reminders.map((r) => r.key), first.reminders.map((r) => r.key), 'same keys when only the walk changed');
  assert.notEqual(first.reminders[0].key, first.reminders[1].key);
  // The paper moved: a new key for the new sitting; the old one is dropped.
  const moved = planOf([paper({ time: '09:00' })], { keys: first.keys });
  assert.notEqual(moved.reminders[0].key, first.reminders[0].key);
  assert.deepEqual(Object.keys(moved.keys), [sittingKey(paper({ time: '09:00' }))]);
  // A broken saved key is replaced.
  const k = assignKeys([paper()], { [sittingKey(paper())]: 'bad key!' }, random);
  assert.ok(validKey(k[sittingKey(paper())]));
  const key = newKey(random);
  assert.match(key, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(validKey('short'), false);
});

test('the start: a chosen place, or the last known spot', () => {
  assert.deepEqual(
    { ...fromHall, place: undefined },
    { lat: HALL.lat, lng: HALL.lng, name: 'Commonwealth Hall', kind: 'place', place: undefined },
  );
  assert.equal(startPoint({ kind: 'place', id: 'gone', name: 'Gone' }, { places: PLACES }), null);
  // Last known spot, 100 m from Commonwealth Hall.
  const spot = { lat: HALL.lat + 0.0009, lng: HALL.lng, at: NOW };
  const last = startPoint({ kind: 'last' }, { places: PLACES, spot });
  assert.equal(last.kind, 'last');
  assert.equal(last.name, 'near Commonwealth Hall');
  assert.equal(startPoint({ kind: 'last' }, { places: PLACES, spot: null }), null);
  assert.equal(spotName(spot, PLACES, () => HALL), 'Commonwealth Hall', 'inside it');
  assert.equal(spotName({ lat: CAMPUS.lat + 0.05, lng: CAMPUS.lng }, PLACES), 'your last known spot');
  // The same paper from the last known spot: the text names it.
  const { reminders } = planOf([paper()], { start: last });
  assert.equal(reminders[0].body, 'UGCS Lab 3 · 12 min walk from near Commonwealth Hall');
});

test('the last known spot is saved from usable GPS fixes only', () => {
  const fix = { lat: CAMPUS.lat, lng: CAMPUS.lng, accuracy: 10, picked: null };
  assert.deepEqual(spotFromFix(fix, null, NOW), { lat: fix.lat, lng: fix.lng, at: NOW });
  assert.equal(spotFromFix({ ...fix, picked: { id: 'hall' } }, null, NOW), null, 'a picked place is not a fix');
  assert.equal(spotFromFix({ ...fix, accuracy: 900 }, null, NOW), null, 'too rough');
  assert.equal(spotFromFix({ ...fix, lat: 6.7 }, null, NOW), null, 'off campus');
  assert.equal(spotFromFix({ lat: null, lng: null }, null, NOW), null);
  const saved = { lat: fix.lat, lng: fix.lng, at: NOW };
  assert.equal(spotFromFix({ ...fix, lat: fix.lat + 0.0003 }, saved, NOW + MIN), null, '33 m on, a minute later: kept');
  assert.ok(spotFromFix({ ...fix, lat: fix.lat + 0.0015 }, saved, NOW + MIN), '166 m on: saved');
  assert.ok(spotFromFix(fix, saved, NOW + 2 * 3600000), 'an hour old: saved again');
  assert.deepEqual(readSpot({ lat: 5.6, lng: -0.18 }), { lat: 5.6, lng: -0.18, at: 0 });
  assert.equal(readSpot({ lat: 'x' }), null);
});

test('settings from storage', () => {
  assert.deepEqual(readSettings(null), { on: false, start: { kind: 'last' }, keys: {} });
  assert.deepEqual(
    readSettings({ on: true, start: { kind: 'place', id: 'hall', name: 'Commonwealth Hall' }, keys: { a: 'abcdefgh12', b: 'no' } }),
    { on: true, start: { kind: 'place', id: 'hall', name: 'Commonwealth Hall' }, keys: { a: 'abcdefgh12' } },
  );
  assert.deepEqual(readSettings({ on: 'yes', start: { kind: 'place' } }).start, { kind: 'last' });
});

test('a paper says why it gets no reminder when it is too late or has no room to walk to', () => {
  const papers = [
    paper({ id: 'soon', date: '2027-01-20', time: '12:30' }), // the notify time has gone
    paper({ id: 'novenue', venues: [] }),
    paper({ id: 'unknownplace', venues: [{ name: 'Somewhere', from: null, to: null, place_id: null }] }),
    paper({ id: 'past', date: '2027-01-19' }),
    paper({ id: 'ok' }),
  ];
  const { skipped } = planOf(papers);
  const notes = Object.fromEntries(papers.map((p) => [p.id, skipNote(skipped[p.id])]));
  assert.deepEqual(notes, {
    soon: 'Too late for a reminder',
    novenue: 'No reminder: no room to walk to',
    unknownplace: 'No reminder: no room to walk to',
    past: '',
    ok: '',
  });
  for (const r of ['folded', 'no_time', 'no_start', 'too_far_ahead', undefined]) assert.equal(skipNote(r), '', String(r));
});

test('"Leave from" names the last known spot once', () => {
  const far = startPoint({ kind: 'last' }, { places: PLACES, spot: { lat: CAMPUS.lat + 0.05, lng: CAMPUS.lng, at: NOW } });
  assert.equal(far.name, 'your last known spot');
  assert.equal(startLabel({ kind: 'last' }, far), 'My last known spot');
  const near = startPoint({ kind: 'last' }, { places: PLACES, spot: { lat: CAMPUS.lat + 0.0005, lng: CAMPUS.lng, at: NOW } });
  assert.equal(startLabel({ kind: 'last' }, near), `My last known spot (${near.name})`);
  assert.equal(startLabel({ kind: 'last' }, null), 'My last known spot');
  assert.equal(startLabel({ kind: 'place', id: 'hall', name: 'Commonwealth Hall' }, fromHall), 'Commonwealth Hall');
});
