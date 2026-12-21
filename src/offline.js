// "Use it with no signal" card on the home sheet (#offline, issue #46, decisions.md D33).
// Self-initialises on import (D1). Saves the files listed in data/offline.json, after showing
// their size; /sw.js serves them only when the network can't. Saved copies are renewed in the
// background at most twice a day, so they don't fall far behind.

const PREFIX = 'cw-offline-';
const DONE = '/__complete'; // written last: a cache without it is half a download
const RENEW_MS = 12 * 60 * 60 * 1000;
const RENEW_DELAY_MS = 15000; // after the app has settled
const AT_ONCE = 6;

export const sizeText = (bytes) => (bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
export const totalBytes = (list) => list.files.reduce((n, [, b]) => n + b, 0);

// When the newest complete copy was saved (ms), or null.
export async function savedAt(caches) {
  const times = [];
  for (const name of await caches.keys()) {
    if (name.startsWith(PREFIX) && (await (await caches.open(name)).match(DONE))) times.push(Number(name.slice(PREFIX.length)));
  }
  return times.length ? Math.max(...times) : null;
}

// Downloads every file into a new cache, and only then drops the older ones, so a failure
// half way leaves the last good copy alone. Rejects when any file fails.
export async function saveAll({ caches, fetch, files, now = Date.now(), onProgress = () => {} }) {
  const name = `${PREFIX}${now}`;
  const cache = await caches.open(name);
  const queue = [...files];
  let got = 0;
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [url, bytes] = next;
        const r = await fetch(url, { cache: 'no-cache' });
        if (!r.ok) throw new Error(`${url} ${r.status}`);
        await cache.put(url, r);
        onProgress((got += bytes));
      }
    }));
    await cache.put(DONE, new Response('ok'));
  } catch (err) {
    queue.length = 0;
    await caches.delete(name);
    throw err;
  }
  for (const old of await caches.keys()) if (old.startsWith(PREFIX) && old !== name) await caches.delete(old);
}

function init() {
  const root = document.getElementById('offline');
  if (!root || !('serviceWorker' in navigator) || !('caches' in window)) return;

  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const text = make('div', 'inst-text');
  const title = make('p', 'inst-title', 'Use it with no signal');
  const sub = make('p', 'inst-sub');
  sub.setAttribute('role', 'status');
  text.append(title, sub);
  const save = make('button', 'inst-btn', 'Save');
  save.type = 'button';
  save.setAttribute('aria-label', 'Save the map, places and paths on this phone');
  root.append(text, save);

  const loadList = async () => {
    const r = await fetch('/data/offline.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(`offline.json ${r.status}`);
    return r.json();
  };
  // Resolves once /sw.js is active: without it the saved files would never be used.
  const worker = async () => {
    await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
  };

  let list = null;
  save.addEventListener('click', async () => {
    save.disabled = true;
    const total = totalBytes(list);
    sub.textContent = 'Saving…';
    try {
      await worker();
      await saveAll({
        caches, fetch: (...a) => fetch(...a), files: list.files,
        onProgress: (n) => { sub.textContent = `Saving… ${Math.round((n / total) * 100)}%`; },
      });
      navigator.storage?.persist?.().catch(() => {}); // ask the phone not to clear it
      title.textContent = 'Saved on this phone';
      sub.textContent = 'Search, the map and walking routes now work with no signal';
      save.remove();
    } catch (err) {
      console.warn('[offline] save failed:', err?.message ?? err);
      sub.textContent = 'That didn’t finish. Check your connection and try again.';
      save.disabled = false;
    }
  });

  (async () => {
    const at = await savedAt(caches);
    if (at !== null) {
      if (Date.now() - at < RENEW_MS) return;
      setTimeout(async () => {
        if (navigator.onLine === false) return;
        try {
          await worker();
          await saveAll({ caches, fetch: (...a) => fetch(...a), files: (await loadList()).files });
        } catch { /* the last copy is still there */ }
      }, RENEW_DELAY_MS);
      return;
    }
    list = await loadList();
    sub.textContent = `Saves the map, places and paths on this phone (${sizeText(totalBytes(list))})`;
    root.hidden = false;
  })().catch(() => {}); // offline before anything was saved: nothing to offer
}

if (typeof document !== 'undefined') init();
