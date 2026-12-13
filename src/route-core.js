// Pure routing logic for walking routes. Must stay DOM-free (imported by Node tests and scripts/).
import { distance, nearestOnSegment } from './geo.js';

// Cost multiplier per metre, by path class.
export const COST = { footway: 1, steps: 1.2, minor: 1.15, track: 1.2, tertiary: 1.4, secondary: 1.6 };

// Farther than this from any path, the route is a straight line.
export const SNAP_MAX_M = 150;

const CELL_M = 50; // spatial grid cell size
const DUP_M = 0.5; // consecutive points closer than this are merged

// Douglas–Peucker simplification. Stub until Task 4: returns the points unchanged.
export function simplify(points, tolM = 8) { // eslint-disable-line no-unused-vars
  return points;
}

// Moves derived from the simplified route. Stub until Task 4.
export function legsOf(simplified, firstBitM) { // eslint-disable-line no-unused-vars
  return [];
}

// Build the in-memory graph from data/paths.json.
export function loadGraphData(json) {
  const nodes = json.nodes.map(([lat, lng]) => ({ lat, lng }));
  const adj = nodes.map(() => []);
  const edges = json.edges.map(([a, b, cls], i) => {
    const lenM = distance(nodes[a], nodes[b]);
    adj[a].push({ to: b, edge: i });
    adj[b].push({ to: a, edge: i });
    return { a, b, lenM, cost: lenM * (COST[cls] ?? 1) };
  });
  return { nodes, adj, edges, grid: buildGrid(nodes, edges) };
}

// Edges bucketed into ~CELL_M cells by their bounding box.
function buildGrid(nodes, edges) {
  const lat0 = nodes.length ? nodes.reduce((s, n) => s + n.lat, 0) / nodes.length : 0;
  const dLat = CELL_M / 110540;
  const dLng = CELL_M / (111320 * Math.cos((lat0 * Math.PI) / 180));
  const cells = new Map();
  let minI = Infinity, maxI = -Infinity, minJ = Infinity, maxJ = -Infinity;
  const bbox = { s: Infinity, n: -Infinity, w: Infinity, e: -Infinity };
  for (const nd of nodes) {
    bbox.s = Math.min(bbox.s, nd.lat); bbox.n = Math.max(bbox.n, nd.lat);
    bbox.w = Math.min(bbox.w, nd.lng); bbox.e = Math.max(bbox.e, nd.lng);
  }
  edges.forEach((e, k) => {
    const A = nodes[e.a], B = nodes[e.b];
    const i0 = Math.floor(Math.min(A.lat, B.lat) / dLat), i1 = Math.floor(Math.max(A.lat, B.lat) / dLat);
    const j0 = Math.floor(Math.min(A.lng, B.lng) / dLng), j1 = Math.floor(Math.max(A.lng, B.lng) / dLng);
    minI = Math.min(minI, i0); maxI = Math.max(maxI, i1);
    minJ = Math.min(minJ, j0); maxJ = Math.max(maxJ, j1);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const key = i + ',' + j;
        let list = cells.get(key);
        if (!list) cells.set(key, (list = []));
        list.push(k);
      }
    }
  });
  return { dLat, dLng, cells, minI, maxI, minJ, maxJ, bbox };
}

// Nearest point on any edge to p: { edge, t, point, distM }, or null for an empty graph.
// Walks the perimeters of grid rings outward from p, clamped to the grid extent and
// starting at the first ring that touches it, so the work is bounded by the grid size
// however far away p is. Stops once no unvisited cell can hold anything closer.
export function snapToGraph(graph, p) {
  const { dLat, dLng, cells, minI, maxI, minJ, maxJ } = graph.grid;
  if (!cells.size) return null;
  const ci = Math.floor(p.lat / dLat), cj = Math.floor(p.lng / dLng);
  const r0 = Math.max(0, minI - ci, ci - maxI, minJ - cj, cj - maxJ);
  const maxRing = Math.max(ci - minI, maxI - ci, cj - minJ, maxJ - cj);
  const seen = new Set();
  let best = null;
  const visit = (i, j) => {
    const list = cells.get(i + ',' + j);
    if (!list) return;
    for (const k of list) {
      if (seen.has(k)) continue;
      seen.add(k);
      const e = graph.edges[k];
      const s = nearestOnSegment(p, graph.nodes[e.a], graph.nodes[e.b]);
      if (!best || s.distM < best.distM) best = { edge: k, t: s.t, point: s.point, distM: s.distM };
    }
  };
  for (let r = r0; r <= maxRing; r++) {
    const jLo = Math.max(cj - r, minJ), jHi = Math.min(cj + r, maxJ);
    const iLo = Math.max(ci - r + 1, minI), iHi = Math.min(ci + r - 1, maxI);
    for (const i of r === 0 ? [ci] : [ci - r, ci + r]) {
      if (i < minI || i > maxI) continue;
      for (let j = jLo; j <= jHi; j++) visit(i, j); // top and bottom rows
    }
    if (r > 0) {
      for (const j of [cj - r, cj + r]) {
        if (j < minJ || j > maxJ) continue;
        for (let i = iLo; i <= iHi; i++) visit(i, j); // side columns, corners done
      }
    }
    // Cells beyond ring r are at least r * CELL_M away.
    if (best && best.distM <= r * CELL_M) break;
  }
  return best;
}

// Metres from p to the bounding box of the graph's nodes (0 inside).
function outsideGraphM(graph, p) {
  const { s, n, w, e } = graph.grid.bbox;
  const dy = Math.max(0, s - p.lat, p.lat - n) * 110540;
  const dx = Math.max(0, w - p.lng, p.lng - e) * 111320 * Math.cos((p.lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

// Point on the place's outline nearest p; its centroid when it has no outline.
function nearestOnPlace(p, place) {
  const outline = place.outline;
  if (!outline || outline.length < 3) return { lat: place.lat, lng: place.lng };
  let best = null;
  for (let i = 0; i < outline.length; i++) {
    const [la, ga] = outline[i];
    const [lb, gb] = outline[(i + 1) % outline.length];
    const s = nearestOnSegment(p, { lat: la, lng: ga }, { lat: lb, lng: gb });
    if (!best || s.distM < best.distM) best = s;
  }
  return best.point;
}

function pathLength(points) {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += distance(points[i - 1], points[i]);
  return m;
}

function makeRoute(points, fallback, firstBitM) {
  const simplified = simplify(points, 8);
  return {
    points,
    lengthM: pathLength(points),
    simplified,
    legs: legsOf(simplified, firstBitM),
    fallback,
    firstBitM,
  };
}

const validPoint = (p) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

// Straight line from the student to the nearest point of the place (centroid if no outline).
// Returns null when from or place is missing or has no finite lat/lng.
export function straightRoute(from, place) {
  if (!validPoint(from) || !validPoint(place)) return null;
  const to = nearestOnPlace(from, place);
  return makeRoute([{ lat: from.lat, lng: from.lng }, to], true, 0);
}

// Walking route from `from` to `place` over the path graph. Never throws:
// falls back to straightRoute when there is no graph, no path, or the student is
// more than SNAP_MAX_M from the graph. A far destination just gets a long last bit.
// Returns null (the only non-Route result) when from or place is invalid.
export function findRoute(graph, from, place) {
  if (!validPoint(from) || !validPoint(place)) return null;
  try {
    if (!graph || !graph.nodes || !graph.nodes.length) return straightRoute(from, place);
    // Off campus: skip snapping entirely.
    if (outsideGraphM(graph, from) > SNAP_MAX_M) return straightRoute(from, place);
    const start = snapToGraph(graph, from);
    if (!start || start.distM > SNAP_MAX_M) return straightRoute(from, place);
    const target = nearestOnPlace(from, place);
    const end = snapToGraph(graph, target);
    // Ruling R6: only the student's snap is limited; the destination never falls back by distance.
    if (!end) return straightRoute(from, place);

    const nodeIds = search(graph, start, end);
    if (!nodeIds) return straightRoute(from, place);

    const building = nearestOnPlace(end.point, place);
    const raw = [
      { lat: from.lat, lng: from.lng },
      start.point,
      ...nodeIds.map((i) => graph.nodes[i]),
      end.point,
      building,
    ];
    const points = [raw[0]];
    for (let i = 1; i < raw.length; i++) {
      if (distance(points[points.length - 1], raw[i]) >= DUP_M) points.push({ lat: raw[i].lat, lng: raw[i].lng });
    }
    // Keep the exact building point as the last point.
    if (points.length > 1) points[points.length - 1] = { lat: building.lat, lng: building.lng };
    else points.push({ lat: building.lat, lng: building.lng });
    return makeRoute(points, false, distance(from, start.point));
  } catch {
    return straightRoute(from, place);
  }
}

// A* from the start snap to the end snap, with both edges split virtually.
// Returns the real node ids along the path (possibly empty), or null if unreachable.
function search(graph, start, end) {
  const { nodes, adj, edges } = graph;
  const n = nodes.length;
  const S = n, T = n + 1;
  const se = edges[start.edge], ee = edges[end.edge];

  // Virtual arcs: S -> ends of the start edge; ends of the end edge -> T.
  const fromS = [
    { to: se.a, cost: start.t * se.cost },
    { to: se.b, cost: (1 - start.t) * se.cost },
  ];
  if (start.edge === end.edge) fromS.push({ to: T, cost: Math.abs(start.t - end.t) * se.cost });
  const toT = new Map([[ee.a, end.t * ee.cost]]);
  const bCost = (1 - end.t) * ee.cost;
  if (!toT.has(ee.b) || toT.get(ee.b) > bCost) toT.set(ee.b, bCost);

  const g = new Float64Array(n + 2).fill(Infinity);
  const prev = new Int32Array(n + 2).fill(-1);
  const closed = new Uint8Array(n + 2);
  const h = (i) => (i === T ? 0 : distance(i === S ? start.point : nodes[i], end.point));
  const heap = new MinHeap();

  g[S] = 0;
  heap.push(h(S), S);
  while (heap.size) {
    const u = heap.pop();
    if (closed[u]) continue;
    closed[u] = 1;
    if (u === T) break;
    const relax = (v, c) => {
      const ng = g[u] + c;
      if (ng < g[v]) {
        g[v] = ng;
        prev[v] = u;
        heap.push(ng + h(v), v);
      }
    };
    if (u === S) {
      for (const arc of fromS) relax(arc.to, arc.cost);
      continue;
    }
    for (const { to, edge } of adj[u]) relax(to, edges[edge].cost);
    if (toT.has(u)) relax(T, toT.get(u));
  }
  if (!closed[T]) return null;
  const ids = [];
  for (let v = prev[T]; v !== S && v !== -1; v = prev[v]) ids.push(v);
  return ids.reverse();
}

// Binary min-heap of (priority, value) pairs.
class MinHeap {
  constructor() {
    this.p = [];
    this.v = [];
  }
  get size() {
    return this.p.length;
  }
  push(pri, val) {
    const { p, v } = this;
    let i = p.length;
    p.push(pri);
    v.push(val);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (p[parent] <= pri) break;
      p[i] = p[parent];
      v[i] = v[parent];
      i = parent;
    }
    p[i] = pri;
    v[i] = val;
  }
  pop() {
    const { p, v } = this;
    const top = v[0];
    const lastP = p.pop();
    const lastV = v.pop();
    const n = p.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && p[c + 1] < p[c]) c++;
        if (p[c] >= lastP) break;
        p[i] = p[c];
        v[i] = v[c];
        i = c;
      }
      p[i] = lastP;
      v[i] = lastV;
    }
    return top;
  }
}
