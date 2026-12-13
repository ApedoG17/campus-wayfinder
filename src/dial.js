// Path compass dial geometry (spec §5, mockup option B). Pure: no DOM, so Node tests
// can import it; guide.js owns the SVG and sets these numbers as attributes.
//
// Screen frame: SVG pixels, y down. The dial is drawn "upDeg-up": the direction upDeg
// (compass heading, travel course or 0 for north-up) points to the top of the dial.
// The student sits at the centre, a third of the way down; the dial's inner radius
// stands for DIAL_AHEAD_M metres of route.

import { toLocal } from './geo.js';

export const DIAL_AHEAD_M = 60;
const MARKER_DROP = 0.32; // student marker: c + 0.32·r
const RING_INSET = 10;    // outer ring radius = size/2 - 10
const PATH_INSET = 18;    // inner (path) radius = ring - 18

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const fix = (n) => +n.toFixed(1) + 0; // + 0 turns -0 into 0
const hasPos = (p) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

// c = centre, ring = tick/cardinal ring radius, r = inner radius (= DIAL_AHEAD_M).
export function dialRadii(size = 156) {
  const c = size / 2;
  const ring = c - RING_INSET;
  return { c, ring, r: ring - PATH_INSET };
}

// Static tick marks every 15° in the north-up frame; guide.js rotates their group
// by ringRotationDeg. Majors at N/E/S/W.
export function dialTicks(size = 156) {
  const { c, ring } = dialRadii(size);
  const out = [];
  for (let a = 0; a < 360; a += 15) {
    const major = a % 90 === 0;
    const inner = ring - (major ? 9 : 5);
    const s = Math.sin(rad(a));
    const k = Math.cos(rad(a));
    out.push({
      major,
      x1: fix(c + s * ring), y1: fix(c - k * ring),
      x2: fix(c + s * inner), y2: fix(c - k * inner),
    });
  }
  return out;
}

// Keep the first `maxM` metres of a local polyline.
function truncate(local, maxM) {
  const out = [local[0]];
  let acc = 0;
  for (let i = 1; i < local.length; i++) {
    const a = local[i - 1];
    const b = local[i];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (acc + seg >= maxM) {
      const t = seg > 0 ? (maxM - acc) / seg : 0;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      return out;
    }
    out.push(b);
    acc += seg;
  }
  return out;
}

/**
 * @param {{ ahead: {lat,lng}[], user: {lat,lng}, upDeg: number|null, size?: number }} o
 *   ahead: the route ahead (route.progress.ahead), or one point (e.g. the destination)
 *   for a straight segment from the student toward it.
 * @returns {{ pathD: string, tip: {x,y,angleDeg}, ringRotationDeg: number,
 *   cardinals: {label,x,y}[], user: {x,y} }}
 *   tip.angleDeg: screen direction of the path end, clockwise from up (-180..180).
 *   cardinals: label centres (text stays upright; set x/y, not a rotation).
 */
export function dialGeometry({ ahead, user, upDeg, size = 156 }) {
  const { c, ring, r } = dialRadii(size);
  const up = Number.isFinite(upDeg) ? upDeg : 0;
  const th = rad(up);
  const cos = Math.cos(th);
  const sin = Math.sin(th);
  const scale = r / DIAL_AHEAD_M;
  const ox = c;
  const oy = c + MARKER_DROP * r;

  const pts = (Array.isArray(ahead) ? ahead : []).filter(hasPos);
  const origin = hasPos(user) ? user : pts[0];
  let local = origin ? pts.map((p) => toLocal(p, origin)) : [];
  // Fewer than 2 points: straight from the student toward the next point (or nowhere).
  if (local.length < 2) local = [{ x: 0, y: 0 }, local[0] || { x: 0, y: 0 }];
  local = truncate(local, DIAL_AHEAD_M);

  // Rotate by -up so the up direction points to the top, then flip y for the screen.
  const screen = local.map(({ x, y }) => ({
    x: fix(ox + (x * cos - y * sin) * scale),
    y: fix(oy - (x * sin + y * cos) * scale),
  }));
  const pathD = screen.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');

  // Tip direction from the last segment with any length.
  const end = screen[screen.length - 1];
  let angleDeg = 0;
  for (let i = local.length - 1; i > 0; i--) {
    const dx = local[i].x - local[i - 1].x;
    const dy = local[i].y - local[i - 1].y;
    if (Math.hypot(dx, dy) > 0.01) {
      const bearing = deg(Math.atan2(dx, dy)); // metres east/north -> clockwise from north
      angleDeg = fix(((bearing - up + 540) % 360) - 180);
      break;
    }
  }

  const rr = ring - 20;
  const cardinals = ['N', 'E', 'S', 'W'].map((label, i) => {
    const a = rad(i * 90 - up);
    return { label, x: fix(c + Math.sin(a) * rr), y: fix(c - Math.cos(a) * rr) };
  });

  return {
    pathD,
    tip: { x: end.x, y: end.y, angleDeg },
    ringRotationDeg: fix(-up),
    cardinals,
    user: { x: fix(ox), y: fix(oy) },
  };
}
