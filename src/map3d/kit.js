// Building kit for hand-made models (D39): coloured flat pieces that end up in one mesh.
// Pure lists of triangles; toGeometry takes THREE. x east, z south, y up, metres.
// A rect is [x0, z0, x1, z1].

export const grow = ([a, b, c, d], m) => [a - m, b - m, c + m, d + m];
const SIDES = { s: [0, 1], n: [0, -1], e: [1, 0], w: [-1, 0] };

export function createKit() {
  const pos = [], nrm = [], col = [];

  // A flat polygon, seen from the side `out` points to.
  function face(pts, out, color) {
    const [a, b, c] = pts;
    let n = [
      (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    ];
    const L = Math.hypot(...n);
    if (L < 1e-9) return;
    const flip = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0;
    n = n.map((v) => (flip ? -v : v) / L);
    for (let i = 1; i + 1 < pts.length; i++) {
      for (const p of flip ? [a, pts[i + 1], pts[i]] : [a, pts[i], pts[i + 1]]) { pos.push(...p); nrm.push(...n); col.push(color); }
    }
  }

  // Between two rects at two heights: a box, a sloping roof, a tapering tower. under: colour of the
  // bottom (for eaves seen from below); top: colour of the top.
  function frustum(r0, y0, r1, y1, color, { under = null, top = null } = {}) {
    const ring = ([a, b, c, d], y) => [[a, y, b], [c, y, b], [c, y, d], [a, y, d]];
    const lo = ring(r0, y0), hi = ring(r1, y1);
    const outs = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
    outs.forEach((o, i) => {
      const j = (i + 1) % 4;
      const pts = [lo[i], lo[j], hi[j], hi[i]].filter((p, k, all) => !all.slice(0, k).some((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-6));
      if (pts.length > 2) face(pts, [o[0], 0.001, o[2]], color);
    });
    if (under !== null) face(lo, [0, -1, 0], under);
    if (top !== null) face(hi, [0, 1, 0], top);
  }
  const box = (r, y0, y1, color, opts) => frustum(r, y0, r, y1, color, opts);

  // A roof over a rect whose walls stop at y. ends: which short ends are gables (upright
  // triangles, coloured `gable`) instead of slopes.
  function roof(r, y, rise, color, { eaves = 1, ends = '', gable = 0xffffff, under = 0x5b3a2a } = {}) {
    const [x0, z0, x1, z1] = grow(r, eaves);
    const alongX = x1 - x0 >= z1 - z0;
    const half = (alongX ? z1 - z0 : x1 - x0) / 2;
    const lo = y - (rise * eaves) / (half - eaves || 1), hi = y + rise;
    const at = (u, v, h) => (alongX ? [u, h, v] : [v, h, u]);
    const [u0, u1, v0, v1] = alongX ? [x0, x1, z0, z1] : [z0, z1, x0, x1];
    const mid = (v0 + v1) / 2;
    const gA = ends.includes(alongX ? 'w' : 'n'), gB = ends.includes(alongX ? 'e' : 's');
    const a = gA ? u0 : u0 + half, b = gB ? u1 : u1 - half;
    const out = (u, v) => (alongX ? [u, 1, v] : [v, 1, u]);
    face([at(u0, v0, lo), at(u1, v0, lo), at(b, mid, hi), at(a, mid, hi)], out(0, -1), color);
    face([at(u0, v1, lo), at(u1, v1, lo), at(b, mid, hi), at(a, mid, hi)], out(0, 1), color);
    const inner = [v0 + eaves, v1 - eaves];
    for (const [g, u, k, s] of [[gA, u0, a, -1], [gB, u1, b, 1]]) {
      if (g) {
        const w = u - s * eaves;
        const o = out(s, 0); o[1] = 0;
        face([at(w, inner[0], y), at(w, inner[1], y), at(w, mid, hi)], o, gable);
      } else face([at(u, v0, lo), at(u, v1, lo), at(k, mid, hi)], out(s, 0), color);
    }
    face([at(u0, v0, lo), at(u1, v0, lo), at(u1, v1, lo), at(u0, v1, lo)], [0, -1, 0], under);
  }

  // Panels on one side of a rect ('s' faces south). u is metres from the middle, to the right as
  // you look at it; y0..y1 height; lift: how far it stands off the wall.
  function wall([x0, z0, x1, z1], side) {
    const [nx, nz] = SIDES[side];
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    const base = [nx > 0 ? x1 : nx < 0 ? x0 : mx, nz > 0 ? z1 : nz < 0 ? z0 : mz];
    const right = [nz, -nx];
    const width = nz ? x1 - x0 : z1 - z0;
    const pt = (u, y, lift) => [base[0] + right[0] * u + nx * lift, y, base[1] + right[1] * u + nz * lift];
    const shape = (uv, color, lift = 0.1) => face(uv.map(([u, y]) => pt(u, y, lift)), [nx, 0, nz], color);
    const panel = (u, y0, w, h, color, lift) => shape([[u - w / 2, y0], [u + w / 2, y0], [u + w / 2, y0 + h], [u - w / 2, y0 + h]], color, lift);
    // n panels spread evenly between u = from and u = to
    const row = (n, y0, w, h, color, { from = -width / 2, to = width / 2, lift, frame = null } = {}) => {
      for (let i = 0; i < n; i++) {
        const u = from + ((i + 0.5) * (to - from)) / n;
        if (frame !== null) panel(u, y0 - 0.15, w + 0.3, h + 0.3, frame, (lift || 0.1) - 0.04);
        panel(u, y0, w, h, color, lift);
      }
    };
    return { width, pt, shape, panel, row };
  }

  // color: one hex number a corner
  function toGeometry(THREE) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    const c = new THREE.Color(), rgb = new Float32Array(col.length * 3);
    col.forEach((hex, i) => { c.setHex(hex); rgb.set([c.r, c.g, c.b], i * 3); });
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    return g;
  }

  return { face, frustum, box, roof, wall, toGeometry, triangles: () => pos.length / 9 };
}
