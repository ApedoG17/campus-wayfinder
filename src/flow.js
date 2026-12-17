// Main user flow and screen model (contract/ui-spec.md, decisions.md D12).
// Owner: agent B. Self-initialises on import (D1). Listens for the
// 'wayfinder:photo' event from capture.js.
//
//   identify (home) --destination--> guide --confirm / I'm here--> arrived
//   identify --photo card--> capture --locate reply--> identify
//   identify --map button--> guide (browsing)        guide --x--> identify
//   arrived --Go somewhere else--> identify
//   identify --Continue (a trip saved before the app closed)--> guide
//
// Renders into #result (identify card, guide look-for card / arrival banner,
// arrival screen), #guidebar (x + "To X" pill), and the "Not X? Pick one"
// chips under the identify card (all B containers).

import { get, set, subscribe, loadPlaces } from './state.js';
import { distance, distanceToPlace, usableFix } from './geo.js';
import { pickedAt } from './start.js';
import { checkHere, photoVerdict, saveTrip, loadTrip, clearTrip } from './trip.js';
import { roomDetail, roomWords } from './room-codes.js';
import { suggestNameRow } from './name-suggest.js';
import {
  compressPhoto,
  showCaptureStatus,
  cameraSupported,
  openStream,
  stopStream,
  videoReady,
  frameToJpeg,
  pickPicture,
} from './capture.js';

const NEAR_RADIUS_M = 300; // candidates within this of the GPS fix
const FALLBACK_COUNT = 12; // D5: nearest N if none within NEAR_RADIUS_M
const CONFIDENT = 0.6;
const ARRIVE_MIN_M = 15;
// Arrival radius is max(15 m, accuracy). Accuracy is capped so a very poor
// fix (indoors, 1 km+) cannot declare arrival from across campus.
const ARRIVE_ACCURACY_CAP_M = 50;

const CATEGORY_LABEL = {
  hall: 'hall of residence', lecture: 'lecture hall', academic: 'school or department', library: 'library', admin: 'administration',
  eatery: 'food', bank: 'bank', health: 'health', transport: 'transport', gate: 'gate',
  religious: 'place of worship', sports: 'sports', shop: 'shop', other: 'place',
};

// ---------------------------------------------------------------- helpers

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

function btn(label, onClick, cls = 'pill-btn', extra = {}) {
  return el('button', { type: 'button', class: cls, onclick: onClick, text: label, ...extra });
}

const ICON = {
  map: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M9 5L4 7v12l5-2 6 2 5-2V5l-5 2-6-2zM9 5v12M15 7v12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pin: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0113 0c0 4.8-6.5 11-6.5 11z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="10" r="2.4" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  camera: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M4 8h3.2l1.6-2.5h6.4L16.8 8H20v11H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13.2" r="3.4" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  building: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M5 20V9.5L12 5l7 4.5V20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M10 20v-5h4v5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M9.5 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  bigCheck: '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

function statusBox(message, kind = 'info', actions = []) {
  const box = el('div', { class: `status status-${kind}`, role: kind === 'error' ? 'alert' : 'status' });
  if (kind === 'loading') box.append(el('span', { class: 'spinner', 'aria-hidden': 'true' }));
  box.append(el('span', { text: message }));
  if (actions.length) box.append(el('div', { class: 'actions' }, ...actions));
  return box;
}

function fmtDistance(m) {
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  if (m >= 100) return `${Math.round(m / 10) * 10} m`;
  return `${Math.max(1, Math.round(m))} m`;
}

// Short label for pills: an acronym alias such as "JQB", else the full name.
function shortName(p) {
  const a = (p.aliases || []).find((x) => /^[A-Z0-9]{2,6}$/.test(x));
  return a || p.name;
}

const hasFix = (u) => u && typeof u.lat === 'number' && typeof u.lng === 'number';

function originNow() {
  const s = get();
  if (hasFix(s.user)) return { lat: s.user.lat, lng: s.user.lng };
  if (s.current) return { lat: s.current.lat, lng: s.current.lng };
  return null;
}

function photoSrc(place) {
  if (!place || !place.photo) return null;
  return place.photo.startsWith('/') || /^https?:/.test(place.photo) ? place.photo : `/${place.photo}`;
}

// POST JSON with a timeout. Resolves to parsed JSON on 2xx; otherwise throws
// an Error with .kind = 'offline' | 'timeout' | 'network' | 'http' (+ .status).
async function postJSON(url, body, timeoutMs = 20000) {
  if (navigator.onLine === false) throw Object.assign(new Error('offline'), { kind: 'offline' });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (err) {
    const kind = err.name === 'AbortError' ? 'timeout' : navigator.onLine === false ? 'offline' : 'network';
    throw Object.assign(new Error(kind), { kind });
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) throw Object.assign(new Error(`http ${res.status}`), { kind: 'http', status: res.status, data });
  if (data == null) throw Object.assign(new Error('bad json'), { kind: 'http', status: res.status });
  return data;
}

function errorMessage(err, what) {
  switch (err && err.kind) {
    case 'offline':
      return 'You are offline. Check your mobile data or Wi-Fi, then try again.';
    case 'timeout':
      return `The server took too long to ${what}. Your connection may be slow. Try again.`;
    case 'network':
      return `We could not reach the server to ${what}. Check your mobile data, then try again.`;
    default:
      if (err.status === 404) return `The service to ${what} is not available yet. Please try again later.`;
      if (err.status === 413) return 'The photo was too large to send. Please take it again.';
      if (err.status === 400) return 'The server could not use that photo. Please take another one.';
      return `Something went wrong on the server while trying to ${what}. Please try again in a moment.`;
  }
}

function openCamera() {
  set({ screen: 'capture' });
  // With a live feed the camera screen is the camera; otherwise open the camera app.
  if (!cameraSupported()) {
    const input = document.getElementById('capture-input');
    if (input) input.click();
  }
}

// Yes / No "Was this correct?" row. onNo runs after the No answer is posted.
function feedbackRow(placeId, { onNo } = {}) {
  const row = el('div', { class: 'feedback' });
  const q = el('p', { class: 'feedback-q', text: 'Was this correct?' });
  const yes = btn('Yes', () => send(true), 'pill-btn pill-yes');
  const no = btn('No', () => send(false), 'pill-btn');
  const buttons = el('div', { class: 'feedback-btns' }, yes, no);
  const msg = el('p', { class: 'feedback-msg', role: 'status', hidden: true });

  async function send(correct) {
    yes.disabled = no.disabled = true;
    msg.hidden = false;
    msg.textContent = 'Sending…';
    let ok = true;
    try {
      await postJSON('/api/feedback', { place_id: placeId, correct }, 10000);
    } catch {
      ok = false;
    }
    if (!correct && onNo) {
      onNo(ok);
      return;
    }
    buttons.remove();
    msg.textContent = ok ? 'Thanks! That helps us improve.' : 'Thanks! We could not send your answer right now, but you can carry on.';
  }

  row.append(q, buttons, msg);
  return row;
}

// ---------------------------------------------------------------- DOM

const resultRoot = document.getElementById('result');
const guidebarRoot = document.getElementById('guidebar');

const identifyEl = el('div', { class: 'only-identify id-panel' });
const guideEl = el('div', { class: 'only-guide guide-panel', hidden: true });
const arrivedEl = el('div', { class: 'only-arrived arrived-panel', hidden: true });
const altEl = el('div', { class: 'alt-pick only-identify', hidden: true });

// ---------------------------------------------------------------- identify (screen 2)

let locateToken = 0;
let lastFix = null; // {lat, lng, accuracy} used for the last locate
let photoUrl = null; // data: URL of the last locate photo, for the thumbnail
// { mode: 'card' | 'picker', place, confidence, signboard, top3, picked, pickerIntro, excludeId }
let info = null;

function nearbyCandidates(places, fix) {
  const withD = places
    .filter((p) => typeof p.lat === 'number' && typeof p.lng === 'number')
    .map((p) => ({ p, d: distance(fix, p) }))
    .sort((a, b) => a.d - b.d);
  const near = withD.filter((r) => r.d <= NEAR_RADIUS_M);
  return (near.length ? near : withD.slice(0, FALLBACK_COUNT)).map((r) => r.p);
}

async function locate(detail) {
  const token = ++locateToken;
  lastFix = { lat: detail.lat, lng: detail.lng, accuracy: detail.accuracy };
  photoUrl = `data:image/jpeg;base64,${detail.image}`;
  showCaptureStatus('Finding which building this is…', 'loading');

  let places;
  try {
    places = await loadPlaces();
  } catch {
    if (token !== locateToken) return;
    showCaptureStatus('The list of campus places could not load. Check your connection and try again.', 'error', [
      { label: 'Try again', onClick: () => locate(detail) },
    ]);
    return;
  }

  const candidates = nearbyCandidates(places, lastFix);
  if (!candidates.length) {
    showCaptureStatus('No campus places are available to match against. Please try again later.', 'error');
    return;
  }

  let data;
  try {
    data = await postJSON('/api/locate', {
      image: detail.image,
      lat: detail.lat,
      lng: detail.lng,
      heading: detail.heading ?? null,
      candidates: candidates.map((p) => p.id),
    });
  } catch (err) {
    if (token !== locateToken) return;
    showCaptureStatus(errorMessage(err, 'recognise your photo'), 'error', [
      { label: 'Try again', onClick: () => locate(detail) },
      {
        label: 'Pick from nearby',
        onClick: () => {
          const nearest = candidates.slice(0, 3);
          info = { mode: 'picker', top3: nearest, signboard: '', pickerIntro: 'Where are you? Pick one' };
          set({ current: null, candidates: nearest, screen: 'identify' });
          renderIdentify();
        },
      },
    ]);
    return;
  }
  if (token !== locateToken) return;
  showCaptureStatus('');

  const byId = new Map(places.map((p) => [p.id, p]));
  const place = byId.get(data.place_id) || null;
  let top3 = (Array.isArray(data.top3) ? data.top3 : []).map((id) => byId.get(id)).filter(Boolean);
  if (!top3.length && place) top3 = [place];
  if (!top3.length) top3 = candidates.slice(0, 3);
  const confidence = typeof data.confidence === 'number' ? data.confidence : 0;
  const signboard = typeof data.signboard_text === 'string' ? data.signboard_text.trim() : '';

  if (place && confidence >= CONFIDENT) {
    info = { mode: 'card', place, confidence, signboard, top3, picked: false };
    set({ current: place, candidates: [], screen: 'identify' });
  } else {
    info = { mode: 'picker', top3, signboard, pickerIntro: 'Where are you? Pick one' };
    set({ current: null, candidates: top3, screen: 'identify' });
  }
  renderIdentify();
}

function pickPlace(p) {
  const top3 = info ? info.top3 : [p];
  info = { mode: 'card', place: p, confidence: null, signboard: info ? info.signboard : '', top3, picked: true };
  set({ current: p, candidates: [] });
  renderIdentify();
}

function renderIdentify() {
  // The map behind the page is fixed (ui.css); this button covers the part that shows.
  const parts = [
    el(
      'button',
      { type: 'button', class: 'home-map', 'aria-label': 'Open the campus map', onclick: () => set({ screen: 'guide' }) },
      el('span', { class: 'home-map-open round-btn', html: ICON.map }),
    ),
  ];
  if (info && info.mode === 'card') parts.push(youAreAtCard(), altEl);
  else if (info && info.mode === 'picker') parts.push(pickerCard());
  else parts.push(snapCard());
  if (resume) parts.splice(1, 0, resumeCard());
  identifyEl.replaceChildren(...parts);
  renderAlt();
}

// ---------------------------------------------------------------- saved trip (#62, D29)

let resume = null; // { trip, dest } offered on the home screen after the app was closed

// localStorage itself can throw (blocked site data); trip.js copes with undefined.
function storage() {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function rememberTrip() {
  const s = get();
  if (s.screen !== 'guide' || !s.destination || !guideStart) return;
  const { destId, fromName, t0, routeM } = guideStart;
  saveTrip(storage(), { destId, room: s.destination.room, fromName, t0, routeM, pickedId: s.user.picked ? s.user.picked.id : null });
}

async function offerTrip() {
  const trip = loadTrip(storage());
  if (!trip) return;
  let places;
  try {
    places = await loadPlaces();
  } catch {
    window.addEventListener('online', offerTrip, { once: true });
    return;
  }
  const dest = places.find((p) => p.id === trip.destId);
  if (!dest || get().destination) return; // gone from the data, or already going somewhere
  resume = { trip, dest, from: places.find((p) => p.id === trip.pickedId) || null };
  renderIdentify();
}

function continueTrip() {
  const { trip, dest, from } = resume;
  // start: null = we no longer know where it began, so the old length is kept, never remeasured.
  guideStart = { destId: dest.id, fromName: trip.fromName, start: null, t0: trip.t0, routeM: trip.routeM };
  // The start they chose is only a stand-in until GPS can place them.
  const back = from && !usableFix(get().user) ? pickedAt(get().user, from) : {};
  set({ ...back, destination: trip.room ? { ...dest, room: trip.room } : dest, screen: 'guide' });
}

function resumeCard() {
  const { dest } = resume;
  return el(
    'section',
    { class: 'banner resume-card', 'aria-label': 'Your last trip' },
    el('span', { class: 'banner-icon', html: ICON.pin }),
    el('p', { class: 'banner-text', text: `Continue to ${shortName(dest)}?` }),
    el(
      'div',
      { class: 'banner-actions' },
      btn('End trip', () => {
        resume = null;
        clearTrip(storage());
        renderIdentify();
      }),
      btn('Continue', continueTrip, 'soft-btn', { 'aria-label': `Continue to ${dest.name}` }),
    ),
  );
}

const SNAP_ART = `<svg viewBox="0 0 112 112" aria-hidden="true" focusable="false">
<path d="M0 0h112v112H0z" fill="#BFD9F2"/><path d="M0 86h112v26H0z" fill="#7FA36B"/><path d="M47 112l5-22h8l5 22z" fill="#E9DFC9"/>
<path d="M14 62h84v28H14z" fill="#F7F2E7"/><path d="M9 63l8-11h78l8 11z" fill="#B4532F"/>
<path d="M44 34h24v56H44z" fill="#FFFBF2"/><path d="M38 36l7-9h22l7 9z" fill="#B4532F"/><path d="M48 27l8-11 8 11z" fill="#9A4325"/>
<path d="M50 42h4v8h-4zM58 42h4v8h-4zM50 56h4v8h-4zM58 56h4v8h-4zM21 70h5v10h-5zM32 70h5v10h-5zM75 70h5v10h-5zM86 70h5v10h-5z" fill="#5B6B80"/>
<path d="M52 90V78a4 4 0 018 0v12z" fill="#5A3A28"/>
<path d="M12 32V18a6 6 0 016-6h14M80 12h14a6 6 0 016 6v14M100 80v14a6 6 0 01-6 6H80M32 100H18a6 6 0 01-6-6V80" fill="none" stroke="#fff" stroke-width="4"/></svg>`;

// The photo card: take a picture of a building, or choose one, to find where you are.
function snapCard() {
  return el(
    'section',
    { class: 'snap-card', 'aria-labelledby': 'snap-title' },
    el(
      'div',
      { class: 'snap-top' },
      el('span', { class: 'snap-art', html: SNAP_ART }),
      el(
        'div',
        {},
        el('h2', { id: 'snap-title', class: 'snap-title', text: 'Lost? Snap a building' }),
        el('p', { class: 'snap-sub', text: 'Wayfinder recognises it and shows where you are' }),
      ),
    ),
    el(
      'div',
      { class: 'snap-actions' },
      el('button', { type: 'button', class: 'snap-go', onclick: openCamera }, el('span', { html: ICON.camera }), el('span', { text: 'Take a photo' })),
      el('button', { type: 'button', class: 'snap-pick', onclick: pickPicture, text: 'Choose a picture' }),
    ),
  );
}

function youAreAtCard() {
  const { place, confidence, signboard, picked } = info;
  const thumb = photoUrl
    ? el('img', { class: 'yat-thumb', src: photoUrl, alt: 'Your photo' })
    : el('span', { class: 'yat-thumb yat-thumb-empty', html: ICON.building });
  let line;
  if (picked) line = 'Picked by you';
  else {
    const pct = Math.round((confidence || 0) * 100);
    line = signboard ? `Signboard read · ${pct}% sure` : `Matched by photo · ${pct}% sure`;
  }
  const card = el(
    'article',
    { class: 'yat-card' },
    el(
      'div',
      { class: 'yat-top' },
      thumb,
      el(
        'div',
        { class: 'yat-text' },
        el('p', { class: 'yat-eyebrow', text: "You're at" }),
        el('h2', { class: 'yat-name', text: place.name }),
        el('p', { class: 'yat-sure' }, el('span', { class: 'yat-tick', html: ICON.check }), el('span', { text: line })),
      ),
    ),
  );
  if (signboard && !picked) card.append(el('p', { class: 'yat-sign', text: `Signboard: “${signboard}”` }));
  if (place.description) card.append(el('p', { class: 'yat-desc', text: place.description }));
  card.append(
    feedbackRow(place.id, {
      onNo: (ok) => {
        const others = info.top3.filter((p) => p.id !== place.id);
        info = {
          mode: 'picker',
          top3: info.top3,
          signboard: info.signboard,
          excludeId: place.id,
          pickerIntro: ok ? 'Thanks. Where are you? Pick one' : 'Where are you? Pick one',
          note: ok ? '' : 'We could not send your answer, but you can carry on.',
        };
        set({ current: null, candidates: others });
        renderIdentify();
      },
    }),
    suggestNameRow(place),
    btn('Take another photo', openCamera, 'pill-btn pill-wide'),
  );
  return card;
}

function pickerCard() {
  const list = info.top3.filter((p) => p.id !== info.excludeId);
  const ul = el('ul', { class: 'place-list place-list-big' });
  const from = lastFix || originNow();
  for (const p of list) {
    const sub = [CATEGORY_LABEL[p.category] || 'place'];
    if (from) sub.push(`${fmtDistance(distance(from, p))} from you`);
    ul.append(
      el(
        'li',
        {},
        el(
          'button',
          { type: 'button', class: 'place-row', onclick: () => pickPlace(p) },
          el('span', { class: 'icon-tile', html: ICON.building }),
          el(
            'span',
            { class: 'place-row-text' },
            el('span', { class: 'place-row-name', text: p.name }),
            el('span', { class: 'place-row-sub', text: sub.join(' · ') }),
          ),
          el('span', { class: 'place-row-chev', html: ICON.chevron }),
        ),
      ),
    );
  }
  return el(
    'article',
    { class: 'picker-card' },
    el('h2', { class: 'h-where', text: info.pickerIntro || 'Where are you? Pick one' }),
    el('p', {
      class: 'picker-sub',
      text: list.length
        ? 'We are not sure from the photo. Tap the building you are at; they are also pinned on the map.'
        : 'We could not tell which building this is.',
    }),
    info.note ? el('p', { class: 'picker-sub', text: info.note }) : null,
    list.length ? ul : null,
    btn('None of these: retake photo', openCamera, 'pill-btn pill-wide'),
  );
}

// "Not X? Pick one" chips, shown after the search results.
function renderAlt() {
  altEl.replaceChildren();
  const others = info && info.mode === 'card' ? info.top3.filter((p) => p.id !== info.place.id) : [];
  altEl.hidden = others.length === 0;
  if (!others.length) return;
  altEl.append(el('p', { class: 'alt-title', text: `Not ${info.place.name}? Pick one` }));
  const row = el('div', { class: 'alt-row' });
  for (const p of others) row.append(btn(p.name, () => pickPlace(p), 'alt-chip'));
  altEl.append(row);
}

// ---------------------------------------------------------------- guide (screens 3-4)

// Arrival state for the current destination.
let promptedFor = null; // destination id already prompted (once per destination)
// none | prompt | checking | error | nomatch | maybe (unsure match) | away | unsure (GPS on "I'm here")
let arrival = { stage: 'none' };
let guideStart = null; // { destId, fromName, start, t0, routeM }
let lastGuideKey = '';

function arrivalRadius(u) {
  const acc = typeof u.accuracy === 'number' ? Math.min(u.accuracy, ARRIVE_ACCURACY_CAP_M) : 0;
  return Math.max(ARRIVE_MIN_M, acc);
}

function checkArrival() {
  const s = get();
  const dest = s.destination;
  if (!dest || s.screen !== 'guide') return;
  if (promptedFor === dest.id) return;
  if (!hasFix(s.user)) return;
  if (distanceToPlace(s.user, dest) <= arrivalRadius(s.user)) {
    promptedFor = dest.id;
    arrival = { stage: 'prompt' };
    renderGuide(true);
  }
}

// "I'm here": believed when GPS agrees or the student insists, questioned when it doesn't (#61).
async function tapHere(dest, { shot = null, photoTried = false } = {}) {
  let places = [];
  try {
    places = await loadPlaces();
  } catch {
    /* the check still works, it just can't name where they are */
  }
  if (!stillCurrent(dest) || get().screen !== 'guide') return;
  const r = checkHere(get().user, dest, places);
  if (r.verdict === 'here' || (r.verdict === 'unsure' && photoTried)) {
    markArrived(dest, 'manual', shot);
    return;
  }
  arrival = { stage: r.verdict, metres: r.metres, near: r.near, photoUrl: shot };
  renderGuide(true);
}

function keepGoing() {
  promptedFor = null; // ask again when they get there
  arrival = { stage: 'none' };
  renderGuide(true);
}

function renderGuidebar() {
  if (!guidebarRoot) return;
  const dest = get().destination;
  const close = el('button', {
    type: 'button',
    class: 'round-btn',
    'aria-label': dest ? 'End guidance' : 'Close map',
    html: ICON.close,
    onclick: () => {
      if (get().destination) set({ destination: null, screen: 'identify' });
      else set({ screen: 'identify' });
    },
  });
  const pill = el('p', { class: 'to-pill' });
  if (dest) pill.append(el('span', { class: 'to-muted', text: 'To' }), el('strong', { text: shortName(dest) }));
  else pill.append(el('strong', { text: 'Campus map' }));
  guidebarRoot.replaceChildren(close, pill);
}

function arrivalCamera(dest, label) {
  if (cameraSupported()) {
    return [
      el(
        'button',
        { type: 'button', class: 'cam-btn', 'aria-label': label, title: label, onclick: () => openArrivalCamera(dest) },
        el('span', { html: ICON.camera }),
      ),
    ];
  }
  return arrivalFileCamera(dest, label);
}

function arrivalFileCamera(dest, label) {
  const id = `arrival-input-${Date.now()}`;
  const input = el('input', {
    id,
    type: 'file',
    accept: 'image/*',
    capture: 'environment',
    class: 'visually-hidden',
    onchange: (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) confirmArrival(dest, f);
    },
  });
  const lbl = el('label', { for: id, class: 'cam-btn', title: label }, el('span', { html: ICON.camera }), el('span', { class: 'visually-hidden', text: label }));
  return [input, lbl];
}

function renderGuide(force = false) {
  const s = get();
  const dest = s.destination;
  if (!dest) {
    lastGuideKey = '';
    guideEl.replaceChildren();
    guideEl.hidden = true;
    return;
  }
  const dNow = hasFix(s.user) ? Math.round(distanceToPlace(s.user, dest)) : null;
  const key = `${dest.id}|${arrival.stage}|${arrival.stage === 'prompt' ? dNow : ''}`;
  if (!force && key === lastGuideKey) return;
  lastGuideKey = key;
  guideEl.hidden = false;

  if (arrival.stage === 'none') {
    const src = photoSrc(dest);
    const pic = src ? el('img', { class: 'lf-photo', src, alt: '' }) : el('span', { class: 'lf-photo lf-photo-empty', html: ICON.building });
    if (src) pic.addEventListener('error', () => pic.replaceWith(el('span', { class: 'lf-photo lf-photo-empty', html: ICON.building })));
    guideEl.replaceChildren(
      el(
        'div',
        { class: 'lookfor' },
        pic,
        el(
          'div',
          { class: 'lf-text' },
          el('p', { class: 'lf-eyebrow', text: 'Look for this building' }),
          el('p', { class: 'lf-name', text: `${shortName(dest)} · ${CATEGORY_LABEL[dest.category] || 'place'}` }),
          dest.room ? el('p', { class: 'lf-room', text: roomDetail(dest.room) }) : null,
        ),
        btn("I'm here", () => tapHere(dest), 'soft-btn', { 'aria-label': `I'm here at ${dest.name}` }),
      ),
    );
    return;
  }

  const pin = el('span', { class: 'banner-icon', html: ICON.pin });
  let content;
  if (arrival.stage === 'prompt') {
    const within = dNow != null ? `Within ${Math.max(1, dNow)} m. ` : '';
    content = [
      pin,
      el('p', { class: 'banner-text', text: `${within}Snap the building to confirm.` }),
      el(
        'div',
        { class: 'banner-actions' },
        ...arrivalCamera(dest, `Take a photo of ${dest.name} to confirm`),
        btn("I'm here", () => tapHere(dest), 'soft-btn'),
      ),
    ];
  } else if (arrival.stage === 'checking') {
    content = [
      el('span', { class: 'spinner', 'aria-hidden': 'true' }),
      el('p', { class: 'banner-text', text: arrival.message || `Checking that this is ${shortName(dest)}…` }),
    ];
  } else if (arrival.stage === 'error') {
    content = [
      pin,
      el('p', { class: 'banner-text', text: arrival.message }),
      el(
        'div',
        { class: 'banner-actions' },
        btn("I'm here", () => tapHere(dest, { shot: arrival.photoUrl, photoTried: true }), 'soft-btn'),
        arrival.retry ? btn('Try again', arrival.retry, 'pill-btn') : null,
      ),
    ];
  } else if (arrival.stage === 'away') {
    const far = `${shortName(dest)} is about ${fmtDistance(arrival.metres)} away.`;
    content = [
      pin,
      el('p', { class: 'banner-text', text: arrival.near ? `You look closer to ${shortName(arrival.near)}. ${far}` : `You don’t look to be there yet. ${far}` }),
      el(
        'div',
        { class: 'banner-actions' },
        btn("I'm really here", () => markArrived(dest, 'manual', arrival.photoUrl)),
        btn('Keep going', keepGoing, 'soft-btn'),
      ),
    ];
  } else if (arrival.stage === 'unsure') {
    content = [
      pin,
      el('p', { class: 'banner-text', text: `GPS can’t tell if this is ${shortName(dest)}. Snap the building to check, or confirm it yourself.` }),
      el(
        'div',
        { class: 'banner-actions' },
        ...arrivalCamera(dest, `Take a photo of ${dest.name} to confirm`),
        btn('Not yet', keepGoing),
        btn("Yes, I'm here", () => markArrived(dest, 'manual'), 'soft-btn'),
      ),
    ];
  } else if (arrival.stage === 'maybe') {
    content = [
      pin,
      el('p', { class: 'banner-text', text: `This might be ${shortName(dest)}, but the photo isn’t clear enough to be sure. Try one of the signboard.` }),
      el(
        'div',
        { class: 'banner-actions' },
        ...arrivalCamera(dest, 'Try another photo'),
        btn("I'm here", () => tapHere(dest, { shot: arrival.photoUrl, photoTried: true }), 'soft-btn'),
      ),
    ];
  } else {
    // nomatch
    content = [
      pin,
      el('p', { class: 'banner-text', text: `This does not look like ${shortName(dest)} yet. Keep following the path.` }),
      el(
        'div',
        { class: 'banner-actions' },
        ...arrivalCamera(dest, 'Try another photo'),
        btn("I'm here", () => tapHere(dest, { shot: arrival.photoUrl, photoTried: true }), 'soft-btn'),
      ),
    ];
  }
  guideEl.replaceChildren(el('div', { class: `banner banner-${arrival.stage}`, role: arrival.stage === 'error' ? 'alert' : 'status' }, ...content));
}

function stillCurrent(dest) {
  const d = get().destination;
  return d && d.id === dest.id;
}

async function confirmArrival(dest, file, image) {
  if (!stillCurrent(dest)) return;
  if (!image) {
    arrival = { stage: 'checking', message: 'Preparing your photo…' };
    renderGuide(true);
    try {
      image = await compressPhoto(file);
    } catch {
      arrival = { stage: 'error', message: 'We could not read that photo. Please take it again.', retry: null };
      renderGuide(true);
      return;
    }
  }
  const shot = `data:image/jpeg;base64,${image}`;
  arrival = { stage: 'checking', photoUrl: shot };
  renderGuide(true);
  let data;
  try {
    data = await postJSON('/api/confirm', { image, destination_id: dest.id });
  } catch (err) {
    if (!stillCurrent(dest)) return;
    const reason =
      err.kind === 'http' && err.status !== 404 && err.status !== 400 && err.status !== 413
        ? 'The photo check is not working right now.'
        : errorMessage(err, 'check your photo');
    arrival = {
      stage: 'error',
      photoUrl: shot,
      message: `${reason} If you can see ${shortName(dest)}, tap “I'm here”.`,
      retry: () => confirmArrival(dest, file, image),
    };
    renderGuide(true);
    return;
  }
  if (!stillCurrent(dest)) return;
  const verdict = photoVerdict(data);
  if (verdict === 'yes') {
    markArrived(dest, 'photo', shot, typeof data.signboard_text === 'string' ? data.signboard_text.trim() : '');
  } else {
    arrival = { stage: verdict === 'unsure' ? 'maybe' : 'nomatch', photoUrl: shot };
    renderGuide(true);
  }
}

// ---------------------------------------------------------------- arrival camera overlay

let overlay = null; // { el, stream, closed, opener }

function closeOverlay() {
  if (!overlay) return;
  const o = overlay;
  overlay = null;
  o.closed = true;
  stopStream(o.stream);
  o.stream = null;
  o.el.remove();
  if (o.opener && o.opener.isConnected) o.opener.focus();
}

async function openArrivalCamera(dest) {
  closeOverlay();
  const opener = document.activeElement;
  const video = el('video', { class: 'co-video', autoplay: true, muted: true, playsinline: true, 'aria-hidden': 'true' });
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('webkit-playsinline', '');
  const msg = el('p', { class: 'co-msg', role: 'status', text: 'Starting camera…' });
  const fileId = `arrival-file-${Date.now()}`;
  const fileInput = el('input', {
    id: fileId,
    type: 'file',
    accept: 'image/*',
    capture: 'environment',
    class: 'visually-hidden',
    onchange: (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      closeOverlay();
      confirmArrival(dest, f);
    },
  });
  const fallback = el('label', { for: fileId, class: 'glass-pill co-fallback', hidden: true, text: 'Use camera app' });
  const shutter = el(
    'button',
    {
      type: 'button',
      class: 'shutter',
      'aria-label': `Take a photo of ${dest.name}`,
      disabled: true,
      onclick: () => {
        let frame;
        try {
          frame = frameToJpeg(video);
        } catch {
          msg.textContent = 'The camera is not ready yet. Try again in a moment.';
          msg.hidden = false;
          return;
        }
        closeOverlay();
        confirmArrival(dest, null, frame.image);
      },
    },
    el('span', { class: 'shutter-disc', 'aria-hidden': 'true' }),
  );
  const cancel = btn('Cancel', closeOverlay, 'glass-pill cap-side');
  const node = el(
    'div',
    { class: 'cam-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Photo of ${dest.name}` },
    video,
    el('div', { class: 'co-top' }, el('p', { class: 'glass-pill co-title', text: `Snap ${shortName(dest)} to confirm` })),
    el(
      'div',
      { class: 'co-bottom' },
      el('div', { class: 'co-card' }, msg, fileInput, fallback),
      el('div', { class: 'cap-row' }, cancel, shutter, el('span', { class: 'cap-side-spacer', 'aria-hidden': 'true' })),
    ),
  );
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeOverlay();
  });
  resultRoot.append(node);
  const me = { el: node, stream: null, closed: false, opener };
  overlay = me;
  cancel.focus();

  try {
    const s = await openStream();
    if (me.closed) {
      stopStream(s);
      return;
    }
    me.stream = s;
    video.srcObject = s;
    const ok = await videoReady(video);
    if (me.closed) return;
    if (!ok) throw Object.assign(new Error('error'), { camKind: 'error' });
    msg.hidden = true;
    shutter.disabled = false;
    shutter.focus();
  } catch (err) {
    if (me.closed) return;
    stopStream(me.stream);
    me.stream = null;
    const kind = err && err.camKind;
    msg.textContent =
      kind === 'denied'
        ? 'Camera blocked. Allow camera for this site in your browser settings, or tap “Use camera app”.'
        : kind === 'notfound'
          ? 'No camera found. Tap “Use camera app” to pick a photo.'
          : 'The camera could not start. Tap “Use camera app” instead.';
    msg.hidden = false;
    fallback.hidden = false;
    shutter.hidden = true;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) closeOverlay(); // never leave the camera light on in the background
});

// ---------------------------------------------------------------- arrived (screen 5)

function markArrived(dest, how, shot = null, signboard = '') {
  const start = guideStart && guideStart.destId === dest.id ? guideStart : null;
  const parts = [how === 'photo' ? 'Matched by photo' : 'Marked by you'];
  const d = start && (start.routeM ?? (start.start ? distance(start.start, dest) : null));
  if (d != null) {
    const mins = Math.max(1, Math.ceil((Date.now() - start.t0) / 60000));
    parts.push(`${fmtDistance(d)} in ${mins} min from ${start.fromName || 'your start point'}`);
  }
  promptedFor = dest.id;
  arrival = { stage: 'none' };
  info = null;
  // No photo: leave it out (replaceChildren would show "null").
  arrivedEl.replaceChildren(...[
    el(
      'div',
      { class: 'banner banner-done' },
      el('span', { class: 'banner-icon', html: ICON.pin }),
      el('p', { class: 'banner-text', text: how === 'photo' ? 'Matched by photo' : 'Marked by you' }),
    ),
    shot
      ? el(
          'figure',
          { class: 'arr-photo' },
          el('img', { src: shot, alt: `Your photo of ${dest.name}` }),
          signboard ? el('figcaption', { class: 'arr-sign', text: `Signboard: ${signboard}` }) : null,
        )
      : null,
    el('div', { class: 'arr-tick', html: ICON.bigCheck }),
    el('h2', { class: 'arr-title', role: 'alert', text: `You've arrived at ${shortName(dest)}` }),
    el('p', { class: 'arr-sub', text: parts.join(' · ') }),
    ...(dest.room ? [el('p', { class: 'arr-room', text: roomWords(dest.room) })] : []),
    el('div', { class: 'arr-feedback' }, feedbackRow(dest.id), suggestNameRow(dest)),
    el('div', { class: 'arr-bottom' }, btn('Go somewhere else', () => set({ destination: null, screen: 'identify' }), 'primary-btn')),
  ].filter(Boolean));
  arrivedEl.hidden = false;
  // Without GPS they are now here, so the next route starts here.
  const u = get().user;
  const user = u.picked ? { ...u, lat: dest.lat, lng: dest.lng, picked: { id: dest.id, name: dest.name } } : u;
  set({ user, current: dest, candidates: [], screen: 'arrived' });
}

// ---------------------------------------------------------------- init

function syncDestFlag() {
  // Lets ui.css hide the guide card while browsing the map with no destination,
  // and switch the guide-top backgrounds between map (white) and 3D (glass).
  document.body.dataset.dest = get().destination ? 'set' : 'none';
  document.body.dataset.view = get().view === '3d' ? '3d' : 'map';
}

// Remember the walking-route length for this guidance run (first matching, non-fallback route only).
function captureRouteLength() {
  const r = get().route;
  if (!guideStart || !guideStart.start || guideStart.routeM != null || !r || r.fallback) return;
  if (r.destId !== guideStart.destId || !(r.lengthM > 0)) return;
  guideStart.routeM = r.lengthM;
  rememberTrip();
}

function onScreenOrDest() {
  const s = get();
  const dest = s.destination;
  if (s.screen === 'guide' && dest && (!guideStart || guideStart.destId !== dest.id)) {
    guideStart = { destId: dest.id, fromName: s.current ? shortName(s.current) : null, start: originNow(), t0: Date.now(), routeM: null };
  }
  captureRouteLength();
  rememberTrip();
  renderGuidebar();
  renderGuide();
  checkArrival();
}

function init() {
  if (!resultRoot) return;
  resultRoot.replaceChildren(identifyEl, guideEl, arrivedEl);
  renderIdentify();
  renderGuidebar();
  syncDestFlag();

  document.addEventListener('wayfinder:photo', (e) => {
    if (e.detail && e.detail.image) locate(e.detail);
  });

  subscribe((_s, patch) => {
    if (overlay && ('destination' in patch || ('screen' in patch && get().screen !== 'guide'))) closeOverlay();
    if ('view' in patch) syncDestFlag();
    if ('destination' in patch) {
      syncDestFlag();
      const dest = get().destination;
      if (!dest || dest.id !== promptedFor) {
        // New or cleared destination: re-arm arrival.
        promptedFor = null;
        arrival = { stage: 'none' };
      }
      if (!dest) {
        guideStart = null;
        clearTrip(storage());
      }
      if (resume) {
        resume = null;
        renderIdentify();
      }
    }
    if ('screen' in patch && get().screen === 'arrived') clearTrip(storage());
    if ('destination' in patch || 'screen' in patch) onScreenOrDest();
    else if ('route' in patch) captureRouteLength();
    else if ('user' in patch) {
      renderGuide();
      checkArrival();
    }
  });

  // The last moment a phone is sure to give us before it closes the app.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) rememberTrip();
  });

  onScreenOrDest();
  offerTrip();
}

init();
