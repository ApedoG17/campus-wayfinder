// Departments and gates along the main avenue (D40).
// Plans: OpenStreetMap. Fronts: photos on Wikimedia Commons ("Category:University of Ghana", "Category:Legon Campus").
// Only the front of each was seen; sides and backs are filled in with the same windows and roofs.

import { createKit, grow } from '../kit.js';
import { C, arch, disc, finish, front, lattice, sign, spot } from './parts.js';

const plinth = (k, r, h = 0.9, color = C.plinth) => k.box(grow(r, 0.08), 0, h, color, { top: color });
const sidesOf = (k, r, sides, rows) => { for (const s of sides) { const w = k.wall(r, s), n = Math.max(1, Math.round(w.width / 3.6)); for (const [y, ww, h] of rows) w.row(n, y, ww, h, C.dark, { frame: C.frame }); } };
const TWO = [[1.4, 1.6, 1.6], [4.6, 1.6, 1.5]], ONE = [[1.4, 1.3, 1.5]];

// --- Institute of African Studies, the Kwame Nkrumah Complex: front to the south ---
export const africanStudies = {
  id: 'african-studies', at: spot(556, -57), height: 13, keepClear: [[545, -34, 576, -24]],
  build(THREE) {
    const k = createKit(), h = 6.8, tile = 0xc9804f;
    const blocks = [[548.5, -48, 572.5, -38.2], [548.5, -77.2, 572.5, -67.1], [533.9, -54, 549.5, -41.7], [534.6, -71.6, 549.5, -60.3], [548.5, -69, 564, -46]];
    for (const r of blocks) { k.box(r, 0, h, C.wall); k.roof(r, h, 2.6, tile, { eaves: 1 }); }
    for (const r of blocks.slice(1, 4)) sidesOf(k, r, 'nsew', TWO);
    sidesOf(k, blocks[0], 'e', TWO);
    sidesOf(k, [548.5, -67, 564, -48], 'e', TWO);
    k.box([557.8, -80.3, 563.4, -76], 0, h, C.wall);
    k.roof([557.8, -80.3, 563.4, -76], h, 1.4, tile, { eaves: 0.6 });
    // the front: a white gable in the middle, arched windows each side of it, then square ones
    const f = front(k, 's', 560.6, -38.2), w = f.wall(-12, 12);
    for (const s of [-1, 1]) for (const y of [1, 4.2]) {
      w.panel(s * 10.2, y, 2.2, 2, C.dark);
      for (const u of [6.6, 8]) arch(w, s * u, y, 0.95, y + 1.9, C.dark);
      w.panel(s * 4.1, y, 1.9, 1.9, C.dark);
    }
    for (const u of [-12, -9, -5.7, 5.7, 9, 12]) f.box(u - 0.2, 0, u + 0.2, 0.35, 0, h - 0.4, C.wall);
    const gable = f.rect(-3, -6, 3, 1.4);
    k.box(gable, 0, 8.6, C.wall);
    k.roof(gable, 8.6, 1.7, C.timber, { eaves: 0.7, ends: 'ns', gable: C.wall, under: C.timber });
    f.box(-6.2, 0, 6.2, 3.4, 3.2, 4.7, C.wall);
    for (const u of [-5.9, -2, 2, 5.9]) f.box(u - 0.2, 2.9, u + 0.2, 3.3, 0, 3.2, C.wall);
    const door = f.wall(-3, 3, 1.4);
    door.panel(-0.6, 0.3, 2, 2.6, C.dark);
    door.panel(1.7, 1.4, 0.6, 0.8, C.timber);
    f.steps(5, 3.4, 6, 0.9, 0.45);
    for (const s of [-1, 1]) f.box(Math.min(s * 3, s * 12), 5, Math.max(s * 3, s * 12), 5.6, 0, 1.1, C.stone);
    return finish(THREE, k, this.id, [
      sign(THREE, f.wall(-6.2, 6.2, 3.4), 's', ['KWAME NKRUMAH COMPLEX', 'INSTITUTE OF AFRICAN STUDIES'], { y: 3.95, width: 9, height: 1.2, color: '#7a6a45', lift: 0.05 }),
    ]);
  },
};

// --- Economics: front to the east, over the library's lawns ---
export const economics = {
  id: 'economics', at: spot(-57, -56), height: 16, keepClear: [[-46, -66, -38, -46]],
  build(THREE) {
    const k = createKit(), mid = [-65.9, -67.9, -49.6, -44.2], h = 8.4;
    for (const r of [[-63.2, -87.5, -50.3, -67.5], [-63.1, -44.5, -49.9, -25.4]]) { k.box(r, 0, 6.6, C.wall); k.roof(r, 6.6, 2.2, C.tile, { eaves: 1 }); sidesOf(k, r, 'nsew', TWO); }
    k.box(mid, 0, h, C.wall);
    k.roof([mid[0], mid[1], -47.2, mid[3]], h, 3.8, C.tile, { eaves: 1.1 });
    sidesOf(k, mid, 'w', TWO);
    const lantern = [-59.6, -61.6, -53.5, -50.5]; // the dark louvred box on the roof
    k.box(lantern, h, 13.2, C.timber);
    k.roof(lantern, 13.2, 1.1, C.tile, { eaves: 0.7, ends: 'ns', gable: C.timber });
    const f = front(k, 'e', -49.6, -56.05);
    const back = f.porch({ w: 23.7, depth: 2.4, open: 10.6, floor: 0.5, sill: 7.9, top: h, pillars: [-2.5, 2.5], pw: 0.6 });
    back.panel(0, 0.5, 2.7, 3.1, C.dark);
    for (const u of [-4, 4]) back.panel(u, 1.2, 1.3, 2.3, C.dark);
    back.row(6, 6.2, 1.25, 1.1, C.dark, { frame: C.frame });
    const w = f.wall(-11.85, 11.85, 2.4);
    for (const u of [-8.6, 8.6]) { w.panel(u, 1.2, 1.3, 2.2, C.dark); disc(w, u, 6.7, 0.65, C.dark); }
    f.steps(12, 2.4, 3, 0.5);
    return finish(THREE, k, this.id, [sign(THREE, back, 'e', 'DEPARTMENT OF ECONOMICS', { y: 4.3, width: 4.6, height: 0.42 })]);
  },
};

// --- Faculty of Arts: a long low front to the south, open corridor above ---
export const arts = {
  id: 'faculty-of-arts', at: spot(-159, -40), height: 11, keepClear: [[-185, -33, -132, -22]],
  build(THREE) {
    const k = createKit(), h = 6.6, long = [-197.8, -46, -119.8, -34.6];
    const wings = [[-198, -54.1, -185.6, -22.2], [-132, -55.6, -119.8, -23.6]];
    for (const r of wings) { k.box(r, 0, h, C.wall); k.roof(r, h, 2, C.tile, { eaves: 1 }); sidesOf(k, r, 'nsew', TWO); }
    k.box(long, 0, h, C.wall);
    k.roof(long, h, 2, C.tile, { eaves: 1 });
    sidesOf(k, [-185.6, -46, -132, -34.6], 'n', TWO);
    const f = front(k, 's', -158.8, -34.6), w = f.wall(-26, 26);
    w.panel(0, 4.15, 51, 2.1, C.shade, 0.04);
    w.row(24, 4.4, 1.5, 1.6, C.dark, { from: -25.5, to: 25.5, lift: 0.07 });
    for (let i = 0; i <= 24; i++) { const u = -25.5 + i * 2.125; f.box(u - 0.14, 0, u + 0.14, 0.3, 4.1, h - 0.3, C.wall); }
    f.box(-26, 0, 26, 0.32, 3.9, 4.15, C.wall);
    for (const u of [-5.6, 0, 5.6]) { w.panel(u, 0.2, 3.3, 2.8, C.frame, 0.06); w.panel(u, 0.2, 2.9, 2.6, u ? C.shade : C.dark, 0.09); if (u) w.panel(u, 1, 1.3, 1.5, C.dark, 0.12); }
    for (const s of [-1, 1]) w.row(4, 1.2, 3.1, 1.5, C.dark, { from: s < 0 ? -25 : 9, to: s < 0 ? -9 : 25, frame: C.frame });
    f.steps(22, 0.3, 3, 0.2, 1);
    return finish(THREE, k, this.id, [sign(THREE, w, 's', 'FACULTY OF ARTS', { y: 3.45, width: 3.6, height: 0.4 })]);
  },
};

// --- two single-storey departments with the same front: a deep porch, two pillars, wide steps ---
function lowDepartment({ id, r, mid, words, height = 8, board }) {
  const cx = (mid[0] + mid[2]) / 2;
  return {
    id, at: spot((r[0] + r[2]) / 2, (r[1] + r[3]) / 2), height, keepClear: [[mid[0] - 2, r[3], mid[2] + 2, r[3] + 10]],
    build(THREE) {
      const k = createKit(), w = mid[2] - mid[0];
      for (const [side, x0, x1] of [['w', r[0], mid[0]], ['e', mid[2], r[2]]]) { // a wing each side of the porch
        const wing = [x0, r[1], x1, r[3]];
        k.box(wing, 0, 4, C.wall);
        plinth(k, wing, 1.1);
        sidesOf(k, wing, 'ns' + side, [[1.6, 1.5, 1.5]]);
        k.roof(side === 'w' ? [x0, r[1], x1 + 1, r[3]] : [x0 - 1, r[1], x1, r[3]], 4, 1.5, C.tile, { eaves: 1, ends: side === 'w' ? 'e' : 'w', gable: C.wall });
      }
      const body = [mid[0], mid[1], mid[2], mid[3] - 2.6];
      k.box(body, 0, 4.9, C.wall);
      k.wall(body, 'n').row(4, 1.6, 1.5, 1.5, C.dark, { frame: C.frame });
      k.roof(mid, 4.9, 1.6, C.tileDark, { eaves: 1, ends: 'ew', gable: C.wall, under: C.timber });
      const f = front(k, 's', cx, body[3]);
      const back = f.porch({ w, depth: 2.6, open: 10, floor: 1.1, sill: 4.1, top: 4.9, pillars: [-1.75, 1.75], pw: 0.4 });
      back.panel(0, 1.1, 2.6, 2.7, C.dark);
      for (const u of [-3.6, 3.6]) lattice(back, u, 1.5, 2.6, 2.2, { bars: 7, bar: C.timber });
      const face = f.wall(-w / 2, w / 2, 2.6);
      for (const s of [-1, 1]) face.panel(s * (w / 4 + 2.5), 0, w / 2 - 5, 1.1, C.plinth, 0.05);
      f.steps(11, 2.6, 7, 1.1, 0.5);
      for (const s of [-1, 1]) f.box(Math.min(s * 6.4, s * 7), 2.6, Math.max(s * 6.4, s * 7), 6, 0, 0.9, C.stone);
      return finish(THREE, k, id, [sign(THREE, face, 's', words, { y: 4.32, width: board ? 3.4 : 9, height: 0.42, lift: 0.08, ...(board ? { color: '#ffffff', background: '#2b4a8c' } : {}) })]);
    },
  };
}
export const earthScience = lowDepartment({ id: 'earth-science', r: [230.4, -61, 270.3, -51.4], mid: [242.4, -62, 258.4, -50.4], words: 'DEPARTMENT OF EARTH SCIENCE', board: true });
export const geography = lowDepartment({ id: 'geography', r: [368, -46.2, 428.8, -37.2], mid: [385.5, -49.1, 402.5, -34.8], words: 'DEPARTMENT OF GEOGRAPHY AND RESOURCE DEVELOPMENT' });

// --- Centre for Climate Change and Sustainability Studies: red metal roof, a big dark gable to the south ---
export const climate = {
  id: 'climate-centre', at: spot(-118, -655), height: 11, keepClear: [[-128, -641, -110, -632]],
  build(THREE) {
    const k = createKit(), red = 0xa8483a, h = 3.6;
    for (const r of [[-133.7, -663, -102.4, -652.2], [-130.6, -674, -106.2, -646.6]]) { k.box(r, 0, h, C.wall); plinth(k, r, 0.5); sidesOf(k, r, 'nsew', ONE); k.roof(r, h, 2.6, red, { eaves: 1.2 }); }
    const f = front(k, 's', -119, -644.4), body = [-126.6, -668, -111.4, -644.4];
    k.box(body, 0, h, C.wall);
    k.roof(body, h + 0.8, 2.9, red, { eaves: 1, ends: 'ns', gable: C.timber });
    f.lean(-8.8, 8.8, 0, 3.6, h, h + 1.1, red);
    const back = f.porch({ w: 15.2, depth: 2.6, open: 6.4, floor: 0.5, sill: 3, top: h, pillars: [-1.9, 1.9], pw: 0.45 });
    back.panel(0.3, 0.5, 1.8, 2.3, C.dark);
    const w = f.wall(-7.6, 7.6, 2.6);
    for (const s of [-1, 1]) { lattice(w, s * 2.65, 0.5, 1, 2.5, { bars: 3 }); w.panel(s * 5.4, 0, 4.4, 0.4, C.plinth, 0.05); }
    f.steps(4, 2.6, 3, 0.5, 0.4, 0xb8704a);
    return finish(THREE, k, this.id, [sign(THREE, w, 's', ['CENTRE FOR CLIMATE CHANGE & SUSTAINABILITY STUDIES', 'University of Ghana'], { y: 3.18, width: 6.6, height: 0.6, lift: 0.08, color: '#ffffff', background: '#1f2a5a' })]);
  },
};

// --- the main entrance: a gatehouse you can see through, the same on both faces ---
export const mainEntrance = {
  id: 'main-entrance', at: spot(637, -5), height: 11, keepClear: [[620, -14, 655, 4]],
  build(THREE) {
    const k = createKit(), x0 = 632.2, x1 = 641.6, z0 = -15, z1 = 5, h = 7.2, open = 5.2;
    for (const r of [[x0, z0, x1, -5 - open], [x0, -5 + open, x1, z1]]) { k.box(r, 0, h, C.wall); plinth(k, r, 1); }
    k.box([x0, -5 - open, x1, -5 + open], 5.4, h, C.wall, { under: C.shade });
    k.roof([x0, z0, x1, z1], h, 2.1, C.tile, { eaves: 1.1, ends: 'ns', gable: C.timber });
    for (const side of 'ew') {
      const f = front(k, side, side === 'e' ? x1 : x0, -5), w = f.wall(-10, 10);
      for (const u of [-1.8, 1.8]) f.box(u - 0.35, -0.7, u + 0.35, 0, 0, 5.4, C.wall);
      for (const [u, n] of [[-3.5, 2.6], [0, 3], [3.5, 2.6]]) lattice(w, u, 5.6, n, 1.1, { bars: 8 });
      for (const s of [-1, 1]) { disc(w, s * 7.6, 6, 0.6, C.dark); w.panel(s * 7.6, 1.5, 1.4, 2.6, C.frame, 0.09); w.panel(s * 7.6, 1.6, 1.2, 2.4, C.dark, 0.13); }
    }
    for (const s of 'ns') k.wall([x0, z0, x1, z1], s).row(2, 5, 0.6, 0.9, C.dark);
    return finish(THREE, k, this.id);
  },
};

// --- Legon Police Station: taken to face the highway, on the west ---
export const police = {
  id: 'police-station', at: spot(806, -6), height: 8, keepClear: [[793, -12, 799, 0]],
  build(THREE) {
    const k = createKit(), r = [800, -12.8, 812.8, 0.8];
    k.box(r, 0, 4.1, C.wall);
    plinth(k, r, 0.9);
    k.roof(r, 4.1, 2.1, C.tile, { eaves: 0.9 });
    sidesOf(k, r, 'nse', ONE);
    const w = k.wall(r, 'w');
    arch(w, 0, 0, 4.4, 3, 0x9a9da0, 0.11, 0.3);
    w.panel(0, 0.2, 1.8, 2.3, C.dark, 0.15);
    for (const s of [-1, 1]) w.panel(s * 1.25, 0.2, 0.6, 2.3, 0x6f7376, 0.15);
    w.panel(-4.3, 1.4, 1.4, 1.7, C.blue);
    w.panel(-4.3, 1.55, 1.15, 1.4, C.glass, 0.13);
    w.panel(4.5, 1.5, 1.2, 1.5, 0x6f7376);
    return finish(THREE, k, this.id, [sign(THREE, w, 'w', ['LEGON', 'POLICE STATION'], { y: 3.36, width: 1.9, height: 0.6, color: '#2f5fb0', background: '#f4f4f2' })]);
  },
};

// --- Jones Quartey Building (JQB). One long side was seen, from a field; the other three copy it.
// Which side it was, the entrance and the roof's middle still need checking.
export const jqb = {
  id: 'jones-quartey', at: spot(546, -191), height: 17, keepClear: [],
  build(THREE) {
    const k = createKit(), r = [521.2, -216.4, 570, -168.6], white = 0xf0f0ee, cream = 0xe6dcc6, roof = 0x94634a;
    k.box(r, 0, 13, cream);
    for (const s of 'nsew') {
      const f = front(k, s, s === 'e' ? r[2] : s === 'w' ? r[0] : (r[0] + r[2]) / 2, s === 's' ? r[3] : s === 'n' ? r[1] : (r[1] + r[3]) / 2), H = 24;
      for (let i = 0; i <= 5; i++) { const u = -20.2 + i * 8.08, half = i % 5 ? 2.1 : 3.8, c = i === 0 ? u + 0 : u; f.box(Math.max(-H, c - half), 0, Math.min(H, c + half), 0.5, 0, 12.3, white); }
      const w = f.wall(-H, H);
      for (let i = 0; i < 5; i++) for (const [y, h] of [[0.9, 1.7], [3.7, 2.4], [7, 2.6], [10.3, 1.9]]) {
        const u = -16.16 + i * 8.08;
        w.panel(u, y, 3.7, h, 0x57524b, 0.08);
        for (let b = 1; b < 9; b++) w.panel(u - 1.85 + b * 0.41, y, 0.13, h, cream, 0.13);
      }
      w.row(12, 12.35, 2.6, 0.55, C.timber, { from: -22, to: 22 });
    }
    k.box(grow(r, 1.6), 13, 13.9, white, { under: C.shade });
    k.frustum(grow(r, 1.6), 13.9, grow(r, -8), 16, roof, { top: roof });
    const porch = [539.6, -169, 552.3, -162.7];
    k.box(porch, 0, 4, white);
    k.box(grow(porch, 0.5), 4, 4.5, white, { top: C.shade, under: C.shade });
    k.wall(porch, 's').row(3, 0.2, 2.6, 2.9, C.dark, { frame: C.frame });
    return finish(THREE, k, this.id);
  },
};
