// Overlay for the 3D view: the route ribbon, the user marker and the
// destination highlight. Takes THREE and BufferGeometryUtils as parameters
// (the browser entry passes its lazily imported copies); no DOM, no state.js.
// Reads only the shapes of state.route / places.json / world buildings.
//
// World axes: x = metres east, z = metres south (north is -z), y = up.
// Rebuilds happen only on change: route identity, destId, width band, or a
// new `rest` from setProgressRest (the caller throttles that to 1 s).
// Without a real route (none yet, a fallback, or one for another place) the
// line is, as on the Map, a dashed straight line from you to the destination,
// moved by setStraight (the caller throttles that too).

import { roofGeometry } from './detail.js';

const RAD = Math.PI / 180;

export const STYLE = {
  route: 0x3b5bfd, // ui-spec --accent
  casing: 0xffffff,
  destTop: 0x8fa5ff,
  destSide: 0x5d78f5,
  user: 0x3b5bfd,
  userRing: 0xffffff,
  fillW: 4.6, // metres, band 1
  casingW: 7,
  dashM: 6,
  gapM: 6,
  lastBitDashM: 40, // last bit dashed when longer than this
  bandDist: 700, // camera distance beyond which band 2 (double width)
  destMinH: 14,
  destBandW: 9, // metres; half of it shows outside the walls
  markerDist: 560, // camera distance (m) at which the marker has its spec size (the approved test's)
  // Flat layers: depthWrite off, drawn after world.js's flat layers in this
  // order (depthTest stays on so buildings still hide them, except the
  // user ring and dot).
  order: { casing: 10, fill: 11, halo: 12, cone: 13, ring: 14, dot: 15 },
  // Heights: above areas and roads (world.js), small and fixed.
  casingY: 0.3,
  fillY: 0.32,
  haloY: 0.4,
  coneY: 0.42,
  ringY: 0.44,
  dotY: 0.46,
  haloR: 16,
  haloOpacity: 0.16,
  coneR: 30,
  coneSpread: 0.9, // radians
  coneOpacity: 0.22,
  ringR: 5.6,
  dotR: 4.2,
};

// ---------- pure helpers ----------

const dist2 = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);

function pointInRing(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) c = !c;
  }
  return c;
}

function footprintContains(b, p) {
  if (!b.outline || b.outline.length < 3 || !pointInRing(p, b.outline)) return false;
  for (const h of b.holes || []) if (h.length >= 3 && pointInRing(p, h)) return false;
  return true;
}

// Decision 1: buildings whose centroid lies inside the place outline, or whose
// footprint contains the place centroid. Empty outline: only the second rule.
export function buildingsInPlace(buildings, placeLocal) {
  const outline = placeLocal.outline || [];
  const c = placeLocal.centroid;
  const out = [];
  buildings.forEach((b, i) => {
    const inOutline = outline.length >= 3 && b.centroid && pointInRing(b.centroid, outline);
    if (inOutline || (c && footprintContains(b, c))) out.push(i);
  });
  return out;
}

export function routeStyle(route, destId) {
  if (!route || route.destId !== destId || !route.points || route.points.length < 2) return null;
  return route.fallback ? 'fallback' : 'solid';
}

const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
const same = (a, b) => a.x === b.x && a.z === b.z;

// The last `lastBitM` metres become dashed when lastBitM > 40.
export function splitLastBit(points, lastBitM) {
  if (!(lastBitM > STYLE.lastBitDashM) || points.length < 2) return { solid: points.slice(), dashed: [] };
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist2(points[i - 1], points[i]);
  const cut = total - lastBitM;
  if (cut <= 0) return { solid: [], dashed: points.slice() };
  let acc = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const d = dist2(points[i], points[i + 1]);
    if (acc + d >= cut) {
      const q = d > 0 ? lerp(points[i], points[i + 1], (cut - acc) / d) : { ...points[i] };
      const solid = points.slice(0, i + 1);
      if (!same(solid[solid.length - 1], q)) solid.push(q);
      const dashed = [q];
      for (const p of points.slice(i + 1)) if (!same(dashed[dashed.length - 1], p)) dashed.push(p);
      return { solid, dashed };
    }
    acc += d;
  }
  return { solid: points.slice(), dashed: [] };
}

export function widthBand(dist) {
  return dist > STYLE.bandDist ? 2 : 1;
}

// Marker scales for a camera distance. Ring and dot keep the size they have
// at STYLE.markerDist on screen at any zoom; the halo and cone shrink with
// them when zoomed in but never grow past their spec size in metres, so
// zoomed out they don't cover the buildings around you.
export function markerScales(dist) {
  const dot = dist / STYLE.markerDist;
  return { dot, halo: Math.min(dot, 1) };
}

// Sub-polyline between distances `from` and `to` along `points`.
function slice(points, cum, from, to) {
  const at = (s) => {
    let i = 1;
    while (i < points.length - 1 && cum[i] < s) i++;
    const d = cum[i] - cum[i - 1];
    return d > 0 ? lerp(points[i - 1], points[i], (s - cum[i - 1]) / d) : { ...points[i] };
  };
  const out = [at(from)];
  for (let i = 1; i < points.length - 1; i++) if (cum[i] > from && cum[i] < to) out.push(points[i]);
  out.push(at(to));
  return out;
}

// Dash pieces (dash on, gap off) along a polyline.
export function dashPieces(points, dash = STYLE.dashM, gap = STYLE.gapM) {
  if (points.length < 2) return [];
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + dist2(points[i - 1], points[i]));
  const total = cum[cum.length - 1];
  const pieces = [];
  for (let s = 0; s < total; s += dash + gap) pieces.push(slice(points, cum, s, Math.min(s + dash, total)));
  return pieces;
}

// ---------- geometry ----------

// Accumulates flat quads and discs at height y; position-only, indexed.
function flatBuilder() {
  const pos = [];
  const idx = [];
  const quad = (a, b, w, y) => {
    const d = dist2(a, b);
    if (d === 0) return;
    const nx = (-(b.z - a.z) / d) * (w / 2);
    const nz = ((b.x - a.x) / d) * (w / 2);
    const k = pos.length / 3;
    pos.push(a.x + nx, y, a.z + nz, a.x - nx, y, a.z - nz, b.x - nx, y, b.z - nz, b.x + nx, y, b.z + nz);
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  const disc = (c, r, y, seg = 16) => {
    const k = pos.length / 3;
    pos.push(c.x, y, c.z);
    for (let i = 0; i < seg; i++) {
      const t = (i / seg) * Math.PI * 2;
      pos.push(c.x + Math.cos(t) * r, y, c.z + Math.sin(t) * r);
    }
    for (let i = 0; i < seg; i++) idx.push(k, k + 1 + i, k + 1 + ((i + 1) % seg));
  };
  // Solid line: round caps and joins (a disc at every vertex).
  const solid = (pts, w, y) => {
    if (pts.length < 2) return;
    for (let i = 1; i < pts.length; i++) quad(pts[i - 1], pts[i], w, y);
    for (const p of pts) disc(p, w / 2, y);
  };
  // Dashed line: square dash ends, discs only at bends inside a dash.
  const dashed = (pts, w, y) => {
    for (const piece of dashPieces(pts)) {
      for (let i = 1; i < piece.length; i++) quad(piece[i - 1], piece[i], w, y);
      for (let i = 1; i < piece.length - 1; i++) disc(piece[i], w / 2, y);
    }
  };
  return { solid, dashed, empty: () => idx.length === 0, pos, idx };
}

function toGeometry(THREE, b) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setIndex(b.idx);
  return g;
}

function dedupeRing(ring) {
  const out = [];
  for (const p of ring) if (!out.length || !same(out[out.length - 1], p)) out.push(p);
  if (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  return out;
}

// Extruded footprint, vertex-coloured: tops destTop, walls destSide.
function extrude(THREE, outline, holes, h) {
  const ring = dedupeRing(outline);
  if (ring.length < 3) return null;
  // Shape space (x, y) = (x, -z); rotateX(-90°) maps it back to world (x, z).
  const shape = new THREE.Shape(ring.map((p) => new THREE.Vector2(p.x, -p.z)));
  for (const hole of holes || []) {
    const hr = dedupeRing(hole);
    if (hr.length >= 3) shape.holes.push(new THREE.Path(hr.map((p) => new THREE.Vector2(p.x, -p.z))));
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2);
  g.deleteAttribute('uv');
  g.clearGroups();
  const top = new THREE.Color(STYLE.destTop);
  const side = new THREE.Color(STYLE.destSide);
  const nrm = g.getAttribute('normal');
  const cols = new Float32Array(nrm.count * 3);
  for (let i = 0; i < nrm.count; i++) {
    const c = nrm.getY(i) > 0.5 ? top : side;
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

function clear(group) {
  for (const child of group.children.slice()) {
    group.remove(child);
    child.geometry?.dispose();
  }
}

// ---------- overlay ----------

export function createOverlay(THREE, BufferGeometryUtils, project) {
  const group = new THREE.Group();
  group.name = 'overlay';

  const routeGroup = new THREE.Group();
  routeGroup.name = 'route';
  const destGroup = new THREE.Group();
  destGroup.name = 'destination';
  const user = new THREE.Group();
  user.name = 'user';
  user.visible = false;
  group.add(destGroup, routeGroup, user);

  const flat = (opts) => new THREE.MeshBasicMaterial({ depthWrite: false, depthTest: true, ...opts });
  const casingMat = flat({ color: STYLE.casing, side: THREE.DoubleSide });
  const fillMat = flat({ color: STYLE.route, side: THREE.DoubleSide });
  const destMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    // Win depth ties with the same building in the world mesh.
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  // --- user marker ---
  const flatDisc = (r, seg, start, len) =>
    new THREE.CircleGeometry(r, seg, start, len).rotateX(-Math.PI / 2);
  const userPart = (name, geo, mat, y) => {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.position.y = y;
    m.renderOrder = STYLE.order[name];
    user.add(m);
    return m;
  };
  const tint = (opacity) => flat({ color: STYLE.user, transparent: true, opacity });
  const tint1 = (color) => flat({ color, transparent: true, opacity: 1, depthTest: false });
  userPart('halo', flatDisc(STYLE.haloR, 40), tint(STYLE.haloOpacity), STYLE.haloY);
  // CircleGeometry angle 90° points north (-z) after rotateX(-90°).
  const cone = userPart(
    'cone',
    flatDisc(STYLE.coneR, 24, Math.PI / 2 - STYLE.coneSpread / 2, STYLE.coneSpread),
    tint(STYLE.coneOpacity),
    STYLE.coneY,
  );
  // Ring and dot are opaque but flagged transparent: three draws the opaque
  // pass before the transparent one regardless of renderOrder, so only this
  // puts them (14, 15) above the transparent halo and cone (12, 13). They
  // also skip the depth test, so a building between the camera and you never
  // hides where you are (as on Google Maps).
  userPart('ring', flatDisc(STYLE.ringR, 32), tint1(STYLE.userRing), STYLE.ringY);
  userPart('dot', flatDisc(STYLE.dotR, 32), tint1(STYLE.user), STYLE.dotY);

  function setUser(u) {
    if (!u || !Number.isFinite(u.lat) || !Number.isFinite(u.lng)) {
      user.visible = false;
      return;
    }
    const p = project(u.lat, u.lng);
    user.position.set(p.x, 0, p.z);
    user.visible = true;
    if (Number.isFinite(u.heading)) {
      cone.visible = true;
      cone.rotation.y = -u.heading * RAD; // clockwise from north
    } else {
      cone.visible = false;
    }
  }

  // --- route ---
  const cur = { route: null, destId: undefined, style: null, rest: null, band: 1, straight: null };
  const isSolid = () => cur.style === 'solid';

  function rebuildRoute() {
    clear(routeGroup);
    let src;
    if (isSolid()) src = cur.rest || cur.route.points;
    else if (cur.straight) src = cur.straight;
    else return;
    const pts = src.map((p) => project(p.lat, p.lng));
    if (pts.length < 2) return;
    const { solid, dashed } = isSolid() ? splitLastBit(pts, cur.route.lastBitM) : { solid: [], dashed: pts };
    const k = cur.band;
    const casing = flatBuilder();
    const fill = flatBuilder();
    casing.solid(solid, STYLE.casingW * k, STYLE.casingY);
    casing.dashed(dashed, STYLE.casingW * k, STYLE.casingY);
    fill.solid(solid, STYLE.fillW * k, STYLE.fillY);
    fill.dashed(dashed, STYLE.fillW * k, STYLE.fillY);
    if (fill.empty()) return;
    const cm = new THREE.Mesh(toGeometry(THREE, casing), casingMat);
    cm.name = 'route-casing';
    cm.renderOrder = STYLE.order.casing;
    const fm = new THREE.Mesh(toGeometry(THREE, fill), fillMat);
    fm.name = 'route-fill';
    fm.renderOrder = STYLE.order.fill;
    routeGroup.add(cm, fm);
  }

  function setRoute(route, destId) {
    if (route === cur.route && destId === cur.destId) return;
    cur.route = route;
    cur.destId = destId;
    cur.style = routeStyle(route, destId);
    const rest = route?.progress?.rest;
    cur.rest = Array.isArray(rest) && rest.length ? rest : null;
    rebuildRoute();
  }

  function setProgressRest(rest) {
    const next = Array.isArray(rest) ? rest : null;
    if (next === cur.rest) return;
    cur.rest = next;
    if (isSolid()) rebuildRoute();
  }

  // The straight line's ends ({lat, lng} each); either missing -> none.
  // Drawn only while there is no real route for the destination.
  function setStraight(from, to) {
    const ok = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
    const next = ok(from) && ok(to) ? [{ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng }] : null;
    const prev = cur.straight;
    const same2 = (a, b) => a.lat === b.lat && a.lng === b.lng;
    if (next === prev || (next && prev && same2(next[0], prev[0]) && same2(next[1], prev[1]))) return;
    cur.straight = next;
    if (!isSolid()) rebuildRoute();
  }

  function setBand(band) {
    const b = band === 2 ? 2 : 1;
    if (b === cur.band) return;
    cur.band = b;
    if (isSolid() || cur.straight) rebuildRoute();
  }

  // --- destination ---
  // Returns the indices of the buildings it covers. roofs: give them a roof too (D38).
  // One made by hand (isModelled) isn't covered up: it gets a blue band on the ground round it.
  function setDestination(place, worldBuildings, { roofs = false, isModelled = () => false } = {}) {
    clear(destGroup);
    if (!place) return [];
    const outline = (place.outline || []).map(([la, ln]) => project(la, ln));
    let centroid = null;
    if (Number.isFinite(place.lat) && Number.isFinite(place.lng)) centroid = project(place.lat, place.lng);
    else if (outline.length) {
      centroid = {
        x: outline.reduce((s, p) => s + p.x, 0) / outline.length,
        z: outline.reduce((s, p) => s + p.z, 0) / outline.length,
      };
    }
    const buildings = worldBuildings || [];
    const found = buildingsInPlace(buildings, { outline, centroid });
    const band = flatBuilder();
    for (const i of found) {
      if (!isModelled(i)) continue;
      const o = buildings[i].outline;
      band.solid([...o, o[0]], STYLE.destBandW, STYLE.fillY - 0.01);
    }
    if (!band.empty()) {
      const ring = new THREE.Mesh(toGeometry(THREE, band), fillMat);
      ring.name = 'destination-band';
      ring.renderOrder = STYLE.order.casing - 1;
      destGroup.add(ring);
    }
    const geos = found
      .filter((i) => !isModelled(i))
      .map((i) => ({ ...buildings[i], h: Math.max(buildings[i].h || 0, STYLE.destMinH) }))
      .flatMap((b) => [extrude(THREE, b.outline, b.holes, b.h), roofs ? roofGeometry(THREE, b, new THREE.Color(STYLE.destTop)) : null])
      .filter(Boolean);
    if (!geos.length && band.empty() && outline.length >= 3) {
      const g = extrude(THREE, outline, [], STYLE.destMinH);
      if (g) geos.push(g);
    }
    if (!geos.length) return found;
    const geo = geos.length === 1 ? geos[0] : BufferGeometryUtils.mergeGeometries(geos);
    if (geos.length > 1) for (const g of geos) g.dispose();
    const mesh = new THREE.Mesh(geo, destMat);
    mesh.name = 'destination-highlight';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    destGroup.add(mesh);
    return found;
  }

  // Scale the marker parts on the ground for a camera distance (markerScales).
  const parts = ['halo', 'cone', 'ring', 'dot'].map((n) => user.getObjectByName(n));
  function setMarkerScale(dist) {
    const k = markerScales(dist);
    for (const m of parts) {
      const s = m.name === 'ring' || m.name === 'dot' ? k.dot : k.halo;
      m.scale.set(s, 1, s);
    }
  }

  return { group, setRoute, setProgressRest, setStraight, setUser, setDestination, setBand, setMarkerScale };
}
