// Owns state.route (contract/decisions.md D16). Subscribes to destination and user,
// computes the walking route, updates progress on every position fix, reroutes when the
// student leaves the route, and recovers from straight-line fallbacks.
// Nothing imports this module; consumers read state.route. Spec §4.
import { get, set as setState, subscribe, loadPaths, loadPlaces as loadStatePlaces, loadMap3d } from './state.js';
import { loadGraphData, findRoute as coreFindRoute, placeContaining, progressOn } from './route-core.js';
import { createLandmarks } from './landmarks.js';

const OFF_ROUTE_M = 25; // off the route by more than this...
const OFF_FIXES = 2; // ...on this many consecutive position fixes...
const RETRY_MS = 5000; // ...reroutes at most this often (and fallback retries too)

const validPos = (u) => !!u && Number.isFinite(u.lat) && Number.isFinite(u.lng);

// All logic, with its effects injected so Node tests can drive it.
//   loadJson()  -> Promise of the paths.json object
//   loadPlaces() -> Promise of the places, to know which building the student is in;
//                  without them routes just start at the nearest path
//   loadBuildings() -> Promise of map3d.json, to name landmarks in the steps (D32); without
//                  it the steps are plain
//   now()       -> milliseconds
//   set(patch)  -> writes state (defaults to state.js set)
//   findRoute   -> route-core findRoute (injectable for spying)
// onState(state, patch) is the subscriber; it returns a promise that settles when any
// work it started (a graph load) is done. It never rejects.
export function createRouter({
  loadJson, loadPlaces = async () => [], loadBuildings = null, now = Date.now, set = setState, findRoute = coreFindRoute,
} = {}) {
  let graph = null; // loaded graph, or null
  let places = [];
  let graphStatus = 'idle'; // 'idle' | 'loading' | 'ready' | 'failed'
  let graphPromise = null;
  let annotate = null; // landmarks.js, once the buildings are here
  let landmarksTried = false;

  let route = null; // what this module last wrote to state.route
  let destId = null; // id of the destination being routed to
  let gen = 0; // bumps on every destination change; stale async work checks it
  let lastPos = null; // last position fix seen {lat, lng}
  let offCount = 0; // consecutive qualifying off-route fixes
  let lastRerouteAt = -Infinity;
  let lastTryAt = -Infinity; // last real-route attempt while on a fallback

  function ensureGraph() {
    if (graphStatus === 'ready') return Promise.resolve(graph);
    if (graphStatus === 'loading') return graphPromise;
    graphStatus = 'loading';
    graphPromise = Promise.resolve()
      .then(() => Promise.all([loadJson(), Promise.resolve().then(loadPlaces).catch(() => [])]))
      .then(([json, list]) => {
        places = list;
        graph = loadGraphData(json);
        graphStatus = 'ready';
        return graph;
      })
      .catch((err) => {
        graph = null;
        graphStatus = 'failed'; // retried on the next new destination
        console.warn('[route] path graph unavailable, using straight lines:', err?.message ?? err);
        return null;
      });
    return graphPromise;
  }

  // Adds the landmarks a route's steps can name. The plain steps still work, so any
  // failure just leaves them.
  function withLandmarks(core, destination) {
    if (!annotate || core.fallback) return core;
    try {
      return { ...core, legs: annotate(core, destination) };
    } catch (err) {
      console.warn('[route] landmarks failed:', err?.message ?? err);
      return core;
    }
  }

  // The buildings are 270 KB, so guidance starts without them and the steps improve after.
  async function ensureLandmarks(state) {
    if (landmarksTried || !loadBuildings) return;
    landmarksTried = true;
    try {
      annotate = createLandmarks(places, await loadBuildings());
    } catch (err) {
      landmarksTried = false; // the next route tries again
      console.warn('[route] no landmarks:', err?.message ?? err);
      return;
    }
    if (!route || route.fallback || !state.destination || state.destination.id !== route.destId) return;
    const next = withLandmarks(route, state.destination);
    write({ ...next, progress: progressOn(next, lastPos, route.progress?.alongM ?? null) });
  }

  function write(next) {
    route = next;
    set({ route: next });
  }

  // walking: the student is already on the way. GPS drifting into a building they are
  // passing must not send them back through its door, so its doors don't bind then (D31).
  const routeFrom = (pos, destination, walking = false) => {
    let leaving = placeContaining(places, pos);
    if (walking && leaving?.entrances) leaving = { ...leaving, entrances: [] };
    return findRoute(graph, pos, destination, { leaving });
  };

  // Compute a fresh route from pos and write it with its progress.
  function install(state, pos, walking = false) {
    const t = now();
    const plain = routeFrom(pos, state.destination, walking);
    if (!plain) {
      write(null);
      return;
    }
    const core = withLandmarks(plain, state.destination);
    if (core.fallback) lastTryAt = t;
    offCount = 0;
    write({ ...core, destId, progress: progressOn(core, pos) });
  }

  // Waits for the graph (if it is still loading), then computes.
  async function compute(state) {
    const myGen = gen;
    if (graphStatus === 'idle' || graphStatus === 'loading') await ensureGraph();
    if (myGen !== gen) return; // destination changed or cleared meanwhile
    const pos = state.user;
    if (!validPos(pos) || !state.destination) return;
    install(state, { lat: pos.lat, lng: pos.lng });
    ensureLandmarks(state);
  }

  function onFix(state, pos) {
    if (!state.destination) return undefined;
    if (!route) {
      // Not computed yet (no position before, or the graph is still loading).
      return graphStatus === 'loading' ? undefined : compute(state);
    }
    const t = now();
    if (route.fallback) {
      // Try a real route again, throttled; no off-route rerouting on a fallback.
      if (graph && t - lastTryAt >= RETRY_MS) {
        lastTryAt = t;
        const plain = routeFrom(pos, state.destination);
        if (plain && !plain.fallback) {
          const core = withLandmarks(plain, state.destination);
          offCount = 0;
          write({ ...core, destId, progress: progressOn(core, pos) });
          return undefined;
        }
      }
      write({ ...route, progress: progressOn(route, pos, route.progress?.alongM ?? null) });
      return undefined;
    }
    const progress = progressOn(route, pos, route.progress?.alongM ?? null);
    const acc = state.user.accuracy;
    // A fix counts only when it is off by more than OFF_ROUTE_M and its accuracy is
    // better than offM; unknown accuracy never counts.
    const off = !!progress && progress.offM > OFF_ROUTE_M && Number.isFinite(acc) && acc < progress.offM;
    offCount = off ? offCount + 1 : 0;
    if (offCount >= OFF_FIXES && t - lastRerouteAt >= RETRY_MS) {
      lastRerouteAt = t;
      install(state, pos, true);
      return undefined;
    }
    write({ ...route, progress });
    return undefined;
  }

  function onState(state, patch) {
    try {
      if (!patch) return Promise.resolve();
      if ('destination' in patch) {
        const dest = state.destination;
        if (!dest) {
          gen++;
          destId = null;
          if (route !== null || state.route != null) write(null);
          return Promise.resolve();
        }
        if (dest.id !== destId || !route) {
          gen++;
          destId = dest.id;
          offCount = 0;
          lastRerouteAt = -Infinity;
          lastTryAt = -Infinity;
          if (graphStatus === 'failed') graphStatus = 'idle'; // one retry per new destination
          if (route !== null) write(null);
          if (validPos(state.user)) lastPos = { lat: state.user.lat, lng: state.user.lng };
          return validPos(state.user) ? compute(state) : Promise.resolve();
        }
      }
      if ('user' in patch && validPos(state.user)) {
        const u = state.user;
        if (lastPos && lastPos.lat === u.lat && lastPos.lng === u.lng) return Promise.resolve(); // heading only
        lastPos = { lat: u.lat, lng: u.lng };
        return Promise.resolve(onFix(state, lastPos));
      }
    } catch (err) {
      console.error('[route] update failed:', err?.message ?? err);
    }
    return Promise.resolve();
  }

  return { onState, current: () => route };
}

if (typeof document !== 'undefined') {
  const router = createRouter({
    loadJson: loadPaths,
    loadPlaces: loadStatePlaces,
    loadBuildings: loadMap3d,
    now: Date.now,
  });
  subscribe((state, patch) => {
    router.onState(state, patch);
  });
  // Pick up a destination or position set before this module loaded.
  const s = get();
  if (s.destination) router.onState(s, { destination: s.destination, user: s.user });
  else if (validPos(s.user)) router.onState(s, { user: s.user });
}
