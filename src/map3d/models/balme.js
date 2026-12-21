// The Balme Library, made by hand from its map outline and photos of its front (D39).
// Plan: OpenStreetMap. Heights: measured from two front photos, so right to within a metre or two.
// Reference photos: Wikimedia Commons, "Category:Balme Library". None of them is in the app.
// Seen in photos: the whole front, the tower, and the courtyard behind the entrance. The back and
// the outer wings are drawn in the same style and still need checking against the building.

import { createKit, grow } from '../kit.js';

const C = {
  wall: 0xf7f4ee, plinth: 0x7a2f28, tile: 0xb85a37, tileDark: 0xa64f31, timber: 0x5a3527, under: 0x4d3226,
  shutter: 0x7b4029, glass: 0x35414b, frame: 0xe2ddd3, stone: 0xa8835f, step: 0xbdb3a6, dark: 0x2a2522,
  clock: 0xf6f5f0, ink: 0x22252b, stage: 0xe4e0d8, red: 0xa23a30, hedge: 0x4f7f45, water: 0x7fb0c8, board: 0x2f5f56, grass: 0xa9cf98,
};
const MID = -16.95; // the axis of the entrance and the tower
const FLOOR = 0.7; // the ground floor is a few steps up

export const balme = {
  id: 'balme-library',
  at: { lat: 5.65205, lng: -0.187044 }, // must be inside the building on the map
  height: 41, // to the tip of the mast
  keepClear: [[-34, -121, 0, -36], [-52, -121, 18, -108]], // forecourt, pool and notice boards: no trees by rule
  trees: [[-32.6, -116.5, 2.5, 3.4], [-1.3, -116.5, 2.5, 3.4], [-25, -141, 1.8, 3], [-9, -141, 1.8, 3]], // x, z, crown radius, height
  build,
};

// A two-storey wing: walls, base, windows down the long sides.
function wing(k, r, { windows = 'ew', h = 7.6 } = {}) {
  k.box(r, 0, h, C.wall);
  k.box(grow(r, 0.08), 0, 0.9, C.plinth, { top: C.plinth });
  for (const side of windows) {
    const w = k.wall(r, side), n = Math.max(1, Math.round(w.width / 3.4));
    w.row(n, 1.7, 1.5, 1.7, C.glass, { frame: C.frame });
    w.row(n, 5.2, 1.4, 1.6, C.shutter, { frame: C.frame });
  }
}

function build(THREE) {
  const k = createKit();

  // --- the wings ---
  const inner = [[-46, -192, -31.35, -122.1], [-2.55, -192, 12.3, -122.1]]; // gables face the forecourt
  const outer = [[-81.1, -192, -67, -126.3], [34.9, -192, 48.9, -126.3]];
  const cross = [-96.3, -166.3, 63.7, -151.6];
  const back = [-67, -192, 34.9, -182];
  for (const r of [...inner, ...outer]) { wing(k, r, { windows: 'ewn' }); k.roof(r, 7.6, 3.1, C.tile, { eaves: 1.2, ends: 's', gable: C.timber }); }
  wing(k, cross, { windows: 'nsew' });
  k.roof(cross, 7.6, 3.1, C.tileDark, { eaves: 1 });
  wing(k, back, { windows: 'ns' });
  k.roof(back, 7.6, 2.4, C.tileDark, { eaves: 1 });
  k.box([48.9, -186.5, 54.6, -177.7], 0, 4, C.wall);
  k.roof([48.9, -186.5, 54.6, -177.7], 4, 1.2, C.tile, { eaves: 0.6 });
  // The front of each gabled wing: three shutters, and a tiled hood over the ground floor.
  for (const r of [...inner, ...outer]) {
    const f = k.wall(r, 's');
    f.row(3, 4.9, 1.6, 2.2, C.shutter, { from: -5, to: 5, frame: C.frame });
    f.row(3, 1.5, 1.8, 1.5, C.glass, { from: -5, to: 5, frame: C.frame });
    const [x0, , x1, z1] = r;
    k.frustum([x0 + 1.6, z1, x1 - 1.6, z1 + 1.5], 3.3, [x0 + 1.6, z1, x1 - 1.6, z1 + 0.05], 4.1, C.tile, { under: C.under });
  }
  // Little vents where the wings meet.
  for (const x of [-38.7, 4.9]) {
    const r = [x - 1.1, -153, x + 1.1, -150.8];
    k.box(r, 9.5, 11.5, C.timber);
    k.frustum(grow(r, 0.7), 11.4, [x, -151.9, x, -151.9], 12.9, C.tile, { under: C.under });
  }

  // --- the low front between them: entrance in the middle, a passage each side ---
  const passage = [-31.35, -134.6, -2.55, -127.2];
  k.box(passage, 0, 4.1, C.wall);
  k.roof(passage, 4.1, 1.7, C.tile, { eaves: 0.8, ends: 'ew', gable: C.wall });
  const hall = [MID - 6.75, -135.2, MID + 6.75, -125.6];
  k.box(hall, 0, 5.2, C.wall);
  k.roof(hall, 5.2, 2, C.tile, { eaves: 0.9, ends: 'ew', gable: C.wall });
  const pf = k.wall(passage, 's');
  for (const s of [-1, 1]) pf.row(4, 2.7, 1.35, 0.8, C.dark, { from: s < 0 ? -14.2 : 7.1, to: s < 0 ? -7.1 : 14.2, frame: C.frame });
  const f = k.wall(hall, 's');
  const arch = (w, top, lift, color) => { // round-headed opening, w wide
    const r = w / 2, pts = [[-r, FLOOR]];
    for (let i = 0; i <= 14; i++) { const a = Math.PI - (Math.PI * i) / 14; pts.push([Math.cos(a) * r, top - r + Math.sin(a) * r]); }
    pts.push([r, FLOOR]);
    f.shape(pts, color, lift);
  };
  arch(4.7, 5.0, 0.08, C.frame);
  arch(3.5, 4.35, 0.14, C.dark);
  for (const s of [-1, 1]) {
    f.panel(s * 1.32, FLOOR, 0.7, 2.7, C.shutter, 0.2); // the open doors
    f.panel(s * 4.0, 1.9, 0.75, 2, C.shutter, 0.12);
    f.panel(s * 2.95, 1.9, 1, 1.3, C.board, 0.12);
  }

  // --- the tall square block, 22 m behind the entrance ---
  const block = [-27.4, -168.8, -6.5, -148.2];
  const cz = (block[1] + block[3]) / 2;
  const about = (w) => [MID - w / 2, cz - w / 2, MID + w / 2, cz + w / 2];
  k.box(block, 0, 16, C.wall);
  k.box(grow(block, 0.18), 13.3, 13.6, C.frame, { top: C.frame, under: C.frame });
  for (const side of 'snew') {
    const w = k.wall(block, side);
    w.row(7, 13.9, 1.35, 1.4, C.dark, { from: -6, to: 6, frame: C.frame });
  }
  const tall = k.wall(block, 's');
  tall.row(5, 9.6, 1.5, 1.2, C.glass, { from: -4.3, to: 4.3, frame: C.timber });
  k.frustum([MID - 4.7, block[3], MID + 4.7, block[3] + 1.4], 10.9, [MID - 4.7, block[3], MID + 4.7, block[3] + 0.05], 11.8, C.tile, { under: C.under });
  // The big shuttered windows over the courtyards at the sides.
  for (const side of 'ew') k.wall(block, side).row(4, 4.6, 2, 6, C.glass, { from: -6, to: 6, frame: C.timber });

  // --- roofs on roofs, then the clock ---
  k.frustum(about(24.4), 15.5, about(15.5), 18.2, C.tile, { under: C.under }); // flatter at the eaves
  k.frustum(about(15.5), 18.2, about(7.6), 21, C.tile);
  k.box(about(7.8), 20.6, 22.9, C.wall);
  for (const side of 'snew') k.wall(about(7.8), side).row(3, 21.3, 1.1, 1, C.dark, { from: -2.1, to: 2.1, frame: C.frame });
  k.frustum(about(10.4), 22.4, about(5.8), 24.4, C.tileDark, { under: C.under });
  k.box(about(5.8), 24.4, 24.7, C.stage, { top: C.stage });
  for (const [a, b] of [[25.15, 25.3], [25.7, 25.9]]) k.box(about(5.7), a, b, C.stage, { top: C.stage, under: C.stage }); // balcony rails
  for (const x of [-1, -0.34, 0.34, 1]) for (const z of [-1, -0.34, 0.34, 1]) if (Math.abs(x) === 1 || Math.abs(z) === 1) {
    k.box([MID + x * 2.75 - 0.12, cz + z * 2.75 - 0.12, MID + x * 2.75 + 0.12, cz + z * 2.75 + 0.12], 24.7, 26, C.stage, { top: C.stage });
  }
  k.box(about(4), 24.7, 30.6, C.stage);
  k.box(about(4.5), 30.3, 30.7, C.stage, { top: C.stage, under: C.stage });
  for (const side of 'snew') {
    const w = k.wall(about(4), side);
    w.panel(0, 24.7, 1, 1.9, C.shutter, 0.08);
    clockFace(w, 28.5, 1.6);
  }
  k.frustum(about(5), 30.7, about(2.8), 31.6, C.red, { under: C.under });
  k.box(about(2.6), 31.5, 34.2, C.stage);
  for (const side of 'snew') k.wall(about(2.6), side).panel(0, 32.1, 1.4, 1.6, C.shutter, 0.08);
  k.frustum(about(3.3), 34.1, about(1.5), 35.1, C.red, { under: C.under });
  k.frustum(about(1.5), 35.1, about(0.7), 36.5, C.red);
  k.frustum(about(1.1), 36.5, about(0.2), 37.6, C.red, { under: C.red });
  k.box(about(0.16), 37.5, 41, C.ink);

  // --- the garden court behind the entrance, and the forecourt ---
  for (const [a, b] of [[-30, -19], [-15, -4]]) k.box([a, -147, b, -136.5], 0, 0.25, C.grass, { top: C.grass });
  for (let i = 0; i < 4; i++) k.box([MID - 9 - i * 0.2, -125.6, MID + 9 + i * 0.2, -122.6 + i * 0.55], 0, FLOOR - i * 0.17, C.step, { top: C.step });
  for (const s of [-1, 1]) {
    const near = MID + s * 8.6, far = MID + s * 13.9;
    k.box([Math.min(near, far), -126, Math.max(near, far), -124.8], 0, 1.3, C.hedge, { top: C.hedge });
    // notice boards under their own tiled roofs
    const x = MID + s * 24, r = [x - 5.6, -114.6, x + 5.6, -113.6];
    k.box(r, 0, 2.4, C.wall);
    k.wall(r, 's').row(5, 1, 1.8, 1.1, C.board, { from: -5.2, to: 5.2 });
    k.roof(r, 2.4, 0.8, C.tile, { eaves: 0.7, ends: 'ew', gable: C.wall });
    const px = MID + s * 13;
    k.box([px - 0.09, -119, px + 0.09, -118.82], 0, 11, C.wall, { top: C.wall }); // flagpoles
  }
  // the long pool
  const pool = [-20.6, -71, -7.6, -38];
  k.box(grow(pool, 0.9), 0, 0.55, C.stone, { top: C.stone });
  k.box(pool, 0.5, 0.6, C.water, { top: C.water });

  const group = new THREE.Group();
  const mesh = new THREE.Mesh(k.toGeometry(THREE), new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.material.emissive.setHex(0xffffff).multiplyScalar(0.045); // walls in shade stay readable
  mesh.name = 'balme';
  group.add(mesh);
  const sign = archSign(THREE, 'THE BALME LIBRARY');
  if (sign) {
    const [x, y, z] = f.pt(0, 2.65, 0.24);
    sign.position.set(x, y, z);
    group.add(sign);
  }
  group.userData = { role: 'model', id: balme.id, triangles: k.triangles() };
  return group;
}

function clockFace(w, y, r) {
  const ring = (rr, lift, color) => w.shape(Array.from({ length: 28 }, (_, i) => [Math.cos((i / 28) * 6.2832) * rr, y + Math.sin((i / 28) * 6.2832) * rr]), color, lift);
  w.panel(0, y - 1.85, 3.7, 3.7, C.frame, 0.06);
  ring(r, 0.1, C.ink);
  ring(r * 0.93, 0.14, C.clock);
  const hand = (deg, from, to, half) => {
    const a = (deg * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a);
    w.shape([[s * from - c * half, y + c * from + s * half], [s * from + c * half, y + c * from - s * half], [s * to + c * half, y + c * to - s * half], [s * to - c * half, y + c * to + s * half]], C.ink, 0.18);
  };
  for (let h = 0; h < 12; h++) hand(h * 30, r * 0.7, r * 0.88, 0.07);
  hand(305, -0.1, r * 0.5, 0.08); // ten past ten
  hand(60, -0.1, r * 0.76, 0.06);
}

// Black letters round the arch. Needs a browser canvas; without one (tests) there is no sign.
function archSign(THREE, words) {
  if (typeof document === 'undefined') return null;
  const S = 512, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#1d1b1a';
  g.font = '700 50px Georgia, "Times New Roman", serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const span = 2.5, R = 206; // radians covered; radius in pixels
  [...words].forEach((ch, i) => {
    g.save();
    g.translate(S / 2, S / 2);
    g.rotate(-span / 2 + (span * i) / (words.length - 1));
    g.fillText(ch, 0, -R);
    g.restore();
  });
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const size = (2.05 / R) * S; // the letters sit 2.05 m from the middle of the arch
  return new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
}
