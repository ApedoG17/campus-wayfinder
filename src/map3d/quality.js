// Adaptive quality for the 3D view (spec §5): when the average frame time
// stays above `thresholdMs` for `windowMs`, step down one level, in this
// order, and never step back up. Pure: no three.js, no DOM.
//
// Frames are judged in back-to-back windows of `windowMs` of frame time; a
// window whose average frame is above the threshold returns the next step.
// After a step the next window starts fresh, so each step needs its own
// `windowMs` of slow frames. A frame longer than PAUSE_MS (a hidden tab, a
// stopped loop) is not a frame: it is ignored and restarts the window.

export const QUALITY_STEPS = Object.freeze(['shadows-off', 'pixel-ratio-1', 'edges-off']);

const PAUSE_MS = 1000;

export function createQualityController({ thresholdMs = 40, windowMs = 2000 } = {}) {
  let level = 0; // steps taken so far
  let sum = 0; // frame time in the current window
  let count = 0;

  const reset = () => {
    sum = 0;
    count = 0;
  };

  // nowMs is accepted for the documented interface; the window is measured
  // in summed frame time, which equals wall time while frames are back to back.
  // eslint-disable-next-line no-unused-vars
  function push(frameMs, nowMs) {
    if (level >= QUALITY_STEPS.length) return null;
    if (!(frameMs > 0)) return null;
    if (frameMs > PAUSE_MS) {
      reset();
      return null;
    }
    sum += frameMs;
    count += 1;
    if (sum < windowMs) return null;
    const slow = sum / count > thresholdMs;
    reset();
    if (!slow) return null;
    return QUALITY_STEPS[level++];
  }

  return { push, get level() { return level; } };
}
