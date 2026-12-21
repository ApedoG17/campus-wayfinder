// /collect.html: the campus team's form for doors and rooms (D36). Everything is saved on this
// phone as it is typed; "Send" shares it as a file. Nothing goes to a server.

import { COLLECT_KEY, DOOR_FAR_M, FIRST, FLOORS, exportText, hasNotes, loadCollected } from './collect-core.js';
import { roomKey } from './room-codes.js';
import { distanceToPlace } from './geo.js';
import { searchPlaces } from './search.js';
import { drawBasemap } from './basemap.js';
import { dropPhotos, getPhoto, photoIds, putPhoto, shrink, toDataUrl } from './collect-photos.js';

const root = document.getElementById('collect');
const GPS_MS = 12000; // keep the best reading of this long
const GOOD_M = 6;     // good enough to stop early
const POOR_M = 20;

const store = loadCollected(localStorage);
let places = [];
let gps = null; // the running watch
let saveFailed = false;
let photos = new Set(); // ids of the doors that have a photo
let campus = null; // the app's own map, for when street tiles don't load
let offline = '';  // whether this page opens with no signal

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
function save() {
  try { localStorage.setItem(COLLECT_KEY, JSON.stringify(store)); saveFailed = false; } catch { saveFailed = true; }
}
function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class' || k.includes('-') || k === 'for' || k === 'role') n.setAttribute(k, v);
    else n[k] = v;
  }
  n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return n;
}
const btn = (text, onclick, cls = '') => h('button', { type: 'button', class: cls, onclick }, text);
const say = (text, cls = 'muted') => h('p', { class: cls }, text);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// A delete that needs a second tap, because a slip in the field costs a walk back.
function deleteBtn(what, done) {
  const b = btn(`Delete ${what}`, () => {
    if (b.dataset.sure) { done(); return; }
    b.dataset.sure = '1';
    b.textContent = `Tap again to delete ${what}`;
  }, 'link del');
  return b;
}

// Saves this page and what it loaded, so it opens again with no signal. sw.js serves it.
async function keepForOffline() {
  if (!('serviceWorker' in navigator) || !('caches' in window)) return;
  try {
    await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    navigator.storage?.persist?.().catch(() => {});
    const loaded = performance.getEntriesByType('resource').map((r) => r.name)
      .filter((u) => u.startsWith('https://unpkg.com/leaflet@') || (u.startsWith(location.origin) && /^\/(src|data|icons)\//.test(new URL(u).pathname)));
    const cache = await caches.open('cw-collect');
    await Promise.all([...new Set(['/collect.html', ...loaded])].map(async (u) => {
      const r = await fetch(u, { cache: 'no-cache' });
      if (!r.ok) throw new Error(String(r.status));
      await cache.put(u, r);
    }));
    offline = 'Ready: this page now opens with no signal too.';
  } catch {
    offline = (await caches.match('/collect.html').catch(() => null)) ? 'Ready: this page opens with no signal too.' : '';
  }
  if (store.ui.view === 'list' && !document.getElementById('q')?.value) render();
}

// Photos of doors that were deleted, or never saved, are removed.
function prunePhotos() {
  const keep = new Set(Object.values(store.buildings).flatMap((b) => b.doors.map((d) => d.id)));
  if (store.ui.draft) keep.add(store.ui.draft.id);
  const gone = [...photos].filter((id) => !keep.has(id));
  if (!gone.length) return;
  for (const id of gone) photos.delete(id);
  dropPhotos(gone).catch(() => {});
}

function go(ui) {
  stopGps();
  store.ui = ui;
  save();
  prunePhotos();
  render();
  window.scrollTo(0, 0);
}
const building = () => store.buildings[store.ui.id];
const placeOf = (b) => places.find((p) => p.id === b.id) || (b.at ? { ...b.at, outline: [] } : null);

function openPlace(p) {
  store.buildings[p.id] ??= { id: p.id, name: p.name, names: '', doors: [], rooms: [] };
  go({ view: 'building', id: p.id });
}

// ---------------------------------------------------------------- the list

function listView() {
  const results = h('div');
  const row = (p) => {
    const b = store.buildings[p.id];
    return h('button', { type: 'button', class: 'row', onclick: () => openPlace(p) },
      h('span', {}, h('b', {}, p.name)),
      b && hasNotes(b) ? h('span', { class: 'n' }, `${plural(b.doors.length, 'door')}, ${plural(b.rooms.length, 'room')}`) : null);
  };
  const draw = (q) => {
    const added = Object.values(store.buildings).filter(hasNotes);
    const start = [...added, ...FIRST.filter((id) => !added.some((b) => b.id === id)).map((id) => places.find((p) => p.id === id)).filter(Boolean)];
    const found = q.trim() ? searchPlaces(places, q).slice(0, 8) : start;
    results.replaceChildren(...found.map(row), found.length ? '' : say('No building by that name. Add it below.'));
  };
  const input = h('input', { id: 'q', type: 'search', placeholder: 'e.g. JQB', autocomplete: 'off', oninput: () => draw(input.value) });
  draw('');
  const any = Object.values(store.buildings).some(hasNotes);
  return [
    h('h1', {}, 'Collect rooms and doors'),
    say('Everything is saved on this phone as you go. Open this page once with signal before you set off.'),
    offline ? say(offline, 'ok') : null,
    h('label', { for: 'q' }, 'Find a building'), input, results,
    btn('A building that isn’t in the app', () => {
      const id = `new-${newId()}`;
      store.buildings[id] = { id, isNew: true, name: '', names: '', at: null, doors: [], rooms: [] };
      go({ view: 'building', id });
    }, 'wide'),
    any ? btn('Send what I collected', () => go({ view: 'send' }), 'main') : null,
  ];
}

// ---------------------------------------------------------------- one building

function field(label, hint, value, oninput, extra = {}) {
  const id = `f-${newId()}`;
  const input = h('input', { id, value: value || '', autocomplete: 'off', ...extra, oninput: () => { oninput(input.value); save(); } });
  return [h('label', { for: id }, label, hint ? h('small', {}, ` ${hint}`) : ''), input];
}

function buildingView() {
  const b = building();
  const natural = (x, y) => x.room.localeCompare(y.room, undefined, { numeric: true });
  return [
    btn('‹ All buildings', () => go({ view: 'list' }), 'link'),
    h('h1', {}, b.isNew ? b.name || 'New building' : b.name),
    b.isNew ? field('Full name', '', b.name, (v) => { b.name = v; }) : null,
    field('Other names students use', '(optional, with commas between)', b.names, (v) => { b.names = v; }),
    h('h2', {}, '1. Doors'),
    say('Every door students use. Stand just outside each one.'),
    b.doors.map((d) => h('button', { type: 'button', class: 'row', onclick: () => go({ view: 'door', id: b.id, draft: { ...d } }) }, h('span', {}, h('b', {}, d.name), photos.has(d.id) ? h('small', {}, 'with photo') : ''), h('span', { class: 'n' }, 'Edit'))),
    btn('Add a door', () => go({ view: 'door', id: b.id, draft: { id: newId(), name: '', lat: null, lng: null, acc: null } }), 'wide'),
    h('h2', {}, `2. Rooms${b.rooms.length ? ` (${b.rooms.length})` : ''}`),
    say(b.doors.length ? 'Lecture rooms, labs and exam rooms. Skip offices and stores.' : 'Add the doors first, so each room can say which one to use.'),
    btn('Add a room', () => go({ view: 'room', id: b.id, draft: newRoom(b) }), b.doors.length ? 'main' : 'wide'),
    [...b.rooms].sort(natural).map((r) => h('button', { type: 'button', class: 'row', onclick: () => go({ view: 'room', id: b.id, draft: { ...r } }) },
      h('span', {}, h('b', {}, r.room), h('small', {}, [r.floor || 'floor not known', r.door].filter(Boolean).join(' · '))), h('span', { class: 'n' }, 'Edit'))),
    b.isNew ? h('div', { class: 'actions' }, deleteBtn('this building', () => { delete store.buildings[b.id]; go({ view: 'list' }); })) : null,
  ];
}

const put = (list, item) => { const i = list.findIndex((x) => x.id === item.id); if (i < 0) list.push(item); else list[i] = item; };

// ---------------------------------------------------------------- a door

function stopGps() {
  if (!gps) return;
  navigator.geolocation.clearWatch(gps.watch);
  clearTimeout(gps.timer);
  gps = null;
}

// "Take a photo" for one door. Saved as soon as it is taken.
function photoPart(d) {
  const status = h('p', { class: 'muted', role: 'status' }, 'Optional. Show the whole door, and wait for people to pass so no faces are in it.');
  const img = h('img', { class: 'photo', alt: 'Photo of this door', hidden: true });
  const show = async () => {
    const blob = await getPhoto(d.id).catch(() => null);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    img.onload = () => URL.revokeObjectURL(url);
    img.src = url;
    img.hidden = false;
  };
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Photo of this door', onchange: async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    take.disabled = true;
    status.className = 'muted';
    status.textContent = 'Saving the photo…';
    try {
      await putPhoto(d.id, await shrink(file));
      photos.add(d.id);
      prunePhotos(); // in case this door was left while the photo was saving
      await show();
      take.textContent = 'Take it again';
      remove.hidden = false;
      status.className = 'ok';
      status.textContent = 'Photo saved on this phone. Any faces in it? Take it again.';
    } catch {
      status.className = 'warn';
      status.textContent = 'The photo couldn’t be saved. Try again, or carry on without it.';
    }
    take.disabled = false;
  } });
  input.setAttribute('capture', 'environment');
  const has = photos.has(d.id);
  const take = btn(has ? 'Take it again' : 'Take a photo', () => input.click(), 'wide');
  const remove = btn('Remove photo', () => {
    photos.delete(d.id);
    dropPhotos([d.id]).catch(() => {});
    img.hidden = true;
    remove.hidden = true;
    take.textContent = 'Take a photo';
    status.className = 'muted';
    status.textContent = 'Photo removed.';
  }, 'link del');
  remove.hidden = !has;
  if (has) show();
  return [h('h2', {}, 'Photo of the door'), img, take, input, status, remove];
}

function doorView() {
  const b = building();
  const d = store.ui.draft;
  const place = placeOf(b);
  const status = h('p', { class: 'muted', role: 'status' });
  const error = h('p', { class: 'warn', role: 'alert' });
  const mapEl = h('div', { id: 'map', hidden: true });
  let map, pin;

  function tell(text, cls = 'muted') { status.textContent = text; status.className = cls; }
  function located() {
    const far = place ? distanceToPlace(d, place) : 0;
    if (far > DOOR_FAR_M) tell(`This is ${Math.round(far)} m from ${b.name}. Are you at the right building?`, 'warn');
    else if (d.acc > POOR_M) tell(`Only accurate to about ${Math.round(d.acc)} m. Drag the pin to the door, or step away from the wall and try again.`, 'warn');
    else tell(d.acc ? `Accurate to about ${Math.round(d.acc)} m. If the pin isn’t at the door, drag it there.` : 'Pin placed by hand.', 'ok');
  }
  function drawMap() {
    const at = Number.isFinite(d.lat) ? d : place;
    if (!window.L || !at) return;
    mapEl.hidden = false;
    if (!map) {
      map = L.map(mapEl, { attributionControl: true }).setView([at.lat, at.lng], 19);
      if (campus) drawBasemap(L, map, campus);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
      if (place?.outline?.length > 2) L.polygon(place.outline, { color: '#3B5BFD', weight: 2, fillOpacity: 0.1, interactive: false }).addTo(map);
      map.on('click', (e) => byHand(e.latlng));
    }
    if (!Number.isFinite(d.lat)) return;
    if (!pin) {
      const icon = L.divIcon({ className: '', iconSize: [32, 40], iconAnchor: [16, 40], html: '<svg width="32" height="40" viewBox="0 0 30 38"><path d="M15 0C6.7 0 0 6.6 0 14.8 0 25.6 15 38 15 38s15-12.4 15-23.2C30 6.6 23.3 0 15 0z" fill="#0F172A"/><circle cx="15" cy="14.5" r="5.2" fill="#fff"/></svg>' });
      pin = L.marker([d.lat, d.lng], { draggable: true, icon, alt: 'The door' }).addTo(map).on('dragend', () => byHand(pin.getLatLng()));
    }
    pin.setLatLng([d.lat, d.lng]);
  }
  function byHand({ lat, lng }) {
    error.textContent = '';
    stopGps();
    locate.disabled = false;
    Object.assign(d, { lat, lng, acc: null });
    save(); drawMap(); located();
  }

  const locate = btn(Number.isFinite(d.lat) ? 'Find my location again' : 'I’m at the door: use my location', () => {
    if (!navigator.geolocation) { tell('This phone can’t give its location. Tap the door on the map instead.', 'warn'); drawMap(); return; }
    stopGps();
    error.textContent = '';
    locate.disabled = true;
    tell('Finding you… stand still for a few seconds.');
    let best = null;
    const finish = () => {
      stopGps();
      locate.disabled = false;
      if (!best) { tell('No location yet. Try again outside, or tap the door on the map.', 'warn'); drawMap(); return; }
      Object.assign(d, best);
      save(); drawMap(); map?.setView([d.lat, d.lng], 19); located();
    };
    gps = { timer: setTimeout(finish, GPS_MS), watch: navigator.geolocation.watchPosition(({ coords: c }) => {
      if (!best || c.accuracy < best.acc) best = { lat: c.latitude, lng: c.longitude, acc: c.accuracy };
      tell(`Finding you… accurate to about ${Math.round(best.acc)} m`);
      if (best.acc <= GOOD_M) finish();
    }, (e) => {
      if (e.code !== 1) return; // no reading yet: keep waiting
      stopGps();
      locate.disabled = false;
      tell('Location is blocked for this site. Allow it in your browser settings, or tap the door on the map.', 'warn');
      drawMap();
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: GPS_MS }) };
  }, 'wide');

  setTimeout(() => { if (store.ui.draft === d) { drawMap(); if (Number.isFinite(d.lat)) located(); } });
  return [
    btn('‹ Back without saving', () => go({ view: 'building', id: b.id }), 'link'),
    h('h1', {}, `Door · ${b.name || 'New building'}`),
    locate, status, mapEl,
    field('Name a stranger would understand', '', d.name, (v) => { d.name = v; }, { placeholder: 'e.g. main door, facing the car park' }),
    photoPart(d),
    error,
    btn('Save door', () => {
      const name = d.name.trim();
      if (!Number.isFinite(d.lat)) { error.textContent = 'Set the location first.'; return; }
      if (!name) { error.textContent = 'Give the door a name.'; return; }
      if (b.doors.some((x) => x.id !== d.id && x.name.toLowerCase() === name.toLowerCase())) { error.textContent = 'Another door here has that name.'; return; }
      const old = b.doors.find((x) => x.id === d.id);
      if (old) for (const r of b.rooms) if (r.door === old.name) r.door = name;
      put(b.doors, { ...d, name });
      if (b.isNew) b.at ??= { lat: d.lat, lng: d.lng };
      go({ view: 'building', id: b.id });
    }, 'main'),
    b.doors.some((x) => x.id === d.id) ? h('div', { class: 'actions' }, deleteBtn('this door', () => {
      const old = b.doors.find((x) => x.id === d.id);
      for (const r of b.rooms) if (r.door === old.name) r.door = '';
      b.doors = b.doors.filter((x) => x.id !== d.id);
      go({ view: 'building', id: b.id });
    })) : null,
  ];
}

// ---------------------------------------------------------------- a room

const newRoom = (b, last = null) => ({ id: newId(), room: '', aka: '', hint: '', floor: last?.floor || '', door: last?.door || (b.doors.length === 1 ? b.doors[0].name : '') });

function chips(label, hint, options, value, pick) {
  const box = h('div', { class: 'chips' });
  const draw = () => box.replaceChildren(...options.map((o) => h('button', { type: 'button', 'aria-pressed': String(o === value), onclick: () => { value = o === value ? '' : o; pick(value); save(); draw(); } }, o)));
  draw();
  return h('fieldset', {}, h('legend', {}, label, h('small', {}, ` ${hint}`)), box);
}

function roomView() {
  const b = building();
  const r = store.ui.draft;
  const editing = b.rooms.some((x) => x.id === r.id);
  const error = h('p', { class: 'warn', role: 'alert' });
  const saveRoom = (next) => {
    const room = r.room.trim();
    if (!room) { error.textContent = 'Type the room as it is on the door.'; return; }
    if (b.rooms.some((x) => x.id !== r.id && roomKey(x.room) === roomKey(room))) { error.textContent = `${room} is already on the list.`; return; }
    put(b.rooms, { ...r, room });
    go(next ? { view: 'room', id: b.id, draft: newRoom(b, r), saved: room } : { view: 'building', id: b.id });
  };
  const view = [
    btn('‹ Back without saving', () => go({ view: 'building', id: b.id }), 'link'),
    h('h1', {}, `Room · ${b.name || 'New building'}`),
    store.ui.saved ? h('p', { class: 'ok', role: 'status' }, `Saved ${store.ui.saved}. Floor and door are kept for the next one.`) : null,
    field('Room', 'exactly as on the door', r.room, (v) => { r.room = v; }, { placeholder: 'e.g. 19 or LT1', autocapitalize: 'characters' }),
    chips('Floor', '(leave blank if not sure)', FLOORS, r.floor, (v) => { r.floor = v; }),
    b.doors.length ? chips('Best door', '(leave blank if not sure)', b.doors.map((d) => d.name), r.door, (v) => { r.door = v; }) : null,
    field('Hint', '(optional)', r.hint, (v) => { r.hint = v; }, { placeholder: 'e.g. left of the stairs' }),
    field('Also called', '(optional)', r.aka, (v) => { r.aka = v; }),
    error,
    editing ? btn('Save room', () => saveRoom(false), 'main') : btn('Save and add the next room', () => saveRoom(true), 'main'),
    editing ? null : btn('Save and finish', () => saveRoom(false), 'wide'),
    editing ? h('div', { class: 'actions' }, deleteBtn('this room', () => { b.rooms = b.rooms.filter((x) => x.id !== r.id); go({ view: 'building', id: b.id }); })) : null,
  ];
  if (store.ui.saved) setTimeout(() => root.querySelector('input')?.focus());
  return view;
}

// ---------------------------------------------------------------- sending

function sendView() {
  const all = Object.values(store.buildings).filter(hasNotes);
  const status = h('p', { class: 'ok', role: 'status' });
  const name = `wayfinder-rooms-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
  const asFile = (t) => new File([t], name, { type: 'text/plain' });
  const canShare = !!navigator.canShare?.({ files: [asFile('x')] });
  const withPhotos = all.flatMap((b) => b.doors).filter((d) => photos.has(d.id));
  // Built before the tap: phones only allow sharing straight after one.
  let file = null;
  const ready = [];
  (async () => {
    const data = {};
    let missing = 0;
    for (const d of withPhotos) {
      try { data[d.id] = await toDataUrl(await getPhoto(d.id)); } catch { missing++; }
    }
    file = asFile(exportText(store, new Date(), data));
    for (const b of ready) b.disabled = false;
    size.textContent = [
      withPhotos.length ? `${plural(withPhotos.length - missing, 'door photo')} included, ${Math.max(0.1, file.size / 1e6).toFixed(1)} MB.` : '',
      missing ? `${plural(missing, 'photo')} couldn’t be read. Take ${missing === 1 ? 'it' : 'them'} again.` : '',
    ].filter(Boolean).join(' ');
    if (missing) size.className = 'warn';
  })();
  const size = say(withPhotos.length ? 'Getting the photos ready…' : '');
  const whenReady = (b) => { b.disabled = true; ready.push(b); return b; };
  const gaps = all.flatMap((b) => [
    b.isNew && !b.name.trim() ? 'A new building has no name.' : null,
    b.isNew && !b.at ? `${b.name || 'A new building'} needs at least one door, to show where it is.` : null,
    b.rooms.filter((r) => !r.floor).length ? `${b.name}: ${plural(b.rooms.filter((r) => !r.floor).length, 'room')} with no floor.` : null,
  ]).filter(Boolean);
  return [
    btn('‹ All buildings', () => go({ view: 'list' }), 'link'),
    h('h1', {}, 'Send what you collected'),
    all.map((b) => say(`${b.name || 'New building'}: ${plural(b.doors.length, 'door')}, ${plural(b.rooms.length, 'room')}`)),
    gaps.map((g) => say(g, 'warn')),
    size,
    canShare ? whenReady(btn('Share the file', async () => {
      try { await navigator.share({ files: [file], title: 'Wayfinder rooms' }); status.textContent = 'Shared. Your notes stay on this phone too.'; } catch (e) { if (e.name !== 'AbortError') status.textContent = 'Sharing didn’t work. Use one of the buttons below.'; }
    }, 'main')) : null,
    whenReady(btn('Download the file', () => {
      const url = URL.createObjectURL(file);
      h('a', { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      status.textContent = `Saved to your downloads as ${file.name}`;
    }, canShare ? 'wide' : 'main')),
    btn(withPhotos.length ? 'Copy as text, without photos' : 'Copy as text', async () => {
      try { await navigator.clipboard.writeText(exportText(store)); status.textContent = 'Copied. Paste it into a message.'; } catch { status.textContent = 'This phone wouldn’t copy it. Download the file instead.'; }
    }, 'wide'),
    status,
    say('You can send again later: anything already sent is recognised, not added twice.'),
  ];
}

// ----------------------------------------------------------------

function render() {
  const views = { list: listView, building: buildingView, door: doorView, room: roomView, send: sendView };
  const { view, id } = store.ui;
  const ok = views[view] && (['list', 'send'].includes(view) || (store.buildings[id] && (view === 'building' || store.ui.draft)));
  if (!ok) store.ui = { view: 'list' };
  // The phone's back button goes up a screen instead of leaving.
  if (store.ui.view !== 'list' && !history.state?.inside) history.pushState({ inside: true }, '');
  root.replaceChildren(...[
    saveFailed ? h('p', { class: 'warn', role: 'alert' }, 'This phone isn’t saving. Turn off private browsing, or send your notes before closing the page.') : null,
    ...views[store.ui.view](),
  ].flat(Infinity).filter(Boolean));
}

window.addEventListener('popstate', () => {
  const { view, id } = store.ui;
  if (view !== 'list') go(['door', 'room'].includes(view) ? { view: 'building', id } : { view: 'list' });
});

(async () => {
  save();
  for (;;) {
    try {
      const r = await fetch('/data/places.json');
      if (!r.ok) throw new Error(String(r.status));
      places = await r.json();
      break;
    } catch {
      root.replaceChildren(say('The list of buildings didn’t load. Check your connection.', 'warn'), h('p', {}, 'Trying again…'));
      await new Promise((r) => { setTimeout(r, 4000); });
    }
  }
  photos = new Set(await photoIds().catch(() => []));
  prunePhotos();
  render();
  campus = await fetch('/data/map3d.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (document.readyState !== 'complete') await new Promise((r) => { window.addEventListener('load', r, { once: true }); });
  keepForOffline();
})();
