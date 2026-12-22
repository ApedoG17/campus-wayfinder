// Halls of residence (D40): the front of Commonwealth Hall and Akuafo Hall's four annexes.
// Plans: OpenStreetMap. Storeys counted in photos (Wikimedia Commons, "Category:Legon Campus").

import { createKit } from '../kit.js';
import { C, finish, front, lattice, spot } from './parts.js';

// --- Commonwealth Hall: the entrance at the head of the steps, facing down the hill to the east ---
export const commonwealth = {
  id: 'commonwealth-hall',
  at: spot(-600.4, -5),
  height: 10,
  keepClear: [[-596, -16, -570, 6]],
  build(THREE) {
    const k = createKit(), r = [-604, -12, -596.7, 1.8], f = front(k, 'e', -599.2, -5.1);
    k.box([r[0], r[1], -599.2, r[3]], 0, 7, C.wall);
    const back = f.porch({ w: 13.8, depth: 2.5, open: 6.6, floor: 1.4, sill: 6, top: 7, pillars: [-1.7, 1.7], pw: 0.4 });
    back.panel(0, 1.4, 2, 4.4, C.dark);
    for (const u of [-2.5, 2.5]) { back.panel(u, 1.9, 0.55, 1.5, C.dark); back.panel(u, 4.2, 0.55, 1.2, C.dark); }
    const w = f.wall(-6.9, 6.9, 2.5);
    for (const [u, n] of [[-2.55, 1.3], [0, 2.9], [2.55, 1.3]]) lattice(w, u, 6.15, n, 0.45, { bars: 8 });
    for (const u of [-5.1, 5.1]) { w.panel(u, 4.5, 0.9, 1.2, C.dark, 0.1); for (const s of [-1, 1]) w.panel(u + s * 0.75, 4.5, 0.5, 1.2, C.timber, 0.12); w.panel(u, 1.7, 1, 1.5, C.dark); }
    k.wall(r, 'w').row(4, 4.4, 1, 1.3, C.dark, { frame: C.frame });
    for (const s of 'ns') k.wall(r, s).row(2, 4.4, 0.9, 1.2, C.dark, { frame: C.frame });
    k.roof(r, 7, 1.7, C.tile, { eaves: 1.2, under: C.timber });
    f.steps(9, 2.5, 8, 1.4, 0.5);
    for (const s of [-1, 1]) f.box(Math.min(s * 5.2, s * 6.9), 2.5, Math.max(s * 5.2, s * 6.9), 5, 0, 1.5, C.stone);
    return finish(THREE, k, this.id);
  },
};

// One long side of open corridors: floor slabs, low walls or rails, a cross wall at every room.
function galleries(k, f, half, { floors, ground = 3, storey = 2.9, depth = 1.5, bay = 3.7, rails = false }) {
  const n = Math.max(2, Math.round((half * 2) / bay)), top = ground + floors * storey;
  const back = f.wall(-half, half, 0);
  back.panel(0, ground, half * 2, top - ground, C.shade, 0.03);
  for (let i = 0; i < floors; i++) {
    const y = ground + i * storey;
    f.box(-half, 0, half, depth, y - 0.25, y, C.wall);
    if (rails) for (const h of [0.45, 0.75, 1.05]) f.box(-half, depth - 0.06, half, depth, y + h - 0.05, y + h, C.ink);
    else { f.box(-half, depth - 0.15, half, depth, y, y + 1.05, C.wall); f.wall(-half, half, depth).row(n * 2, y + 0.06, 1.2, 0.1, C.dark, { lift: 0.04 }); }
    back.row(n, y + 0.9, bay * 0.66, 1.35, C.dark, { lift: 0.06 });
    back.row(n, y, 0.85, 2.1, C.blue, { lift: 0.09 });
  }
  for (let i = 0; i <= n; i++) { const u = Math.max(-half + 0.1, Math.min(half - 0.1, -half + (i * 2 * half) / n)); f.box(u - 0.1, 0, u + 0.1, depth - 0.02, ground, top, C.wall); }
  f.box(-half, 0, half, depth, top - 0.2, top, C.wall);
  f.box(-half, 0, half, depth - 0.1, 0, ground - 0.25, C.wall);
  f.wall(-half, half, depth - 0.1).row(n, 0.8, bay * 0.86, ground - 1.4, C.glass, { frame: C.frame });
  return top;
}

// A slab r with corridors on `sides`, and a stub r2 (stairs and washrooms) standing against it.
function annex({ id, r, stub, sides, floors, tiled, height, porch = null, rails = {} }) {
  return {
    id,
    at: spot((r[0] + r[2]) / 2, (r[1] + r[3]) / 2),
    height,
    keepClear: [],
    build(THREE) {
      const k = createKit(), D = 1.5, alongX = r[2] - r[0] > r[3] - r[1];
      const has = (s) => (sides.includes(s) ? D : 0);
      const core = [r[0] + has('w'), r[1] + has('n'), r[2] - has('e'), r[3] - has('s')];
      const top = 3 + floors * 2.9, half = (alongX ? r[2] - r[0] : r[3] - r[1]) / 2;
      const cx = (r[0] + r[2]) / 2, cz = (r[1] + r[3]) / 2;
      k.box(core, 0, top, C.wall, { top: C.frame });
      for (const s of sides) galleries(k, front(k, s, s === 'e' ? core[2] : s === 'w' ? core[0] : cx, s === 's' ? core[3] : s === 'n' ? core[1] : cz), half, { floors, rails: !!rails[s] });
      for (const s of (alongX ? 'ns' : 'ew')) if (!sides.includes(s)) for (let i = 0; i <= floors; i++) k.wall(r, s).row(Math.round(half / 1.85), 1 + i * 2.9 + (i ? 0.2 : 0), 1.9, 1.2, C.glass, { frame: C.frame });
      if (tiled) k.roof(r, top, 2.4, C.tile, { eaves: 0.9 });
      else k.box([r[0] - 0.3, r[1] - 0.3, r[2] + 0.3, r[3] + 0.3], top, top + 0.4, C.wall, { top: C.shade, under: C.shade });
      // the stub: plain white, a band and a line of windows on every floor
      const st = top + (tiled ? 0.3 : 1);
      k.box(stub, 0, st, C.wall, { top: C.shade });
      for (const s of 'nsew') {
        const w = k.wall(stub, s);
        for (let i = 0; i <= floors; i++) {
          const y = 1.6 + i * 2.9;
          if (tiled) w.row(3, y - 0.3, 1.3, 1.1, C.dark, { frame: C.frame });
          else { w.row(2, y + 0.4, w.width * 0.36, 0.55, C.dark); w.panel(0, y - 0.9, w.width, 0.12, C.shade, 0.05); }
        }
      }
      if (!tiled) k.box([stub[0] + 1, stub[1] + 1, stub[0] + 5, stub[3] - 3], st, st + 2.2, C.wall, { top: C.shade });
      if (porch) {
        const f = front(k, porch, porch === 'e' ? r[2] : r[0], cz + 12), a = f.rect(-2.6, 0, 2.6, 4);
        for (const u of [-2.3, 2.3]) f.box(u - 0.2, 3.5, u + 0.2, 3.9, 0, 3, C.wall);
        k.box(a, 2.9, 3.2, C.wall, { under: C.shade });
        k.roof(a, 3.2, 1.2, C.wall, { eaves: 0.2, ends: porch, gable: C.wall, under: C.shade });
        k.roof([a[0], a[1], a[2], a[3]], 3.2, 1.2, C.wall, { eaves: 0.2, ends: 'ew', gable: C.wall, under: C.shade });
      }
      return finish(THREE, k, id);
    },
  };
}

// A and B: five floors of rooms over an open ground floor, flat roofs. C and D: three, under tiles.
// Seen: A's north side, B's south side, C's and D's long sides. The other sides are filled in.
export const akuafoAnnexes = [
  annex({ id: 'akuafo-annex-a', r: [102.7, 295.9, 164.7, 306.5], stub: [129.2, 279.2, 139.4, 296.5], sides: 'n', floors: 5, height: 22, rails: { n: true } }),
  annex({ id: 'akuafo-annex-b', r: [105.3, 409.4, 167, 417], stub: [131.5, 394.1, 140.1, 410], sides: 's', floors: 5, height: 22 }),
  annex({ id: 'akuafo-annex-c', r: [174.2, 321.8, 184.8, 383.7], stub: [184, 349.4, 198.5, 368.8], sides: 'ew', floors: 3, height: 16, tiled: true, porch: 'w' }),
  annex({ id: 'akuafo-annex-d', r: [108.3, 327.5, 119.7, 387.6], stub: [96, 343.9, 109, 363.6], sides: 'ew', floors: 3, height: 16, tiled: true, porch: 'e' }),
];
