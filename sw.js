// Service worker for exam reminders only (#40, decisions.md D25). Scope: /.
// It has no fetch handler and caches nothing (D21: a cache could leave phones on an old version).
// A push carries { key } only. The text for that key was written to IndexedDB by the page
// (db "cw", store "reminders": { key, paperId, title, body }). A notification is always shown,
// because Safari stops delivering pushes to a site that shows nothing.

const GENERIC = { title: 'Exam coming up', body: 'You have an exam coming up. Open Wayfinder.' };

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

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
