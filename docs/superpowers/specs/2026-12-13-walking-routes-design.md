# Walking routes and the path compass

Date: 2026-12-13. Status: draft for approval.

## Why

Today every part of guidance points in a straight line from the student to the destination: the arrow in `#arrow` (guide.js), the dashed line on the map (map.js), the dashed strip in 3D (scene3d.js), the simulated walk (simulate.js) and the distances and walk times. On UG Legon that line crosses buildings, fences and gutters, and it disagrees with the walkways a fresher can actually see in front of them. From Balme Library to JQB the straight line is about 500 m; the real walk is about 740 m and starts by heading east, then turning left.

The owner's aim: guidance must follow the right walkways and pathways, and the direction cue must be accurate and impossible to misread. A lone arrowhead pointing at the next turn is ambiguous ("go straight 30 m then left" looks like "go ahead-left"), so the arrow tile becomes a compass dial that draws the real shape of the path ahead.

## Goals

- Every guided walk follows mapped walkways and campus roads, from the student's position to the destination building.
- The guide card's main visual is a **path compass**: a dial, heading-up, showing the shape of the next ~60 m of route with the student at the centre-bottom. Facing the right way, the path runs straight up.
- Text instructions describe the next real move: "30 m · then turn left", plus the total "740 m · 10 min to JQB".
- Map and 3D views draw the same route the dial uses. All three always agree.
- Off-route detection and silent rerouting when the student strays about 25 m from the route.
- The compass is trustworthy: smoothed, and the card says when it isn't reliable.
- Missing shortcuts and wrong paths can be fixed by editing a data file in the repo; the owner reports them, the developer (Claude) edits.

## Non-goals

- No in-app path editor. (Owner's decision: they report, Claude edits the file.)
- No routing server or third-party routing API. (Owner's decision: routing runs on the phone.)
- No voice guidance, no indoor routing, no accessibility-specific routing (step-free) in this round.
- No change to photo recognition, places data, tiles or feedback storage. Those are later projects.

## Anti-goals (would make this a failure even if it works)

- A route that sends people along the N4 highway or a path tagged `foot=no`.
- The dial, the map line and the text disagreeing about which way to go.
- Guidance that breaks when routing fails. A straight-line fallback must always exist.
- A dial that jitters or spins so much it is unreadable while walking.
- Noisy instructions: announcing a "turn" for every 3 m zigzag in the OSM footpath.

## Constraints

- No build step. Plain ES modules loaded by separate `<script type="module">` tags (decisions.md D1). A broken module must not take the rest down.
- Mid-range Android is the target device. Route computation must finish in well under 100 ms on the phone, and the data download should stay small (target under 150 KB gzipped).
- Shared state goes through `src/state.js`. Shared geo maths lives in `src/geo.js`.
- The UI follows `contract/ui-spec.md` tokens (Inter, Space Grotesk, `--accent #3B5BFD`, card radii, 44 px touch targets).
- OSM data is ODbL: credit stays as it is in the README and map attribution.

## Data we have (checked 2026-12-13)

From Overpass, `highway=*` ways inside the places bbox (5.635,-0.2 → 5.665,-0.175): 995 ways, about 150 km, including 10 km `footway`, 19 km `path`, 48 km `service`, 41 km `residential`. Excluding `trunk`/`trunk_link` and `foot=no`, 92% of the 5,456 nodes form one connected component; 13 small islands make up the rest. Every place in `data/places.json` is within 100 m of a walkable way (321 of 345 within 50 m); the big halls sit 65–80 m from the nearest mapped way.

Footpaths contain short zigzags (legs of 3–16 m). A turn detector working on raw vertices reported a right turn where the true first move is a left. Simplifying the route first (Douglas–Peucker, 8 m) fixed it.

## Approaches considered

1. **Pre-built path graph, routed on the phone (chosen by the owner).** A build script turns OSM walkways into `data/paths.json`; the browser runs the shortest-path search. Instant rerouting, no service or key, works on patchy data, and a hand-edit overrides file lets us fix campus-specific paths.
2. **Third-party routing API** (e.g. OpenRouteService). Less code, but needs a key, a network call per reroute, usage limits, and campus paths can't be fixed by us.
3. **Our own server route endpoint.** Same graph as 1 but in `api/route.js`; adds latency and a server dependency for no gain.

For the direction cue, three designs were mocked on real data (fixed turn sign; path compass; turn sign + facing check). **The owner picked the path compass.** Mockup: `.superpowers/brainstorm/*/content/guide-real-v4.html`, option B.

## Design

### 1. Path data: `scripts/fetch_paths.js` → `data/paths.json`

- Same pattern as `scripts/fetch_places.js`: Overpass query over the same bbox and endpoints, `--raw <file>` to cache the response, validation before writing, exits non-zero and writes nothing if invalid.
- Query: `way["highway"]` in the bbox. Keep `footway, path, pedestrian, steps, living_street, service, residential, unclassified, track, tertiary, tertiary_link, secondary, secondary_link`. Drop `trunk`, `trunk_link`, `motorway*`, anything with `foot=no` or `access=private` (unless `foot=yes`), and `area=yes` polygons.
- Cost per metre (lower is preferred): footway/path/pedestrian 1.0, steps 1.2, living_street/service/residential 1.15, unclassified/track 1.2, tertiary 1.4, secondary 1.6. These are starting values, tuned by eye on a few known walks.
- Output format, compact, for fast download and parse:
  ```json
  { "version": 1, "built": "2026-12-13T…Z", "source": "OSM via Overpass + data/path-overrides.geojson",
    "nodes": [[lat, lng], …],            // index = node id, 6 decimal places
    "edges": [[a, b, costClass], …] }   // undirected; length is computed on load
  ```
  Only the largest connected component is kept, after overrides are merged and islands within 15 m of it have been joined by a short connector edge.
- `contract/paths.schema.json` documents it, like places.schema.json.

### 2. Hand fixes: `data/path-overrides.geojson`

- A GeoJSON FeatureCollection the developer edits (by hand or in geojson.io) when the owner reports a problem.
- `LineString` with `properties.action: "add"`: a missing walkway or shortcut. Optional `properties.kind` (default `footway`) sets its cost; optional `properties.note` says who reported it and when.
- `LineString` with `properties.action: "block"`: removes graph edges this line overlaps within 3 m (fenced-off paths, closed gates).
- New lines are snapped into the graph at their ends and at crossings within 3 m.
- `fetch_paths.js` merges this file every build. Re-running the script with `--raw` cached data rebuilds without hitting Overpass.

### 3. Routing on the phone: `src/route.js` (new)

- Exports `loadGraph()` (memoised fetch of `/data/paths.json`, builds adjacency and edge lengths), `findRoute(from, toPlace)` and `routeInfo(route, position)`.
- Start: snap the student's position to the nearest point on any edge (not just the nearest node), splitting that edge virtually. The route begins with a straight "first bit" from the student to that snap point, drawn and measured like the rest, so a student starting 40–150 m from a path (e.g. inside a hall) is on the route from the first fix. When the first bit is longer than 15 m the first move reads "Walk to the path" (or "Head east to the path" without a compass).
- End: the destination place. If it has an outline, the target is the point on the graph closest to the outline; otherwise closest to its centroid. The route ends with a straight "last bit" from that graph point to the nearest point on the building's outline (or the centroid if there is no outline). The last bit is drawn the same as the rest.
- Search: A* with straight-line distance as the heuristic, over cost-weighted edges.
- Result: `{ points: [{lat,lng}…], lengthM, legs, simplified }` where `simplified` is the Douglas–Peucker (8 m) version used for instructions and the dial, and `legs` is the list of moves derived from `simplified`: a turn is a vertex whose heading changes more than 30°; 30–60° is "bear left/right", 60–150° is "turn left/right", over 150° is "turn around".
- `routeInfo` projects the current position onto the route and returns distance along it, distance remaining, the next move and the metres to it, the 60 m of route ahead, and the distance off the route.
- Fallback: if the graph fails to load, or no route is found, or the snap distance from the student to the graph is over 150 m, return a straight-line route `{ points: [from, dest], fallback: true }`. Every consumer handles it the same way.

### 4. Shared state

- New field `state.route`, written only by **route.js** (it self-initialises like other modules and subscribes to `destination` and `user`). Consumers (guide.js, map.js, scene3d.js, simulate.js, flow.js) read it from state and never import route.js, so a broken route.js can't take guidance down (D1). Shape:
  ```js
  route = { destId, points, lengthM, legs, simplified, fallback,   // set on each (re)compute
            progress: { alongM, remainingM, offM,                   // updated on every position fix
                        next: { kind, side, metres, text },         // next move
                        ahead: [{lat,lng}…] } }                     // next 60 m of route
  ```
  If route.js never loads, `state.route` stays null and every consumer uses today's straight-line behaviour.
- A **position fix** is a `user` update where lat or lng changed; heading-only updates are ignored by route.js (the dial rotates from `state.user.heading` directly).
- Compute when a destination is set and the user has a position.
- **Reroute** when `offM` is over 25 m on two consecutive position fixes, **and** GPS accuracy is better than `offM` (a fix that might simply be inaccurate never triggers a reroute). At most one reroute every 5 s.
- **Fallback recovery:** if the graph failed to load, retry once per new destination (the loader resets on failure, like `loadPlaces`). While on a fallback route, try a real route again on each position fix (throttled to every 5 s) and switch to it as soon as one is found, e.g. when the student comes within 150 m of a path. Off-route rerouting doesn't apply to a fallback route.
- `contract/api.md` and `decisions.md` get a new entry (D16) for `state.route`, route.js ownership and the "read from state, never import" rule. This work counts as the orchestrator for those edits.

### 5. Path compass in `#arrow`: guide.js

- The 76 px arrow tile becomes a **dial of about 156 px**, the left side of the guide card, as in mockup option B.
- Heading-up: the dial's ticks and N/E/S/W rotate with the heading; N in red.
- Inside: the 60 m of route ahead (from `routeInfo`), drawn as a thick `--accent` line with a white casing, ending in a small arrowhead in the direction of travel; the student is a dark arrow marker at centre, lower third, pointing up.
- Right side: a compass status badge, the metres to the next move in Space Grotesk ~40/700, the move text ("then turn left", "then bear right", "JQB is ahead" on the last leg), and the total "740 m · 10 min to JQB" (walk minutes = route metres ÷ 80, rounded up).
- Drawn as inline SVG, updated in place (no re-creating DOM every fix). Rotation is animated with the existing shortest-rotation helper.
- **No usable compass** (heading null): the badge reads "Compass off" with the existing enable flow, and the text uses compass points ("head east, then turn left").
  - Standing still, or before two GPS fixes 3 m apart exist: the dial is **north-up**.
  - Walking: the dial turns to the **direction of travel** from GPS (the existing tracker in guide.js), so the path runs up when the student is walking along it. The ring's N marker shows which mode it's in.
  - Testing: simulate.js writes `heading`, so it always looks like a working compass. Add a "no compass" toggle to the simulate controls (or a `?nocompass` URL flag) so the fallback can be tested on the dev server.
- **Fallback (straight) route**: the dial shows a straight line to the destination and the badge or meta line notes "Straight line · no path found".
- `prefers-reduced-motion`: no rotation animation.

### 6. Compass reliability: capture.js

- Smooth the heading with a circular low-pass filter (exponential smoothing on sin/cos) before writing state; keep the existing throttle.
- Track reliability:
  - iOS: `webkitCompassAccuracy` (degrees; negative = invalid). Under 25° = good, under 45° = fair, otherwise poor.
  - Android/other: the circular spread of the last ~1.5 s of readings while the phone is roughly still. Large spread = poor.
- New field `state.user.headingAccuracy`: `'good' | 'fair' | 'poor' | null`. The badge on the dial shows "Compass ok" (green), "Compass rough" (amber), "Calibrate compass" (amber, tap shows a one-line hint: wave the phone in a figure 8).
- Poor accuracy does not hide the dial; it only changes the badge.

### 7. Map: map.js

- Replace the straight dashed line with a solid route polyline from `state.route.points`: `--accent`, weight 6, round joins, white casing underneath (matches the mockup). The part already walked is not drawn.
- When there's no route yet or it's a fallback, keep today's dashed straight line, so a fallback looks different from a real route.
- Fit bounds to the route, not just user and destination.

### 8. 3D: scene3d.js

- Replace the single stretched strip with a strip along the route polyline (a merged ribbon of segments). Rebuild only when `state.route` changes, not per frame. Keep the existing dotted texture and colours.

### 9. Simulate walk: simulate.js

- Walk along `state.route.points` at 1.4 m/s instead of straight to the destination. Heading = bearing of the current segment. If there's no route, keep today's straight walk.

### 10. Distances elsewhere

- flow.js arrival check: change from "distance to the centroid" to **"distance to the building"**: 0 if inside the outline, else the distance to the nearest outline edge; centroid only when there's no outline. Same radius rule as today (max(15 m, accuracy capped at 50 m)). Without this, big buildings (Balme reaches 81 m from its centroid, UG Hospital 148 m) would never trigger arrival at the route's end. The geometry helper goes in geo.js.
- simulate.js stops at the route's end, which is on the outline, so the simulated walk triggers arrival.
- The guide screen, look-for card and arrival summary ("740 m in 10 min from Balme Library") use route length when available.
- search.js result rows keep straight-line distance for now (routing every result is wasteful); noted as a possible later change.

## What's left to the builder

- Exact cost values and the island-joining threshold, tuned against a few known walks (Balme → JQB, Main Gate → Great Hall, Akuafo → Night Market).
- How the dial's path is scaled when the next move is further than 60 m (show the straight line to the edge) or the route ahead is very short.
- Exact SVG construction and update strategy, as long as it doesn't rebuild DOM per fix.
- Tests: there is no test setup. Pure functions (route search, simplification, leg detection, `routeInfo`) should get a small Node test file run with `node --test`, using fixture graphs and a cached slice of the real data.

## Verification

- `node --test` passes for the routing functions.
- On the dev server with "Simulate walk", Balme → JQB: the route follows walkways, first instruction is "30 m, then turn left", the dial, map and 3D show the same path, and the simulated dot stays on the line.
- A deliberately bad position (off the route by 40 m, with good accuracy) reroutes on the second fix, within the 5 s throttle.
- With the compass off ("no compass" toggle): standing still the dial is north-up; walking, it turns with the direction of travel; the text uses compass points.
- Simulated walk to Balme Library and to UG Hospital ends with the arrival prompt.
- With `paths.json` missing, guidance falls back to the straight line, with no console errors breaking other modules.
- Real-phone check on the deployed preview before shipping.
