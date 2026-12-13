// Pure functions that turn Overpass highway ways + hand overrides into the walking graph.
// Used by scripts/fetch_paths.js. No I/O here.

import { distance, nearestOnSegment, toLocal } from '../src/geo.js';
import { COST } from '../src/route-core.js';

const SNAP_M = 3;       // override snap distance
const JOIN_M = 15;      // island join distance
const PLACE_JOIN_M = 80; // join distance for an island that is some place's nearest path

const BASE = {
  footway: 'footway', path: 'footway', pedestrian: 'footway',
  steps: 'steps',
  living_street: 'minor', service: 'minor', residential: 'minor',
  unclassified: 'track', track: 'track',
  tertiary: 'tertiary', secondary: 'secondary',
};

// Cost class for OSM tags, or null when the way is not walkable.
export function highwayClass(tags = {}) {
  const h = String(tags.highway || '').replace(/_link$/, '');
  const cls = BASE[h];
  if (!cls) return null;
  if (tags.area === 'yes') return null;
  if (tags.foot === 'no') return null;
  const footOk = ['yes', 'designated', 'permissive'].includes(tags.foot);
  if (['private', 'no'].includes(tags.access) && !footOk) return null;
  return cls;
}

const round6 = (x) => Math.round(x * 1e6) / 1e6;
const pt = (n) => ({ lat: n[0], lng: n[1] });

// Overpass elements + overrides GeoJSON (+ optional places, data/places.json) ->
// { nodes: [[lat,lng]], edges: [[a,b,class]] }.
export function buildGraph(elements, overrides, places) {
  const { nodes, edges } = buildGraphStats(elements, overrides, places);
  return { nodes, edges };
}

// Points that stand for a place: its centre and its outline vertices.
const placeProbes = (pl) => [
  { lat: pl.lat, lng: pl.lng },
  ...(Array.isArray(pl.outline) ? pl.outline.map(([lat, lng]) => ({ lat, lng })) : []),
].filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

// Same, plus { dropped, joined } island counts for the CLI report.
export function buildGraphStats(elements, overrides, places = []) {
  const nodes = [];            // [lat, lng] full precision
  const osmIndex = new Map();  // OSM node id -> index
  const edges = new Map();     // "a-b" (a<b) -> { a, b, cls }

  const addNode = (lat, lng) => nodes.push([lat, lng]) - 1;
  const key = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const addEdge = (a, b, cls) => {
    if (a === b) return;
    const k = key(a, b);
    const old = edges.get(k);
    if (!old || COST[cls] < COST[old.cls]) edges.set(k, { a, b, cls });
  };

  // 1. Ways -> nodes and edges.
  for (const el of elements) {
    if (el.type !== 'way' || !Array.isArray(el.nodes) || !Array.isArray(el.geometry)) continue;
    const cls = highwayClass(el.tags);
    if (!cls || el.nodes.length !== el.geometry.length) continue;
    const idx = el.nodes.map((id, i) => {
      if (!osmIndex.has(id)) osmIndex.set(id, addNode(el.geometry[i].lat, el.geometry[i].lon));
      return osmIndex.get(id);
    });
    for (let i = 1; i < idx.length; i++) addEdge(idx[i - 1], idx[i], cls);
  }

  const feats = (overrides?.features || []).filter((f) => f?.geometry?.type === 'LineString' && f.geometry.coordinates.length >= 2);
  const toPts = (f) => f.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));

  // 2. Blocks: drop edges whose both ends lie within SNAP_M of the block line.
  const nearLine = (p, line) => {
    let best = Infinity;
    for (let i = 1; i < line.length; i++) best = Math.min(best, nearestOnSegment(p, line[i - 1], line[i]).distM);
    return best;
  };
  for (const f of feats.filter((x) => x.properties?.action === 'block')) {
    const line = toPts(f);
    for (const [k, e] of [...edges]) {
      if (nearLine(pt(nodes[e.a]), line) <= SNAP_M && nearLine(pt(nodes[e.b]), line) <= SNAP_M) edges.delete(k);
    }
  }

  // 3. Adds.
  const splitEdge = (k, p) => {
    const e = edges.get(k);
    edges.delete(k);
    const n = addNode(p.lat, p.lng);
    addEdge(e.a, n, e.cls);
    addEdge(n, e.b, e.cls);
    return n;
  };
  // Existing node or edge within SNAP_M of p (splitting the edge); else a new node.
  const snapPoint = (p) => {
    let bn = -1, bd = SNAP_M;
    nodes.forEach((n, i) => { const d = distance(p, pt(n)); if (d <= bd) { bd = d; bn = i; } });
    if (bn >= 0) return bn;
    let bk = null, bp = null; bd = SNAP_M;
    for (const [k, e] of edges) {
      const r = nearestOnSegment(p, pt(nodes[e.a]), pt(nodes[e.b]));
      if (r.distM <= bd) { bd = r.distM; bk = k; bp = r.point; }
    }
    return bk ? splitEdge(bk, bp) : addNode(p.lat, p.lng);
  };
  // Proper crossings of segment p->q with existing edges: [{ k, t, point }].
  const crossings = (p, q, skip) => {
    const d = toLocal(q, p);
    const out = [];
    for (const [k, e] of edges) {
      if (skip.has(e.a) || skip.has(e.b)) continue;
      const a = toLocal(pt(nodes[e.a]), p), b = toLocal(pt(nodes[e.b]), p);
      const ex = b.x - a.x, ey = b.y - a.y;
      const den = d.x * ey - d.y * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = (a.x * ey - a.y * ex) / den;
      const u = (a.x * d.y - a.y * d.x) / den;
      if (t > 0 && t < 1 && u > 0 && u < 1) {
        out.push({ k, t, point: { lat: p.lat + (q.lat - p.lat) * t, lng: p.lng + (q.lng - p.lng) * t } });
      }
    }
    return out.sort((x, y) => x.t - y.t);
  };

  for (const f of feats.filter((x) => x.properties?.action === 'add')) {
    const line = toPts(f);
    const kind = COST[f.properties.kind] ? f.properties.kind : 'footway';
    const ids = line.map((p, i) => (i === 0 || i === line.length - 1 ? snapPoint(p) : addNode(p.lat, p.lng)));
    for (let i = 1; i < line.length; i++) {
      const chain = [ids[i - 1]];
      const cr = crossings(line[i - 1], line[i], new Set([ids[i - 1], ids[i]]));
      for (const c of cr) chain.push(splitEdge(c.k, c.point));
      chain.push(ids[i]);
      for (let j = 1; j < chain.length; j++) addEdge(chain[j - 1], chain[j], kind);
    }
  }

  // 4. Components, join near islands (and place-nearest islands within PLACE_JOIN_M), keep the largest.
  const list = [...edges.values()];
  const parent = nodes.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (const e of list) parent[find(e.a)] = find(e.b);
  const used = new Set(list.flatMap((e) => [e.a, e.b]));
  const groups = new Map();
  for (const i of used) { const r = find(i); (groups.get(r) || groups.set(r, []).get(r)).push(i); }
  const comps = [...groups.values()].sort((x, y) => y.length - x.length);
  const out = [...list];
  let dropped = 0, joined = 0;
  if (comps.length) {
    // Islands that are the nearest walkable graph to some place (ruling R18): these may
    // join with a longer connector, so the place does not get a long straight last bit.
    const compOf = new Map();
    comps.forEach((c, ci) => { for (const i of c) compOf.set(i, ci); });
    const placeIslands = new Set();
    for (const pl of Array.isArray(places) ? places : []) {
      let bd = Infinity, bc = -1;
      for (const q of placeProbes(pl)) {
        for (const e of list) {
          const d = nearestOnSegment(q, pt(nodes[e.a]), pt(nodes[e.b])).distM;
          if (d < bd) { bd = d; bc = compOf.get(e.a); }
        }
      }
      if (bc > 0) placeIslands.add(bc);
    }

    const main = [...comps[0]];
    // Nearest node pair between the island and the main graph within maxM, or null.
    const link = (isl, maxM) => {
      let best = maxM + 1e-9, pair = null;
      for (const i of isl) for (const j of main) {
        const d = distance(pt(nodes[i]), pt(nodes[j]));
        if (d < best) { best = d; pair = [i, j]; }
      }
      return pair;
    };
    comps.slice(1).forEach((isl, k) => {
      const pair = link(isl, placeIslands.has(k + 1) ? PLACE_JOIN_M : JOIN_M);
      if (pair) { out.push({ a: pair[0], b: pair[1], cls: 'footway' }); main.push(...isl); joined++; } else dropped++;
    });
    // 5. Reindex the kept nodes.
    const keep = new Set(main);
    const remap = new Map();
    const outNodes = [];
    for (const i of [...keep].sort((a, b) => a - b)) {
      remap.set(i, outNodes.length);
      outNodes.push([round6(nodes[i][0]), round6(nodes[i][1])]);
    }
    return {
      dropped, joined,
      nodes: outNodes,
      edges: out.filter((e) => keep.has(e.a) && keep.has(e.b)).map((e) => [remap.get(e.a), remap.get(e.b), e.cls]),
    };
  }
  return { nodes: [], edges: [], dropped: 0, joined: 0 };
}
