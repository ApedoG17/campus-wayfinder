// "Simulate walk": moves state.user along the straight line to the destination
// at 1.4 m/s, one step every 250 ms, with heading = bearing of travel.
// Owner: agent C. Self-initialises on import (contract/decisions.md D1).
//
// While it runs (and after it stops, until "Use live GPS"), the simulation owns
// state.user; map.js pauses watchPosition on the window event below.

import { get, set, subscribe } from './state.js';
import { distance, bearing, interpolate, nearestOnSegment } from './geo.js';

export const SPEED_MPS = 1.4;
export const TICK_MS = 250;
export const STEP_M = (SPEED_MPS * TICK_MS) / 1000; // 0.35 m per tick
export const SIM_ACCURACY_M = 5;                    // so B's arrival radius is max(15, 5) = 15 m
const SIM_EVENT = 'wayfinder:simulate';
const M_PER_DEG_LAT = 111320;

const hasPos = (p) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

// Tokens from ui.css with hex fallbacks. #arrow prefix outranks generic button rules.
const CSS = `
#arrow .cw-sim{display:flex;justify-content:flex-end;align-items:center;flex-wrap:wrap;gap:8px;margin:0 0 10px}
#arrow .cw-sim-pill{display:inline-flex;align-items:center;gap:6px;min-height:44px;min-width:44px;padding:0 16px;
  border:1px solid var(--line,#E2E6EC);border-radius:999px;background:var(--surface,#FFFFFF);color:var(--ink,#0F172A);
  font:600 13px/1 Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;
  box-shadow:0 4px 12px rgba(15,23,42,.10);cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
#arrow .cw-sim-pill[hidden]{display:none}
#arrow .cw-sim-pill svg{width:16px;height:16px;color:var(--accent,#3B5BFD)}
#arrow .cw-sim-pill.cw-sim-on{background:var(--ink,#0F172A);color:#FFFFFF;border-color:var(--ink,#0F172A)}
#arrow .cw-sim-pill.cw-sim-on svg{color:#FFFFFF}
#arrow .cw-sim-pill:disabled{opacity:.6;cursor:default}
#arrow .cw-sim-pill:focus-visible{outline:3px solid var(--accent,#3B5BFD);outline-offset:2px}
#arrow .cw-sim-hint{padding:6px 10px;border-radius:999px;background:rgba(255,255,255,.86);color:var(--muted,#5B6474);
  font:500 12px/1.2 Inter,system-ui,sans-serif}
#arrow .cw-sim-hint[hidden]{display:none}
`;

const WALK_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 5l8 7-8 7z" fill="currentColor"/></svg>`;

// Point `metres` from `p` on compass bearing `deg` (flat approximation; campus scale).
export function offsetPoint(p, deg, metres) {
  const r = (deg * Math.PI) / 180;
  const dLat = (metres * Math.cos(r)) / M_PER_DEG_LAT;
  const dLng = (metres * Math.sin(r)) / (M_PER_DEG_LAT * Math.cos((p.lat * Math.PI) / 180));
  return { lat: p.lat + dLat, lng: p.lng + dLng };
}

// D7: user position if known, else state.current, else 250 m south-west of the destination.
export function startPoint(s) {
  if (hasPos(s.user)) return { lat: s.user.lat, lng: s.user.lng };
  if (hasPos(s.current)) return { lat: s.current.lat, lng: s.current.lng };
  return offsetPoint(s.destination, 225, 250);
}

// One tick: advance `stepM` metres from `pos` straight towards `dest`.
// Returns { pos, heading, remaining, arrived }; heading is null if it did not move.
export function stepToward(pos, dest, stepM = STEP_M) {
  const remaining = distance(pos, dest);
  if (remaining <= stepM) {
    return {
      pos: { lat: dest.lat, lng: dest.lng },
      heading: remaining > 0.01 ? bearing(pos, dest) : null,
      remaining: 0,
      arrived: true,
    };
  }
  const next = interpolate(pos, dest, stepM / remaining);
  return { pos: next, heading: bearing(pos, next), remaining: distance(next, dest), arrived: false };
}

// One tick along a polyline: advance `stepM` metres from `alongM` (metres from points[0]).
// Returns { pos, heading, alongM, arrived }; arrived lands exactly on the last point.
export function stepAlong(points, alongM, stepM = STEP_M) {
  const last = points[points.length - 1];
  if (!last || points.length < 2) {
    return { pos: last ? { lat: last.lat, lng: last.lng } : null, heading: null, alongM: 0, arrived: true };
  }
  const target = alongM + stepM;
  let start = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const len = distance(a, b);
    const end = start + len;
    if (target < end && len > 0) {
      return { pos: interpolate(a, b, (target - start) / len), heading: bearing(a, b), alongM: target, arrived: false };
    }
    start = end;
  }
  // Past the end: land on the last point, heading along the last non-empty segment.
  let heading = null;
  for (let i = points.length - 2; i >= 0; i--) {
    if (distance(points[i], last) > 0.01) {
      heading = bearing(points[i], last);
      break;
    }
  }
  return { pos: { lat: last.lat, lng: last.lng }, heading, alongM: start, arrived: true };
}

// Metres along `points` (from points[0]) of the point on the polyline nearest `p`.
export function alongOf(points, p) {
  let best = null;
  let start = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const len = distance(points[i], points[i + 1]);
    const s = nearestOnSegment(p, points[i], points[i + 1]);
    if (!best || s.distM < best.distM) best = { distM: s.distM, alongM: start + s.t * len };
    start += len;
  }
  return best ? best.alongM : 0;
}

// Snapshot of a real route's points for `target`, or null (fallback, other place, too short).
function routeLine(rt, target) {
  return rt && !rt.fallback && target && rt.destId === target.id && Array.isArray(rt.points) && rt.points.length >= 2
    ? rt.points.map((q) => ({ lat: q.lat, lng: q.lng }))
    : null;
}

// user patch for a simulated fix (R11: headingAccuracy stays consistent with heading).
// noCompass -> heading and headingAccuracy null; a real heading -> 'good'; a null step
// heading keeps the previous pair.
export function simulatedUser(u, p, heading, noCompass) {
  const base = { ...u, lat: p.lat, lng: p.lng, accuracy: SIM_ACCURACY_M };
  if (noCompass) return { ...base, heading: null, headingAccuracy: null };
  if (heading == null) return base;
  return { ...base, heading, headingAccuracy: 'good' };
}

// user patch when handing back to live GPS: heading and its accuracy restore together.
export function releasedUser(u, headingBefore, headingAccuracyBefore) {
  const h = headingBefore ?? null;
  return { ...u, heading: h, headingAccuracy: h === null ? null : headingAccuracyBefore ?? null };
}

function init() {
  const noCompass = /[?&]nocompass(?:[=&]|$)/.test(location.search);
  const host = document.getElementById('arrow') || document.getElementById('viewport');
  if (!host) {
    console.error('[simulate] no #arrow or #viewport to attach to');
    return;
  }

  if (!document.getElementById('cw-sim-style')) {
    const style = document.createElement('style');
    style.id = 'cw-sim-style';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  // Small white pills above the guide card, aligned right (ui-spec), so the card stays clear.
  const box = document.createElement('div');
  box.className = 'cw-sim';
  box.innerHTML = `
    <small class="cw-sim-hint" id="cw-sim-hint" hidden></small>
    <button type="button" class="cw-sim-pill cw-sim-live" hidden>Use live GPS</button>
    <button type="button" class="cw-sim-pill cw-sim-btn" aria-describedby="cw-sim-hint">${WALK_ICON}<span>Simulate walk</span></button>`;
  host.prepend(box);

  const btn = box.querySelector('.cw-sim-btn');
  const liveBtn = box.querySelector('.cw-sim-live');
  const hint = box.querySelector('.cw-sim-hint');
  const btnLabel = btn.querySelector('span');

  let timer = null;        // setInterval id while walking
  let owning = false;      // simulation owns state.user (walking, or holding the last spot)
  let pos = null;          // simulated position
  let target = null;       // destination place being walked to
  let headingBefore = null; // restored when handing back to live GPS
  let accuracyBefore = null;
  let line = null;         // snapshot of route.points (taken at walk start, or when a real
                           // route first appears during a straight walk; reroutes ignored)
  let along = 0;           // metres walked along `line`

  function announce(active) {
    window.dispatchEvent(new CustomEvent(SIM_EVENT, { detail: { active } }));
  }

  function write(p, heading) {
    set({ user: simulatedUser(get().user, p, heading, noCompass) });
  }

  function tick() {
    if (!target) return stopWalk();
    if (!line) {
      // Walking straight because no real route existed at the start: adopt one once
      // route.js has it, continuing from the projection of the current position.
      line = routeLine(get().route, target);
      if (line) along = alongOf(line, pos);
    }
    const r = line ? stepAlong(line, along, STEP_M) : stepToward(pos, target);
    if (line) along = r.alongM;
    pos = r.pos;
    write(pos, r.heading);
    if (r.arrived) stopWalk();
  }

  function startWalk() {
    const s = get();
    if (!hasPos(s.destination) || timer) return;
    if (!owning) {
      owning = true;
      headingBefore = s.user.heading ?? null;
      accuracyBefore = s.user.headingAccuracy ?? null;
    }
    // Every walk start, not only the first: the 3D view re-centres on it, and
    // map.js treats a repeat as a no-op (watchPosition is already paused).
    announce(true);
    target = s.destination;
    line = routeLine(s.route, target);
    along = 0;
    pos = line ? line[0] : startPoint(s);
    write(pos, line ? bearing(line[0], line[1]) : bearing(pos, target));
    timer = setInterval(tick, TICK_MS);
    render();
  }

  function stopWalk() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    target = null;
    line = null;
    render();
  }

  function releaseToGps() {
    stopWalk();
    if (!owning) return;
    owning = false;
    set({ user: releasedUser(get().user, headingBefore, accuracyBefore) });
    announce(false);
    render();
  }

  function render() {
    const hasDest = hasPos(get().destination);
    btnLabel.textContent = timer ? 'Stop walk' : 'Simulate walk';
    btn.classList.toggle('cw-sim-on', !!timer);
    btn.disabled = !timer && !hasDest;
    hint.textContent = hasDest ? '' : 'Pick a destination first';
    hint.hidden = hasDest;
    liveBtn.hidden = !owning || !!timer;
  }

  btn.addEventListener('click', () => (timer ? stopWalk() : startWalk()));
  liveBtn.addEventListener('click', releaseToGps);
  window.addEventListener('pagehide', stopWalk);

  subscribe((s, patch) => {
    if (!('destination' in patch)) return;
    // A changed or cleared destination ends the current walk.
    if (timer && (!s.destination || s.destination.id !== target.id)) stopWalk();
    else render();
  });

  render();
}

if (typeof document !== 'undefined') init();
