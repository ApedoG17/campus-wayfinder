// Pure heading smoothing and reliability helpers (no DOM; imported by Node tests).

const RAD = Math.PI / 180;

export function createHeadingFilter({ alpha = 0.25, windowMs = 1500 } = {}) {
  let sx = null;
  let sy = null;
  let samples = []; // { t, x, y } raw unit vectors inside the window

  function push(deg, tMs) {
    const x = Math.cos(deg * RAD);
    const y = Math.sin(deg * RAD);
    if (sx == null) {
      sx = x;
      sy = y;
    } else {
      sx += alpha * (x - sx);
      sy += alpha * (y - sy);
    }
    samples.push({ t: tMs, x, y });
    while (samples.length && tMs - samples[0].t > windowMs) samples.shift();
    return (((Math.atan2(sy, sx) / RAD) % 360) + 360) % 360;
  }

  function spreadDeg() {
    if (samples.length < 5) return null;
    let mx = 0;
    let my = 0;
    for (const s of samples) {
      mx += s.x;
      my += s.y;
    }
    const r = Math.min(1, Math.hypot(mx, my) / samples.length);
    if (r <= 0) return 180;
    return Math.sqrt(Math.max(0, -2 * Math.log(r))) / RAD;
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
