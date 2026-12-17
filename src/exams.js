// "My exams" (#38, decisions.md D24): the student's exam papers with date, time and venue,
// one tap to walk there, and hand corrections. Self-initialises on import (D1).
// Owns #exams-card (on the home sheet) and #exams (screen 'exams'). It may set
// state.screen to 'exams', back to 'identify', and with "Take me there" to 'guide'.
// Privacy: the index number is saved on this phone only. Requests carry course codes only,
// except "Paste or upload your timetable", which sends what the student pastes or picks to
// /api/exams-read to be read once; it is not kept there or here.
// Exam reminders (#40, D25) live in src/reminders.js; this screen shows their section.

import { get, set, subscribe, loadPlaces } from './state.js';
import { searchPlaces } from './search.js';
import {
  loadStore, saveStore, examsUrl, cleanIndex, mergeRefresh, editPaper, manualPaper,
  addRead, confirmRead, unchecked, chosenVenue, sortPapers, nextPaper, isPast, sittingFor, isFolded, fmtDate, fmtTime, relDay, MAX_CODES, paperHeading,
} from './exams-core.js';
import { addPicks, codesTyped } from './course-pick-core.js';
import { coursePicker } from './course-picker.js';
import { prepareTimetable, UploadError } from './timetable-upload.js';
import { initReminders, renderReminders, papersChanged, leaveFor, reminderNote } from './reminders.js';

const FETCH_TIMEOUT_MS = 15000;
const READ_TIMEOUT_MS = 90000; // the server gives up at 60 s (Claude at 50 s); the upload can be slow on top
const MAX_TEXT = 20000;

const cardRoot = typeof document !== 'undefined' ? document.getElementById('exams-card') : null;
const root = typeof document !== 'undefined' ? document.getElementById('exams') : null;

// localStorage itself can throw (blocked site data); exams-core copes with undefined.
function storage() {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

let store = loadStore(storage());
const ui = {
  loading: false,
  error: null, //            { message, retry: bool }
  note: null, //             one-line message, e.g. after a delete
  undo: null, //             paper id that "Undo" restores
  setupOpen: false,
  pick: null, //             { picks, query, index } in the open setup card, not sent yet
  editing: null, //          paper id, or 'new'
  draft: null, //            prefill for a new paper
  rooms: new Set(), //       paper ids showing every room
  openFolds: new Set(), //   "course|label" folds the student opened
  setupError: '',
  reading: false, //         reading a pasted or uploaded timetable
  readOpen: null, //         "Paste or upload" panel open (null: open while the list is empty)
  readText: '', //           the pasted text, kept only until it is read
  readError: '',
};

function persist() {
  if (!saveStore(storage(), store)) ui.note = 'This phone isn’t saving data for this site, so your papers will be gone next time.';
  papersChanged(); // reminders follow the list and the index number
}

// ---------------------------------------------------------------- DOM helpers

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
const btn = (text, onclick, cls = 'pill-btn', attrs = {}) => el('button', { type: 'button', class: cls, onclick, text, ...attrs });
const svg = (d, size = 20) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  cal: svg('<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  chevron: svg('<path d="M9.5 6l6 6-6 6"/>'),
  pin: svg('<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0113 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>', 18),
  walk: svg('<circle cx="13" cy="4.5" r="1.8"/><path d="M9 21l2.5-6.5L14 16v5M10 9.5l3-2 3 4 3 1M11.5 14.5l1-5"/>'),
  refresh: svg('<path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7"/>', 18),
};

const now = () => Date.now();
const visible = () => store.papers.filter((p) => !p.deleted);
const byId = (id) => store.papers.find((p) => p.id === id);

function whenText(p) {
  const parts = [fmtDate(p.date), fmtTime(p.time)].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Date and time not set';
}

// ---------------------------------------------------------------- home card

function renderCard() {
  if (!cardRoot) return;
  const next = nextPaper(store.papers, now(), store.index); // not another batch's paper or a resit
  const any = visible().length > 0;
  let sub;
  let sub2 = null;
  if (next) {
    sub = `${next.code} · ${whenText(next)}`;
    const { venue } = chosenVenue(next, store.index);
    sub2 = [relDay(next.date, now()), venue && venue.name].filter(Boolean).join(' · ');
  } else {
    sub = any ? 'No more papers coming up' : 'Add your exam papers';
  }
  cardRoot.replaceChildren(
    el(
      'button',
      { type: 'button', class: 'exc-btn', onclick: open, 'aria-label': `My exams. ${sub}${sub2 ? `, ${sub2}` : ''}` },
      el('span', { class: 'icon-tile exc-icon', html: ICON.cal }),
      el(
        'span',
        { class: 'exc-text' },
        el('span', { class: 'exc-title', text: 'My exams' }),
        el('span', { class: 'exc-sub', text: sub }),
        sub2 ? el('span', { class: 'exc-sub2', text: sub2 }) : null,
      ),
      el('span', { class: 'exc-chev', html: ICON.chevron }),
    ),
  );
}

function open() {
  ui.setupOpen = store.codes.length === 0 && visible().length === 0;
  set({ screen: 'exams' });
  render();
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- fetching

async function refresh() {
  const codes = store.codes;
  if (!codes.length || ui.loading) return;
  ui.loading = true;
  ui.error = null;
  ui.note = null;
  render();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // Course codes only: the index number stays on the phone.
    const r = await fetch(examsUrl(codes), { headers: { Accept: 'application/json' }, signal: controller.signal });
    const body = await r.json().catch(() => null);
    if (!r.ok || !body || !Array.isArray(body.papers)) {
      ui.error = r.status === 400 && body && body.error ? { message: body.error.message, retry: false } : { message: null, retry: true };
      return;
    }
    store.papers = mergeRefresh(store.papers, body.papers);
    store.issues = { not_found: body.not_found || [], unreachable: body.unreachable || [] };
    store.fetchedAt = body.fetched_at || new Date().toISOString();
    closeSetup();
    persist();
  } catch {
    ui.error = { message: null, retry: true };
  } finally {
    clearTimeout(timer);
    ui.loading = false;
    render();
    renderCard();
  }
}

// Read papers from the student's own timetable (pasted text, or a picture / PDF).
async function readTimetable(payload) {
  if (ui.reading) return;
  ui.reading = true;
  ui.readError = '';
  ui.note = null;
  ui.undo = null;
  render();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
  try {
    const r = await fetch('/api/exams-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const body = await r.json().catch(() => null);
    if (!r.ok || !body || !Array.isArray(body.papers)) {
      ui.readError = (r.status === 413 || r.status === 400) && body && body.error
        ? body.error.message
        : 'We couldn’t read your timetable. Try a clearer screenshot, paste the text, or add your papers by hand.';
      return;
    }
    const skipped = body.skipped ? ` ${body.skipped} more couldn’t be read: add ${body.skipped === 1 ? 'it' : 'them'} by hand.` : '';
    if (!body.papers.length) {
      ui.readError = `No exam papers found. Check it shows your exam schedule, or add your papers by hand.${skipped}`;
      return;
    }
    const before = store.papers.length;
    store.papers = addRead(store.papers, body.papers);
    const added = store.papers.length - before;
    const found = body.papers.length;
    const dup = found - added;
    ui.note = `Found ${found} paper${found === 1 ? '' : 's'}${dup ? ` (${dup} already on your list)` : ''}.${skipped}`;
    ui.readText = '';
    ui.readOpen = false;
    closeSetup();
    persist();
  } catch {
    ui.readError = 'Reading your timetable took too long or the connection dropped. Try again.';
  } finally {
    clearTimeout(timer);
    ui.reading = false;
    render();
    renderCard();
    // Show the outcome: the error under the panel, or the "check each paper" banner.
    root.querySelector(ui.readError ? '.ex-read .ex-error' : '.ex-read-banner')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

async function readFile(file) {
  ui.readError = '';
  let payload;
  try {
    payload = await prepareTimetable(file);
  } catch (err) {
    ui.readError = err instanceof UploadError ? err.message : 'That file couldn’t be opened. Try a screenshot instead.';
    render();
    return;
  }
  readTimetable(payload);
}

// ---------------------------------------------------------------- actions

function update(id, fn) {
  store.papers = store.papers.map((p) => (p.id === id ? fn(p) : p));
  persist();
  render();
  renderCard();
}

async function takeMeThere(venue) {
  try {
    const places = await loadPlaces();
    const place = places.find((p) => p.id === venue.place_id);
    if (!place) throw new Error('unknown place');
    set({ destination: place, screen: 'guide' });
  } catch {
    ui.note = `Couldn’t open the map for ${venue.name}. Check your connection and try again.`;
    render();
  }
}

function remove(id) {
  const p = byId(id);
  // A hand-added paper goes for good after the undo; an STS paper stays hidden so a refresh
  // doesn't bring it back.
  update(id, (x) => ({ ...x, deleted: true }));
  ui.note = `Deleted ${p ? p.code : 'the paper'}.`;
  ui.undo = id;
  render();
}

function undoDelete() {
  const id = ui.undo;
  ui.undo = null;
  ui.note = null;
  if (id) update(id, (x) => ({ ...x, deleted: false }));
}

function startAdd(prefill = {}) {
  ui.editing = 'new';
  ui.draft = prefill;
  render();
  const first = root.querySelector('.ex-form input');
  if (first) first.focus();
}

// ---------------------------------------------------------------- the screen

function closeSetup() {
  ui.setupOpen = false;
  ui.setupError = '';
  ui.pick = null;
}

function renderSetup() {
  const summary = (store.codes.length > 0 || visible().length > 0) && !ui.setupOpen;
  if (summary) {
    return el(
      'div',
      { class: 'ex-setup ex-setup-closed' },
      el(
        'div',
        { class: 'ex-setup-text' },
        el('span', { class: 'ex-setup-codes', text: store.codes.join(', ') || 'No courses yet' }),
        el('span', { class: 'ex-setup-index', text: store.index ? `Index number ends ${store.index.slice(-4)} · saved on this phone only` : 'No index number: you pick your room' }),
      ),
      btn('Change', () => { ui.setupOpen = true; render(); }, 'link-btn', { 'aria-label': 'Change your courses or index number' }),
    );
  }
  if (!ui.pick) ui.pick = { picks: [...store.codes], query: '', index: store.index };
  const draft = ui.pick;
  const indexInput = el('input', {
    id: 'ex-index', class: 'ex-input', type: 'text', inputmode: 'numeric', value: draft.index, placeholder: 'e.g. 10980665',
    autocomplete: 'off', 'aria-describedby': 'ex-index-hint', oninput: () => { draft.index = indexInput.value; },
  });
  const form = el(
    'form',
    {
      class: 'ex-setup',
      onsubmit: (e) => {
        e.preventDefault();
        // Codes typed but not added yet count too.
        const { picks: codes, full } = addPicks(draft.picks, codesTyped(draft.query));
        const rawIndex = draft.index.trim();
        const index = cleanIndex(rawIndex);
        if (full) ui.setupError = `Up to ${MAX_CODES} courses at a time.`;
        else if (!codes.length) ui.setupError = 'Tick a course, or type its code.';
        else if (rawIndex && !index) ui.setupError = 'An index number is 8 digits, like 10980665.';
        else ui.setupError = '';
        if (ui.setupError) {
          render();
          root.querySelector(full || !codes.length ? '#ex-codes' : '#ex-index').focus();
          return;
        }
        draft.picks = codes;
        draft.query = '';
        // Saved before asking STS, so the choices survive when it can't be reached.
        store.codes = codes;
        store.index = index;
        persist();
        refresh();
      },
    },
    el('label', { for: 'ex-index', class: 'ex-label', text: 'Index number (optional)' }),
    indexInput,
    el('p', { id: 'ex-index-hint', class: 'ex-hint', text: 'Stays on this phone and is never sent anywhere. It picks your room when a paper has several.' }),
    coursePicker({
      el, btn, draft, subject: store.subject, level: store.level, active: get().screen === 'exams',
      onSubject: (s) => { Object.assign(store, s); saveStore(storage(), store); },
      byHand: (title) => startAdd({ title }),
    }),
    ui.setupError ? el('p', { class: 'ex-error', role: 'alert', text: ui.setupError }) : null,
    el('button', { type: 'submit', class: 'ex-primary', text: 'Get my exam times', disabled: ui.loading }),
    store.codes.length || visible().length ? btn('Cancel', () => { closeSetup(); render(); }, 'link-btn ex-cancel') : null,
  );
  return form;
}

function renderStatus() {
  const box = el('div', { class: 'ex-status', role: 'status', 'aria-live': 'polite' });
  if (ui.loading) {
    box.append(el('div', { class: 'status' }, el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('span', { text: 'Getting your exam times from the UG timetable…' })));
  }
  if (ui.reading) {
    box.append(el('div', { class: 'status' }, el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('span', { text: 'Reading your timetable… this can take up to a minute.' })));
  }
  if (ui.error) {
    const msg = ui.error.message || 'Couldn’t reach the UG timetable. Try again, or add your papers by hand.';
    box.append(
      el(
        'div',
        { class: 'status status-error' },
        el('span', { text: msg }),
        el(
          'div',
          { class: 'actions' },
          ui.error.retry ? btn('Try again', () => refresh()) : null,
          btn('Add a paper by hand', () => startAdd()),
        ),
      ),
    );
  }
  if (ui.note) {
    box.append(
      el('div', { class: 'status' }, el('span', { text: ui.note }), ui.undo ? el('div', { class: 'actions' }, btn('Undo', undoDelete)) : null),
    );
  }
  return box;
}

function openRead(focus = '#ex-read-text') {
  ui.readOpen = true;
  render();
  root.querySelector(focus)?.focus();
}

// "Paste or upload your timetable": a text area and a file picker (picture or PDF).
function renderRead() {
  const open = ui.readOpen === null ? visible().length === 0 : ui.readOpen;
  const text = el('textarea', {
    id: 'ex-read-text', class: 'ex-input ex-textarea', rows: '5', maxlength: String(MAX_TEXT), disabled: ui.reading,
    placeholder: 'Paste your exam schedule here', spellcheck: 'false', 'aria-describedby': 'ex-read-hint',
  });
  text.value = ui.readText;
  text.addEventListener('input', () => { ui.readText = text.value; });
  const fileInput = el('input', {
    id: 'ex-read-file', class: 'ex-file', type: 'file', accept: 'image/*,application/pdf,.pdf', disabled: ui.reading,
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) readFile(file);
  });
  const panel = el(
    'details',
    { class: 'ex-read', open },
    el('summary', { class: 'ex-read-sum', text: 'Paste or upload your timetable' }),
    el('p', { id: 'ex-read-hint', class: 'ex-hint', text: 'Copy your exam schedule from the UG timetable site and paste it, or upload a screenshot or PDF. We read the papers from it and don’t keep it.' }),
    el('label', { for: 'ex-read-text', class: 'ex-label', text: 'Paste your timetable' }),
    text,
    el('button', {
      type: 'button', class: 'ex-primary', text: 'Read pasted text', disabled: ui.reading,
      onclick: () => {
        const t = ui.readText.trim();
        if (!t) { ui.readError = 'Paste your exam schedule first.'; render(); root.querySelector('#ex-read-text')?.focus(); return; }
        readTimetable({ text: t });
      },
    }),
    el('p', { class: 'ex-or', text: 'or' }),
    el('label', { for: 'ex-read-file', class: `ex-upload${ui.reading ? ' is-disabled' : ''}` }, el('span', { text: 'Upload a screenshot or PDF' })),
    fileInput,
    ui.readError ? el('p', { class: 'ex-error', role: 'alert', text: ui.readError }) : null,
  );
  panel.addEventListener('toggle', () => { ui.readOpen = panel.open; });
  return panel;
}

// Papers read from the student's timetable stay flagged until they say they look right.
function renderReadBanner() {
  const n = unchecked(store.papers).length;
  if (!n) return null;
  return el(
    'div',
    { class: 'ex-read-banner', role: 'status' },
    el('span', { text: `Read from your timetable: check each paper (${n}).` }),
    btn('Looks right', () => {
      store.papers = confirmRead(store.papers);
      persist();
      render();
      renderCard();
    }, 'pill-btn pill-yes'),
  );
}

const unreachable = (code) => store.issues.unreachable.includes(code);

function renderIssues() {
  const list = [
    ...store.issues.not_found.map((code) => ({ code, text: `${code} isn’t on the UG timetable.` })),
    ...store.issues.unreachable.map((code) => ({ code, text: `${code}: the UG timetable can’t show this batch.` })),
  ];
  if (!list.length) return null;
  return el(
    'ul',
    { class: 'ex-issues', 'aria-label': 'Papers to add by hand' },
    ...list.map(({ code, text }) =>
      el(
        'li',
        { class: 'ex-issue' },
        el('span', { text }),
        unreachable(code) ? btn('Upload your timetable', () => openRead('#ex-read-text'), 'link-btn', { 'aria-label': `Read ${code} from your timetable` }) : null,
        btn('Add this paper by hand', () => startAdd({ code: code.split(/[\s-]/)[0] }), 'link-btn', { 'aria-label': `Add ${code} by hand` }),
      ),
    ),
  );
}

function venueBlock(p) {
  const { venue, how } = chosenVenue(p, store.index);
  const wrap = el('div', { class: 'ex-venue-wrap' });
  const showAll = ui.rooms.has(p.id) || (!venue && p.venues.length > 1);
  if (venue) {
    const how_ = {
      edited: 'Set by you',
      picked: 'Your room, picked by you',
      index: 'Your room, from your index number',
      only: null,
    }[how];
    wrap.append(
      el(
        'div',
        { class: 'ex-venue' },
        el('span', { class: 'ex-venue-icon', html: ICON.pin }),
        el(
          'span',
          { class: 'ex-venue-text' },
          el('span', { class: 'ex-venue-name', text: venue.name }),
          venue.detail ? el('span', { class: 'ex-venue-detail', text: venue.detail }) : null,
          venue.place_id && venue.note ? el('span', { class: 'ex-venue-note', text: venue.note }) : null,
          how_ ? el('span', { class: 'ex-venue-how', text: how_ }) : null,
        ),
      ),
    );
    if (venue.place_id) {
      wrap.append(
        el('button', { type: 'button', class: 'ex-go', onclick: () => takeMeThere(venue), 'aria-label': `Take me there: ${venue.name}` }, el('span', { html: ICON.walk }), el('span', { text: 'Take me there' })),
      );
    } else {
      wrap.append(el('p', { class: 'ex-nomap', text: venue.note || 'This venue isn’t on the map. Edit the paper to pick the building.' }));
    }
    if ((how === 'picked' || how === 'index') && p.venues.length > 1 && !showAll) {
      wrap.append(btn('Not your room?', () => { ui.rooms.add(p.id); render(); }, 'link-btn'));
    }
  } else if (!p.venues.length) {
    wrap.append(el('p', { class: 'ex-nomap', text: 'No venue yet. Edit the paper to pick the building.' }));
  } else if (p.venues.length === 1) {
    // Its one room is for another index range (another batch): shown, but not routed to.
    const v = p.venues[0];
    wrap.append(
      el(
        'div',
        { class: 'ex-venue' },
        el('span', { class: 'ex-venue-icon', html: ICON.pin }),
        el(
          'span',
          { class: 'ex-venue-text' },
          el('span', { class: 'ex-venue-name', text: v.name }),
          el('span', { class: 'ex-venue-how', text: `For index numbers ${v.from} – ${v.to}, not yours` }),
        ),
      ),
    );
  }
  if (showAll && p.venues.length > 1) {
    wrap.append(
      el('p', { class: 'ex-rooms-q', text: 'Which room is yours?' }),
      el('p', {
        class: 'ex-hint',
        text: !store.index
          ? 'Find your index number in a range, or add it above to pick automatically.'
          : sittingFor(p, store.index) === 'not_mine'
            ? 'These rooms are for other index numbers. If this paper is yours, pick your room.'
            : 'Your index number isn’t in any range below. Pick your room.',
      }),
      el(
        'ul',
        { class: 'ex-rooms', 'aria-label': `Rooms for ${p.code}` },
        ...p.venues.map((v) =>
          el(
            'li',
            {},
            el(
              'button',
              {
                type: 'button',
                class: `ex-room${p.pick === v.name ? ' ex-room-on' : ''}`,
                'aria-pressed': p.pick === v.name ? 'true' : 'false',
                onclick: () => { ui.rooms.delete(p.id); update(p.id, (x) => ({ ...x, pick: v.name })); },
              },
              el('span', { class: 'ex-room-name', text: v.name }),
              el('span', { class: 'ex-room-range', text: v.from && v.to ? `${v.from} – ${v.to}` : 'No index range given' }),
            ),
          ),
        ),
      ),
    );
  }
  return wrap;
}

function editedText(p) {
  const names = { date: 'date', time: 'time', venue: 'venue', title: 'title' };
  const list = Object.keys(p.edited || {}).filter((k) => p.edited[k]).map((k) => names[k]);
  return list.length ? `You changed the ${list.join(' and ')}` : null;
}

function renderPaper(p) {
  const past = isPast(p, now());
  const rel = relDay(p.date, now());
  const card = el('article', { class: `ex-paper${past ? ' ex-past' : ''}`, 'aria-labelledby': `ex-t-${p.id}` });
  const badge = p.manual ? 'Added by you' : editedText(p) || (p.from === 'read' ? 'From your timetable' : null);
  const head = paperHeading(p); // no title: the code is the heading, shown once
  card.append(
    el('div', { class: 'ex-top' }, head.code ? el('span', { class: 'ex-code', text: head.code }) : null, badge ? el('span', { class: 'ex-badge', text: badge }) : null),
    el('h3', { id: `ex-t-${p.id}`, class: 'ex-title', text: head.title }),
    el(
      'p',
      { class: 'ex-when' },
      el('span', { class: `ex-date${p.edited.date ? ' ex-mark' : ''}`, text: fmtDate(p.date) || 'No date' }),
      el('span', { class: `ex-time${p.edited.time ? ' ex-mark' : ''}`, text: fmtTime(p.time) || 'No time' }),
      rel ? el('span', { class: `ex-rel${rel === 'today' || rel === 'tomorrow' ? ' ex-soon' : ''}`, text: rel }) : null,
    ),
  );
  const leave = past ? '' : leaveFor(p.id);
  if (leave) card.append(el('p', { class: 'ex-leave', text: leave }));
  const noReminder = past ? '' : reminderNote(p.id); // "Too late for a reminder", "No reminder: no room to walk to"
  if (noReminder) card.append(el('p', { class: 'ex-hint ex-no-reminder', text: noReminder }));
  if (ui.editing === p.id) {
    card.append(renderForm(p));
    return card;
  }
  const folded = isFolded(p, store.index);
  card.append(
    venueBlock(p),
    el(
      'div',
      { class: 'ex-actions' },
      folded ? btn('This is mine', () => update(p.id, (x) => ({ ...x, mine: true })), 'pill-btn pill-yes', { 'aria-label': `${p.code} is my paper` }) : null,
      btn('Edit', () => { ui.editing = p.id; render(); root.querySelector(`#ex-f-date-${p.id}`)?.focus(); }, 'pill-btn', { 'aria-label': `Edit ${p.code}` }),
      btn('Delete', () => remove(p.id), 'pill-btn', { 'aria-label': `Delete ${p.code}` }),
    ),
  );
  if (p.mine) card.append(btn('Not mine after all', () => update(p.id, (x) => ({ ...x, mine: false })), 'link-btn', { 'aria-label': `${p.code} is not my paper` }));
  return card;
}

// The edit form for a paper, or for a new one (p = null).
function renderForm(p) {
  const id = p ? p.id : 'new';
  const draft = p ? {} : ui.draft || {};
  let venue = p ? p.venue : null; // a building picked from the map (by hand); null = STS's rooms
  const field = (label, input) => el('div', { class: 'ex-field' }, el('label', { for: input.id, class: 'ex-label', text: label }), input);
  const code = p ? null : el('input', { id: `ex-f-code-${id}`, class: 'ex-input', type: 'text', value: draft.code || '', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', required: true });
  const title = el('input', { id: `ex-f-title-${id}`, class: 'ex-input', type: 'text', value: p ? p.title : draft.title || '', autocomplete: 'off' });
  const date = el('input', { id: `ex-f-date-${id}`, class: 'ex-input', type: 'date', value: (p ? p.date : draft.date) || '' });
  const time = el('input', { id: `ex-f-time-${id}`, class: 'ex-input', type: 'time', value: (p ? p.time : draft.time) || '' });

  // Venue: the building from the places search.
  const venueNow = el('p', { class: 'ex-venue-now' });
  const results = el('ul', { class: 'ex-results', 'aria-label': 'Matching buildings' });
  const showVenue = () => {
    venueNow.replaceChildren(el('span', { text: venue ? `Venue: ${venue.name}` : p && p.venues.length ? 'Venue: from the UG timetable' : 'No venue picked' }));
    if (venue) venueNow.append(btn('Clear', () => { venue = null; showVenue(); }, 'link-btn', { 'aria-label': 'Clear the venue you picked' }));
  };
  showVenue();
  const q = el('input', { id: `ex-f-venue-${id}`, class: 'ex-input', type: 'search', placeholder: 'Search for the building, e.g. JQB', autocomplete: 'off', enterkeyhint: 'search' });
  q.addEventListener('input', async () => {
    let places = [];
    try { places = await loadPlaces(); } catch { /* offline: no results */ }
    const found = q.value.trim() ? searchPlaces(places, q.value).slice(0, 5) : [];
    results.replaceChildren(
      ...found.map((pl) =>
        el('li', {}, btn(pl.name, () => {
          venue = { place_id: pl.id, name: pl.name, note: null, detail: null };
          q.value = '';
          results.replaceChildren();
          showVenue();
        }, 'ex-result')),
      ),
    );
  });

  const error = el('p', { class: 'ex-error', role: 'alert', hidden: true });
  const form = el(
    'form',
    {
      class: 'ex-form',
      onsubmit: (e) => {
        e.preventDefault();
        const changes = { title: title.value.trim(), date: date.value || null, time: time.value || null, venue };
        if (p) {
          // STS's rooms stay unless a building was picked; clearing it goes back to them.
          ui.editing = null;
          update(p.id, (x) => editPaper(x, changes));
          return;
        }
        const c = code.value.trim().toUpperCase();
        if (!c) {
          error.hidden = false;
          error.textContent = 'Type the course code, e.g. DCIT204.';
          code.focus();
          return;
        }
        store.papers = [...store.papers, manualPaper({ code: c, ...changes })];
        ui.editing = null;
        ui.draft = null;
        persist();
        render();
        renderCard();
      },
    },
    p ? null : el('h3', { class: 'ex-form-title', text: 'Add a paper' }),
    code ? field('Course code', code) : null,
    field('Title (optional)', title),
    el('div', { class: 'ex-row' }, field('Date', date), field('Time', time)),
    field('Venue', q),
    results,
    venueNow,
    error,
    el(
      'div',
      { class: 'ex-actions' },
      el('button', { type: 'submit', class: 'ex-primary ex-save', text: p ? 'Save changes' : 'Add paper' }),
      btn('Cancel', () => { ui.editing = null; ui.draft = null; render(); }, 'pill-btn'),
    ),
  );
  return form;
}

function renderList() {
  const now_ = now();
  const papers = sortPapers(visible(), now_);
  const box = el('div', { class: 'ex-list' });
  if (!papers.length && !ui.loading && store.fetchedAt) {
    box.append(el('p', { class: 'ex-empty', text: 'No papers yet. Add one by hand below.' }));
  }
  // One block per course, placed where its first paper sorts: the papers that are the
  // student's, then other batches and resits folded under them (D24).
  const blocks = new Map();
  for (const p of papers) {
    const key = p.course || p.code;
    if (!blocks.has(key)) blocks.set(key, { course: key, lead: null, shown: [], notMine: [], resit: [] });
    const b = blocks.get(key);
    const s = sittingFor(p, store.index);
    if (s === 'not_mine') b.notMine.push(p);
    else if (s === 'resit') b.resit.push(p);
    else b.shown.push(p);
  }
  for (const b of blocks.values()) b.lead = b.shown[0] || b.notMine[0] || b.resit[0];
  const order = sortPapers([...blocks.values()].map((b) => b.lead), now_).map((lead) => [...blocks.values()].find((b) => b.lead === lead));

  let pastHead = false;
  for (const b of order) {
    if (!pastHead && isPast(b.lead, now_)) {
      box.append(el('h3', { class: 'list-head', text: 'Past papers' }));
      pastHead = true;
    }
    // No index number and several sittings of one course: show them all, and say why.
    const sittings = b.shown.filter((p) => !p.manual).length;
    if (!store.index && sittings > 1) {
      box.append(
        el(
          'div',
          { class: 'ex-batch-note' },
          el('span', { text: `${b.course} has ${sittings} sittings. Add your index number to see your batch.` }),
          btn('Add index number', () => { ui.setupOpen = true; render(); root.querySelector('#ex-index')?.focus(); }, 'link-btn'),
        ),
      );
    }
    for (const p of b.shown) box.append(renderPaper(p));
    for (const [list, label] of [[b.notMine, 'Not your batch'], [b.resit, 'Resit']]) {
      if (!list.length) continue;
      const fold = el(
        'details',
        { class: 'ex-fold', open: ui.openFolds.has(`${b.course}|${label}`) },
        el('summary', { class: 'ex-fold-sum', text: `${b.course}: ${label} (${list.length})` }),
        ...list.map(renderPaper),
      );
      fold.addEventListener('toggle', () => { if (fold.open) ui.openFolds.add(`${b.course}|${label}`); else ui.openFolds.delete(`${b.course}|${label}`); });
      box.append(fold);
    }
  }
  return box;
}

function render() {
  if (!root) return;
  const scrollY = window.scrollY;
  const head = el(
    'header',
    { class: 'ex-head' },
    el('button', { type: 'button', class: 'round-btn', 'aria-label': 'Back to home', html: ICON.back, onclick: () => { ui.editing = null; set({ screen: 'identify' }); } }),
    el('h2', { class: 'ex-h', text: 'My exams' }),
    el('span', { class: 'round-spacer' }),
  );
  const parts = [head, renderSetup(), visible().length ? renderReminders({ el, btn }) : null, renderRead(), renderStatus(), renderReadBanner(), renderIssues(), renderList()];
  if (ui.editing === 'new') parts.push(el('article', { class: 'ex-paper' }, renderForm(null)));
  else parts.push(btn('+ Add a paper by hand', () => startAdd(), 'ex-add'));
  if (store.codes.length) {
    parts.push(
      el(
        'div',
        { class: 'ex-refresh' },
        el('button', { type: 'button', class: 'ex-refresh-btn', onclick: () => refresh(), disabled: ui.loading }, el('span', { html: ICON.refresh }), el('span', { text: 'Refresh from UG timetable' })),
        store.fetchedAt ? el('p', { class: 'ex-hint', text: `Last updated ${fmtDate(store.fetchedAt.slice(0, 10))}, ${fmtTime(store.fetchedAt.slice(11, 16))}. Your changes are kept.` }) : null,
      ),
    );
  }
  root.replaceChildren(...parts.filter(Boolean));
  if (get().screen === 'exams') window.scrollTo(0, scrollY);
}

// Open the screen at one paper (a tapped reminder): unfold it if it is folded, scroll to it.
function openPaper(id) {
  const p = id && byId(id);
  open();
  if (!p || p.deleted) return;
  const s = sittingFor(p, store.index);
  if (s === 'not_mine' || s === 'resit') {
    ui.openFolds.add(`${p.course || p.code}|${s === 'resit' ? 'Resit' : 'Not your batch'}`);
    render();
  }
  const card = root.querySelector(`#ex-t-${CSS.escape(id)}`)?.closest('.ex-paper');
  if (card) {
    card.classList.add('ex-flash');
    card.scrollIntoView({ block: 'center' });
  }
}

function init() {
  if (!root || !cardRoot) return;
  renderCard();
  render();
  initReminders({ getStore: () => store, onChange: () => { if (get().screen === 'exams') render(); } });
  // A tapped reminder: /?exam=<paper id> when the app was closed, a message when it was open.
  const params = new URLSearchParams(location.search);
  if (params.has('exam')) {
    const id = params.get('exam');
    params.delete('exam');
    history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}${location.hash}`);
    openPaper(id);
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'cw-open-exam') openPaper(e.data.id);
    });
  }
  subscribe((_s, patch) => {
    if (!('screen' in patch)) return;
    if (get().screen === 'identify') renderCard(); // "in 3 days" moves on
    if (get().screen === 'exams') render();
  });
  // Another tab changed the list.
  window.addEventListener('storage', (e) => {
    if (e.key && e.key !== 'cw-exams') return;
    store = loadStore(storage());
    if (ui.pick) ui.pick.picks = addPicks(ui.pick.picks, store.codes).picks; // keep ticks not sent yet
    papersChanged();
    renderCard();
    render();
  });
}

if (typeof document !== 'undefined') init();
