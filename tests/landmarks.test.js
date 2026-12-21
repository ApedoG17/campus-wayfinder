import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLandmarks, landmarkName } from '../src/landmarks.js';
import { loadGraphData, findRoute, progressOn } from '../src/route-core.js';
import { moveWords, arrivalWords } from '../src/guide.js';
import { distance, pointInPolygon, nearestOnSegment, fromLocal } from '../src/geo.js';
import { ORIGIN, at, graphJson, placeAt } from './fixtures/grid-graph.js';

const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const named = (id, xy) => ({ ...placeAt((xy[0][0] + xy[2][0]) / 2, (xy[0][1] + xy[2][1]) / 2, xy, id), aliases: [] });
// map3d.json stores z = south
const wall = (xy) => [6, null, xy.flatMap(([x, y]) => [x, -y]), []];
const map = (...boxes) => ({ origin: ORIGIN, buildings: boxes.map(wall) });

// East 200 m, then north 200 m; the destination is on the right of the second leg.
const G = loadGraphData(graphJson([[0, 0], [200, 0], [200, 200]], [[0, 1, 'footway'], [1, 2, 'footway']]));
const DEST = named('dest', box(215, 180, 245, 220));
const LIB = box(80, 10, 120, 40);     // north of the first leg: on the left
const CORNER = box(210, -20, 230, 10); // at the turn
const route = findRoute(G, at(0, 0), DEST);

test('steps name what is passed, what is at the turn, and the side the destination is on', () => {
  const lib = named('lib', LIB), corner = named('corner', CORNER);
  const legs = createLandmarks([lib, corner, DEST], map(LIB, CORNER, box(215, 180, 245, 220)))(route, DEST);
  const turn = legs.find((l) => l.kind === 'turn');
  assert.equal(turn.landmark.id, 'corner');
  assert.deepEqual(turn.passes.map((p) => [p.id, p.side]), [['lib', 'left']]);
  assert.equal(legs.at(-1).destSide, 'right');
});

test('a place hidden behind another building is never named', () => {
  const lib = named('lib', LIB);
  const hide = box(60, 3, 140, 7); // a long block between the path and the library
  const legs = createLandmarks([lib, DEST], map(LIB, hide))(route, DEST);
  assert.deepEqual(legs.flatMap((l) => l.passes), []);
});

test('the words change once the landmark has been passed', () => {
  const lib = named('lib', LIB), corner = named('corner', CORNER);
  const legs = createLandmarks([lib, corner, DEST], map(LIB, CORNER))(route, DEST);
  const words = (x) => moveWords({ next: progressOn({ ...route, legs }, at(x, 0)).next, compassOn: true, pt: 'east' });
  assert.equal(words(20), 'Pass lib on your left, then turn left');
  assert.equal(words(150), 'then turn left by corner');
});

test('without landmarks the words are as before', () => {
  const next = { kind: 'turn', text: 'turn left' };
  assert.equal(moveWords({ next, compassOn: true, pt: 'east' }), 'then turn left');
  assert.equal(moveWords({ next, compassOn: false, pt: 'east' }), 'head east, then turn left');
  assert.equal(arrivalWords({ name: 'JQB', metres: 20, lastBitM: 0, compassOn: true, pt: 'east' }).dir, 'JQB is ahead');
  assert.equal(arrivalWords({ name: 'JQB', metres: 20, lastBitM: 0, compassOn: true, pt: 'east', side: 'left' }).dir, 'JQB is on your left');
});

// The real campus: every landmark named must be in clear sight, checked here a second,
// slower way that shares no code with landmarks.js, and most steps must name something.
test('on real routes most steps name something, and nothing out of sight', () => {
  const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
  const places = read('places.json'), m3 = read('map3d.json');
  const graph = loadGraphData(read('paths.json'));
  const annotate = createLandmarks(places, m3);
  const byId = new Map(places.map((p) => [p.id, p]));
  const walls = m3.buildings.map(([, , f]) => {
    const out = [];
    for (let i = 0; i < f.length; i += 2) { const p = fromLocal({ x: f[i], y: -f[i + 1] }, m3.origin); out.push([p.lat, p.lng]); }
    const la = out.map((q) => q[0]), ln = out.map((q) => q[1]);
    return { out, s: Math.min(...la), n: Math.max(...la), w: Math.min(...ln), e: Math.max(...ln) };
  });
  const inWall = (q) => walls.some((b) => q.lat >= b.s && q.lat <= b.n && q.lng >= b.w && q.lng <= b.e && pointInPolygon(q, b.out));
  const hidden = (p, place) => {
    let best = null;
    place.outline.forEach(([lat, lng], i) => {
      const [la, ln] = place.outline[(i + 1) % place.outline.length];
      const s = nearestOnSegment(p, { lat, lng }, { lat: la, lng: ln });
      if (!best || s.distM < best.distM) best = s;
    });
    if (best.distM > 31) return true;
    for (let k = 0; k <= best.distM - 2; k += 0.5) {
      const t = k / best.distM;
      const q = { lat: p.lat + (best.point.lat - p.lat) * t, lng: p.lng + (best.point.lng - p.lng) * t };
      if (inWall(q)) return true;
    }
    return false;
  };
  const main = places.filter((p) => p.description);
  let steps = 0, withName = 0;
  const wrong = [];
  for (const from of main) {
    for (const to of main) {
      if (from === to) continue;
      const r = findRoute(graph, from, to, { leaving: from });
      if (r.fallback) continue;
      const pointAt = (m) => { for (let i = 1, c = 0; i < r.points.length; i++) { const a = r.points[i - 1], b = r.points[i]; const d = distance(a, b); if (c + d >= m) { const t = d ? (m - c) / d : 0; return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }; } c += d; } return r.points.at(-1); };
      for (const l of annotate(r, to)) {
        steps++;
        if (l.destSide || l.landmark || l.passes.length) withName++;
        const named = [...l.passes.map((p) => [p, p.atM]), ...(l.landmark ? [[l.landmark, l.atM]] : [])];
        for (const [n, m] of named) if (hidden(pointAt(m), byId.get(n.id))) wrong.push(`${from.id} -> ${to.id}: ${n.name} at ${Math.round(m)} m`);
      }
    }
  }
  console.log(`landmarks: ${withName} of ${steps} steps name something`);
  assert.deepEqual(wrong.slice(0, 10), []);
  assert.ok(withName / steps > 0.5, `${withName} of ${steps}`);
});

test('landmarkName prefers a short code for a long name', () => {
  assert.equal(landmarkName({ name: 'Jones Quartey Building', aliases: ['JQB'] }), 'JQB');
});
