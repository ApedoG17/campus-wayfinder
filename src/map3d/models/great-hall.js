// The Great Hall, its tower, and the A. A. Kwapong Quadrangle with the Registry gate (D40).
// Plan: OpenStreetMap, except the tower, which is not on the map: it is placed from photos, to within
// a few metres. Heights: judged from photos. Reference: Wikimedia Commons, "Category:Legon Campus".
// Seen: the east front, the south porch, the west end, the tower, both faces of the gate.
// Filled in: the north porch (seen only from an angle) and the walls of the two long wings.

import { createKit, grow } from '../kit.js';
import { C, arch, disc, finish, front, lattice, spot } from './parts.js';

const X = -1031.5, Z = -5.5, H = 14; // the middle of the hall; half its width
const EAVES = 13.2, FLOOR = 0.9;

export const greatHall = {
  id: 'great-hall',
  at: spot(X, Z),
  also: [spot(-990, 26), spot(-990, -35), spot(-926, -4)], // the two wings and the gate
  height: 21,
  keepClear: [[-1013, -30, -955, 19], [-955, -14, -931, 6], [-1060, -28, -1048, 16]],
  build,
};

function build(THREE) {
  const k = createKit();
  const hall = [X - H, Z - H, X + H, Z + H];
  k.box(hall, 0, EAVES, C.wall);
  k.roof(hall, EAVES, 6.6, C.tile, { eaves: 1.6, under: C.timber });
  k.box([X - 0.5, Z - 0.5, X + 0.5, Z + 0.5], EAVES + 6.2, EAVES + 7.2, C.frame, { top: C.frame });
  k.frustum([X - 0.35, Z - 0.35, X + 0.35, Z + 0.35], EAVES + 7.2, [X, Z, X, Z], EAVES + 8, C.tile);

  for (const [side, cx, cz, depth, w] of [['e', X + H, Z, 4, 21], ['s', X - 0.5, Z + H, 7, 22.5], ['n', X, Z - H, 4, 21], ['w', X - H, Z, 1.6, 21]]) {
    const f = front(k, side, cx, cz), up = f.wall(-H, H);
    up.row(12, 11.3, 1.15, 1.05, C.dark, { from: -9.6, to: 9.6, frame: C.frame });
    for (const u of [-12.3, 12.3]) for (const y of [11.3, 6.6]) up.panel(u, y, 0.7, 0.95, C.dark);
    f.lean(-w / 2 - 0.8, w / 2 + 0.8, 0, depth + 1.2, 8.5, 10.7);
    if (side === 'w') {
      f.box(-w / 2, 0, w / 2, depth, 0, 8.9, C.wall);
      f.wall(-w / 2, w / 2, depth).row(9, 4.9, 1.5, 3.3, C.timber, { from: -8.6, to: 8.6, frame: C.frame });
      continue;
    }
    const back = f.porch({ w, depth, from: 0, open: 13.6, floor: FLOOR, sill: 8, top: 8.9, pillars: [-2.4, 2.4], pw: 0.8 });
    for (const u of [-4.7, 0, 4.7]) {
      back.panel(u, FLOOR, 2.5, 3, C.dark);
      disc(back, u, 5.3, 0.42, C.dark);
      lattice(f.wall(-7, 7, depth - 0.35), u, 6.7, 3.9, 1.2, { bars: 9 });
    }
    for (const u of [-1, 1]) f.wall(-w / 2, w / 2, depth).panel(u * 8.9, 5.4, 0.6, 0.8, C.dark);
    f.steps(17, depth, 5, FLOOR);
  }
  // The curved rooms behind the stage, on the west.
  const f = front(k, 'w', X - H, Z), n = 10, R = 13.5;
  const at = (i, r, y) => { const a = (Math.PI * i) / n, [x, z] = f.at(-Math.cos(a) * r, 1.6 + Math.sin(a) * r * 0.36); return [x, y, z]; };
  for (let i = 0; i < n; i++) {
    const m = at(i + 0.5, R, 0), out = [m[0] - (X - H), 0, m[2] - Z];
    k.face([at(i, R, 0), at(i + 1, R, 0), at(i + 1, R, 3.9), at(i, R, 3.9)], out, C.wall);
    k.face([at(i, R + 0.7, 3.7), at(i + 1, R + 0.7, 3.7), at(i + 1, R * 0.55, 5.1), at(i, R * 0.55, 5.1)], [out[0], 20, out[2]], C.tile);
    if (i > 0 && i < n - 1) k.face([at(i + 0.32, R + 0.12, 1.2), at(i + 0.68, R + 0.12, 1.2), at(i + 0.68, R + 0.12, 2.9), at(i + 0.32, R + 0.12, 2.9)], out, C.dark);
  }

  tower(k, -1008, 13.4);

  // --- the quadrangle: a low wing on the north and on the south, each with a leg by the gate ---
  for (const [long, leg, inner] of [[[-1021, 20, -955.5, 31.5], [-963, 4.5, -955.5, 26], 'n'], [[-1024, -40, -955.5, -30], [-965, -36, -955.5, -16.5], 's']]) {
    for (const r of [long, leg]) { k.box(r, 0, 4.2, C.wall); k.roof(r, 4.2, 2, C.tile, { eaves: 1 }); }
    const legIn = inner === 'n' ? [-963, 4.5, -955.5, 20] : [-965, -30, -955.5, -16.5];
    k.wall([long[0], long[1], leg[0], long[3]], inner).row(13, 0.6, 2.6, 2.7, C.glass, { frame: C.frame });
    k.wall(long, inner === 'n' ? 's' : 'n').row(15, 1.7, 1, 1.2, C.dark, { frame: C.frame });
    k.wall(legIn, 'w').row(3, 0.6, 2.6, 2.7, C.glass, { frame: C.frame });
    k.wall(legIn, 'e').row(3, 1.7, 1, 1.2, C.dark, { frame: C.frame });
  }

  // --- the Registry gate ---
  const gate = [-930.2, -15, -922.2, 7];
  k.box(gate, 0, 7.4, C.wall);
  k.roof(gate, 7.4, 1.9, C.tile, { eaves: 1, ends: 'ns', gable: C.timber });
  for (const side of 'ew') {
    const g = front(k, side, side === 'e' ? gate[2] : gate[0], -4), w = g.wall(-11, 11);
    arch(w, 0, 0, 4.4, 4.7, C.shade, 0.06);
    arch(w, 0, 0, 3.4, 4.2, C.dark, 0.1);
    w.row(8, 5.4, 1.1, 1.2, C.dark, { from: -6.4, to: 6.4, frame: C.frame });
    for (const u of [-4.6, 4.6]) w.panel(u, 1.4, 0.65, 2, C.dark);
    for (const u of [-8.8, 8.8]) disc(w, u, 6, 0.55, C.dark);
    g.steps(side === 'e' ? 12 : 6, 0, side === 'e' ? 6 : 2, side === 'e' ? 0.9 : 0.3);
  }
  return finish(THREE, k, 'great-hall');
}

function tower(k, x, z) {
  const about = (w) => [x - w / 2, z - w / 2, x + w / 2, z + w / 2];
  k.frustum(about(6.4), 0, about(5.4), 33, C.wall);
  for (const [side, s] of [['s', 1], ['n', 1], ['e', 1], ['w', 1]]) {
    // a slit window on every floor, following the slope of the wall
    for (let i = 0; i < 10; i++) { const y = 2.5 + i * 3; k.wall(about(6.4 - (y / 33) * s), side).panel(0, y, 0.45, 0.6, C.dark, 0.06); }
    const top = k.wall(about(6), side);
    top.row(6, 33.3, 0.55, 0.9, C.dark, { from: -2.7, to: 2.7, lift: 0.05 });
    const c = k.wall(about(4.2), side);
    c.panel(0, 35.3, 3.3, 3.3, C.dark, 0.05);
    for (const v of [-1.35, 1.35]) { c.panel(v, 35.3, 0.12, 3.3, C.frame, 0.09); c.panel(0, 36.9 + v, 3.3, 0.12, C.frame, 0.09); }
    disc(c, 0, 36.95, 1.12, C.frame, 0.1, 20);
    const star = []; // the Black Star, where a clock face would be
    for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.42 : 1.05; star.push([Math.cos(a) * r, 36.95 + Math.sin(a) * r]); }
    for (let i = 0; i < 10; i += 2) c.shape([[0, 36.95], star[(i + 9) % 10], star[i], star[i + 1]], C.ink, 0.15);
  }
  k.box(about(6), 33, 34.5, C.wall, { top: C.frame, under: C.frame });
  k.box(about(4.2), 34.5, 39.2, C.wall);
  k.frustum(about(5.6), 39, about(2.8), 40.3, C.tile, { under: C.under });
  k.frustum(about(2.8), 40.3, about(2.1), 42.4, C.tileDark);
  k.frustum(about(2.9), 42.3, about(1.6), 43, C.tile, { under: C.under });
  k.frustum(about(1.5), 43, about(1), 44.6, C.tileDark);
  k.frustum(grow(about(1), 0.25), 44.5, about(0), 46, C.tile, { under: C.under });
}
