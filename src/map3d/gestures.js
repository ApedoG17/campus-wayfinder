// Pointer, touch and wheel handling for the 3D view. Nothing from three.js.
// The pure maths (two-point state, pinch/twist/tilt diff, twist gate, wheel
// factor) is exported for Node tests; attachGestures is a thin DOM binder that
// only routes events through it. No DOM access happens at import time.
//
// Callback conventions (screen px, y down; the caller maps them to the rig):
//   pan(dx, dy)          finger/mouse moved by (dx, dy) px
//   zoom(factor, cx, cy) multiply camera distance by factor (< 1 = closer),
//                        anchored at (cx, cy) px relative to el
//   rotate(deg)          twist / horizontal orbit; positive = clockwise on screen
//   tilt(deg)            positive = fingers / mouse moved down the screen
//   start()              once per gesture, before the first other callback

export const TILT_DEG_PER_PX = 0.25;
export const ORBIT_DEG_PER_PX = 0.3;
const WHEEL_BASE = 1.0015;
const TILT_MAX_TWIST = 5; // degrees: a twist this large is not a tilt
const TWIST_THRESHOLD = 8; // degrees of accumulated twist before rotating starts
const WHEEL_IDLE_MS = 250; // a wheel burst ends after this much quiet
const LINE_PX = 16;
const PAGE_PX = 800;

const DEG = 180 / Math.PI;

export function twoPointState(p1, p2) {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  return { cx: (p1.x + p2.x) / 2, cy: (p1.y + p2.y) / 2, dist: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) * DEG };
}

// Signed shortest angle change, in (-180, 180].
function angleDelta(a, b) {
  let d = (b - a) % 360;
  if (d <= -180) d += 360;
  else if (d > 180) d -= 360;
  return d;
}

// Change between two successive two-point states. A tilt is a two-finger
// vertical drag: the midpoint moves vertically by more than twice the spread
// change and the pair twists by under 5 degrees. A tilt frame reports only the
// tilt (no pan, pinch or twist) so the map does not slide while tilting.
export function diffTwoPoint(prev, next) {
  const dcx = next.cx - prev.cx;
  const dcy = next.cy - prev.cy;
  const dDist = next.dist - prev.dist;
  const dAngle = angleDelta(prev.angle, next.angle);
  if (Math.abs(dcy) > 2 * Math.abs(dDist) && Math.abs(dAngle) < TILT_MAX_TWIST && Math.abs(dcy) > Math.abs(dcx)) {
    return { scale: 1, rotateDeg: 0, tiltDeg: dcy * TILT_DEG_PER_PX, panDx: 0, panDy: 0 };
  }
  return {
    scale: prev.dist > 0 ? next.dist / prev.dist : 1,
    rotateDeg: dAngle,
    tiltDeg: 0,
    panDx: dcx,
    panDy: dcy,
  };
}

// Holds back twist until |accumulated| passes the threshold, so pinching does
// not rotate the map by accident; then releases the total and passes later
// twists straight through until reset() (next gesture).
export function createTwistGate(threshold = TWIST_THRESHOLD) {
  let acc = 0;
  let open = false;
  return {
    push(deg) {
      if (open) return deg;
      acc += deg;
      if (Math.abs(acc) > threshold) {
        open = true;
        const out = acc;
        acc = 0;
        return out;
      }
      return 0;
    },
    reset() {
      acc = 0;
      open = false;
    },
  };
}

// Wheel delta -> distance factor (1.0015^deltaY px). deltaMode 1 = lines, 2 = pages.
export function wheelFactor(deltaY, deltaMode = 0) {
  const px = deltaMode === 1 ? deltaY * LINE_PX : deltaMode === 2 ? deltaY * PAGE_PX : deltaY;
  return Math.pow(WHEEL_BASE, px);
}

// ---- DOM binder ------------------------------------------------------------

export function attachGestures(el, handlers) {
  const noop = () => {};
  const pan = handlers.pan || noop;
  const zoom = handlers.zoom || noop;
  const rotate = handlers.rotate || noop;
  const tilt = handlers.tilt || noop;
  const start = handlers.start || noop;

  const pointers = new Map(); // pointerId -> { x, y } relative to el
  let orbit = false; // mouse right-drag or Ctrl/Cmd + left-drag
  let pair = null; // last twoPointState while two pointers are down
  let active = false;
  let wheelTimer = null;
  const gate = createTwistGate();

  const local = (e) => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const begin = () => {
    if (active) return;
    active = true;
    gate.reset();
    start();
  };
  const maybeEnd = () => {
    if (pointers.size === 0 && wheelTimer === null) active = false;
  };
  const firstTwo = () => {
    const it = pointers.values();
    return twoPointState(it.next().value, it.next().value);
  };

  function onDown(e) {
    if (e.pointerType === 'mouse') {
      const isOrbit = e.button === 2 || (e.button === 0 && (e.ctrlKey || e.metaKey));
      if (!isOrbit && e.button !== 0) return;
      orbit = isOrbit;
    }
    begin();
    pointers.set(e.pointerId, local(e));
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    pair = pointers.size === 2 ? firstTwo() : null;
    e.preventDefault();
  }

  function onMove(e) {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    const dx = p.x - last.x;
    const dy = p.y - last.y;
    if (pointers.size === 1) {
      if (orbit) {
        if (dx) rotate(dx * ORBIT_DEG_PER_PX);
        if (dy) tilt(dy * TILT_DEG_PER_PX);
      } else if (dx || dy) {
        pan(dx, dy);
      }
      return;
    }
    if (pointers.size !== 2) return; // ignore a third finger
    const next = firstTwo();
    if (pair) {
      const d = diffTwoPoint(pair, next);
      if (d.tiltDeg) tilt(d.tiltDeg);
      if (d.scale !== 1 && d.scale > 0) zoom(1 / d.scale, next.cx, next.cy);
      const r = gate.push(d.rotateDeg);
      if (r) rotate(r);
      if (d.panDx || d.panDy) pan(d.panDx, d.panDy);
    }
    pair = next;
  }

  function onUp(e) {
    if (!pointers.delete(e.pointerId)) return;
    pair = pointers.size === 2 ? firstTwo() : null;
    if (pointers.size === 0) orbit = false;
    maybeEnd();
  }

  function onWheel(e) {
    e.preventDefault();
    begin();
    const p = local(e);
    zoom(wheelFactor(e.deltaY, e.deltaMode), p.x, p.y);
    if (wheelTimer !== null) clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => {
      wheelTimer = null;
      maybeEnd();
    }, WHEEL_IDLE_MS);
  }

  const onContext = (e) => e.preventDefault();

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  el.addEventListener('lostpointercapture', onUp);
  el.addEventListener('wheel', onWheel, { passive: false });
  el.addEventListener('contextmenu', onContext);

  return function detach() {
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onUp);
    el.removeEventListener('lostpointercapture', onUp);
    el.removeEventListener('wheel', onWheel, { passive: false });
    el.removeEventListener('contextmenu', onContext);
    if (wheelTimer !== null) clearTimeout(wheelTimer);
    wheelTimer = null;
    pointers.clear();
    active = false;
  };
}
