// Pure heading smoothing and reliability helpers (no DOM; imported by Node tests).

const RAD = Math.PI / 180;
const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
const toDeg = (x, y) => (((Math.atan2(y, x) / RAD) % 360) + 360) % 360;

// tauMs: smoothing time constant (alpha = 1 - exp(-dt/tau), so the result does not
// depend on the event rate). A first sample, a gap over maxGapMs or a clock going
// backwards snaps to the reading.
// Reliability (spreadDeg) is the scatter of raw readings around the smoothed heading
// over the last windowMs, counted only while the phone is roughly still (spec §6):
// while the smoothed heading turns faster than turnDegPerS (measured over rateMs),
// readings are not added and spreadDeg holds its last value, so turning or walking
// does not raise "Calibrate compass". A hold lasts at most maxHoldMs.
export function createHeadingFilter({
  tauMs = 400, maxGapMs = 1000, windowMs = 1500, turnDegPerS = 25, rateMs = 300, maxHoldMs = 1500,
} = {}) {
  let sx = null;
  let sy = null;
  let lastT = null;
  let samples = []; // { t, x, y } residual unit vectors (raw minus smoothed) inside the window
  let history = []; // { t, deg, res } smoothed heading and residual over the last rateMs
  let turning = false;
  let fastSince = null;
  let held = null;

  function reset() {
    samples = [];
    history = [];
    turning = false;
    fastSince = null;
    held = null;
  }

  function push(deg, tMs) {
    const x = Math.cos(deg * RAD);
    const y = Math.sin(deg * RAD);
    const dt = lastT == null ? Infinity : tMs - lastT;
    if (sx == null || !(dt >= 0) || dt > maxGapMs) {
      if (sx != null) reset(); // long gap: old readings say nothing about now
      sx = x;
      sy = y;
    } else {
      const a = 1 - Math.exp(-dt / tauMs);
      sx += a * (x - sx);
      sy += a * (y - sy);
    }
    lastT = tMs;
    const smooth = toDeg(sx, sy);

    const res = wrap180(deg - smooth);
    history.push({ t: tMs, deg: smooth, res });
    while (history.length > 1 && tMs - history[1].t >= rateMs) history.shift();
    const h0 = history[0];
    const spanS = (tMs - h0.t) / 1000;
    const wasTurning = turning;
    const moved = wrap180(smooth - h0.deg);
    // A real turn: the smoothed heading moves fast and the raw readings lead it in that
    // direction nearly every time (noise pulls the smoothed heading both ways).
    const leading = history.filter((h) => Math.sign(h.res) === Math.sign(moved)).length;
    const fast = spanS > 0 && Math.abs(moved) / spanS > turnDegPerS && leading >= 0.8 * history.length;
    if (!fast) fastSince = null;
    else if (fastSince == null) fastSince = tMs;
    // Noise alone can look like a turn; a "turn" lasting over maxHoldMs is measured again.
    turning = fast && tMs - fastSince < maxHoldMs;

    if (turning) {
      if (!wasTurning) {
        // A turn has started: readings from its onset are part of the turn, not noise.
        samples = samples.filter((s) => tMs - s.t > rateMs);
        held = compute();
      }
    } else {
      const r = res * RAD;
      samples.push({ t: tMs, x: Math.cos(r), y: Math.sin(r) });
      while (samples.length && tMs - samples[0].t > windowMs) samples.shift();
    }
    return smooth;
  }

  function compute() {
    if (samples.length < 5) return held;
    let mx = 0;
    let my = 0;
    for (const s of samples) {
      mx += s.x;
      my += s.y;
    }
    const r = Math.min(1, Math.hypot(mx, my) / samples.length);
    return r <= 0 ? 180 : Math.sqrt(Math.max(0, -2 * Math.log(r))) / RAD;
  }

  function spreadDeg() {
    if (!turning) held = compute();
    return held;
  }

  return { push, spreadDeg };
}

export function classifyAccuracy({ iosAccuracy, spreadDeg } = {}) {
  if (typeof iosAccuracy === 'number' && !Number.isNaN(iosAccuracy)) {
    if (iosAccuracy < 0) return 'poor';
    if (iosAccuracy < 25) return 'good';
    if (iosAccuracy < 45) return 'fair';
    return 'poor';
  }
  if (typeof spreadDeg === 'number' && !Number.isNaN(spreadDeg)) {
    if (spreadDeg < 10) return 'good';
    if (spreadDeg < 25) return 'fair';
    return 'poor';
  }
  return null;
}
