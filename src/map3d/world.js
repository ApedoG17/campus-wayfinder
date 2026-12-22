// World builder for the map-style 3D view: ground, land-use areas, roads and
// buildings from data/map3d.json (or the places.json fallback), merged into a
// handful of meshes. THREE and BufferGeometryUtils are passed in so the
// browser entry can hand over its lazily imported copies; Node tests pass the
// devDependency. No DOM, no state.js.

import { makeProjector } from './camera.js';
import { DETAIL, createTrees, placeTrees, roofGeometry, wallGeometry, windowTexture, insideRing } from './detail.js';
import { MODELS } from './models/index.js';

// Spec §4 colours.
export const STYLE = {
  background: 0xeceef1,
  land: 0xe9ebee,
  grass: 0xcfe8c4,
  park: 0xc3e3b5,
  pitch: 0xb9ddb0,
  wood: 0xb5d6a6,
  water: 0xaad3f7,
  parking: 0xe6e8eb,
  builtup: 0xeceae6,
  road: 0xffffff,
  roadEdge: 0xcfd3d9,
  path: 0xfdfdfd,
  pathEdge: 0xdfe2e6,
  bldTop: 0xf6f7f9,
  bldSide: 0xd8dbe1,
  bldEdge: 0xc3c7cf,
  bldEdgeOpacity: 0.55,
  destTop: 0x8fa5ff,
  destSide: 0x5d78f5,
  route: 0x3b5bfd,
  routeCasing: 0xffffff,
};

// Bottom to top (spec Decision 6).
export const AREA_ORDER = ['builtup', 'parking', 'grass', 'wood', 'park', 'pitch', 'water'];

// Fill widths in metres (spec Decision 7).
export const ROAD_WIDTH = { trunk: 16, major: 12, road: 7, service: 4.5, path: 2.2 };

// Bottom to top: minor roads first so a bigger road's casing crosses the
// smaller one's fill at junctions.
const ROAD_ORDER = ['path', 'service', 'road', 'major', 'trunk'];

const casingWidth = (cls) => ROAD_WIDTH[cls] + (cls === 'path' ? 0.9 : 1.6);

// Small fixed heights above the ground. Everything stays below 0.3 m so an
// overlay drawn at >= 0.3 m sits above it. The flat layers also draw in this
// order via renderOrder without writing depth, so they never z-fight.
export const Y = {
  area: (cls) => 0.02 + Math.max(0, AREA_ORDER.indexOf(cls)) * 0.01,
  roadCasing: (cls) => 0.1 + Math.max(0, ROAD_ORDER.indexOf(cls)) * 0.03,
  roadFill: (cls) => 0.1 + Math.max(0, ROAD_ORDER.indexOf(cls)) * 0.03 + 0.01,
};

const AREA_COLOR = {
  builtup: STYLE.builtup,
  parking: STYLE.parking,
  grass: STYLE.grass,
  wood: STYLE.wood,
  park: STYLE.park,
  pitch: STYLE.pitch,
  water: STYLE.water,
};
const roadColors = (cls) =>
  cls === 'path' ? { casing: STYLE.pathEdge, fill: STYLE.path } : { casing: STYLE.roadEdge, fill: STYLE.road };

const GROUND_SIZE = 8000;
// Work-unit sizes: one unit (a chunk, or one merge) stays well under a
// frame budget on a phone, so the first 3D open never stalls for long.
export const BUILDING_CHUNK = 50;
export const ROAD_CHUNK = 50;
export const AREA_CHUNK = 50;
const EDGE_THRESHOLD_DEG = 30;
const DISC_SEGMENTS = 12;

// ---------------------------------------------------------------------------
// Fallback data from places.json (spec Decision 9).
// ---------------------------------------------------------------------------

const SMALL_AMENITIES = new Set(['eatery', 'bank', 'shop', 'transport', 'gate']);

export function heightFor(category) {
  if (category === 'hall') return 20;
  if (SMALL_AMENITIES.has(category)) return 8;
  return 12;
}

export function worldDataFromPlaces(places, origin) {
  const project = makeProjector(origin);
  const buildings = [];
  for (const p of places || []) {
    let outline = Array.isArray(p.outline) ? p.outline : [];
    if (outline.length > 3) {
      const [a, b] = [outline[0], outline[outline.length - 1]];
      if (a[0] === b[0] && a[1] === b[1]) outline = outline.slice(0, -1);
    }
    if (outline.length < 3) continue;
    const ring = [];
    for (const [lat, lng] of outline) {
      const { x, z } = project(lat, lng);
      ring.push(x, z);
    }
    buildings.push([heightFor(p.category), p.name ?? null, ring, []]);
  }
  return { version: 1, origin, buildings, areas: [], roads: [] };
}

// ---------------------------------------------------------------------------
// Pure helpers.
// ---------------------------------------------------------------------------

function toPoints(flat) {
  const pts = [];
  for (let i = 0; i + 1 < (flat?.length ?? 0); i += 2) pts.push({ x: flat[i], z: flat[i + 1] });
  return pts;
}

// Area-weighted centroid of a ring (vertex mean if degenerate).
function centroidOf(pts) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const cr = pts[j].x * pts[i].z - pts[i].x * pts[j].z;
    a += cr;
    cx += (pts[j].x + pts[i].x) * cr;
    cz += (pts[j].z + pts[i].z) * cr;
  }
  if (Math.abs(a) < 1e-9) {
    const n = pts.length || 1;
    return { x: pts.reduce((s, p) => s + p.x, 0) / n, z: pts.reduce((s, p) => s + p.z, 0) / n };
  }
  return { x: cx / (3 * a), z: cz / (3 * a) };
}

// Where a road needs a round disc: both ends, and interior vertices that turn
// more than DISC_TURN_DEG. Below that the ribbon's shared join vertices keep
// the strip continuous and it narrows by under 2%, so a disc adds nothing.
const DISC_TURN_DEG = 20;
const DISC_TURN_COS = Math.cos((DISC_TURN_DEG * Math.PI) / 180);
function discPoints(pts) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const ax = pts[i].x - pts[i - 1].x, az = pts[i].z - pts[i - 1].z;
    const bx = pts[i + 1].x - pts[i].x, bz = pts[i + 1].z - pts[i].z;
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (!la || !lb || (ax * bx + az * bz) / (la * lb) < DISC_TURN_COS) out.push(pts[i]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function parseBuildings(raw) {
  const out = [];
  for (const b of raw || []) {
    const [h, name, ring, holes] = b;
    const outline = toPoints(ring);
    if (outline.length < 3 || !(h > 0)) continue;
    out.push({
      outline,
      holes: (holes || []).map(toPoints).filter((r) => r.length >= 3),
      h,
      centroid: centroidOf(outline),
      name: name ?? null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// createWorld
// ---------------------------------------------------------------------------

// detail: roofs, windows and trees (D38); without it, plain blocks.
export function createWorld(THREE, BufferGeometryUtils, data, { detail = false } = {}) {
  const { mergeGeometries } = BufferGeometryUtils;
  const group = new THREE.Group();
  group.name = 'world';
  const buildings = parseBuildings(data?.buildings);
  const areas = data?.areas || [];
  const roads = data?.roads || [];

  let shadows = true;
  let edgesVisible = true;
  const flatMeshes = []; // receive only
  let buildingMesh = null;
  let edgesMesh = null;
  let roofMesh = null;
  let trees = null;
  const models = [];
  let clearAlong = null;
  let hidden = [];
  const rGeoms = [];
  const roofAt = new Map(); // building -> [first vertex, count] in the roof mesh

  const lambert = (color, opts = {}) => new THREE.MeshLambertMaterial({ color, ...opts });

  // Flat layers: painted in order (renderOrder) before everything else and
  // without depth writes, so tiny height gaps never z-fight; buildings and the
  // overlay then draw over them with normal depth testing.
  let flatOrder = -1000;
  function addFlat(geometry, color, userData) {
    const mesh = new THREE.Mesh(geometry, lambert(color, { depthWrite: false }));
    mesh.renderOrder = flatOrder++;
    mesh.userData = userData;
    mesh.receiveShadow = shadows;
    mesh.castShadow = false;
    flatMeshes.push(mesh);
    group.add(mesh);
    return mesh;
  }

  // Shape in the x/-z plane, so rotateX(-90°) lands it on x/z with +y up.
  function shapeFrom(outline, holes) {
    const s = new THREE.Shape(outline.map((p) => new THREE.Vector2(p.x, -p.z)));
    for (const h of holes) s.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p.x, -p.z))));
    return s;
  }

  function merge(geoms) {
    if (!geoms.length) return null;
    const m = geoms.length === 1 ? geoms[0] : mergeGeometries(geoms, false);
    if (geoms.length > 1) for (const g of geoms) g.dispose();
    return m;
  }

  function buildGround() {
    const g = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE).rotateX(-Math.PI / 2);
    addFlat(g, detail ? DETAIL.land : STYLE.land, { role: 'ground' });
  }

  const areaGeoms = new Map(); // cls -> [geometry]
  function buildAreaChunk(from) {
    const to = Math.min(areas.length, from + AREA_CHUNK);
    for (let i = from; i < to; i++) {
      const [cls, ring, holes] = areas[i];
      if (!(cls in AREA_COLOR)) continue;
      const outline = toPoints(ring);
      if (outline.length < 3) continue;
      const hs = (holes || []).map(toPoints).filter((r) => r.length >= 3);
      const g = new THREE.ShapeGeometry(shapeFrom(outline, hs)).rotateX(-Math.PI / 2);
      g.deleteAttribute('uv');
      g.translate(0, Y.area(cls), 0);
      if (!areaGeoms.has(cls)) areaGeoms.set(cls, []);
      areaGeoms.get(cls).push(g);
    }
  }

  function finishAreas() {
    for (const cls of AREA_ORDER) {
      const g = merge(areaGeoms.get(cls) || []);
      if (g) addFlat(g, AREA_COLOR[cls], { role: 'area', cls });
    }
  }

  // A flat strip of the given width along a polyline.
  function ribbon(pts, width, y) {
    const pos = [], idx = [], nrm = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let dx = b.x - a.x, dz = b.z - a.z;
      const L = Math.hypot(dx, dz) || 1;
      dx /= L; dz /= L;
      const nx = (-dz * width) / 2, nz = (dx * width) / 2;
      pos.push(pts[i].x + nx, y, pts[i].z + nz, pts[i].x - nx, y, pts[i].z - nz);
      nrm.push(0, 1, 0, 0, 1, 0);
      if (i) {
        const k = (i - 1) * 2;
        idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); // counter-clockwise seen from +y
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setIndex(idx);
    return g;
  }

  // Round joins and caps: one disc per vertex, as a single geometry.
  function discs(pts, r, y) {
    const base = new THREE.CircleGeometry(r, DISC_SEGMENTS).rotateX(-Math.PI / 2);
    const bp = base.getAttribute('position').array;
    const bi = base.getIndex().array;
    const vc = bp.length / 3;
    const pos = new Float32Array(pts.length * bp.length);
    const nrm = new Float32Array(pts.length * bp.length);
    const idx = [];
    pts.forEach((p, k) => {
      const o = k * bp.length;
      for (let i = 0; i < vc; i++) {
        pos[o + i * 3] = bp[i * 3] + p.x;
        pos[o + i * 3 + 1] = y;
        pos[o + i * 3 + 2] = bp[i * 3 + 2] + p.z;
        nrm[o + i * 3 + 1] = 1;
      }
      for (const i of bi) idx.push(i + k * vc);
    });
    base.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setIndex(idx);
    return g;
  }

  const layers = new Map(); // road cls -> { casing: [], fill: [] }

  function buildRoadChunk(from) {
    const to = Math.min(roads.length, from + ROAD_CHUNK);
    for (let i = from; i < to; i++) {
      const [cls, , line] = roads[i];
      if (!(cls in ROAD_WIDTH)) continue;
      const pts = toPoints(line);
      if (pts.length < 2) continue;
      if (!layers.has(cls)) layers.set(cls, { casing: [], fill: [] });
      const L = layers.get(cls);
      const cw = casingWidth(cls), fw = ROAD_WIDTH[cls];
      const dp = discPoints(pts);
      L.casing.push(ribbon(pts, cw, Y.roadCasing(cls)), discs(dp, cw / 2, Y.roadCasing(cls)));
      L.fill.push(ribbon(pts, fw, Y.roadFill(cls)), discs(dp, fw / 2, Y.roadFill(cls)));
    }
  }

  // One merge per unit, in ROAD_ORDER (addFlat's renderOrder follows the
  // call order): each class's casing, then its fill.
  function finishRoadPart(cls, part) {
    const L = layers.get(cls);
    if (!L) return;
    const col = roadColors(cls);
    addFlat(merge(L[part]), col[part], { role: 'road', cls, part });
  }

  const top = new THREE.Color(STYLE.bldTop);
  const side = new THREE.Color(STYLE.bldSide);
  const bGeoms = [];
  const eGeoms = [];

  // Buildings made by hand stand in for the ones worked out by rule (D39).
  const modelled = new Map(); // building index -> model
  if (detail && data?.origin) {
    const project = makeProjector(data.origin);
    for (const m of MODELS) {
      const find = ({ lat, lng }) => { const p = project(lat, lng); return buildings.findIndex((b) => insideRing(p.x, p.z, b.outline)); };
      const i = find(m.at);
      if (i < 0) continue;
      modelled.set(i, m);
      buildings[i].h = m.height; // name pins stand on top of it
      for (const j of (m.also || []).map(find)) if (j >= 0) modelled.set(j, m);
    }
  }
  const made = new Set(modelled.values()); // one that covers several footprints is still built once
  function buildModels() {
    for (const m of made) {
      const g = m.build(THREE);
      g.traverse((o) => { if (o.isMesh && !o.material.transparent) o.castShadow = o.receiveShadow = shadows; });
      group.add(g);
      models.push(g);
    }
  }

  // Walls with windows, and a roof (or a flat top where the shape has none).
  const roofColor = new THREE.Color();
  let roofVerts = 0;
  function buildDetailChunk(from) {
    const to = Math.min(buildings.length, from + BUILDING_CHUNK);
    for (let i = from; i < to; i++) {
      const b = buildings[i];
      if (modelled.has(i)) continue;
      bGeoms.push(wallGeometry(THREE, b));
      const shade = 0.92 + ((i * 37) % 17) / 100; // neighbours aren't all one red
      let g = roofGeometry(THREE, b, roofColor.setHex(DETAIL.roof).multiplyScalar(shade));
      if (!g) {
        const flat = new THREE.ShapeGeometry(shapeFrom(b.outline, b.holes));
        g = flat.toNonIndexed().rotateX(-Math.PI / 2).translate(0, b.h, 0);
        flat.dispose();
        g.deleteAttribute('uv');
        roofColor.setHex(DETAIL.flatRoof);
        const n = g.getAttribute('position').count;
        g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, k) => [roofColor.r, roofColor.g, roofColor.b][k % 3]), 3));
      }
      const count = g.getAttribute('position').count;
      roofAt.set(i, [roofVerts, count]);
      roofVerts += count;
      rGeoms.push(g);
    }
  }

  function finishRoofs() {
    const g = merge(rGeoms.splice(0));
    if (!g) return;
    roofMesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
    roofMesh.userData = { role: 'roofs' };
    roofMesh.castShadow = shadows;
    roofMesh.receiveShadow = shadows;
    group.add(roofMesh);
    const h = hidden;
    hidden = [];
    hideRoofs(h);
  }

  function buildTrees() {
    const list = placeTrees({ buildings, areas, roads, roadWidth: ROAD_WIDTH, keepClear: [...made].flatMap((m) => m.keepClear) });
    for (const m of made) for (const [x, z, r, h] of m.trees || []) list.push({ x, z, r, h, tint: 0.4 });
    if (!list.length) return;
    trees = createTrees(THREE, list);
    trees.setShadows(shadows);
    trees.group.visible = edgesVisible;
    trees.clear(clearAlong);
    group.add(trees.group);
  }

  // The destination has its own blue roof (overlay.js), so its red one steps aside.
  function hideRoofs(indices) {
    if (roofMesh) {
      const pos = roofMesh.geometry.getAttribute('position');
      const move = (i, dy) => {
        const [from, n] = roofAt.get(i) || [0, 0];
        for (let v = from; v < from + n; v++) pos.setY(v, pos.getY(v) + dy);
      };
      for (const i of hidden) move(i, 500);
      for (const i of indices) move(i, -500);
      if (hidden.length || indices.length) pos.needsUpdate = true;
    }
    hidden = [...indices];
  }

  // Hides the trees standing over a route ([{ x, z }, ...]; null shows them all again).
  function clearTrees(points) {
    clearAlong = points;
    if (trees) trees.clear(points);
  }

  function buildChunk(from) {
    const to = Math.min(buildings.length, from + BUILDING_CHUNK);
    for (let i = from; i < to; i++) {
      const b = buildings[i];
      const g = new THREE.ExtrudeGeometry(shapeFrom(b.outline, b.holes), { depth: b.h, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      g.deleteAttribute('uv');
      g.clearGroups();
      const nrm = g.getAttribute('normal');
      const cols = new Float32Array(nrm.count * 3);
      for (let v = 0; v < nrm.count; v++) {
        const c = nrm.getY(v) > 0.5 ? top : side;
        cols[v * 3] = c.r; cols[v * 3 + 1] = c.g; cols[v * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      bGeoms.push(g);
      eGeoms.push(new THREE.EdgesGeometry(g, EDGE_THRESHOLD_DEG));
    }
  }

  // Two units: the building merge, then the edge merge.
  function finishBuildings() {
    const g = merge(bGeoms.splice(0));
    if (!g) {
      eGeoms.splice(0).forEach((x) => x.dispose());
      return;
    }
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    if (detail) {
      mat.map = mat.emissiveMap = windowTexture(THREE);
      mat.emissive.setHex(DETAIL.wall).multiplyScalar(0.3); // white walls stay light in the shade
    }
    buildingMesh = new THREE.Mesh(g, mat);
    buildingMesh.userData = { role: 'buildings' };
    buildingMesh.castShadow = shadows;
    buildingMesh.receiveShadow = shadows;
    group.add(buildingMesh);
  }

  function finishEdges() {
    const e = merge(eGeoms.splice(0));
    if (!e) return;
    edgesMesh = new THREE.LineSegments(
      e,
      new THREE.LineBasicMaterial({ color: STYLE.bldEdge, transparent: true, opacity: STYLE.bldEdgeOpacity }),
    );
    edgesMesh.userData = { role: 'edges' };
    edgesMesh.visible = edgesVisible;
    group.add(edgesMesh);
  }

  // Work queue: ground; areas, roads and buildings each in chunks, then their
  // merges (roads one class layer per unit, buildings then edges).
  const queue = [buildGround];
  for (let i = 0; i < areas.length; i += AREA_CHUNK) queue.push(() => buildAreaChunk(i));
  queue.push(finishAreas);
  for (let i = 0; i < roads.length; i += ROAD_CHUNK) queue.push(() => buildRoadChunk(i));
  for (const cls of ROAD_ORDER) for (const part of ['casing', 'fill']) queue.push(() => finishRoadPart(cls, part));
  for (let i = 0; i < buildings.length; i += BUILDING_CHUNK) queue.push(() => (detail ? buildDetailChunk : buildChunk)(i));
  queue.push(finishBuildings, ...(detail ? [finishRoofs, buildModels, buildTrees] : [finishEdges]));

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  // Runs at least one unit of work, then more while within budget.
  function step(budgetMs = 8) {
    const t0 = now();
    while (queue.length) {
      queue.shift()();
      if (now() - t0 >= budgetMs) break;
    }
    return queue.length === 0;
  }

  function setShadows(on) {
    shadows = !!on;
    for (const m of flatMeshes) m.receiveShadow = shadows;
    if (buildingMesh) {
      buildingMesh.castShadow = shadows;
      buildingMesh.receiveShadow = shadows;
    }
    if (roofMesh) roofMesh.castShadow = roofMesh.receiveShadow = shadows;
    if (trees) trees.setShadows(shadows);
    for (const g of models) g.traverse((o) => { if (o.isMesh && !o.material.transparent) o.castShadow = o.receiveShadow = shadows; });
  }

  // The last thing to go on a slow phone: building edges, or the trees.
  function setEdgesVisible(on) {
    edgesVisible = !!on;
    if (trees) trees.group.visible = edgesVisible;
    if (edgesMesh) edgesMesh.visible = edgesVisible;
  }

  return { group, step, buildings, setEdgesVisible, setShadows, hideRoofs, clearTrees, isModelled: (i) => modelled.has(i) };
}
