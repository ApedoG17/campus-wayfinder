// Guide card in #arrow: the path compass (spec §5, mockup option B; contract/ui-spec.md).
// Owner: agent C. Self-initialises on import (contract/decisions.md D1).
// Left: a dial showing the next 60 m of state.route (dial.js), turned so the dial's
// "up" is the compass heading; without a compass, the direction of travel between GPS
// fixes >= 3 m apart; standing still, north. Right: compass badge, metres to the next
// move, the move, and the route total. No route (or a straight-line fallback) still
// guides: the dial draws a straight line to the destination.

import { get, subscribe } from './state.js';
import { distance, bearing, relativeAngle } from './geo.js';
import { dialGeometry, dialRadii, dialTicks, UNMAPPED_LAST_BIT_M } from './dial.js';
import { roomWords } from './room-codes.js';

const MIN_TRAVEL_M = 3;     // fixes closer than this are GPS jitter, not travel
const FREEZE_BELOW_M = 3;   // bearing is meaningless when standing on the target
const WALK_M_PER_MIN = 80;  // ui-spec: minutes = metres / 80, rounded up
const COURSE_MAX_AGE_MS = 10000; // R16: travel course expires 10 s after the last 3 m move
const DIAL_PX = 156;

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
const pointName = (bearingDeg) => POINTS[Math.round((((bearingDeg % 360) + 360) % 360) / 45) % 8];
export function compassWords(bearingDeg) {
  return `to the ${pointName(bearingDeg)}`;
}

// Next accumulated angle that reaches `target` the shortest way round,
// so a CSS transition from 350° to 10° turns 20°, not 340°.
export function shortestRotation(current, target) {
  if (current === null || !Number.isFinite(current)) return ((target % 360) + 360) % 360;
  const delta = ((((target - current) % 360) + 540) % 360) - 180;
  return current + delta;
}

// Direction of travel from successive fixes, ignoring moves under MIN_TRAVEL_M.
// The course expires maxAgeMs after the last such move (standing still = no course,
// spec §5 north-up), and reset() forgets it (new destination). `now` is injectable for tests.
export function createTravelTracker(minMetres = MIN_TRAVEL_M, { now = Date.now, maxAgeMs = COURSE_MAX_AGE_MS } = {}) {
  let anchor = null;
  let course = null;
  let movedAt = -Infinity;
  const current = () => (course !== null && now() - movedAt <= maxAgeMs ? course : null);
  return {
    update(p) {
      if (!hasPos(p)) return current();
      if (!anchor) {
        anchor = { lat: p.lat, lng: p.lng };
      } else if (distance(anchor, p) >= minMetres) {
        course = bearing(anchor, p);
        anchor = { lat: p.lat, lng: p.lng };
        movedAt = now();
      }
      return current();
    },
    reset() {
      anchor = null;
      course = null;
      movedAt = -Infinity;
    },
    get course() { return current(); },
    // Milliseconds until the current course expires; null when there is none.
    get expiresInMs() {
      return current() === null ? null : Math.max(0, maxAgeMs - (now() - movedAt));
    },
  };
}

// Words for the final approach (next move 'arrive'). metres: to the building. With an
// unmapped last bit over UNMAPPED_LAST_BIT_M (ruling R18), the move is where the mapped
// path ends: { metres to there, "then head straight to X (no mapped path)" }; once on
// the last bit, "Head straight to X (no mapped path)". pt: compass point of the route.
// side: which side of the path the building is on; past: what is walked past first (D32).
// room (D27): a room code's room. Its door and floor are added to the last step:
// "JQB is ahead. Go in by the north door. Room 19 is on the first floor."
export function arrivalWords({ name, metres, lastBitM, compassOn, pt, room = null, side = null, past = null }) {
  const plus = room ? `. ${roomWords(room)}` : '';
  const unmapped = Number.isFinite(lastBitM) && lastBitM > UNMAPPED_LAST_BIT_M;
  if (!unmapped) {
    const where = side ? `on your ${side}` : 'ahead';
    if (past) {
      const pass = `ass ${past.name} on your ${past.side}`;
      return { metres, dir: (compassOn ? `P${pass}. ${name} is then ${where}` : `Head ${pt}, p${pass}, to ${name}`) + plus };
    }
    return { metres, dir: (compassOn ? `${name} is ${where}` : `Head ${pt} to ${name}${side ? `, ${where}` : ''}`) + plus };
  }
  const straight = `head straight to ${name} (no mapped path)`;
  if (metres > lastBitM + 1) {
    return { metres: metres - lastBitM, dir: compassOn ? `then ${straight}` : `head ${pt}, then ${straight}` };
  }
  const onIt = `straight to ${name} (no mapped path)`;
  return { metres, dir: (compassOn ? `Head ${onIt}` : `Head ${pt} ${onIt}`) + plus };
}

// The words for a turn (D32), with what the student can see: "Pass Balme Library on your
// left, then turn right", and once it is passed, "then turn right by the Great Hall".
// next: route.progress.next. pt: compass point, used when there is no compass.
export function moveWords({ next, compassOn, pt }) {
  const at = next.landmark ? ` by ${next.landmark.name}` : '';
  if (next.kind === 'start') return (compassOn ? 'Walk to the path' : `Head ${pt} to the path`) + at;
  if (next.past) {
    const pass = `ass ${next.past.name} on your ${next.past.side}`;
    return compassOn ? `P${pass}, then ${next.text}` : `Head ${pt}, p${pass}, then ${next.text}`;
  }
  return compassOn ? `then ${next.text}${at}` : `head ${pt}, then ${next.text}${at}`;
}

// Badge per compass state (spec §6): label, and whether a tap does something.
const BADGES = {
  ok: { text: 'Compass ok', action: false },
  rough: { text: 'Compass rough', action: false },
  poor: { text: 'Calibrate compass', action: true },
  off: { text: 'Compass off', action: true },
};
function badgeState(heading, accuracy) {
  if (heading === null) return 'off';
  if (accuracy === 'poor') return 'poor';
  if (accuracy === 'fair') return 'rough';
  return 'ok'; // 'good', or a heading source that doesn't report accuracy (simulate)
}

// Tokens come from ui.css (:root); hex fallbacks keep the card right without it.
const CSS = `
#arrow .cw-guide{display:flex;align-items:center;gap:16px;padding:16px 20px 16px 16px;border-radius:28px;
  background:var(--surface,#FFFFFF);box-shadow:var(--shadow-card,0 12px 32px rgba(15,23,42,.14));
  color:var(--ink,#0F172A);font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
#arrow .cw-guide[hidden]{display:none}
#arrow .cw-dial{flex:0 0 auto;width:${DIAL_PX}px;height:${DIAL_PX}px;border-radius:50%;background:#FFFFFF;
  box-shadow:inset 0 0 0 1px var(--line,#E2E6EC)}
#arrow .cw-dial svg{display:block;width:100%;height:100%}
#arrow .cw-dial-cp{font:700 12px Inter,system-ui,sans-serif;fill:#94A0B2;text-anchor:middle;dominant-baseline:central;
  paint-order:stroke;stroke:#FFFFFF;stroke-width:3px;stroke-linejoin:round}
#arrow .cw-dial-cp.cw-dial-n{fill:#E5484D}
#arrow .cw-guide-info{min-width:0;flex:1 1 auto}
#arrow .cw-guide-badge{position:relative;display:inline-flex;align-items:center;gap:6px;margin:0 0 10px;padding:5px 10px;
  border:0;border-radius:999px;font:600 12px/1.2 Inter,system-ui,sans-serif;color:#0E6B40;background:#E3F5EC;cursor:default}
#arrow .cw-guide-badge::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor;flex:0 0 auto}
#arrow .cw-guide-badge[data-state="ok"]::before{background:var(--success,#138A52)}
#arrow .cw-guide-badge[data-state="rough"],#arrow .cw-guide-badge[data-state="poor"]{color:#B45309;background:#FEF3C7}
#arrow .cw-guide-badge[data-state="off"]{color:var(--muted,#5B6474);background:var(--chip,#F1F3F6)}
#arrow .cw-guide-badge[data-state="poor"],#arrow .cw-guide-badge[data-state="off"]{cursor:pointer}
#arrow .cw-guide-badge::after{content:"";position:absolute;left:0;right:0;top:50%;height:var(--tap,44px);
  min-height:100%;transform:translateY(-50%)}
#arrow .cw-guide-badge:disabled{opacity:1}
#arrow .cw-guide-badge:focus-visible{outline:3px solid var(--accent,#3B5BFD);outline-offset:2px}
#arrow .cw-guide-m{display:block;font:700 40px/1 "Space Grotesk",Inter,system-ui,sans-serif;
  letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--ink,#0F172A)}
#arrow .cw-guide-dir{display:block;margin-top:6px;font-size:18px;font-weight:600;line-height:1.25;color:var(--ink,#0F172A)}
#arrow .cw-guide-meta{display:block;margin-top:8px;font-size:14px;line-height:1.35;color:var(--muted,#5B6474)}
#arrow .cw-guide-meta b{color:var(--ink,#0F172A);font-weight:600}
#arrow .cw-guide-hint{display:block;margin-top:6px;font-size:13px;line-height:1.3;color:#B45309}
#arrow .cw-guide-hint[hidden]{display:none}
@media (max-width:359px){#arrow .cw-dial{width:128px;height:128px}#arrow .cw-guide-m{font-size:34px}}
`;

// Built once; render() only sets attributes and text.
function dialSvg(size, clipId) {
  const { c, ring } = dialRadii(size);
  const ticks = dialTicks(size).map((t) =>
    `<line x1="${t.x1}" y1="${t.y1}" x2="${t.x2}" y2="${t.y2}" stroke="${t.major ? '#94A0B2' : '#CBD2DC'}" ` +
    `stroke-width="${t.major ? 2 : 1.4}" stroke-linecap="round"/>`).join('');
  const cps = ['N', 'E', 'S', 'W'].map((l) =>
    `<text class="cw-dial-cp${l === 'N' ? ' cw-dial-n' : ''}" data-cp="${l}" x="${c}" y="${c}">${l}</text>`).join('');
  const { user } = dialGeometry({ ahead: [], user: null, upDeg: 0, size });
  return `
  <svg viewBox="0 0 ${size} ${size}" aria-hidden="true" focusable="false">
    <defs><clipPath id="${clipId}"><circle cx="${c}" cy="${c}" r="${ring - 2}"/></clipPath></defs>
    <circle cx="${c}" cy="${c}" r="${ring}" fill="#F4F6F9"/>
    <g class="cw-dial-ring">${ticks}</g>
    <g class="cw-dial-route" clip-path="url(#${clipId})">
      <path class="cw-dial-casing" d="" fill="none" stroke="#FFFFFF" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>
      <path class="cw-dial-path" d="" fill="none" stroke="var(--accent,#3B5BFD)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
      <path class="cw-dial-dash" d="" fill="none" stroke="var(--accent,#3B5BFD)" stroke-width="7" stroke-linecap="round" stroke-dasharray="1 13"/>
      <g class="cw-dial-tip" transform=""><path d="M0 -10 9 4 -9 4Z" fill="var(--accent,#3B5BFD)"/></g>
    </g>
    ${cps}
    <g transform="translate(${user.x} ${user.y})"><circle r="11" fill="#FFFFFF"/><path d="M0 -8 7 7 0 3.5 -7 7Z" fill="var(--ink,#0F172A)"/></g>
  </svg>`;
}

let instances = 0;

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
    <div class="cw-dial" role="img" aria-label="Path ahead">${dialSvg(DIAL_PX, `cw-dial-clip-${instances++}`)}</div>
    <div class="cw-guide-info">
      <button type="button" class="cw-guide-badge" data-state="off">Compass off</button>
      <span class="cw-guide-m">– m</span>
      <span class="cw-guide-dir"></span>
      <span class="cw-guide-meta"><b></b><span></span></span>
      <span class="cw-guide-hint" hidden>Wave your phone in a figure 8</span>
    </div>`;
  root.prepend(card);

  const q = (sel) => card.querySelector(sel);
  const dialEl = q('.cw-dial');
  const ringEl = q('.cw-dial-ring');
  const casingEl = q('.cw-dial-casing');
  const pathEl = q('.cw-dial-path');
  const dashEl = q('.cw-dial-dash');
  const tipEl = q('.cw-dial-tip');
  const routeEl = q('.cw-dial-route');
  const cpEls = Object.fromEntries([...card.querySelectorAll('[data-cp]')].map((t) => [t.dataset.cp, t]));
  const badgeEl = q('.cw-guide-badge');
  const metresEl = q('.cw-guide-m');
  const dirEl = q('.cw-guide-dir');
  const metaBoldEl = q('.cw-guide-meta b');
  const metaRestEl = q('.cw-guide-meta span');
  const hintEl = q('.cw-guide-hint');

  const travel = createTravelTracker();
  const reduceMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const last = {};
  let rafId = 0;

  // Text/attribute writes only when the value changed.
  const put = (key, el, text) => {
    if (last[key] !== text) { el.textContent = text; last[key] = text; }
  };
  const attr = (key, el, name, value) => {
    if (last[key] !== value) { el.setAttribute(name, value); last[key] = value; }
  };

  // ---- badge
  badgeEl.addEventListener('click', () => {
    const st = badgeEl.dataset.state;
    if (st === 'off') document.getElementById('compass-btn')?.click();
    else if (st === 'poor') hintEl.hidden = !hintEl.hidden;
  });
  function renderBadge(state) {
    if (last.badge === state) return;
    last.badge = state;
    const b = BADGES[state];
    badgeEl.dataset.state = state;
    badgeEl.textContent = b.text;
    badgeEl.disabled = !b.action;
    if (state === 'off') badgeEl.setAttribute('aria-label', 'Compass off. Turn on compass');
    else badgeEl.removeAttribute('aria-label');
    if (state !== 'poor') hintEl.hidden = true;
  }

  // ---- dial: animated toward targetUp along the shortest way round
  let dialInput = { ahead: [], user: null, dashFromM: null };
  let targetUp = 0;   // accumulated degrees (may leave 0..360)
  let shownUp = null; // accumulated degrees currently drawn
  let dialRaf = 0;

  function drawDial() {
    const g = dialGeometry({ ...dialInput, upDeg: shownUp ?? 0, size: DIAL_PX });
    const { c } = dialRadii(DIAL_PX);
    attr('ring', ringEl, 'transform', `rotate(${g.ringRotationDeg} ${c} ${c})`);
    for (const k of g.cardinals) {
      attr(`cpx${k.label}`, cpEls[k.label], 'x', String(k.x));
      attr(`cpy${k.label}`, cpEls[k.label], 'y', String(k.y));
    }
    attr('pathD', pathEl, 'd', g.solidD);
    attr('dashD', dashEl, 'd', g.dashD);
    attr('casingD', casingEl, 'd', g.pathD);
    attr('tip', tipEl, 'transform', `translate(${g.tip.x} ${g.tip.y}) rotate(${g.tip.angleDeg})`);
    const empty = g.tip.x === g.user.x && g.tip.y === g.user.y;
    attr('routeVis', routeEl, 'visibility', empty ? 'hidden' : 'visible');
  }

  function stepDial() {
    dialRaf = 0;
    const instant = shownUp === null || (reduceMotion && reduceMotion.matches);
    const diff = shownUp === null ? 0 : targetUp - shownUp;
    if (instant || Math.abs(diff) < 0.3) shownUp = targetUp;
    else shownUp += diff * 0.25;
    drawDial();
    if (shownUp !== targetUp) dialRaf = requestAnimationFrame(stepDial);
  }

  function updateDial(ahead, user, up, dashFromM = null) {
    dialInput = { ahead, user, dashFromM };
    targetUp = shortestRotation(shownUp, up);
    if (!dialRaf) stepDial();
  }

  // ---- card
  function render() {
    rafId = 0;
    const s = get();
    const u = s.user || {};
    const d = s.destination;

    if (!hasPos(d)) {
      card.hidden = true; // plain map browsing: no card (ui-spec)
      return;
    }
    card.hidden = false;
    const name = shortName(d);
    const compass = Number.isFinite(u.heading) ? u.heading : null;
    renderBadge(badgeState(compass, u.headingAccuracy ?? null));
    const up = compass ?? travel.course ?? 0; // heading-up, else course-up, else north-up

    if (!hasPos(u)) {
      put('m', metresEl, '– m');
      put('dir', dirEl, 'Waiting for your location…');
      put('metaB', metaBoldEl, '');
      put('metaR', metaRestEl, `Heading to ${name}`);
      attr('aria', dialEl, 'aria-label', 'Waiting for your location');
      updateDial([], null, up);
      return;
    }

    // Read state.route defensively: it may be null, stale (another destination),
    // a straight-line fallback, or not yet have progress for this position.
    const route = s.route && s.route.destId === d.id ? s.route : null;
    const real = route && !route.fallback ? route : null;
    const prog = real && real.progress && real.progress.next ? real.progress : null;

    let metres, dir, aria, ahead, metaB, metaR;
    let dashFromM = null;
    if (prog) {
      const next = prog.next;
      metres = next.metres;
      const pt = pointName(Number.isFinite(next.bearingDeg) ? next.bearingDeg : bearing(u, d));
      if (real.lastBitM > UNMAPPED_LAST_BIT_M && Number.isFinite(prog.remainingM)) {
        dashFromM = Math.max(0, prog.remainingM - real.lastBitM); // where the dashed last bit starts
      }
      if (next.kind === 'arrive') {
        ({ metres, dir } = arrivalWords({ name, metres, lastBitM: real.lastBitM, compassOn: compass !== null, pt, room: d.room || null, side: next.destSide ?? null, past: next.past ?? null }));
      } else {
        dir = moveWords({ next, compassOn: compass !== null, pt });
      }
      aria = `Path ahead: ${formatDistance(metres)}, ${dir}`;
      ahead = Array.isArray(prog.ahead) && prog.ahead.length >= 2 ? prog.ahead : [d];
      metaB = formatDistance(prog.remainingM);
      metaR = ` · ${walkMinutes(prog.remainingM)} min to ${name}`;
    } else {
      metres = distance(u, d);
      const toDest = bearing(u, d);
      if (metres < FREEZE_BELOW_M) dir = `You're at ${name}`;
      else if (compass !== null) dir = `${name} is ${relativeWords(relativeAngle(toDest, compass))}`;
      else dir = `${name} is ${compassWords(toDest)}`;
      aria = `Straight line to ${name}: ${formatDistance(metres)}`;
      ahead = [d];
      if (real && Number.isFinite(real.lengthM)) {
        // A real route whose progress hasn't arrived yet (a route patch before the user patch).
        metaB = formatDistance(real.lengthM);
        metaR = ` · ${walkMinutes(real.lengthM)} min to ${name}`;
      } else if (route && route.fallback) {
        // R15: only a fallback route for this destination says so.
        metaB = '';
        metaR = 'Straight line · no path found';
      } else {
        // No route yet (null, or still for another destination): straight-line total.
        metaB = formatDistance(metres);
        metaR = ` · ${walkMinutes(metres)} min to ${name}`;
      }
    }

    put('m', metresEl, formatDistance(metres));
    put('dir', dirEl, dir);
    put('metaB', metaBoldEl, metaB);
    put('metaR', metaRestEl, metaR);
    attr('aria', dialEl, 'aria-label', aria);
    updateDial(ahead, u, up, dashFromM);
  }

  function schedule() {
    if (!rafId) rafId = requestAnimationFrame(render);
  }

  // R16: re-render when the course expires, so a student who stops goes north-up
  // even if no further fix arrives.
  let expiryTimer = 0;
  function armExpiry() {
    clearTimeout(expiryTimer);
    const ms = travel.expiresInMs;
    if (ms !== null) expiryTimer = setTimeout(schedule, ms + 50);
  }

  let destKey = get().destination?.id ?? null;
  subscribe((s, patch) => {
    if ('destination' in patch) {
      const key = s.destination?.id ?? null;
      if (key !== destKey) {
        destKey = key;
        travel.reset(); // a new trip starts without an old course
        travel.update(s.user);
      }
    }
    if ('user' in patch) travel.update(s.user);
    if ('user' in patch || 'destination' in patch) armExpiry();
    if ('user' in patch || 'destination' in patch || 'screen' in patch || 'route' in patch) schedule();
  });
  travel.update(get().user);
  schedule();
}

if (typeof document !== 'undefined') init();
