# Campus Wayfinder: shared contract

The charter is the source of truth. This file restates its shared contract for the agents. Only the orchestrator changes it, and it tells all four agents when it does.

## data/places.json

`[{id, name, aliases, category, lat, lng, outline: [[lat,lng],…], description, photo}]`

The full schema is in [places.schema.json](places.schema.json). Served statically at `/data/places.json`. Front-end modules load it through `loadPlaces()` from `src/state.js` (decisions.md D2).

## POST /api/locate

Request body (JSON):

```json
{ "image": "<base64 jpeg>", "lat": 5.6506, "lng": -0.1868, "heading": 270, "candidates": ["balme-library", "jqb"] }
```

Response 200:

```json
{ "place_id": "balme-library", "confidence": 0.92, "top3": ["balme-library", "jqb", "great-hall"], "signboard_text": "BALME LIBRARY" }
```

- `image`: JPEG as base64, **without** a `data:` prefix. The server also strips one if present. Max 1024 px on the long edge, quality 0.7 (compressed in the browser).
- `heading`: degrees clockwise from north, or `null` (see Compass below).
- `candidates`: place ids within 300 m of the GPS fix (decisions.md D5).
- `place_id` and every id in `top3` are always members of `candidates`. `confidence` is a number from 0 to 1. `signboard_text` is a string (`""` if none was read).
- Fallback: if Claude's reply fails to parse or validate, or takes longer than 8 s, the server returns 200 with the 3 nearest candidates, `place_id` = the nearest, `confidence: 0`, and `signboard_text: ""`.

## POST /api/confirm

Request: `{ "image": "<base64 jpeg>", "destination_id": "jqb" }`
Response 200: `{ "match": true, "confidence": 0.81 }`

## POST /api/feedback

Request: `{ "place_id": "balme-library", "correct": true }`
Response 200: `{ "ok": true }`. The server logs one JSON line `{place_id, correct, ts}`. Vercel's filesystem is read-only, so the log is the store.

## Errors (all endpoints)

`{ "error": { "code": "bad_input", "message": "…" } }`, with status 400 for bad input, 413 for a body over 4 MB, 502 for a Claude failure (except where `/api/locate` falls back as above), and 405 for a method that isn't POST.

## Shared state: src/state.js

```js
state = {
  user: { lat, lng, heading, headingAccuracy, accuracy, picked },   // heading: degrees from north, or null; headingAccuracy: 'good' | 'fair' | 'poor' | null (null whenever heading is null)
  current: null,       // place object: where the student is (set by B's flow)
  destination: null,   // place object: where they are going (set by B's search)
  candidates: [],      // place objects: top-3 pins when unsure (set by B, drawn by C)
  view: 'map',         // 'map' | '3d' (set by D's #toggle)
  route: null          // walking route; written only by src/route.js (decisions.md D16)
}
get()            // returns the live state object; treat it as read-only
set(patch)       // shallow merge, then calls every subscriber with (state, patch)
subscribe(fn)    // returns an unsubscribe function
loadPlaces()     // memoised fetch of /data/places.json -> Promise<Place[]>
```

`set` merges shallowly. To change one field of `user`, pass the whole object: `set({ user: { ...get().user, heading } })`.

### state.route

Written only by `src/route.js`; every other module reads it and never imports route.js (decisions.md D16). `null` when there is no destination, no position yet, or route.js never loaded: consumers then use the straight-line behaviour.

```js
route = {
  destId,              // id of state.destination this route leads to
  points,              // [{lat,lng}…] full route, from the student to the building
  lengthM,             // metres along points
  simplified,          // Douglas–Peucker (8 m) subsequence of points, for moves and the dial
  legs,                // [{ atM, kind: 'start'|'bear'|'turn'|'around'|'arrive', side: 'left'|'right'|null, text }]
  fallback,            // true: straight line (no graph, no path, or > 150 m from a path)
  firstBitM,           // metres from the student's start to the path (0 on a fallback)
  lastBitM,            // metres of the straight final segment, path to building (0 on a fallback);
                       // over 40 m it is drawn dashed and read as "no mapped path"
  progress: {          // updated on every position fix (a user update whose lat or lng changed); may be null
    alongM, remainingM, offM,
    next: { kind, side, metres, text, bearingDeg },   // next move
    ahead: [{lat,lng}…],                              // next 60 m of route
    rest: [{lat,lng}…],                               // route from the student's projection to the end
  },
}
```

A new object is written on each recompute and each position fix; heading-only updates leave it untouched. route.js recomputes when the destination changes, and reroutes when `offM > 25` on two consecutive fixes whose accuracy is better than `offM` (at most every 5 s; not on a fallback). A fallback route retries a real route on fixes at least 5 s apart.

## Compass

On iOS the compass needs a user tap (`DeviceOrientationEvent.requestPermission()`), wired to `#compass-btn` by B. Until permission is granted, `state.user.heading` is `null`, and every consumer falls back to the direction of travel between the last two GPS fixes that are 3 m or more apart.

## DOM containers (index.html)

`#capture`, `#search`, `#result` (B) · `#map`, `#arrow` (C) · `#scene3d`, `#toggle` (D) · `#compass-btn` (B wires it). `#map` and `#scene3d` share `#viewport`; D shows or hides them from `state.view`.
