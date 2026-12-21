import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { saveAll, savedAt, sizeText, totalBytes } from '../src/offline.js';
import { offlineList } from '../scripts/offline-files.js';
import { toLatLngs } from '../src/basemap.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

function fakeCaches() {
  const all = new Map();
  const abs = (u) => new URL(typeof u === 'string' ? u : u.url, 'https://app.test').href;
  return {
    keys: async () => [...all.keys()],
    delete: async (n) => all.delete(n),
    open: async (n) => {
      if (!all.has(n)) all.set(n, new Map());
      const m = all.get(n);
      return { put: async (u, r) => void m.set(abs(u), r), match: async (u) => m.get(abs(u))?.clone() };
    },
  };
}
const FILES = [['/', 10], ['/src/a.js', 20], ['/data/places.json', 30]];
const ok = async (u) => new Response(`saved ${u}`);

test('data/offline.json lists every file the app needs, and about the right size', () => {
  const saved = JSON.parse(read('data/offline.json'));
  const now = offlineList();
  assert.deepEqual(saved.files.map((f) => f[0]), now.files.map((f) => f[0]), 'run npm run offline-list');
  assert.ok(Math.abs(totalBytes(saved) / totalBytes(now) - 1) < 0.1, 'sizes are out of date: run npm run offline-list');
});

test('a finished download replaces the old copy; a failed one leaves it alone', async () => {
  const caches = fakeCaches();
  await saveAll({ caches, fetch: ok, files: FILES, now: 1 });
  await assert.rejects(saveAll({ caches, fetch: async (u) => (u === '/src/a.js' ? new Response('', { status: 500 }) : ok(u)), files: FILES, now: 2 }));
  assert.equal(await savedAt(caches), 1);
  let last = 0;
  await saveAll({ caches, fetch: ok, files: FILES, now: 3, onProgress: (n) => { last = n; } });
  assert.deepEqual([await savedAt(caches), await caches.keys(), last], [3, ['cw-offline-3'], 60]);
});

test('half a download never counts as saved', async () => {
  const caches = fakeCaches();
  await (await caches.open('cw-offline-9')).put('/', new Response('x'));
  assert.equal(await savedAt(caches), null);
});

// sw.js in a sandbox. net(url) stands in for the network.
function worker(caches, net) {
  const on = {};
  const self = { addEventListener: (t, f) => { on[t] = f; }, location: { origin: 'https://app.test' }, skipWaiting() {}, clients: {} };
  const quick = (f, ms) => setTimeout(f, ms / 100);
  vm.runInNewContext(read('sw.js'), { self, caches, fetch: (r) => net(r.url), URL, Set, Promise, Error, setTimeout: quick });
  return async (path, { mode = 'cors', clientId = 'c1', cache = 'default', method = 'GET' } = {}) => {
    let reply;
    const url = new URL(path, 'https://app.test').href;
    on.fetch({ request: { url, mode, method, cache }, clientId, resultingClientId: 'c2', respondWith: (p) => { reply = p; } });
    return reply && (await reply).text();
  };
}
const down = async () => { throw new TypeError('offline'); };

test('the network always comes first, and the saved copy stands in when it fails', async () => {
  const caches = fakeCaches();
  await saveAll({ caches, fetch: ok, files: FILES });
  const online = worker(caches, async () => new Response('fresh'));
  assert.equal(await online('/', { mode: 'navigate' }), 'fresh');
  assert.equal(await online('/src/a.js'), 'fresh');
  const offline = worker(caches, down);
  assert.equal(await offline('/?exam=1', { mode: 'navigate', cache: 'no-cache' }), 'saved /');
  assert.equal(await offline('/data/places.json'), 'saved /data/places.json');
  await assert.rejects(offline('/src/unknown.js'));
});

test('on a very weak signal the whole page comes from the saved copy, all one version', async () => {
  const caches = fakeCaches();
  await saveAll({ caches, fetch: ok, files: FILES });
  let slow = true;
  const get = worker(caches, () => (slow ? new Promise(() => {}) : Promise.resolve(new Response('newer'))));
  assert.equal(await get('/', { mode: 'navigate' }), 'saved /');
  slow = false;
  assert.equal(await get('/src/a.js', { clientId: 'c2' }), 'saved /src/a.js');
  assert.equal(await get('/src/a.js', { clientId: 'other' }), 'newer');
});

test('the API, other sites and renewals are left alone', async () => {
  const get = worker(fakeCaches(), down);
  assert.equal(await get('/api/exams'), undefined);
  assert.equal(await get('https://tile.openstreetmap.org/1/1/1.png'), undefined);
  assert.equal(await get('/src/a.js', { cache: 'no-cache' }), undefined);
  assert.equal(await get('/', { method: 'POST' }), undefined);
});

test('sizes read plainly, and map3d metres turn into coordinates (z is south)', () => {
  assert.deepEqual([sizeText(1420000), sizeText(900)], ['1.4 MB', '1 KB']);
  const [[lat, lng]] = toLatLngs([111.32, 110.54], { lat: 0, lng: 0 });
  assert.ok(Math.abs(lat + 0.001) < 1e-9 && Math.abs(lng - 0.001) < 1e-9);
});
