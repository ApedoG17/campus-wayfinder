// Labels for the 3D view: which labels exist (labelCandidates), which of them
// fit on screen (declutter), and a DOM layer that shows them (createLabelLayer).
// labelCandidates, declutter, uprightAngle and anchorBox are pure; only the
// layer touches the DOM. No three.js import: the camera's own matrices are read.
//
// World axes as in camera.js: x = metres east, z = metres south, y = up.

import { ICONS } from './icons.js';

// Priorities (spec Goals): destination > place icons > building names > streets.
const PRI = { dest: 0, poi: 1, building: 2, road: 3 };
const SHORT_MAX = 16; // longest alias used as a short name
const BUILDING_WRAP = 120; // px; building names wrap at this width
const MARGIN_X = 6; // px kept clear between labels
const MARGIN_Y = 4;
const DECLUTTER_MS = 150; // re-run the declutter at most this often while moving
const DEST_MIN_H = 14; // the destination is drawn at least this tall (spec §4)

// ---------- geometry helpers ----------

// Accepts [{x,z}, ...] or a flat [x,z,x,z,...] ring.
function toPoints(ring) {
  if (!ring || !ring.length) return [];
  if (typeof ring[0] === 'number') {
    const out = [];
    for (let i = 0; i + 1 < ring.length; i += 2) out.push({ x: ring[i], z: ring[i + 1] });
    return out;
  }
  return ring;
}

function ringArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j].x * pts[i].z - pts[i].x * pts[j].z;
  return Math.abs(a) / 2;
}

function inRing(pts, x, z) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function footprintContains(b, x, z) {
  if (!inRing(toPoints(b.outline), x, z)) return false;
  for (const hole of b.holes || []) if (inRing(toPoints(hole), x, z)) return false;
  return true;
}

function footprintArea(b) {
  let a = ringArea(toPoints(b.outline));
  for (const hole of b.holes || []) a -= ringArea(toPoints(hole));
  return a;
}

// Length and midpoint (half-way along) of a flat [x,z,...] polyline, with the
// segment the midpoint falls on.
function lineMid(flat) {
  const pts = toPoints(flat);
  const seg = [];
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    seg.push(d);
    len += d;
  }
  if (pts.length < 2 || len === 0) return null;
  let half = len / 2;
  for (let i = 0; i < seg.length; i++) {
    if (half <= seg[i] || i === seg.length - 1) {
      const a = pts[i];
      const b = pts[i + 1];
      const t = seg[i] ? Math.min(1, half / seg[i]) : 0;
      return { len, x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dir: [{ x: a.x, z: a.z }, { x: b.x, z: b.z }] };
    }
    half -= seg[i];
  }
  return null;
}

// ---------- candidates ----------

export function shortName(place) {
  const alias = (place.aliases || []).find((a) => a && a.length <= SHORT_MAX);
  return alias || place.name;
}

// Rough sizes (px) used until the layer has measured the real element.
function estimate(kind, text, hasIcon) {
  const n = text.length;
  if (kind === 'dest') return { w: n * 7.6 + 22, h: 38 };
  if (kind === 'poi') return { w: n * 7 + (hasIcon ? 24 : 0), h: 20 };
  if (kind === 'building') {
    const line = n * 6.2;
    return { w: Math.min(BUILDING_WRAP, line), h: 14 * Math.max(1, Math.ceil(line / BUILDING_WRAP)) };
  }
  return { w: n * 6, h: 14 };
}

// A uniform grid over the buildings' outline bounding boxes, cached per
// buildings array: point-in-footprint lookups then test only the few
// buildings in the point's cell, which keeps labelCandidates (places x
// buildings) to a few ms.
const GRID_M = 60;
const gridCache = new WeakMap();
function gridOf(buildings) {
  const hit = gridCache.get(buildings);
  if (hit && hit.n === buildings.length) return hit;
  const cells = new Map();
  buildings.forEach((b, i) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of toPoints(b.outline)) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.z < z0) z0 = p.z;
      if (p.z > z1) z1 = p.z;
    }
    if (!(x1 >= x0 && z1 >= z0)) return;
    for (let cx = Math.floor(x0 / GRID_M); cx <= Math.floor(x1 / GRID_M); cx++) {
      for (let cz = Math.floor(z0 / GRID_M); cz <= Math.floor(z1 / GRID_M); cz++) {
        const k = `${cx},${cz}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(i);
      }
    }
  });
  const grid = { n: buildings.length, cells };
  gridCache.set(buildings, grid);
  return grid;
}
const NONE = [];
const cellAt = (grid, x, z) => grid.cells.get(`${Math.floor(x / GRID_M)},${Math.floor(z / GRID_M)}`) || NONE;

export function labelCandidates({ places = [], buildings = [], roads = [], project, destId = null }) {
  const out = [];
  const grid = gridOf(buildings);
  const covered = new Set(); // buildings holding a labelled place

  // Height of the tallest building whose footprint holds a point (0 if none).
  const heightAt = (x, z) => {
    let h = 0;
    for (const i of cellAt(grid, x, z)) {
      const b = buildings[i];
      if (b.h > h && footprintContains(b, x, z)) h = b.h;
    }
    return h;
  };

  for (const p of places) {
    const isDest = destId != null && p.id === destId;
    const icon = Object.hasOwn(ICONS, p.category) ? p.category : undefined;
    if (!isDest && !icon && !p.description) continue;
    const { x, z } = project(p.lat, p.lng);
    for (const i of cellAt(grid, x, z)) if (footprintContains(buildings[i], x, z)) covered.add(i);
    const kind = isDest ? 'dest' : 'poi';
    const text = shortName(p);
    const ground = heightAt(x, z);
    const c = {
      id: `${kind}:${p.id}`,
      kind,
      priority: PRI[kind],
      text,
      x,
      y: isDest ? Math.max(ground, DEST_MIN_H) + 2 : ground + 1,
      z,
      ...estimate(kind, text, !!icon),
    };
    if (icon && !isDest) c.icon = icon;
    out.push(c);
  }

  const named = [];
  buildings.forEach((b, i) => {
    if (!b.name) return;
    if (covered.has(i)) return;
    named.push({ b, i, area: footprintArea(b) });
  });
  named.sort((a, b) => b.area - a.area);
  for (const { b, i } of named) {
    const at = b.centroid || polygonCentre(toPoints(b.outline));
    out.push({
      id: `building:${i}`,
      kind: 'building',
      priority: PRI.building,
      text: b.name,
      x: at.x,
      y: (b.h || 0) + 1,
      z: at.z,
      ...estimate('building', b.name),
    });
  }

  const longest = new Map(); // name -> { mid, order }
  for (const [, name, line] of roads) {
    if (!name) continue;
    const mid = lineMid(line);
    if (!mid) continue;
    const prev = longest.get(name);
    if (!prev || mid.len > prev.len) longest.set(name, mid);
  }
  for (const [name, mid] of longest) {
    out.push({
      id: `road:${name}`,
      kind: 'road',
      priority: PRI.road,
      text: name,
      x: mid.x,
      y: 0.5,
      z: mid.z,
      ...estimate('road', name),
      roadDir: mid.dir,
    });
  }

  // Stable sort: priority first, then the order built above.
  return out.map((c, i) => [c, i]).sort((a, b) => a[0].priority - b[0].priority || a[1] - b[1]).map((e) => e[0]);
}

function polygonCentre(pts) {
  let x = 0;
  let z = 0;
  for (const p of pts) {
    x += p.x;
    z += p.z;
  }
  return pts.length ? { x: x / pts.length, z: z / pts.length } : { x: 0, z: 0 };
}

// ---------- declutter ----------

// Greedy: by priority, then input order. A box is rejected if it overlaps an
// accepted box (with a 6 px x / 4 px y margin), reaches under the top bar or
// the bottom cards, or leaves the screen.
export function declutter(boxes, { top = 0, bottom = 0, width, height }) {
  const order = boxes.map((b, i) => [b, i]).sort((a, b) => a[0].priority - b[0].priority || a[1] - b[1]);
  const kept = [];
  const ids = new Set();
  for (const [b] of order) {
    if (b.t < top || b.b > height - bottom || b.l < 0 || b.r > width) continue;
    const hit = kept.some(
      (k) => b.l < k.r + MARGIN_X && b.r > k.l - MARGIN_X && b.t < k.b + MARGIN_Y && b.b > k.t - MARGIN_Y,
    );
    if (hit) continue;
    kept.push(b);
    ids.add(b.id);
  }
  return ids;
}

// ---------- screen helpers ----------

// Screen angle (degrees) of the line a -> b, turned so text reads upright:
// always within [-90, 90).
export function uprightAngle(ax, ay, bx, by) {
  let a = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
  if (a >= 90) a -= 180;
  if (a < -90) a += 180;
  return a + 0; // + 0 turns -0 into 0
}

// Screen box of a label of size w x h at anchor (sx, sy). The pin sits above
// its anchor (its stem ends there); everything else is centred on it. A
// rotated label's box is the axis-aligned bounds of the rotated rectangle.
export function anchorBox(kind, sx, sy, w, h, angleDeg = 0) {
  if (kind === 'dest') return { l: sx - w / 2, t: sy - h, r: sx + w / 2, b: sy };
  let bw = w;
  let bh = h;
  if (angleDeg) {
    const r = (angleDeg * Math.PI) / 180;
    const c = Math.abs(Math.cos(r));
    const s = Math.abs(Math.sin(r));
    bw = w * c + h * s;
    bh = w * s + h * c;
  }
  return { l: sx - bw / 2, t: sy - bh / 2, r: sx + bw / 2, b: sy + bh / 2 };
}

// World point -> screen px through a three.js camera (its matrices only).
// Returns null behind the camera or beyond the far plane.
function toScreen(camera, x, y, z, width, height) {
  const v = camera.matrixWorldInverse.elements;
  const p = camera.projectionMatrix.elements;
  const cx = v[0] * x + v[4] * y + v[8] * z + v[12];
  const cy = v[1] * x + v[5] * y + v[9] * z + v[13];
  const cz = v[2] * x + v[6] * y + v[10] * z + v[14];
  const cw = v[3] * x + v[7] * y + v[11] * z + v[15];
  const X = p[0] * cx + p[4] * cy + p[8] * cz + p[12] * cw;
  const Y = p[1] * cx + p[5] * cy + p[9] * cz + p[13] * cw;
  const Z = p[2] * cx + p[6] * cy + p[10] * cz + p[14] * cw;
  const W = p[3] * cx + p[7] * cy + p[11] * cz + p[15] * cw;
  if (W <= 1e-6) return null;
  const nz = Z / W;
  if (nz > 1) return null;
  return { x: ((X / W + 1) / 2) * width, y: ((1 - Y / W) / 2) * height };
}

// ---------- DOM layer ----------

const STYLE_ID = 'm3d-label-style';
const HALO = '0 0 2px #fff,0 0 2px #fff,0 0 3px #fff,0 0 4px #fff';
const CSS = `
.m3d-labels{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:1}
.m3d-lbl{position:absolute;left:0;top:0;pointer-events:none;visibility:hidden;white-space:nowrap;
  font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-shadow:${HALO}}
.m3d-road{font-size:10.5px;font-weight:500;line-height:1.2;color:#70757A;letter-spacing:.02em}
.m3d-building{font-size:11px;font-weight:500;line-height:1.2;color:#5F6368;white-space:normal;
  max-width:${BUILDING_WRAP}px;width:max-content;text-align:center}
.m3d-poi{display:flex;align-items:center;gap:5px;font-size:12px;font-weight:600;line-height:1.2;color:#202124}
.m3d-ico{flex:none;width:18px;height:18px;border-radius:50%;display:grid;place-items:center;
  box-shadow:0 1px 2px rgba(0,0,0,.25)}
.m3d-ico svg{display:block}
.m3d-dest{display:flex;flex-direction:column;align-items:center}
.m3d-dest b{background:#0F172A;color:#fff;font-size:12px;font-weight:700;line-height:1.2;padding:5px 10px;
  border-radius:999px;box-shadow:0 0 0 2px #fff,0 2px 6px rgba(0,0,0,.25);text-shadow:none}
.m3d-dest i{width:2px;height:12px;background:#0F172A;box-shadow:0 0 0 1px #fff}
`;

function ensureStyle(doc) {
  if (doc.getElementById(STYLE_ID)) return;
  const s = doc.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  doc.head.appendChild(s);
}

function render(doc, el, c) {
  el.className = `m3d-lbl m3d-${c.kind}`;
  el.textContent = '';
  if (c.kind === 'dest') {
    const b = doc.createElement('b');
    b.textContent = c.text;
    el.append(b, doc.createElement('i'));
  } else if (c.kind === 'poi' && c.icon && Object.hasOwn(ICONS, c.icon)) {
    const ico = doc.createElement('span');
    ico.className = 'm3d-ico';
    ico.style.background = ICONS[c.icon].bg;
    ico.innerHTML = ICONS[c.icon].svg; // fixed markup from icons.js
    const t = doc.createElement('span');
    t.textContent = c.text;
    el.append(ico, t);
  } else {
    el.textContent = c.text;
  }
}

// update(camera, candidates, band, opts):
//   camera      a three.js camera (its matrices are read; updateMatrixWorld is called)
//   candidates  from labelCandidates (sorted by priority)
//   band        { top, bottom } px covered by the top bar and the bottom cards
//   opts.force  re-run the declutter now (call once when the camera stops)
//   opts.now    timestamp in ms (defaults to performance.now())
// Positions are refreshed on every call; the declutter runs at most every
// 150 ms unless forced, or the candidates, band or size changed. A new
// candidates array drops the elements of ids no longer in it.
// remeasure(): forget the cached label sizes (e.g. after a web font loads)
// and re-run the declutter on the next update. Called once automatically
// when document.fonts.ready resolves.
export function createLabelLayer(container) {
  const doc = container.ownerDocument;
  ensureStyle(doc);
  const root = doc.createElement('div');
  root.className = 'm3d-labels';
  root.setAttribute('aria-hidden', 'true');
  container.appendChild(root);

  const items = new Map(); // id -> { el, key, w, h, shown }
  let accepted = new Set();
  let lastRun = -Infinity;
  let lastKey = '';
  let lastCands = null;
  let destroyed = false;

  function item(c) {
    const key = `${c.kind}|${c.text}|${c.icon || ''}`;
    let it = items.get(c.id);
    if (!it) {
      const el = doc.createElement('div');
      root.appendChild(el);
      it = { el, key: '', w: 0, h: 0, shown: false };
      items.set(c.id, it);
    }
    if (it.key !== key) {
      render(doc, it.el, c);
      it.key = key;
      it.w = 0; // measure again
      it.h = 0;
    }
    return it;
  }

  // Only shown labels get their own compositor layer (will-change).
  function hide(it) {
    if (!it.shown) return;
    it.el.style.visibility = 'hidden';
    it.el.style.willChange = '';
    it.shown = false;
  }

  function update(camera, candidates, band = {}, opts = {}) {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height || !camera) return;
    if (camera.updateMatrixWorld) camera.updateMatrixWorld();
    const top = band.top || 0;
    const bottom = band.bottom || 0;
    const now = opts.now ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const key = `${width}x${height}|${top}|${bottom}`;
    const redo = opts.force || candidates !== lastCands || key !== lastKey || now - lastRun >= DECLUTTER_MS;

    if (candidates !== lastCands) {
      const live = new Set(candidates.map((c) => c.id));
      for (const [id, it] of items) {
        if (live.has(id)) continue;
        it.el.remove();
        items.delete(id);
      }
    }

    // Project every candidate; anchors outside the screen are skipped.
    const placed = new Map(); // id -> { c, sx, sy, angle }
    for (const c of candidates) {
      if (!redo && !accepted.has(c.id)) continue;
      const s = toScreen(camera, c.x, c.y, c.z, width, height);
      if (!s || s.x < 0 || s.x > width || s.y < 0 || s.y > height) continue;
      let angle = 0;
      if (c.kind === 'road' && c.roadDir) {
        const a = toScreen(camera, c.roadDir[0].x, c.y, c.roadDir[0].z, width, height);
        const b = toScreen(camera, c.roadDir[1].x, c.y, c.roadDir[1].z, width, height);
        if (a && b) angle = uprightAngle(a.x, a.y, b.x, b.y);
      }
      placed.set(c.id, { c, sx: s.x, sy: s.y, angle });
    }

    if (redo) {
      // Create new elements first, then measure them together (one layout).
      // A candidate without text (the box kept clear over your dot) is only a
      // keep-out box of its given size: it has no element.
      const fresh = [];
      for (const { c } of placed.values()) {
        if (!c.text) continue;
        const it = item(c);
        if (!it.w) fresh.push(it);
      }
      for (const it of fresh) {
        it.w = it.el.offsetWidth;
        it.h = it.el.offsetHeight;
      }
      const boxes = [];
      for (const { c, sx, sy, angle } of placed.values()) {
        const it = c.text ? items.get(c.id) : null;
        const w = (it && it.w) || c.w;
        const h = (it && it.h) || c.h;
        boxes.push({ id: c.id, priority: c.priority, ...anchorBox(c.kind, sx, sy, w, h, angle) });
      }
      accepted = declutter(boxes, { top, bottom, width, height });
      lastRun = now;
      lastKey = key;
      lastCands = candidates;
    }

    for (const [id, it] of items) {
      const p = placed.get(id);
      if (!p || !accepted.has(id)) {
        hide(it);
        continue;
      }
      const shift = p.c.kind === 'dest' ? 'translate(-50%,-100%)' : 'translate(-50%,-50%)';
      const turn = p.angle ? ` rotate(${p.angle.toFixed(1)}deg)` : '';
      it.el.style.transform = `translate(${p.sx.toFixed(1)}px,${p.sy.toFixed(1)}px) ${shift}${turn}`;
      if (!it.shown) {
        it.el.style.visibility = 'visible';
        it.el.style.willChange = 'transform';
        it.shown = true;
      }
    }
  }

  function remeasure() {
    for (const it of items.values()) {
      it.w = 0;
      it.h = 0;
    }
    lastRun = -Infinity; // the next update re-runs the declutter
  }

  // Inter (or a fallback) may arrive after the first labels were measured.
  if (doc.fonts && doc.fonts.ready && typeof doc.fonts.ready.then === 'function') {
    doc.fonts.ready.then(
      () => {
        if (!destroyed) remeasure();
      },
      () => {},
    );
  }

  function destroy() {
    destroyed = true;
    root.remove();
    items.clear();
  }

  return { update, remeasure, destroy, element: root };
}
