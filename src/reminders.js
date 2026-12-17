// Exam reminders on the phone (#40, decisions.md D25). Used by src/exams.js, which owns the
// screen: initReminders() once, renderReminders() inside My exams, papersChanged() after
// every save, leaveFor(paperId) for "Leave by 6:50" on a paper.
// Privacy: the server gets the push address, random keys and send times only. The text of
// each reminder (course, room, start place) is written to IndexedDB for sw.js to show.

import { get, subscribe, loadPlaces, loadPaths } from './state.js';
import { searchPlaces } from './search.js';
import { detectPhone } from './install.js';
import {
  SETTINGS_KEY, SPOT_KEY, readSettings, readSpot, spotFromFix, startPoint, planReminders, startLabel, skipNote,
} from './reminders-core.js';

const SYNC_DELAY_MS = 1500;
const FETCH_TIMEOUT_MS = 15000;

let getStore = () => ({ papers: [], index: '' });
let onChange = () => {};
let settings = readSettings(null);
let spot = null;
let places = null;
let walker = null; // (start, place) -> metres along the paths, or null
let plan = { reminders: [], leave: {}, skipped: {}, keys: {} };
let syncTimer = null;
let lastSent = '';
const ui = { busy: false, error: '', denied: false, picking: false, query: '' };

// ---------------------------------------------------------------- storage

function local() {
  try { return window.localStorage; } catch { return undefined; }
}
function readJson(key) {
  try { return JSON.parse(local().getItem(key)); } catch { return null; }
}
function writeJson(key, value) {
  try { local().setItem(key, JSON.stringify(value)); } catch { /* storage off: not remembered */ }
}
const saveSettings = () => writeJson(SETTINGS_KEY, settings);

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('cw', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('reminders', { keyPath: 'key' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Replace every saved reminder text with these ({ key, paperId, title, body }).
async function writeTexts(list) {
  const db = await idb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('reminders', 'readwrite');
    const store = tx.objectStore('reminders');
    store.clear();
    for (const r of list) store.put({ key: r.key, paperId: r.paperId, title: r.title, body: r.body });
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

// ---------------------------------------------------------------- what the phone can do

const phone = () => detectPhone(typeof navigator === 'undefined' ? {} : navigator);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// 'ok' | 'install' (iPhone, not added to the Home Screen) | 'unsupported'
function capability() {
  if (phone().ios && !standalone()) return 'install';
  return pushSupported() ? 'ok' : 'unsupported';
}

// ---------------------------------------------------------------- the plan

async function ensureData() {
  if (!places) {
    try { places = await loadPlaces(); } catch { places = null; }
  }
  if (!walker) {
    try {
      const [core, json] = await Promise.all([import('./route-core.js'), loadPaths()]);
      const graph = core.loadGraphData(json);
      walker = {
        contains: core.placeContaining,
        metresTo: (from, place) => {
          const r = core.findRoute(graph, from, place, { leaving: core.placeContaining(places || [], from) });
          return r && !r.fallback ? r.lengthM : null;
        },
      };
    } catch {
      walker = null; // straight line x 1.3 stands in
    }
  }
}

function start() {
  return startPoint(settings.start, { places: places || [], spot, contains: walker ? walker.contains : undefined });
}

function computePlan() {
  const { papers, index } = getStore();
  const byId = new Map((places || []).map((p) => [p.id, p]));
  plan = planReminders({
    papers, index, now: Date.now(), start: start(),
    placeOf: (v) => byId.get(v.place_id) || null,
    metresTo: walker ? walker.metresTo : undefined,
    keys: settings.keys,
    random: (n) => crypto.getRandomValues(new Uint8Array(n)),
  });
  return plan;
}

// "Leave by 6:50" for a paper, or '' (reminders off, or no leave time).
export function leaveFor(paperId) {
  if (!settings.on) return '';
  const l = plan.leave[paperId];
  return l && l.leaveAt > Date.now() ? l.text : '';
}

// Why a paper gets no reminder, when the student should know ('' otherwise, or reminders off).
export function reminderNote(paperId) {
  if (!settings.on) return '';
  return skipNote(plan.skipped[paperId]);
}

// ---------------------------------------------------------------- push

async function post(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.json();
}

async function registration() {
  return navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
}

async function subscribe_(reg) {
  const r = await fetch('/api/reminders-config', { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  const body = await r.json().catch(() => null);
  if (!r.ok || !body || !body.publicKey) throw Object.assign(new Error('not configured'), { code: 'config' });
  const raw = atob(body.publicKey.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (body.publicKey.length % 4)) % 4));
  const key = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

// Send the plan to the server and its texts to IndexedDB. force: even when nothing changed.
async function sync({ force = false } = {}) {
  if (!settings.on || capability() !== 'ok') return;
  if (Notification.permission !== 'granted') {
    // Turned off in the phone's settings since: the switch follows.
    settings.on = false;
    saveSettings();
    onChange();
    return;
  }
  await ensureData();
  computePlan();
  try {
    const reg = await registration();
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await subscribe_(reg);
    const subscription = sub.toJSON();
    const reminders = plan.reminders.map((r) => ({ key: r.key, send_at: r.send_at }));
    const payload = JSON.stringify({ subscription, reminders });
    await writeTexts(plan.reminders);
    if (force || payload !== lastSent) {
      await post('/api/reminders-sync', { subscription, reminders });
      lastSent = payload;
    }
    settings.keys = plan.keys;
    saveSettings();
    ui.error = '';
  } catch {
    ui.error = 'Couldn’t save your reminders. We’ll try again when you next open the app.';
  }
  onChange();
}

// Re-sync shortly after a change (papers, index number, start place), once.
export function papersChanged() {
  if (!settings.on) return;
  if (places) computePlan(); // "Leave by" on the papers is right at once
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { sync(); }, SYNC_DELAY_MS);
}

async function turnOn() {
  if (ui.busy) return;
  const cap = capability();
  if (cap !== 'ok') { onChange(); return; }
  ui.busy = true;
  ui.error = '';
  ui.denied = false;
  onChange();
  try {
    // First, while the tap still counts (iPhones only ask from a tap).
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') {
      ui.denied = permission === 'denied'; // dismissed ('default'): just stays off
      return;
    }
    const reg = await registration();
    if (!(await reg.pushManager.getSubscription())) await subscribe_(reg);
    settings.on = true;
    saveSettings();
    lastSent = '';
    await sync({ force: true });
  } catch (err) {
    settings.on = false;
    saveSettings();
    ui.error = err && err.code === 'config' ? 'Reminders aren’t available right now. Try again later.' : 'Couldn’t turn on reminders. Check your connection and try again.';
  } finally {
    ui.busy = false;
    onChange();
  }
}

async function turnOff() {
  if (ui.busy) return;
  ui.busy = true;
  ui.error = '';
  settings.on = false;
  saveSettings();
  onChange();
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg && (await reg.pushManager.getSubscription());
    if (sub) {
      const { endpoint } = sub;
      await sub.unsubscribe();
      await post('/api/reminders-off', { endpoint });
    }
    await writeTexts([]);
    lastSent = '';
  } catch {
    ui.error = 'Reminders are off on this phone, but the server couldn’t be told. They won’t show.';
  } finally {
    ui.busy = false;
    onChange();
  }
}

// ---------------------------------------------------------------- the section

function deniedText() {
  if (phone().ios) return 'Notifications are blocked for Wayfinder. To allow them, open Settings › Notifications › Wayfinder and turn on Allow Notifications, then turn reminders on here.';
  return 'Notifications are blocked for Wayfinder. To allow them, tap the icon next to the address (or open the browser’s Settings › Site settings › Notifications), allow this site, then turn reminders on here.';
}

function chooseStart(choice) {
  settings.start = choice;
  saveSettings();
  ui.picking = false;
  ui.query = '';
  if (settings.on) { computePlan(); papersChanged(); }
  onChange();
}

// h: { el, btn } from exams.js, so the section matches the rest of the screen.
export function renderReminders({ el, btn }) {
  const cap = capability();
  const on = settings.on && cap === 'ok';
  const box = el('section', { class: 'rm', 'aria-labelledby': 'rm-h' });
  const sw = el(
    'button',
    {
      type: 'button', class: 'rm-switch', role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-describedby': 'rm-hint',
      disabled: ui.busy || cap !== 'ok',
      onclick: () => (on ? turnOff() : turnOn()),
    },
    el('span', { id: 'rm-h', class: 'rm-label', text: 'Exam reminders' }),
    el('span', { class: 'rm-track', 'aria-hidden': 'true' }, el('span', { class: 'rm-thumb' })),
  );
  box.append(sw);
  if (cap === 'install') {
    box.append(el('p', { id: 'rm-hint', class: 'ex-hint', text: 'Add Wayfinder to your Home Screen first, then turn on reminders here. Tap Share, then “Add to Home Screen”.' }));
    return box;
  }
  if (cap === 'unsupported') {
    box.append(el('p', { id: 'rm-hint', class: 'ex-hint', text: 'This browser can’t show reminders. Try Chrome on Android, or Wayfinder added to an iPhone’s Home Screen.' }));
    return box;
  }
  box.append(el('p', { id: 'rm-hint', class: 'ex-hint', text: on
    ? 'A notification 10 minutes before you need to leave for each paper.'
    : 'Get a notification when it’s time to leave for each paper.' }));
  if (ui.denied) box.append(el('p', { class: 'ex-error', role: 'alert', text: deniedText() }));
  if (ui.error) box.append(el('p', { class: 'ex-error', role: 'alert', text: ui.error }));
  if (!on) return box;

  // Leave from: a place the student picked, or their last known spot.
  const s = start();
  const name = startLabel(settings.start, s);
  box.append(
    el(
      'div',
      { class: 'rm-from' },
      el('span', { class: 'rm-from-text' }, el('span', { class: 'rm-from-label', text: 'Leave from' }), el('span', { class: 'rm-from-name', text: name })),
      ui.picking ? null : btn('Change', () => { ui.picking = true; onChange(); document.getElementById('rm-q')?.focus(); }, 'link-btn', { 'aria-label': `Change where you leave from: ${name}` }),
    ),
  );
  if (settings.start.kind === 'last' && !s) {
    box.append(el('p', { class: 'ex-hint', text: 'We don’t know where you are yet. Open the map once with location on, or pick a place to leave from.' }));
  }
  if (ui.picking) {
    const q = el('input', { id: 'rm-q', class: 'ex-input', type: 'search', value: ui.query, placeholder: 'Search, e.g. Commonwealth Hall', autocomplete: 'off', enterkeyhint: 'search' });
    const results = el('ul', { class: 'ex-results', 'aria-label': 'Places to leave from' });
    const show = () => {
      const found = ui.query.trim() && places ? searchPlaces(places, ui.query).slice(0, 5) : [];
      results.replaceChildren(...found.map((pl) => el('li', {}, btn(pl.name, () => chooseStart({ kind: 'place', id: pl.id, name: pl.name }), 'ex-result'))));
    };
    q.addEventListener('input', async () => { ui.query = q.value; await ensureData(); show(); });
    show();
    box.append(
      el('label', { for: 'rm-q', class: 'ex-label', text: 'Where you’ll leave from' }),
      q,
      results,
      el('div', { class: 'ex-actions' },
        btn('My last known spot', () => chooseStart({ kind: 'last' }), 'pill-btn'),
        btn('Cancel', () => { ui.picking = false; ui.query = ''; onChange(); }, 'pill-btn')),
    );
  }
  const n = plan.reminders.length;
  box.append(el('p', { class: 'ex-hint', text: n ? `${n} reminder${n === 1 ? '' : 's'} set.` : 'No reminders to set: no upcoming papers with a venue on the map.' }));
  return box;
}

// ---------------------------------------------------------------- init

export function initReminders(opts) {
  getStore = opts.getStore;
  onChange = opts.onChange;
  settings = readSettings(readJson(SETTINGS_KEY));
  spot = readSpot(readJson(SPOT_KEY));

  // Remember the last usable GPS fix, for "My last known spot".
  subscribe((state, patch) => {
    if (!('user' in patch)) return;
    const next = spotFromFix(state.user, spot, Date.now());
    if (!next) return;
    spot = next;
    writeJson(SPOT_KEY, spot);
    if (settings.on && settings.start.kind === 'last') papersChanged();
  });
  const u = get().user;
  const first = spotFromFix(u, spot, Date.now());
  if (first) { spot = first; writeJson(SPOT_KEY, spot); }

  // On every open: work out the leave times, and re-sync when reminders are on.
  ensureData().then(() => {
    computePlan();
    onChange();
    if (settings.on) sync({ force: true });
  });
}
