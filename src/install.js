// "Add to your home screen" card on the search screen (#install, decisions.md D21).
// Self-initialises on import (D1). Shown only after the student has followed directions
// once, never inside the installed app, and not again for 30 days after "Not now".

import { get, subscribe } from './state.js';

const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
const KEY = 'cw-install';

// Which card to show: 'prompt' (the browser can install it for us), 'ios' (explain the
// Share menu) or null. saved = { used, snoozedAt, installed }.
export function installOffer({ standalone, canPrompt, ios, inApp, saved = {}, now }) {
  if (standalone || saved.installed || !saved.used) return null;
  if (saved.snoozedAt && now - saved.snoozedAt < SNOOZE_MS) return null;
  if (canPrompt) return 'prompt';
  return ios && !inApp ? 'ios' : null;
}

// iPads report themselves as Macs, but Macs have no touch screen. Browsers inside other
// apps (Instagram, Facebook...) have no "Add to Home Screen".
export function detectPhone({ userAgent = '', platform = '', maxTouchPoints = 0 } = {}) {
  return {
    ios: /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1),
    inApp: /FBAN|FBAV|Instagram|Snapchat|musical_ly|BytedanceWebview|Line\//i.test(userAgent),
  };
}

function init() {
  const root = document.getElementById('install');
  if (!root) return;
  const phone = detectPhone(navigator);
  let prompt = null; // the browser's saved install prompt (Android, desktop Chrome and Edge)

  // Storage can be off (private windows): then the card just isn't remembered.
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    saved = {};
  }
  function save(patch) {
    saved = { ...saved, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(saved));
    } catch {
      /* not remembered */
    }
  }

  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const button = (cls, text, onClick) => {
    const b = make('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };

  function render() {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const offer = installOffer({ standalone, canPrompt: !!prompt, ...phone, saved, now: Date.now() });
    root.hidden = !offer;
    root.replaceChildren();
    if (!offer) return;
    const icon = make('img', 'inst-icon');
    Object.assign(icon, { src: '/icons/icon-192.png', alt: '', width: 48, height: 48 });
    const text = make('div', 'inst-text');
    text.append(
      make('p', 'inst-title', 'Keep Wayfinder on your phone'),
      make('p', 'inst-sub', offer === 'ios' ? 'Tap your browser’s Share button, then “Add to Home Screen”.' : 'Open it from your home screen, like any other app.'),
    );
    const actions = make('div', 'inst-actions');
    actions.append(
      button('pill-btn', 'Not now', () => {
        save({ snoozedAt: Date.now() });
        render();
      }),
    );
    if (offer === 'prompt') {
      actions.append(
        button('pill-btn pill-yes', 'Add', async () => {
          const p = prompt;
          prompt = null; // a prompt can be used only once
          p.prompt();
          const { outcome } = await p.userChoice;
          if (outcome !== 'accepted') save({ snoozedAt: Date.now() });
          render();
        }),
      );
    }
    root.append(icon, text, actions);
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we offer it at a better moment
    prompt = e;
    render();
  });
  window.addEventListener('appinstalled', () => {
    prompt = null;
    save({ installed: true });
    render();
  });
  subscribe((_s, patch) => {
    if (!('screen' in patch)) return;
    const s = get();
    if (s.screen === 'guide' && s.destination && !saved.used) save({ used: true });
    if (s.screen === 'identify') render();
  });
  render();
}

if (typeof document !== 'undefined') init();
