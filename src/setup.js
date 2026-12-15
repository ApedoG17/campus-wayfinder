// First-open screen that asks for compass, location and camera together (#setup, D23).
// Self-initialises on import (D1). It sets state.holdGps before map.js runs, so the
// browser's own location question waits for the student's tap here.

import { get, set, subscribe } from './state.js';
import { askCompass, compassNeedsTap, cameraSupported, getFix, openStream, stopStream } from './capture.js';

const KEY = 'cw-setup';

// Whether to ask. granted = location and camera are already allowed. iPhones also need a
// tap for the compass, so there "granted" alone is not enough.
export function needsSetup({ saved = {}, granted = false, needsTap = false }) {
  if (saved.done) return false;
  return !(granted && !needsTap);
}

// What a row says: ask (before the tap) | asking | ok | blocked | none | unsure
const ROW_TEXT = { ask: '', asking: 'Asking…', ok: 'On', blocked: 'Blocked', none: 'Not on this device', unsure: 'No signal yet' };

// The note once everything was asked, or '' when nothing is blocked.
export function blockedNote(states) {
  const names = { location: 'location', compass: 'the compass', camera: 'the camera' };
  const off = Object.keys(names).filter((k) => states[k] === 'blocked').map((k) => names[k]);
  if (!off.length) return '';
  const list = off.length > 1 ? `${off.slice(0, -1).join(', ')} and ${off.at(-1)}` : off[0];
  const it = off.length > 1 ? 'them' : 'it';
  return `You can still use Wayfinder without ${list}. To turn ${it} on later, allow ${it} for this site in your browser settings.`;
}

const svg = (d) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ROWS = [
  { key: 'location', name: 'Location', why: 'Shows where you are and how far to walk', icon: '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0113 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>' },
  { key: 'compass', name: 'Compass', why: 'Keeps the arrow right as you turn', icon: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>' },
  { key: 'camera', name: 'Camera', why: 'Recognises a building from your photo', icon: '<path d="M4 8h3.2l1.6-2.5h6.4L16.8 8H20v11H4z"/><circle cx="12" cy="13.2" r="3.4"/>' },
];

function readSaved() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}

function save(v) {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* storage off: asked again next time */
  }
}

async function allGranted() {
  try {
    const all = await Promise.all(['geolocation', 'camera'].map((name) => navigator.permissions.query({ name })));
    return all.every((p) => p.state === 'granted');
  } catch {
    return false; // can't tell
  }
}

function init() {
  const root = document.getElementById('setup');
  if (!root) return;
  const saved = readSaved();
  if (saved.done) {
    // iPhones need a tap to start the compass on every visit. Once it was allowed here,
    // the first tap anywhere does it.
    if (compassNeedsTap && saved.compass) {
      document.addEventListener('click', () => { askCompass(); }, { once: true, capture: true });
    }
    return;
  }
  set({ holdGps: true });

  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const states = {};
  const stateEls = {};
  const mark = (key, state) => {
    states[key] = state;
    stateEls[key].textContent = ROW_TEXT[state];
    stateEls[key].dataset.state = state;
  };
  const list = make('ul', 'setup-list');
  for (const r of ROWS) {
    const li = make('li', 'setup-row');
    const icon = make('span', 'setup-icon');
    icon.innerHTML = svg(r.icon);
    const text = make('div', 'setup-text');
    stateEls[r.key] = make('span', 'setup-state');
    const name = make('p', 'setup-name');
    name.append(make('span', '', r.name), stateEls[r.key]);
    text.append(name, make('p', 'setup-why', r.why));
    li.append(icon, text);
    list.append(li);
    mark(r.key, 'ask');
  }
  const title = make('h2', 'setup-title', 'Turn on what Wayfinder needs');
  title.id = 'setup-title';
  title.tabIndex = -1;
  const note = make('p', 'setup-note', 'Your phone will ask about each one. Tap Allow.');
  note.setAttribute('role', 'status');
  const go = make('button', 'setup-go', 'Turn on');
  const skip = make('button', 'setup-skip', 'Not now');
  go.type = 'button';
  skip.type = 'button';
  const body = make('div', 'setup-body');
  body.append(title, list, note);
  const foot = make('div', 'setup-foot');
  foot.append(go, skip);
  root.replaceChildren(body, foot);

  const app = document.getElementById('app');
  function close() {
    root.hidden = true;
    app.inert = false;
  }

  async function ask() {
    go.disabled = true;
    skip.style.visibility = 'hidden'; // keeps its space, so nothing moves
    // The compass goes first: iPhones accept it only directly from the tap.
    mark('compass', 'asking');
    mark('compass', await askCompass());
    mark('location', 'asking');
    try {
      const fix = await getFix();
      set({ user: { ...get().user, ...fix, picked: null } });
      mark('location', 'ok');
    } catch (err) {
      mark('location', { denied: 'blocked', unsupported: 'none' }[err.code] || 'unsure');
    }
    if (!cameraSupported()) mark('camera', 'none');
    else {
      mark('camera', 'asking');
      try {
        stopStream(await openStream()); // only asking: the camera screen opens it for real
        mark('camera', 'ok');
      } catch (err) {
        mark('camera', { denied: 'blocked', notfound: 'none' }[err.camKind] || 'unsure');
      }
    }
    save({ done: true, compass: states.compass === 'ok' });
    set({ holdGps: false });
    const problem = blockedNote(states);
    if (!problem) {
      note.textContent = 'You’re all set';
      setTimeout(close, 900);
      return;
    }
    note.textContent = problem;
    go.disabled = false;
    go.textContent = 'Continue';
    go.onclick = close;
  }
  go.onclick = ask;
  skip.onclick = close; // asked again next time; GPS starts once a screen needs it
  subscribe((_s, patch) => {
    if ('screen' in patch && get().screen !== 'identify' && get().holdGps) set({ holdGps: false });
  });

  allGranted().then((granted) => {
    if (needsSetup({ saved, granted, needsTap: compassNeedsTap })) {
      root.hidden = false;
      app.inert = true;
      title.focus({ preventScroll: true });
    } else set({ holdGps: false });
  });
}

if (typeof document !== 'undefined') init();
