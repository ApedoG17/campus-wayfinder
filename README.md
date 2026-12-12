# Campus Wayfinder · UG Legon

A phone web app for freshers. Take a photo and the app works out which building you are at (Claude vision, plus GPS and compass). Then pick a destination and follow a live arrow, a map or a 3D view. When you get there, a second photo confirms you have arrived.

## Run locally

```sh
npm install
echo ANTHROPIC_API_KEY=your-key > .env.local   # never commit this file
npm run dev                                    # http://localhost:3000
```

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
- Main Gate is the OSM building "Legon Main Entrance".
- Coordinates still to check on a map: the positions of the four big halls (averaged from their blocks), and the choices for main bank and main bus stop.

## Layout

| Path | What |
|---|---|
| `index.html`, `src/state.js`, `src/geo.js` | Page skeleton, shared state, geo maths |
| `src/capture.js`, `search.js`, `flow.js`, `ui.css` | Camera, search, screen flow, styles |
| `src/map.js`, `guide.js`, `simulate.js` | Leaflet map, arrow card, simulated walk |
| `src/scene3d.js` | three.js 3D block view |
| `api/locate.js`, `confirm.js`, `feedback.js` | Claude vision endpoints, feedback log |
| `contract/` | API, data schema, UI spec, decisions, mockup renders |
| `scripts/dev.js`, `fetch_places.js` | Local server, OSM import |

## Credits

Place data and map tiles are © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. The data is available under the Open Database License (ODbL).

## Privacy

Photos are shrunk to 1024 px on the phone, sent once for recognition, and never stored. Feedback logs only the place id and yes/no.
