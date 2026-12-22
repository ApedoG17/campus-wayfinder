// Roofs, windows and trees for the 3D view (D38), worked out from the same footprints as the
// plain blocks. They make the campus read as a campus; they are not a record of what each real
// building looks like, and the trees are placed by rule, not surveyed.
// Pure maths first (no three.js), then geometry builders that take THREE.

export const DETAIL = {
  wall: 0xf4f0e7,
  roof: 0xb4563c,
  flatRoof: 0xd9d6cf,
  land: 0xe7eade,
  trunk: 0x7a6048,
  leaves: [0x5f9150, 0x6c9d58, 0x527f47, 0x7aa862],
  floorM: 3.3,
  bayM: 3.6,
  eavesM: 0.6,
  slope: 0.42, // rise per metre in from the wall
  maxRise: 5,
  flatOver: 20, // a roof reaching further in than this is drawn flat
  treeCell: 300, // metres; trees are drawn in squares so those out of view cost nothing
  maxTrees: 3200,
};

// ---------------------------------------------------------------- roofs

const area2 = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p.x * q.z - q.x * p.z; }, 0);

export function insideRing(x, z, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) c = !c;
  }
  return c;
}

// The footprint as overlapping rectangles, in axes turned by `angle`, or null when its walls
// aren't at right angles. Every rectangle is as big as it can be, so a hip roof on each one
// makes the right roof together: ridges and valleys fall where the wings meet.
export function rectsOf(outline, holes = [], tol = 1.2) {
  let s = 0, c = 0;
  const rings = [outline, ...holes];
  for (const r of rings) r.forEach((p, i) => {
    const q = r[(i + 1) % r.length];
    const t = 4 * Math.atan2(q.z - p.z, q.x - p.x), L = Math.hypot(q.x - p.x, q.z - p.z);
    s += Math.sin(t) * L; c += Math.cos(t) * L;
  });
  const angle = Math.atan2(s, c) / 4;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const local = rings.map((r) => r.map((p) => ({ x: p.x * ca + p.z * sa, z: -p.x * sa + p.z * ca })));
  const xs = [], zs = [];
  for (const r of local) for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    const dx = Math.abs(q.x - p.x), dz = Math.abs(q.z - p.z);
    if (Math.min(dx, dz) > tol) return null;
    if (dx > dz) zs.push((p.z + q.z) / 2); else xs.push((p.x + q.x) / 2);
  }
  const lines = (v) => v.sort((a, b) => a - b).filter((x, i, a) => !i || x - a[i - 1] > 0.5);
  const X = lines(xs), Z = lines(zs);
  const nx = X.length - 1, nz = Z.length - 1;
  if (nx < 1 || nz < 1) return null;
  const full = (i, j) => {
    const x = (X[i] + X[i + 1]) / 2, z = (Z[j] + Z[j + 1]) / 2;
    return insideRing(x, z, local[0]) && !local.slice(1).some((h) => insideRing(x, z, h));
  };
  const sum = Array.from({ length: nx + 1 }, () => new Int32Array(nz + 1)); // filled cells before (i, j)
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) sum[i + 1][j + 1] = sum[i][j + 1] + sum[i + 1][j] - sum[i][j] + (full(i, j) ? 1 : 0);
  const solid = (a, b, d, e) => a >= 0 && d >= 0 && b <= nx && e <= nz && sum[b][e] - sum[a][e] - sum[b][d] + sum[a][d] === (b - a) * (e - d);
  const rects = [];
  for (let a = 0; a < nx; a++) for (let b = a + 1; b <= nx; b++) for (let d = 0; d < nz; d++) for (let e = d + 1; e <= nz; e++) {
    if (solid(a, b, d, e) && !solid(a - 1, b, d, e) && !solid(a, b + 1, d, e) && !solid(a, b, d - 1, e) && !solid(a, b, d, e + 1)) {
      rects.push([X[a], Z[d], X[b], Z[e]]);
    }
  }
  return rects.length ? { angle, rects } : null;
}

const isConvex = (r) => {
  const w = Math.sign(area2(r));
  return r.every((p, i) => {
    const q = r[(i + 1) % r.length], n = r[(i + 2) % r.length];
    return ((q.x - p.x) * (n.z - q.z) - (q.z - p.z) * (n.x - q.x)) * w >= -0.05;
  });
};

// Keeps the part of polygon `poly` where f(p) >= 0 (f linear).
function clip(poly, f) {
  const out = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length], a = f(p), b = f(q);
    if (a >= 0) out.push(p);
    if (a >= 0 !== b >= 0) { const t = a / (a - b); out.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t }); }
  });
  return out;
}

// The hip roof over { outline, holes, h }: [[{ x, y, z }, ...], ...], one flat polygon per slope.
// null: draw it flat (very wide, or a shape this can't do).
export function roofFaces({ outline, holes = [], h }) {
  const o = DETAIL.eavesM;
  const rise = Math.min(DETAIL.maxRise, 1 + h * 0.55);
  const got = rectsOf(outline, holes);
  if (got) {
    const inset = Math.max(...got.rects.map(([a, b, c, d]) => Math.min(c - a, d - b) / 2));
    if (inset > DETAIL.flatOver) return null;
    const k = Math.min(DETAIL.slope, rise / inset);
    const ca = Math.cos(got.angle), sa = Math.sin(got.angle);
    const y0 = h - o * k;
    const at = (x, z, y) => ({ x: x * ca - z * sa, y, z: x * sa + z * ca });
    const faces = [];
    for (const r of got.rects) {
      const [x0, z0, x1, z1] = [r[0] - o, r[1] - o, r[2] + o, r[3] + o];
      const m = Math.min(x1 - x0, z1 - z0) / 2, top = y0 + m * k;
      const A = at(x0, z0, y0), B = at(x1, z0, y0), C = at(x1, z1, y0), D = at(x0, z1, y0);
      const wide = x1 - x0 >= z1 - z0;
      const P = wide ? at(x0 + m, z0 + m, top) : at(x0 + m, z0 + m, top);
      const Q = wide ? at(x1 - m, z0 + m, top) : at(x0 + m, z1 - m, top);
      if (wide) faces.push([A, B, Q, P], [B, C, Q], [C, D, P, Q], [D, A, P]);
      else faces.push([A, B, P], [B, C, Q, P], [C, D, Q], [D, A, P, Q]);
    }
    return faces;
  }
  if (holes.length || !isConvex(outline)) return null;
  // Convex, with walls at any angle: each slope owns the ground nearest its own wall.
  const w = Math.sign(area2(outline));
  const dist = outline.map((p, i) => {
    const q = outline[(i + 1) % outline.length], L = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    const nx = (-(q.z - p.z) / L) * w, nz = ((q.x - p.x) / L) * w;
    return { L, f: (v) => (v.x - p.x) * nx + (v.z - p.z) * nz + o };
  }).filter((d) => d.L > 0.05);
  const xs = outline.map((p) => p.x), zs = outline.map((p) => p.z);
  const [x0, x1, z0, z1] = [Math.min(...xs) - 50, Math.max(...xs) + 50, Math.min(...zs) - 50, Math.max(...zs) + 50];
  const box = [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];
  const flat = dist.map((d) => dist.reduce((poly, e) => (e === d || !poly.length ? poly : clip(poly, (v) => e.f(v) - d.f(v))), clip(box, d.f)))
    .map((poly, i) => poly.map((v) => ({ x: v.x, z: v.z, d: dist[i].f(v) }))).filter((p) => p.length > 2);
  const inset = Math.max(...flat.flat().map((v) => v.d)) - o;
  if (!(inset > 0) || inset > DETAIL.flatOver) return null;
  const k = Math.min(DETAIL.slope, rise / inset);
  return flat.map((poly) => poly.map((v) => ({ x: v.x, y: h + (v.d - o) * k, z: v.z })));
}

// ---------------------------------------------------------------- trees

// Repeatable "random" numbers, so every phone draws the same trees.
export function randomFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const toRing = (flat) => { const r = []; for (let i = 0; i + 1 < flat.length; i += 2) r.push({ x: flat[i], z: flat[i + 1] }); return r; };
function segDist(x, z, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
}

const SPACING = { wood: 15, park: 15, grass: 20 };
const NEAR_M = 1100; // of the middle of the map: the campus itself
const OPEN_STEP = 26;
const NO_TREES = new Set(['pitch', 'water', 'parking']);

// Where trees go: thick in woods, thinner in parks and grass, and along the bigger roads.
// Never on a building, road, path, pitch, car park or water. [{ x, z, r, h, tint }]
// keepClear: rects [x0, z0, x1, z1] with none either.
export function placeTrees({ buildings, areas, roads, roadWidth, keepClear = [] }) {
  const CELL = 40;
  const grid = new Map();
  const add = (x0, z0, x1, z1, item) => {
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
      const k = i * 100003 + j;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(item);
    }
  };
  const box = (r, m) => [Math.min(...r.map((p) => p.x)) - m, Math.min(...r.map((p) => p.z)) - m, Math.max(...r.map((p) => p.x)) + m, Math.max(...r.map((p) => p.z)) + m];
  const PAD = 8;
  for (const b of buildings) add(...box(b.outline, PAD), { ring: b.outline, gap: 2 });
  for (const [cls, ring] of areas) if (NO_TREES.has(cls)) { const r = toRing(ring); if (r.length > 2) add(...box(r, PAD), { ring: r, gap: 0 }); }
  for (const [a, b, c, d] of keepClear) { const r = [{ x: a, z: b }, { x: c, z: b }, { x: c, z: d }, { x: a, z: d }]; add(...box(r, PAD), { ring: r, gap: 0 }); }
  const lines = roads.map(([cls, , line]) => ({ cls, pts: toRing(line), half: (roadWidth[cls] || 3) / 2 }));
  for (const { pts, half } of lines) for (let i = 1; i < pts.length; i++) add(...box([pts[i - 1], pts[i]], PAD + half), { a: pts[i - 1], b: pts[i], half });

  const rnd = randomFrom(20261221);
  const out = [];
  const tryAt = (x, z, big) => {
    const r = (big ? 2.6 : 2.1) + rnd() * 1.7, h = r * (1.7 + rnd() * 0.5), tint = rnd();
    for (const it of grid.get(Math.floor(x / CELL) * 100003 + Math.floor(z / CELL)) || []) {
      if (it.ring) {
        if (insideRing(x, z, it.ring)) return;
        if (it.ring.some((p, i) => segDist(x, z, p, it.ring[(i + 1) % it.ring.length]) < r * 0.8 + it.gap)) return;
      } else if (it.tree ? Math.hypot(it.tree.x - x, it.tree.z - z) < (it.tree.r + r) * 0.85 : segDist(x, z, it.a, it.b) < it.half + r * 0.8 + 0.5) return;
    }
    const tree = { x, z, r, h, tint };
    out.push(tree);
    add(x - PAD, z - PAD, x + PAD, z + PAD, { tree });
  };
  for (const { cls, pts, half } of lines) {
    if (!['trunk', 'major', 'road'].includes(cls)) continue;
    let next = 8;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.z - a.z);
      if (!L) continue;
      const ux = (b.x - a.x) / L, uz = (b.z - a.z) / L;
      while (next < L) {
        for (const side of [1, -1]) if (rnd() < 0.62) {
          const d = (half + 4.2 + rnd() * 2) * side, s = next + (rnd() - 0.5) * 6;
          tryAt(a.x + ux * s - uz * d, a.z + uz * s + ux * d, true);
        }
        next += 17;
      }
      next -= L;
    }
  }
  for (const [cls, ring, holes] of areas) {
    const step = SPACING[cls];
    const r = step ? toRing(ring) : [];
    if (r.length < 3) continue;
    const hs = (holes || []).map(toRing);
    const [x0, z0, x1, z1] = box(r, 0);
    for (let x = x0; x < x1; x += step) for (let z = z0; z < z1; z += step) {
      const px = x + rnd() * step, pz = z + rnd() * step;
      if (insideRing(px, pz, r) && !hs.some((h) => insideRing(px, pz, h))) tryAt(px, pz, cls !== 'grass');
    }
  }
  // The open ground between buildings, where most of Legon's trees are.
  const near = (x, z) => Math.hypot(x, z) < NEAR_M;
  const built = new Set();
  for (const { outline } of buildings) for (const p of outline) for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) built.add((Math.floor(p.x / CELL) + i) * 100003 + Math.floor(p.z / CELL) + j);
  for (let x = -NEAR_M; x < NEAR_M; x += OPEN_STEP) for (let z = -NEAR_M; z < NEAR_M; z += OPEN_STEP) {
    const px = x + rnd() * OPEN_STEP, pz = z + rnd() * OPEN_STEP;
    if (rnd() < 0.7 && near(px, pz) && built.has(Math.floor(px / CELL) * 100003 + Math.floor(pz / CELL))) tryAt(px, pz, true);
  }
  // Too many for a phone: the ones on campus first, then as many of the rest as fit, spread evenly.
  const home = out.filter((t) => near(t.x, t.z)), away = out.filter((t) => !near(t.x, t.z));
  const thin = (list, max) => { const k = Math.min(1, Math.max(0, max) / (list.length || 1)); return list.filter((_, i) => Math.floor((i + 1) * k + 1e-9) > Math.floor(i * k + 1e-9)); };
  const kept = thin(home, DETAIL.maxTrees);
  return [...kept, ...thin(away, DETAIL.maxTrees - kept.length)];
}

// ---------------------------------------------------------------- three.js

function geometryOf(THREE, pos, nrm, col, uv) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// The roof of one building as a geometry (position, normal, color), or null for a flat one.
export function roofGeometry(THREE, building, color) {
  const faces = roofFaces(building);
  if (!faces) return null;
  const pos = [], nrm = [], col = [];
  for (const f of faces) for (let i = 1; i + 1 < f.length; i++) {
    let [a, b, c] = [f[0], f[i], f[i + 1]];
    let nx = (b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y);
    let ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
    let nz = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const L = Math.hypot(nx, ny, nz);
    if (L < 1e-6) continue;
    const s = ny < 0 ? -1 : 1; // always face up
    if (s < 0) [b, c] = [c, b];
    nx *= s / L; ny *= s / L; nz *= s / L;
    for (const p of [a, b, c]) { pos.push(p.x, p.y, p.z); nrm.push(nx, ny, nz); col.push(color.r, color.g, color.b); }
  }
  return pos.length ? geometryOf(THREE, pos, nrm, col) : null;
}

// Walls with texture coordinates: one repeat is one window, one floor high.
export function wallGeometry(THREE, { outline, holes, h }) {
  const white = new THREE.Color(DETAIL.wall);
  const floors = Math.max(1, Math.round(h / DETAIL.floorM));
  const pos = [], nrm = [], col = [], uv = [];
  [outline, ...(holes || [])].forEach((ring, k) => {
    // Outside is to the left of an outline walked one way round, and inside a courtyard's ring.
    const flip = (area2(ring) > 0) === (k === 0);
    const r = flip ? ring : [...ring].reverse();
    r.forEach((a, i) => {
      const b = r[(i + 1) % r.length], L = Math.hypot(b.x - a.x, b.z - a.z);
      if (L < 0.01) return;
      const n = [(b.z - a.z) / L, 0, -(b.x - a.x) / L];
      const bays = L < 2.4 ? 0.04 : Math.max(1, Math.round(L / DETAIL.bayM)); // short walls: plain
      const v = [[a, 0, 0, 0], [b, h, bays, floors], [b, 0, bays, 0], [a, 0, 0, 0], [a, h, 0, floors], [b, h, bays, floors]];
      for (const [p, y, u, w] of v) { pos.push(p.x, y, p.z); nrm.push(...n); col.push(white.r, white.g, white.b); uv.push(u, w); }
    });
  });
  return geometryOf(THREE, pos, nrm, col, uv);
}

// One window in a white wall, drawn as numbers so no picture has to download.
export function windowTexture(THREE) {
  const N = 64, data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let c = [255, 255, 255];
    if (y < 4) c = [214, 210, 202]; // the edge of the floor
    const wx = x >= 15 && x < 49, wy = y >= 21 && y < 50;
    if (wx && wy) {
      const frame = x < 17 || x >= 47 || y < 23 || y >= 48 || (x >= 31 && x < 33);
      c = frame ? [236, 238, 238] : [70 + (y - 21), 90 + (y - 21), 108 + (y - 21)];
    } else if (y >= 18 && y < 21 && x >= 13 && x < 51) c = [205, 200, 190]; // sill
    data.set([...c, 255], (y * N + x) * 4);
  }
  const t = new THREE.DataTexture(data, N, N);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// Trees as instanced meshes, one pair per square of ground.
// clear(points, gap) hides the trees that would cover a route; clear(null) shows them all.
export function createTrees(THREE, trees) {
  const group = new THREE.Group();
  group.userData = { role: 'trees' };
  const leaf = new THREE.IcosahedronGeometry(1, 1);
  const p = leaf.getAttribute('position');
  for (let i = 0; i < p.count; i++) { // a lumpy ball, the same lump at every shared corner
    const k = 0.9 + 0.2 * Math.abs(Math.sin(p.getX(i) * 7.1 + p.getY(i) * 5.3 + p.getZ(i) * 9.7));
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  leaf.computeVertexNormals();
  const stem = new THREE.CylinderGeometry(0.09, 0.13, 1, 5, 1, true).translate(0, 0.5, 0);
  const leafMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const stemMat = new THREE.MeshLambertMaterial({ color: DETAIL.trunk });
  const cells = new Map();
  for (const t of trees) {
    const k = `${Math.floor(t.x / DETAIL.treeCell)},${Math.floor(t.z / DETAIL.treeCell)}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(t);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
  const place = (cell, i, shown) => {
    const t = cell.list[i], s = shown ? 1 : 0;
    q.setFromAxisAngle(up, t.tint * 6.28);
    cell.tops.setMatrixAt(i, m.compose(new THREE.Vector3(t.x, t.h, t.z), q, new THREE.Vector3(t.r * s, t.r * 0.78 * s, t.r * s)));
    cell.stems.setMatrixAt(i, m.compose(new THREE.Vector3(t.x, 0, t.z), q, new THREE.Vector3(t.r * s, t.h * s, t.r * s)));
  };
  const all = [...cells.values()].map((list) => {
    const cell = { list, hidden: new Set(), tops: new THREE.InstancedMesh(leaf, leafMat, list.length), stems: new THREE.InstancedMesh(stem, stemMat, list.length) };
    list.forEach((t, i) => {
      place(cell, i, true);
      cell.tops.setColorAt(i, c.setHex(DETAIL.leaves[Math.floor(t.tint * DETAIL.leaves.length)]));
    });
    for (const mesh of [cell.tops, cell.stems]) mesh.computeBoundingSphere();
    group.add(cell.tops, cell.stems);
    return cell;
  });
  function clear(points, gap = 9) {
    for (const cell of all) {
      let changed = false;
      cell.list.forEach((t, i) => {
        const hide = !!points && points.some((b, k) => k && segDist(t.x, t.z, points[k - 1], b) < gap + t.r);
        if (hide === cell.hidden.has(i)) return;
        if (hide) cell.hidden.add(i); else cell.hidden.delete(i);
        place(cell, i, !hide);
        changed = true;
      });
      if (changed) cell.tops.instanceMatrix.needsUpdate = cell.stems.instanceMatrix.needsUpdate = true;
    }
  }
  function setShadows(on) {
    for (const cell of all) { cell.tops.castShadow = !!on; }
  }
  return { group, clear, setShadows, count: trees.length };
}
