// Counts visits, arrivals and kinds of search, with nobody identified (#51, D34).
// Self-initialises on import (D1). search.js announces a search with 'wayfinder:search'.

import { subscribe } from './state.js';
import { EVENTS, USAGE_KEY, openEvents, weekOf } from './usage-core.js';

function init() {
  // The team's own testing isn't use, and a browser that asks not to be tracked isn't counted.
  if (['localhost', '127.0.0.1'].includes(location.hostname) || navigator.globalPrivacyControl) return;

  const send = (event) => fetch('/api/usage', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event }), keepalive: true,
  }).then((r) => r.ok, () => false);

  (async () => {
    let last;
    try {
      last = localStorage.getItem(USAGE_KEY);
      localStorage.setItem(USAGE_KEY, last || '');
    } catch {
      return; // can't remember the week, so every open would count as a new student
    }
    const now = Date.now();
    const [first, ...rest] = openEvents(last || null, now);
    // The week is remembered only once it was counted; otherwise the next open tries again.
    if (!first || !(await send(first))) return;
    try { localStorage.setItem(USAGE_KEY, weekOf(now)); } catch { /* counted again next time */ }
    rest.forEach(send);
  })();

  let simulated = false; // "Simulate walk" isn't an arrival
  window.addEventListener('wayfinder:simulate', (e) => { if (e.detail?.active) simulated = true; });
  window.addEventListener('wayfinder:search', (e) => { if (EVENTS.includes(e.detail)) send(e.detail); });
  subscribe((s, patch) => {
    if ('destination' in patch && s.screen !== 'arrived') simulated = false;
    if (patch.screen === 'arrived' && !simulated) send('arrival');
  });
}

if (typeof document !== 'undefined') init();
