# Reference photos

One JPEG per place, named `<id>.jpg`, where `<id>` is the place's `id` in `data/places.json`
(for example `balme-library.jpg`, `jqb.jpg`, `commonwealth-hall.jpg`).

- About 1024 px on the long edge, JPEG quality around 0.7 (keep each file under ~300 KB).
- Take it from where a student would stand, with the building's front and any signboard in view.
- No people's faces in close-up.

After adding photos, run `npm run fetch-places` (or `node scripts/fetch_places.js --raw <cache>`)
to set each place's `photo` field. `/api/locate` sends up to 4 of these as references and
`/api/confirm` uses the destination's photo; both work with no photos at all.
