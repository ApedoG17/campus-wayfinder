# Campus Wayfinder · UG Legon

A phone web app for finding your way around UG Legon. Search for a building by the name students use, then follow a live compass, a map or a 3D view along the real footpaths. If GPS can't place you, pick where you are or take a photo of the building (Claude vision). When you get there, a photo can confirm you have arrived.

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

Exam reminders (decisions.md D25) also need these, for Production and Preview: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (make a pair with `npm run vapid-keys`), `VAPID_SUBJECT` (a `mailto:` address) and `REMINDERS_CRON_SECRET` (a long random string). contract/api.md says what each is. Never commit their values. Supabase's `pg_cron` calls `POST /api/reminders-send` every minute with `Authorization: Bearer <REMINDERS_CRON_SECRET>`. Without these, reminders can't be turned on, and the rest of the app works.

The `api/*.js` files are serverless functions. `vercel.json` bundles `data/**` with them and sets a Permissions-Policy that allows the camera, geolocation and motion sensors.

## Data

- `data/places.json` holds the campus places, built from OpenStreetMap. Rebuild it with `npm run fetch-places`.
- The format is defined in `contract/places.schema.json`.
- Reference photos for recognition go in `data/photos/<place-id>.jpg`. Set `photo` in places.json to match.
- `data/paths.json` is the walking-path graph (footways, steps and the roads people walk on), also from OpenStreetMap. Rebuild it with `npm run fetch-paths`; it applies `data/path-overrides.geojson` on the way. Routes and the path compass need it; if it is missing the app falls back to a straight line and says "Straight line · no path found".
- `data/map3d.json` is the 3D map data (every building, land areas and named roads, in local metres), also from OpenStreetMap. Rebuild it with `npm run fetch-map3d` (it splits the campus into tiles and retries Overpass). The format is `contract/map3d.schema.json`. If it is missing the 3D view still works, with only the named places as blocks, and says "Detailed 3D map unavailable".
- `data/courses.json` is the list of UG courses (code, title, level), read from UG's exam timetable site (STS). Refresh it with `npm run fetch-courses` each time a new timetable comes out: it adds and updates courses and never removes one. STS lists only courses with an exam, so some are missing. Add or correct one in `data/course-fixes.json`, then run the same command and commit both files. The format is `contract/courses.schema.json`. Search loads it only when a course code is typed, to show the course title. My exams loads it to list courses to tick.
- `data/rooms.json` lists rooms inside buildings (floor, entrance, note) for room-code search ("JQB 19"). It is empty until the room lists from #35 are collected; its `_about` line explains the format. Until a room is in it, search shows "Room 19 (floor not known yet)".
- `data/course-venues.json` lists where and when courses are taught, for course-code search ("DCIT 323"). It is empty until the team builds the lecture-venue table (#34); its `_about` line explains the format. Exam venues come live from `/api/exams`.
- Main Gate is the OSM building "Legon Main Entrance".
- Coordinates still to check on a map: the positions of the four big halls (averaged from their blocks), and the choices for main bank and main bus stop.

### Fixing a place

Wrong category, missing nickname, or the same place listed twice? Edit `data/place-fixes.json` (the `_help` line explains each field), then run `npm run fix-places` and commit both files. For example:

```json
"new-n-block-nnb": { "category": "lecture", "name": "New N Block", "aliases": ["NNB"] }
```

A pin in the wrong spot, the doors students use, or a place that is missing altogether go in the same file. Stand at the spot and read the coordinates from your phone. For example (made-up coordinates):

```json
"add": {
  "example-block": { "name": "Example Block", "category": "lecture", "aliases": ["EXB"], "at": [5.6512, -0.1834] }
},
"fixes": {
  "jqb": { "at": [5.6523, -0.1819], "entrances": [[5.6521, -0.1822, "main door, west side"]] }
}
```

Routes then start and end at a listed door. `npm run fix-places` says so if a door is over 150 m from its building, which usually means a typing mistake.

Place ids are in `data/places.json`. Rebuilding from OpenStreetMap keeps these fixes.

### Names students suggest

Students can suggest another name for a place ("Know it by another name?"). Suggestions wait in Supabase; nothing reaches search on its own. With `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` in `.env.local` (or set in Vercel for the app itself):

```sh
npm run review-suggestions                  # the new ones, with the place name
npm run review-suggestions -- accept <id>   # or: -- reject <id>
```

For an accepted name, add it to that place's `aliases` in `data/place-fixes.json` and run `npm run fix-places`.

### Fixing a wrong or missing path

If a route sends you through a fence, or misses a shortcut everyone uses, note the two places it happened between and roughly where the path should go (a photo or a pin from a map app is plenty) and send it to the developer.

To fix it, open <https://geojson.io>, draw a line with the line tool, and copy the GeoJSON into `data/path-overrides.geojson` (keep it a FeatureCollection). Each feature is a LineString with `properties.action`:

- `"add"` is a missing path. Optional `kind` is one of `footway` (default), `steps`, `minor`, `track`, `tertiary`, `secondary`; it sets how costly the path is to walk. Optional `note` is for your own reminder.
- `"block"` removes every path segment whose two ends lie within 3 m of the line (for a path that is closed or goes through a wall).

The two ends of an added line snap to existing paths within 3 m, and it joins any path it crosses. A block line removes path segments whose both ends lie within 3 m of it, so draw it along the segment you want to close. Then run `npm run fetch-paths` and commit the new `data/paths.json`.

## Use with no signal

"Use it with no signal" on the home screen saves the app, map, places and paths (about 1.4 MB). After adding or removing a file in `src/`, or rebuilding data, run `npm run offline-list` and commit `data/offline.json`; a test fails if the list is out of date.

## Usage counts

Run `scripts/sql/usage_counts.sql` once in the Supabase SQL editor. The app then counts weekly active phones, returning phones, arrivals and kinds of search (decisions.md D34). See them with `npm run usage`, using the same `.env.local` as `review-suggestions`. Until the table exists, nothing is counted and the app works as normal.

## Layout

| Path | What |
|---|---|
| `index.html`, `src/state.js`, `src/geo.js` | Page skeleton, shared state, geo maths |
| `manifest.webmanifest`, `icons/`, `src/install.js` | What makes it installable, and the card that offers it |
| `src/setup.js` | First-open screen that asks for compass, location and camera |
| `src/search.js`, `start.js`, `capture.js`, `flow.js`, `ui.css` | Search, the "I'm at…" picker, camera, screen flow, styles |
| `data/place-fixes.json`, `scripts/place-fixes.js`, `fix_places.js` | Hand corrections to places, and the script that applies them |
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

Photos are shrunk to 1024 px on the phone, sent once for recognition, and never stored. Feedback logs only the place id and yes/no. Exam reminders store the phone's push address and, for each reminder, a random key and a send time. The reminder text stays on the phone. Usage is counted as daily totals only: no ids, search text, places or positions.
