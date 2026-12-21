// Service worker for exam reminders (#40, decisions.md D25) and for use with no signal
// (#46, D33). Scope: /.
// Saved files are only a stand-in: the network always comes first, so a phone is never left on
// an old version while it has signal (D21). src/offline.js does the saving.
// A push carries { key } only. The text for that key was written to IndexedDB by the page
// (db "cw", store "reminders": { key, paperId, title, body }). A notification is always shown,
// because Safari stops delivering pushes to a site that shows nothing.

const GENERIC = { title: 'Exam coming up', body: 'You have an exam coming up. Open Wayfinder.' };

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const SAVED = 'cw-offline-';
const PAGE_WAIT_MS = 4000; // on a weak signal, open the saved app after this
const DATA_WAIT_MS = 6000;
const LEAFLET = 'https://unpkg.com/leaflet@1.9.4/';
const COLLECT = 'cw-collect'; // the team's /collect.html, saved by src/collect.js (D36)
const onSaved = new Set(); // pages opened from the saved copy: the rest of it comes from there too

// The newest complete copy, or null.
async function savedCopy() {
  const names = (await caches.keys()).filter((n) => n.startsWith(SAVED)).sort().reverse();
  for (const n of names) {
    const c = await caches.open(n);
    if (await c.match('/__complete')) return c;
  }
  return null;
}

const after = (ms) => new Promise((_, no) => setTimeout(() => no(new Error('slow')), ms));

async function answer(event, url) {
  const { request } = event;
  const page = request.mode === 'navigate';
  const collect = page && url.pathname === '/collect.html';
  const find = async () => {
    const copy = collect ? null : await savedCopy();
    const hit = copy && await copy.match(page ? '/' : url.href, { ignoreVary: true });
    if (hit || (page && !collect)) return hit || undefined;
    return (await caches.open(COLLECT)).match(page ? '/collect.html' : url.href, { ignoreVary: true });
  };
  // Scripts of one page must all be of one version, so it is all saved or all network.
  if (!page && onSaved.has(event.clientId)) {
    const hit = await find();
    if (hit) return hit;
  }
  const net = fetch(request);
  const wait = page ? PAGE_WAIT_MS : url.pathname.startsWith('/data/') ? DATA_WAIT_MS : 0;
  try {
    return await (wait ? Promise.race([net, after(wait)]) : net);
  } catch {
    const hit = await find();
    if (!hit) return net; // nothing saved: keep waiting, or fail as the browser would
    net.catch(() => {});
    if (page && event.resultingClientId) onSaved.add(event.resultingClientId);
    return hit;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const ours = url.origin === self.location.origin && !url.pathname.startsWith('/api/');
  if (request.mode === 'navigate' ? ours && ['/', '/index.html', '/collect.html'].includes(url.pathname) : ours || url.href.startsWith(LEAFLET)) {
    // offline.js asks for 'no-cache' to renew the copy: that must never be answered from it.
    // (Reloading the page sends it too, and that may be.)
    if (request.cache === 'no-cache' && request.mode !== 'navigate') return;
    event.respondWith(answer(event, url));
  }
});

function lookup(key) {
  return new Promise((resolve) => {
    if (!key || typeof indexedDB === 'undefined') return resolve(null);
    let req;
    try { req = indexedDB.open('cw', 1); } catch { return resolve(null); }
    req.onupgradeneeded = () => req.result.createObjectStore('reminders', { keyPath: 'key' });
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const idb = req.result;
      try {
        const get = idb.transaction('reminders', 'readonly').objectStore('reminders').get(key);
        get.onsuccess = () => { idb.close(); resolve(get.result || null); };
        get.onerror = () => { idb.close(); resolve(null); };
      } catch {
        idb.close();
        resolve(null);
      }
    };
  });
}

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let key = null;
    try { key = event.data ? event.data.json().key : null; } catch { key = null; }
    const found = await lookup(key);
    const text = found && found.title ? found : GENERIC;
    await self.registration.showNotification(text.title, {
      body: text.body || GENERIC.body,
      tag: key || 'cw-exam',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { paperId: found ? found.paperId : null },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const id = event.notification.data && event.notification.data.paperId;
  const url = id ? `/?exam=${encodeURIComponent(id)}` : '/?exam=';
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (win) {
      await win.focus();
      win.postMessage({ type: 'cw-open-exam', id: id || null });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
