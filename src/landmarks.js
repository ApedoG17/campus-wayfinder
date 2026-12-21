// Landmarks for the walking steps (#44, decisions.md D32): "turn left by Balme Library",
// "past the Great Hall on your right". Pure, so Node tests can import it; route.js calls it
// with the buildings of data/map3d.json.
//
// A step must never name something the student can't see. A place is named only when it is
// close, and the straight line from the path to its nearest wall crosses no mapped building.
// Trees and garden walls aren't on the map, which is why the distances are short.

import { toLocal, distance } from './geo.js';

const TURN_NEAR_M = 30;    // a landmark at a turn is this close to it...
const TURN_BEFORE_M = 15;  // ...and already in sight this far before it
const PASS_NEAR_M = 30;    // a landmark passed on the way is this close to the path
const PASS_STEP_M = 8;     // the path is checked this often
const PASS_SKIP_M = 15;    // passes this close to a move belong to the move
const AHEAD_DEG = 100;     // farther round than this is behind the student
const SIDE_DEG = 25;       // "on your left" needs at least this
const TOUCH_M = 1.5;       // sight stops this short of the wall it is looking at
const KNOWN_BONUS_M = 12;  // places described by hand are known to everyone: prefer them
const MAX_NAME = 32;       // longer names don't fit the card
const CELL_M = 60;

const segsCross = (a, b, c, d) => {
  const o = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
};

function inRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function nearestOnRing(p, ring) {
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const q = { x: a.x + t * dx, y: a.y + t * dy };
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (!best || d < best.d) best = { d, q };
  }
  return best;
}

const bounds = (ring) => ({
  x0: Math.min(...ring.map((p) => p.x)), x1: Math.max(...ring.map((p) => p.x)),
  y0: Math.min(...ring.map((p) => p.y)), y1: Math.max(...ring.map((p) => p.y)),
});

// Things in ~60 m cells, by bounding box; near(x0, y0, x1, y1) gives those in the box.
function gridOf(items) {
  const cells = new Map();
  const each = (b, fn) => {
    for (let i = Math.floor(b.x0 / CELL_M); i <= Math.floor(b.x1 / CELL_M); i++) {
      for (let j = Math.floor(b.y0 / CELL_M); j <= Math.floor(b.y1 / CELL_M); j++) fn(`${i},${j}`);
    }
  };
  for (const it of items) each(it.box, (k) => (cells.get(k) ?? cells.set(k, []).get(k)).push(it));
  return (box) => {
    const out = new Set();
    each(box, (k) => cells.get(k)?.forEach((it) => {
      if (it.box.x0 <= box.x1 && it.box.x1 >= box.x0 && it.box.y0 <= box.y1 && it.box.y1 >= box.y0) out.add(it);
    }));
    return out;
  };
}

// The name a step says: a short all-caps alias ("JQB") for a long name, as guide.js does.
export function landmarkName(place) {
  if (place.name.length <= 14) return place.name;
  return (place.aliases || []).find((a) => a && a.length <= 6 && a === a.toUpperCase()) || place.name;
}

// Turn from heading a to direction b, -180..180, negative = left. Both { x east, y north }.
function turnDeg(a, b) {
  return (Math.atan2(a.y * b.x - a.x * b.y, a.x * b.x + a.y * b.y) * 180) / Math.PI;
}

/**
 * @param {object[]} places  places.json
 * @param {object} map3d     map3d.json: every building's walls
 * @returns {(route, dest) => legs} the route's legs with what can be seen added:
 *   landmark: { id, name }           at a turn, or where the path starts
 *   passes:   [{ id, name, side, atM }]  walked past on the way to this move, in order
 *   destSide: 'left' | 'right' | null    on 'arrive': where the building is as the path ends
 */
export function createLandmarks(places, map3d) {
  const { origin } = map3d;
  const walls = map3d.buildings.map(([, , flat]) => {
    const ring = [];
    for (let i = 0; i < flat.length; i += 2) ring.push({ x: flat[i], y: -flat[i + 1] }); // z is south
    return { ring, box: bounds(ring) };
  });
  const marks = places
    .filter((p) => p.outline?.length >= 3 && landmarkName(p).length <= MAX_NAME)
    .map((place) => {
      const ring = place.outline.map(([lat, lng]) => toLocal({ lat, lng }, origin));
      return { place, ring, box: bounds(ring) };
    });
  const wallsNear = gridOf(walls);
  const marksNear = gridOf(marks);

  // The wall point of the landmark nearest p if it can be seen from there, else null.
  function sight(p, mark, maxM) {
    if (inRing(p, mark.ring)) return null;
    const { d, q } = nearestOnRing(p, mark.ring);
    if (d > maxM) return null;
    const k = d > TOUCH_M ? (d - TOUCH_M) / d : 0;
    const end = { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k };
    const box = { x0: Math.min(p.x, end.x), x1: Math.max(p.x, end.x), y0: Math.min(p.y, end.y), y1: Math.max(p.y, end.y) };
    for (const w of wallsNear(box)) {
      // From inside a building (some paths run through one), nothing outside is in sight.
      if (inRing(p, w.ring) || inRing(end, w.ring) || w.ring.some((a, i) => segsCross(p, end, a, w.ring[(i + 1) % w.ring.length]))) return null;
    }
    return { d, q };
  }
  const around = (p, m) => marksNear({ x0: p.x - m, x1: p.x + m, y0: p.y - m, y1: p.y + m });
  const rank = (mark, d) => d - (mark.place.description ? KNOWN_BONUS_M : 0);
  const brief = (mark) => ({ id: mark.place.id, name: landmarkName(mark.place) });

  return function annotate(route, dest) {
    const pts = route.points.map((p) => toLocal(p, origin));
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + distance(route.points[i - 1], route.points[i]));
    const total = cum.at(-1);
    const pointAt = (m) => {
      let i = 1;
      while (i < pts.length - 1 && cum[i] < m) i++;
      const len = cum[i] - cum[i - 1];
      const t = len ? Math.max(0, Math.min(1, (m - cum[i - 1]) / len)) : 0;
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
    };
    const headingAt = (m) => {
      const a = pointAt(Math.max(0, m - 10)), b = pointAt(m);
      return { x: b.x - a.x, y: b.y - a.y };
    };
    const usable = (mark) => mark.place.id !== dest.id;

    function atMove(m) {
      const p = pointAt(m);
      const before = pointAt(Math.max(0, m - TURN_BEFORE_M));
      const heading = headingAt(m);
      let best = null;
      for (const mark of around(p, TURN_NEAR_M)) {
        if (!usable(mark)) continue;
        const s = sight(p, mark, TURN_NEAR_M);
        if (!s || !sight(before, mark, TURN_NEAR_M + TURN_BEFORE_M)) continue;
        if (Math.abs(turnDeg(heading, { x: s.q.x - before.x, y: s.q.y - before.y })) > AHEAD_DEG) continue;
        const r = rank(mark, s.d);
        if (!best || r < best.r) best = { r, mark };
      }
      return best && brief(best.mark);
    }

    function passed(fromM, toM) {
      const seen = new Map(); // mark -> its closest visible moment
      for (let m = fromM + PASS_SKIP_M; m <= toM - PASS_SKIP_M; m += PASS_STEP_M) {
        const p = pointAt(m);
        for (const mark of around(p, PASS_NEAR_M)) {
          if (!usable(mark)) continue;
          const s = sight(p, mark, PASS_NEAR_M);
          if (!s) continue;
          const cur = seen.get(mark);
          if (cur && cur.d <= s.d) { cur.n++; continue; }
          const turn = turnDeg(headingAt(m), { x: s.q.x - p.x, y: s.q.y - p.y });
          seen.set(mark, { d: s.d, turn, atM: m, n: (cur?.n ?? 0) + 1 });
        }
      }
      return [...seen]
        .filter(([, v]) => v.n >= 2 && Math.abs(v.turn) >= SIDE_DEG && Math.abs(v.turn) <= 180 - SIDE_DEG)
        .sort((a, b) => a[1].atM - b[1].atM || rank(a[0], a[1].d) - rank(b[0], b[1].d))
        .map(([mark, v]) => ({ ...brief(mark), side: v.turn < 0 ? 'left' : 'right', atM: v.atM }));
    }

    // Which way the building is where the mapped path ends.
    function destSide() {
      const endM = total - (route.lastBitM || 0);
      if (endM < 5) return null;
      const p = pointAt(endM);
      const mark = marks.find((k) => k.place.id === dest.id);
      if (!mark || !sight(p, mark, 60)) return null;
      const c = toLocal(dest, origin);
      const t = turnDeg(headingAt(endM), { x: c.x - p.x, y: c.y - p.y });
      return Math.abs(t) >= 45 && Math.abs(t) <= 135 ? (t < 0 ? 'left' : 'right') : null;
    }

    let prevM = 0;
    return route.legs.map((leg) => {
      const passes = leg.kind === 'start' ? [] : passed(prevM, leg.atM);
      prevM = leg.atM;
      if (leg.kind === 'arrive') return { ...leg, passes, destSide: destSide() };
      return { ...leg, passes, landmark: atMove(leg.atM) };
    });
  };
}
