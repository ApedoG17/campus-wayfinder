# UI spec (from "Campus Wayfinder mockup.html")

Owner: orchestrator. Agents style **only their own containers** to match this.
Reference renders (390 × 844): `contract/mockup/screen-1.png` … `screen-5.png`.

| # | Mockup screen | `state.screen` | Shows |
|---|---|---|---|
| 1 | Snap | `capture` | `#topbar` overlay, `#capture` (full screen) |
| 2 | Home: where from + where to | `identify` | `#viewport` (map strip), `#install`, `#result` (photo card, or you're-at card / picker), `#start` (From row), `#search` |
| 3 | Live guide, 3D | `guide` + `view:'3d'` | `#viewport` full screen, `#guide-top`, bottom overlay: `#arrow` card + `#result` look-for card |
| 4 | Live guide, map | `guide` + `view:'map'` | same as 3, map instead of 3D |
| 5 | Arrival confirmed | `arrived` | `#result` (arrival screen) |
| 6 | My exams (D24) | `exams` | `#exams` (full page on `--bg`). Home also shows `#exams-card` on `identify` |

## Screen model

- `state.screen` is `'capture' | 'identify' | 'guide' | 'arrived' | 'exams'`, default `'identify'` (D19, D24).
- **Only flow.js / capture.js / search.js (B) set it, plus exams.js for the exams screen (D24).** `state.js` mirrors it to `<body data-screen>`.
- Transitions (B):
  - identify → capture: "Take a photo" or "Choose a picture" on the photo card, or "Take a photo" in the From picker.
  - identify → guide: the map at the top browses the map with no destination.
  - capture → identify: after a locate reply, or when the user taps Search.
  - capture → guide: the user taps Map, which browses the map with no destination.
  - identify → guide: a destination is picked.
  - guide → identify: × "End guidance" clears `destination`; × also closes map browsing.
  - guide → arrived: the photo is a sure match, or the user taps "I'm here" and GPS agrees or they insist (D29).
  - identify → guide: "Continue" on the saved-trip card (D29).
  - arrived → identify: "Go somewhere else" clears `destination`.
  - identify → exams: the "My exams" card (exams.js).
  - exams → identify: the back button (exams.js).
  - exams → guide: "Take me there" on a paper sets `destination` (exams.js).
- `guide` with `destination === null` is plain map browsing. The arrow card is then hidden, and the pill reads "Campus map".
- ui.css (B) shows and hides containers with `body[data-screen=…]` selectors. Modules never toggle another agent's container.
- C: when `screen` becomes `'guide'` and `view === 'map'`, call `map.invalidateSize()` (this extends D6).
- D: render only while `screen === 'guide' && view === '3d'`.

## Tokens

Use these as CSS custom properties. B defines them on `:root` in ui.css. C and D may read them with `var(--…)` and fall back to the hex value.

| Token | Value | Use |
|---|---|---|
| `--ink` | `#0F172A` | text, dark pills, selected segment, primary button |
| `--muted` | `#5B6474` | secondary text |
| `--body` | `#334155` | paragraph text |
| `--bg` | `#F4F6F9` | light screens (2, 5) |
| `--surface` | `#FFFFFF` | cards |
| `--line` | `#E2E6EC` | borders |
| `--divider` | `#EEF1F5` | inner dividers |
| `--chip` | `#F1F3F6` | neutral icon tile |
| `--accent` | `#3B5BFD` | brand blue: arrow tile, route, user dot, focus, search border |
| `--accent-strong` | `#2B44C9` | text and icons on soft accent |
| `--accent-soft` | `#EEF1FF` | "Yes", "I'm here", icon tiles |
| `--success` | `#138A52` | "Signboard read · 94% sure", arrival tick |
| `--gps` | `#1FA971` | GPS dot on the camera screen |
| `--camera` | `#E4E8EF` | behind the camera picture, until it shows |
| `--glass` | `rgba(255,255,255,.94)` + border `rgba(15,23,42,.1)` | pills, buttons and cards over the camera picture |
| `--glass-light` | `rgba(255,255,255,.86)` + border `rgba(15,23,42,.08)` | top bar on the 3D view |
| `--shadow-card` | `0 12px 32px rgba(15,23,42,.14)` | guide card |
| `--shadow-soft` | `0 1px 2px rgba(15,23,42,.06)` | you're-at card |

Fonts (already loaded in index.html):
- **Inter** 400/500/600/700 for body and UI.
- **Space Grotesk** 500/600/700 for headings and big numbers ("Balme Library", "Where to?", "320 m", "You've arrived at JQB").

Radii: pill `999px`, guide card `28px`, you're-at card `24px`, list `20px`, input and banner `16px`, arrow tile `22px`, icon tile `12px`, primary button `18px`.

Touch targets: at least 44 px. Focus: a 3 px `--accent` outline with 2 px offset.

## Per screen

**1 · Snap (`capture`): B**
- Light, like every other screen; only the live picture itself fills the background. The viewfinder shows only its 4 corners (`--ink`, white over the live picture): 300 px square, 3 px stroke, 38 px arms.
- Top row (`#topbar`, top 56 px):
  - Glass pill with a green dot and "GPS ±6 m". B fills `#pills`.
  - Glass pill "Facing NE", which is `#compass-btn`. It reads "Enable compass" until permission.
  - Right: a 44 px round glass search button, which goes to identify.
- Bottom (40 px):
  - Glass card: "Where are you?" in Space Grotesk 18/600, then "Point at a building or its signboard and tap the shutter." in 14 px `--body`.
  - Row: a "Search" glass pill (92×44), the shutter, and a "Map" glass pill (92×44). The shutter is 80 px with a 4 px white ring around a 62 px `--accent` disc, and is the label for the file input.
- The `h1.brand` is visually hidden (sr-only) on every screen.

**2 · Where you are + where to (`identify`): B**

Updated by D23; where an item below differs, this paragraph wins. A 204 px strip of map (fixed) with a round map button, then a white sheet, 20 px top corners, 16 px padding, in this order: install card; photo card (`--ink`, 20 px radius, drawing in a viewfinder, "Take a photo" in `--accent` and "Choose a picture"); trip card (From row and "Where to?" field, one 1 px outline, dotted line between dot and pin); one scrolling row of chips; "Main places near you" with minutes and metres on the right. First open only: `#setup`, full screen, over it.
- Header: a 44 px white round map button, a centred "UG Legon" in 13/500 `--muted`, and a 44 px white round camera button.
- Install card (`#install`, src/install.js), until the app is installed: `--accent-soft`, 20 px radius, the 44 px app icon, "Install Wayfinder", how to do it on this phone, and an `--accent` Install button where the browser allows one.
- From row (`#start`, src/start.js): white, 20 px radius. "From", then "Your location" with the GPS accuracy, or the place picked. Without a usable fix it reads "Where are you?" with a Choose button, which opens "I'm at…": an input and six landmarks.
- You're-at card:
  - White, 24 px radius, `--shadow-soft`.
  - A 72 px thumbnail of the user's photo (16 px radius).
  - "You're at" (13 px muted), the name in Space Grotesk 24/700, then a `--success` tick with "Signboard read · 94% sure". Without signboard text it reads "Matched by photo · N% sure".
  - The description in 14 px `--body`.
  - Divider, then "Was this correct?" with Yes (soft accent pill) and No (white pill).
  - A 48 px link button, "Know it by another name?" ("Known by another name, like "JQB"?" when the place has a short alias). It opens a form (D26):
    - "What do you call Balme Library?", a 48 px field.
    - A hint saying the team checks every name and nothing about the student is sent.
    - Errors in `--danger`.
    - 48 px Send (`pill-yes`) and Cancel pills.
    - Afterwards it reads "Thanks, the team will check it."
- "Where to?" in Space Grotesk 22/700.
- Search input: 52 px tall, 16 px radius, 2 px `--accent` border, search icon.
- Category chips: Lecture halls, Halls, Departments, Banks, Food. The selected chip is `--ink` with white text; the rest are white with a border.
- Results list:
  - White, 20 px radius. Each row has a 40 px icon tile (`--accent-soft` with a blue building icon), the name in 15/600, then "Lecture hall · 380 m · 5 min walk" (distance along the walking route, the same as the guide card's; walk time is metres ÷ 80 per minute, rounded up; a straight line only when there is no route), and a chevron.
  - A room code (D27) puts its building first. The name is in 15/600, with the room under it in 13/600 `--accent-strong`: "Room 19 · First floor", or "Room 19 (floor not known yet)" until `data/rooms.json` has it. Tapping it, or pressing Enter, routes to the building.
  - A course code (D28) shows a course card between the chips and the results. It is white, 20 px radius, with `--shadow-soft`.
    - "COURSE" (12/600 uppercase `--muted`), then the code in Space Grotesk 22/700, then the title from `data/courses.json` in 15 px `--ink` ("Data Structures & Algorithm I"). A code that isn't in the list shows only the code.
    - "Lectures": each venue as "Lecture · Monday, 9:30 am" and "Jones Quartey Building · Room 19", with a 48 px `--ink` "Take me there". Until the team's table has the course: "Lecture room not added yet."
    - "Exams": "Getting exam times…" while loading. Then each paper's date, time and "in 3 days", its title, and each room on the map with a 48 px "Take me there". It shows past papers only when none are coming up, under "No exams coming up. The last ones were:".
    - On a failure, a calm line, "Exam times couldn't load just now. The rest still works. Try again in a moment.", and a 48 px "Try again".
    - A 48 px `--accent-soft` "Add to My exams" button, then "Added 2 papers to My exams."
- "NOT BALME LIBRARY? PICK ONE" (12/600 uppercase, `--muted`, 0.06em tracking) with candidate chips (white, 12 px radius). This replaces the old top-3 picker, which is shown inline here.
- Low confidence: show "Where are you? Pick one" in place of the you're-at card, with the candidates as larger rows.

**3 / 4 · Live guide (`guide`)**
- `#viewport` is fixed and full screen.
- `#guide-top` (top 52 px, 16 px sides; B styles the row):
  - B: a 44 px round × button and a flex "To **JQB**" pill (44 px tall, 14/600, "To" muted).
  - D: `#toggle` is a segmented pill with a 4 px pad and Map | 3D segments 36 px tall. The selected segment is `--ink` with white text.
  - Backgrounds are white on the map and `--glass-light` on 3D.
- Bottom overlay (16 px sides, 24 px bottom), stacked with a 10 px gap. ui.css places `main#app` as this overlay on the guide screen.
  - **C** `#arrow` guide card:
    - White, 28 px radius, `--shadow-card`, 18 px padding.
    - A 76 px `--accent` tile (22 px radius) with a white 44 px arrow, rotated by the relative bearing.
    - "320 m" in Space Grotesk 34/700, then "JQB is ahead, slightly right" in 15/600, then "About 4 min · GPS ±6 m" in 13 px muted.
    - Direction words, by relative angle: |a| < 20 → "ahead"; < 60 → "ahead, slightly left/right"; < 120 → "to your left/right"; otherwise "behind you".
    - Without a compass, the word is the compass point ("to the north-east"), and the tile goes muted (`#8EA0C4`).
  - **B** `#result` look-for card:
    - `rgba(255,255,255,.9)`, 20 px radius, 10 px padding.
    - A 64×48 photo, or a neutral tile when there is no photo.
    - "Look for this building" (12 px muted), then "JQB · lecture hall" (14/600).
    - For a room code: "Room 19 (floor not known yet)" in 13/600 `--accent-strong`. The guide's last step adds the door and floor when `data/rooms.json` has them. The arrival screen shows the same words under "You've arrived at JQB".
    - An "I'm here" button (soft accent, 14 px radius, 44 px).
    - The arrival prompt reuses this slot as a banner: a pin icon, then "Within 12 m. Snap the building to confirm." with a camera button and "I'm here". The same banner asks when GPS disagrees with "I'm here", when GPS can't tell, and when a photo match is unsure (D29).
  - **C** simulate button: a small white pill above the guide card, aligned right.
- **C map** (mockup 4):
  - Light base tiles: CARTO Positron `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png`, attribution "© OpenStreetMap contributors © CARTO".
  - The route is a straight dashed line from user to destination: `--accent`, weight 5, `dashArray '2 10'`, round caps.
  - Destination: an ink pin with a white centre dot and an ink label pill ("JQB", white 12/700).
  - User: a 9 px `--accent` dot with a 3 px white stroke and a 26 px halo at 14% opacity.
  - Zoom controls are hidden on the guide screen; pinch zoom only.
- **D 3D** (mockup 3): a Google-Maps-style map view, built by `src/scene3d.js` and `src/map3d/*` from `data/map3d.json` (D17).
  - Look (exact values):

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
    | Route / casing | `#3B5BFD` / `#FFFFFF` |

  - Light: a hemisphere light (`#FFFFFF` / `#C9CED6`, 1.7) and a warm sun (`#FFFAF2`, 2.2) with soft shadows.
  - Widths: roads 12 m (`major`, trunk 16 m), 7 m, 4.5 m, and footpaths 2.2 m. Route 4.6 m with a 7 m white casing, doubled beyond 700 m of camera distance.
  - Route: solid `--accent` with a white casing, following `state.route`. The walked part is hidden. The last bit is dashed when it is over 40 m, and a fallback (no path) route is a dashed straight line.
  - User: an `--accent` dot with a white ring, a halo, and a heading cone when the heading is known. The ring and dot keep their size on screen at any zoom; the halo and cone are capped at 16 m and 30 m.
  - Destination: its building(s) in the destination colours, with an ink pin label ("JQB", white 12/700).
  - Labels (Inter): street names 10.5/500 `#70757A`, building names 11/500 `#5F6368`, key places 12/600 `#202124`, plus small category icons. They are decluttered by priority (destination, place icons, building names, street names), and never sit under the top bar or the cards.
  - Gestures: one-finger drag pans, pinch zooms, two-finger twist rotates, two-finger vertical drag tilts. On desktop: drag pans, right-drag or Ctrl/Cmd-drag rotates and tilts, the wheel zooms. Camera limits: distance 120-1600 m, pitch 25-70 degrees.
  - Follow and free: the camera starts in follow (heading-up, you in the lower part of the visible band, pitch 33 degrees). Any gesture switches to free, and the camera stays where it is while your position and the route keep updating. A round white 44 px Re-centre button (target icon, `aria-label="Re-centre on you"`) then shows at bottom right, 12 px above the card stack. Tapping it eases back to follow over about 0.6 s. A new destination or Simulate walk also returns to follow. With no position fix the view starts free at an overview and Re-centre stays hidden.
  - Attribution "(c) OpenStreetMap contributors" is always visible in the bottom-left corner. If `map3d.json` is missing, the 3D shows the named places as blocks on plain ground, with "Detailed 3D map unavailable" added to it.
  - Quality: it renders only while the 3D view is visible and something changes. If frames average over 40 ms for 2 s it steps down: shadows off, then pixel ratio 1, then building edges hidden, and never back up.

**5 · Arrival confirmed (`arrived`): B**
- Banner: white, 16 px radius, bordered, with a pin icon and "Within 12 m. Snap the building to confirm." Once confirmed it reads "Matched by photo".
- The arrival photo the user took: full width, 28 px radius, max 300 px tall. When `signboard_text` exists, a dark pill overlays it with "Signboard: …".
- A 64 px `--success` circle with a white tick.
- "You've arrived at JQB" in Space Grotesk 30/700, then "Matched by photo · 380 m in 5 min from Balme Library" in 14 px muted. "I'm here" arrivals read "Marked by you".
- The feedback row (Yes/No) and "Know it by another name?", as on screen 2.
- Pinned at the bottom: "Go somewhere else", a 56 px `--ink` button with an 18 px radius.

**6 · My exams (`exams`): exams.js (D24)**
- **Home card** (`#exams-card`, on `identify`, under the photo card):
  - White, 20 px radius, bordered, `--shadow-soft`, at least 72 px tall, and the whole card is one button.
  - A 40 px `--accent-soft` calendar tile, then "My exams" in 15/600.
  - Below that, the next paper ("DCIT204 · Mon 31 Aug, 7:30 am") and "in 3 days · venue" in 13 px. With no papers it reads "Add your exam papers".
  - A chevron on the right.
- **Screen:** `--bg` background and a 480 px max column with 16 px sides.
  - Header: a 44 px round back button and "My exams" in Space Grotesk 22/700.
  - Setup (D30), shown until there are courses or papers, and from Change. One question per screen: "Step 1 of 3" in 13/600 `--muted`, the question in Space Grotesk 24/700, then white lists with a 16 px radius. Back goes to the step before.
    - "What's your department?": a 48 px search, then the departments by school, as 52 px rows with a chevron. "IT" finds Computer Science.
    - "Which courses are you taking?": the department with Change. 48 px level buttons (`--ink` when on). The courses as 60 px rows, the title in 15/500 over the code in 13 px `--muted`, with a 24 px tick box on the right. "University required courses (20)" and "Older CSIT and CSCD codes (2)" are folded under them. Then "Another course? Search by title or code", with up to 8 rows. A code that isn't in our list gets "DCIT399 isn't in our list, but you can still add it" and "Add DCIT399". The 52 px "Next: 3 courses picked" button sticks to the bottom.
    - "Check your courses": each course with a 48 px remove button, the index number (optional) and its hint, and "Get my exam times" stuck to the bottom.
  - After that, one row: "Computer Science, Level 200", "4 courses · index number ends 0000", and Change. The papers come next, then reminders, then the other ways to add papers.
  - "Paste or upload your timetable" (D24): a white, 20 px radius `<details>` under the papers, and under the department list during setup. It starts closed. Its 52 px summary is in `--accent-strong` 15/600. It holds:
    - A hint saying the text or file is read and not kept.
    - "Paste your timetable", a 120 px text area (up to 20,000 characters), and a 52 px `--accent` "Read pasted text" button.
    - "or", then a 52 px dashed `--accent` "Upload a screenshot or PDF" button on `--accent-soft`. It is the label of a hidden file input (`image/*`, PDF).
    - Errors show under it in `--danger` and scroll into view.
  - While reading, the status box shows a spinner and "Reading your timetable… this can take up to a minute", and the controls are disabled. When it is done it says "Found 4 papers." (and how many couldn't be read).
  - While read papers are unconfirmed, an amber (`#FFF9EC`) banner reads "Read from your timetable: check each paper (n)", with a 48 px "Looks right" pill (`pill-yes`).
  - Status: the shared `.status` box.
    - Loading: a spinner and "Getting your exam times from the UG timetable…".
    - On a 502: "Couldn't reach the UG timetable…" with "Try again" and "Add a paper by hand".
  - One amber line (`#FFF9EC`) per `not_found` or `unreachable` code, each with "Add this paper by hand". An `unreachable` line also has "Upload your timetable", which opens the panel above.
  - Paper cards (white, 20 px radius), upcoming first, then a "PAST PAPERS" heading with past papers faded to 72%:
    - The code in 13/700 `--accent-strong`, and a grey badge ("Added by you", "You changed the time" or "From your timetable").
    - The title in Space Grotesk 18/600, in readable case. A paper with no title (often one added by hand) shows its code here instead, and not above it too.
    - The date ("Sat 23 Jan") and time ("7:30 am") in Space Grotesk 20, and "in 3 days" in 13 px. It reads "today" or "tomorrow" in `--success`. An edited date or time gets a dotted `--accent` underline.
    - The venue: a pin, the name, the floor or room detail, and how it was chosen.
    - If the venue has a `place_id`: a 52 px `--ink` "Take me there" button. If not: the note in a `--chip` box (online, other campus, ask your department).
    - With no room for this student and several rooms: "Which room is yours?" and 56 px rows of room name and index range.
    - 48 px Edit and Delete pills. Delete offers Undo.
  - Sittings that aren't the student's (D24): after each course's own papers come 48 px collapsed `<details>` sections titled "UGRC210: Not your batch (1)" and "UGRC210: Resit (1)". They are white, 16 px radius and bordered, and hold the same cards with a "This is mine" pill (`pill-yes`). A single room outside the student's range reads "For index numbers … – …, not yours" and has no "Take me there". With no index number and several sittings, an `--accent-soft` line reads "UGRC210 has 3 sittings. Add your index number to see your batch", with an "Add index number" button.
  - Edit form, inline in the card:
    - Date and time inputs side by side.
    - A building search, using the places search, with 48 px results.
    - "Save changes" (`--accent`, 48 px) and Cancel.
    - "Add a paper by hand" opens the same form, with a course-code field.
  - At the bottom: "Refresh from UG timetable" (a 48 px pill) and the time of the last update.
  - "Exam reminders" (D25): a white, 20 px radius card under the papers, shown once there are some.
    - A 48 px row: "Exam reminders" 16/600 and a 52 × 32 switch (`role="switch"`, `aria-checked`), `--accent` when on. The hint below reads "Get a notification when it's time to leave for each paper" (off) or "A notification 10 minutes before you need to leave for each paper" (on).
    - On an iPhone in Safari (not added to the Home Screen) the switch is disabled, and the hint reads "Add Wayfinder to your Home Screen first, then turn on reminders here", with how. Where push isn't supported it says so.
    - Permission denied: the switch stays off, and a `--danger` line explains how to allow notifications again in that phone's settings.
    - When on: a "Leave from" row with the place's name ("Commonwealth Hall", "My last known spot (near Balme Library)", or just "My last known spot" when it isn't near a named place) and a 48 px Change. Change opens a places search with 48 px results, plus 48 px "My last known spot" and Cancel pills. With no known spot yet, a hint says to open the map once or pick a place. Then "3 reminders set."
    - Each upcoming paper with a leave time shows "Leave by 6:50" in 15/700 `--accent-strong` under its date and time.
    - A paper that gets no reminder says why, in a 13 px `--muted` line: "Too late for a reminder" when its reminder time has passed, or "No reminder: no room to walk to" when its venue isn't on the map. Past, folded and undated papers say nothing.
    - Tapping a reminder opens My exams at that paper. A folded paper is unfolded, and the card gets a 3 px `--accent` outline.
- Every control is at least 48 px tall and labelled. The layout works at 390 px wide.
