// Guide card in #arrow (mockups 3-4, contract/ui-spec.md "3 / 4 · Live guide").
// Owner: agent C. Self-initialises on import (contract/decisions.md D1).
// Arrow angle = bearing(user -> destination) - heading. If heading is null, the
// direction of travel between the last two GPS fixes >= 3 m apart is used instead,
// the tile goes muted and the sentence uses a compass point.

import { get, subscribe } from './state.js';
import { distance, bearing, relativeAngle } from './geo.js';

const MIN_TRAVEL_M = 3;     // fixes closer than this are GPS jitter, not travel
const FREEZE_BELOW_M = 3;   // bearing is meaningless when standing on the target
const WALK_M_PER_MIN = 80;  // ui-spec: minutes = metres / 80, rounded up

const hasPos = (p) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

export function formatDistance(m) {
  if (!Number.isFinite(m)) return '– m';
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

export function walkMinutes(m) {
  return Math.max(1, Math.ceil(m / WALK_M_PER_MIN));
}

// "JQB" for "Jones Quartey Building"; long names give way to a short all-caps alias.
export function shortName(place) {
  if (!place) return '';
  const name = place.name || place.id || 'Destination';
  if (name.length <= 14) return name;
  const acronym = (place.aliases || []).find((a) => a && a.length <= 6 && a === a.toUpperCase());
  return acronym || name;
}

// ui-spec direction words, from the signed relative angle (negative = left).
export function relativeWords(a) {
  const abs = Math.abs(a);
  const side = a < 0 ? 'left' : 'right';
  if (abs < 20) return 'ahead';
  if (abs < 60) return `ahead, slightly ${side}`;
  if (abs < 120) return `to your ${side}`;
  return 'behind you';
}

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export function compassWords(bearingDeg) {
  return `to the ${POINTS[Math.round((((bearingDeg % 360) + 360) % 360) / 45) % 8]}`;
}

// Next accumulated angle that reaches `target` the shortest way round,
// so a CSS transition from 350° to 10° turns 20°, not 340°.
export function shortestRotation(current, target) {
  if (current === null || !Number.isFinite(current)) return ((target % 360) + 360) % 360;
  const delta = ((((target - current) % 360) + 540) % 360) - 180;
  return current + delta;
}

// Direction of travel from successive fixes, ignoring moves under MIN_TRAVEL_M.
export function createTravelTracker(minMetres = MIN_TRAVEL_M) {
  let anchor = null;
  let course = null;
  return {
    update(p) {
      if (!hasPos(p)) return course;
      if (!anchor) {
        anchor = { lat: p.lat, lng: p.lng };
      } else if (distance(anchor, p) >= minMetres) {
        course = bearing(anchor, p);
        anchor = { lat: p.lat, lng: p.lng };
      }
      return course;
    },
    get course() { return course; },
  };
}

// Tokens come from ui.css (:root); hex fallbacks keep the card right without it.
const CSS = `
#arrow .cw-guide{display:flex;align-items:center;gap:16px;padding:18px;border-radius:28px;
  background:var(--surface,#FFFFFF);box-shadow:var(--shadow-card,0 12px 32px rgba(15,23,42,.14));
  color:var(--ink,#0F172A);font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
#arrow .cw-guide[hidden]{display:none}
#arrow .cw-guide-tile{flex:0 0 76px;width:76px;height:76px;border-radius:22px;display:grid;place-items:center;
  background:var(--accent,#3B5BFD);transition:background-color .3s}
#arrow .cw-guide-tile.cw-guide-muted{background:#8EA0C4}
#arrow .cw-guide-arrow{width:44px;height:44px;transform:rotate(0deg);transition:transform 200ms ease-out;will-change:transform}
#arrow .cw-guide-info{min-width:0;flex:1 1 auto}
#arrow .cw-guide-m{display:block;font:700 34px/1.05 "Space Grotesk",Inter,system-ui,sans-serif;
  letter-spacing:-.01em;font-variant-numeric:tabular-nums;color:var(--ink,#0F172A)}
#arrow .cw-guide-dir{display:block;margin-top:4px;font-size:15px;font-weight:600;line-height:1.3;color:var(--ink,#0F172A)}
#arrow .cw-guide-meta{display:block;margin-top:2px;font-size:13px;line-height:1.35;color:var(--muted,#5B6474)}
#arrow .cw-guide-hint{display:block;margin-top:2px;font-size:12px;line-height:1.3;color:var(--muted,#5B6474)}
#arrow .cw-guide-hint[hidden]{display:none}
@media (prefers-reduced-motion:reduce){#arrow .cw-guide-arrow{transition:none}}
`;

// White 44 px stroked arrow pointing up; the tile rotates it.
const ARROW_SVG = `
<svg class="cw-guide-arrow" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="#FFFFFF"
     stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
  <path d="M12 20V4.5"/><path d="M5.5 11 12 4.5 18.5 11"/>
</svg>`;

function init() {
  const root = document.getElementById('arrow');
  if (!root) {
    console.error('[guide] #arrow not found');
    return;
  }

  if (!document.getElementById('cw-guide-style')) {
    const style = document.createElement('style');
    style.id = 'cw-guide-style';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  const card = document.createElement('div');
  card.className = 'cw-guide';
  card.hidden = true;
  card.setAttribute('aria-live', 'off'); // the counter ticks several times a second
  card.innerHTML = `
    <div class="cw-guide-tile" role="img" aria-label="Direction to destination">${ARROW_SVG}</div>
    <div class="cw-guide-info">
      <span class="cw-guide-m">– m</span>
      <span class="cw-guide-dir"></span>
      <span class="cw-guide-meta"></span>
      <span class="cw-guide-hint" hidden>Turn on compass for a live arrow</span>
    </div>`;
  root.prepend(card);

  const tileEl = card.querySelector('.cw-guide-tile');
  const arrowEl = card.querySelector('.cw-guide-arrow');
  const metresEl = card.querySelector('.cw-guide-m');
  const dirEl = card.querySelector('.cw-guide-dir');
  const metaEl = card.querySelector('.cw-guide-meta');
  const hintEl = card.querySelector('.cw-guide-hint');

  const travel = createTravelTracker();
  let shownAngle = null; // accumulated CSS rotation, degrees
  const last = { m: '', dir: '', meta: '', label: '' };
  let rafId = 0;

  const put = (key, el, text) => {
    if (last[key] !== text) { el.textContent = text; last[key] = text; }
  };

  function render() {
    rafId = 0;
    const s = get();
    const u = s.user;
    const d = s.destination;

    if (!hasPos(d)) {
      card.hidden = true; // plain map browsing: no card (ui-spec)
      return;
    }
    card.hidden = false;
    const name = shortName(d);

    if (!hasPos(u)) {
      tileEl.classList.add('cw-guide-muted');
      put('m', metresEl, '– m');
      put('dir', dirEl, 'Waiting for your location…');
      put('meta', metaEl, `Heading to ${name}`);
      hintEl.hidden = true;
      return;
    }

    const metres = distance(u, d);
    const toDest = bearing(u, d);
    const compass = Number.isFinite(u.heading) ? u.heading : null;
    const heading = compass ?? travel.course;

    put('m', metresEl, formatDistance(metres));
    let dir;
    if (metres < FREEZE_BELOW_M) dir = `You're at ${name}`;
    else if (compass !== null) dir = `${name} is ${relativeWords(relativeAngle(toDest, compass))}`;
    else dir = `${name} is ${compassWords(toDest)}`;
    put('dir', dirEl, dir);
    const acc = Number.isFinite(u.accuracy) ? ` · GPS ±${Math.round(u.accuracy)} m` : '';
    put('meta', metaEl, `About ${walkMinutes(metres)} min${acc}`);

    tileEl.classList.toggle('cw-guide-muted', compass === null);
    hintEl.hidden = compass !== null;

    if (metres >= FREEZE_BELOW_M) {
      // No compass and no travel yet: the arrow points relative to north-up.
      const target = relativeAngle(toDest, heading ?? 0);
      const next = shortestRotation(shownAngle, target);
      if (shownAngle === null || Math.abs(next - shownAngle) >= 0.5) {
        shownAngle = next;
        arrowEl.style.transform = `rotate(${next.toFixed(1)}deg)`;
      }
      const label = `Arrow pointing ${dir.slice(name.length + 4)}`;
      if (label !== last.label) { tileEl.setAttribute('aria-label', label); last.label = label; }
    }
  }

  function schedule() {
    if (!rafId) rafId = requestAnimationFrame(render);
  }

  subscribe((s, patch) => {
    if ('user' in patch) travel.update(s.user);
    if ('user' in patch || 'destination' in patch || 'screen' in patch) schedule();
  });
  travel.update(get().user);
  schedule();
}

if (typeof document !== 'undefined') init();
