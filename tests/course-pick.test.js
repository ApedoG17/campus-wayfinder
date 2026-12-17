import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { subjectOptions, levelOptions, coursesFor, codesTyped, searchCourses, addPicks } from '../src/course-pick-core.js';
import { loadStore, saveStore, emptyStore, MAX_CODES } from '../src/exams-core.js';

const list = JSON.parse(readFileSync(new URL('../data/courses.json', import.meta.url)));
const codes = (r) => r.found.map((c) => c.code);

test('subjects: named ones first, each once, and unknown letters shown as they are', () => {
  const all = subjectOptions(list);
  assert.equal(new Set(all.map((s) => s.id)).size, all.length);
  assert.ok(all.some((s) => s.label === 'Computer Science (DCIT)'));
  assert.equal(all.find((s) => s.id === 'DYDW').label, 'DYDW');
  assert.ok(all.findIndex((s) => s.id === 'DCIT') < all.findIndex((s) => s.id === 'DYDW'));
});

test('a subject and level give a short list of only its courses', () => {
  const dcit = coursesFor(list, 'DCIT', 200);
  assert.ok(dcit.length > 5 && dcit.length < 30);
  assert.ok(dcit.every((c) => /^DCIT2\d\d$/.test(c.code)));
  assert.deepEqual(coursesFor(list, 'DCIT', 600), []);
  assert.ok(!levelOptions(list).includes(0));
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

test('subject and level are saved; an older or broken save still loads', () => {
  const m = new Map();
  const s = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  saveStore(s, { ...emptyStore(), codes: ['DCIT204'], subject: 'DCIT', level: 200 });
  assert.equal(loadStore(s).subject, 'DCIT');
  assert.equal(loadStore(s).level, 200);
  m.set('cw-exams', JSON.stringify({ v: 1, codes: ['DCIT204'], index: '10980665', papers: [] }));
  assert.deepEqual([loadStore(s).codes, loadStore(s).subject, loadStore(s).level], [['DCIT204'], '', null]);
  m.set('cw-exams', JSON.stringify({ v: 1, codes: [], papers: [], subject: 7, level: 'x' }));
  assert.deepEqual([loadStore(s).subject, loadStore(s).level], ['', null]);
});
