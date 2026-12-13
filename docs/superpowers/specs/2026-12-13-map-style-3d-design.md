# Map-style 3D campus view

Date: 2026-12-13. Status: draft for approval. Builds on the walking-routes work (merged in PR #13).

## Why

The live 3D view looks unfinished. The owner's words: "the 3d is ass". It shows plain white boxes (only the ~200 named buildings) on an empty off-white ground, with a dotted route and one label. You also can't move it: the camera is fully automatic, and the view blocks touch gestures (`touch-action: none`) without handling any.

The owner wants it to look like **Google Maps' clean map-style 3D**, not the photorealistic satellite 3D. That means:
- light grey buildings with soft shading and shadows;
- white roads and footpaths;
- green areas;
- street and building names, and place icons;
- a solid route line;
- a map you can drag, pinch and turn.

A throwaway test on real Legon data confirmed the look and was approved ("build"). Screenshots:
- the test: `Desktop/3d-test-screenshots/1-new-walking-view.png` and `2-new-overview.png`;
- the current view, for comparison: `0-current-3d-for-comparison.png`.

The test code lives at `scratchpad/spike3d/` (`scene.js`). Reuse its ideas, not its code verbatim.

## Goals

- The 3D view looks like the approved test:
  - **All buildings:** every OSM building on campus (~1,000+), not just named places. Light tops, grey walls, soft directional shadows, subtle edges.
  - **Ground:** light grey land. Green for grass, parks, wood and pitches. Blue water. Car parks drawn slightly darker.
  - **Roads and paths:** white roads with a grey edge, widths by road class; thinner white footpaths.
  - **Route:** a solid accent-blue line with a white casing (as on the map), following `state.route`.
  - **Your position:** the blue dot with a white ring, a halo, and the heading cone when a heading is known.
  - **Destination:** the building highlighted in blue, with a dark pin label.
  - **Labels:** street names that follow the road direction, building names, and place icons by category. Labels are decluttered so none overlap, in this priority: destination > place icons > building names (bigger first) > street names.
- **Gestures**, the way people expect from Google Maps:
  - one-finger drag pans;
  - pinch zooms;
  - two-finger twist rotates;
  - two-finger vertical drag tilts.

  On desktop: drag pans, right-drag or Ctrl+drag rotates and tilts, and the wheel zooms.
- **Follow mode:**
  - It starts in today's heading-up camera, which follows you.
  - Any gesture pauses following, and a **Re-centre** button appears.
  - Tapping it eases back to follow mode. Starting a new destination, or "Simulate walk", also re-centres.
- **Smooth on a mid-range Android phone:** about 30 fps or better while moving. It only renders while the 3D view is visible and something changed, as today.

## Non-goals

- Photorealistic 3D, Google 3D Tiles, or any paid map service.
- Terrain or elevation, landmark 3D models, or trees as 3D objects.
- Night mode, indoor maps, or building interiors.
- Changing the 2D map's look (Leaflet). A later project may restyle it to match.

## Anti-goals

- **Choppy on a mid-range phone.** If shadows cost too much, the view must step down rather than stutter.
- **Labels that overlap** or pile up at the screen edges.
- **Gestures fighting the camera:** after you move the map, follow mode must not snap it back while you're looking around.
- **Disagreeing views:** the 3D route, destination or position differing from the map and the compass card.
- **Breaking the rest of the app** when the 3D fails to load (decision D1). The Map view and guidance must keep working.

## Constraints

- No build step. three.js 0.187 comes from the CDN through the existing import map. Addons are allowed from `three/addons/` (e.g. `CSS2DRenderer`, `BufferGeometryUtils`).
- **D1:** each module initialises itself; the 3D must not break other modules.
- **D16:** read `state.route` and never import `route.js`. Read `state.user`, `state.destination`, `state.view` and `state.screen` as today.
- **Load only when needed:** three.js and the 3D data are fetched the first time 3D is opened (or at browser idle time, as today).
- The `#toggle` (Map | 3D) and `#scene3d` containers stay as they are in `index.html` and `ui.css`. So do the top bar, guide card and look-for card over the scene.
- OSM attribution must be visible in the 3D view too, as a small "© OpenStreetMap contributors" in a corner.
- Overpass is flaky (it timed out often during the test). The build script must split the area into tiles, retry, and use a cache, like `fetch_paths.js`.

## Approaches considered

1. **Rebuild the 3D view as a few focused modules (chosen by the owner).** Replace the single 1,155-line `src/scene3d.js` with a small set of files (below), plus a build script for the 3D data. Same containers, toggle and state contract.
2. **Patch the new look into the existing `scene3d.js`.** Less churn at first, but that file is built around plain boxes and a fixed camera. Adding all buildings, areas, gestures and decluttering to it would make it hard to work on.
3. **Switch to a map library (MapLibre GL).** Gestures and a Google-like look come almost for free, but it needs a vector-tile provider (an account, and often fees) and the route drawing redone. Rejected.

## Design

### 1. Data: `scripts/fetch_map3d.js` → `data/map3d.json`

- **Same bbox and endpoints as `fetch_places.js`.** The area is fetched in 4 quadrant tiles, each retried up to 3 times across both endpoints. `--raw <dir>` caches responses, and nothing is written if a tile is still missing after retries.
- **Buildings:** `way["building"]` and `relation["building"]` (outer rings).
  - Keep `name`, `building`, `building:levels`, `height`, and the footprint (6 dp, closing point dropped).
  - Drop footprints under 12 m².
- **Areas:** landuse (grass, meadow, forest, recreation_ground, village_green, farmland, residential, commercial, retail, industrial), leisure (park, garden, pitch, stadium, track, playground, swimming_pool), natural (wood, scrub, grassland, water), and amenity=parking.
  - Each area is stored with a **class**: `grass`, `park`, `pitch`, `wood`, `water`, `parking` or `builtup`.
- **Roads:** every `highway` way the 2D/3D map should show, stored with a class (`major`, `road`, `service`, `path`) and its name. Roads come from this file, not `paths.json`: that file has no names, and it leaves out the N4.
- **Output format** (compact):
  ```json
  { "version": 1, "built": "…", "origin": {"lat":5.6506,"lng":-0.1869},
    "buildings": [[levelsOrNull, heightOrNull, nameOrNull, [x,z, x,z, …]], …],
    "areas": [[class, [x,z, …]], …],
    "roads": [[class, nameOrNull, [x,z, …]], …] }
  ```
  - Coordinates are pre-projected to local metres (x east, z south, relative to `origin`) and rounded to 0.1 m, so the phone does no projection work.
  - Size budget: ≤ 250 KB gzipped (`paths.json` is 57 KB).
- **Schema:** `contract/map3d.schema.json`.

### 2. Modules (replacing `src/scene3d.js`)

- **`src/scene3d.js`:** the entry point and the only module `index.html` loads.
  - It keeps today's job: lazy-load three.js, render the `#toggle` buttons, and show or hide by `state.view` / `state.screen`. It also runs the render loop (only while visible and something changed).
  - It wires the parts below together and owns the camera's follow and free modes.
- **`src/map3d/world.js`:** builds the scene from `map3d.json` and `places.json`. Ground, areas merged per class, roads merged per class (casing and fill), buildings merged into one mesh with vertex colours (top vs wall), and their edges. Kept to a few draw calls.
- **`src/map3d/overlay.js`:** the route ribbon, the user marker and the destination highlight. Rebuilt from `state.route` / `state.destination` only when those change.
  - The walked part of the route is hidden, matching the map: it draws `progress.rest`.
  - The final segment is dashed when `lastBitM > 40`.
  - Fallback routes are drawn dashed and straight.
- **`src/map3d/labels.js`:** label and icon placement, using DOM elements positioned in screen space (`CSS2DRenderer` or the same idea hand-rolled).
  - It declutters greedily by the priority in the goals, at most every 150 ms while the camera moves, and once more when it stops.
  - Street names are rotated to the road direction and kept upright.
  - Place icons are small SVG glyphs per category, not letters: bank, food, library, health, hall, transport, religious, sports, admin.
- **`src/map3d/gestures.js`:** pointer and touch handling with nothing from three.js. It turns pointer events into `pan(dx, dy)`, `zoom(factor, cx, cy)`, `rotate(deg)` and `tilt(deg)` calls and reports when a gesture starts.
  - Pure maths so it can be tested in Node: the state from two touch points, the pinch scale, twist angle and tilt.
- **`src/map3d/camera.js`:** the camera rig (a target point, distance, heading and pitch), with limits.
  - Distance 120–1,600 m; pitch 25°–70° (90° would be top-down, which isn't needed).
  - Smooth easing between rigs.
  - `followPose(user, route, heading)` keeps today's behaviour: heading-up, you in the lower part of the screen, and the destination framed when it fits.

### 3. Follow vs free camera

- **Follow** is the default when guidance starts, and when "Re-centre" is tapped.
- Any gesture switches to **free**. The camera then stays where you leave it while your position and the route keep updating.
- In free mode, a round **Re-centre** button (a target icon, 44 px, white, bottom-right above the guide card) shows. Tapping it eases back to follow over about 0.6 s.
- A new destination, or starting "Simulate walk", also returns to follow.

### 4. Look (from the approved test)

| Element | Value |
|---|---|
| Background / land | `#ECEEF1` / `#E9EBEE` |
| Grass / park / pitch / wood | `#CFE8C4` / `#C3E3B5` / `#B9DDB0` / `#B5D6A6` |
| Water | `#AAD3F7` |
| Car park / built-up land | `#E6E8EB` / `#ECEAE6` |
| Road fill / edge | `#FFFFFF` / `#CFD3D9` |
| Footpath fill / edge | `#FDFDFD` / `#DFE2E6` |
| Building top / wall / edge | `#F6F7F9` / `#D8DBE1` / `#C3C7CF` (edges at 55% opacity) |
| Destination top / wall | `#8FA5FF` / `#5D78F5` |
| Route / casing | `#3B5BFD` (ui-spec `--accent`) / `#FFFFFF` |

- **Lighting:** a hemisphere light (sky `#FFFFFF`, ground `#C9CED6`, 1.7) plus a warm directional sun (`#FFFAF2`, 2.2) casting PCF soft shadows. The sun stays to the side of the view, so shadows fall across the ground.
- **Building heights:** `height` tag, then `building:levels × 3.3 m` (capped at 12 levels), then `dormitory` → 16 m, then by footprint area (> 2,500 m² → 12 m, > 800 → 9, > 200 → 6.5, else 4.5). The destination is drawn at least 14 m tall.
- **Label typography:** Inter. Street names 10.5/500 `#70757A`; building names 11/500 `#5F6368`, wrapping at 120 px; key places 12/600 `#202124`; destination pin as in the test (ink pill, white 12/700).

### 5. Performance plan

- **Few draw calls:** areas per class, roads per class (×2 for casing), buildings, edges, route, user, destination. About 20 in all.
- **Rebuild only on change.** The world is built once. The overlay rebuilds only when `state.route.points` identity, the destination, or the walked portion changes (throttled to once a second).
- **Shadows:** a 2048 shadow map, following the camera target.
- **Adaptive quality:** if the average frame time stays above 40 ms for 2 s, step down in this order:
  1. turn shadows off;
  2. drop the pixel ratio to 1;
  3. hide building edges.

  Never step back up during the session.
- **Label work:** throttled as above. Only the labels in view are positioned.

### 6. Removal and compatibility

- Today's `scene3d.js` functions exported for tests (`heightFor`, `computeOrigin`, `project`, `buildRibbon`, `polygonArea`, `outlineToLocal`, `footprintExtent`, `isKeyPlace`) are removed or moved. Their tests are updated or replaced.
- `contract/ui-spec.md` → "D 3D" is rewritten to describe the new look and gestures. `decisions.md` gets **D17**: 3D data comes from `data/map3d.json`, built by `scripts/fetch_map3d.js`; gestures put the camera in free mode; the Re-centre button returns it to follow.
- The README's Data and Layout sections are updated.

## Testing

- **Node tests** (`node --test`):
  - `gestures.js` maths: pinch scale, twist angle, tilt from a two-finger vertical move, pan delta.
  - `camera.js`: limits clamp; `followPose` puts the user in the lower third, heading-up.
  - The `map3d.json` builder: classes, the area filter, rounding, the size budget, and failure when a tile is missing.
  - Label declutter: overlapping boxes rejected, priority order kept.
- **Browser checks** (headless Edge + swiftshader, as in the test):
  - screenshots of the follow view and the overview for Balme → JQB, matching the test's look;
  - a drag, then Re-centre, works;
  - the no-route fallback works;
  - the 3D failing to load (rename `map3d.json`) leaves the Map view working.
- **Real phone** (owner, on production after merge): smooth while walking, pinch and drag feel natural, no overlapping labels.

## What's left to the builder

- Exact icon glyphs, as long as they're simple SVG, single colour on a coloured circle, 18 px.
- Easing curves and gesture thresholds (e.g. how far a twist must go before it counts as rotating rather than pinching).
- Whether labels use `CSS2DRenderer` or a hand-rolled overlay.
- Shadow-camera fitting details.

## Decisions settled after review (designer's calls)

1. **Destination → building.** Highlight every `map3d.json` building whose footprint centroid lies inside the destination's `places.json` outline, or whose footprint contains the place's centroid. If none match and the place has an outline, extrude that outline (≥ 14 m) as the highlight. With no outline, show the pin only. No OSM id is needed in the data.
2. **Label sources.**
   - Places from `places.json` with an icon category or a description get an icon plus a short name: the first alias of 16 characters or fewer, else the name.
   - Other named OSM buildings get a text label only.
   - A building label is skipped when its footprint contains a labelled place, so there are no duplicates.
3. **Covered screen areas.** The parts hidden by the top bar and the bottom cards are measured live (`#guide-top` bottom edge; top of the `main#app` overlay), not hard-coded. They're re-measured on resize and when the cards change size.
   - The follow camera frames the visible band, as today.
   - Labels are never placed under the bars.
   - The Re-centre button sits 12 px above the top of the card stack.
4. **No position fix.** The view starts in free mode at an overview: the destination if there is one, else the campus centre. Re-centre stays hidden until there's a fix. After a fix, gestures and Re-centre work as described.
   - In follow mode the heading is eased and ignores changes under 2°.
   - A rotation made in free mode stays until Re-centre.
5. **Size and load.**
   - 250 KB gzipped is a target, not a hard gate. If it's exceeded, footprints are simplified first (0.5 m tolerance).
   - The world is built progressively: ground, areas and roads first, then buildings in chunks of about 200 per frame. Opening 3D never freezes the page.
   - fps is measured from rAF frame times. That same measure drives the adaptive step-down.
6. **Rings and layering.**
   - Inner rings (courtyards) are kept as holes, for both buildings and areas.
   - Area draw order, bottom to top: builtup < parking < grass < wood < park < pitch < water. Each is a fixed small height above the ground; roads sit above areas, and the route above roads.
7. **Roads shown, and widths.**
   - `major` = trunk/primary/secondary/tertiary (+ links), drawn 12 m wide (trunk 16 m).
   - `road` = unclassified/residential/living_street, 7 m.
   - `service` = service/track, 4.5 m.
   - `path` = footway/path/pedestrian/steps/cycleway, 2.2 m.
   - Ways tagged `tunnel=yes` are skipped. Casing is drawn as ribbons plus round vertex discs, as in the test.
8. **Route width.**
   - Fixed in metres: 4.6 m fill, 7 m white casing. When the camera is beyond 700 m it's rebuilt once at double width, so it stays visible when zoomed out. That's two width bands, never rebuilt per frame.
   - The first bit (you to the path) is drawn like the rest of the route. The dashed last bit and fallback routes share one dash style.
9. **`map3d.json` missing.** The Map | 3D toggle stays. The 3D builds buildings from the `places.json` outlines (named places only) on plain ground, with the route, you and the destination as normal. A small "Detailed 3D map unavailable" note sits in the attribution corner. Nothing else breaks.
10. **Desktop and browser gestures.**
    - Right-drag, or Ctrl/⌘ + left-drag: horizontal movement rotates, vertical movement tilts. The context menu is suppressed on the 3D canvas only.
    - The browser's page pinch-zoom is disabled only on the 3D canvas (`touch-action: none`), as today. The cards and the rest of the page are unchanged.
