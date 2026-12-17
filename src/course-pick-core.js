// Picking exam courses in My exams (#70, decisions.md D30). Pure: no DOM, no network.
// Courses come from data/courses.json: [{ code, title, level, lastExam }]. Reading typed codes and
// the 12-code limit are exams-core's.

import { parseCodes, MAX_CODES } from './exams-core.js';
import { DEPARTMENTS } from './departments.js';

export const REQUIRED = 'UGRC'; // University required courses, for every department

const ALL = DEPARTMENTS.flatMap((s) => s.departments);
const OLD = new Set(ALL.flatMap((d) => d.old || []));

const words = (s) => s.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
const squash = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const lettersOf = (code) => code.replace(/\d.*$/, '');

export const department = (id) => ALL.find((d) => d.id === id) || null;
export const isOldCode = (code) => OLD.has(lettersOf(code));

// The departments matching what was typed (name, programme or code letters), still by school.
export function findDepartments(query) {
  const q = words(String(query || ''));
  return DEPARTMENTS
    .map(({ school, departments }) => ({
      school,
      departments: departments.filter((d) => {
        const t = words([d.name, d.also || '', ...d.codes, ...(d.old || [])].join(' '));
        return q.every((w) => t.some((x) => x.startsWith(w)));
      }),
    }))
    .filter((s) => s.departments.length);
}

const byLetters = (list, letters, level) =>
  list.filter((c) => c.level === level && lettersOf(c.code) === letters).sort((a, b) => a.code.localeCompare(b.code));

// Levels to offer a department's students: 100 to 400, and any other it has courses for.
export function levelsFor(list, dept) {
  const own = list.filter((c) => c.level > 0 && dept.codes.includes(lettersOf(c.code))).map((c) => c.level);
  return [...new Set([100, 200, 300, 400, ...own])].sort((a, b) => a - b);
}

// What to list for a department and level:
//   { main: [{ letters, courses }], required: [courses], old: [courses] }
export function coursesFor(list, dept, level) {
  return {
    main: dept.codes.map((letters) => ({ letters, courses: byLetters(list, letters, level) })).filter((g) => g.courses.length),
    required: byLetters(list, REQUIRED, level),
    old: (dept.old || []).flatMap((letters) => byLetters(list, letters, level)),
  };
}

// Course codes in what was typed: "dcit 204, UGRC210-Batch-1" -> ['DCIT204', 'UGRC210-BATCH-1'].
// [] unless all of it is codes, so a title is never taken for one.
export function codesTyped(text) {
  const parts = String(text || '').replace(/\b([A-Za-z]{3,5})[ \t-]+(\d{3})\b/g, '$1$2').split(/[\s,;]+/).filter(Boolean);
  const read = parts.map((p) => parseCodes(p).codes[0]); // one at a time: parseCodes stops at the limit
  return read.every(Boolean) ? [...new Set(read)] : [];
}

// Courses whose code starts with the query, then those with every word of it in their title.
// Old codes come last: DCIT's "Mathematics for IT Professionals" before CSIT's.
export function searchCourses(list, query, limit = 8) {
  const q = squash(String(query || ''));
  if (q.length < 2) return { found: [], more: false };
  const qWords = words(query);
  const byCode = [];
  const byTitle = [];
  for (const c of list) {
    if (c.code.startsWith(q)) byCode.push(c);
    else {
      const t = words(c.title);
      if (qWords.every((w) => t.some((x) => x.startsWith(w)))) byTitle.push(c);
    }
  }
  const all = [...byCode, ...byTitle].sort((a, b) => isOldCode(a.code) - isOldCode(b.code));
  return { found: all.slice(0, limit), more: all.length > limit };
}

// picks with codes added, up to the limit. full: some didn't fit.
export function addPicks(picks, codes) {
  const all = [...new Set([...picks, ...codes])];
  return { picks: all.slice(0, MAX_CODES), full: all.length > MAX_CODES };
}
