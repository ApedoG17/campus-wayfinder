// Pieces shared by the hand-made buildings (D39, D40): colours, porches, arches, signs.
// A "front" works in its own metres: u to the right as you face the building, o outwards from (cx, cz).

import { makeProjector } from '../camera.js';

export const C = {
  wall: 0xf7f4ee, shade: 0xdcd6cb, tile: 0xb85a37, tileDark: 0xa64f31, under: 0x4d3226, timber: 0x3f2f29,
  dark: 0x2a2a2c, glass: 0x35414b, frame: 0xe2ddd3, plinth: 0xa8402f, step: 0xbdb3a6, stone: 0xa8835f, blue: 0x2f5f9a, ink: 0x26262a,
};
export const ORIGIN = { lat: 5.6506, lng: -0.1869 }; // the same as data/map3d.json (a test checks it)

const unit = makeProjector({ lat: ORIGIN.lat, lng: 0 })(ORIGIN.lat - 1, 1);
export const spot = (x, z) => ({ lat: ORIGIN.lat - z / unit.z, lng: ORIGIN.lng + x / unit.x });

const N = { s: [0, 1], n: [0, -1], e: [1, 0], w: [-1, 0] };

export function front(k, side, cx, cz) {
  const [nx, nz] = N[side];
  const at = (u, o) => [cx + nz * u + nx * o, cz - nx * u + nz * o];
  const rect = (u0, o0, u1, o1) => {
    const [a, b] = at(u0, o0), [c, d] = at(u1, o1);
    return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  };
  const box = (u0, o0, u1, o1, y0, y1, color, opts = { top: color, under: color }) => k.box(rect(u0, o0, u1, o1), y0, y1, color, opts);
  // the wall whose face stands at o, between u0 and u1; its own u starts from their middle
  const wall = (u0, u1, o = 0) => k.wall(rect(u0, o - 0.5, u1, o), side);
  // a tiled roof leaning on the wall at o0, down to o1
  const lean = (u0, u1, o0, o1, yLow, yHigh, color = C.tile) => k.frustum(rect(u0, o0, u1, o1), yLow, rect(u0, o0, u1, o0 + 0.05), yHigh, color, { under: C.under });
  const steps = (w, o, n, h, tread = 0.55, color = C.step) => {
    for (let i = 0; i < n; i++) box(-w / 2 - i * 0.12, o - 0.2, w / 2 + i * 0.12, o + (i + 1) * tread, 0, h * (1 - i / n), color);
  };
  // A porch cut into a block: piers each side, a beam above, pillars between, the back wall in shade.
  // Returns the back wall to hang doors and windows on.
  function porch({ w, depth, from = 0, open, floor, sill, top, pillars = [], pw = 0.55, wall: color = C.wall }) {
    const o1 = from + depth, h = open / 2;
    box(-w / 2, from, -h, o1, 0, top, color);
    box(h, from, w / 2, o1, 0, top, color);
    box(-h, from, h, o1, sill, top, color);
    box(-h, from, h, o1, 0, floor, C.step);
    for (const u of pillars) box(u - pw / 2, o1 - pw - 0.05, u + pw / 2, o1 + 0.05, 0, sill + 0.05, color);
    const back = wall(-h, h, from);
    back.panel(0, floor, open, sill - floor, C.shade, 0.03);
    return back;
  }
  return { side, at, rect, box, wall, lean, steps, porch };
}

// A round-headed opening, w wide, standing on y0; flat: how round the head is (1 = half circle).
export function arch(w, u, y0, width, top, color, lift = 0.1, flat = 1) {
  const r = width / 2, rise = r * flat, pts = [[u - r, y0]];
  for (let i = 0; i <= 12; i++) { const a = Math.PI - (Math.PI * i) / 12; pts.push([u + Math.cos(a) * r, top - rise + Math.sin(a) * rise]); }
  pts.push([u + r, y0]);
  w.shape(pts, color, lift);
}

export function disc(w, u, y, r, color, lift = 0.1, n = 16) {
  w.shape(Array.from({ length: n }, (_, i) => [u + Math.cos((i / n) * 6.2832) * r, y + Math.sin((i / n) * 6.2832) * r]), color, lift);
}

// A pierced screen: a dark panel with light bars.
export function lattice(w, u, y0, width, h, { bars = 6, color = C.dark, bar = C.frame, lift = 0.1 } = {}) {
  w.panel(u, y0, width, h, color, lift);
  for (let i = 1; i < bars; i++) w.panel(u - width / 2 + (i * width) / bars, y0, 0.07, h, bar, lift + 0.03);
  w.panel(u, y0 + h / 2 - 0.035, width, 0.07, bar, lift + 0.03);
}

// Lettering on a wall. Needs a browser canvas; without one (tests) there is no sign.
export function sign(THREE, w, side, words, { u = 0, y, width, height, color = '#2b2a2a', background = null, lift = 0.2 }) {
  if (typeof document === 'undefined') return null;
  const lines = [].concat(words), cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = Math.max(32, Math.round((1024 * height) / width));
  const g = cv.getContext('2d');
  if (!g) return null;
  if (background) { g.fillStyle = background; g.fillRect(0, 0, cv.width, cv.height); }
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const row = cv.height / lines.length;
  lines.forEach((t, i) => { g.font = `600 ${Math.round(row * 0.72)}px "Gill Sans", "Trebuchet MS", sans-serif`; g.fillText(t, cv.width / 2, row * (i + 0.53), cv.width * 0.96); });
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  mesh.position.set(...w.pt(u, y, lift));
  mesh.rotation.y = { s: 0, e: Math.PI / 2, n: Math.PI, w: -Math.PI / 2 }[side];
  return mesh;
}

export function finish(THREE, k, id, signs = []) {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(k.toGeometry(THREE), new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.material.emissive.setHex(0xffffff).multiplyScalar(0.045); // walls in shade stay readable
  mesh.name = id;
  group.add(mesh, ...signs.filter(Boolean));
  group.userData = { role: 'model', id, triangles: k.triangles() };
  return group;
}
