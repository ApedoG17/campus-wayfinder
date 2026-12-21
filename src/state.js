// Shared app state. Single source of truth for map, 3D view, arrow and flow.
// Owner: orchestrator. Contract: contract/api.md, contract/decisions.md.

const state = {
  user: { lat: null, lng: null, heading: null, headingAccuracy: null, accuracy: null, picked: null }, // picked: { id, name, keep } when the student chose where they are (D19); keep = chosen over a working GPS (D23)
  current: null,      // place object the student is at (set by flow)
  destination: null,  // place object the student is going to (set by search)
  candidates: [],     // place objects shown as top-3 pins when unsure
  view: 'map',        // 'map' | '3d'
  screen: 'identify', // 'capture' | 'identify' | 'guide' | 'arrived' (set by flow; see contract/ui-spec.md)
  holdGps: false,     // setup.js: location waits for the student's tap on the first open (D23)
  route: null,        // walking route to destination, written only by route.js (decisions.md D16); null = straight line
};

// Mirror the screen onto <body data-screen> so CSS can lay out each screen.
function mirrorScreen() {
  if (typeof document !== 'undefined' && document.body) document.body.dataset.screen = state.screen;
}

const subscribers = new Set();

export function get() {
  return state;
}

// Shallow merge, then notify every subscriber with (state, patch).
// To update one field of user, pass the whole user object:
//   set({ user: { ...get().user, heading: 90 } })
export function set(patch) {
  Object.assign(state, patch);
  if ('screen' in patch) mirrorScreen();
  for (const fn of [...subscribers]) {
    try {
      fn(state, patch);
    } catch (err) {
      console.error('[state] subscriber failed', err);
    }
  }
}

// Returns an unsubscribe function.
export function subscribe(fn) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

// Shared, memoised JSON load; a failure is forgotten so the next call retries.
function memoJson(name) {
  let promise = null;
  return () => {
    if (!promise) {
      promise = fetch(`/data/${name}`)
        .then((r) => {
          if (!r.ok) throw new Error(`${name} ${r.status}`);
          return r.json();
        })
        .catch((err) => {
          promise = null; // allow retry
          throw err;
        });
    }
    return promise;
  };
}

// data/places.json (see contract/decisions.md D2).
export const loadPlaces = memoJson('places.json');
// data/paths.json, the walking-path graph (route.js and search.js).
export const loadPaths = memoJson('paths.json');
// data/map3d.json: every building, area and road. route.js uses the walls to tell which
// landmarks can be seen (D32); map.js draws it when there are no map tiles (D33).
export const loadMap3d = memoJson('map3d.json');
// data/venue-aliases.json (building spellings) and data/rooms.json (#35): room-code search (D27).
export const loadVenueAliases = memoJson('venue-aliases.json');
export const loadRooms = memoJson('rooms.json');
// data/course-venues.json: lecture venues by course code, for course-code search (D28).
export const loadCourseVenues = memoJson('course-venues.json');
// data/courses.json (#72): course titles on the course card, and the list to tick in My exams (D30).
// 165 KB, so it loads only once a course code is typed (course-core.js createCourseTitles) or
// My exams' setup card is open.
export const loadCourses = memoJson('courses.json');
