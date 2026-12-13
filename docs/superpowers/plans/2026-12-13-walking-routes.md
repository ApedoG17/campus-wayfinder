# Walking Routes and Path Compass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guidance follows real campus walkways (computed on the phone from a prebuilt OSM path graph), and the guide card's arrow becomes a heading-up path compass showing the shape of the route ahead.

**Architecture:** A Node build script turns OSM `highway` ways plus a hand-edited overrides file into `data/paths.json`. A pure, DOM-free module (`src/route-core.js`) does graph building, snapping, A*, simplification, turn detection and progress; a browser module (`src/route.js`) owns `state.route` and rerouting. guide.js, map.js, scene3d.js, simulate.js and flow.js only read `state.route` (never import route.js), so a broken route.js leaves today's straight-line behaviour.

**Tech Stack:** Plain ES modules in the browser (no build step), Leaflet 1.9.4, three.js 0.187, Node ≥20 (`node --test` for tests, built-in `fetch`).

**Spec:** `docs/superpowers/specs/2026-12-13-walking-routes-design.md` (read it first; this plan argues from it).

## Global Constraints

- No build step; every `src/*.js` is loaded by its own `<script type="module">` tag in `index.html` and self-initialises (decisions.md D1).
- Consumers read `state.route`; only `src/route.js` writes it. Nothing imports `src/route.js`.
- `src/route-core.js` and `src/geo.js` must stay DOM-free (they are imported by Node tests and `scripts/`).
- Bbox and Overpass endpoints: reuse `BBOX` and `ENDPOINTS` from `scripts/fetch_places.js` values (`{ s: 5.635, w: -0.2, n: 5.665, e: -0.175 }`).
- Kept highways: `footway, path, pedestrian, steps, living_street, service, residential, unclassified, track, tertiary, tertiary_link, secondary, secondary_link`. Dropped: `trunk*`, `motorway*`, `foot=no`, `access=private` unless `foot=yes`, `area=yes`.
- Cost per metre: footway/path/pedestrian 1.0, steps 1.2, living_street/service/residential 1.15, unclassified/track 1.2, tertiary(+link) 1.4, secondary(+link) 1.6.
- Numbers from the spec: simplify tolerance 8 m; turn > 30°; 30–60° bear, 60–150° turn, > 150° turn around; dial shows next 60 m; off-route 25 m on two consecutive position fixes and only when accuracy < offM; reroute at most every 5 s; straight-line fallback when snap > 150 m; island join 15 m; override snap 3 m; "Walk to the path" when first bit > 15 m; walk minutes = metres ÷ 80 rounded up; arrival radius max(15 m, accuracy capped at 50 m).
- UI tokens from `contract/ui-spec.md`: Inter / Space Grotesk, `--accent #3B5BFD`, `--ink #0F172A`, `--muted #5B6474`, `--success #138A52`, guide card radius 28 px, 44 px touch targets. Mockup: option B in `.superpowers/brainstorm/*/content/guide-real-v4.html` (local only).
- Copy: "Compass ok" / "Compass rough" / "Calibrate compass" / "Compass off"; "Walk to the path"; "Straight line · no path found"; meta line `740 m · 10 min to JQB`.
- OSM attribution stays as it is.

## Review Focus

1. **Destination with no outline** (`outline: []`, e.g. many amenities): route ends at the centroid and arrival still fires. Test in Task 3 and Task 2.
2. **Zero-length segments / repeated points** (user exactly on a node, duplicate OSM nodes): no `NaN` bearing, no phantom turn. Test in Task 4.
3. **Start and destination on the same edge or < 15 m apart:** route has no turns, next move is `arrive`, no crash. Test in Task 3.
4. **Unreachable destination** (snapped onto a different component, or graph `null`): straight-line fallback, never an exception. Test in Task 3.
5. **GPS jitter near a turn** (projection jumping back along the route): `alongM` is searched near the previous value so the next move doesn't flip back. Test in Task 4.

---

### Task 1: Test runner and geo helpers

**Files:**
- Modify: `package.json` (add `"test": "node --test tests/"`)
- Modify: `src/geo.js`
- Create: `tests/geo.test.js`

**Interfaces:**
- Produces (all in `src/geo.js`, `{lat,lng}` points):
  - `toLocal(p, origin) -> {x, y}` metres east/north of `origin` (equirectangular, `111320 * cos(lat0)` / `110540`).
  - `fromLocal({x, y}, origin) -> {lat, lng}`.
  - `nearestOnSegment(p, a, b) -> { point: {lat,lng}, t: 0..1, distM }`.
  - `pointInPolygon(p, outline: [[lat,lng]…]) -> boolean`.
  - `distanceToPlace(p, place) -> metres`: 0 inside the outline, else distance to the nearest outline edge; centroid distance when `outline` is empty.

- [ ] **Step 1: Write failing tests** in `tests/geo.test.js` (import from `../src/geo.js`):
  - `toLocal`/`fromLocal` round-trip a point 300 m NE of `{lat:5.6506,lng:-0.1869}` within 0.01 m.
  - `nearestOnSegment` on a 100 m east-west segment: point 10 m north of its middle → `t≈0.5`, `distM≈10` (±0.2); point beyond end → `t===1`.
  - `pointInPolygon` true for Balme's centroid against Balme's outline from `data/places.json`, false for a point 200 m away.
  - `distanceToPlace` returns 0 for a point inside JQB's outline; ≈ distance to edge (not centroid) for a point 20 m outside its east edge; equals `distance()` to centroid for a place with `outline: []`.
- [ ] **Step 2:** Run `npm test` → FAIL (exports missing).
- [ ] **Step 3:** Implement the five functions in `src/geo.js`. Keep existing exports unchanged.
- [ ] **Step 4:** Run `npm test` → PASS.
- [ ] **Step 5:** Commit: `git add package.json src/geo.js tests/geo.test.js && git commit -m "Add geo helpers for routing and test runner"`

---

### Task 2: Path graph build (`data/paths.json`)

**Files:**
- Create: `scripts/paths-lib.js` (pure functions), `scripts/fetch_paths.js` (CLI), `data/path-overrides.geojson`, `contract/paths.schema.json`, `tests/paths-lib.test.js`, `data/paths.json` (generated)
- Modify: `package.json` (add `"fetch-paths": "node scripts/fetch_paths.js"`)

**Interfaces:**
- Consumes: `distance`, `nearestOnSegment`, `toLocal` from `src/geo.js`; `COST` from `src/route-core.js` (create that file in this task with just `export const COST = { footway: 1, steps: 1.2, minor: 1.15, track: 1.2, tertiary: 1.4, secondary: 1.6 }`).
- Produces:
  - `highwayClass(tags) -> 'footway'|'steps'|'minor'|'track'|'tertiary'|'secondary'|null` (null = not walkable). footway/path/pedestrian → footway; living_street/service/residential → minor; unclassified/track → track; `_link` variants map to their base.
  - `buildGraph(overpassElements, overridesGeoJSON) -> { nodes: [[lat,lng]…], edges: [[a, b, costClass]…] }`, coordinates rounded to 6 dp, only the largest connected component after merging overrides and joining islands whose nearest node is within 15 m of the main component (one connector edge, class `footway`).
  - `data/paths.json`: `{ version: 1, built: ISO string, source: "OSM via Overpass + data/path-overrides.geojson", nodes, edges }`.
  - Overrides: `LineString` features with `properties.action` `"add"` (optional `kind`, default `footway`; optional `note`) or `"block"`. Add-lines snap their endpoints and crossings to existing edges within 3 m (splitting the edge). Block-lines remove every edge whose both endpoints lie within 3 m of the block line.

- [ ] **Step 1: Write failing tests** in `tests/paths-lib.test.js` with tiny hand-built Overpass fixtures (ways with `nodes` + `geometry`):
  - `highwayClass({highway:'trunk'}) === null`; `{highway:'footway', foot:'no'} → null`; `{highway:'service', access:'private'} → null`; `{highway:'service', access:'private', foot:'yes'} → 'minor'`; `{highway:'tertiary_link'} → 'tertiary'`; `{highway:'pedestrian', area:'yes'} → null`.
  - Two crossing ways sharing a node produce one component with 4 edges.
  - A 2-node island 10 m from the main component is joined; one 40 m away is dropped.
  - An `add` override whose ends are 2 m from two existing edges connects them (route exists between previously separate ends); a `block` override over an edge removes it.
  - Output coordinates have at most 6 decimals; every edge index is `< nodes.length`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement `highwayClass` and `buildGraph` in `scripts/paths-lib.js`.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Write `scripts/fetch_paths.js` following `scripts/fetch_places.js`: Overpass query `[out:json][timeout:60];way["highway"](s,w,n,e);out geom;`, try each endpoint, `User-Agent: campus-wayfinder/0.1`, `--raw <file>` reads the cached response if it exists and writes it after a fetch otherwise, read `data/path-overrides.geojson`, call `buildGraph`, validate (non-empty, all indices valid), write `data/paths.json`; exit non-zero and write nothing on failure. Print node/edge counts, total km, dropped-island count.
- [ ] **Step 6:** Create `data/path-overrides.geojson` as an empty FeatureCollection with a top-level `"_help"` string explaining add/block/kind/note; write `contract/paths.schema.json` (JSON Schema 2020-12, mirrors the output shape above).
- [ ] **Step 7:** Run `npm run fetch-paths -- --raw .cache/overpass-paths.json` (add `.cache/` to `.gitignore`). Expected: ~5,000 nodes, file under 400 KB raw. Check `gzip -c data/paths.json | wc -c` is under 150000.
- [ ] **Step 8:** Commit: `git add scripts/ src/route-core.js data/paths.json data/path-overrides.geojson contract/paths.schema.json tests/paths-lib.test.js package.json .gitignore && git commit -m "Build campus path graph from OSM with hand overrides"`

---

### Task 3: Route search (`findRoute`)

**Files:**
- Modify: `src/route-core.js`
- Create: `tests/route-core.test.js`, `tests/fixtures/grid-graph.js` (a small synthetic graph builder for tests)

**Interfaces:**
- Consumes: `COST`, `src/geo.js` helpers, `data/paths.json` shape from Task 2.
- Produces (in `src/route-core.js`):
  - `loadGraphData(json) -> Graph` where `Graph = { nodes: [{lat,lng}], adj: Array<Array<{ to, edge }>>, edges: [{ a, b, lenM, cost }], grid }`; `grid` is a spatial bucket index (~50 m cells) for snapping.
  - `snapToGraph(graph, p) -> { edge, t, point: {lat,lng}, distM }`.
  - `findRoute(graph, from: {lat,lng}, place) -> Route`, `straightRoute(from, place) -> Route`.
  - `Route = { points: [{lat,lng}…], lengthM, simplified, legs, fallback: boolean, firstBitM }` (`simplified`/`legs` filled by Task 4's functions; in this task set them via `simplify`/`legsOf` stubs that return `points` / `[]`).
  - Constant `SNAP_MAX_M = 150`.
- Algorithm (not determined by the signature): virtual split of the start edge and end edge at the snap points; A* over `cost = lenM * COST[class]` with straight-line distance × 1.0 as heuristic (admissible since min cost is 1.0). Target = snap of the point on the place's outline nearest the student (or centroid if no outline). Points = `[from, startSnap, …path nodes…, endSnap, buildingPoint]`, dropping consecutive duplicates (< 0.5 m apart). `buildingPoint` is the nearest point on the outline to `endSnap` (centroid if no outline).

- [ ] **Step 1: Write failing tests:**
  - On a fixture L-shaped graph, `findRoute` goes along the L (length ≈ sum of legs ± 1 m), not the diagonal.
  - With a footway and a parallel tertiary road of equal length, the route uses the footway.
  - Balme Library → JQB on the real `data/paths.json`: `fallback === false`, `lengthM` between 650 and 850, first point equals `from`, last point within 1 m of JQB's outline.
  - Start 100 m from any edge → `firstBitM ≈ 100` and route not fallback; start 200 m away → `fallback === true`, `points.length === 2`.
  - `graph === null` → fallback, no throw.
  - Destination on a different component (fixture) → fallback.
  - Place with `outline: []` → last point equals its centroid.
  - From and destination snapping to the same edge 10 m apart → no throw, `lengthM < 40`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement `loadGraphData`, `snapToGraph`, `findRoute`, `straightRoute`.
- [ ] **Step 4:** `npm test` → PASS. Also time Balme→JQB and Main Gate→Great Hall in a test (`performance.now()`): each under 50 ms on this machine.
- [ ] **Step 5:** Commit `git commit -am "Add on-device route search over the path graph"` (add new test files first).

---

### Task 4: Simplification, moves and progress

**Files:**
- Modify: `src/route-core.js`, `tests/route-core.test.js`

**Interfaces:**
- Produces:
  - `simplify(points, tolM = 8) -> points` (Douglas–Peucker in local metres; always keeps first and last).
  - `legsOf(simplified, firstBitM) -> Move[]`, `Move = { atM, kind: 'start'|'bear'|'turn'|'around'|'arrive', side: 'left'|'right'|null, text }`. `atM` is distance along the full route. `'start'` (text `"walk to the path"`) only when `firstBitM > 15`, at `atM = firstBitM`. Turn thresholds from Global Constraints; text `"bear left"`, `"turn right"`, `"turn around"`; last move `{ kind: 'arrive', text: 'arrive' }` at `lengthM`.
  - `progressOn(route, pos, prevAlongM = null) -> Progress`, `Progress = { alongM, remainingM, offM, next: { kind, side, metres, text, bearingDeg }, ahead: [{lat,lng}], rest: [{lat,lng}] }`. `ahead` = route from the projected point for 60 m (cut mid-segment); `rest` = projected point + remaining points; `bearingDeg` = bearing of the route at the projected point. When `prevAlongM` is given, project only onto segments within `[prevAlongM − 30, prevAlongM + 80]` m unless that projection is > 25 m off, then search the whole route.
  - `findRoute` now fills `simplified` and `legs` with these.

- [ ] **Step 1: Write failing tests:**
  - The real Balme→JQB route (Task 3): first non-start move is `{kind:'turn', side:'left'}` at 25–40 m (the raw footpath zigzags must not produce a right turn first).
  - Fixture with a 3 m jog inside a straight path → no move; a 45° bend → `bear`; 90° → `turn`; 170° → `around`.
  - Points with a duplicate consecutive point → no `NaN` in any `bearingDeg`/`atM`.
  - `progressOn` at the route start: `alongM≈0`, `next.metres` = distance to first move, `ahead` spans 60 m (±1).
  - Position 30 m to the side of the route → `offM≈30`.
  - Jitter: on a U-shaped fixture where the outbound and return legs are 10 m apart, a position on the return leg with `prevAlongM` on the return leg stays on the return leg (not snapped back to the outbound leg).
  - Last 20 m: `next.kind === 'arrive'`, `next.metres ≈ remainingM`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement `simplify`, `legsOf`, `progressOn`; wire into `findRoute`.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `"Derive turns and live progress from the route"`.

---

### Task 5: `src/route.js` owns `state.route`

**Files:**
- Create: `src/route.js`
- Modify: `index.html` (add `<script type="module" src="/src/route.js"></script>` before guide.js), `src/state.js` (add `route: null` to initial state with a comment), `contract/api.md` (shared-state section: `route` field and shape), `contract/decisions.md` (add **D16**: route.js owns `state.route`; consumers read state and never import route.js; null route means straight-line behaviour)
- Create: `tests/route-state.test.js`

**Interfaces:**
- Consumes: `loadGraphData`, `findRoute`, `progressOn`, `SNAP_MAX_M` from `src/route-core.js`; `get/set/subscribe` from `src/state.js`.
- Produces: `state.route = { destId, points, lengthM, legs, simplified, fallback, firstBitM, progress: Progress }` or `null`. Exported for tests: `createRouter({ loadJson, now }) -> { onState(state, patch), current() }` — all logic lives here; the module's bottom calls it with `fetch('/data/paths.json')` and `Date.now` and subscribes when `document` exists.
- Rules (from spec §4): position fix = `user` patch where lat or lng changed; compute on destination set + position known; reroute when `offM > 25` on two consecutive fixes **and** `accuracy < offM`, at most once per 5 s; fallback: retry graph load once per new destination; while fallback, retry `findRoute` each fix (≥ 5 s apart) and switch when non-fallback; no off-route reroute on a fallback route; destination cleared → `route: null`.

- [ ] **Step 1: Write failing tests** driving `createRouter` with a fake state object, fake clock and fixture graph:
  - Destination set with a position → `route` set, `destId` matches, `progress.alongM≈0`.
  - Heading-only patch → `findRoute` not called again (spy) and route object unchanged.
  - Two fixes 30 m off with accuracy 10 → reroute; two fixes 30 m off with accuracy 40 → no reroute; reroute again within 5 s → suppressed.
  - `loadJson` rejects → fallback route; next destination → `loadJson` called again.
  - Fallback because start is 200 m away; a later fix 50 m from the graph (≥ 5 s later) → non-fallback route.
  - Destination cleared → `route === null`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement `src/route.js`; update `index.html`, `state.js`, `contract/api.md`, `contract/decisions.md`.
- [ ] **Step 4:** `npm test` → PASS. Start dev server (`node scripts/dev.js --port 3001`), open it, pick JQB with no position: no console errors.
- [ ] **Step 5:** Commit `"Add route module that owns state.route and rerouting"`.

---

### Task 6: Smoothed heading and compass reliability

**Files:**
- Create: `src/heading.js`, `tests/heading.test.js`
- Modify: `src/capture.js` (`writeHeading`, `onIOSOrientation`, lines ~145–185), `contract/api.md` (`user.headingAccuracy`)

**Interfaces:**
- Produces (in `src/heading.js`, pure):
  - `createHeadingFilter({ alpha = 0.25, windowMs = 1500 }) -> { push(deg, tMs) -> smoothedDeg, spreadDeg() -> number|null }` — exponential smoothing on sin/cos; `spreadDeg` = circular standard deviation of raw readings in the window, `null` with < 5 samples.
  - `classifyAccuracy({ iosAccuracy, spreadDeg }) -> 'good'|'fair'|'poor'|null`: iOS value wins when a number (`< 0` → `'poor'`, `< 25` good, `< 45` fair, else poor); otherwise spread `< 10` good, `< 25` fair, else poor; both missing → `null`.
  - `state.user.headingAccuracy` written by capture.js alongside `heading` (null when heading is null).

- [ ] **Step 1: Write failing tests:** smoothing across the 359°→1° wrap stays near 0° (never ~180°); a step from 0° to 90° reaches > 80° within 10 pushes; spread of identical readings is 0; spread of readings alternating ±30° is > 25; `classifyAccuracy` cases for each threshold and `{iosAccuracy:-1}` → `'poor'`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement `src/heading.js`; in capture.js push raw readings through one filter instance, keep the existing throttle on the smoothed value, read `e.webkitCompassAccuracy` on iOS, and write `headingAccuracy` with `heading`.
- [ ] **Step 4:** `npm test` → PASS; dev server loads with no console errors.
- [ ] **Step 5:** Commit `"Smooth compass heading and report its reliability"`.

---

### Task 7: Path compass card (guide.js)

**Files:**
- Create: `src/dial.js`, `tests/dial.test.js`
- Modify: `src/guide.js` (CSS block, card markup in `init`, `render`)

**Interfaces:**
- Consumes: `state.route.progress` (Task 4/5), `state.user.heading` / `headingAccuracy` (Task 6), existing `createTravelTracker`, `formatDistance`, `walkMinutes`, `shortName`, `compassWords`, `shortestRotation` in guide.js.
- Produces (in `src/dial.js`, pure):
  - `dialGeometry({ ahead, user, upDeg, size }) -> { pathD, tip: { x, y, angleDeg }, ringRotationDeg, cardinals: [{ label, x, y }] }`. Scale: dial inner radius = 60 m; user marker at `(size/2, size/2 + 0.32·r)`; points converted with `toLocal` around `user`, rotated by `-upDeg`. If `ahead` is shorter than 2 points, `pathD` is a straight segment toward the next point.
- Card (mockup option B): dial ~156 px left; right column: badge, metres to next move (Space Grotesk ~40/700), move line, meta `"{route m} · {min} min to {name}"`. `upDeg` = compass heading if present; else travel course if known (walking); else 0 (north-up). Move line: `"then " + next.text` (e.g. "then turn left"); `arrive` → `"{name} is ahead"`; `start` → "Walk to the path"; without compass the first clause uses compass points ("head east, then turn left", using `next.bearingDeg`). Badge: good → "Compass ok" (`--success`), fair → "Compass rough" (amber `#B45309` on `#FEF3C7`), poor → "Calibrate compass" (tap → one-line hint "Wave your phone in a figure 8"), heading null → "Compass off" (tap → existing `#compass-btn` click). Fallback route or `state.route === null` → dial draws a straight line to the destination and meta reads "Straight line · no path found". Update the SVG in place (set attributes; no innerHTML per frame). Keep `aria-live="off"` on the counter; dial `role="img"` with an `aria-label` like "Path ahead: 30 m, then turn left".

- [ ] **Step 1: Write failing tests** for `dialGeometry`: with `upDeg` 90 and a route heading east then north, the path's first segment goes up (y decreasing) and the second goes left (x decreasing); with `upDeg` 0 the same route's first segment goes right; the `N` cardinal is at the left for `upDeg` 90; output contains no `NaN`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement `src/dial.js`; rebuild the guide card in `src/guide.js` per the description; remove the old arrow tile and its CSS.
- [ ] **Step 4:** `npm test` → PASS. On the dev server, set a destination and use Simulate walk: card matches mockup B, dial turns with the simulated heading, no console errors. Take a headless screenshot (`msedge --headless=new --screenshot`) of the guide screen for the PR.
- [ ] **Step 5:** Commit `"Replace arrow tile with the path compass"`.

---

### Task 8: Route on the map (map.js)

**Files:**
- Modify: `src/map.js` (route polyline setup ~line 105, `drawLine` ~line 179, `fitGuide`)

**Interfaces:**
- Consumes: `state.route.progress.rest`, `state.route.fallback`, `state.route.points`, `state.route.destId`.
- Behaviour: when a non-fallback route for the current destination exists, draw `rest` as two polylines — white casing (weight 10) under `--accent` (weight 6), `lineCap/lineJoin 'round'`, no dash. Otherwise keep today's dashed straight line. `fitGuide` fits `route.points` bounds when available.

- [ ] **Step 1:** Implement in `src/map.js`.
- [ ] **Step 2:** Dev server: Balme → JQB with Simulate walk; the line follows walkways and shrinks behind the dot; with `data/paths.json` temporarily renamed, the dashed straight line appears and nothing else breaks. Rename it back.
- [ ] **Step 3:** Commit `"Draw the walking route on the map"`.

---

### Task 9: Route in 3D (scene3d.js)

**Files:**
- Modify: `src/scene3d.js` (`makeRoute` ~line 354, route update in `updateCamera` ~lines 955–964)

**Interfaces:**
- Consumes: `state.route.points`, `state.route.fallback`, `state.route.destId`; existing `project(lat, lng, origin)`.
- Behaviour: when a non-fallback route exists, build one merged ribbon mesh along `route.points` (one quad per segment, UVs running along cumulative length so the existing dot texture repeats every 2.2 m), rebuilt only when `route.points` identity changes; width scales with zoom as today (`1.3 * k`, via mesh scale on the ribbon's local width attribute or by rebuilding on large zoom changes — builder's choice, no per-frame rebuild). No route/fallback → today's straight strip.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** Dev server, 3D view, Simulate walk Balme → JQB: dotted ribbon follows the same path as the map; frame rate unchanged in DevTools performance panel (no per-frame geometry rebuild).
- [ ] **Step 3:** Commit `"Follow the walking route in the 3D view"`.

---

### Task 10: Simulate along the route, with a no-compass mode

**Files:**
- Modify: `src/simulate.js`, `tests/simulate.test.js` (create)

**Interfaces:**
- Produces: `stepAlong(points, alongM, stepM) -> { pos, heading, alongM, arrived }` exported from `src/simulate.js` (pure). The module must stay importable in Node (guard `init()` behind `typeof document !== 'undefined'`, as guide.js does).
- Behaviour: when `state.route` exists for the target and is not fallback, tick with `stepAlong` over a snapshot of `route.points` taken at walk start (a reroute during simulation is ignored by the simulator). Otherwise today's `stepToward`. URL flag `?nocompass`: simulate writes `heading: null` and `headingAccuracy: null` so guide uses travel course.

- [ ] **Step 1: Write failing tests:** stepping 1.4·0.25 m at a time along an L route keeps every position within 0.5 m of the polyline; heading equals the current segment's bearing; the final step returns `arrived: true` at the last point.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` → PASS. Dev server with `?nocompass`: standing still the dial is north-up; once walking it turns to the direction of travel; text uses compass points.
- [ ] **Step 5:** Commit `"Simulate walks along the route; add no-compass test mode"`.

---

### Task 11: Arrival at the building and route distances in flow.js

**Files:**
- Modify: `src/flow.js` (`checkArrival` ~line 431, `renderGuide` dNow ~line 502, `markArrived` ~line 737, where `guideStart` is set)

**Interfaces:**
- Consumes: `distanceToPlace` (Task 1), `state.route.lengthM` / `destId` / `fallback`.
- Behaviour: `checkArrival` uses `distanceToPlace(user, dest) <= arrivalRadius(user)`. When guidance starts, store the route length (if the route for that destination is non-fallback) in `guideStart.routeM`; `markArrived` summary uses `guideStart.routeM ?? distance(start, dest)`. The arrival prompt's "Within N m" uses `distanceToPlace`.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** Dev server: Simulate walk to Balme Library and to UG Hospital ("University of Ghana Hospital" in places.json) — both end with the arrival prompt; the arrival screen reads "… in N min from …" with the route distance.
- [ ] **Step 3:** Commit `"Arrive at the building edge and report route distance"`.

---

### Task 12: End-to-end check and docs

**Files:**
- Modify: `README.md` (Data: `npm run fetch-paths`, `data/path-overrides.geojson` and how to report/fix a path; Layout table: `src/route-core.js`, `src/route.js`, `src/dial.js`, `src/heading.js`, `scripts/fetch_paths.js`; Run: `npm test`)

- [ ] **Step 1:** `npm test` → all pass.
- [ ] **Step 2:** Dev server, run the spec's Verification list in order (Balme → JQB first instruction "30 m · then turn left"; dial/map/3D agree; 40 m off-route reroute; `?nocompass`; `paths.json` missing → straight line; arrival at Balme and UG Hospital). Note each result.
- [ ] **Step 3:** Update README.
- [ ] **Step 4:** Commit `"Document walking routes and path overrides"`.
- [ ] **Step 5:** Real-phone check on a Vercel preview deploy is a manual step for the owner (needs HTTPS for compass and GPS); list it in the PR description, don't deploy without being asked.
