# Campus Wayfinder · UG Legon

A phone web app for freshers. Take a photo and the app works out which building you are at (Claude vision, plus GPS and compass). Then pick a destination and follow a live arrow, a map or a 3D view. When you get there, a second photo confirms you have arrived.

## Run locally

```sh
npm install
echo ANTHROPIC_API_KEY=your-key > .env.local   # never commit this file
npm run dev                                    # http://localhost:3000
```

Run the tests with `npm test` (Node 20 or later, no extra setup). To try the guide without walking, open the app, pick a destination and tap "Simulate walk". Add `?nocompass` to the URL (for example `http://localhost:3000/?nocompass`) to simulate a phone with no compass: the dial then points along your direction of travel, and the text uses N, E, S, W.

Without a key the app still runs: `/api/locate` falls back to the 3 nearest places, and `/api/confirm` returns 502, so the app offers "I'm here" instead.

The camera, GPS and compass need HTTPS on a real phone. Test on the deployed URL, or tunnel the dev server over HTTPS.

## Deploy (Vercel)

```sh
npx vercel login
npx vercel env add ANTHROPIC_API_KEY   # Production and Preview
npx vercel --prod
```

The `api/*.js` files are serverless functions. `vercel.json` bundles `data/**` with them and sets a Permissions-Policy that allows the camera, geolocation and motion sensors.

## Data

- `data/places.json` holds the campus places, built from OpenStreetMap. Rebuild it with `npm run fetch-places`.
- The format is defined in `contract/places.schema.json`.
- Reference photos for recognition go in `data/photos/<place-id>.jpg`. Set `photo` in places.json to match.
- `data/paths.json` is the walking-path graph (footways, steps and the roads people walk on), also from OpenStreetMap. Rebuild it with `npm run fetch-paths`; it applies `data/path-overrides.geojson` on the way. Routes and the path compass need it; if it is missing the app falls back to a straight line and says "Straight line · no path found".
- `data/map3d.json` is the 3D map data (every building, land areas and named roads, in local metres), also from OpenStreetMap. Rebuild it with `npm run fetch-map3d` (it splits the campus into tiles and retries Overpass). The format is `contract/map3d.schema.json`. If it is missing the 3D view still works, with only the named places as blocks, and says "Detailed 3D map unavailable".
- Main Gate is the OSM building "Legon Main Entrance".
- Coordinates still to check on a map: the positions of the four big halls (averaged from their blocks), and the choices for main bank and main bus stop.

### Fixing a wrong or missing path

If a route sends you through a fence, or misses a shortcut everyone uses, note the two places it happened between and roughly where the path should go (a photo or a pin from a map app is plenty) and send it to the developer.

To fix it, open <https://geojson.io>, draw a line with the line tool, and copy the GeoJSON into `data/path-overrides.geojson` (keep it a FeatureCollection). Each feature is a LineString with `properties.action`:

- `"add"` is a missing path. Optional `kind` is one of `footway` (default), `steps`, `minor`, `track`, `tertiary`, `secondary`; it sets how costly the path is to walk. Optional `note` is for your own reminder.
- `"block"` removes every path segment whose two ends lie within 3 m of the line (for a path that is closed or goes through a wall).

The two ends of an added line snap to existing paths within 3 m, and it joins any path it crosses. A block line removes path segments whose both ends lie within 3 m of it, so draw it along the segment you want to close. Then run `npm run fetch-paths` and commit the new `data/paths.json`.

## Layout

| Path | What |
|---|---|
| `index.html`, `src/state.js`, `src/geo.js` | Page skeleton, shared state, geo maths |
| `src/capture.js`, `search.js`, `flow.js`, `ui.css` | Camera, search, screen flow, styles |
| `src/map.js`, `guide.js`, `simulate.js` | Leaflet map, guide card, simulated walk |
| `src/route-core.js`, `route.js` | Walking routes: path search and turn legs (no DOM), and the module that keeps `state.route` up to date |
| `src/dial.js`, `heading.js` | The path-compass dial, and the compass/course heading logic |
| `src/scene3d.js` | Map-style 3D view: loads three.js, owns the camera (follow and free modes), the render loop and the Re-centre button |
| `src/map3d/*` | The 3D parts: `world.js` (ground, areas, roads, buildings), `overlay.js` (route, you, destination), `labels.js` and `icons.js` (decluttered labels), `gestures.js`, `camera.js`, `quality.js` (adaptive quality) |
| `api/locate.js`, `confirm.js`, `feedback.js` | Claude vision endpoints, feedback log |
| `contract/` | API, data schema, UI spec, decisions, mockup renders |
| `scripts/dev.js`, `fetch_places.js` | Local server, OSM import of places |
| `scripts/fetch_paths.js`, `paths-lib.js` | OSM import of walking paths, and its pure helpers |
| `scripts/fetch_map3d.js`, `map3d-lib.js` | OSM import of the 3D map data, and its pure helpers |
| `data/path-overrides.geojson` | Hand-drawn path fixes |
| `tests/` | `node --test` suites for routing, heading, dial and geo maths, and the 3D view (`map3d-*`: data import, camera, gestures, labels, overlay, quality, world) |

## Credits

Place data and map tiles are © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. The data is available under the Open Database License (ODbL).

## Privacy

Photos are shrunk to 1024 px on the phone, sent once for recognition, and never stored. Feedback logs only the place id and yes/no.
