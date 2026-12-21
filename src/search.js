// "Where to?" search (mockup 2): search over places.json by name, alias or
// category, with category chips. Owner: agent B.
// Self-initialises on import (contract/decisions.md D1). Picking a place sets
// state.destination to the full place object (D2) and moves to the guide screen.

import { get, set, subscribe, loadPlaces, loadPaths, loadVenueAliases, loadRooms, loadCourseVenues, loadCourses } from './state.js';
import { distance, usableFix } from './geo.js';
import { parseRoomCode, roomDetail } from './room-codes.js';
import { courseCodeOf, placePrefixes, createExamLookup, createCourseTitles, debounce } from './course-core.js';
import { courseCard } from './course-card.js';
import { searchEvent } from './usage-core.js';

const EXAMS_DELAY_MS = 400; // wait for typing to stop before asking /api/exams
const EXAMS_TIMEOUT_MS = 15000;

const MAX_RESULTS = 8;
const WALK_M_PER_MIN = 80;
const SAME_PLACE_M = 300; // same name this close = one place mapped twice (or a stop's two sides)

// User-facing words -> category enum (decisions.md D9, plus the plain enum words).
const CATEGORY_WORDS = {
  hall: 'hall', halls: 'hall', 'hall of residence': 'hall', 'halls of residence': 'hall', hostel: 'hall', hostels: 'hall',
  lecture: 'lecture', lectures: 'lecture', 'lecture theatre': 'lecture', 'lecture theatres': 'lecture',
  'lecture theater': 'lecture', 'lecture theaters': 'lecture', 'lecture hall': 'lecture', 'lecture halls': 'lecture',
  school: 'academic', schools: 'academic', department: 'academic', departments: 'academic', dept: 'academic', faculty: 'academic', college: 'academic',
  library: 'library', libraries: 'library',
  admin: 'admin', administration: 'admin',
  eatery: 'eatery', eateries: 'eatery', food: 'eatery', restaurant: 'eatery', restaurants: 'eatery',
  bank: 'bank', banks: 'bank', atm: 'bank', atms: 'bank',
  health: 'health', hospital: 'health', clinic: 'health',
  transport: 'transport', 'bus stop': 'transport', 'bus stops': 'transport', station: 'transport',
  gate: 'gate', gates: 'gate',
  religious: 'religious', church: 'religious', chapel: 'religious', mosque: 'religious',
  sports: 'sports', sport: 'sports', stadium: 'sports',
  shop: 'shop', shops: 'shop', shopping: 'shop',
  other: 'other',
};

export const CATEGORY_LABEL = {
  hall: 'Hall of residence', lecture: 'Lecture hall', academic: 'School or department', library: 'Library', admin: 'Administration',
  eatery: 'Food', bank: 'Bank', health: 'Health', transport: 'Transport', gate: 'Gate',
  religious: 'Place of worship', sports: 'Sports', shop: 'Shop', other: 'Place',
};

const CHIPS = [
  { label: 'Lecture halls', cat: 'lecture' },
  { label: 'Halls', cat: 'hall' },
  { label: 'Departments', cat: 'academic' },
  { label: 'Banks', cat: 'bank' },
  { label: 'Food', cat: 'eatery' },
];

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function categoriesFor(q) {
  const cats = new Set();
  if (q.length < 3) {
    if (CATEGORY_WORDS[q]) cats.add(CATEGORY_WORDS[q]);
    return cats;
  }
  for (const [word, cat] of Object.entries(CATEGORY_WORDS)) {
    if (word === q || word.startsWith(q)) cats.add(cat);
  }
  return cats;
}

const inCategory = (p, cat) => p.category === cat || (p.tags || []).includes(cat);

// Edits (letters added, dropped, changed or swapped) to turn a into b, or max + 1.
function edits(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], prev2[j - 2] + 1);
    }
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

// How far a misspelt query is from a place's names: every query word must be close to
// the start of a word in one name. Total edits, or Infinity. Short words must be exact,
// because one letter makes a different code (JQB, NNB).
function typoDistance(place, q) {
  let best = Infinity;
  for (const name of [place.name, ...(place.aliases || [])].map(norm)) {
    const words = name.split(' ');
    let total = 0;
    for (const w of q.split(' ')) {
      const max = w.length >= 8 ? 2 : w.length >= 5 ? 1 : 0;
      let d = max + 1;
      for (const n of words) {
        for (const len of [w.length - 1, w.length, w.length + 1]) d = Math.min(d, edits(w, n.slice(0, len), max));
        d = Math.min(d, edits(w, n, max));
      }
      if (d > max) { total = Infinity; break; }
      total += d;
    }
    best = Math.min(best, total);
  }
  return best;
}

// Score one place against the normalised query; 0 = no match.
function score(place, q, cats) {
  const names = [place.name, ...(place.aliases || [])].map(norm);
  let best = 0;
  for (const n of names) {
    if (!n) continue;
    if (n === q) best = Math.max(best, 100);
    else if (n.startsWith(q)) best = Math.max(best, 80);
    else if (n.split(' ').some((w) => w.startsWith(q))) best = Math.max(best, 60);
    else if (n.includes(q)) best = Math.max(best, 40);
  }
  if ([...cats].some((c) => inCategory(place, c))) best = Math.max(best, 30);
  return best;
}

// Keeps the first (nearest, when sorted) of places that share a name within SAME_PLACE_M.
function onePerPlace(list) {
  const kept = new Map(); // normalised name -> places kept
  return list.filter((p) => {
    const k = norm(p.name);
    const same = kept.get(k) || [];
    if (same.some((o) => distance(o, p) < SAME_PLACE_M)) return false;
    kept.set(k, [...same, p]);
    return true;
  });
}

// "near Balme Library" for each place in the list whose name another one shares.
export function nearHints(list, places) {
  const count = new Map();
  for (const p of list) count.set(norm(p.name), (count.get(norm(p.name)) || 0) + 1);
  const hints = new Map();
  for (const p of list) {
    if (count.get(norm(p.name)) < 2) continue;
    let best = null;
    for (const k of places) {
      if (!k.description || norm(k.name) === norm(p.name)) continue;
      const d = distance(p, k);
      if (!best || d < best.d) best = { d, k };
    }
    if (best) hints.set(p.id, `near ${best.k.name}`);
  }
  return hints;
}

// Search by text and/or a category chip. With an origin, ties sort by distance. Only when
// nothing matches the text as typed are misspellings tried.
export function searchPlaces(places, query, { category = null, origin = null } = {}) {
  const q = norm(query);
  if (!q && !category) return [];
  const cats = q ? categoriesFor(q) : new Set();
  const dist = (p) => (origin ? distance(origin, p) : 0);
  const pool = places.filter((p) => !category || inCategory(p, category));
  const ranked = (scoreOf) =>
    onePerPlace(
      pool
        .map((p) => ({ p, s: scoreOf(p), d: dist(p) }))
        .filter((r) => r.s > 0)
        .sort((a, b) => b.s - a.s || a.d - b.d || a.p.name.localeCompare(b.p.name))
        .map((r) => r.p),
    );
  if (!q) return ranked(() => 1);
  const exact = ranked((p) => score(p, q, cats));
  return exact.length ? exact : ranked((p) => Math.max(0, 10 - typoDistance(p, q) + (p.description ? 0.5 : 0))); // key places first
}

export function walkMinutes(m) {
  return Math.max(1, Math.ceil(m / WALK_M_PER_MIN));
}

export function fmtDistance(m) {
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  if (m >= 100) return `${Math.round(m / 10) * 10} m`;
  return `${Math.max(1, Math.round(m))} m`;
}

// Walking metres to each place along the paths, so a row's time matches the guide
// card's: [{ place, metres }]. metresTo(place) gives null when there is no real route,
// and the straight line stands in. byDistance re-sorts by those metres.
export function withWalk(list, origin, metresTo, { byDistance = false } = {}) {
  const rows = list.map((place) => ({ place, metres: metresTo(place) ?? distance(origin, place) }));
  return byDistance ? rows.sort((a, b) => a.metres - b.metres) : rows;
}

// The path router, loaded on its own so search still works without it (D1).
// null while loading; { metresTo: () => () => null } when it could not load.
let walker = null;
const NO_WALKER = { metresTo: () => () => null };
async function loadWalker() {
  try {
    const [core, json] = await Promise.all([import('./route-core.js'), loadPaths()]);
    const graph = core.loadGraphData(json);
    let key = ''; // routes are remembered for one origin
    let known = new Map();
    walker = {
      metresTo(origin) {
        const k = `${origin.lat},${origin.lng}`;
        if (k !== key) {
          key = k;
          known = new Map();
        }
        const leaving = core.placeContaining(places, origin);
        return (p) => {
          if (!known.has(p.id)) {
            const r = core.findRoute(graph, origin, p, { leaving });
            known.set(p.id, r && !r.fallback ? r.lengthM : null);
          }
          return known.get(p.id);
        };
      },
    };
  } catch (err) {
    console.warn('[search] walking paths unavailable, using straight lines:', err?.message ?? err);
    walker = NO_WALKER;
  }
  if (get().screen === 'identify') renderResults();
}

// The list before anything is typed: the places described by hand (nearest first once the
// walking distances are known).
export const mainPlaces = (places) => places.filter((p) => p.description);

// Where distances are measured from: a fix good enough to use or a picked start
// (geo.js usableFix), else the identified place.
function originNow() {
  const s = get();
  if (usableFix(s.user)) return { lat: s.user.lat, lng: s.user.lng };
  if (s.current) return { lat: s.current.lat, lng: s.current.lng };
  return null;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c) node.append(c);
  return node;
}

const ICON = {
  search:
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 16l4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  pin: '<svg viewBox="0 0 30 38" width="18" height="23" aria-hidden="true" focusable="false"><path d="M15 0C6.7 0 0 6.6 0 14.8 0 25.6 15 38 15 38s15-12.4 15-23.2C30 6.6 23.3 0 15 0z" fill="currentColor"/><circle cx="15" cy="14.5" r="5.2" fill="#fff"/></svg>',
  chevron:
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M9.5 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

// One line icon per kind of place.
const PLACE_ICON = {
  library: '<path d="M4 5c3-1 6-1 8 1 2-2 5-2 8-1v13c-3-1-6-1-8 1-2-2-5-2-8-1zM12 6v13"/>',
  lecture: '<path d="M3 10l9-4 9 4-9 4zM7 12v4c3 2 7 2 10 0v-4"/>',
  admin: '<path d="M4 20h16M6 20v-9M10 20v-9M14 20v-9M18 20v-9M4 11l8-6 8 6z"/>',
  eatery: '<path d="M7 4v16M4.5 4v4a2.5 2.5 0 005 0V4M17 20v-7c-3 0-3-9 0-9z"/>',
  bank: '<path d="M3 7h18v10H3z"/><circle cx="12" cy="12" r="2.2"/>',
  health: '<path d="M4 6h16v13H4zM12 9.5v6M9 12.5h6"/>',
  transport: '<path d="M5 5h14v12H5zM5 12h14M8 17v2M16 17v2"/>',
  gate: '<path d="M5 20V5M19 20V5M5 8h14M5 14h14M12 8v6"/>',
  hall: '<path d="M3 18V7M3 14h18v4M21 14a4 4 0 00-4-4h-7v4"/>',
  sports: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16M4 12h16"/>',
  shop: '<path d="M5 8h14l-1 12H6zM9 8a3 3 0 016 0"/>',
  other: '<path d="M5 20V9.5L12 5l7 4.5V20zM10 20v-5h4v5"/>',
};
PLACE_ICON.academic = PLACE_ICON.lecture;
const placeIcon = (cat) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${PLACE_ICON[cat] || PLACE_ICON.other}</svg>`;

// ---------------------------------------------------------------- UI

const root = typeof document !== 'undefined' ? document.getElementById('search') : null;
let places = [];
let input;
let listEl;
let headEl;
let statusEl;
let chipEls = [];
let category = null;
let results = [];
let lastOrigin = null;
const REDRAW_M = 50;
let venueRules = []; // building spellings, for room codes ("JQB 19"); empty until loaded
let rooms = {}; //      data/rooms.json (#35); empty until the room lists exist
let roomHit = null; //  the room code the query is, if it is one: { place, room }
let courseEl; //         the course result (#37), above the list
let prefixes = new Set(); // short place names ("JQB"): with a number they are rooms, not courses
let courseVenuesData = {}; // data/course-venues.json; empty until the team's table exists
const examResults = new Map(); // code -> /api/exams result, for this session
const courseTitles = createCourseTitles(() => loadCourses()); // courses.json, on the first code typed
const examLookup = createExamLookup((url) =>
  fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(EXAMS_TIMEOUT_MS) })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`exams ${r.status}`)))));

const currentCode = () => (input && !category ? courseCodeOf(input.value, prefixes) : null);

// The room in a venue name, when it is in this place ("JONES QUARTEY BUILDING (ROOM 9)").
function roomFor(name, placeId) {
  const r = parseRoomCode(name, venueRules, rooms, places);
  return r && r.place_id === placeId ? r : null;
}

function drawCourse(code, result, note = '') {
  courseEl.replaceChildren(courseCard({
    code, title: courseTitles.title(code), places, venuesData: courseVenuesData, result, now: Date.now(), note,
    go: (place, room) => choose(place, room, true),
    roomFor,
    retry: () => { drawCourse(code, null); fetchExams(code); },
  }));
  courseEl.hidden = false;
}

function fetchExams(code) {
  examLookup.get(code).then((r) => {
    if (!r.error) examResults.set(code, r);
    if (currentCode() === code) drawCourse(code, r);
  });
}
const fetchExamsSoon = debounce((code) => { if (currentCode() === code) fetchExams(code); }, EXAMS_DELAY_MS);

// The course result for the query, or nothing. Returns the code, if the query is one.
function renderCourse() {
  const code = norm(input.value) ? currentCode() : null;
  if (!code) {
    courseEl.replaceChildren();
    courseEl.hidden = true;
    return null;
  }
  const done = examResults.get(code) || null;
  drawCourse(code, done);
  if (!courseTitles.loaded()) {
    courseTitles.load().then((ok) => {
      const now = currentCode();
      if (ok && now && courseTitles.title(now)) drawCourse(now, examResults.get(now) || null);
    });
  }
  if (!done) (examLookup.has(code) ? fetchExams : fetchExamsSoon)(code);
  return code;
}

// "JQB 19" -> { place, room } when the query is a room code in a building we know.
export function roomResult(query, places_, rules, rooms_) {
  const r = parseRoomCode(query, rules, rooms_, places_);
  const place = r && places_.find((p) => p.id === r.place_id);
  return place ? { place, room: r } : null;
}

// A room result row: the building first, the room under it.
function roomRow({ place, room }, metres) {
  const detail = roomDetail(room);
  return el(
    'li',
    {},
    el(
      'button',
      { type: 'button', class: 'place-row place-row-room', onclick: () => choose(place, room), 'aria-label': `${place.name}, ${detail}. Take me there` },
      el('span', { class: 'icon-tile', html: placeIcon(place.category) }),
      el(
        'span',
        { class: 'place-row-text' },
        el('span', { class: 'place-row-name', text: place.name }),
        el('span', { class: 'place-row-room-detail', text: detail }),
      ),
      metres === null
        ? el('span', { class: 'place-row-chev', html: ICON.chevron })
        : el('span', { class: 'place-row-walk' }, el('span', { class: 'place-row-min', text: `${walkMinutes(metres)} min` }), el('span', { class: 'visually-hidden', text: ' walk' })),
    ),
  );
}

function renderStatus(message, kind = 'info', retry) {
  statusEl.replaceChildren();
  statusEl.hidden = !message;
  statusEl.className = `status status-${kind}`;
  if (!message) return;
  if (kind === 'loading') statusEl.append(el('span', { class: 'spinner', 'aria-hidden': 'true' }));
  statusEl.append(el('span', { text: message }));
  if (retry) {
    statusEl.append(
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'pill-btn', onclick: retry, text: 'Try again' })),
    );
  }
}

function renderResults() {
  const q = input.value;
  listEl.replaceChildren();
  headEl.hidden = true;
  if (!places.length) return; // still loading or failed; status says so
  const main = !norm(q) && !category;
  const origin = originNow();
  const course = renderCourse(); // "DCIT 323": a course, not a room
  roomHit = main || category || course ? null : roomResult(q, places, venueRules, rooms);
  const all = main ? mainPlaces(places) : searchPlaces(places, q, { category, origin });
  // While the paths load, rows show no distance rather than one about to change.
  const shown = main ? all : all.slice(0, MAX_RESULTS);
  const rows =
    origin && walker
      ? withWalk(shown, origin, walker.metresTo(origin), { byDistance: !norm(q) })
      : shown.map((place) => ({ place, metres: null }));
  results = rows.map((r) => r.place);
  if (roomHit) {
    // The building first, with the room: "JQB · Room 19 (floor not known yet)".
    const metres = origin && walker ? walker.metresTo(origin)(roomHit.place) ?? distance(origin, roomHit.place) : null;
    listEl.append(roomRow(roomHit, metres));
    renderStatus('');
    headEl.hidden = true;
    listEl.hidden = false;
    rows.filter((r) => r.place.id !== roomHit.place.id).forEach(({ place: p, metres: m }) => listEl.append(placeRow(p, m, hintsFor(p))));
    return;
  }
  if (!results.length && course) {
    listEl.hidden = true;
    renderStatus('');
    return;
  }
  if (!results.length) {
    listEl.hidden = true;
    const what = norm(q) ? `“${q.trim()}”` : 'that category';
    renderStatus(`No place matches ${what}. Try another name, a nickname like “JQB”, or a type like “halls” or “banks”.`, 'info');
    return;
  }
  headEl.hidden = !main;
  headEl.textContent = rows[0].metres === null ? 'Main places' : 'Main places near you';
  renderStatus(shown.length < all.length ? `Showing the ${MAX_RESULTS} best of ${all.length}. Type more to narrow it down.` : '');
  const hints = nearHints(results, places);
  rows.forEach(({ place: p, metres }) => listEl.append(placeRow(p, metres, hints.get(p.id))));
  listEl.hidden = false;
}

function hintsFor(p) {
  return nearHints(results, places).get(p.id);
}

function placeRow(p, metres, hint) {
  const sub = hint || CATEGORY_LABEL[category || p.category] || 'Place';
  return el(
        'li',
        {},
        el(
          'button',
          { type: 'button', class: 'place-row', onclick: () => choose(p) },
          el('span', { class: 'icon-tile', html: placeIcon(p.category) }),
          el(
            'span',
            { class: 'place-row-text' },
            el('span', { class: 'place-row-name', text: p.name }),
            el('span', { class: 'place-row-sub', text: sub }),
          ),
          metres === null
            ? el('span', { class: 'place-row-chev', html: ICON.chevron })
            : el(
                'span',
                { class: 'place-row-walk' },
                el('span', { class: 'place-row-min', text: `${walkMinutes(metres)} min` }),
                el('span', { class: 'visually-hidden', text: ' walk, ' }),
                el('span', { class: 'place-row-sub', text: fmtDistance(metres) }),
              ),
        ),
      );
}

// room: a room code's room in this building (D27). It rides along on the destination so
// the guide's last step and the look-for card can say where the room is.
function choose(place, room = null, course = false) {
  const kind = searchEvent({ query: input.value, place, room: !!room, course });
  if (kind) window.dispatchEvent(new CustomEvent('wayfinder:search', { detail: kind })); // counted by usage.js
  input.value = '';
  category = null;
  renderChips();
  renderResults();
  input.blur();
  set({ destination: room ? { ...place, room } : place, screen: 'guide' });
}

function renderChips() {
  for (const { node, cat } of chipEls) {
    const on = category === cat;
    node.classList.toggle('chip-on', on);
    node.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

async function load() {
  renderStatus('Loading campus places…', 'loading');
  try {
    places = await loadPlaces();
    if (!Array.isArray(places)) throw new Error('bad places');
    prefixes = placePrefixes(places);
    renderStatus('');
    renderResults();
  } catch {
    places = [];
    renderStatus(
      navigator.onLine === false
        ? 'No internet connection, so the list of places could not load. Reconnect and try again.'
        : 'The list of campus places could not load. Please try again.',
      'error',
      load,
    );
  }
}

function init() {
  if (!root) return;
  const inputId = 'search-input';
  input = el('input', {
    id: inputId,
    type: 'search',
    class: 'search-input',
    placeholder: 'Where to?',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
    'aria-controls': 'search-results',
  });
  input.addEventListener('input', renderResults);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && roomHit) {
      e.preventDefault();
      choose(roomHit.place, roomHit.room);
    } else if (e.key === 'Enter' && results.length && (norm(input.value) || category)) {
      e.preventDefault();
      choose(results[0]);
    } else if (e.key === 'Escape') {
      input.value = '';
      renderResults();
    }
  });
  // Make room for the results above the phone's keyboard.
  input.addEventListener('focus', () => setTimeout(() => (document.getElementById('start') || root).scrollIntoView({ block: 'start', behavior: 'smooth' }), 50));
  const field = el('div', { class: 'search-field' }, el('span', { class: 'search-pin', html: ICON.pin }), input, el('span', { class: 'search-icon', html: ICON.search }));

  const chipRow = el('div', { class: 'chip-row', role: 'group', 'aria-label': 'Filter by type' });
  chipEls = CHIPS.map(({ label, cat }) => {
    const node = el('button', {
      type: 'button',
      class: 'chip',
      text: label,
      'aria-pressed': 'false',
      onclick: () => {
        category = category === cat ? null : cat;
        renderChips();
        renderResults();
      },
    });
    chipRow.append(node);
    return { node, cat };
  });

  listEl = el('ul', { id: 'search-results', class: 'place-list', hidden: true, 'aria-label': 'Matching places' });
  headEl = el('h2', { class: 'list-head', hidden: true });
  statusEl = el('div', { class: 'status', role: 'status', hidden: true });
  courseEl = el('section', { class: 'course-result', hidden: true, 'aria-live': 'polite', 'aria-label': 'Course' });
  root.replaceChildren(
    el('label', { for: inputId, class: 'visually-hidden', text: 'Where to? Search for a building, e.g. JQB' }),
    field,
    chipRow,
    courseEl,
    statusEl,
    headEl,
    listEl,
  );
  // Distances depend on where the user is; refresh when that becomes known.
  subscribe((_s, patch) => {
    if ('screen' in patch && get().screen === 'capture' && (input.value || category)) {
      // Starting over from the camera: drop the old query and chip.
      input.value = '';
      category = null;
      renderChips();
    }
    if (get().screen !== 'identify') return;
    // Redraw for a new starting point, not for every GPS jitter: that would move the
    // rows under the student's finger.
    const o = originNow();
    const moved = !o !== !lastOrigin || (o && lastOrigin && distance(o, lastOrigin) > REDRAW_M);
    if (moved || 'screen' in patch || 'current' in patch) {
      lastOrigin = o;
      renderResults();
    }
  });
  load();
  loadWalker();
  // Room codes work once these are here; plain search doesn't wait for them.
  loadVenueAliases().then((j) => { venueRules = Array.isArray(j.rules) ? j.rules : []; if (input.value) renderResults(); }).catch(() => {});
  loadRooms().then((j) => { rooms = j && typeof j === 'object' ? j : {}; if (input.value) renderResults(); }).catch(() => {});
  loadCourseVenues().then((j) => { courseVenuesData = j && typeof j === 'object' ? j : {}; if (input.value) renderResults(); }).catch(() => {});
}

if (typeof document !== 'undefined') init();
