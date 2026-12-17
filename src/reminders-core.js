// Exam reminders (#40, decisions.md D25): when to leave for each paper, and the reminder
// the phone asks the server to push. Pure: no DOM, no network, no storage of its own.
// Privacy: only { key, send_at } ever leaves the phone. The text (course code, room, start
// place) stays here and is shown by the service worker from IndexedDB.

import { distance, usableFix } from './geo.js';
import { walkMinutes } from './search.js';
import { chosenVenue, isFolded, startsAt } from './exams-core.js';

export const SETTINGS_KEY = 'cw-reminders';
export const SPOT_KEY = 'cw-last-spot';
export const SEAT_MIN = 15; //        finding your seat
export const NOTIFY_BEFORE_MIN = 10; // the reminder comes this long before "leave by"
export const STRAIGHT_FACTOR = 1.3; // paths are longer than the straight line
export const MAX_AHEAD_DAYS = 120; // the server takes send times up to this far ahead
export const MAX_REMINDERS = 40;
const MIN_LEAD_MS = 60000; // a send time must still be in the future when it reaches the server
const MIN = 60000;
const DAY_MS = 86400000;
const SPOT_MOVE_M = 100; // a new fix replaces the saved spot when this far from it...
const SPOT_AGE_MS = 3600000; // ...or when the saved one is this old
const NEAR_M = 300;
const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;

// ---------------------------------------------------------------- the start

// The spot to save from a GPS fix, or null. Only real fixes count (not a place the student
// picked), and only when usableFix says distances can start there.
export function spotFromFix(user, saved, now) {
  if (!user || user.picked || !usableFix(user)) return null;
  if (saved && Number.isFinite(saved.at) && now - saved.at < SPOT_AGE_MS && distance(saved, user) < SPOT_MOVE_M) return null;
  return { lat: user.lat, lng: user.lng, at: now };
}

// A saved spot from storage, or null.
export function readSpot(raw) {
  if (!raw || typeof raw !== 'object' || !Number.isFinite(raw.lat) || !Number.isFinite(raw.lng)) return null;
  return { lat: raw.lat, lng: raw.lng, at: Number.isFinite(raw.at) ? raw.at : 0 };
}

export const LAST_SPOT = 'your last known spot';

// What to call a spot: "Balme Library" when inside it, "near Balme Library" when close,
// else "your last known spot". contains(places, p) is route-core's placeContaining.
export function spotName(spot, places, contains = () => null) {
  if (!spot) return LAST_SPOT;
  const inside = contains(places, spot);
  if (inside && inside.name) return inside.name;
  let best = null;
  let bestM = NEAR_M;
  for (const p of places || []) {
    if (!p || !p.name || !p.description || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    const m = distance(spot, p);
    if (m < bestM) { best = p; bestM = m; }
  }
  return best ? `near ${best.name}` : LAST_SPOT;
}

// The "Leave from" line: the picked place, or "My last known spot", with where that is when
// it has a name ("My last known spot (near Balme Library)"). Never says the spot twice.
export function startLabel(choice, start) {
  if (choice && choice.kind === 'place') return choice.name || (start && start.name) || 'A place you picked';
  const where = start && start.name && start.name !== LAST_SPOT ? start.name : '';
  return where ? `My last known spot (${where})` : 'My last known spot';
}

// Where the walk starts: { lat, lng, name, kind } or null.
//   choice: { kind: 'place', id, name } | { kind: 'last' }
export function startPoint(choice, { places = [], spot = null, contains } = {}) {
  if (choice && choice.kind === 'place') {
    const p = (places || []).find((x) => x.id === choice.id);
    if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return null;
    return { lat: p.lat, lng: p.lng, name: p.name || choice.name, kind: 'place', place: p };
  }
  const s = readSpot(spot);
  return s ? { lat: s.lat, lng: s.lng, name: spotName(s, places, contains), kind: 'last' } : null;
}

// ---------------------------------------------------------------- the walk

// Walking minutes from start to place. metresTo(start, place) gives the walking route's
// length, or null when there is no real route: then the straight line x 1.3.
export function walkFor(start, place, metresTo = () => null) {
  let m = null;
  try { m = metresTo(start, place); } catch { m = null; }
  const real = Number.isFinite(m) && m >= 0;
  const metres = real ? m : distance(start, place) * STRAIGHT_FACTOR;
  return { metres, minutes: walkMinutes(metres), route: real };
}

// ---------------------------------------------------------------- keys

// The sitting a key belongs to: the paper, on that date at that time. A paper that moves
// gets a new key, so a reminder already sent for the old time never blocks the new one.
export const sittingKey = (p) => `${p.id}|${p.date}|${p.time}`;

export const validKey = (k) => typeof k === 'string' && KEY_RE.test(k);

// A random key: 16 bytes as base64url (22 characters). random(n) gives n random bytes.
export function newKey(random) {
  const bytes = random(16);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  const b64 = typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'binary').toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Keys for these papers: a saved key stays, a new sitting gets a new one, and keys for
// sittings no longer listed are dropped.
export function assignKeys(papers, saved, random) {
  const out = {};
  for (const p of papers) {
    const s = sittingKey(p);
    const k = saved && saved[s];
    out[s] = validKey(k) ? k : newKey(random);
  }
  return out;
}

// ---------------------------------------------------------------- the plan

const pad = (n) => String(n).padStart(2, '0');
// 06:50 UTC (Ghana time) -> '6:50'
export function clock(ms) {
  const d = new Date(ms);
  return `${d.getUTCHours() % 12 || 12}:${pad(d.getUTCMinutes())}`;
}

// Leave and notify times for one paper, in ms.
export function leaveTimes(paperStart, walkMin) {
  const leaveAt = paperStart - (walkMin + SEAT_MIN) * MIN;
  return { leaveAt, notifyAt: leaveAt - NOTIFY_BEFORE_MIN * MIN };
}

// Why a paper gets no reminder, or null when it gets one:
//   'past' | 'no_time' | 'folded' | 'no_venue' | 'no_start' | 'too_late' | 'too_far_ahead'
// placeOf(venue) -> the place object (with lat/lng) for a venue's place_id, or null.
//
// Returns { reminders: [{ key, send_at, paperId, title, body }], leave: { [paperId]: { leaveAt, walkMin, text } },
//           skipped: { [paperId]: reason }, keys }.
// `reminders` is what gets synced (key + send_at) and written to IndexedDB (key, paperId, title, body).
// `leave` has every upcoming paper with a leave time, even one whose reminder time has gone,
// so the list can still say "Leave by 6:50".
export function planReminders({ papers, index = '', now, start, placeOf, metresTo, keys = {}, random }) {
  const reminders = [];
  const leave = {};
  const skipped = {};
  const live = (papers || []).filter((p) => p && !p.deleted);
  const nextKeys = assignKeys(live, keys, random);
  for (const p of live) {
    const t = startsAt(p);
    if (t === null || !p.time) { skipped[p.id] = 'no_time'; continue; }
    if (t <= now) { skipped[p.id] = 'past'; continue; }
    if (isFolded(p, index)) { skipped[p.id] = 'folded'; continue; }
    const { venue } = chosenVenue(p, index);
    const place = venue && venue.place_id ? placeOf(venue) : null;
    if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lng)) { skipped[p.id] = 'no_venue'; continue; }
    if (!start) { skipped[p.id] = 'no_start'; continue; }
    const walk = walkFor(start, place, metresTo);
    const { leaveAt, notifyAt } = leaveTimes(t, walk.minutes);
    const title = `Leave by ${clock(leaveAt)} for ${p.code}`;
    const body = `${venue.name} · ${walk.minutes} min walk from ${start.name}`;
    leave[p.id] = { leaveAt, walkMin: walk.minutes, text: `Leave by ${clock(leaveAt)}` };
    if (notifyAt < now + MIN_LEAD_MS) { skipped[p.id] = 'too_late'; continue; }
    if (notifyAt > now + MAX_AHEAD_DAYS * DAY_MS) { skipped[p.id] = 'too_far_ahead'; continue; }
    reminders.push({ key: nextKeys[sittingKey(p)], send_at: new Date(notifyAt).toISOString(), paperId: p.id, title, body });
  }
  reminders.sort((a, b) => a.send_at.localeCompare(b.send_at));
  return { reminders: reminders.slice(0, MAX_REMINDERS), leave, skipped, keys: nextKeys };
}

// What a paper says when it gets no reminder, for the reasons a student can act on or should
// know about; '' for the rest (a past or folded paper, no time, too far ahead, no start yet).
const SKIP_NOTES = {
  too_late: 'Too late for a reminder',
  no_venue: 'No reminder: no room to walk to',
};
export const skipNote = (reason) => SKIP_NOTES[reason] || '';

// The generic text when the phone has no text for a key.
export const GENERIC = { title: 'Exam coming up', body: 'You have an exam coming up. Open Wayfinder.' };

// ---------------------------------------------------------------- settings

export function readSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const start = r.start && r.start.kind === 'place' && typeof r.start.id === 'string'
    ? { kind: 'place', id: r.start.id, name: typeof r.start.name === 'string' ? r.start.name : '' }
    : { kind: 'last' };
  const keys = {};
  if (r.keys && typeof r.keys === 'object') for (const [k, v] of Object.entries(r.keys)) if (validKey(v)) keys[k] = v;
  return { on: r.on === true, start, keys };
}
