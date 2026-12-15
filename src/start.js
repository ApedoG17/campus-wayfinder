// "From" row on the search screen (#start): where distances and the route start.
// Self-initialises on import (contract/decisions.md D1). With a usable GPS fix it just
// says so. The student can pick another place, which becomes state.user (user.picked =
// { id, name, keep }) and state.current. Picked without GPS, it lasts until a good fix
// arrives (map.js, D19); picked over a working GPS, until "Use my location" (D23).

import { get, set, subscribe, loadPlaces } from './state.js';
import { usableFix } from './geo.js';
import { searchPlaces } from './search.js';

const SHOWN = 6;

// What the row says for a position: { title, sub, action }.
export function startText(user) {
  if (user && user.picked) return { title: user.picked.name, sub: 'The starting point you chose', action: 'Change' };
  if (usableFix(user)) {
    const acc = Number.isFinite(user.accuracy) ? ` (within ${Math.max(1, Math.round(user.accuracy))} m)` : '';
    return { title: 'Your location', sub: `From GPS${acc}`, action: 'Change' };
  }
  const hasFix = user && Number.isFinite(user.lat);
  return {
    title: 'Where are you?',
    sub: hasFix ? 'GPS can’t place you on campus, so pick a spot' : 'Pick a place to start from',
    action: 'Choose',
  };
}

// The state patch for "I'm at <place>". Heading is kept: the compass still works.
export function pickedAt(user, place) {
  const keep = user.picked ? !!user.picked.keep : usableFix(user);
  return {
    user: { ...user, lat: place.lat, lng: place.lng, accuracy: null, picked: { id: place.id, name: place.name, keep } },
    current: place,
    candidates: [],
  };
}

// Landmarks first (the places described by hand); typing searches every place.
export function startChoices(places, query) {
  const q = query.trim();
  return (q ? searchPlaces(places, q) : places.filter((p) => p.description)).slice(0, SHOWN);
}

function init() {
  const root = document.getElementById('start');
  if (!root) return;
  let places = [];
  let open = false;

  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const title = make('p', 'from-title');
  const sub = make('p', 'from-sub');
  const text = make('div', 'from-text');
  text.append(make('p', 'visually-hidden', 'From'), title, sub);
  const toggle = make('button', 'link-btn');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'start-panel');
  const row = make('div', 'from-row');
  const dot = make('span', 'from-dot');
  dot.setAttribute('aria-hidden', 'true');
  row.append(dot, text, toggle);

  const panel = make('div', 'from-panel');
  panel.id = 'start-panel';
  panel.hidden = true;
  const label = make('label', 'from-label', 'I’m at…');
  label.htmlFor = 'start-input';
  const input = make('input', 'from-input');
  Object.assign(input, { id: 'start-input', type: 'search', placeholder: 'Type a place, or pick one below', autocomplete: 'off', spellcheck: false });
  const list = make('ul', 'from-list');
  const note = make('p', 'from-note');
  note.setAttribute('role', 'status');
  const snap = make('button', 'pill-btn pill-wide', 'Not sure? Take a photo of the building');
  snap.type = 'button';
  snap.addEventListener('click', () => {
    show(false);
    set({ screen: 'capture' });
  });
  const gps = make('button', 'pill-btn pill-wide', 'Use my location');
  gps.type = 'button';
  gps.addEventListener('click', () => {
    // The next GPS reading (a second or two) fills the position in.
    set({ user: { ...get().user, lat: null, lng: null, accuracy: null, picked: null }, current: null });
    show(false);
    toggle.focus();
  });
  panel.append(gps, label, input, list, note, snap);
  root.replaceChildren(row, panel);

  function renderRow() {
    const t = startText(get().user);
    title.textContent = t.title;
    sub.textContent = t.sub;
    toggle.textContent = open ? 'Close' : t.action;
    gps.hidden = !get().user?.picked?.keep;
  }

  function renderList() {
    const found = startChoices(places, input.value);
    list.replaceChildren(
      ...found.map((p) => {
        const b = make('button', 'from-choice', p.name);
        b.type = 'button';
        b.addEventListener('click', () => {
          set(pickedAt(get().user, p));
          show(false);
          toggle.focus();
        });
        const li = make('li');
        li.append(b);
        return li;
      }),
    );
    note.textContent = !places.length ? 'Loading places…' : found.length ? '' : 'No place matches. Try another name.';
    note.hidden = !note.textContent;
  }

  function show(on) {
    open = on;
    panel.hidden = !on;
    toggle.setAttribute('aria-expanded', String(on));
    input.value = '';
    if (on) renderList();
    renderRow();
    if (on) input.focus();
  }

  async function load() {
    try {
      places = await loadPlaces();
      if (open) renderList();
    } catch {
      note.textContent = 'The list of places could not load. Check your connection and try again.';
      note.hidden = false;
    }
  }

  toggle.addEventListener('click', () => {
    show(!open);
    if (open && !places.length) load();
  });
  input.addEventListener('input', renderList);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      show(false);
      toggle.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (input.value.trim()) list.querySelector('button')?.click();
    }
  });
  subscribe((_s, patch) => {
    if ('user' in patch) renderRow();
    if ('screen' in patch && get().screen !== 'identify' && open) show(false);
  });
  renderRow();
  load();
}

if (typeof document !== 'undefined') init();
