// The trip being walked: is "I'm here" believable (#61), is a photo match sure enough
// (#63), and the copy on the phone that survives closing the app (#62). Pure functions,
// used by flow.js. See contract/decisions.md D29.

import { distance, distanceToPlace, usableFix } from './geo.js';

export const TRIP_KEY = 'cw-trip';
const TRIP_VERSION = 1;
export const TRIP_MAX_AGE_MS = 2 * 60 * 60 * 1000;

const GOOD_ACCURACY_M = 50; // worse than this can rule a place out, never in
const MARGIN_M = 30;        // outlines are drawn by hand, and people stop short of the door
const MARGIN_PIN_M = 60;    // the place is only a pin in its middle, with no outline
const NEAR_PLACE_M = 60;    // only name a place the student could really be at
const SURE_MATCH = 0.6;
const SURE_NO = 0.75;        // under this, "not a match" is a guess: there may be no reference photo

// Metres to where the walk ends: the nearest known door (D31), else the building itself.
// Without this, passing the back of a building would count as getting there.
export function metresToArrive(p, dest) {
  const doors = Array.isArray(dest.entrances) ? dest.entrances : [];
  return doors.length ? Math.min(...doors.map((d) => distance(p, d))) : distanceToPlace(p, dest);
}

// What GPS says when the student taps "I'm here" at dest:
//   { verdict: 'here' }
//   { verdict: 'away', metres, near }  metres to dest; near = the place they look closer to, or null
//   { verdict: 'unsure' }              no GPS, or too rough to tell
export function checkHere(user, dest, places = []) {
  // A place the student picked is their own word, not a reading of where they are.
  if (!user || user.picked || !usableFix(user) || !Number.isFinite(user.accuracy)) return { verdict: 'unsure' };
  const metres = distanceToPlace(user, dest);
  const margin = dest.outline && dest.outline.length >= 3 ? MARGIN_M : MARGIN_PIN_M;
  if (metres > user.accuracy + margin) {
    let near = null;
    let best = Math.min(metres, NEAR_PLACE_M);
    for (const p of places) {
      if (p.id === dest.id) continue;
      const d = distanceToPlace(user, p);
      if (d < best) {
        best = d;
        near = p;
      }
    }
    return { verdict: 'away', metres, near };
  }
  if (user.accuracy <= GOOD_ACCURACY_M && metres <= Math.max(margin, user.accuracy)) return { verdict: 'here' };
  return { verdict: 'unsure' };
}

// The /api/confirm reply as 'yes' | 'unsure' | 'no'.
export function photoVerdict(data) {
  if (!data) return 'no';
  const sure = typeof data.confidence === 'number' ? data.confidence : null;
  if (data.match === true) return sure !== null && sure >= SURE_MATCH ? 'yes' : 'unsure';
  return sure !== null && sure < SURE_NO ? 'unsure' : 'no';
}

// The room a trip was heading for (D27), or null. Only its own text fields are kept.
function cleanRoom(r) {
  if (!r || typeof r.room !== 'string' || !r.room) return null;
  const text = (v) => (typeof v === 'string' && v ? v : null);
  return { room: r.room, floor: text(r.floor), entrance: text(r.entrance), note: text(r.note) };
}

// trip: { destId, room, pickedId, fromName, t0, routeM }. No GPS position is ever saved.
// Storage can be missing, off or full; the trip then just isn't remembered.
export function saveTrip(storage, trip, now = Date.now()) {
  try {
    const { destId, room = null, pickedId = null, fromName = null, t0 = now, routeM = null } = trip;
    storage.setItem(TRIP_KEY, JSON.stringify({ v: TRIP_VERSION, destId, room: cleanRoom(room), pickedId, fromName, t0, routeM, savedAt: now }));
  } catch {
    /* not remembered */
  }
}

export function clearTrip(storage) {
  try {
    storage.removeItem(TRIP_KEY);
  } catch {
    /* nothing to clear */
  }
}

// The saved trip, or null when there is none, it is broken, or it is too old to offer.
export function loadTrip(storage, now = Date.now()) {
  let t;
  try {
    t = JSON.parse(storage.getItem(TRIP_KEY));
  } catch {
    return null;
  }
  if (!t || t.v !== TRIP_VERSION || typeof t.destId !== 'string' || !Number.isFinite(t.savedAt)) return null;
  if (now - t.savedAt > TRIP_MAX_AGE_MS) return null;
  return {
    destId: t.destId,
    room: cleanRoom(t.room),
    pickedId: typeof t.pickedId === 'string' ? t.pickedId : null,
    fromName: typeof t.fromName === 'string' ? t.fromName : null,
    t0: Number.isFinite(t.t0) ? t.t0 : t.savedAt,
    routeM: Number.isFinite(t.routeM) ? t.routeM : null,
  };
}
