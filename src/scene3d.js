// 3D campus view: extruded building blocks, labels, user marker, route, follow camera.
// Owner: agent D. Contract: contract/api.md, contract/decisions.md (D1, D2, D11-D13),
// contract/ui-spec.md ("D 3D" and #toggle in "3 / 4 · Live guide").
//
// Performance notes (mid-range Android target):
// - three.js is imported lazily (first switch to 3D, or browser idle time).
// - Unlit MeshBasicMaterial everywhere; block shading is baked into vertex
//   colours from face normals, so there are no lights and no shadows.
// - 6 draw calls: ground, merged grey blocks, merged block edges, destination
//   block, route, user marker. The merges are rebuilt only when places or the
//   destination change, never per frame.
// - Pixel ratio capped at 1.5. The rAF loop runs only while
//   state.screen === 'guide' && state.view === '3d', and frames where nothing
//   moved are skipped.

import { loadPlaces, get, set, subscribe } from './state.js';
import { bearing, distance } from './geo.js';

// ---------------------------------------------------------------------------
// Pure helpers (no three.js, no DOM). Exported for tests.
// ---------------------------------------------------------------------------

const M_PER_DEG = (6371000 * Math.PI) / 180; // metres per degree of latitude
export const FALLBACK_CENTRE = { lat: 5.65, lng: -0.187 };

const SMALL_AMENITIES = new Set(['eatery', 'bank', 'shop', 'transport', 'gate']);

export function heightFor(category) {
  if (category === 'hall') return 20;
  if (SMALL_AMENITIES.has(category)) return 8;
  return 12;
}

// Campus centre = mean of all place centroids (fixed fallback if none).
export function computeOrigin(places) {
  let lat = 0;
  let lng = 0;
  let n = 0;
  for (const p of places || []) {
    if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) {
      lat += p.lat;
      lng += p.lng;
      n++;
    }
  }
  const c = n ? { lat: lat / n, lng: lng / n } : FALLBACK_CENTRE;
  return { lat: c.lat, lng: c.lng, cosLat: Math.cos((c.lat * Math.PI) / 180) };
}

// Equirectangular projection around the origin. Returns metres east / north.
export function project(lat, lng, origin) {
  return {
    x: (lng - origin.lng) * M_PER_DEG * origin.cosLat,
    n: (lat - origin.lat) * M_PER_DEG,
  };
}

// Ribbon along a polyline of local points ({x, z} metres, z = -north). One quad
// per segment (so sharp corners never collapse), u running along the cumulative
// length so the dot texture repeats every 2.2 * width metres, v across the width.
export function buildRibbon(pts, width) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const hw = width / 2;
  const period = 2.2 * width;
  let cum = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    const nx = (-dz / len) * hw;
    const nz = (dx / len) * hw;
    const base = positions.length / 3;
    positions.push(a.x + nx, 0, a.z + nz, a.x - nx, 0, a.z - nz, b.x + nx, 0, b.z + nz, b.x - nx, 0, b.z - nz);
    const u0 = cum / period;
    const u1 = (cum + len) / period;
    uvs.push(u0, 1, u0, 0, u1, 1, u1, 0);
    // Wound so the face points up (+y) for the x/z layout above.
    indices.push(base, base + 2, base + 1, base + 2, base + 3, base + 1);
    cum += len;
  }
  return { positions, uvs, indices, length: cum };
}

export function polygonArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  return a / 2;
}

// Outline [[lat,lng],...] -> cleaned [[east,north],...] in metres, or null if unusable.
export function outlineToLocal(outline, origin) {
  if (!Array.isArray(outline) || outline.length < 3) return null;
  const pts = [];
  for (const pt of outline) {
    if (!Array.isArray(pt) || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const { x, n } = project(pt[0], pt[1], origin);
    const prev = pts[pts.length - 1];
    if (prev && Math.abs(prev[0] - x) < 0.05 && Math.abs(prev[1] - n) < 0.05) continue;
    pts.push([x, n]);
  }
  // Drop a repeated closing point.
  while (pts.length > 3) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (Math.abs(a[0] - b[0]) < 0.05 && Math.abs(a[1] - b[1]) < 0.05) pts.pop();
    else break;
  }
  if (pts.length < 3) return null;
  if (Math.abs(polygonArea(pts)) < 1) return null; // degenerate (< 1 m^2)
  const ext = footprintExtent(pts);
  if (ext.width > 600 || ext.depth > 600) return null; // not a building (gardens, bad data)
  return pts;
}

export function footprintExtent(pts) {
  let minX = Infinity, maxX = -Infinity, minN = Infinity, maxN = -Infinity;
  for (const [x, n] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (n < minN) minN = n;
    if (n > maxN) maxN = n;
  }
  return { width: maxX - minX, depth: maxN - minN };
}

export function isKeyPlace(p) {
  return typeof p.description === 'string' && p.description.trim() !== '';
}

// Shortest signed difference b - a in degrees, -180..180.
function angleDiff(a, b) {
  return ((b - a + 540) % 360) - 180;
}

// ---------------------------------------------------------------------------
// Look (contract/ui-spec.md, "D 3D")
// ---------------------------------------------------------------------------

const C = {
  bg: 0xe9edf3,
  ground: 0xf7f8fa,
  groundEdge: 0xdce1e8,
  top: 0xffffff,
  sideLight: 0xe1e5ec,
  sideDark: 0xcfd5df,
  edge: 0xd5dae3,
  destTop: 0x6f86ff,
  destSideLight: 0x3b5bfd,
  destSideDark: 0x2b44c9,
  accent: 0x3b5bfd,
};
const ACCENT_CSS = '#3B5BFD';

const TOP_COVER = 100;    // px hidden by the top bar (#guide-top)
const BOTTOM_COVER = 260; // px hidden by the guide cards
const PITCH = (33 * Math.PI) / 180; // camera elevation above the horizon
const FOV = 40;
const USER_ROW = 70;      // user dot sits this many px above the bottom of the visible band
const D_MIN = 220;        // camera distance range (metres); capped so blocks keep visible height
const D_MAX = 520;
const D_DEFAULT = 260;    // no destination
const LABELS_EXTRA = 3;   // on-screen key-place labels besides destination/current

const STYLE = `
#viewport #toggle.s3d-seg{display:inline-flex;align-items:center;gap:2px;box-sizing:border-box;
  height:44px;min-height:0;min-width:0;padding:4px;margin:0;border:1px solid rgba(15,23,42,.08);
  border-radius:999px;background:#fff;box-shadow:0 1px 2px rgba(15,23,42,.06);
  font:600 13px/1 Inter,system-ui,-apple-system,Roboto,sans-serif;color:var(--ink,#0F172A);cursor:default}
#viewport #toggle.s3d-seg[data-view="3d"]{background:rgba(255,255,255,.86)}
#toggle.s3d-seg button{height:36px;min-width:52px;min-height:0;padding:0 14px;margin:0;border:0;
  border-radius:999px;background:transparent;color:var(--muted,#5B6474);font:inherit;cursor:pointer;
  -webkit-tap-highlight-color:transparent}
#toggle.s3d-seg button[aria-pressed="true"]{background:var(--ink,#0F172A);color:#fff}
#toggle.s3d-seg button:focus-visible{outline:3px solid var(--accent,#3B5BFD);outline-offset:2px}
.s3d-label{font:600 11.5px/1 Inter,system-ui,-apple-system,Roboto,sans-serif;color:var(--ink,#0F172A);
  background:#fff;padding:6px 12px;border-radius:12px;white-space:nowrap;pointer-events:none;
  box-shadow:0 1px 3px rgba(15,23,42,.12)}
.s3d-label.s3d-dest{background:var(--ink,#0F172A);color:#fff}
`;

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

let els = null;
let THREE = null;
let mergeGeometries = null;
let CSS2DRenderer = null;
let CSS2DObject = null;
let threePromise = null;

let ctx = null; // renderer, scene, camera, user marker, route (created on first 3D view)
let running = false;
let rafId = 0;

let world = null; // data built per places load
let builtFor = null; // places array the current world was built from
let builtDestId; // destination id the merged blocks were built for (undefined = never)
let dest = null; // { mesh, x, z, height } of the highlighted destination

const motion = {
  hasFix: false,
  headingKnown: false,
  tx: 0, tz: 0, th: 0, // targets (metres, degrees)
  sx: 0, sz: 0, sh: 0, // smoothed
  snap: true,
  pending: false, // user fix arrived before the world was built
  sD: 0, // smoothed camera distance
  lastFix: null, // for direction-of-travel heading fallback
  travelHeading: null,
};
let dirty = true;
let labelFocus = null; // where label decluttering was last computed

// Lightweight debug hook (read-only) for frame-rate checks.
const stats = { fps: 0, renders: 0, frameMs: 0, calls: 0, triangles: 0 };
let fpsCount = 0;
let renderCount = 0;
let fpsT0 = 0;

const isActive = () => get().screen === 'guide' && get().view === '3d';

function loadThree() {
  if (!threePromise) {
    threePromise = Promise.all([
      import('three'),
      import('three/addons/utils/BufferGeometryUtils.js'),
      import('three/addons/renderers/CSS2DRenderer.js'),
    ])
      .then(([t, bgu, css2d]) => {
        THREE = t;
        mergeGeometries = bgu.mergeGeometries;
        CSS2DRenderer = css2d.CSS2DRenderer;
        CSS2DObject = css2d.CSS2DObject;
      })
      .catch((err) => {
        threePromise = null;
        throw err;
      });
  }
  return threePromise;
}

// ---------------------------------------------------------------------------
// DOM: toggle, show/hide
// ---------------------------------------------------------------------------

function injectStyle() {
  if (document.getElementById('s3d-style')) return;
  const st = document.createElement('style');
  st.id = 's3d-style';
  st.textContent = STYLE;
  document.head.appendChild(st);
}

function renderToggle() {
  const t = els.toggle;
  if (!t) return;
  t.classList.add('s3d-seg');
  t.replaceChildren();
  for (const [view, text] of [['map', 'Map'], ['3d', '3D']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.view = view;
    b.textContent = text;
    b.addEventListener('click', () => {
      if (get().view !== view) set({ view });
    });
    t.appendChild(b);
  }
}

function updateToggle(view) {
  const t = els.toggle;
  if (!t) return;
  t.dataset.view = view;
  for (const b of t.querySelectorAll('button')) {
    b.setAttribute('aria-pressed', b.dataset.view === view ? 'true' : 'false');
  }
}

function setShown(el, shown) {
  if (!el) return;
  el.hidden = !shown;
  el.style.display = shown ? '' : 'none';
}

function applyView(view) {
  const is3d = view === '3d';
  updateToggle(view);
  setShown(els.map, !is3d);
  setShown(els.scene, is3d);
  syncRunning();
}

function syncRunning() {
  if (isActive()) start3d();
  else stopLoop();
}

function styleContainer() {
  const s = els.scene.style;
  s.position = 'absolute';
  s.left = '0';
  s.top = '0';
  s.width = '100%';
  s.height = '100%';
  s.overflow = 'hidden';
  s.background = '#E9EDF3';
  s.touchAction = 'none';
}

let starting = false;
async function start3d() {
  if (starting) return;
  starting = true;
  try {
    await loadThree();
    const places = await loadPlaces();
    if (!isActive()) return;
    if (!ctx) initRenderer();
    resize();
    if (places !== builtFor) buildWorld(places);
    syncDestination();
    syncUser(get().user);
    motion.snap = true;
    labelFocus = null;
    dirty = true;
    startLoop();
  } catch (err) {
    console.error('[scene3d] could not start 3D view', err);
  } finally {
    starting = false;
  }
}

// ---------------------------------------------------------------------------
// three.js setup
// ---------------------------------------------------------------------------

function colourAttr(count, hex, alpha) {
  const c = new THREE.Color(hex);
  const arr = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) arr.set([c.r, c.g, c.b, alpha], i * 4);
  return new THREE.BufferAttribute(arr, 4);
}

function flatDisc(radius, segments, hex, alpha, thetaStart = 0, thetaLength = Math.PI * 2) {
  const g = new THREE.CircleGeometry(radius, segments, thetaStart, thetaLength);
  g.rotateX(-Math.PI / 2); // lie on the ground; angle 90deg points north (-z)
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g.setAttribute('color', colourAttr(g.attributes.position.count, hex, alpha));
  return g;
}

function makeUserMarker() {
  // Order matters (painter's order inside one mesh): cone, halo, ring, dot.
  const half = (35 * Math.PI) / 180;
  const parts = [
    flatDisc(8, 12, C.accent, 0.28, Math.PI / 2 - half, half * 2), // heading cone
    flatDisc(4.5, 24, C.accent, 0.16), // halo
    flatDisc(2.0, 20, 0xffffff, 1), // white ring
    flatDisc(1.4, 16, C.accent, 1), // dot
  ];
  const coneIndexCount = parts[0].index.count;
  const geometry = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthTest: false, depthWrite: false }),
  );
  mesh.renderOrder = 10;
  mesh.visible = false;
  return { mesh, coneIndexCount };
}

function makeRoute() {
  // Round accent dots on a transparent strip; repeated along the route length.
  const cv = document.createElement('canvas');
  cv.width = 88; // one dot every 2.2 m on a 1 m wide strip
  cv.height = 40;
  const g2 = cv.getContext('2d');
  g2.fillStyle = ACCENT_CSS;
  g2.beginPath();
  g2.arc(20, 20, 18, 0, Math.PI * 2);
  g2.fill();
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2); // length along x, width along z
  geometry.translate(0.5, 0, 0); // starts at the user, extends along +x
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }),
  );
  mesh.renderOrder = 9;
  mesh.visible = false;
  // Merged ribbon along state.route.points; shares the material (one draw call
  // is visible at a time). Rebuilt only when the points, world or width change.
  const ribbon = new THREE.Mesh(new THREE.BufferGeometry(), mesh.material);
  ribbon.renderOrder = 9;
  ribbon.position.y = 0.2;
  ribbon.frustumCulled = false;
  ribbon.visible = false;
  return { mesh, tex, ribbon, built: { points: null, origin: null, width: 0 } };
}

function initRenderer() {
  const renderer = new THREE.WebGLRenderer({
    antialias: window.devicePixelRatio < 2,
    powerPreference: 'default',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = false;
  renderer.setClearColor(C.bg, 1);
  renderer.domElement.style.display = 'block';
  els.scene.appendChild(renderer.domElement);

  const labelRenderer = new CSS2DRenderer();
  const ls = labelRenderer.domElement.style;
  ls.position = 'absolute';
  ls.top = '0';
  ls.left = '0';
  ls.pointerEvents = 'none';
  els.scene.appendChild(labelRenderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 6000);

  const user = makeUserMarker();
  scene.add(user.mesh);
  const route = makeRoute();
  scene.add(route.mesh);
  scene.add(route.ribbon);

  ctx = { renderer, labelRenderer, scene, camera, user, route, frame: { w: 1, h: 1, H: 1, V: 1 } };

  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  if ('ResizeObserver' in window) new ResizeObserver(onResize).observe(els.scene);
}

function onResize() {
  if (!ctx || !isActive()) return;
  resize();
}

function resize() {
  const w = els.scene.clientWidth || window.innerWidth;
  const h = els.scene.clientHeight || window.innerHeight;
  const f = ctx.frame;
  if (f.w === w && f.h === h) return;
  ctx.renderer.setSize(w, h, false);
  ctx.renderer.domElement.style.width = w + 'px';
  ctx.renderer.domElement.style.height = h + 'px';
  ctx.labelRenderer.setSize(w, h);

  // Shift the projection centre up into the visible band between the top bar
  // and the guide cards: render the lower part of a taller virtual frame.
  const tall = h >= 520;
  const s = tall ? (BOTTOM_COVER - TOP_COVER) / 2 : 0;
  const H = h + 2 * s;
  const cam = ctx.camera;
  cam.aspect = w / H;
  if (s > 0) cam.setViewOffset(w, H, 0, 2 * s, w, h);
  else cam.clearViewOffset();
  cam.updateProjectionMatrix();
  ctx.frame = { w, h, H, tall };
  dirty = true;
}

// ---------------------------------------------------------------------------
// World build (once per places load)
// ---------------------------------------------------------------------------

const _n = { x: 0, y: 0, z: 0 };
const LIGHT = { x: -0.6, z: 0.8 }; // side faces facing this way get the light shade

// Bake flat shading into vertex colours: top / light side / dark side.
function paint(geometry, topHex, lightHex, darkHex) {
  const top = new THREE.Color(topHex);
  const light = new THREE.Color(lightHex);
  const dark = new THREE.Color(darkHex);
  const nrm = geometry.attributes.normal;
  const count = geometry.attributes.position.count;
  const arr = new Float32Array(count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    _n.x = nrm.getX(i);
    _n.y = nrm.getY(i);
    _n.z = nrm.getZ(i);
    if (_n.y > 0.5) c.copy(top);
    else {
      const t = Math.max(0, Math.min(1, (_n.x * LIGHT.x + _n.z * LIGHT.z + 1) / 2));
      c.copy(dark).lerp(light, t);
    }
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geometry;
}

// Footprint -> extruded block (position, normal; no colour yet).
function blockGeometry(localPts, height) {
  const shape = new THREE.Shape(localPts.map(([x, n]) => new THREE.Vector2(x, n)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, steps: 1 });
  g.rotateX(-Math.PI / 2); // shape (east, north) -> world (x, -z); extrusion -> +y
  g.deleteAttribute('uv');
  g.clearGroups();
  return g;
}

// Long names use a short all-caps alias when there is one ("JQB", "UGBS").
function labelText(p) {
  const name = p.name || p.id;
  if (name.length <= 18) return name;
  const short = (p.aliases || []).find((a) => a.length <= 6 && a === a.toUpperCase() && /[A-Z]/.test(a));
  return short || name;
}

function makeLabel(text) {
  const el = document.createElement('div');
  el.className = 's3d-label';
  el.textContent = text;
  return new CSS2DObject(el);
}

function disposeWorld() {
  if (!world) return;
  const { scene } = ctx;
  for (const obj of world.objects) scene.remove(obj); // CSS2DObject removes its element on 'removed'
  for (const l of world.labels.values()) scene.remove(l.obj);
  for (const g of world.geoms.values()) {
    g.geometry.dispose();
    g.edges.dispose();
  }
  if (world.merged) world.merged.geometry.dispose();
  if (world.mergedEdges) world.mergedEdges.geometry.dispose();
  world.ground.geometry.dispose();
  world.groundEdge.dispose();
  for (const m of world.materials) m.dispose();
  clearDestination();
  world = null;
}

function buildWorld(places) {
  disposeWorld();
  const origin = computeOrigin(places);
  const geoms = new Map(); // id -> { geometry, edges, height }
  const byId = new Map();
  let radius = 300;

  for (const p of places) {
    byId.set(p.id, p);
    let local = null;
    try {
      local = outlineToLocal(p.outline, origin);
    } catch {
      local = null;
    }
    if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) {
      const c = project(p.lat, p.lng, origin);
      radius = Math.max(radius, Math.hypot(c.x, c.n) + 100);
    }
    if (!local) continue; // skip places with no usable outline
    const h = heightFor(p.category);
    try {
      const geometry = blockGeometry(local, h);
      const edges = new THREE.EdgesGeometry(geometry, 30);
      paint(geometry, C.top, C.sideLight, C.sideDark);
      geoms.set(p.id, { geometry, edges, height: h });
    } catch (err) {
      console.warn('[scene3d] skipped outline for', p.id, err);
    }
  }

  const blockMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    polygonOffset: true, // let the edge lines win the depth test
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const edgeMat = new THREE.LineBasicMaterial({ color: C.edge });
  const groundMat = new THREE.MeshBasicMaterial({ color: C.ground });

  const size = radius * 2.4;
  const groundGeom = new THREE.PlaneGeometry(size, size);
  groundGeom.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(groundGeom, groundMat);
  ground.position.y = -0.05;
  ground.matrixAutoUpdate = false;
  ground.updateMatrix();
  ctx.scene.add(ground);

  // Ground edge (#DCE1E8 in the spec; drawn with the block edge colour so it
  // shares the edge draw call).
  const e = size / 2;
  const groundEdge = new THREE.BufferGeometry();
  groundEdge.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-e, 0, -e, e, 0, -e, e, 0, -e, e, 0, e, e, 0, e, -e, 0, e, -e, 0, e, -e, 0, -e], 3),
  );

  // Labels for the key places (those with a hand-written description).
  const labels = new Map(); // id -> { obj, x, z, key }
  world = {
    places, byId, origin, radius, geoms, labels, ground, groundEdge,
    merged: null, mergedEdges: null,
    objects: [ground],
    materials: [blockMat, edgeMat, groundMat],
    blockMat, edgeMat,
  };
  for (const p of places) if (isKeyPlace(p)) ensureLabel(p, true);

  builtFor = places;
  builtDestId = undefined; // force merge build
  labelFocus = null;
  ctx.camera.far = Math.max(3000, radius * 5);
  ctx.camera.updateProjectionMatrix();
  dirty = true;
}

function ensureLabel(p, key = false) {
  if (!p || !world || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return null;
  let l = world.labels.get(p.id);
  if (l) return l;
  const c = project(p.lat, p.lng, world.origin);
  const obj = makeLabel(labelText(p));
  const h = world.geoms.get(p.id)?.height ?? 0;
  obj.position.set(c.x, h + 7, -c.n);
  obj.visible = false;
  ctx.scene.add(obj);
  l = { obj, x: c.x, z: -c.n, key };
  world.labels.set(p.id, l);
  return l;
}

// Merge every block except the destination into one mesh + one edge mesh.
function rebuildMerged(destId) {
  for (const k of ['merged', 'mergedEdges']) {
    if (world[k]) {
      ctx.scene.remove(world[k]);
      world[k].geometry.dispose();
      world[k] = null;
    }
  }
  const faces = [];
  const edges = [world.groundEdge];
  for (const [id, g] of world.geoms) {
    if (id === destId) continue;
    faces.push(g.geometry);
    edges.push(g.edges);
  }
  if (faces.length) {
    const geometry = mergeGeometries(faces, false);
    if (geometry) {
      const mesh = new THREE.Mesh(geometry, world.blockMat);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      ctx.scene.add(mesh);
      world.merged = mesh;
    } else console.warn('[scene3d] mergeGeometries failed (blocks)');
  }
  const eg = mergeGeometries(edges, false);
  if (eg) {
    const lines = new THREE.LineSegments(eg, world.edgeMat);
    lines.matrixAutoUpdate = false;
    lines.updateMatrix();
    ctx.scene.add(lines);
    world.mergedEdges = lines;
  } else console.warn('[scene3d] mergeGeometries failed (edges)');
}

// ---------------------------------------------------------------------------
// Destination highlight + labels
// ---------------------------------------------------------------------------

function clearDestination() {
  if (!dest) return;
  if (dest.mesh) {
    ctx.scene.remove(dest.mesh);
    dest.mesh.geometry.dispose(); // always an own (recoloured) geometry
  }
  dest = null;
}

function syncDestination() {
  if (!ctx || !world) return;
  const d = get().destination;
  const destId = d?.id ?? null;
  if (destId === builtDestId) return;
  builtDestId = destId;

  clearDestination();
  rebuildMerged(destId);
  for (const l of world.labels.values()) l.obj.element.classList.remove('s3d-dest');
  labelFocus = null;
  dirty = true;
  if (!d || !Number.isFinite(d.lat) || !Number.isFinite(d.lng)) return;

  const c = project(d.lat, d.lng, world.origin);
  let geometry = null;
  let height = 0;
  let reach = 5; // metres from the centre to the footprint edge (approx.)
  const local0 = outlineToLocal(d.outline, world.origin);
  if (local0) reach = Math.sqrt(Math.abs(polygonArea(local0))) / 2;
  const cached = world.geoms.get(destId);
  if (cached) {
    geometry = cached.geometry.clone();
    height = cached.height;
  } else {
    const local = outlineToLocal(d.outline, world.origin);
    if (local) {
      height = heightFor(d.category);
      geometry = blockGeometry(local, height);
    } else {
      // No outline: a small accent tower at the destination point.
      height = 16;
      geometry = new THREE.BoxGeometry(10, height, 10).toNonIndexed();
      geometry.deleteAttribute('uv');
      geometry.translate(c.x, height / 2, -c.n);
    }
  }
  paint(geometry, C.destTop, C.destSideLight, C.destSideDark);
  const mesh = new THREE.Mesh(geometry, world.blockMat);
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  ctx.scene.add(mesh);
  dest = { mesh, x: c.x, z: -c.n, height, reach, label: null };

  const l = ensureLabel(d);
  dest.label = l;
  if (l) {
    l.obj.position.y = height + 7;
    l.obj.element.classList.add('s3d-dest');
  }
}

// Labels: the destination is always on (pinned along the route when its
// building is off screen); the current place is always on while its anchor is
// inside the visible band (between the top bar and the guide cards); plus up to
// 3 key places inside the band, nearest first, without overlapping.
const _lab = { x: 0, y: 0 };
function labelWidth(l) {
  return l.obj.element.textContent.length * 6.6 + 24; // 11.5px Inter + 12px padding each side
}
function updateLabels(fx, fz, force = false) {
  if (!world) return;
  const cam = ctx.camera.position;
  if (
    !force && labelFocus &&
    Math.hypot(labelFocus.x - fx, labelFocus.z - fz) < 6 &&
    Math.hypot(labelFocus.cx - cam.x, labelFocus.cz - cam.z) < 6 &&
    Math.abs(labelFocus.cy - cam.y) < 6
  ) return;
  labelFocus = { x: fx, z: fz, cx: cam.x, cy: cam.y, cz: cam.z };
  const st = get();
  const destId = st.destination?.id;
  const curId = st.current?.id;
  if (curId) ensureLabel(st.current);
  const b = band();
  const placed = [];
  const cands = [];
  for (const [id, l] of world.labels) {
    const p = toScreen(l.obj.position.x, l.obj.position.y, l.obj.position.z, _lab);
    const w = labelWidth(l);
    const inBand = !!p && p.x - w / 2 >= 8 && p.x + w / 2 <= b.w - 8 && p.y >= b.top + 18 && p.y <= b.bottom - 18;
    l.obj.visible = id === destId || (id === curId && inBand);
    if (l.obj.visible) {
      if (p) placed.push({ x: p.x, y: p.y, w });
      continue;
    }
    if (!l.key || !inBand || id === curId) continue;
    cands.push({ l, x: p.x, y: p.y, w, d: Math.hypot(l.x - fx, l.z - fz) });
  }
  cands.sort((a, c) => a.d - c.d);
  let shown = 0;
  for (const c of cands) {
    if (shown >= LABELS_EXTRA) break;
    if (placed.some((q) => Math.abs(q.x - c.x) < (q.w + c.w) / 2 + 4 && Math.abs(q.y - c.y) < 28)) continue;
    c.l.obj.visible = true;
    placed.push(c);
    shown++;
  }
  dirty = true;
}

// ---------------------------------------------------------------------------
// User + camera
// ---------------------------------------------------------------------------

// Cheap: called on every state change, even in map view. Stores targets only.
function syncUser(user) {
  const ok = user && Number.isFinite(user.lat) && Number.isFinite(user.lng);
  if (!ok) {
    if (motion.hasFix) dirty = true;
    motion.hasFix = false;
    return;
  }
  const here = { lat: user.lat, lng: user.lng };
  if (!motion.lastFix) motion.lastFix = here;
  else if (distance(motion.lastFix, here) >= 3) {
    motion.travelHeading = bearing(motion.lastFix, here);
    motion.lastFix = here;
  }

  motion.headingKnown = Number.isFinite(user.heading);
  let heading = motion.headingKnown ? user.heading : motion.travelHeading;
  if (!Number.isFinite(heading)) {
    const d = get().destination;
    heading = d && Number.isFinite(d.lat) ? bearing(here, d) : 0;
  }

  if (!motion.hasFix) motion.snap = true;
  motion.hasFix = true;
  motion.th = heading;
  if (world) {
    const p = project(user.lat, user.lng, world.origin);
    motion.tx = p.x;
    motion.tz = -p.n;
  } else {
    motion.pending = true; // projected once the world exists
  }
  dirty = true;
}

// The visible band of the canvas (CSS px), between the top bar and the cards.
function band() {
  const { w, h, tall } = ctx.frame;
  return tall ? { w, top: TOP_COVER, bottom: h - BOTTOM_COVER } : { w, top: h * 0.1, bottom: h * 0.9 };
}

// World point -> canvas CSS px, or null when behind the camera.
let _v = null;
function toScreen(x, y, z, out) {
  if (!_v) _v = new THREE.Vector3();
  _v.set(x, y, z).project(ctx.camera);
  if (_v.z > 1 || _v.z < -1) return null;
  out.x = ((_v.x + 1) / 2) * ctx.frame.w;
  out.y = ((1 - _v.y) / 2) * ctx.frame.h;
  return out;
}

function placeCamera(tx, tz, headingDeg, D) {
  const h = (headingDeg * Math.PI) / 180;
  const fx = Math.sin(h);
  const fz = -Math.cos(h); // heading 0 = north = -z
  const back = D * Math.cos(PITCH);
  const cam = ctx.camera;
  cam.position.set(tx - fx * back, D * Math.sin(PITCH), tz - fz * back);
  cam.lookAt(tx, 0, tz);
  cam.updateMatrixWorld(true);
}

// Heading-up pose at distance D with the user pinned to a fixed row near the
// bottom of the visible band (exact for a point straight ahead of the camera).
function poseFollow(sx, sz, headingDeg, D) {
  const { h, H } = ctx.frame;
  const s = (H - h) / 2; // view offset (see resize)
  const yUser = band().bottom - USER_ROW; // canvas px
  const below = yUser - (h / 2 - s); // px below the optical axis
  const delta = Math.atan((below * Math.tan((FOV * Math.PI) / 360)) / (H / 2));
  const a = D * Math.cos(PITCH) - (D * Math.sin(PITCH)) / Math.tan(PITCH + delta);
  const r = (headingDeg * Math.PI) / 180;
  placeCamera(sx + Math.sin(r) * a, sz - Math.cos(r) * a, headingDeg, D);
}

const _p = { x: 0, y: 0 };
function destFits() {
  const b = band();
  // The label anchor (7 m above the roof) must clear the top bar by half a pill + gap.
  const top = toScreen(dest.x, dest.height + 7, dest.z, _p);
  if (!top || top.y < b.top + 24 || top.x < 30 || top.x > b.w - 30) return false;
  const base = toScreen(dest.x, 0, dest.z, _p);
  return !!base && base.y <= b.bottom - 10 && base.x >= 30 && base.x <= b.w - 30;
}

// Smallest camera distance (most "chunky") that keeps the destination in the
// band, capped so blocks keep visible height; beyond the cap the destination
// may sit off the top edge and its label is pinned along the route.
function followDistance(sx, sz, sh) {
  if (!dest) return D_DEFAULT;
  poseFollow(sx, sz, sh, D_MIN);
  if (destFits()) return D_MIN;
  poseFollow(sx, sz, sh, D_MAX);
  if (!destFits()) return D_MAX;
  let lo = D_MIN;
  let hi = D_MAX;
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) / 2;
    poseFollow(sx, sz, sh, mid);
    if (destFits()) hi = mid;
    else lo = mid;
  }
  return hi;
}

// Destination label: on the building when it is in the band, otherwise pinned
// to the farthest route point that is still inside the band.
function placeDestLabel(sx, sz) {
  const l = dest && dest.label;
  if (!l) return;
  if (!motion.hasFix || destFits()) {
    l.obj.position.set(dest.x, dest.height + 7, dest.z);
    return;
  }
  const b = band();
  const inBand = (t) => {
    const p = toScreen(sx + (dest.x - sx) * t, 2, sz + (dest.z - sz) * t, _p);
    return !!p && p.y >= b.top + 30 && p.y <= b.bottom && p.x >= 50 && p.x <= b.w - 50;
  };
  if (!inBand(0.02)) {
    l.obj.position.set(dest.x, dest.height + 7, dest.z);
    return;
  }
  let lo = 0.02;
  let hi = 1;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    if (inBand(mid)) lo = mid;
    else hi = mid;
  }
  l.obj.position.set(sx + (dest.x - sx) * lo, 2, sz + (dest.z - sz) * lo);
}

// Returns true while the camera/marker is still moving.
function updateCamera(dt) {
  const { user, route } = ctx;
  if (!motion.hasFix || !world) {
    if (dirty) {
      user.mesh.visible = false;
      route.mesh.visible = false;
      route.ribbon.visible = false;
      // No fix yet: look at the destination (or the campus centre) at an angle.
      if (dest) {
        placeCamera(dest.x, dest.z, 0, 380);
        placeDestLabel(0, 0);
        updateLabels(dest.x, dest.z, true);
      } else {
        placeCamera(0, 0, 0, Math.min(world ? world.radius : 500, 900) * 0.8);
        updateLabels(0, 0, true);
      }
    }
    return false;
  }
  if (motion.pending) {
    motion.pending = false;
    syncUser(get().user);
  }
  const a = 1 - Math.exp(-dt * 6);
  if (motion.snap) {
    motion.sx = motion.tx;
    motion.sz = motion.tz;
    motion.sh = motion.th;
  } else {
    motion.sx += (motion.tx - motion.sx) * a;
    motion.sz += (motion.tz - motion.sz) * a;
    motion.sh += angleDiff(motion.sh, motion.th) * a;
  }
  const { sx, sz, sh } = motion;

  const Dt = followDistance(sx, sz, sh);
  if (motion.snap || !motion.sD) motion.sD = Dt;
  else motion.sD += (Dt - motion.sD) * a;
  motion.snap = false;
  const D = motion.sD;
  poseFollow(sx, sz, sh, D);

  const moving =
    Math.abs(motion.tx - sx) + Math.abs(motion.tz - sz) > 0.02 ||
    Math.abs(angleDiff(sh, motion.th)) > 0.05 ||
    Math.abs(Dt - D) > 0.2;

  // Marker and route sizes scale with zoom so they keep a constant screen size.
  const k = D / 250;
  const h = (sh * Math.PI) / 180;
  user.mesh.visible = true;
  user.mesh.position.set(sx, 0.3, sz);
  user.mesh.rotation.y = -h;
  user.mesh.scale.setScalar(k);
  user.mesh.geometry.setDrawRange(motion.headingKnown ? 0 : user.coneIndexCount, Infinity);

  const width = 1.3 * k;
  const rt = get().route;
  const followRoute =
    dest && rt && !rt.fallback && rt.destId === builtDestId && Array.isArray(rt.points) && rt.points.length > 1;
  if (followRoute) {
    const b = route.built;
    const ratio = b.width ? width / b.width : 0;
    if (b.points !== rt.points || b.origin !== world.origin || ratio < 0.8 || ratio > 1.25) {
      const local = rt.points.map((p) => {
        const q = project(p.lat, p.lng, world.origin);
        return { x: q.x, z: -q.n };
      });
      const r = buildRibbon(local, width);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(r.positions, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(r.uvs, 2));
      g.setIndex(r.indices);
      route.ribbon.geometry.dispose();
      route.ribbon.geometry = g;
      route.built = { points: rt.points, origin: world.origin, width };
    }
    route.tex.repeat.x = 1;
    route.mesh.visible = false;
    route.ribbon.visible = route.ribbon.geometry.index?.count > 0;
  } else {
    route.ribbon.visible = false;
    const span = dest ? Math.hypot(dest.x - sx, dest.z - sz) : 0;
    const len = dest ? span - dest.reach : 0; // stop at the building, not its centre
    if (dest && len > 1) {
      route.mesh.visible = true;
      route.mesh.position.set(sx, 0.2, sz);
      route.mesh.rotation.y = Math.atan2(-(dest.z - sz), dest.x - sx);
      route.mesh.scale.set(len, 1, width);
      route.tex.repeat.x = len / (2.2 * width);
    } else route.mesh.visible = false;
  }

  placeDestLabel(sx, sz);
  updateLabels(sx, sz);
  return moving;
}

// ---------------------------------------------------------------------------
// Render loop (only while screen === 'guide' && view === '3d')
// ---------------------------------------------------------------------------

let lastT = 0;

function frame(now) {
  if (!running) return;
  rafId = requestAnimationFrame(frame);
  const dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 0.016;
  lastT = now;

  const t0 = performance.now(); // CPU time: camera fit + labels + render submit
  const moving = updateCamera(dt);
  if (moving || dirty) {
    ctx.renderer.render(ctx.scene, ctx.camera);
    ctx.labelRenderer.render(ctx.scene, ctx.camera);
    stats.frameMs = performance.now() - t0;
    dirty = false;
    renderCount++;
  }

  fpsCount++;
  if (now - fpsT0 >= 1000) {
    const secs = (now - fpsT0) / 1000;
    stats.fps = Math.round(fpsCount / secs);
    stats.renders = Math.round(renderCount / secs);
    stats.calls = ctx.renderer.info.render.calls;
    stats.triangles = ctx.renderer.info.render.triangles;
    fpsCount = 0;
    renderCount = 0;
    fpsT0 = now;
  }
}

function startLoop() {
  if (running) return;
  running = true;
  lastT = 0;
  fpsT0 = performance.now();
  fpsCount = 0;
  renderCount = 0;
  rafId = requestAnimationFrame(frame);
}

function stopLoop() {
  running = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  stats.fps = 0;
  stats.renders = 0;
}

// Rebuild after a places reload (e.g. data/places.json replaced). Disposes the
// old geometry and materials. Safe to call at any time.
export function rebuild(places) {
  if (!ctx || !THREE) return;
  buildWorld(places);
  syncDestination();
  motion.pending = true;
  dirty = true;
}

// ---------------------------------------------------------------------------
// Init (self-initialising module, decisions.md D1)
// ---------------------------------------------------------------------------

function init() {
  els = {
    viewport: document.getElementById('viewport'),
    map: document.getElementById('map'),
    scene: document.getElementById('scene3d'),
    toggle: document.getElementById('toggle'),
  };
  if (!els.scene) {
    console.warn('[scene3d] #scene3d not found');
    return;
  }
  injectStyle();
  styleContainer();
  renderToggle();

  let lastView = null;
  subscribe((state, patch) => {
    if ('user' in patch) syncUser(state.user);
    if ('destination' in patch) {
      syncDestination();
      if (!Number.isFinite(state.user?.heading)) syncUser(state.user);
    }
    if ('route' in patch) dirty = true;
    if ('current' in patch) {
      labelFocus = null;
      dirty = true;
    }
    if ('view' in patch && state.view !== lastView) {
      lastView = state.view;
      applyView(state.view);
    } else if ('screen' in patch) {
      syncRunning();
      if (ctx && isActive()) resize();
    }
  });

  lastView = get().view;
  applyView(lastView);
  syncUser(get().user);

  // Warm the three.js download in idle time so the first switch is quick.
  const warm = () => loadThree().catch(() => {});
  if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 5000 });
  else setTimeout(warm, 2000);

  Object.defineProperty(window, '__scene3d', { value: stats, configurable: true });
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}
