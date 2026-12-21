// Pure routing logic for walking routes. Must stay DOM-free (imported by Node tests and scripts/).
import {
  distance, bearing, relativeAngle, interpolate, toLocal, nearestOnSegment, distanceToPlace, pointInPolygon,
} from './geo.js';

// Cost multiplier per metre, by path class.
export const COST = { footway: 1, steps: 1.2, minor: 1.15, track: 1.2, tertiary: 1.4, secondary: 1.6 };

// Farther than this from any path, the route is a straight line.
export const SNAP_MAX_M = 150;

const CELL_M = 50; // spatial grid cell size
const DUP_M = 0.5; // consecutive points closer than this are merged
const ENTRANCE_SLACK_M = 30; // keep destination candidates up to this much farther than the nearest
const ENTRANCE_DEDUP_M = 2; // candidates on the same edge closer than this are one

// Douglas–Peucker simplification in local metres. Always keeps the first and last
// point; returns the kept input points themselves (no new coordinates).
export function simplify(points, tolM = 8) {
  if (!Array.isArray(points) || points.length <= 2) return Array.isArray(points) ? points.slice() : [];
  const origin = points[0];
  const xy = points.map((p) => toLocal(p, origin));
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = -1, worstD = tolM;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(xy[i], xy[a], xy[b]);
      if (d > worstD) { worstD = d; worst = i; }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

// Distance from p to segment a-b, all in local metres (zero-length segment: to a).
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

const START_MIN_M = 15; // "walk to the path" only when the first bit is longer
const TURN_MIN_DEG = 30, BEAR_MAX_DEG = 60, TURN_MAX_DEG = 150;
const SAME_M = 0.5; // vertices closer than this are one, for headings
const CLUSTER_M = 20; // moves closer than this to the next merge (ruling R12)

// Move for a heading change d (degrees, negative = left) at atM, or null if <= TURN_MIN_DEG.
function classify(d, atM) {
  const a = Math.abs(d);
  if (!(a > TURN_MIN_DEG)) return null;
  const side = d < 0 ? 'left' : 'right';
  if (a <= BEAR_MAX_DEG) return { atM, kind: 'bear', side, text: 'bear ' + side };
  if (a <= TURN_MAX_DEG) return { atM, kind: 'turn', side, text: 'turn ' + side };
  return { atM, kind: 'around', side: null, text: 'turn around' };
}

// Cumulative distance at each point.
function cumulative(points) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + distance(points[i - 1], points[i]));
  return cum;
}

// Distance along `full` of each simplified vertex (simplified is a subsequence of full),
// or null if a vertex is not found in order.
function alongFull(simplified, full) {
  const cum = cumulative(full);
  const out = [];
  let j = 0;
  for (const p of simplified) {
    while (j < full.length && (full[j].lat !== p.lat || full[j].lng !== p.lng)) j++;
    if (j === full.length) return null;
    out.push(cum[j]);
  }
  return { along: out, total: cum.at(-1) };
}

// Moves derived from the simplified route. atM is the distance along the full route
// (`full`, the route's points; defaults to the simplified line itself).
export function legsOf(simplified, firstBitM, full = simplified) {
  if (!Array.isArray(simplified) || !simplified.length) return [];
  let mapped = Array.isArray(full) && full.length ? alongFull(simplified, full) : null;
  if (!mapped) {
    const cum = cumulative(simplified);
    mapped = { along: cum, total: cum.at(-1) };
  }
  const { along, total } = mapped;
  const moves = [];
  const hasStart = Number.isFinite(firstBitM) && firstBitM > START_MIN_M;
  if (hasStart) moves.push({ atM: firstBitM, kind: 'start', side: null, text: 'walk to the path' });

  // Vertices for headings, with near-duplicates merged.
  const vs = [];
  simplified.forEach((p, i) => {
    if (!vs.length || distance(vs.at(-1).p, p) >= SAME_M) vs.push({ p, atM: along[i] });
  });
  // Per-vertex heading changes over TURN_MIN_DEG.
  const raw = [];
  for (let i = 1; i < vs.length - 1; i++) {
    const inB = bearing(vs[i - 1].p, vs[i].p);
    const outB = bearing(vs[i].p, vs[i + 1].p);
    if (!(Math.abs(relativeAngle(outB, inB)) > TURN_MIN_DEG)) continue;
    // The turn onto the path is part of "walk to the path".
    if (hasStart && vs[i].atM <= firstBitM + 1) continue;
    raw.push({ atM: vs[i].atM, inB, outB });
  }
  // Ruling R12: a run of moves each less than CLUSTER_M from the next is one move at the
  // run's first position, classified by the net change from the heading entering the run
  // to the heading leaving it (net <= TURN_MIN_DEG: a jog, no move).
  for (let k = 0; k < raw.length; ) {
    let e = k;
    while (e + 1 < raw.length && raw[e + 1].atM - raw[e].atM < CLUSTER_M) e++;
    const m = classify(relativeAngle(raw[e].outB, raw[k].inB), raw[k].atM);
    if (m) moves.push(m);
    k = e + 1;
  }
  moves.push({ atM: total, kind: 'arrive', side: null, text: 'arrive' });
  return moves;
}

const AHEAD_M = 60; // route shown ahead of the student (the dial)
const WINDOW_BACK_M = 30, WINDOW_FWD_M = 80; // projection window around prevAlongM
const WINDOW_SLACK_M = 10; // ruling R14: whole-route projection wins only if this much closer

const geomCache = new WeakMap(); // route.points -> cumulative distances

// Nearest point on the part of the route between lo and hi m along:
// { i, point, distM, alongM } or null. Each segment's parameter is clamped to the
// sub-range inside [lo, hi], so the result never lies outside the window.
function project(pts, cum, pos, lo, hi) {
  let best = null;
  for (let i = 0; i < pts.length - 1; i++) {
    if (cum[i + 1] < lo || cum[i] > hi) continue;
    const segLen = cum[i + 1] - cum[i];
    const s = nearestOnSegment(pos, pts[i], pts[i + 1]);
    let { t, point, distM } = s;
    if (segLen > 0) {
      const tLo = Math.max(0, (lo - cum[i]) / segLen);
      const tHi = Math.min(1, (hi - cum[i]) / segLen);
      const tc = Math.max(tLo, Math.min(tHi, t));
      if (tc !== t) {
        t = tc;
        point = interpolate(pts[i], pts[i + 1], t);
        distM = distance(pos, point);
      }
    }
    if (!best || distM < best.distM) best = { i, point, distM, alongM: cum[i] + t * segLen };
  }
  return best;
}

// Bearing of the route at segment i, skipping zero-length segments (0 if all are).
function bearingAt(pts, cum, i) {
  for (let j = i; j < pts.length - 1; j++) if (cum[j + 1] - cum[j] > 0.01) return bearing(pts[j], pts[j + 1]);
  for (let j = i - 1; j >= 0; j--) if (cum[j + 1] - cum[j] > 0.01) return bearing(pts[j], pts[j + 1]);
  return 0;
}

// Where the student is on the route. Never throws; null when route or pos is unusable.
// With prevAlongM, prefers the projection onto the part of the route near it (so a
// position between two close legs stays on the leg the student was on); the
// whole-route projection wins only when it is more than WINDOW_SLACK_M closer
// (ruling R14: GPS jumps, phone asleep).
export function progressOn(route, pos, prevAlongM = null) {
  try {
    if (!route || !Array.isArray(route.points) || !route.points.length || !validPoint(pos)) return null;
    let pts = route.points;
    if (!pts.every(validPoint)) return null;
    if (pts.length === 1) pts = [pts[0], pts[0]];
    let cum = geomCache.get(route.points);
    if (!cum || cum.length !== pts.length) {
      cum = cumulative(pts);
      geomCache.set(route.points, cum);
    }
    const total = cum.at(-1);

    let proj = project(pts, cum, pos, -Infinity, Infinity);
    if (Number.isFinite(prevAlongM)) {
      const win = project(pts, cum, pos, prevAlongM - WINDOW_BACK_M, prevAlongM + WINDOW_FWD_M);
      if (win && !(proj.distM < win.distM - WINDOW_SLACK_M)) proj = win;
    }
    const { i, point, distM, alongM } = proj;

    const legs = Array.isArray(route.legs) ? route.legs : [];
    const move = legs.find((m) => Number.isFinite(m.atM) && m.atM > alongM) ??
      { atM: total, kind: 'arrive', side: null, text: 'arrive' };

    const ahead = [point];
    let left = AHEAD_M, cur = point;
    for (let j = i + 1; j < pts.length && left > 0; j++) {
      const d = distance(cur, pts[j]);
      if (d >= left) {
        ahead.push(interpolate(cur, pts[j], left / d));
        break;
      }
      if (d > 0) ahead.push(pts[j]);
      left -= d;
      cur = pts[j];
    }

    const rest = [point];
    for (let j = i + 1; j < pts.length; j++) {
      if (j === i + 1 && distance(point, pts[j]) < 0.01) continue;
      rest.push(pts[j]);
    }

    return {
      alongM,
      remainingM: Math.max(0, total - alongM),
      offM: distM,
      next: {
        kind: move.kind,
        side: move.side ?? null,
        metres: Math.max(0, move.atM - alongM),
        text: move.text,
        bearingDeg: bearingAt(pts, cum, i),
        // What can be seen on the way (landmarks.js, D32); absent until the buildings load.
        landmark: move.landmark ?? null,
        past: move.passes?.find((p) => p.atM > alongM) ?? null,
        destSide: move.destSide ?? null,
      },
      ahead,
      rest,
    };
  } catch {
    return null;
  }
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

// The doors we know of (#32, D31): [{ lat, lng, name? }], or [] when nobody has recorded any.
export function entrancesOf(place) {
  return Array.isArray(place?.entrances) ? place.entrances.filter(validPoint) : [];
}

const nearestOf = (p, points) => points.reduce((a, b) => (distance(p, b) < distance(p, a) ? b : a));

// Where a walk to the place ends: its door nearest p, else the point on its outline
// nearest p, else its centroid.
function nearestOnPlace(p, place) {
  const doors = entrancesOf(place);
  if (doors.length) {
    const door = nearestOf(p, doors);
    return { lat: door.lat, lng: door.lng };
  }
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

const AT_PIN_M = 1; // a start picked by name sits exactly on the place's pin

// The place whose outline holds p (the smallest one when several do), else a place with
// known doors whose pin is at p, or null.
export function placeContaining(places, p) {
  if (!Array.isArray(places) || !validPoint(p)) return null;
  let best = null;
  let bestArea = Infinity;
  for (const place of places) {
    const o = place.outline;
    if (!o || o.length < 3 || !pointInPolygon(p, o)) continue;
    let a = 0;
    for (let i = 0, j = o.length - 1; i < o.length; j = i++) a += (o[j][1] - p.lng) * (o[i][0] - p.lat) - (o[i][1] - p.lng) * (o[j][0] - p.lat);
    if (Math.abs(a) < bestArea) {
      best = place;
      bestArea = Math.abs(a);
    }
  }
  return best ?? places.find((x) => entrancesOf(x).length && distance(p, x) < AT_PIN_M) ?? null;
}

// placeCandidates, remembered per graph and place object: search asks for the same
// places again on every keystroke.
const candidateCache = new WeakMap();
function candidatesFor(graph, place) {
  let byPlace = candidateCache.get(graph);
  if (!byPlace) candidateCache.set(graph, (byPlace = new WeakMap()));
  let cands = byPlace.get(place);
  if (!cands) byPlace.set(place, (cands = placeCandidates(graph, place)));
  return cands;
}

// Destination candidates (ruling R8b): graph snaps of every outline vertex and every
// outline edge midpoint (the centroid if no outline), deduped, kept only within
// ENTRANCE_SLACK_M of the nearest. Each carries lastM, its straight last bit to the outline.
// A place with known doors has one candidate per door instead, and nothing else (D31).
function placeCandidates(graph, place) {
  const doors = entrancesOf(place);
  if (doors.length) {
    return doors.flatMap(({ lat, lng }) => {
      const c = snapToGraph(graph, { lat, lng });
      return c ? [{ ...c, building: { lat, lng }, lastM: c.distM, door: true }] : [];
    });
  }
  const outline = place.outline;
  const probes = [];
  if (!outline || outline.length < 3) {
    probes.push({ lat: place.lat, lng: place.lng });
  } else {
    for (let i = 0; i < outline.length; i++) {
      const [la, ga] = outline[i];
      const [lb, gb] = outline[(i + 1) % outline.length];
      probes.push({ lat: la, lng: ga }, { lat: (la + lb) / 2, lng: (ga + gb) / 2 });
    }
  }
  const snaps = probes.map((q) => snapToGraph(graph, q)).filter(Boolean);
  if (!snaps.length) return [];
  const minD = Math.min(...snaps.map((c) => c.distM));
  const kept = [];
  for (const c of snaps.sort((x, y) => x.distM - y.distM)) {
    if (c.distM > minD + ENTRANCE_SLACK_M) break;
    if (kept.some((k) => k.edge === c.edge && distance(k.point, c.point) < ENTRANCE_DEDUP_M)) continue;
    const building = nearestOnPlace(c.point, place);
    kept.push({ ...c, building, lastM: distance(c.point, building) });
  }
  return kept;
}

function pathLength(points) {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += distance(points[i - 1], points[i]);
  return m;
}

// lastBitM: the straight final segment from the chosen entrance's graph point to the
// building (0 on a fallback, whose whole line is straight anyway).
function makeRoute(points, fallback, firstBitM, lastBitM = 0) {
  const simplified = simplify(points, 8);
  return {
    points,
    lengthM: pathLength(points),
    simplified,
    legs: legsOf(simplified, firstBitM, points),
    fallback,
    firstBitM,
    lastBitM,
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
// leaving: the place the student is inside, if any (placeContaining). Its sides are then
// all possible ways out, as the destination's are ways in, and the shortest walk wins;
// otherwise the route starts at the nearest path. When that place has known doors, the
// route goes out by one of them.
export function findRoute(graph, from, place, { leaving = null } = {}) {
  if (!validPoint(from) || !validPoint(place)) return null;
  try {
    if (!graph || !graph.nodes || !graph.nodes.length) return straightRoute(from, place);
    // Off campus: skip snapping entirely.
    if (outsideGraphM(graph, from) > SNAP_MAX_M) return straightRoute(from, place);
    const nearest = snapToGraph(graph, from);
    if (!nearest || nearest.distM > SNAP_MAX_M) return straightRoute(from, place);
    let starts = [{ ...nearest, firstM: distance(from, nearest.point) }];
    const outs = [];
    for (const c of leaving ? candidatesFor(graph, leaving) : []) {
      const firstM = c.door ? distance(from, c.building) + c.lastM : distance(from, c.point);
      if (firstM <= SNAP_MAX_M) outs.push({ ...c, firstM });
    }
    starts = outs.some((c) => c.door) ? outs : [...starts, ...outs];
    // Ruling R6: only the student's snap is limited; the destination never falls back by distance.
    const cands = candidatesFor(graph, place);
    if (!cands.length) return straightRoute(from, place);

    const found = search(graph, starts, cands, place);
    if (!found) return straightRoute(from, place);
    const { ids: nodeIds, start, end } = found;
    const building = end.building;
    const raw = [
      { lat: from.lat, lng: from.lng },
      ...(start.door ? [start.building] : []),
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
    // The last bit: from the chosen entrance's graph point to the building.
    const lastBitM = distance(end.point, building);
    return makeRoute(points, false, start.firstM, lastBitM < DUP_M ? 0 : lastBitM);
  } catch {
    return straightRoute(from, place);
  }
}

// A* from a super-source S to a super-target T. Every start's and every candidate's
// edge is split virtually; S links to each start with cost = its first bit, and each
// candidate links to T with cost = its last bit (both x1.0).
// Heuristic: distance to the place, or to its nearest door when doors are known (<= remaining
// path + last bit, all multipliers >= 1; x0.999 absorbs the local-projection vs haversine
// difference).
// Returns { ids: real node ids along the path (possibly empty), start, end: the chosen
// start and candidate } or null.
function search(graph, starts, cands, place) {
  const { nodes, adj, edges } = graph;
  const n = nodes.length;
  const S = n, T = n + 1;
  const fromS = []; // { to, cost, start, cand? }; cand only on direct S -> T arcs
  const toT = new Map(); // node -> { cost, cand }
  const setT = (node, cost, cand) => {
    const cur = toT.get(node);
    if (!cur || cost < cur.cost) toT.set(node, { cost, cand });
  };
  for (const c of cands) {
    const ce = edges[c.edge];
    setT(ce.a, c.t * ce.cost + c.lastM, c);
    setT(ce.b, (1 - c.t) * ce.cost + c.lastM, c);
  }
  for (const s of starts) {
    const se = edges[s.edge];
    fromS.push({ to: se.a, cost: s.firstM + s.t * se.cost, start: s });
    fromS.push({ to: se.b, cost: s.firstM + (1 - s.t) * se.cost, start: s });
    for (const c of cands) {
      if (c.edge === s.edge) fromS.push({ to: T, cost: s.firstM + Math.abs(s.t - c.t) * se.cost + c.lastM, start: s, cand: c });
    }
  }

  const g = new Float64Array(n + 2).fill(Infinity);
  const prev = new Int32Array(n + 2).fill(-1);
  const closed = new Uint8Array(n + 2);
  const startAt = new Map(); // node S reached last -> the start used
  let endCand = null;
  const doors = entrancesOf(place);
  const toGoal = doors.length ? (p) => distance(p, nearestOf(p, doors)) : (p) => distanceToPlace(p, place);
  const h = (i) => (i === T || i === S ? 0 : 0.999 * toGoal(nodes[i]));
  const heap = new MinHeap();

  g[S] = 0;
  heap.push(h(S), S);
  while (heap.size) {
    const u = heap.pop();
    if (closed[u]) continue;
    closed[u] = 1;
    if (u === T) break;
    const relax = (v, c, cand, start) => {
      const ng = g[u] + c;
      if (ng < g[v]) {
        g[v] = ng;
        prev[v] = u;
        if (v === T) endCand = cand;
        if (start) startAt.set(v, start);
        heap.push(ng + h(v), v);
      }
    };
    if (u === S) {
      for (const arc of fromS) relax(arc.to, arc.cost, arc.cand, arc.start);
      continue;
    }
    for (const { to, edge } of adj[u]) relax(to, edges[edge].cost);
    const t = toT.get(u);
    if (t) relax(T, t.cost, t.cand);
  }
  if (!closed[T]) return null;
  const ids = [];
  for (let v = prev[T]; v !== S && v !== -1; v = prev[v]) ids.push(v);
  ids.reverse();
  return { ids, start: startAt.get(ids.length ? ids[0] : T), end: endCand };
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
