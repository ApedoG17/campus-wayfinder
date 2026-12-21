# Campus Wayfinder: shared contract

The charter is the source of truth. This file restates its shared contract for the agents. Only the orchestrator changes it, and it tells all four agents when it does.

## data/places.json

`[{id, name, aliases, category, lat, lng, outline: [[lat,lng],…], entrances?, description, photo}]`

`entrances` is optional: `[{lat, lng, name?}]`, the doors students use (decisions.md D31).

The full schema is in [places.schema.json](places.schema.json). Served statically at `/data/places.json`. Front-end modules load it through `loadPlaces()` from `src/state.js` (decisions.md D2).

## data/rooms.json

`{ "<place_id>": { "<room>": { "floor": "First floor", "entrance": "north door", "note": "" } } }`. Keys starting with `_` are ignored. The file is empty until the room lists from #35 are collected. Room names are matched ignoring case, spaces and a leading "Room". Served statically. `loadRooms()` in `src/state.js` loads it for room-code search (decisions.md D27). `loadVenueAliases()` loads `data/venue-aliases.json` for the building part of a room code.

## data/course-venues.json

`{ "DCIT204": [{ "kind": "lecture", "day": "Mon", "time": "09:30", "place_id": "jqb", "room": "19" }] }`. The key is the course code in capitals with no space. `kind` is lecture, tutorial or lab. `day` is Mon to Sun. `time` is 24 h HH:MM, Ghana time. `place_id` is from places.json, and `room` is optional. Keys starting with `_` are ignored.

The file is empty until the team's lecture-venue table exists (decision on #34). Served statically. `loadCourseVenues()` in `src/state.js` loads it for course-code search (decisions.md D28), which also calls `GET /api/exams` with the one course code.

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
Response 200: `{ "match": true, "confidence": 0.81 }`. `confidence` (0 to 1) is how sure Claude is of the verdict. The app counts a match under 0.6, or a "no" under 0.75, as unsure and asks for another photo (D29).

## POST /api/feedback

Request: `{ "place_id": "balme-library", "correct": true }`
Response 200: `{ "ok": true }`. The server logs one JSON line `{place_id, correct, ts}`. Vercel's filesystem is read-only, so the log is the store.

## GET /api/exams

Exam date, time and venues for the student's papers (#38), read live from UG's Student Timetable System (STS, `https://sts.ug.edu.gh/timetable`).

Request: `GET /api/exams?codes=DCIT204,UGRC210`. From 1 to 12 comma-separated course codes, case ignored. Each one is 3 to 5 letters and 3 digits, optionally followed by a batch suffix (`UGRC210-Batch-1`). There is **no index-number parameter**: the index number never leaves the phone.

Response 200:

```json
{
  "papers": [
    {
      "course": "UGRC210",
      "code": "UGRC210-Batch-1",
      "title": "ACADEMIC WRITING II - MAIN CAMPUS ONLY - BATCH 1",
      "date": "2026-09-16",
      "time": "07:30",
      "venues": [
        { "name": "JONES QUARTEY BLDG. (FIRST FLOOR)", "from": "22272513", "to": "22379532",
          "place_id": "jqb", "kind": "place", "note": null, "detail": "First floor" }
      ]
    }
  ],
  "not_found": ["ZZZZ999"],
  "unreachable": [],
  "source": "sts",
  "fetched_at": "2026-12-16T07:40:00.000Z"
}
```

- `course` is the code the student typed and `code` is STS's code for the paper. A plain code also returns that course's batch papers (`UGRC210` gives `UGRC210`, `UGRC210-Batch-1` and `UGRC210-Batch-2`), because STS only returns the batches when they are asked for by name.
- `date` is `YYYY-MM-DD` and `time` is 24-hour `HH:MM`, both in Ghana time (UTC+0). Either is `null` if STS's text can't be read.
- `venues`: every venue for the paper, in STS's order. `from`/`to` is the index-number range as strings, or `null` when STS gives no range. The app picks the student's venue on the phone. `place_id`, `kind`, `note` and `detail` come from `matchVenue()` in `src/venues.js`, and `place_id` is `null` when no building matched.
- A course that sits more than once (same `code`, a different `date` or `time`) gives one paper per sitting.
- `not_found`: typed codes with no paper on STS. This is not an error. A code whose only batches are in `unreachable` is left out of `not_found`.
- `unreachable`: batch codes STS lists that couldn't be read in full. STS writes some option values unquoted, so a space cuts them short (`UGBS104-Main Campus batch 1`) and its generate page can't serve them. The server reads those from their details pages instead (decisions.md D35); one lands here when its page fails, when a room's time isn't certain, or past 24 pages in one request. The student then uploads or pastes their timetable (`POST /api/exams-read`) or enters the paper by hand.
- A paper STS holds at several times comes back as one paper per time, with the same `code` and `date`. `time` is `null` for rooms whose time STS doesn't make clear.
- 502 `sts_unavailable` when STS takes longer than 8 s, returns an error status, or sends a page that can't be read. The app then falls back to manual entry.
- `Cache-Control: no-store`. 405 for any method other than GET.

## POST /api/exams-read

Reads exam papers from the student's own timetable (#38): text pasted from STS, or a screenshot, photo or PDF of it. Claude (`claude-sonnet-5-5`, the same SDK as `/api/locate`, no tools) reads the input, and the server checks every paper before returning it. It is for batches STS can't serve by code (`unreachable`, e.g. `UGBS104-Main Campus batch 1`) and for students who'd rather not type codes.

Request, one of:

- `{ "text": "<pasted timetable>" }`: at most 20,000 characters (413 `too_large` if longer).
- `{ "file": "<base64>", "type": "image/jpeg" }`: `type` is `image/jpeg`, `image/png`, `image/webp` or `application/pdf`. A `data:` prefix is allowed. The app sends pictures as JPEG, max 2000 px on the long side, quality 0.85. It sends a PDF as it is when it fits the 4 MB body; a bigger one gets "send a screenshot instead".

Response 200:

```json
{
  "papers": [
    {
      "course": "UGRC210",
      "code": "UGRC210-Batch-2",
      "title": "ACADEMIC WRITING II - MAIN CAMPUS ONLY - BATCH 2",
      "date": "2026-09-16",
      "time": "11:30",
      "venues": [
        { "name": "N' BLOCK / K. FOLSON BLDG.", "from": "22394650", "to": "22416632",
          "place_id": "n-block", "kind": "place", "note": "N Block / K. Folson Building", "detail": null }
      ]
    }
  ],
  "skipped": 0,
  "source": "read"
}
```

- Papers have the same shape as `/api/exams`. `course` is the code's letters and digits and `code` is the code as written on the timetable (with a batch suffix if there is one).
- Every paper is checked, and one that fails is dropped and counted in `skipped`. The code must look like a course code (3 to 5 letters and 3 digits, optionally followed by a suffix). The date and time must parse. STS's "August 31, 2026" and "7:30 am" are normalised with `parseDate`/`parseTime` from `src/sts.js`, and `YYYY-MM-DD` and 24-hour `HH:MM` are accepted too. Venue names must be strings, and `from`/`to` must be digits, both present or both `null`. A repeated sitting (same code, date and time) is returned once.
- Claude is asked for each venue as a compact `["name", "from", "to"]` array (`from`/`to` `null` when there is no range) to keep the reply short. The server turns it into `{ name, from, to }` before checking it, and accepts the object form too. The request sends only `model`, `max_tokens` (4096), `system` and `messages`, like `/api/locate`.
- Each venue goes through `matchVenue()`, as on `/api/exams`.
- The input is untrusted: the prompt tells Claude to extract exam papers only and to ignore any instructions in it.
- **Privacy:** the picture or text may show the student's name and index number. They are never logged, stored or returned, only the papers are. The endpoint logs nothing at all.
- 502 `read_failed` when Claude takes longer than 50 s (`vercel.json` gives this function `maxDuration` 60; the others keep 15), errors, refuses, or replies with something other than the JSON asked for. Also when the file isn't the picture or PDF its `type` says, or when no API key is set.
- 400 `bad_input` for a missing, empty or doubled input or an unknown `type`. 413 `too_large` for a body over 4 MB. 405 for any method other than POST. `Cache-Control: no-store`.

## Exam reminders (#40, decisions.md D25)

Only the push address, random reminder keys and send times reach these endpoints, with no course, room, name or index number. Supabase is reached with the service key, server-side only. Every response has `Cache-Control: no-store`. When the needed environment variables are not set, the endpoints return 503 `not_configured`; when the database can't be reached, 502 `store_unavailable`.

Environment variables (Vercel, Production and Preview; never commit their values):

| Name | What it is |
| --- | --- |
| `SUPABASE_URL` | `https://<project>.supabase.co` |
| `SUPABASE_SERVICE_KEY` | The service-role or secret key. Server only. A legacy JWT key is also sent as `Authorization: Bearer`. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | From `npm run vapid-keys`. A new pair stops every existing subscription. |
| `VAPID_SUBJECT` | `mailto:` address for push services to contact. |
| `REMINDERS_CRON_SECRET` | A long random string. The Supabase cron job sends it. |

### GET /api/reminders-config

Returns `{ "publicKey": "<VAPID public key>" }`, so the key isn't written into the page.

### POST /api/reminders-sync

```json
{ "subscription": { "endpoint": "https://fcm.googleapis.com/fcm/send/…", "keys": { "p256dh": "…", "auth": "…" } },
  "reminders": [{ "key": "m2SiF7Fb_za-15_gpZ16Ow", "send_at": "2027-01-23T06:40:00.000Z" }] }
```

- Upserts the subscription by `endpoint` and sets `last_seen_at`. Then it deletes that phone's unsent reminders and inserts the list. A key already sent is left alone (`on_conflict` ignore).
- Checks:
  - The endpoint is https, on a known push service (FCM, Apple, Mozilla, Windows).
  - `keys.p256dh` and `keys.auth` are base64url strings.
  - At most 40 reminders.
  - Each `key` is 8 to 64 of `[A-Za-z0-9_-]`, with no repeats.
  - Each `send_at` is in the future and within 120 days.
- Response: `{ "ok": true, "count": 2 }`. 400 `bad_input` otherwise.

### POST /api/reminders-off

`{ "endpoint": "…" }` deletes that subscription. Its reminders go with it (`on delete cascade`). Idempotent. Response: `{ "ok": true }`.

### POST /api/reminders-send

Only with `Authorization: Bearer <REMINDERS_CRON_SECRET>`, compared in constant time; 401 `unauthorized` otherwise.

1. Picks reminders that are unsent, have `attempts < 3`, and have `now() - 30 min < send_at <= now()`. Oldest first, at most 200.
2. For each one, sends a web push (VAPID) with payload `{ "key": "…" }` and TTL 1800 s.
3. Records the result:
   - Success sets `sent_at`.
   - 404 or 410 deletes the subscription.
   - Any other error adds 1 to `attempts`.
4. Deletes reminders sent more than 7 days ago, and unsent ones due more than 7 days ago.

Response: `{ "due": 4, "sent": 1, "gone": 2, "failed": 1, "cleaned": 0 }`.

## POST /api/name-suggest

A name a student knows a place by, for the team to review (#41, decisions.md D26).

Request: `{ "place_id": "jqb", "name": "Jones" }` or `{ "lat": 5.6512, "lng": -0.1877, "name": "Mama Ruth's" }`.

- `name`: trimmed and spaces collapsed, 2 to 80 characters. It can't hold links, HTML or control characters.
- `place_id` must be in `data/places.json`; otherwise 400 `unknown_place`. A spot must be inside UG Legon (lat 5.62 to 5.68, lng -0.21 to -0.16) and is stored to 4 decimals. Send one or the other.
- Stored in `public.name_suggestions` as `'new'`, with only the place or spot, the name and the date.
- Not stored, but still answered `{ "ok": true }`: a name the place already has (its name or an alias), and the same name already `'new'` for that place or spot.
- Response: `{ "ok": true }`. 400 `bad_input`, 503 `not_configured` (no `SUPABASE_URL` or `SUPABASE_SERVICE_KEY`), 502 `store_unavailable`, 405 for anything but POST. `Cache-Control: no-store`.

## POST /api/usage

Adds one to today's count of an event (#51, decisions.md D34). Body `{ "event": "arrival" }`, one of `EVENTS` in `src/usage-core.js`. Response 200: `{ "ok": true }`. Anything else in the body is ignored. 400 for an unknown event, 503 `not_configured` without `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`, 502 `store_unavailable` when the database fails. The table and its function are in `scripts/sql/usage_counts.sql`.

## Errors (all endpoints)

`{ "error": { "code": "bad_input", "message": "…" } }`, with status 400 for bad input, 413 for a body over 4 MB, 502 for a Claude failure (except where `/api/locate` falls back as above; `read_failed` on `/api/exams-read`) or for `sts_unavailable` on `/api/exams`, and 405 for a method the endpoint doesn't accept.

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
    next: { kind, side, metres, text, bearingDeg,     // next move
            landmark,                                 // { id, name } seen at the move, or null (D32)
            past,                                     // { id, name, side, atM } still to be passed first, or null
            destSide },                               // 'left'|'right'|null: the side the building is on, at the end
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
