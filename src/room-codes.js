// Room codes typed in search, e.g. "JQB 19", "JQB19", "NNB LT1", "KAB F2", "N block 2" (#36,
// decisions.md D27). Pure: no DOM, no network.
// A building is read as the start of a room code only when it is written by a short name
// ("JQB", "NNB", "KAB", "GCB", "N Block") or the text says "Room", "Rm", "LT" or "Lab" ("Maths room 12").
// Otherwise "MATH 123", "LAW 101" or "STAT 111" would be rooms, when they are courses.
// The building part is read with the venue-alias rules (data/venue-aliases.json, src/venues.js),
// so every spelling STS uses for a building works here too. What is left must be a room code.
// Floor and entrance come only from data/rooms.json (#35), which is filled in on campus.

import { normaliseVenue } from './venues.js';

// Words around a room that say nothing about which room it is.
const NOISE = new Set(['BUILDING', 'BLDG', 'BLD', 'DEPT', 'DEP', 'DEPARTMENT', 'OF', 'THE', 'UG', 'LECTURE', 'MAIN', 'SCHOOL', 'AND', 'AT', 'IN']);
const FLOOR_RE = /\b(GROUND|FIRST|SECOND|THIRD|FOURTH|1ST|2ND|3RD|4TH)\s*FLOOR\b/g;

// Short building names that, with a number after them, mean a room. Besides these, every short
// place name or alias (placePrefixes) counts.
const SHORT_BUILDINGS = new Set(['JQB', 'NNB', 'KAB', 'GCB', 'N BLOCK', 'NEW N BLOCK', 'NEWN BLOCK', 'UGCS']);
// The text names a room itself: "ROOM 12", "RM 12", "LT 1", "LAB 2".
const ROOM_WORD_RE = /^(ROOM|RM|LT|LAB)\b/;

// Short place names and aliases ("JQB", "NNB", "KAB", "BALME"): 3 to 5 letters, in capitals.
// Course-code search (D28) uses the same set to tell a room ("JQB 190") from a course.
export function placePrefixes(places) {
  const out = new Set();
  for (const p of places || []) {
    for (const n of [p.name, ...(p.aliases || [])]) {
      if (typeof n === 'string' && /^[A-Za-z]{3,5}$/.test(n.trim())) out.add(n.trim().toUpperCase());
    }
  }
  return out;
}

const shortCache = new WeakMap();
function shortNames(places) {
  if (!Array.isArray(places)) return SHORT_BUILDINGS;
  if (!shortCache.has(places)) shortCache.set(places, new Set([...SHORT_BUILDINGS, ...placePrefixes(places)]));
  return shortCache.get(places);
}

// The room part -> { label, key } or null. label is what the student sees, key what rooms.json uses.
export function readRoom(rest) {
  const s = rest.trim();
  let m;
  if ((m = s.match(/^(?:ROOM|RM|R)\s*([A-Z]?\d{1,4}[A-Z]?)$/))) return { label: `Room ${m[1]}`, key: m[1] };
  if ((m = s.match(/^LAB\s*(\d{1,3}[A-Z]?)$/))) return { label: `Lab ${m[1]}`, key: `LAB${m[1]}` };
  if ((m = s.match(/^LT\s*(\d{1,2}[A-Z]?)$/))) return { label: `LT${m[1]}`, key: `LT${m[1]}` };
  if ((m = s.match(/^([A-Z]{1,2}) ([A-Z]{1,2})\s*(\d{1,3}[A-Z]?)$/))) return { label: `${m[1]}-${m[2]}${m[3]}`, key: `${m[1]}${m[2]}${m[3]}` };
  if ((m = s.match(/^([A-Z]{1,2})\s*(\d{1,4}[A-Z]?)$/))) return { label: `${m[1]}${m[2]}`, key: `${m[1]}${m[2]}` };
  if ((m = s.match(/^(\d{1,4}[A-Z]?)$/))) return { label: `Room ${m[1]}`, key: m[1] };
  return null;
}

// A rooms.json key, compared the same way whatever spaces or "Room" it was written with.
export const roomKey = (k) => String(k || '').toUpperCase().replace(/^(ROOM|RM)\b/, '').replace(/[^A-Z0-9]/g, '');

// Typed text -> { place_id, room, key, floor, entrance, note } or null when it isn't a room code.
// rules: venue-aliases rules. rooms: data/rooms.json (place_id -> room -> { floor, entrance, note }).
// places (optional): when no rule names the building, a place's name or alias at the start does
// ("KAB F2": KAB is an alias of the K. A. Busia Building).
// floor, entrance and note are null unless rooms.json has them.
export function parseRoomCode(text, rules, rooms = {}, places = []) {
  // "JQB19" -> "JQB 19": split letters from the digits after them, so the building's \b rules match.
  const name = normaliseVenue(text).replace(/([A-Z])(\d)/g, '$1 $2');
  if (!name || name.length > 60) return null;
  for (const rule of rules || []) {
    if (rule.kind !== 'place' || !rule.place_id) continue;
    const m = new RegExp(rule.match).exec(name);
    if (!m) continue;
    // Take whole words: "MATHS" matched by \bMATH goes as a whole.
    let start = m.index;
    let end = m.index + m[0].length;
    while (start > 0 && name[start - 1] !== ' ') start -= 1;
    while (end < name.length && name[end] !== ' ') end += 1;
    // The building, but no room (or words we can't read): plain search handles it.
    return withRoom(rule.place_id, name.slice(start, end), `${name.slice(0, start)} ${name.slice(end)}`, rooms, places);
  }
  // No rule: the longest place name or alias the text starts with.
  let best = null;
  for (const place of places || []) {
    for (const n of [place.name, ...(place.aliases || [])]) {
      const a = normaliseVenue(n).replace(/([A-Z])(\d)/g, '$1 $2');
      if (a.length >= 2 && name.startsWith(`${a} `) && (!best || a.length > best.a.length)) best = { a, id: place.id };
    }
  }
  return best ? withRoom(best.id, best.a, name.slice(best.a.length), rooms, places) : null;
}

// building: the words that named the building. They must be a short name, or the rest must
// say "Room" (or Rm, LT, Lab) itself.
function withRoom(placeId, building, restText, rooms, places) {
  const rest = restText
    .replace(FLOOR_RE, ' ')
    .replace(/\bBATCH \d+\b/g, ' ')
    .split(' ')
    .filter((w) => w && !NOISE.has(w))
    .join(' ');
  if (!shortNames(places).has(building.trim()) && !ROOM_WORD_RE.test(rest)) return null;
  const room = readRoom(rest);
  if (!room) return null;
  const known = lookupRoom(rooms, placeId, room.key);
  return {
    place_id: placeId,
    room: room.label,
    key: room.key,
    floor: known ? known.floor || null : null,
    entrance: known ? known.entrance || null : null,
    note: known ? known.note || null : null,
  };
}

export function lookupRoom(rooms, placeId, key) {
  const forPlace = rooms && typeof rooms === 'object' ? rooms[placeId] : null;
  if (!forPlace || typeof forPlace !== 'object') return null;
  const k = roomKey(key);
  for (const [name, info] of Object.entries(forPlace)) {
    if (!name.startsWith('_') && roomKey(name) === k && info && typeof info === 'object') return info;
  }
  return null;
}

// The row under the building in search: "Room 19 · First floor" or "Room 19 (floor not known yet)".
export function roomDetail(r) {
  if (!r) return '';
  return r.floor ? `${r.room} · ${r.floor}` : `${r.room} (floor not known yet)`;
}

const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);

// The last step of the walk: which door, and where the room is.
//   "Go in by the north door. Room 19 is on the first floor."
//   "Room 19: floor not known yet."
export function roomWords(r) {
  if (!r) return '';
  const where = r.floor ? `${r.room} is on the ${lowerFirst(r.floor)}.` : `${r.room}: floor not known yet.`;
  const door = r.entrance ? `Go in by the ${lowerFirst(r.entrance.replace(/^the\s+/i, ''))}. ` : '';
  const note = r.note ? ` ${r.note}` : '';
  return `${door}${where}${note}`;
}
