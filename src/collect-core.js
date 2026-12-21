// What the campus team collects with /collect.html (#30, #31, #35, decisions.md D36), and how
// several phones' notes become the app's data. Pure; used by collect.js and import-collected.js.

import { roomKey } from './room-codes.js';
import { distance, distanceToPlace } from './geo.js';

export const COLLECT_KEY = 'cw-collect';
export const FLOORS = ['Basement', 'Ground floor', 'First floor', 'Second floor', 'Third floor', 'Fourth floor'];
export const FIRST = ['jqb', 'n-block', 'new-n-block-nnb', 'gcb-lecture-building', 'business-school', 'ugbs-graduate-campus', 'k-a-busia-building-kab'];
export const DOOR_FAR_M = 150; // same limit as scripts/place-fixes.js
const SAME_DOOR_M = 12; // two phones' GPS at one door

export const emptyStore = () => ({ v: 1, buildings: {}, ui: { view: 'list' } });

export function loadCollected(storage) {
  try {
    const s = JSON.parse(storage.getItem(COLLECT_KEY));
    if (s && s.v === 1 && s.buildings) return { ...emptyStore(), ...s };
  } catch { /* nothing saved, or broken */ }
  return emptyStore();
}

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const namesOf = (s) => String(s ?? '').split(',').map(clean).filter(Boolean);

// The file a phone sends: only what was collected, not where the screen was. photos: door id ->
// JPEG data URL. They travel inside the file because chat apps rename and shrink pictures.
export const exportText = (store, now = new Date(), photos = {}) =>
  JSON.stringify({
    wayfinder: 'collected', v: 1, at: now.toISOString(),
    buildings: Object.values(store.buildings).filter(hasNotes).map((b) => ({ ...b, doors: b.doors.map((d) => (photos[d.id] ? { ...d, photo: photos[d.id] } : d)) })),
  }, null, 1);

export const hasNotes = (b) => !!(b.isNew || b.doors.length || b.rooms.length || clean(b.names));

// Text of one sent file (or a pasted chat message holding it) -> its buildings.
export function readExport(text) {
  const from = text.indexOf('{'), to = text.lastIndexOf('}');
  const j = from >= 0 ? JSON.parse(text.slice(from, to + 1)) : null;
  if (j?.wayfinder !== 'collected' || !Array.isArray(j.buildings)) throw new Error('not a file from the collect page');
  return j.buildings;
}

const slug = (s) => clean(s).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// The door photos in one sent file, as [{ name, base64 }], named by building and door.
export function photoFiles(buildings) {
  const out = [];
  const used = new Set();
  for (const b of buildings) for (const d of b.doors) {
    const base64 = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/.exec(d.photo || '')?.[1];
    if (!base64) continue;
    const stem = `${slug(b.name) || 'building'}--${slug(d.name) || 'door'}`;
    let name = stem;
    for (let n = 2; used.has(name); n++) name = `${stem}-${n}`;
    used.add(name);
    out.push({ name: `${name}.jpg`, base64 });
  }
  return out;
}

// lists: readExport results, one per phone. Adds them to place-fixes.json and rooms.json
// (returned as new objects). Nothing already there, and nothing two phones disagree on, is
// overwritten: those are in problems, for a person to settle.
export function mergeCollected(lists, { places, placeFixes, rooms }) {
  const out = { placeFixes: structuredClone(placeFixes), rooms: structuredClone(rooms) };
  const { fixes } = out.placeFixes;
  const add = (out.placeFixes.add ??= {});
  const problems = [];
  const count = { doors: 0, rooms: 0, names: 0, places: 0 };
  const fresh = new Set(); // rooms written in this run, to tell a clash between phones
  const byId = new Map(places.map((p) => [p.id, p]));

  for (const b of lists.flat()) {
    const title = clean(b.name);
    let id = b.id;
    if (b.isNew) {
      id = slug(title);
      if (!id) { problems.push('a new building has no name'); continue; }
      if (!byId.has(id)) {
        const first = b.at || b.doors.find((d) => Number.isFinite(d.lat));
        if (!first) { problems.push(`${title}: new building with no location`); continue; }
        add[id] = { name: title, category: 'lecture', aliases: [], at: [first.lat, first.lng] };
        byId.set(id, { id, name: title, aliases: [], lat: first.lat, lng: first.lng, outline: [] });
        count.places++;
      }
    }
    const place = byId.get(id);
    if (!place) { problems.push(`${title}: no place "${id}"`); continue; }
    const target = add[id] || (fixes[id] ??= {});

    for (const n of namesOf(b.names)) {
      const known = [place.name, ...place.aliases, ...(target.aliases || [])].some((a) => a.toLowerCase() === n.toLowerCase());
      if (!known) { (target.aliases ??= []).push(n); count.names++; }
    }

    const doorFix = b.doors.length ? (fixes[id] ??= {}) : null;
    for (const d of b.doors) {
      const name = clean(d.name);
      if (!Number.isFinite(d.lat) || !Number.isFinite(d.lng)) { problems.push(`${title}: door "${name}" has no location`); continue; }
      const far = distanceToPlace(d, place);
      if (far > DOOR_FAR_M) { problems.push(`${title}: door "${name}" is ${Math.round(far)} m from the building`); continue; }
      const list = (doorFix.entrances ??= []);
      const same = list.find(([lat, lng, n]) => distance({ lat, lng }, d) < SAME_DOOR_M || (n || '').toLowerCase() === name.toLowerCase());
      if (same) {
        if (distance({ lat: same[0], lng: same[1] }, d) >= SAME_DOOR_M) problems.push(`${title}: door "${name}" was recorded in two places; the first is kept`);
        continue;
      }
      list.push([Number(d.lat.toFixed(6)), Number(d.lng.toFixed(6)), name]);
      count.doors++;
    }
    if (doorFix && !Object.keys(doorFix).length) delete fixes[id];
    if (fixes[id] && !Object.keys(fixes[id]).length) delete fixes[id];

    for (const r of b.rooms) {
      const info = Object.fromEntries([['floor', r.floor], ['entrance', r.door], ['note', r.hint]].map(([k, v]) => [k, clean(v)]).filter(([, v]) => v));
      for (const label of [clean(r.room), ...namesOf(r.aka)]) {
        const key = roomKey(label);
        if (!key) continue;
        const here = (out.rooms[id] ??= {});
        const old = Object.keys(here).find((k) => roomKey(k) === key);
        if (old === undefined) {
          here[label] = { ...info };
          fresh.add(`${id}|${key}`);
          count.rooms++;
          continue;
        }
        for (const [k, v] of Object.entries(info)) {
          if (!here[old][k]) here[old][k] = v;
          else if (k !== 'note' && here[old][k].toLowerCase() !== v.toLowerCase()) {
            problems.push(`${title}, room ${label}: ${k} is "${here[old][k]}" ${fresh.has(`${id}|${key}`) ? 'in one file' : 'in the app'} and "${v}" in another; the first is kept`);
          }
        }
      }
    }
  }
  return { ...out, problems, count };
}

// One entry per line, as the hand-edited file is laid out.
const lines = (obj, pad) => {
  const all = Object.entries(obj).map(([k, v]) => `${pad}  ${JSON.stringify(k)}: ${JSON.stringify(v).replace(/([:,])(?=(?:[^"\\]|\\.|"(?:[^"\\]|\\.)*")*$)/g, '$1 ').replace(/^\{(.+)\}$/, '{ $1 }')}`);
  return all.length ? `{\n${all.join(',\n')}\n${pad}}` : '{}';
};
export const formatFixes = ({ _help, add, fixes }) => `{\n  "_help": ${JSON.stringify(_help)},\n  "add": ${lines(add, '  ')},\n  "fixes": ${lines(fixes, '  ')}\n}\n`;
export const formatRooms = (rooms) => `${JSON.stringify(rooms, null, 2)}\n`;
