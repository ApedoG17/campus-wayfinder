// "My exams" logic (#38, decisions.md D24). Pure: no DOM, no network, no storage of its own.
// A saved paper:
//   { id, course, code, title, date, time, venues: [{ name, from, to, place_id, kind, note, detail }],
//     from: 'sts' | 'read' | 'hand'  where it came from: UG's timetable (STS), read from the
//                                  student's own pasted or uploaded timetable, or added by hand
//     src: { date, time } | null   what STS (or the reading) said (null: added by hand)
//     manual: true                 added by hand (from 'hand'): a refresh never drops it
//     checked: true                a 'read' paper the student confirmed ("Looks right")
//     edited: { date?, time?, venue?, title? }  fields the student corrected: a refresh keeps them
//     venue: { place_id, name, note, detail } | null   venue the student picked from the map
//     pick: venue name | null      the student's own room among `venues`
//     mine: true                   the student said "This is mine" (sittingFor)
//     deleted: true                hidden; kept so a refresh doesn't bring it back }
// Dates are YYYY-MM-DD and times HH:MM (24 h), Ghana time, which is UTC all year.

export const STORE_KEY = 'cw-exams';
export const STORE_VERSION = 1;
export const MAX_CODES = 12;
const CODE_RE = /^[A-Z]{3,5}\d{3}(-[A-Z0-9]+){0,4}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const DAY_MS = 86400000;
// An exam still shows as upcoming until this long after it started.
export const EXAM_LENGTH_MS = 3 * 3600000;

// ---------------------------------------------------------------- course codes

// "dcit204, UGRC210 ugrc210" -> { codes: ['DCIT204', 'UGRC210'], bad: [], tooMany: false }
export function parseCodes(text) {
  const all = String(text || '').toUpperCase().split(/[\s,;]+/).filter(Boolean);
  const codes = [];
  const bad = [];
  for (const c of all) {
    if (!CODE_RE.test(c)) { if (!bad.includes(c)) bad.push(c); continue; }
    if (!codes.includes(c)) codes.push(c);
  }
  return { codes: codes.slice(0, MAX_CODES), bad, tooMany: codes.length > MAX_CODES };
}

// The request the app makes. Only course codes: the index number never leaves the phone.
export function examsUrl(codes) {
  return `/api/exams?codes=${codes.map(encodeURIComponent).join(',')}`;
}

// An index number as typed: digits only, or '' when it doesn't look like one.
export function cleanIndex(text) {
  const d = String(text || '').replace(/\D/g, '');
  return d.length >= 7 && d.length <= 10 ? d : '';
}

// ---------------------------------------------------------------- venues

const hasRange = (v) => v.from != null && v.to != null;
const inRange = (v, n) => hasRange(v) && Number(v.from) <= n && n <= Number(v.to);

// The venue whose from..to range holds the index number (compared as numbers, ends included).
// A venue whose range leaves the index number out is never returned, even when it is the only
// one: it is another batch's room. One venue and no index (or no range): that venue.
// Otherwise null (the app lists them all).
export function pickVenue(venues, index) {
  if (!Array.isArray(venues) || venues.length === 0) return null;
  const n = Number(cleanIndex(index));
  if (venues.length === 1) return n && hasRange(venues[0]) && !inRange(venues[0], n) ? null : venues[0];
  if (!n) return null;
  return venues.find((v) => inRange(v, n)) || null;
}

// Where this student sits: a venue picked from the map, else their own pick, else by index.
// A paper the student marked as theirs with one room outside their range still gets that room.
// how: 'edited' | 'picked' | 'index' | 'only' | null
export function chosenVenue(paper, index) {
  if (paper.venue) return { venue: paper.venue, how: 'edited' };
  const venues = paper.venues || [];
  if (paper.pick) {
    const v = venues.find((x) => x.name === paper.pick);
    if (v) return { venue: v, how: 'picked' };
  }
  const v = pickVenue(venues, index);
  if (v) return { venue: v, how: venues.length === 1 ? 'only' : 'index' };
  if (paper.mine && venues.length === 1) return { venue: venues[0], how: 'only' };
  return { venue: null, how: null };
}

// ---------------------------------------------------------------- sittings

export const isResit = (paper) => /SUPPLEMENTARY/i.test(paper.title || '');

// ---------------------------------------------------------------- titles

// Small words stay lower case inside a title; acronyms STS writes in capitals stay as they are.
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
const ROMAN_RE = /^(I|II|III|IV|V|VI|VII|VIII|IX|X)$/;
const ACRONYMS = new Set(['AIDS', 'CAD', 'ECOWAS', 'GIS', 'HIV', 'ICT', 'IT', 'JHS', 'NGO', 'PE', 'SHS', 'UG', 'UK', 'USA']);
const WORD_RE = /[A-Za-z0-9]+(?:['’"][A-Za-z]+)*/g;

// Two names joined by "/" that are the same, ignoring case, spaces and hyphens, are one name:
// "CLIMATOLOGY/CLIMATOLOGY" -> "CLIMATOLOGY". Two different halves stay as they are.
const squash = (s) => s.toLowerCase().replace(/[\s-]+/g, '');
function oneName(t) {
  const halves = t.split('/');
  return halves.length === 2 && squash(halves[0]) && squash(halves[0]) === squash(halves[1]) ? halves[0].trim() : t;
}

// A title in readable case: "DATA STRUCTURES & ALGORITHM I" -> "Data Structures & Algorithm I".
// Only words in capitals change. A word with small letters ("NGOs", "WebGIS") or a digit ("3D")
// is kept, and so are roman numerals, known acronyms and lone letters ("C++", "E-Business").
export function titleCase(title) {
  const t = oneName(typeof title === 'string' ? title.trim().replace(/\s+/g, ' ') : '');
  return t.replace(WORD_RE, (w, at) => {
    if (/[a-z0-9]/.test(w) || ROMAN_RE.test(w) || ACRONYMS.has(w)) return w;
    const lower = w.toLowerCase();
    const opens = at === 0 || /[:(/]\s*$/.test(t.slice(0, at)); // first word, or after ":", "(" or "/"
    if (!opens && SMALL_WORDS.has(lower)) return lower;
    if (w.length === 1) return w;
    return lower[0].toUpperCase() + lower.slice(1);
  });
}

// The heading of a paper: { code, title }. With no title the code is the title, and code is
// null so it isn't shown twice.
export function paperHeading(paper) {
  const code = (paper && paper.code) || '';
  const title = titleCase(paper && paper.title);
  return title ? { code: code || null, title } : { code: null, title: code };
}

// Whether this sitting is the student's:
//   'mine'      the student said so ("This is mine", a room pick, a venue they set, added by hand),
//               or the index number is in one of its ranges
//   'resit'     a supplementary paper (its title says SUPPLEMENTARY)
//   'not_mine'  an index number is set, every venue has a range, and none holds it
//   'unknown'   anything else (no index number, or ranges missing)
export function sittingFor(paper, index) {
  if (paper.mine || paper.manual || paper.pick || (paper.edited && paper.edited.venue)) return 'mine';
  if (isResit(paper)) return 'resit';
  const n = Number(cleanIndex(index));
  const venues = paper.venues || [];
  if (!n || !venues.length || !venues.every(hasRange)) return 'unknown';
  return venues.some((v) => inRange(v, n)) ? 'mine' : 'not_mine';
}

// Folded papers sit in a collapsed "Not your batch" / "Resit" section and are left out of
// "next paper".
export const isFolded = (paper, index) => ['not_mine', 'resit'].includes(sittingFor(paper, index));

// ---------------------------------------------------------------- dates

// Start of the paper in ms (UTC = Ghana time), or null without a date. No time: midnight.
export function startsAt(paper) {
  if (!paper || !DATE_RE.test(paper.date || '')) return null;
  const [y, m, d] = paper.date.split('-').map(Number);
  const [hh, mm] = TIME_RE.test(paper.time || '') ? paper.time.split(':').map(Number) : [0, 0];
  return Date.UTC(y, m - 1, d, hh, mm);
}

export function isPast(paper, now) {
  const t = startsAt(paper);
  return t !== null && t + EXAM_LENGTH_MS < now;
}

// Upcoming first, soonest first; then papers with no date; then past papers, latest first.
export function sortPapers(papers, now) {
  const rank = (p) => (startsAt(p) === null ? 1 : isPast(p, now) ? 2 : 0);
  return [...papers].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 1) return String(a.code).localeCompare(String(b.code));
    const d = startsAt(a) - startsAt(b);
    return ra === 2 ? -d : d;
  });
}

// The next paper still to sit, or null. Folded papers (another batch, a resit) don't count.
export function nextPaper(papers, now, index = '') {
  const up = sortPapers(papers.filter((p) => !p.deleted && !isFolded(p, index)), now).filter((p) => startsAt(p) !== null && !isPast(p, now));
  return up[0] || null;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// '2027-01-23' -> 'Sat 23 Jan'
export function fmtDate(date) {
  if (!DATE_RE.test(date || '')) return '';
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return `${DAYS[t.getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}

// '07:30' -> '7:30 am', '15:00' -> '3:00 pm', '12:00' -> '12:00 pm'
export function fmtTime(time) {
  if (!TIME_RE.test(time || '')) return '';
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

// 'today', 'tomorrow', 'in 3 days', 'yesterday', '5 days ago', or '' without a date.
export function relDay(date, now) {
  if (!DATE_RE.test(date || '')) return '';
  const [y, m, d] = date.split('-').map(Number);
  const today = Math.floor(now / DAY_MS);
  const n = Date.UTC(y, m - 1, d) / DAY_MS - today;
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}

// ---------------------------------------------------------------- refresh

let idCount = 0;
export function newId(prefix = 'p') {
  idCount += 1;
  return `${prefix}${Date.now().toString(36)}${idCount.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// A paper from /api/exams, as saved.
export function fromApi(p) {
  return {
    id: newId('s'),
    from: 'sts',
    course: p.course || p.code,
    code: p.code,
    title: p.title || '',
    date: p.date || null,
    time: p.time || null,
    venues: Array.isArray(p.venues) ? p.venues : [],
    src: { date: p.date || null, time: p.time || null },
    manual: false,
    checked: true,
    edited: {},
    venue: null,
    pick: null,
    mine: false,
    deleted: false,
  };
}

// A paper from /api/exams-read (the student's own timetable), as saved. Shown with a
// "check each paper" banner until the student says it looks right.
export function fromRead(p) {
  return { ...fromApi(p), id: newId('r'), from: 'read', checked: false };
}

// A read paper is replaced by STS's when STS lists the same code, date and time.
const sameSitting = (p, f) => p.code.toUpperCase() === String(f.code).toUpperCase() && p.src && p.src.date === f.date && p.src.time === f.time;

// Add read papers to the saved list. One already there (same code, date and time) is not added twice.
export function addRead(saved, read) {
  const out = [...(saved || [])];
  for (const r of read || []) {
    if (out.some((p) => !p.deleted && sameSitting(p, r))) continue;
    out.push(fromRead(r));
  }
  return out;
}

// "Looks right": every read paper counts as checked.
export const confirmRead = (papers) => papers.map((p) => (p.from === 'read' && !p.checked ? { ...p, checked: true } : p));

// Read papers the student has not confirmed yet (the banner shows while there are any).
export const unchecked = (papers) => papers.filter((p) => p.from === 'read' && !p.checked && !p.deleted);

const EDITABLE = ['date', 'time', 'title'];

// Refreshing from STS: STS's papers replace the saved STS papers, except that a field the student
// edited keeps their value, their own room pick, "This is mine" and a delete stay, papers added by hand stay,
// and saved STS papers that STS no longer lists are dropped.
// A fresh paper matches a saved STS paper with the same code and the same STS date and time, else
// a read paper with the same code, date and time (STS's then replaces it), else the first unmatched
// saved STS paper with that code (STS moved the date). Read papers STS doesn't match stay as they are.
export function mergeRefresh(saved, fresh) {
  const pool = (saved || []).filter((p) => p.from !== 'hand' && !p.manual);
  const used = new Set();
  const take = (f) => {
    const sts = (p) => p.from !== 'read';
    let i = pool.findIndex((p, k) => !used.has(k) && sts(p) && p.code === f.code && p.src && p.src.date === f.date && p.src.time === f.time);
    if (i < 0) i = pool.findIndex((p, k) => !used.has(k) && !sts(p) && sameSitting(p, f));
    if (i < 0) i = pool.findIndex((p, k) => !used.has(k) && sts(p) && p.code === f.code);
    if (i < 0) return null;
    used.add(i);
    return pool[i];
  };
  const out = [];
  for (const f of fresh || []) {
    const next = fromApi(f);
    const old = take(f);
    if (old) {
      next.id = old.id;
      next.edited = { ...old.edited };
      for (const k of EDITABLE) if (next.edited[k]) next[k] = old[k];
      if (next.edited.venue) next.venue = old.venue;
      if (old.pick && next.venues.some((v) => v.name === old.pick)) next.pick = old.pick;
      next.mine = !!old.mine;
      next.deleted = !!old.deleted;
    }
    out.push(next);
  }
  pool.forEach((p, k) => { if (p.from === 'read' && !used.has(k)) out.push(p); });
  for (const p of saved || []) if (p.from === 'hand' || p.manual) out.push(p);
  return out;
}

// Apply the student's corrections to a paper; only fields that changed count as edited.
export function editPaper(paper, changes) {
  const next = { ...paper, edited: { ...paper.edited } };
  for (const k of EDITABLE) {
    if (k in changes && changes[k] !== paper[k]) {
      next[k] = changes[k] || null;
      next.edited[k] = true;
    }
  }
  if ('venue' in changes) {
    const same = (paper.venue && changes.venue && paper.venue.place_id === changes.venue.place_id) || (!paper.venue && !changes.venue);
    if (!same) {
      next.venue = changes.venue || null;
      next.edited.venue = !!changes.venue;
    }
  }
  return next;
}

// A paper added by hand.
export function manualPaper({ code = '', title = '', date = null, time = null, venue = null } = {}) {
  return {
    id: newId('m'),
    from: 'hand',
    course: String(code).toUpperCase(),
    code: String(code).toUpperCase(),
    title,
    date: date || null,
    time: time || null,
    venues: [],
    src: null,
    manual: true,
    checked: true,
    edited: {},
    venue,
    pick: null,
    mine: false,
    deleted: false,
  };
}

// ---------------------------------------------------------------- storage

export function emptyStore() {
  return { v: STORE_VERSION, codes: [], index: '', dept: '', level: null, papers: [], issues: { not_found: [], unreachable: [] }, fetchedAt: null };
}

const str = (x) => (typeof x === 'string' ? x : null);

function cleanVenue(v) {
  if (!v || typeof v !== 'object' || typeof v.name !== 'string') return null;
  return { name: v.name, from: str(v.from), to: str(v.to), place_id: str(v.place_id), kind: str(v.kind), note: str(v.note), detail: str(v.detail) };
}

function cleanPaper(p) {
  if (!p || typeof p !== 'object' || typeof p.code !== 'string' || typeof p.id !== 'string') return null;
  const date = DATE_RE.test(p.date || '') ? p.date : null;
  const time = TIME_RE.test(p.time || '') ? p.time : null;
  const edited = {};
  if (p.edited && typeof p.edited === 'object') for (const k of [...EDITABLE, 'venue']) if (p.edited[k] === true) edited[k] = true;
  // Saved before papers had `from`: by hand if manual, else from STS.
  const from = ['sts', 'read', 'hand'].includes(p.from) ? p.from : p.manual === true ? 'hand' : 'sts';
  return {
    id: p.id,
    from,
    course: str(p.course) || p.code,
    code: p.code,
    title: str(p.title) || '',
    date,
    time,
    venues: Array.isArray(p.venues) ? p.venues.map(cleanVenue).filter(Boolean) : [],
    src: p.src && typeof p.src === 'object' ? { date: str(p.src.date), time: str(p.src.time) } : null,
    manual: from === 'hand',
    checked: from !== 'read' || p.checked === true,
    edited,
    venue: p.venue && typeof p.venue === 'object' && typeof p.venue.name === 'string'
      ? { place_id: str(p.venue.place_id), name: p.venue.name, note: str(p.venue.note), detail: str(p.venue.detail) }
      : null,
    pick: str(p.pick),
    mine: p.mine === true,
    deleted: p.deleted === true,
  };
}

// The saved list from storage (localStorage or a stand-in). Missing, broken, old or
// unreadable data, or storage that is off, gives an empty list.
export function loadStore(storage) {
  let raw;
  try {
    raw = JSON.parse(storage.getItem(STORE_KEY));
  } catch {
    return emptyStore();
  }
  if (!raw || typeof raw !== 'object' || raw.v !== STORE_VERSION) return emptyStore();
  const issues = raw.issues && typeof raw.issues === 'object' ? raw.issues : {};
  const strings = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);
  return {
    v: STORE_VERSION,
    codes: strings(raw.codes).slice(0, MAX_CODES),
    index: cleanIndex(raw.index),
    dept: typeof raw.dept === 'string' ? raw.dept : '', // a department's id (departments.js), chosen once (D30)
    level: Number.isInteger(raw.level) && raw.level > 0 ? raw.level : null,
    papers: Array.isArray(raw.papers) ? raw.papers.map(cleanPaper).filter(Boolean) : [],
    issues: { not_found: strings(issues.not_found), unreachable: strings(issues.unreachable) },
    fetchedAt: typeof raw.fetchedAt === 'string' ? raw.fetchedAt : null,
  };
}

// Returns false when it could not be saved (storage off or full).
export function saveStore(storage, store) {
  try {
    storage.setItem(STORE_KEY, JSON.stringify({ ...store, v: STORE_VERSION }));
    return true;
  } catch {
    return false;
  }
}
