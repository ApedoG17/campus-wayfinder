// 3D campus view, map style: the entry point that wires the map3d modules
// together. Owner: agent D. Spec: docs/superpowers/specs/2026-12-13-map-style-3d-design.md
// Contract: contract/api.md, contract/decisions.md (D1, D16), contract/ui-spec.md ("D 3D").
//
// - Renders the Map | 3D #toggle and shows/hides #map and #scene3d by state.view.
// - Lazy: three.js, the map3d modules and data/map3d.json load on the first
//   3D open or at browser idle time. Without map3d.json the world is built
//   from places.json outlines and a notice joins the attribution.
// - Renders only while screen === 'guide' && view === '3d', and only on frames
//   where something changed (dirty) or the camera is easing.
// - Camera: follow (heading-up, camera.js followRig) or free (after any
//   gesture). The Re-centre button eases back to follow in 0.6 s.
// - A failed download (three.js, the modules, places.json, or map3d.json for
//   any reason but a 404 or bad JSON) shows "3D view unavailable" and is
//   retried on the next 3D open. Any error inside the running 3D is logged
//   once, shows the same note and stops the 3D for the session. Either way the
//   Map view, the toggle and guidance never depend on this module (D1).
//   Reads state.route only (D16).

import { get, set, subscribe, loadPlaces } from './state.js';

const FOV = 38;
const DEFAULT_ORIGIN = { lat: 5.6506, lng: -0.1869 }; // map3d.json's origin
const OVERVIEW_PITCH = 50;
const OVERVIEW_DIST = 900; // campus centre, no destination
const OVERVIEW_DEST_DIST = 450;
const RECENTRE_MS = 600;
const HEADING_DEADBAND = 2; // degrees; smaller heading changes are ignored in follow
const FOLLOW_EASE = 6; // 1/s, exponential approach to the follow rig
const TRAVEL_MIN_M = 3; // movement needed for a direction-of-travel heading
const PROGRESS_MS = 1000; // overlay.setProgressRest at most this often
const RECENTRE_GAP = 12; // px above the card stack
const PIN_ROOM = 44; // px of extra headroom for the destination pin in follow framing
const WORLD_LIMIT = 3000; // m; keep the look-at point over the ground plane
const SIM_EVENT = 'wayfinder:simulate';

// Spec §4 lighting.
const HEMI = { sky: 0xffffff, ground: 0xc9ced6, intensity: 1.7 };
const SKY = 0xd3e4f1; // seen above the horizon when the view is tilted low
const SUN = { color: 0xfffaf2, intensity: 2.2, mapSize: 2048 };

const TARGET_ICON =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" ' +
  'fill="currentColor" stroke="none"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

let els = null;
let lib = null; // { THREE, BGU, camera, world, overlay, labels, gestures, quality }
let libPromise = null;
let dataPromise = null;
let ctx = null; // everything built on the first 3D open
let failed = false; // a runtime error: the 3D stays off for the session
let attribEl = null; // attribution corner, also used before ctx exists
let running = false;
let rafId = 0;
let dirty = true;

const stats = { running: false, fps: 0, renders: 0, calls: 0, triangles: 0, frameMs: 0, quality: [], mode: 'free', building: true };

const isActive = () => get().screen === 'guide' && get().view === '3d';

function fail(err) {
  if (!failed) console.error('[scene3d] 3D view stopped', err);
  failed = true;
  stopLoop();
  try {
    setUnavailable(true);
  } catch {
    // the note is best effort
  }
}

// The attribution corner (created once, kept across retries).
function ensureAttrib() {
  if (!attribEl) {
    attribEl = document.createElement('div');
    attribEl.className = 's3d-attrib';
    const osm = document.createElement('span');
    osm.textContent = '© OpenStreetMap contributors';
    attribEl.appendChild(osm);
    els.scene.appendChild(attribEl);
  }
  return attribEl;
}

// One line in the attribution corner while the 3D can't start or has stopped.
function setUnavailable(on) {
  const a = ensureAttrib();
  let note = a.querySelector('.s3d-unavail');
  if (on && !note) {
    note = document.createElement('span');
    note.className = 's3d-unavail';
    note.textContent = '3D view unavailable';
    a.appendChild(note);
  } else if (!on && note) {
    note.remove();
  }
  // Keep it above the cards even before the 3D has measured anything.
  if (on && !ctx) a.style.bottom = `${coveredBand().bottom + 6}px`;
}

function loadLib() {
  if (!libPromise) {
    libPromise = Promise.all([
      import('three'),
      import('three/addons/utils/BufferGeometryUtils.js'),
      import('./map3d/camera.js'),
      import('./map3d/world.js'),
      import('./map3d/overlay.js'),
      import('./map3d/labels.js'),
      import('./map3d/gestures.js'),
      import('./map3d/quality.js'),
    ])
      .then(([THREE, BGU, camera, world, overlay, labels, gestures, quality]) => {
        lib = { THREE, BGU, camera, world, overlay, labels, gestures, quality };
        return lib;
      })
      .catch((err) => {
        libPromise = null; // allow a retry on the next open
        throw err;
      });
  }
  return libPromise;
}

// data/map3d.json, or null when it is missing (404) or not valid map data
// (fallback world, kept for the session). Any other failure (network, other
// HTTP status) rejects and is retried on the next call.
function loadMap3d() {
  if (!dataPromise) {
    const absent = (err) => {
      console.warn('[scene3d] detailed 3D map unavailable, using places.json outlines', err);
      return null;
    };
    dataPromise = fetch('/data/map3d.json')
      .then((r) => {
        if (r.status === 404) return absent(new Error('map3d.json 404'));
        if (!r.ok) throw new Error(`map3d.json ${r.status}`);
        return r.json().then(
          (d) => (d && Array.isArray(d.buildings) ? d : absent(new Error('map3d.json: no buildings'))),
          (err) => absent(err), // invalid JSON
        );
      })
      .catch((err) => {
        dataPromise = null; // transient: try again on the next 3D open
        throw err;
      });
  }
  return dataPromise;
}

// ---------------------------------------------------------------------------
// DOM: toggle, show/hide
// ---------------------------------------------------------------------------

function renderToggle() {
  const t = els.toggle;
  if (!t) return;
  t.classList.add('s3d-seg');
  t.replaceChildren();
  for (const [view, text] of [['map', 'Map'], ['3d', '3D']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.view = view;
    b.textContent = text;
    b.addEventListener('click', () => {
      if (get().view !== view) set({ view });
    });
    t.appendChild(b);
  }
}

function updateToggle(view) {
  const t = els.toggle;
  if (!t) return;
  t.dataset.view = view;
  for (const b of t.querySelectorAll('button')) {
    b.setAttribute('aria-pressed', b.dataset.view === view ? 'true' : 'false');
  }
}

function setShown(el, shown) {
  if (!el) return;
  el.hidden = !shown;
  el.style.display = shown ? '' : 'none';
}

function applyView(view) {
  const is3d = view === '3d';
  updateToggle(view);
  setShown(els.map, !is3d);
  setShown(els.scene, is3d);
  syncRunning();
}

function syncRunning() {
  if (isActive()) start3d();
  else stopLoop();
}

let starting = false;
async function start3d() {
  if (starting || failed) return;
  starting = true;
  try {
    let places, data;
    try {
      await loadLib();
      [places, data] = await Promise.all([loadPlaces(), loadMap3d()]);
    } catch (err) {
      // A download failed: say so and try again on the next 3D open.
      console.warn('[scene3d] 3D view could not load; retrying on the next open', err);
      setUnavailable(true);
      return;
    }
    if (!isActive()) return;
    setUnavailable(false);
    if (!ctx) init3d(places, data);
    measure();
    dirty = true;
    startLoop();
  } catch (err) {
    fail(err);
  } finally {
    starting = false;
  }
}

// ---------------------------------------------------------------------------
// three.js setup (once)
// ---------------------------------------------------------------------------

function init3d(places, data) {
  const { THREE, BGU } = lib;
  const origin = data && data.origin && Number.isFinite(data.origin.lat) ? data.origin : DEFAULT_ORIGIN;
  const worldData = data || lib.world.worldDataFromPlaces(places, origin);
  const project = lib.camera.makeProjector(origin);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(data ? SKY : lib.world.STYLE.background, 1);
  const canvas = renderer.domElement;
  canvas.className = 's3d-canvas';
  canvas.style.touchAction = 'none';
  els.scene.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(HEMI.sky, HEMI.ground, HEMI.intensity));
  const sun = new THREE.DirectionalLight(SUN.color, SUN.intensity);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SUN.mapSize, SUN.mapSize);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  sun.shadow.radius = 4;
  scene.add(sun, sun.target);

  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 6000);

  const world = lib.world.createWorld(THREE, BGU, worldData, { detail: !!data });
  scene.add(world.group);
  const overlay = lib.overlay.createOverlay(THREE, BGU, project);
  scene.add(overlay.group);
  const labels = lib.labels.createLabelLayer(els.scene);

  const attrib = ensureAttrib();
  if (!data) {
    const note = document.createElement('span');
    note.textContent = 'Detailed 3D map unavailable';
    attrib.appendChild(note);
  }

  const recentre = document.createElement('button');
  recentre.type = 'button';
  recentre.className = 's3d-recentre';
  recentre.setAttribute('aria-label', 'Re-centre on you');
  recentre.innerHTML = TARGET_ICON;
  recentre.hidden = true;
  recentre.addEventListener('click', () => guard(() => recentreNow()));
  els.scene.appendChild(recentre);

  ctx = {
    renderer, canvas, scene, camera, sun, world, overlay, labels, attrib, recentre, project, places,
    roads: worldData.roads || [],
    worldDone: false,
    quality: lib.quality.createQualityController({ thresholdMs: 40, windowMs: 2000 }),
    size: { w: 0, h: 0 },
    band: { top: 0, bottom: 0 },
    shadowExt: 0,
    // camera
    mode: lib.camera.initialCameraMode,
    auto: true, // no gesture since the system last framed the view
    rig: null,
    anim: null, // { from, t0 } while easing back to follow
    user: null, // projected fix { x, z }
    travelFrom: null,
    travelHeading: null,
    followHeading: null,
    dest: null, // projected destination { x, z }
    destId: undefined, // forces the first syncDestination
    cands: [], // what labels.update gets (see rebuildCands)
    placeCands: [],
    userCand: null,
    // route
    routePoints: undefined,
    routeDest: undefined,
    restAt: -Infinity,
    restTimer: 0,
    straightAt: -Infinity, // straight line you -> destination (no real route)
    straightTimer: 0,
    candsPending: false, // label candidates wait for the world build
    // loop
    lastT: 0,
    renderedLast: false,
    wasBuilding: true,
    settle: false, // labels need one forced declutter when the camera stops
  };

  ctx.detachGestures = lib.gestures.attachGestures(canvas, {
    start: () => guard(onGestureStart),
    pan: (dx, dy) => guard(() => onPan(dx, dy)),
    zoom: (f, cx, cy) => guard(() => onZoom(f, cx, cy)),
    rotate: (deg) => guard(() => onRotate(deg)),
    tilt: (deg) => guard(() => onTilt(deg)),
  });

  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => guard(onResize));
    for (const el of [els.scene, els.guideTop, els.app]) if (el) ro.observe(el);
  }
  window.addEventListener('resize', () => guard(onResize));
  window.addEventListener('orientationchange', () => guard(onResize));

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() =>
      guard(() => {
        labels.remeasure();
        markDirty();
      }),
    );
  }

  // Initial sync with the current state.
  syncUser(get().user);
  syncDestination(get().destination);
  syncRoute(get().route);
  dispatch({ type: 'fix', hasFix: !!ctx.user });
  dispatch({ type: 'recentre' }); // follow if there's a fix, else stays free
  ctx.anim = null;
  if (ctx.mode.mode === 'free') ctx.rig = overviewRig();
}

function guard(fn) {
  if (failed || !ctx) return;
  try {
    fn();
  } catch (err) {
    fail(err);
  }
}

// ---------------------------------------------------------------------------
// Size and covered bands
// ---------------------------------------------------------------------------

function onResize() {
  if (!isActive()) return;
  measure();
}

// Canvas size, plus the px covered by #guide-top (top) and the main#app card
// stack (bottom), measured live (spec Decision 3).
function coveredBand() {
  const r = els.scene.getBoundingClientRect();
  const w = Math.round(r.width) || window.innerWidth;
  const h = Math.round(r.height) || window.innerHeight;
  const top0 = r.top || 0;
  let top = 0;
  let bottom = 0;
  const gt = els.guideTop && els.guideTop.getBoundingClientRect();
  if (gt && gt.height > 0) top = Math.max(0, Math.min(h, Math.round(gt.bottom - top0)));
  const app = els.app && els.app.getBoundingClientRect();
  if (app && app.width > 0) bottom = Math.max(0, Math.min(h - top, Math.round(top0 + h - app.top)));
  return { w, h, top, bottom };
}

function measure() {
  const { w, h, top, bottom } = coveredBand();
  if (w !== ctx.size.w || h !== ctx.size.h) {
    ctx.renderer.setSize(w, h, false);
    ctx.camera.aspect = w / h;
    ctx.camera.updateProjectionMatrix();
    ctx.size = { w, h };
  }
  ctx.band = { top, bottom };
  stats.band = ctx.band;
  ctx.recentre.style.bottom = `${bottom + RECENTRE_GAP}px`;
  ctx.attrib.style.bottom = `${bottom + 6}px`;
  markDirty();
}

// ---------------------------------------------------------------------------
// Camera: follow / free
// ---------------------------------------------------------------------------

function dispatch(event) {
  const prev = ctx.mode;
  ctx.mode = lib.camera.cameraModeReducer(prev, event);
  if (prev.mode === 'free' && ctx.mode.mode === 'follow') {
    // ease from wherever the camera is now (none on the very first frame)
    ctx.anim = ctx.rig ? { from: { ...ctx.rig }, t0: performance.now() } : null;
  }
  if (ctx.mode.mode === 'follow') ctx.auto = true;
  stats.mode = ctx.mode.mode;
  ctx.recentre.hidden = !lib.camera.showRecentre(ctx.mode);
  markDirty();
}

function recentreNow() {
  ctx.auto = true;
  dispatch({ type: 'recentre' });
}

// No fix: look at the destination, or the campus centre, from the south.
function overviewRig() {
  const d = ctx.dest;
  return lib.camera.clampRig({
    tx: d ? d.x : 0,
    tz: d ? d.z : 0,
    dist: d ? OVERVIEW_DEST_DIST : OVERVIEW_DIST,
    heading: 0,
    pitch: OVERVIEW_PITCH,
  });
}

function followTarget() {
  const { w, h } = ctx.size;
  return lib.camera.followRig({
    user: ctx.user,
    headingDeg: ctx.followHeading,
    prevHeading: ctx.rig ? ctx.rig.heading : null,
    dest: ctx.dest,
    // followRig keeps the destination's base 40 px below the band top; the
    // pin label stands taller than that, so reserve room for it too.
    band: { top: ctx.band.top + (ctx.dest ? PIN_ROOM : 0), bottom: ctx.band.bottom, height: h },
    fovDeg: FOV,
    aspect: w / h,
  });
}

const near = (a, b) =>
  Math.abs(a.tx - b.tx) + Math.abs(a.tz - b.tz) < 0.05 &&
  Math.abs(a.dist - b.dist) < 0.2 &&
  Math.abs(((b.heading - a.heading + 540) % 360) - 180) < 0.05 &&
  Math.abs(a.pitch - b.pitch) < 0.05;

// Advances the rig one frame. Returns true while it is still moving.
function updateRig(dt, now) {
  if (ctx.mode.mode !== 'follow' || !ctx.user) {
    ctx.anim = null;
    if (!ctx.rig) ctx.rig = overviewRig();
    return false;
  }
  const target = followTarget();
  if (ctx.anim) {
    const t = (now - ctx.anim.t0) / RECENTRE_MS;
    ctx.rig = lib.camera.easeRig(ctx.anim.from, target, lib.camera.easeInOut(t));
    if (t >= 1) ctx.anim = null;
    return true;
  }
  if (!ctx.rig) {
    ctx.rig = target;
    return true;
  }
  const next = lib.camera.easeRig(ctx.rig, target, 1 - Math.exp(-dt * FOLLOW_EASE));
  if (near(next, target)) {
    const moved = !near(ctx.rig, target);
    ctx.rig = target;
    return moved;
  }
  ctx.rig = next;
  return true;
}

function applyRig() {
  const { camera, sun, rig } = ctx;
  stats.rig = rig;
  const pose = lib.camera.cameraPose(rig);
  camera.position.set(pose.position.x, pose.position.y, pose.position.z);
  camera.lookAt(pose.target.x, 0, pose.target.z);
  camera.updateMatrixWorld();

  // Sun to the side of the view (right, slightly ahead), so shadows fall
  // across the ground; the shadow box follows the look-at point.
  const ext = Math.min(1100, Math.max(350, rig.dist * 1.4));
  const s = ext / 700;
  const h = (rig.heading * Math.PI) / 180;
  const fx = Math.sin(h);
  const fz = -Math.cos(h);
  const rx = -fz; // right of the view direction
  const rz = fx;
  sun.position.set(rig.tx + (rx * 420 + fx * 120) * s, 380 * s, rig.tz + (rz * 420 + fz * 120) * s);
  sun.target.position.set(rig.tx, 0, rig.tz);
  sun.target.updateMatrixWorld();
  if (Math.abs(ext - ctx.shadowExt) > ctx.shadowExt * 0.05) {
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -ext;
    sc.right = sc.top = ext;
    sc.near = 10;
    sc.far = 1600 * s;
    sc.updateProjectionMatrix();
    ctx.shadowExt = ext;
  }
  ctx.overlay.setBand(lib.overlay.widthBand(rig.dist));
  // Ring and dot keep their screen size; halo and cone are capped (overlay.js).
  ctx.overlay.setMarkerScale(rig.dist);
}

// ---- gestures (free mode) ----

function onGestureStart() {
  ctx.auto = false;
  ctx.anim = null;
  dispatch({ type: 'gesture' });
}

function setRig(r) {
  const c = lib.camera.clampRig(r);
  c.tx = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, c.tx));
  c.tz = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, c.tz));
  ctx.rig = c;
  ctx.settle = true;
  markDirty();
}

function onPan(dx, dy) {
  const r = ctx.rig;
  if (!r) return;
  // metres per px at the look-at point; vertical moves stretch by 1/sin(pitch)
  const k = (2 * r.dist * Math.tan((FOV * Math.PI) / 360)) / (ctx.size.h || 1);
  const ky = k / Math.max(0.3, Math.sin((r.pitch * Math.PI) / 180));
  const h = (r.heading * Math.PI) / 180;
  const fx = Math.sin(h);
  const fz = -Math.cos(h);
  // drag right moves the map right (target left); drag down moves it down (target ahead)
  setRig({ ...r, tx: r.tx - -fz * dx * k + fx * dy * ky, tz: r.tz - fx * dx * k + fz * dy * ky });
}

// Ground point (y = 0) under canvas px (cx, cy), or null above the horizon.
function groundAt(cx, cy) {
  const { THREE } = lib;
  const { camera } = ctx;
  const { w, h } = ctx.size;
  const v = new THREE.Vector3((cx / w) * 2 - 1, 1 - (cy / h) * 2, 0.5).unproject(camera);
  v.sub(camera.position).normalize();
  if (v.y > -1e-3) return null;
  const t = -camera.position.y / v.y;
  return { x: camera.position.x + v.x * t, z: camera.position.z + v.z * t };
}

function onZoom(factor, cx, cy) {
  const r = ctx.rig;
  if (!r || !(factor > 0)) return;
  applyRig();
  const before = groundAt(cx, cy);
  setRig({ ...r, dist: r.dist * factor });
  applyRig();
  const after = groundAt(cx, cy);
  if (before && after) setRig({ ...ctx.rig, tx: ctx.rig.tx + before.x - after.x, tz: ctx.rig.tz + before.z - after.z });
}

function onRotate(deg) {
  // twisting clockwise turns the map clockwise: the view heading turns back
  if (ctx.rig) setRig({ ...ctx.rig, heading: ctx.rig.heading - deg });
}

function onTilt(deg) {
  // fingers down the screen look more steeply down
  if (ctx.rig) setRig({ ...ctx.rig, pitch: ctx.rig.pitch + deg });
}

// ---------------------------------------------------------------------------
// State → scene
// ---------------------------------------------------------------------------

const hasPos = (p) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
const turnDeg = (a, b) => ((b - a + 540) % 360) - 180;
const headingTo = (a, b) => ((Math.atan2(b.x - a.x, -(b.z - a.z)) * 180) / Math.PI + 360) % 360;

function syncUser(user) {
  ctx.overlay.setUser(user);
  const ok = hasPos(user);
  const had = !!ctx.user;
  if (!ok) {
    ctx.user = null;
  } else {
    const p = ctx.project(user.lat, user.lng);
    ctx.user = p;
    if (!ctx.travelFrom) ctx.travelFrom = p;
    else if (Math.hypot(p.x - ctx.travelFrom.x, p.z - ctx.travelFrom.z) >= TRAVEL_MIN_M) {
      ctx.travelHeading = headingTo(ctx.travelFrom, p);
      ctx.travelFrom = p;
    }
    updateFollowHeading(user);
    if (ctx.userCand) {
      ctx.userCand.x = p.x;
      ctx.userCand.z = p.z;
    }
  }
  if (ok !== had) rebuildCands();
  if (ok !== had && lib) {
    dispatch({ type: 'fix', hasFix: ok });
    // A first fix while the view is still the system's overview: follow.
    if (ok && ctx.auto) dispatch({ type: 'recentre' });
  }
  syncStraight(ok !== had);
  markDirty();
}

// Compass heading, else direction of travel, else towards the destination;
// changes under 2° are ignored (spec Decision 4).
function updateFollowHeading(user) {
  let hd = Number.isFinite(user && user.heading) ? user.heading : ctx.travelHeading;
  if (!Number.isFinite(hd) && ctx.dest && ctx.user) hd = headingTo(ctx.user, ctx.dest);
  if (!Number.isFinite(hd)) return;
  if (ctx.followHeading == null || Math.abs(turnDeg(ctx.followHeading, hd)) >= HEADING_DEADBAND) {
    ctx.followHeading = hd;
  }
}

function syncDestination(place) {
  const id = place ? place.id : null;
  if (id === ctx.destId && (!place || ctx.dest)) return false;
  ctx.destId = id;
  ctx.dest = place && hasPos(place) ? ctx.project(place.lat, place.lng) : null;
  ctx.world.hideRoofs(ctx.overlay.setDestination(place, ctx.world.buildings, { roofs: true, isModelled: ctx.world.isModelled }));
  refreshPlaceCands();
  if (!Number.isFinite(get().user && get().user.heading)) updateFollowHeading(get().user);
  markDirty();
  return true;
}

// The places' label candidates for the current destination. Kept out of the
// first open's critical path: while the world is still being built there are
// none yet, and the first frame after the build computes them.
function refreshPlaceCands() {
  if (!ctx.worldDone) {
    ctx.candsPending = true;
    ctx.placeCands = [];
  } else {
    ctx.candsPending = false;
    ctx.placeCands = lib.labels.labelCandidates({
      places: ctx.places,
      buildings: ctx.world.buildings,
      roads: ctx.roads,
      project: ctx.project,
      destId: ctx.destId,
    });
  }
  rebuildCands();
}

// Label candidates = the places' labels plus, while there's a fix, an empty
// top-priority box over your dot so no label ever covers it. The user box is
// moved in place on each fix (same array: labels.js only re-declutters); a
// new array is built only when the destination or fix availability changes.
const USER_BOX = 30; // px
function rebuildCands() {
  ctx.userCand = ctx.user
    ? { id: 'you', kind: 'you', priority: -1, text: '', x: ctx.user.x, y: 0.5, z: ctx.user.z, w: USER_BOX, h: USER_BOX }
    : null;
  ctx.cands = ctx.userCand ? [ctx.userCand, ...(ctx.placeCands || [])] : ctx.placeCands || [];
}

// Rebuild the route only when its points or destination change; the walked
// part (progress.rest) is pushed at most once a second (spec §5).
function syncRoute(route) {
  syncStraight(true);
  const destId = ctx.destId;
  if (!route || route.points !== ctx.routePoints || destId !== ctx.routeDest) {
    ctx.overlay.setRoute(route || null, destId);
    const real = route && route.destId === destId && !route.fallback && route.points;
    ctx.world.clearTrees(real ? real.map((p) => ctx.project(p.lat, p.lng)) : null);
    ctx.routePoints = route ? route.points : undefined;
    ctx.routeDest = destId;
    ctx.restAt = performance.now();
    clearTimeout(ctx.restTimer);
    ctx.restTimer = 0;
    markDirty();
    return;
  }
  const wait = ctx.restAt + PROGRESS_MS - performance.now();
  if (wait <= 0) pushRest();
  else if (!ctx.restTimer) ctx.restTimer = setTimeout(() => guard(pushRest), wait);
}

// As on the Map: without a real route, a dashed straight line from you to the
// destination (overlay.setStraight draws it only then). Moves with you at
// most once a second; a gained or lost fix, a new destination or route
// update it at once.
function syncStraight(now) {
  const wait = ctx.straightAt + PROGRESS_MS - performance.now();
  if (now || wait <= 0) pushStraight();
  else if (!ctx.straightTimer) ctx.straightTimer = setTimeout(() => guard(pushStraight), wait);
}

function pushStraight() {
  clearTimeout(ctx.straightTimer);
  ctx.straightTimer = 0;
  ctx.straightAt = performance.now();
  const s = get();
  ctx.overlay.setStraight(hasPos(s.user) ? s.user : null, hasPos(s.destination) ? s.destination : null);
  markDirty();
}

function pushRest() {
  ctx.restTimer = 0;
  ctx.restAt = performance.now();
  const r = get().route;
  if (!r || r.points !== ctx.routePoints) return;
  ctx.overlay.setProgressRest(r.progress && Array.isArray(r.progress.rest) ? r.progress.rest : null);
  markDirty();
}

// ---------------------------------------------------------------------------
// Quality step-down (spec §5)
// ---------------------------------------------------------------------------

function applyQuality(step) {
  if (!step) return;
  stats.quality.push(step);
  const { renderer, sun, world } = ctx;
  if (step === 'shadows-off') {
    renderer.shadowMap.enabled = false;
    sun.castShadow = false;
    world.setShadows(false);
  } else if (step === 'pixel-ratio-1') {
    renderer.setPixelRatio(1);
    renderer.setSize(ctx.size.w, ctx.size.h, false);
  } else if (step === 'edges-off') {
    world.setEdgesVisible(false);
  }
  markDirty();
}

// ---------------------------------------------------------------------------
// Render loop (only while screen === 'guide' && view === '3d')
// ---------------------------------------------------------------------------

let fpsT0 = 0;
let fpsCount = 0;
let renderCount = 0;

// The loop runs only while there's work: the world build, a moving camera,
// a dirty scene or one pending label declutter. Then it stops requesting
// frames until markDirty() restarts it.
function frame(now) {
  if (!running) return;
  let more = false;
  try {
    more = tick(now);
  } catch (err) {
    fail(err);
    return;
  }
  if (more && running) rafId = requestAnimationFrame(frame);
  else {
    running = false;
    stats.running = false;
    rafId = 0;
  }
}

// Mark the scene changed; restarts the loop if it went idle.
function markDirty() {
  dirty = true;
  if (ctx && !running && !failed && isActive()) startLoop();
}

// Labels also keep clear of the attribution line just above the cards. (Not
// of the Re-centre button's taller strip: the box that keeps labels off your
// dot is dropped by labels.js when it reaches into the covered band, so a
// tall strip would let labels cover the dot whenever you're near the cards.)
const LABEL_CLEAR = 22; // px
function labelBand() {
  return { top: ctx.band.top, bottom: ctx.band.bottom + LABEL_CLEAR };
}

function tick(now) {
  const gap = ctx.lastT ? now - ctx.lastT : 0;
  const dt = gap ? Math.min(0.1, gap / 1000) : 0.016;
  ctx.lastT = now;

  let building = false;
  if (!ctx.worldDone) {
    // Most build units only add to pending geometry; render only when a
    // merge put a new mesh in the scene (or the build ended).
    const meshes = ctx.world.group.children.length;
    ctx.worldDone = ctx.world.step(8);
    building = !ctx.worldDone;
    stats.building = building;
    if (ctx.worldDone || ctx.world.group.children.length !== meshes) dirty = true;
    if (ctx.worldDone) ctx.settle = true; // new building heights under the labels
  } else if (ctx.candsPending) {
    // the frame after the build: the label candidates (refreshPlaceCands)
    refreshPlaceCands();
    dirty = true;
    ctx.settle = true;
  }

  const moving = updateRig(dt, now);
  if (moving) ctx.settle = true;
  const render = moving || dirty;
  if (render) {
    const t0 = performance.now();
    applyRig();
    ctx.renderer.render(ctx.scene, ctx.camera);
    ctx.labels.update(ctx.camera, ctx.cands, labelBand());
    stats.frameMs = performance.now() - t0;
    // Clear dirty before a quality step: the step resizes or changes the
    // canvas after this render (a resize clears it), and its markDirty()
    // must survive so the next frame draws again.
    dirty = false;
    // Frame times only count back-to-back rendered frames after the build.
    if (ctx.renderedLast && !building && !ctx.wasBuilding && gap) applyQuality(ctx.quality.push(gap, now));
    ctx.renderedLast = true;
    renderCount++;
  } else {
    ctx.renderedLast = false;
    if (ctx.settle) {
      // the camera stopped: one full declutter
      ctx.labels.update(ctx.camera, ctx.cands, labelBand(), { force: true });
      ctx.settle = false;
    }
  }
  ctx.wasBuilding = building;

  fpsCount++;
  if (now - fpsT0 >= 1000) {
    const secs = (now - fpsT0) / 1000;
    stats.fps = Math.round(fpsCount / secs);
    stats.renders = Math.round(renderCount / secs);
    stats.calls = ctx.renderer.info.render.calls;
    stats.triangles = ctx.renderer.info.render.triangles;
    fpsCount = 0;
    renderCount = 0;
    fpsT0 = now;
  }
  // one more frame after a render, so a stop gets its forced declutter
  return building || render || ctx.settle;
}

function startLoop() {
  if (running || failed || !ctx) return;
  running = true;
  stats.running = true;
  ctx.lastT = 0;
  ctx.renderedLast = false;
  fpsT0 = performance.now();
  fpsCount = 0;
  renderCount = 0;
  rafId = requestAnimationFrame(frame);
}

function stopLoop() {
  running = false;
  stats.running = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  stats.fps = 0;
  stats.renders = 0;
}

// ---------------------------------------------------------------------------
// Init (self-initialising module, decisions.md D1)
// ---------------------------------------------------------------------------

function init() {
  els = {
    map: document.getElementById('map'),
    scene: document.getElementById('scene3d'),
    toggle: document.getElementById('toggle'),
    guideTop: document.getElementById('guide-top'),
    app: document.getElementById('app'),
  };
  if (!els.scene) {
    console.warn('[scene3d] #scene3d not found');
    return;
  }
  renderToggle();

  let lastView = null;
  subscribe((state, patch) => {
    if (ctx && !failed) {
      guard(() => {
        if ('destination' in patch && syncDestination(state.destination) && state.destination) {
          dispatch({ type: 'destination' });
          if (!ctx.user) ctx.rig = overviewRig();
        }
        if ('user' in patch) syncUser(state.user);
        if ('route' in patch || 'destination' in patch) syncRoute(state.route);
        if ('screen' in patch && state.screen === 'guide') {
          dispatch({ type: 'recentre' }); // guidance (re)starts in follow
          if (!ctx.user) ctx.rig = overviewRig();
        }
      });
    }
    if ('view' in patch && state.view !== lastView) {
      lastView = state.view;
      applyView(state.view);
    } else if ('screen' in patch) {
      syncRunning();
    }
  });

  window.addEventListener(SIM_EVENT, (e) => {
    if (!(e.detail && e.detail.active)) return;
    guard(() => {
      // A walk starts: follow now if there's a fix, else from its first fix
      // (syncUser re-centres while auto), even after a pan.
      ctx.auto = true;
      dispatch({ type: 'simulate' });
    });
  });

  lastView = get().view;
  applyView(lastView);

  // Warm the downloads in idle time so the first switch to 3D is quick.
  const warm = () => {
    loadLib().catch(() => {});
    loadMap3d().catch(() => {});
  };
  if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 5000 });
  else setTimeout(warm, 2000);

  Object.defineProperty(window, '__scene3d', { value: stats, configurable: true });
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}
