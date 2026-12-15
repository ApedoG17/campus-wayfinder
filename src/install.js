// "Install Wayfinder" card at the top of the search screen (#install, decisions.md D21).
// Self-initialises on import (D1). Always shown until the app is installed, wherever
// installing is possible.

const KEY = 'cw-install';

// Which card to show, or null:
//   'prompt'  the browser can install it for us
//   'browser' opened inside another app, which can't install: use a real browser
//   'ios'     explain the Share menu
//   'android' explain the browser menu
// installed = this browser saw it installed, or the student said they added it.
export function installOffer({ standalone, installed, canPrompt, ios, android, inApp }) {
  if (standalone || installed) return null;
  if (canPrompt) return 'prompt';
  if (inApp && (ios || android)) return 'browser';
  if (ios) return 'ios';
  return android ? 'android' : null;
}

// iPads report themselves as Macs, but Macs have no touch screen. Browsers inside other
// apps (Instagram, Facebook...) can't install anything.
export function detectPhone({ userAgent = '', platform = '', maxTouchPoints = 0 } = {}) {
  return {
    ios: /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1),
    android: /Android/.test(userAgent),
    inApp: /FBAN|FBAV|Instagram|Snapchat|musical_ly|BytedanceWebview|Line\//i.test(userAgent),
  };
}

const HOW = {
  prompt: 'Open it from your home screen, like any other app.',
  browser: 'Open this page in Safari or Chrome to install it.',
  ios: 'Tap your browser’s Share button, then “Add to Home Screen”.',
  android: 'Open your browser’s menu, then tap “Install” or “Add to Home screen”.',
};

function init() {
  const root = document.getElementById('install');
  if (!root) return;
  const phone = detectPhone(navigator);
  let prompt = null; // the browser's saved install prompt (Android, desktop Chrome and Edge)

  // Storage can be off (private windows): then it just isn't remembered.
  let installed = false;
  try {
    installed = !!(JSON.parse(localStorage.getItem(KEY)) || {}).installed;
  } catch {
    installed = false;
  }
  function markInstalled() {
    installed = true;
    prompt = null;
    try {
      localStorage.setItem(KEY, JSON.stringify({ installed: true }));
    } catch {
      /* not remembered */
    }
    render();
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
    const offer = installOffer({ standalone, installed, canPrompt: !!prompt, ...phone });
    root.hidden = !offer;
    root.replaceChildren();
    if (!offer) return;
    const icon = make('img', 'inst-icon');
    Object.assign(icon, { src: '/icons/icon-192.png', alt: '', width: 44, height: 44 });
    const text = make('div', 'inst-text');
    text.append(make('p', 'inst-title', 'Install Wayfinder'), make('p', 'inst-sub', HOW[offer]));
    root.append(icon, text);
    if (offer === 'prompt') {
      root.append(
        button('inst-btn', 'Install', async () => {
          const p = prompt;
          prompt = null; // a prompt can be used only once; the menu still works after it
          p.prompt();
          await p.userChoice;
          render();
        }),
      );
    } else if (offer !== 'browser') {
      // A web page can't see that it was added this way, so let them say so.
      root.append(button('pill-btn', 'I’ve added it', markInstalled));
    }
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // our card offers it instead
    prompt = e;
    installed = false; // the browser only asks when it isn't installed (or was removed)
    render();
  });
  window.addEventListener('appinstalled', markInstalled);
  render();
}

if (typeof document !== 'undefined') init();
