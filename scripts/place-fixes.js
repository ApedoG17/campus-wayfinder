// Pure helpers for correcting place data: the teaching categories, worked out from a
// name, and the hand corrections in data/place-fixes.json. Used by fetch_places.js and
// fix_places.js.

import { distanceToPlace, pointInPolygon } from '../src/geo.js';

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// 'lecture' is only for places with lecture rooms to look for; schools, colleges,
// departments and laboratories are 'academic'. null when the name says neither.
export function teachingCategory(name) {
  if (/\blecture (hall|theatre|building|block)|\blt\b|classroom|auditorium/i.test(name)) return 'lecture';
  if (/school|faculty|college|laborator|\blabs?\b|\bdep'?t\b|department|institute|science|statistics|math|chemistry|physics|biology|\blaw\b/i.test(name)) return 'academic';
  return null;
}

const DOOR_MAX_M = 150; // a door farther than this from its building is a typing mistake

// [[lat, lng, "main door, west side"], ...] -> [{ lat, lng, name? }], as places.json has it.
const doorsOf = (list) => list.map(([lat, lng, name]) => ({ lat, lng, ...(name ? { name } : {}) }));

// A place added by hand (#30): at is its [lat, lng]; the rest is as in places.json.
function newPlace(id, { name, category = 'other', aliases = [], at, description = '' }) {
  return { id, name, aliases: [...aliases], category, lat: at[0], lng: at[1], outline: [], description, photo: null };
}

const isPoint = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

// Applies the corrections to a list of places, in place order, after adding the places
// OpenStreetMap doesn't have (add, by id). Returns the new list and a log of what changed.
// Running it twice changes nothing more.
export function applyFixes(places, fixes, add = {}) {
  const log = [];
  places = [...places];
  for (const [id, a] of Object.entries(add)) {
    const i = places.findIndex((p) => p.id === id);
    if (!a.name || !isPoint(a.at)) { log.push(`"${id}": a new place needs name and at: [lat, lng]`); continue; }
    const made = newPlace(id, a);
    // Added before: keep only what was found out since (a photo).
    if (i < 0) places.push(made);
    else if (places[i].outline.length) log.push(`"${id}" is in OpenStreetMap now: take it out of "add"`);
    else places[i] = { ...made, photo: places[i].photo };
  }
  const byId = new Map(places.map((p) => [p.id, p]));
  const gone = new Set();
  const addAliases = (p, names) => {
    const seen = new Set([norm(p.name), ...p.aliases.map(norm)]);
    for (const n of names) if (n && !seen.has(norm(n))) { p.aliases.push(n); seen.add(norm(n)); }
  };

  for (const [id, f] of Object.entries(fixes)) {
    const p = byId.get(id);
    if (!p) {
      if (!f.into) log.push(`no place "${id}"`);
      continue;
    }
    if (f.into) {
      const keep = byId.get(f.into);
      if (!keep) { log.push(`"${id}": no place "${f.into}" to merge into`); continue; }
      addAliases(keep, [p.name, ...p.aliases, ...(f.aliases || [])]);
      if (!keep.outline.length && p.outline.length) Object.assign(keep, { outline: p.outline, lat: p.lat, lng: p.lng });
      gone.add(id);
      log.push(`"${id}" merged into "${f.into}"`);
      continue;
    }
    if (f.name && f.name !== p.name) {
      const old = p.name;
      p.name = f.name;
      p.aliases = p.aliases.filter((a) => norm(a) !== norm(f.name));
      if (norm(old) !== norm(f.name)) addAliases(p, [old]);
    }
    if (f.category) p.category = f.category;
    if (f.tags) p.tags = f.tags.filter((t) => t !== p.category);
    if (f.drop) p.aliases = p.aliases.filter((a) => !f.drop.some((d) => norm(d) === norm(a)));
    if (f.aliases) addAliases(p, f.aliases);
    if (f.at) {
      if (!isPoint(f.at)) log.push(`"${id}": at must be [lat, lng]`);
      else {
        [p.lat, p.lng] = f.at;
        // The pin moved off the building that was drawn: that drawing is of something else.
        if (p.outline.length && !pointInPolygon(p, p.outline)) {
          p.outline = [];
          log.push(`"${id}": the corrected pin is outside its outline, so the outline is dropped`);
        }
      }
    }
    if (f.entrances) {
      const good = f.entrances.filter((e) => isPoint(e) && distanceToPlace({ lat: e[0], lng: e[1] }, p) <= DOOR_MAX_M);
      if (good.length < f.entrances.length) log.push(`"${id}": ${f.entrances.length - good.length} entrance(s) left out, not [lat, lng] within ${DOOR_MAX_M} m of it`);
      if (good.length) p.entrances = doorsOf(good);
      else delete p.entrances;
    }
  }
  return { places: places.filter((p) => !gone.has(p.id)), log };
}
