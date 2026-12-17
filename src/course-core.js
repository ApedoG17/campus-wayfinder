// Course codes typed in search, e.g. "DCIT 323" (#37, decisions.md D28). Pure, plus a small
// fetch-and-cache helper with its effects injected so Node tests can drive it.
// A course result shows its lecture venues (data/course-venues.json, built by the team, #34)
// and its exam papers from GET /api/exams. Only the course code is ever sent: never the index number.

import { fromApi, sortPapers, isPast, startsAt, MAX_CODES, titleCase } from './exams-core.js';
import { placePrefixes } from './room-codes.js';

// The short place names room codes use (D27): the same set tells a room ("JQB 190") from a course.
export { placePrefixes };

const CODE_RE = /^([A-Za-z]{3,5})\s*-?\s*(\d{3})$/;
// Letters that are both a place's alias and a real course prefix: the course wins.
const COURSE_FIRST = new Set(['UGBS']);

// "dcit 323" -> "DCIT323"; null when it isn't a course code.
export function courseCodeOf(query, prefixes = new Set()) {
  const m = String(query || '').trim().match(CODE_RE);
  if (!m) return null;
  const letters = m[1].toUpperCase();
  if (prefixes.has(letters) && !COURSE_FIRST.has(letters)) return null;
  return `${letters}${m[2]}`;
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Lecture venues for a code from data/course-venues.json, checked; [] when none.
// Each: { kind, day, time, place_id, room }
export function courseVenues(code, data) {
  const list = data && typeof data === 'object' && Array.isArray(data[code]) ? data[code] : [];
  return list
    .filter((v) => v && typeof v === 'object' && typeof v.place_id === 'string' && v.place_id)
    .map((v) => ({
      kind: typeof v.kind === 'string' && v.kind ? v.kind : 'lecture',
      day: DAYS.includes(v.day) ? v.day : null,
      time: /^\d{2}:\d{2}$/.test(v.time || '') ? v.time : null,
      place_id: v.place_id,
      room: typeof v.room === 'string' && v.room.trim() ? v.room.trim() : null,
    }))
    .sort((a, b) => (DAYS.indexOf(a.day) - DAYS.indexOf(b.day)) || String(a.time).localeCompare(String(b.time)));
}

// The exam papers to show: upcoming ones (soonest first), or, when there are none, the past ones.
export function examsToShow(papers, now) {
  const dated = (papers || []).filter((p) => startsAt(p) !== null);
  const upcoming = sortPapers(dated.filter((p) => !isPast(p, now)), now);
  if (upcoming.length) return { papers: upcoming, past: false };
  return { papers: sortPapers(dated.filter((p) => isPast(p, now)), now), past: true };
}

// What to say for an /api/exams result for this code. ok: { papers, not_found, unreachable }.
export function examsNote(code, result) {
  if (!result) return 'Getting exam times…';
  if (result.error) return 'Exam times couldn’t load just now. The rest still works. Try again in a moment.';
  if ((result.not_found || []).includes(code)) return `${code} isn’t on the UG exam timetable.`;
  if ((result.unreachable || []).length && !(result.papers || []).length) return 'The UG timetable can’t show this course’s batches. Paste or upload your timetable in My exams.';
  if (!(result.papers || []).length) return `No exam papers listed for ${code} yet.`;
  return '';
}

// "Add to My exams": the code joins the saved codes, and its papers are added unless a sitting
// (same code, date and time) is already there. Other saved papers are untouched.
// Returns { store, added, full }; full: the 12 codes are used up (papers are still added).
export function addCourse(store, code, papers) {
  const codes = store.codes.includes(code) ? store.codes : store.codes.length < MAX_CODES ? [...store.codes, code] : store.codes;
  const have = (p) => store.papers.some((s) => !s.deleted && s.code.toUpperCase() === String(p.code).toUpperCase() && (s.src ? s.src.date === p.date && s.src.time === p.time : s.date === p.date && s.time === p.time));
  const fresh = (papers || []).filter((p) => !have(p)).map(fromApi);
  return {
    store: { ...store, codes, papers: [...store.papers, ...fresh] },
    added: fresh.length,
    full: !store.codes.includes(code) && codes === store.codes,
  };
}

// Exam lookups for codes, cached for the session; a failure isn't cached, so "Try again" works.
//   fetchJson(url) -> Promise of the parsed body, rejecting on a network or HTTP error
export function createExamLookup(fetchJson) {
  const cache = new Map(); // code -> Promise
  return {
    get(code) {
      if (!cache.has(code)) {
        // Course code only: no index number, nothing else.
        const p = fetchJson(`/api/exams?codes=${encodeURIComponent(code)}`)
          .then((body) => {
            if (!body || !Array.isArray(body.papers)) throw new Error('bad reply');
            return { papers: body.papers, not_found: body.not_found || [], unreachable: body.unreachable || [] };
          })
          .catch(() => {
            cache.delete(code);
            return { error: true };
          });
        cache.set(code, p);
      }
      return cache.get(code);
    },
    has: (code) => cache.has(code),
  };
}

// Course titles from data/courses.json (#72), loaded only when a course code is first typed
// (the file is 165 KB), and once per session. A failed load is forgotten, so a later code tries again.
//   load() -> Promise of the courses array ([{ code, title, level, lastExam }])
// title(code) is the readable title, or null (not loaded yet, or not in the list).
export function createCourseTitles(load) {
  let byCode = null;
  let pending = null;
  return {
    load() {
      if (byCode) return Promise.resolve(true);
      if (!pending) {
        pending = Promise.resolve()
          .then(load)
          .then((list) => {
            byCode = new Map();
            for (const c of Array.isArray(list) ? list : []) {
              if (c && typeof c.code === 'string' && typeof c.title === 'string') byCode.set(c.code.toUpperCase(), titleCase(c.title));
            }
            return true;
          })
          .catch(() => false)
          .finally(() => { pending = null; });
      }
      return pending;
    },
    loaded: () => byCode !== null,
    title: (code) => (byCode && byCode.get(String(code || '').toUpperCase())) || null,
  };
}

// Calls fn(value) once value has stopped changing for ms. now/timers injectable for tests.
export function debounce(fn, ms, { setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let t = null;
  return (...args) => {
    if (t !== null) clearTimer(t);
    t = setTimer(() => { t = null; fn(...args); }, ms);
  };
}
