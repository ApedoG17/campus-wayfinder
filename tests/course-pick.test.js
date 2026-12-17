import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { department, findDepartments, levelsFor, coursesFor, codesTyped, searchCourses, addPicks, isOldCode } from '../src/course-pick-core.js';
import { DEPARTMENTS } from '../src/departments.js';
import { loadStore, saveStore, emptyStore, MAX_CODES, titleCase } from '../src/exams-core.js';

const list = JSON.parse(readFileSync(new URL('../data/courses.json', import.meta.url)));
const codes = (r) => r.found.map((c) => c.code);

const ids = (q) => findDepartments(q).flatMap((x) => x.departments).map((d) => d.id);

test('every department has its own id and only code letters that are in the course list', () => {
  const all = DEPARTMENTS.flatMap((x) => x.departments);
  assert.equal(new Set(all.map((d) => d.id)).size, all.length);
  const letters = new Set(list.map((c) => c.code.slice(0, -3)));
  for (const d of all) for (const l of [...d.codes, ...(d.old || [])]) assert.ok(letters.has(l), `${d.id}: ${l}`);
});

test('a department is found by name, programme or code letters', () => {
  assert.equal(ids('').length, DEPARTMENTS.flatMap((x) => x.departments).length);
  assert.ok(ids('IT').includes('computer-science'));
  assert.deepEqual(ids('information tech'), ['computer-science']);
  assert.deepEqual(ids('dcit'), ['computer-science']);
  assert.deepEqual(ids('econ polit'), []);
  assert.equal(department('nope'), null);
});

test('computer science lists DCIT, and keeps CSIT and CSCD apart as older codes', () => {
  const out = coursesFor(list, department('computer-science'), 200);
  assert.deepEqual(out.main.map((g) => g.letters), ['DCIT']);
  assert.ok(out.main[0].courses.length > 5 && out.main[0].courses.every((c) => /^DCIT2\d\d$/.test(c.code)));
  assert.ok(out.old.length && out.old.every((c) => /^(CSIT|CSCD)2\d\d$/.test(c.code)));
  assert.ok(out.required.every((c) => c.code.startsWith('UGRC2')));
  assert.ok(isOldCode('CSIT104') && !isOldCode('DCIT105'));
});

test('levels: 100 to 400, plus any other the department has courses for', () => {
  assert.deepEqual(levelsFor(list, department('computer-science')), [100, 200, 300, 400]);
  assert.ok(levelsFor(list, department('pharmacy')).includes(500));
});

test('a title written twice, with and without a hyphen, shows once', () => {
  assert.equal(titleCase('HUMAN-COMPUTER INTERACTION/HUMAN COMPUTER INTERACTION'), 'Human-Computer Interaction');
  assert.equal(titleCase('SOCIOLOGY/SOCIAL WORK'), 'Sociology/Social Work');
});

test('search puts older codes last', () => {
  const found = codes(searchCourses(list, 'mathematics for it'));
  assert.deepEqual(found, ['DCIT105', 'CSIT104']);
});

test('typed codes: spaces, commas, batches and several at once', () => {
  assert.deepEqual(codesTyped('dcit 204'), ['DCIT204']);
  assert.deepEqual(codesTyped('DCIT204, ugrc-210 econ101'), ['DCIT204', 'UGRC210', 'ECON101']);
  assert.deepEqual(codesTyped('UGRC210-Batch-1'), ['UGRC210-BATCH-1']);
});

test('a title is never taken for a code', () => {
  for (const t of ['', 'critical thinking', 'DCIT', 'DCIT204 and more', 'calculus 101']) assert.deepEqual(codesTyped(t), [], t);
});

test('courses are found by code or by words of the title, in any order', () => {
  assert.equal(codes(searchCourses(list, 'dcit 204'))[0], 'DCIT204');
  assert.ok(codes(searchCourses(list, 'DCIT2')).every((c) => c.startsWith('DCIT2')));
  assert.ok(codes(searchCourses(list, 'critical thinking')).includes('UGRC150'));
  assert.ok(codes(searchCourses(list, 'thinking crit')).includes('UGRC150'));
  assert.deepEqual(searchCourses(list, 'a'), { found: [], more: false });
  assert.deepEqual(searchCourses(list, '???'), { found: [], more: false });
  const many = searchCourses(list, 'introduction');
  assert.equal(many.found.length, 8);
  assert.equal(many.more, true);
});

test('picks: no doubles, and no more than the limit', () => {
  assert.deepEqual(addPicks(['DCIT204'], ['DCIT204', 'ECON101']), { picks: ['DCIT204', 'ECON101'], full: false });
  const full = Array.from({ length: MAX_CODES }, (_, i) => `DCIT${200 + i}`);
  assert.deepEqual(addPicks(full, ['ECON101']), { picks: full, full: true });
  assert.equal(addPicks(full, [full[0]]).full, false);
  const pasted = codesTyped([...full, 'ECON101'].join(', '));
  assert.equal(addPicks([], pasted).full, true, 'a long paste says it did not all fit');
});

test('department and level are saved; an older or broken save still loads', () => {
  const m = new Map();
  const s = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  saveStore(s, { ...emptyStore(), codes: ['DCIT204'], dept: 'computer-science', level: 200 });
  assert.equal(loadStore(s).dept, 'computer-science');
  assert.equal(loadStore(s).level, 200);
  m.set('cw-exams', JSON.stringify({ v: 1, codes: ['DCIT204'], index: '10980665', papers: [] }));
  assert.deepEqual([loadStore(s).codes, loadStore(s).dept, loadStore(s).level], [['DCIT204'], '', null]);
  m.set('cw-exams', JSON.stringify({ v: 1, codes: [], papers: [], dept: 7, level: 'x' }));
  assert.deepEqual([loadStore(s).dept, loadStore(s).level], ['', null]);
});
