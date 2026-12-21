import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/route.js';
import { findRoute as realFindRoute } from '../src/route-core.js';
import { distance } from '../src/geo.js';
import { at, graphJson, placeAt } from './fixtures/grid-graph.js';

// One straight footway, 0..400 m east of ORIGIN, plus a spur north at 400 m.
const GRAPH_JSON = graphJson([[0, 0], [400, 0], [400, 100]], [[0, 1, 'footway'], [1, 2, 'footway']]);
const PLACE_A = placeAt(400, 110, [], 'place-a');
const PLACE_B = placeAt(200, 10, [], 'place-b');

// Harness: fake state, fake clock, spied findRoute. set() merges and re-notifies the
// router like src/state.js does, so a route patch reaches onState too.
function harness({ loadJson = async () => GRAPH_JSON, loadPlaces } = {}) {
  const clock = { t: 1_000_000 };
  const state = {
    user: { lat: null, lng: null, heading: null, headingAccuracy: null, accuracy: null },
    destination: null,
    route: null,
  };
  const calls = { find: 0, load: 0 };
  let router;
  const set = (patch) => {
    Object.assign(state, patch);
    router.onState(state, patch);
  };
  router = createRouter({
    loadJson: () => {
      calls.load++;
      return loadJson();
    },
    loadPlaces,
    now: () => clock.t,
    set,
    findRoute: (...args) => {
      calls.find++;
      return realFindRoute(...args);
    },
  });
  const patch = async (p) => {
    Object.assign(state, p);
    await router.onState(state, p);
  };
  const fix = (x, y, accuracy = 10) => {
    const p = at(x, y);
    return patch({ user: { ...state.user, lat: p.lat, lng: p.lng, accuracy } });
  };
  return { state, clock, calls, router, patch, fix };
}

const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ${expected} ± ${tol}, got ${actual}`);

test('destination set with a known position computes a route', async () => {
  const h = harness();
  await h.fix(0, 5);
  assert.equal(h.state.route, null, 'no route without a destination');
  await h.patch({ destination: PLACE_A });
  const r = h.state.route;
  assert.ok(r, 'route set');
  assert.equal(r.destId, 'place-a');
  assert.equal(r.fallback, false);
  assert.ok(Array.isArray(r.points) && r.points.length >= 2);
  assert.ok(Array.isArray(r.legs) && Array.isArray(r.simplified));
  assert.ok(r.lengthM > 400);
  near(r.progress.alongM, 0, 1, 'alongM');
  assert.equal(h.router.current(), r);
});

test('position arriving after the destination computes the route', async () => {
  const h = harness();
  await h.patch({ destination: PLACE_A });
  assert.equal(h.state.route, null);
  await h.fix(0, 5);
  assert.ok(h.state.route);
  assert.equal(h.state.route.destId, 'place-a');
});

test('heading-only patch neither routes nor touches the route', async () => {
  const h = harness();
  await h.fix(0, 5);
  await h.patch({ destination: PLACE_A });
  const before = h.state.route;
  const finds = h.calls.find;
  await h.patch({ user: { ...h.state.user, heading: 90, headingAccuracy: 'good' } });
  await h.patch({ user: { ...h.state.user, heading: 120 } });
  assert.equal(h.calls.find, finds, 'findRoute not called again');
  assert.equal(h.state.route, before, 'same route object');
});

test('a position fix on the route updates progress without rerouting', async () => {
  const h = harness();
  await h.fix(0, 5);
  await h.patch({ destination: PLACE_A });
  const finds = h.calls.find;
  await h.fix(100, 2);
  assert.equal(h.calls.find, finds);
  near(h.state.route.progress.alongM, 105, 2, 'alongM');
  near(h.state.route.progress.offM, 2, 0.5, 'offM');
});

test('two fixes 30 m off with good accuracy reroute', async () => {
  const h = harness();
  await h.fix(0, 5);
  await h.patch({ destination: PLACE_A });
  const finds = h.calls.find;
  h.clock.t += 10_000;
  await h.fix(100, 30, 10);
  assert.equal(h.calls.find, finds, 'one off fix is not enough');
  h.clock.t += 1_000;
  await h.fix(105, 30, 10);
  assert.equal(h.calls.find, finds + 1, 'rerouted');
  const r = h.state.route;
  near(distance(r.points[0], at(105, 30)), 0, 0.5, 'new route starts at the student');
  near(r.progress.offM, 0, 0.5);
  assert.equal(r.destId, 'place-a');
});

test('two fixes 30 m off with accuracy 40 do not reroute', async () => {
  const h = harness();
  await h.fix(0, 5);
  await h.patch({ destination: PLACE_A });
  const finds = h.calls.find;
  h.clock.t += 10_000;
  await h.fix(100, 30, 40);
  h.clock.t += 1_000;
  await h.fix(105, 30, 40);
  h.clock.t += 1_000;
  await h.fix(110, 30, 40);
  assert.equal(h.calls.find, finds);
  near(h.state.route.progress.offM, 30, 1);
});

test('an on-route fix between two off fixes resets the count', async () => {
  const h = harness();
  await h.fix(0, 5);
  await h.patch({ destination: PLACE_A });
  const finds = h.calls.find;
  h.clock.t += 10_000;
  await h.fix(100, 30);
  await h.fix(102, 3);
  await h.fix(104, 30);
  assert.equal(h.calls.find, finds);
});

test('a second reroute within 5 s is suppressed, and allowed after', async () => {
  const h = harness();
  await h.fix(0, 5);
  await h.patch({ destination: PLACE_A });
  h.clock.t += 10_000;
  await h.fix(100, 30);
  await h.fix(105, 30);
  const afterFirst = h.calls.find;
  // Walk away from the new route (which runs south from (105, 30) to the path).
  h.clock.t += 1_000;
  await h.fix(60, 60);
  h.clock.t += 1_000;
  await h.fix(62, 62);
  assert.equal(h.calls.find, afterFirst, 'suppressed within 5 s');
  h.clock.t += 3_500;
  await h.fix(64, 64);
  assert.equal(h.calls.find, afterFirst + 1, 'rerouted once 5 s passed');
});

test('graph load failure gives a fallback route; next destination retries the load', async () => {
  let fail = true;
  const h = harness({
    loadJson: async () => {
      if (fail) throw new Error('offline');
      return GRAPH_JSON;
    },
  });
  await h.fix(0, 5);
  await h.patch({ destination: PLACE_A });
  assert.equal(h.calls.load, 1);
  assert.ok(h.state.route);
  assert.equal(h.state.route.fallback, true);
  assert.equal(h.state.route.destId, 'place-a');
  // Fixes on the same destination do not retry the load.
  h.clock.t += 10_000;
  await h.fix(10, 5);
  assert.equal(h.calls.load, 1);
  assert.equal(h.state.route.fallback, true);
  fail = false;
  await h.patch({ destination: PLACE_B });
  assert.equal(h.calls.load, 2, 'load retried for the new destination');
  assert.equal(h.state.route.destId, 'place-b');
  assert.equal(h.state.route.fallback, false);
});

test('a loaded graph is not fetched again', async () => {
  const h = harness();
  await h.fix(0, 5);
  await h.patch({ destination: PLACE_A });
  await h.patch({ destination: PLACE_B });
  assert.equal(h.calls.load, 1);
  assert.equal(h.state.route.destId, 'place-b');
});

test('fallback when 200 m from the graph; switches to a real route within 150 m (>= 5 s later)', async () => {
  const h = harness();
  await h.fix(100, 200);
  await h.patch({ destination: PLACE_A });
  assert.equal(h.state.route.fallback, true);
  const finds = h.calls.find;
  // Close enough, but too soon: no retry.
  h.clock.t += 2_000;
  await h.fix(100, 50);
  assert.equal(h.calls.find, finds, 'throttled');
  assert.equal(h.state.route.fallback, true);
  h.clock.t += 3_000;
  await h.fix(101, 50); // a new fix (same lat/lng would not be one)
  assert.equal(h.calls.find, finds + 1);
  assert.equal(h.state.route.fallback, false);
  assert.equal(h.state.route.destId, 'place-a');
});

test('no off-route reroute on a fallback route', async () => {
  const h = harness();
  await h.fix(100, 200);
  await h.patch({ destination: PLACE_A });
  const finds = h.calls.find;
  // Far off the straight line, still > 150 m from the graph, fixes < 5 s apart.
  h.clock.t += 1_000;
  await h.fix(-100, 300);
  h.clock.t += 1_000;
  await h.fix(-110, 300);
  assert.equal(h.calls.find, finds);
  assert.equal(h.state.route.fallback, true);
  assert.ok(h.state.route.progress.offM > 25);
});

test('destination cleared sets route to null', async () => {
  const h = harness();
  await h.fix(0, 5);
  await h.patch({ destination: PLACE_A });
  assert.ok(h.state.route);
  await h.patch({ destination: null });
  assert.equal(h.state.route, null);
  assert.equal(h.router.current(), null);
  // Later fixes do not bring it back.
  await h.fix(10, 5);
  assert.equal(h.state.route, null);
});

test('a destination cleared while the graph loads leaves route null', async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const h = harness({ loadJson: () => gate.then(() => GRAPH_JSON) });
  await h.fix(0, 5);
  const pending = h.patch({ destination: PLACE_A });
  await h.patch({ destination: null });
  release();
  await pending;
  assert.equal(h.state.route, null);
});

test('a student inside a building gets a route that can leave by any side', async () => {
  // Paths 10 m north and 20 m south of a 100 m block, joined far to the west.
  const json = graphJson(
    [[-400, 60], [100, 60], [-400, -70], [100, -70], [100, -300]],
    [[0, 1, 'footway'], [0, 2, 'footway'], [2, 3, 'footway'], [3, 4, 'footway']],
  );
  const block = placeAt(0, 0, [[-50, -50], [50, -50], [50, 50], [-50, 50]], 'block');
  const h = harness({ loadJson: async () => json, loadPlaces: async () => [block] });
  await h.fix(0, 5);
  await h.patch({ destination: placeAt(100, -300, [], 'south') });
  assert.ok(h.state.route.lengthM < 420, `got ${h.state.route.lengthM}`);
});

test('a failed places load still gives a real route', async () => {
  const h = harness({ loadPlaces: async () => { throw new Error('offline'); } });
  await h.fix(0, 5);
  await h.patch({ destination: PLACE_A });
  assert.equal(h.state.route.fallback, false);
});

test('a reroute while walking is not sent back through the door of a building GPS drifted into', async () => {
  const seen = [];
  const hall = { ...placeAt(200, 60, [[150, 40], [250, 40], [250, 80], [150, 80]], 'hall'), entrances: [at(200, 80)] };
  const state = { user: {}, destination: null, route: null };
  let t = 1e6;
  const router = createRouter({
    loadJson: async () => GRAPH_JSON,
    loadPlaces: async () => [hall],
    now: () => t,
    set: (p) => Object.assign(state, p),
    findRoute: (g, from, to, o) => { seen.push(o.leaving); return realFindRoute(g, from, to, o); },
  });
  const send = async (p) => { Object.assign(state, p); await router.onState(state, p); };
  const fix = (x, y) => send({ user: { ...at(x, y), accuracy: 5 } });
  await fix(0, 0);
  await send({ destination: PLACE_A });
  for (const y of [55, 56, 57]) { t += 6000; await fix(200, y); }
  assert.equal(seen.at(-1)?.id, 'hall');
  assert.deepEqual(seen.at(-1).entrances, []);
});
