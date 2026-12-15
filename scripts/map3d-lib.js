// Pure functions that turn Overpass elements (out geom) into data/map3d.json.
// Used by scripts/fetch_map3d.js. No I/O here.

const M_PER_DEG = (6371000 * Math.PI) / 180;
const MIN_FOOTPRINT_M2 = 12;
const r1 = (v) => Math.round(v * 10) / 10;

// Height in metres: height tag, then levels x 3.3 (max 12 levels), then dormitory, then footprint area.
export function buildingHeight(tags = {}, areaM2 = 0) {
  const h = parseFloat(String(tags.height ?? '').replace(',', '.'));
  if (Number.isFinite(h) && h > 0) return h;
  const lv = parseFloat(tags['building:levels']);
  if (Number.isFinite(lv) && lv > 0) return r1(Math.min(lv, 12) * 3.3);
  if (tags.building === 'dormitory') return 16;
  if (areaM2 > 2500) return 12;
  if (areaM2 > 800) return 9;
  if (areaM2 > 200) return 6.5;
  return 4.5;
}

const LANDUSE = {
  grass: 'grass', meadow: 'grass', recreation_ground: 'grass', village_green: 'grass', farmland: 'grass',
  forest: 'wood',
  residential: 'builtup', commercial: 'builtup', retail: 'builtup', industrial: 'builtup',
};
const LEISURE = {
  park: 'park', garden: 'park', playground: 'park',
  pitch: 'pitch', stadium: 'pitch', track: 'pitch',
  swimming_pool: 'water',
};
const NATURAL = { wood: 'wood', scrub: 'wood', grassland: 'grass', water: 'water' };

// Area class from tags, or null when the feature is not drawn as ground cover.
export function areaClass(tags = {}) {
  if (tags.building) return null;
  if (tags.leisure && LEISURE[tags.leisure]) return LEISURE[tags.leisure];
  if (tags.natural && NATURAL[tags.natural]) return NATURAL[tags.natural];
  if (tags.amenity === 'parking') return 'parking';
  if (tags.landuse && LANDUSE[tags.landuse]) return LANDUSE[tags.landuse];
  return null;
}

const HIGHWAY = {
  trunk: 'trunk', trunk_link: 'trunk', primary: 'trunk', primary_link: 'trunk',
  secondary: 'major', secondary_link: 'major', tertiary: 'major', tertiary_link: 'major',
  unclassified: 'road', residential: 'road', living_street: 'road',
  service: 'service', track: 'service',
  footway: 'path', path: 'path', pedestrian: 'path', steps: 'path', cycleway: 'path',
};

// Road class from tags, or null (not a road we draw, or a tunnel).
export function roadClass(tags = {}) {
  if (tags.tunnel === 'yes') return null;
  return HIGHWAY[tags.highway] || null;
}

// [{lat, lon|lng}] -> flat [x,z,...] in metres (x east, z south of origin), rounded to 0.1, ring unclosed.
export function projectRing(latlngs, origin) {
  const cos = Math.cos((origin.lat * Math.PI) / 180);
  const out = [];
  for (const p of latlngs) {
    const lng = p.lon ?? p.lng;
    out.push(r1((lng - origin.lng) * M_PER_DEG * cos), r1(-(p.lat - origin.lat) * M_PER_DEG));
  }
  const n = out.length;
  if (n >= 8 && out[0] === out[n - 2] && out[1] === out[n - 1]) out.length = n - 2;
  return out;
}

// Absolute polygon area in m^2 of a flat [x,z,...] ring.
export function ringArea(flat) {
  let s = 0;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    s += flat[2 * i] * flat[2 * j + 1] - flat[2 * j] * flat[2 * i + 1];
  }
  return Math.abs(s) / 2;
}

// Douglas-Peucker on a closed ring (anchored at vertex 0 and the vertex farthest from it).
export function simplifyRing(flat, tolM) {
  const n = flat.length / 2;
  if (!(tolM > 0) || n <= 3) return flat;
  const px = (i) => flat[2 * i];
  const pz = (i) => flat[2 * i + 1];
  let far = 0;
  let farD = -1;
  for (let i = 1; i < n; i++) {
    const d = (px(i) - px(0)) ** 2 + (pz(i) - pz(0)) ** 2;
    if (d > farD) { farD = d; far = i; }
  }
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[far] = 1;
  const segDist = (i, a, b) => {
    const dx = px(b) - px(a), dz = pz(b) - pz(a);
    const len2 = dx * dx + dz * dz;
    let t = len2 ? ((px(i) - px(a)) * dx + (pz(i) - pz(a)) * dz) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px(i) - (px(a) + t * dx), pz(i) - (pz(a) + t * dz));
  };
  const run = (a, b) => { // indices a..b over the ring (b may wrap to n)
    const stack = [[a, b]];
    while (stack.length) {
      const [s, e] = stack.pop();
      let m = -1, md = tolM;
      for (let i = s + 1; i < e; i++) {
        const d = segDist(i % n, s % n, e % n);
        if (d > md) { md = d; m = i; }
      }
      if (m > -1) { keep[m % n] = 1; stack.push([s, m], [m, e]); }
    }
  };
  run(0, far);
  run(far, n);
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(flat[2 * i], flat[2 * i + 1]);
  return out.length >= 6 ? out : flat;
}

const keyOf = (p) => `${p.lat},${p.lon ?? p.lng}`;

// Join open/closed member ways into closed rings (arrays of {lat,lon}); unclosed leftovers are dropped.
function joinRings(ways) {
  const rings = [];
  const open = [];
  for (const w of ways) {
    if (!w || w.length < 2) continue;
    if (keyOf(w[0]) === keyOf(w[w.length - 1]) && w.length >= 4) rings.push(w);
    else open.push(w.slice());
  }
  while (open.length) {
    let cur = open.pop();
    for (;;) {
      if (cur.length >= 4 && keyOf(cur[0]) === keyOf(cur[cur.length - 1])) { rings.push(cur); break; }
      const end = keyOf(cur[cur.length - 1]);
      const start = keyOf(cur[0]);
      const i = open.findIndex((w) => keyOf(w[0]) === end || keyOf(w[w.length - 1]) === end || keyOf(w[0]) === start || keyOf(w[w.length - 1]) === start);
      if (i < 0) break;
      let w = open.splice(i, 1)[0];
      if (keyOf(w[0]) === end) cur = cur.concat(w.slice(1));
      else if (keyOf(w[w.length - 1]) === end) cur = cur.concat(w.slice(0, -1).reverse());
      else if (keyOf(w[w.length - 1]) === start) cur = w.concat(cur.slice(1));
      else cur = w.slice().reverse().concat(cur.slice(1));
    }
  }
  return rings;
}

const centroidOf = (flat) => {
  const n = flat.length / 2;
  let x = 0, z = 0;
  for (let i = 0; i < n; i++) { x += flat[2 * i]; z += flat[2 * i + 1]; }
  return [x / n, z / n];
};
function pointInRing(x, z, flat) {
  let inside = false;
  const n = flat.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = flat[2 * i], zi = flat[2 * i + 1], xj = flat[2 * j], zj = flat[2 * j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// Polygons ([outerFlat, holesFlat[]]) for a way or relation element.
function polygonsOf(el, origin) {
  const proj = (ring) => projectRing(ring, origin);
  if (el.type === 'way') {
    const g = el.geometry || [];
    if (g.length < 4 || keyOf(g[0]) !== keyOf(g[g.length - 1])) return [];
    return [[proj(g), []]];
  }
  if (el.type !== 'relation') return [];
  const members = (el.members || []).filter((m) => m.type === 'way' && Array.isArray(m.geometry));
  const outers = joinRings(members.filter((m) => m.role !== 'inner').map((m) => m.geometry)).map(proj);
  const inners = joinRings(members.filter((m) => m.role === 'inner').map((m) => m.geometry)).map(proj);
  const polys = outers.filter((o) => o.length >= 6).map((o) => [o, []]);
  for (const inn of inners) {
    if (inn.length < 6) continue;
    const [cx, cz] = centroidOf(inn);
    const host = polys.find(([o]) => pointInRing(cx, cz, o)) || (polys.length === 1 ? polys[0] : null);
    if (host) host[1].push(inn);
  }
  return polys;
}

// elementsByTile: array of Overpass element arrays (one per tile; null = tile missing).
export function buildMap3d(elementsByTile, origin, { simplifyTolM = 0 } = {}) {
  elementsByTile.forEach((t, i) => {
    if (!Array.isArray(t)) throw new Error(`Overpass data for tile ${i} is missing`);
  });
  const seen = new Set();
  const buildings = [];
  const areas = [];
  const roads = [];
  const fin = (ring) => simplifyRing(ring, simplifyTolM);

  for (const tile of elementsByTile) {
    for (const el of tile) {
      if (!el || (el.type !== 'way' && el.type !== 'relation')) continue;
      const id = `${el.type}/${el.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const tags = el.tags || {};
      if (tags.building && tags.building !== 'no') {
        for (const [outer, holes] of polygonsOf(el, origin)) {
          const area = ringArea(outer);
          if (area < MIN_FOOTPRINT_M2) continue;
          buildings.push([buildingHeight(tags, area), tags.name || null, fin(outer), holes.map(fin)]);
        }
        continue;
      }
      if (el.type === 'way' && tags.highway) {
        const cls = roadClass(tags);
        if (!cls || !el.geometry || el.geometry.length < 2) continue;
        const line = [];
        for (const p of el.geometry) line.push(...projectRingPoint(p, origin));
        roads.push([cls, tags.name || null, line]);
        continue;
      }
      const cls = areaClass(tags);
      if (!cls) continue;
      for (const [outer, holes] of polygonsOf(el, origin)) {
        if (outer.length < 6) continue;
        areas.push([cls, fin(outer), holes.map(fin)]);
      }
    }
  }
  return { version: 1, built: new Date().toISOString(), origin: { lat: origin.lat, lng: origin.lng }, buildings, areas, roads };
}

function projectRingPoint(p, origin) {
  const cos = Math.cos((origin.lat * Math.PI) / 180);
  const lng = p.lon ?? p.lng;
  return [r1((lng - origin.lng) * M_PER_DEG * cos), r1(-(p.lat - origin.lat) * M_PER_DEG)];
}

// True when an Overpass JSON body is a full answer: it has an elements array and no
// "runtime error" remark (timeouts and out-of-memory come back as HTTP 200 with a truncated list).
export function isCompleteResponse(json) {
  if (!json || !Array.isArray(json.elements)) return false;
  return !/runtime error/i.test(String(json.remark ?? ''));
}
