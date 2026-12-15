// "Where to?" search (mockup 2): search over places.json by name, alias or
// category, with category chips. Owner: agent B.
// Self-initialises on import (contract/decisions.md D1). Picking a place sets
// state.destination to the full place object (D2) and moves to the guide screen.

import { get, set, subscribe, loadPlaces, loadPaths } from './state.js';
import { distance } from './geo.js';

const MAX_RESULTS = 8;
const WALK_M_PER_MIN = 80;

// User-facing words -> category enum (decisions.md D9, plus the plain enum words).
const CATEGORY_WORDS = {
  hall: 'hall', halls: 'hall', 'hall of residence': 'hall', 'halls of residence': 'hall', hostel: 'hall', hostels: 'hall',
  lecture: 'lecture', lectures: 'lecture', 'lecture theatre': 'lecture', 'lecture theatres': 'lecture',
  'lecture theater': 'lecture', 'lecture theaters': 'lecture', 'lecture hall': 'lecture', 'lecture halls': 'lecture',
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
  hall: 'Hall of residence', lecture: 'Lecture hall', library: 'Library', admin: 'Administration',
  eatery: 'Food', bank: 'Bank', health: 'Health', transport: 'Transport', gate: 'Gate',
  religious: 'Place of worship', sports: 'Sports', shop: 'Shop', other: 'Place',
};

const CHIPS = [
  { label: 'Lecture halls', cat: 'lecture' },
  { label: 'Halls', cat: 'hall' },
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
  if (cats.has(place.category)) best = Math.max(best, 30);
  return best;
}

// Search by text and/or a category chip. With an origin, ties sort by distance.
export function searchPlaces(places, query, { category = null, origin = null } = {}) {
  const q = norm(query);
  if (!q && !category) return [];
  const cats = q ? categoriesFor(q) : new Set();
  const dist = (p) => (origin ? distance(origin, p) : 0);
  return places
    .filter((p) => !category || p.category === category)
    .map((p) => ({ p, s: q ? score(p, q, cats) : 1, d: dist(p) }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || a.d - b.d || a.p.name.localeCompare(b.p.name))
    .map((r) => r.p);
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

// Where distances are measured from: the GPS fix, else the identified place.
function originNow() {
  const s = get();
  const u = s.user || {};
  if (typeof u.lat === 'number' && typeof u.lng === 'number') return { lat: u.lat, lng: u.lng };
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
  building:
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M5 20V9.5L12 5l7 4.5V20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M10 20v-5h4v5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  chevron:
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M9.5 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

// ---------------------------------------------------------------- UI

const root = typeof document !== 'undefined' ? document.getElementById('search') : null;
let places = [];
let input;
let listEl;
let statusEl;
let chipEls = [];
let category = null;
let results = [];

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
  if (!norm(q) && !category) {
    listEl.hidden = true;
    if (places.length) renderStatus('');
    return;
  }
  if (!places.length) return; // still loading or failed; status says so
  const origin = originNow();
  const all = searchPlaces(places, q, { category, origin });
  // While the paths load, rows show no distance rather than one about to change.
  const shown = all.slice(0, MAX_RESULTS);
  const rows =
    origin && walker
      ? withWalk(shown, origin, walker.metresTo(origin), { byDistance: !norm(q) })
      : shown.map((place) => ({ place, metres: null }));
  results = rows.map((r) => r.place);
  if (!results.length) {
    listEl.hidden = true;
    const what = norm(q) ? `“${q.trim()}”` : 'that category';
    renderStatus(`No place matches ${what}. Try another name, a nickname like “JQB”, or a type like “halls” or “banks”.`, 'info');
    return;
  }
  renderStatus(all.length > MAX_RESULTS ? `Showing the ${MAX_RESULTS} best of ${all.length}. Type more to narrow it down.` : '');
  rows.forEach(({ place: p, metres }, i) => {
    const parts = [CATEGORY_LABEL[p.category] || 'Place'];
    if (metres !== null) parts.push(fmtDistance(metres), `${walkMinutes(metres)} min walk`);
    listEl.append(
      el(
        'li',
        {},
        el(
          'button',
          { type: 'button', class: 'place-row', onclick: () => choose(p) },
          el('span', { class: `icon-tile${i === 0 ? ' icon-tile-accent' : ''}`, html: ICON.building }),
          el(
            'span',
            { class: 'place-row-text' },
            el('span', { class: 'place-row-name', text: p.name }),
            el('span', { class: 'place-row-sub', text: parts.join(' · ') }),
          ),
          el('span', { class: 'place-row-chev', html: ICON.chevron }),
        ),
      ),
    );
  });
  listEl.hidden = false;
}

function choose(place) {
  input.value = '';
  category = null;
  renderChips();
  renderResults();
  input.blur();
  set({ destination: place, screen: 'guide' });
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
    placeholder: 'Search a building, e.g. JQB',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
    'aria-controls': 'search-results',
  });
  input.addEventListener('input', renderResults);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && results.length && (norm(input.value) || category)) {
      e.preventDefault();
      choose(results[0]);
    } else if (e.key === 'Escape') {
      input.value = '';
      renderResults();
    }
  });
  const field = el('div', { class: 'search-field' }, el('span', { class: 'search-icon', html: ICON.search }), input);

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
  statusEl = el('div', { class: 'status', role: 'status', hidden: true });
  root.replaceChildren(
    el('label', { for: inputId, class: 'h-where', text: 'Where to?' }),
    field,
    chipRow,
    statusEl,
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
    if (('current' in patch || 'screen' in patch) && get().screen === 'identify') renderResults();
  });
  load();
  loadWalker();
}

if (typeof document !== 'undefined') init();
