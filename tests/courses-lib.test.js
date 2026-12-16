import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanTitle, levelOf, parseCourses, mergeCourses, formatCourses, CODE_RE } from '../scripts/courses-lib.js';

const row = (code, title, when, level = 'h00') =>
  `<tr>\n<td style="x"><a href="#"><span class="text-primary">${code}</span></a></td><td><a href="#"><span>${title}</span></a></td><td>${when}</td><td>GCB BLDG.</td><td>${level}</td></tr>`;
const page = (...rows) => `<table><tr><th>Course Code</th><th>Paper Title</th><th>Date/Time</th><th>Venue</th><th>Level</th></tr>${rows.join('')}</table>`;
const C = (code, title, lastExam = '2026-08-31') => ({ code, title, level: levelOf(code), lastExam });

test('cleanTitle drops the campus, batch and exam type, and nothing else', () => {
  assert.equal(cleanTitle('DATA STRUCTURES & ALGORITHM I   - Main Campus'), 'DATA STRUCTURES & ALGORITHM I');
  assert.equal(cleanTitle('ACADEMIC WRITING II - MAIN CAMPUS ONLY - BATCH 1 - MAIN CAMPUS'), 'ACADEMIC WRITING II');
  assert.equal(cleanTitle('Writing Skills II - Manual / Non-ITS - Main Campus'), 'Writing Skills II');
  assert.equal(cleanTitle('PRINCIPLES OF MANAGEMENT - Distance Education Exams(Main Campus)'), 'PRINCIPLES OF MANAGEMENT');
  assert.equal(cleanTitle('HOUSEHOLDS & FIRMS (SUPPLEMENTARY) - Main Campus'), 'HOUSEHOLDS & FIRMS');
  assert.equal(cleanTitle('ENVIRONMENTAL LAWS( - Main Campus'), 'ENVIRONMENTAL LAWS');
  assert.equal(cleanTitle('AFRICA - 500 B.C.-AD 1950 - Main Campus'), 'AFRICA - 500 B.C.-AD 1950');
});

test('parseCourses folds batches and joint codes into plain courses', () => {
  const { courses, skipped } = parseCourses(page(
    row('UGBS104-Main Campus batch 1', 'PRINCIPLES OF MANAGEMENT - Main Campus', 'August 31, 2026, 11:30 am'),
    row('UGBS104-Main Campus batch 2', 'PRINCIPLES OF MANAGEMENT - Main Campus', 'August 31, 2026, 2:30 pm'),
    row('PAHS/PADM411', 'Law &amp; Policy - MAIN CAMPUS', 'September 1, 2026, 7:30 am'),
    row('???', 'Nonsense', 'September 1, 2026, 7:30 am'),
  ));
  assert.deepEqual(courses, [C('PADM411', 'Law & Policy', '2026-09-01'), C('PAHS411', 'Law & Policy', '2026-09-01'), C('UGBS104', 'PRINCIPLES OF MANAGEMENT')]);
  assert.deepEqual(skipped, ['???']);
});

test('loosely written codes still count', () => {
  const when = 'August 31, 2026, 7:30 am';
  const { courses, skipped } = parseCourses(page(row('ARCH111 (MAIN CAMPUS)', 'A', when), row('UGRC110; COLLEGE OF HEALTH SCIENCES', 'B', when), row('CBAS210 BATCH 2', 'C', when)));
  assert.deepEqual(courses.map((c) => c.code), ['ARCH111', 'CBAS210', 'UGRC110']);
  assert.deepEqual(skipped, []);
});

test('the title comes from the latest exam, then the most used', () => {
  const { courses } = parseCourses(page(
    row('DCIT204', 'Old name', 'January 9, 2026, 7:30 am'),
    row('DCIT204', 'New name', 'August 31, 2026, 7:30 am'),
    row('DCIT204', 'New name - Main Campus', 'August 31, 2026, 7:30 am'),
    row('DCIT204', 'Another', 'August 31, 2026, 7:30 am'),
    row('DCIT204', 'Old name', 'January 9, 2026, 7:30 am'),
  ));
  assert.deepEqual(courses, [C('DCIT204', 'New name')]);
});

test('a page with no timetable gives no courses', () => {
  assert.deepEqual(parseCourses('<html>Maintenance</html>'), { courses: [], skipped: [] });
});

test('a refresh adds and updates but never removes', () => {
  const saved = [C('DCIT204', 'Old', '2026-01-09'), C('DCIT301', 'Gone from STS', '2026-01-10')];
  const next = mergeCourses(saved, [C('DCIT204', 'New'), C('ACCT101', 'Added')]);
  assert.deepEqual(next, [C('ACCT101', 'Added'), C('DCIT204', 'New'), saved[1]]);
  assert.deepEqual(mergeCourses(next, [C('DCIT204', 'Older page', '2025-01-01')]), next);
});

test('hand fixes add, rename and drop, and survive a refresh', () => {
  const fixes = { DCIT323: { title: 'Typed by hand' }, DCIT204: { title: 'Right name' }, ABCD123: { drop: true } };
  const once = mergeCourses([], [C('DCIT204', 'WRONG'), C('ABCD123', 'Not a course')], fixes);
  assert.deepEqual(once, [C('DCIT204', 'Right name'), C('DCIT323', 'Typed by hand', null)]);
  assert.deepEqual(mergeCourses(once, [C('DCIT204', 'WRONG')], fixes), once);
  assert.throws(() => mergeCourses([], [], { 'DCIT 323': { title: 'x' } }), /not a course code/);
  assert.throws(() => mergeCourses([], [], { DCIT323: {} }), /needs a title/);
});

test('data/courses.json is valid, sorted, unique and has every fix', () => {
  const raw = readFileSync(new URL('../data/courses.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const list = JSON.parse(raw);
  const { fixes } = JSON.parse(readFileSync(new URL('../data/course-fixes.json', import.meta.url), 'utf8'));
  assert.ok(list.length > 1000);
  assert.equal(new Set(list.map((c) => c.code)).size, list.length);
  for (const c of list) {
    assert.deepEqual(Object.keys(c), ['code', 'title', 'level', 'lastExam']);
    assert.match(c.code, CODE_RE);
    assert.ok(c.title && c.title === c.title.trim(), c.code);
    assert.equal(c.level, levelOf(c.code));
  }
  assert.equal(formatCourses(mergeCourses(list, [], fixes)), raw);
});
