// Course-code search (#37): code detection vs place names, empty course-venues, exams shown,
// a calm message when the exams API fails, caching, debounce, and no index number sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  courseCodeOf, placePrefixes, courseVenues, examsToShow, examsNote, addCourse, createExamLookup, createCourseTitles, debounce,
} from '../src/course-core.js';
import { emptyStore, titleCase, paperHeading } from '../src/exams-core.js';
import { parseRoomCode } from '../src/room-codes.js';
import { roomResult } from '../src/search.js';

const places = JSON.parse(readFileSync(new URL('../data/places.json', import.meta.url)));
const rules = JSON.parse(readFileSync(new URL('../data/venue-aliases.json', import.meta.url))).rules;
const venuesFile = JSON.parse(readFileSync(new URL('../data/course-venues.json', import.meta.url)));
const prefixes = placePrefixes(places);
const NOW = Date.UTC(2026, 11, 16, 12, 0);

const paper = (over = {}) => ({
  course: 'DCIT323', code: 'DCIT323', title: 'COMPUTER NETWORKS', date: '2027-01-20', time: '07:30',
  venues: [{ name: 'JONES QUARTEY BUILDING (ROOM 9)', from: null, to: null, place_id: 'jqb', kind: 'place', note: null, detail: 'Room 9' }],
  ...over,
});

test('course codes vs place names and room codes', () => {
  for (const [q, want] of [['DCIT 323', 'DCIT323'], ['dcit323', 'DCIT323'], ['  UGRC 210 ', 'UGRC210'], ['MATH 223', 'MATH223'],
    ['UGBS 104', 'UGBS104'], ['ECON-101', 'ECON101'], ['LAW 301', 'LAW301']]) {
    assert.equal(courseCodeOf(q, prefixes), want, q);
  }
  // A building's short name with a number is a room (#36), not a course.
  for (const q of ['JQB 190', 'NNB 101', 'KAB 201', 'Balme 101', 'Volta 123']) {
    assert.equal(courseCodeOf(q, prefixes), null, q);
    assert.ok(parseRoomCode(q, rules, {}, places), `${q} reads as a room`);
  }
  for (const q of ['Balme Library', 'JQB', 'DCIT', 'DCIT 32', 'DCIT 3233', 'D 323', 'ABCDEF 123', '323', '', 'Jones Quartey 19']) {
    assert.equal(courseCodeOf(q, prefixes), null, q);
  }
  assert.ok(prefixes.has('JQB') && prefixes.has('KAB') && !prefixes.has('DCIT'));
});

test('one or the other: a course card only, or a room row only', () => {
  // What search shows: a course card when courseCodeOf matches, and then never a room row.
  const shows = (q) => {
    const course = courseCodeOf(q, prefixes);
    const room = course ? null : roomResult(q, places, rules, {});
    return { course, room: room && `${room.place.id} ${room.room.room}` };
  };
  for (const [q, code] of [['MATH 123', 'MATH123'], ['math 123', 'MATH123'], ['STAT 111', 'STAT111'], ['LAW 101', 'LAW101']]) {
    assert.deepEqual(shows(q), { course: code, room: null }, q);
    assert.equal(roomResult(q, places, rules, {}), null, `${q} is not a room either`);
  }
  for (const [q, room] of [['JQB 19', 'jqb Room 19'], ['NNB LT1', 'new-n-block-nnb LT1'], ['KAB F2', 'k-a-busia-building-kab F2'],
    ['N block 2', 'n-block Room 2'], ['Maths room 12', 'department-of-mathematics Room 12']]) {
    assert.deepEqual(shows(q), { course: null, room }, q);
  }
});

test('lecture venues: the table ships empty and documented; entries are checked and sorted', () => {
  assert.deepEqual(Object.keys(venuesFile), ['_about']);
  assert.match(venuesFile._about, /place_id/);
  assert.deepEqual(courseVenues('DCIT323', venuesFile), [], 'empty: "Lecture room not added yet"');
  assert.deepEqual(courseVenues('DCIT323', null), []);
  const data = { DCIT323: [
    { kind: 'tutorial', day: 'Thu', time: '14:30', place_id: 'nnb' },
    { day: 'Mon', time: '09:30', place_id: 'jqb', room: ' 19 ' },
    { day: 'Mon', time: '9:30', place_id: '' },
    'junk',
  ] };
  assert.deepEqual(courseVenues('DCIT323', data), [
    { kind: 'lecture', day: 'Mon', time: '09:30', place_id: 'jqb', room: '19' },
    { kind: 'tutorial', day: 'Thu', time: '14:30', place_id: 'nnb', room: null },
  ]);
});

test('exam papers: upcoming first, past ones only when nothing is coming up', () => {
  const later = paper({ date: '2027-01-25' });
  const soon = paper({ date: '2027-01-18' });
  const old = paper({ date: '2026-08-31' });
  const undated = paper({ date: null });
  let r = examsToShow([later, old, soon, undated], NOW);
  assert.deepEqual([r.past, r.papers.map((p) => p.date)], [false, ['2027-01-18', '2027-01-25']]);
  r = examsToShow([old, paper({ date: '2026-05-01' })], NOW);
  assert.deepEqual([r.past, r.papers.map((p) => p.date)], [true, ['2026-08-31', '2026-05-01']]);
  assert.deepEqual(examsToShow([], NOW), { papers: [], past: true });
  // The exam venue's room comes along to "Take me there".
  assert.equal(parseRoomCode(later.venues[0].name, rules, {}, places).room, 'Room 9');
});

test('what the card says: loading, a calm failure, not found, unreachable, none', () => {
  assert.equal(examsNote('DCIT323', null), 'Getting exam times…');
  const calm = examsNote('DCIT323', { error: true });
  assert.match(calm, /couldn’t load just now/);
  assert.doesNotMatch(calm, /error|failed|500/i);
  assert.equal(examsNote('XYZW123', { papers: [], not_found: ['XYZW123'], unreachable: [] }), 'XYZW123 isn’t on the UG exam timetable.');
  assert.match(examsNote('UGBS104', { papers: [], not_found: [], unreachable: ['UGBS104-Main Campus batch 1'] }), /My exams/);
  assert.equal(examsNote('DCIT323', { papers: [], not_found: [], unreachable: [] }), 'No exam papers listed for DCIT323 yet.');
  assert.equal(examsNote('DCIT323', { papers: [paper()], not_found: [], unreachable: [] }), '');
});

test('lookup: the course code only, cached per code, a failure retried', async () => {
  const urls = [];
  let fail = true;
  const lookup = createExamLookup(async (url) => {
    urls.push(url);
    if (fail) throw new Error('offline');
    return { papers: [paper()], not_found: [], unreachable: [] };
  });
  assert.deepEqual(await lookup.get('DCIT323'), { error: true });
  assert.equal(lookup.has('DCIT323'), false, 'a failure is not kept');
  fail = false;
  const [a, b] = await Promise.all([lookup.get('DCIT323'), lookup.get('DCIT323')]);
  assert.equal(a, b);
  assert.equal(a.papers.length, 1);
  await lookup.get('DCIT323');
  assert.deepEqual(urls, ['/api/exams?codes=DCIT323', '/api/exams?codes=DCIT323'], 'one call after the failure, then the cache');
  assert.ok(urls.every((u) => !/index|\d{8}/.test(u)), 'no index number');
  const bad = createExamLookup(async () => ({ nope: true }));
  assert.deepEqual(await bad.get('DCIT323'), { error: true });
});

test('debounce: one call after typing stops', () => {
  const timers = [];
  const calls = [];
  const d = debounce((x) => calls.push(x), 400, {
    setTimer: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length - 1; },
    clearTimer: (i) => { timers[i].live = false; },
  });
  d('DCIT3'); d('DCIT32'); d('DCIT323');
  timers.filter((t) => t.live).forEach((t) => t.fn());
  assert.deepEqual(calls, ['DCIT323']);
  assert.ok(timers.every((t) => t.ms === 400));
});

test('"Add to My exams": the code and its papers join, other papers stay, no sitting twice', () => {
  const store = { ...emptyStore(), codes: ['UGRC210'], index: '10980665', papers: [{ id: 'x', code: 'UGRC210', src: { date: '2027-01-10', time: '11:30' }, date: '2027-01-10', time: '11:30', deleted: false }] };
  const out = addCourse(store, 'DCIT323', [paper(), paper({ date: '2027-01-25' })]);
  assert.deepEqual(out.store.codes, ['UGRC210', 'DCIT323']);
  assert.equal(out.added, 2);
  assert.equal(out.store.papers.length, 3);
  assert.equal(out.store.papers[0].id, 'x');
  assert.equal(out.store.papers[1].from, 'sts');
  assert.equal(out.store.index, '10980665', 'the index number stays where it was');
  const again = addCourse(out.store, 'DCIT323', [paper()]);
  assert.deepEqual([again.added, again.store.papers.length, again.full], [0, 3, false]);
  const full = addCourse({ ...store, codes: Array.from({ length: 12 }, (_, i) => `ABCD${100 + i}`) }, 'DCIT323', [paper()]);
  assert.deepEqual([full.full, full.added, full.store.codes.length], [true, 1, 12]);
});

// ---------------------------------------------------------------- course titles (#72)

test('titles read in normal case; numerals, acronyms and mixed-case words are kept', () => {
  for (const [raw, want] of [
    ['DATA STRUCTURES & ALGORITHM I', 'Data Structures & Algorithm I'],
    ['TEACHING FRENCH AS A FOREIGN LANGUAGE II', 'Teaching French as a Foreign Language II'],
    ['INTRODUCTION TO IT PROBLEM SOLVING', 'Introduction to IT Problem Solving'],
    ['THE ROLE OF ICT IN JHS', 'The Role of ICT in JHS'],
    ['PROGRAMMING 1 (WITH C++)', 'Programming 1 (With C++)'],
    ['CALCULUS I(+PRE MATHS): SINGLE VARIABLE', 'Calculus I(+Pre Maths): Single Variable'],
    ['PRINCIPLES OF 3D ENVIRONMENT', 'Principles of 3D Environment'],
    ['E-BUSINESS ARCHITECTURES', 'E-Business Architectures'],
    ['HISTORY OF AFRICA III: THE WEST', 'History of Africa III: The West'],
    ["WOMEN'S WRITING", "Women's Writing"],
    ['NGOs IN DEVELOPMENT WORK', 'NGOs in Development Work'],
    ['Writing Skills II', 'Writing Skills II'],
  ]) assert.equal(titleCase(raw), want, raw);
  assert.equal(titleCase(''), '');
  assert.equal(titleCase(null), '');
});

test('a title that is the same name twice, joined by "/", shows it once', () => {
  assert.equal(titleCase('CLIMATOLOGY/CLIMATOLOGY'), 'Climatology');
  assert.equal(titleCase('TEACHING FRENCH AS A FOREIGN LANGUAGE II/TEACHING FRENCH AS A FOREIGN LANGUAGE II'), 'Teaching French as a Foreign Language II');
  assert.equal(titleCase('Climatology / CLIMATOLOGY'), 'Climatology', 'case and spaces ignored');
  assert.equal(titleCase('SOIL  SCIENCE/SOILSCIENCE'), 'Soil Science');
  // Two different halves are kept.
  assert.equal(titleCase('PHYSICAL GEOGRAPHY/CLIMATOLOGY'), 'Physical Geography/Climatology');
  assert.equal(titleCase('INTRODUTORY STATISTICS FOR BIOLOGISTS/INTRODUCTORY BIOMETRY'), 'Introdutory Statistics for Biologists/Introductory Biometry');
  assert.equal(titleCase('/'), '/');
  // Both places use it: the course card (courses.json) and My exams.
  assert.deepEqual(paperHeading({ code: 'GEOG311', title: 'CLIMATOLOGY/CLIMATOLOGY' }), { code: 'GEOG311', title: 'Climatology' });
});

test('course titles: loaded once, only when asked, and null when the code has none', async () => {
  let calls = 0;
  const titles = createCourseTitles(async () => { calls += 1; return [{ code: 'DCIT204', title: 'DATA STRUCTURES & ALGORITHM I', level: 200, lastExam: null }]; });
  assert.equal(calls, 0, 'nothing is fetched until a course code is typed');
  assert.equal(titles.title('DCIT204'), null, 'no title before it loads: the card shows the code');
  assert.equal(titles.loaded(), false);
  const [a, b] = await Promise.all([titles.load(), titles.load()]);
  assert.ok(a && b);
  await titles.load();
  assert.equal(calls, 1, 'one fetch for the session');
  assert.equal(titles.title('DCIT204'), 'Data Structures & Algorithm I');
  assert.equal(titles.title('dcit204'), 'Data Structures & Algorithm I');
  assert.equal(titles.title('DCIT999'), null, 'not in the list: just the code');
});

test('course titles: a failed load is forgotten, so the next code tries again', async () => {
  let calls = 0;
  const titles = createCourseTitles(async () => { calls += 1; if (calls === 1) throw new Error('offline'); return []; });
  assert.equal(await titles.load(), false);
  assert.equal(titles.loaded(), false);
  assert.equal(await titles.load(), true);
  assert.equal(calls, 2);
});

test('data/courses.json gives titles for real codes', async () => {
  const list = JSON.parse(readFileSync(new URL('../data/courses.json', import.meta.url)));
  const titles = createCourseTitles(async () => list);
  await titles.load();
  const first = list[0];
  assert.equal(titles.title(first.code), titleCase(first.title));
  assert.equal(titles.title(courseCodeOf('abcs 101', prefixes)), 'Introductory Animal Biology');
});
