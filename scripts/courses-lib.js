// Pure helpers that turn STS's Quick Search page into data/courses.json (#69).
// Used by fetch_courses.js. No network, no files.

import { baseCodes, decodeEntities, parseDate } from '../src/sts.js';

export const CODE_RE = /^[A-Z]{3,5}\d{3}$/;

// What STS adds after a title: the campus, the batch, how the exam is sat.
const TAIL = [
  /\s*-\s*(main|city)(\s+campus)?(\s+only)?$/i,
  /\s*-\s*manual\s*\/\s*non-its$/i,
  /\s*-\s*distance education exams\s*(\([^)]*\))?$/i,
  /\s*[-(]\s*batch[\s-]*\d+\)?$/i,
  /\s*\(\s*supplementary\s*\)$/i,
  /\s*\($/, // a bracket STS opened and cut off
];

export function cleanTitle(raw) {
  let t = String(raw).replace(/\s+/g, ' ').trim();
  for (let before = null; before !== t; ) {
    before = t;
    for (const re of TAIL) t = t.replace(re, '').trim();
  }
  return t;
}

// From the code's first digit: STS's own level column is often wrong ("h00").
export const levelOf = (code) => Number(code.match(/\d/)[0]) * 100;

const cellText = (html) => decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// The plain codes an STS code covers. Some are written loosely, "ARCH111 (MAIN CAMPUS)" or
// "UGRC110; COLLEGE OF HEALTH SCIENCES": those give the code they start with.
function plainCodes(stsCode) {
  const codes = baseCodes(stsCode).filter((c) => CODE_RE.test(c));
  if (codes.length) return codes;
  const m = stsCode.toUpperCase().match(/^([A-Z]{3,5})\s*(\d{3})(?!\d)/);
  return m ? [m[1] + m[2]] : [];
}

// html: STS /timetable/quicksearch. One row per venue: code, title, "August 31, 2026, 7:30 am",
// venue, level. Returns { courses: [{ code, title, level, lastExam }], skipped: [STS codes] }.
// The title is the most used one among the course's latest exams.
export function parseCourses(html) {
  const byCode = new Map();
  const skipped = new Set();
  for (const [, row] of String(html).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => cellText(m[1]));
    if (cells.length < 5) continue;
    const [stsCode, rawTitle, when] = cells;
    const title = cleanTitle(rawTitle);
    const date = parseDate(when.replace(/,\s*\d{1,2}[:.]\d{2}.*$/, ''));
    const codes = plainCodes(stsCode);
    if (!codes.length || !title || !date) {
      skipped.add(stsCode);
      continue;
    }
    for (const code of codes) {
      let c = byCode.get(code);
      if (!c || date > c.lastExam) byCode.set(code, (c = { lastExam: date, titles: new Map() }));
      if (date === c.lastExam) c.titles.set(title, (c.titles.get(title) || 0) + 1);
    }
  }
  const courses = [...byCode].map(([code, { lastExam, titles }]) => ({
    code,
    title: [...titles].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0],
    level: levelOf(code),
    lastExam,
  }));
  return { courses: courses.sort(byCodeOrder), skipped: [...skipped] };
}

const byCodeOrder = (a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

// The saved list, brought up to date. Nothing is removed for being gone from STS, which only
// lists courses that have an exam. fixes (data/course-fixes.json) come last, so they always win:
// { "DCIT323": { "title": "..." } } adds or renames, { "ABCD123": { "drop": true } } removes.
export function mergeCourses(saved, fresh, fixes = {}) {
  const all = new Map(saved.map((c) => [c.code, c]));
  for (const c of fresh) {
    const old = all.get(c.code);
    if (!old || !old.lastExam || c.lastExam >= old.lastExam) all.set(c.code, c);
  }
  for (const [code, f] of Object.entries(fixes)) {
    if (!CODE_RE.test(code)) throw new Error(`course-fixes.json: "${code}" is not a course code like DCIT204`);
    if (f.drop) {
      all.delete(code);
      continue;
    }
    if (typeof f.title !== 'string' || !f.title.trim()) throw new Error(`course-fixes.json: ${code} needs a title`);
    all.set(code, { code, title: f.title.trim(), level: levelOf(code), lastExam: all.get(code)?.lastExam ?? null });
  }
  return [...all.values()].sort(byCodeOrder);
}

// One course per line, so a refresh shows up as a readable diff.
export const formatCourses = (list) => `[\n${list.map((c) => ` ${JSON.stringify(c)}`).join(',\n')}\n]\n`;
