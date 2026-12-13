// Camera rig for the 3D view: projection to local metres, rig limits and
// easing, the heading-up follow pose, and the follow/free mode reducer.
// Pure maths only: no three.js, no DOM, no state.js.
//
// World axes: x = metres east, z = metres south (north is -z), y = up.
// Rig: { tx, tz, dist, heading, pitch }
//   (tx, tz)  ground point the camera looks at
//   dist      metres from the camera to that point
//   heading   view direction, degrees clockwise from north
//   pitch     degrees above the horizon (90 = straight down)

const M_PER_DEG_LNG = 111320; // at the equator, scaled by cos(lat0)
const M_PER_DEG_LAT = 110540;
const RAD = Math.PI / 180;

export const LIMITS = { minDist: 120, maxDist: 1600, minPitch: 25, maxPitch: 70 };

// Follow pose tuning (today's scene3d.js values where they exist).
const FOLLOW_PITCH = 33; // degrees; today's PITCH
const FOLLOW_DIST = 260; // metres with no destination; today's D_DEFAULT
const FOLLOW_MIN_DIST = 220; // closest follow framing; today's D_MIN
const USER_ROW = 0.75; // user sits this far down the visible band (0 = top, 1 = bottom)
const FAR_FACTOR = 0.6; // destination beyond maxDist: dist = maxDist * this
// Margins (px) a destination must clear inside the band to count as framed.
const FIT_TOP = 40; // room for the destination label above its base
const FIT_BOTTOM = 10;
const FIT_SIDE = 30;

export function makeProjector(origin) {
  const lat0 = origin.lat;
  const lng0 = origin.lng;
  const kx = M_PER_DEG_LNG * Math.cos(lat0 * RAD);
  return (lat, lng) => ({ x: (lng - lng0) * kx, z: -(lat - lat0) * M_PER_DEG_LAT });
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap360 = (deg) => {
  const d = deg % 360;
  return d < 0 ? d + 360 : d + 0; // + 0 turns -0 into 0
};
// Signed shortest turn from a to b, in (-180, 180].
const turn = (a, b) => {
  const d = wrap360(b - a);
  return d > 180 ? d - 360 : d;
};

export function clampRig(rig) {
  return {
    tx: rig.tx,
    tz: rig.tz,
    dist: clamp(rig.dist, LIMITS.minDist, LIMITS.maxDist),
    heading: wrap360(rig.heading),
    pitch: clamp(rig.pitch, LIMITS.minPitch, LIMITS.maxPitch),
  };
}

// Linear blend from a (t = 0) to b (t = 1); heading turns the short way.
// Callers pass an eased t (e.g. easeInOut) for the 0.6 s re-centre.
export function easeRig(a, b, t) {
  if (t <= 0) return { ...a };
  if (t >= 1) return { ...b };
  const lerp = (p, q) => p + (q - p) * t;
  return {
    tx: lerp(a.tx, b.tx),
    tz: lerp(a.tz, b.tz),
    dist: lerp(a.dist, b.dist),
    heading: wrap360(a.heading + turn(a.heading, b.heading) * t),
    pitch: lerp(a.pitch, b.pitch),
  };
}

// Smoothstep-style ease in/out for the re-centre animation (t in [0, 1]).
export function easeInOut(t) {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

// Camera position and look-at target for a rig. Does not clamp.
export function cameraPose(rig) {
  const h = rig.heading * RAD;
  const p = rig.pitch * RAD;
  const back = rig.dist * Math.cos(p);
  const fx = Math.sin(h);
  const fz = -Math.cos(h); // heading 0 = north = -z
  return {
    position: { x: rig.tx - fx * back, y: rig.dist * Math.sin(p), z: rig.tz - fz * back },
    target: { x: rig.tx, y: 0, z: rig.tz },
  };
}

// World point -> canvas px for a camera looking from pose.position at
// pose.target (world up +y), vertical fov, canvas `height` tall and
// `height * aspect` wide, optical axis through the canvas centre.
function toScreen(pose, fovDeg, aspect, height, pt) {
  const c = pose.position;
  const t = pose.target;
  let fx = t.x - c.x;
  let fy = t.y - c.y;
  let fz = t.z - c.z;
  const fl = Math.hypot(fx, fy, fz);
  fx /= fl;
  fy /= fl;
  fz /= fl;
  // right = f x up(0,1,0) = (-fz, 0, fx), normalised
  const rl = Math.hypot(fz, fx);
  const rx = -fz / rl;
  const rz = fx / rl;
  // up' = right x f
  const ux = -rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy;
  const vx = pt.x - c.x;
  const vy = pt.y - c.y;
  const vz = pt.z - c.z;
  const depth = vx * fx + vy * fy + vz * fz;
  if (depth <= 0) return null;
  const k = Math.tan((fovDeg * RAD) / 2);
  const nx = (vx * rx + vz * rz) / (depth * k * aspect);
  const ny = (vx * ux + vy * uy + vz * uz) / (depth * k);
  return { x: ((nx + 1) / 2) * height * aspect, y: ((1 - ny) / 2) * height };
}

// Heading-up follow rig. The user is pinned to a row USER_ROW of the way down
// the visible band (between band.top and band.height - band.bottom), centred
// horizontally. With a destination, dist is the smallest (from
// FOLLOW_MIN_DIST) that frames it in the band; if even maxDist cannot, dist is
// maxDist * 0.6. A null heading keeps `prevHeading` (the caller's last).
export function followRig({ user, headingDeg, prevHeading, dest, band, fovDeg, aspect }) {
  const heading = wrap360(
    Number.isFinite(headingDeg) ? headingDeg : Number.isFinite(prevHeading) ? prevHeading : 0,
  );
  const pitch = FOLLOW_PITCH;
  const H = band.height;
  let top = band.top;
  let bottom = H - band.bottom;
  if (!(bottom > top)) {
    top = 0;
    bottom = H;
  }
  const yUser = top + (bottom - top) * USER_ROW;
  // angle of the user's row below the optical axis
  const delta = Math.atan(((yUser - H / 2) * Math.tan((fovDeg * RAD) / 2)) / (H / 2));
  const p = pitch * RAD;
  const ray = Math.max(p + delta, 1 * RAD);
  const h = heading * RAD;
  const fx = Math.sin(h);
  const fz = -Math.cos(h);

  const rigAt = (dist) => {
    // ground distance by which the look-at point sits ahead of the user
    const a = dist * Math.cos(p) - (dist * Math.sin(p)) / Math.tan(ray);
    return { tx: user.x + fx * a, tz: user.z + fz * a, dist, heading, pitch };
  };
  if (!dest) return rigAt(FOLLOW_DIST);

  const W = H * aspect;
  const fits = (dist) => {
    const s = toScreen(cameraPose(rigAt(dist)), fovDeg, aspect, H, { x: dest.x, y: 0, z: dest.z });
    return !!s && s.y >= top + FIT_TOP && s.y <= bottom - FIT_BOTTOM && s.x >= FIT_SIDE && s.x <= W - FIT_SIDE;
  };
  if (fits(FOLLOW_MIN_DIST)) return rigAt(FOLLOW_MIN_DIST);
  if (!fits(LIMITS.maxDist)) return rigAt(LIMITS.maxDist * FAR_FACTOR);
  let lo = FOLLOW_MIN_DIST;
  let hi = LIMITS.maxDist;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  return rigAt(hi);
}

// ---- follow / free mode -------------------------------------------------

export const initialCameraMode = Object.freeze({ mode: 'free', hasFix: false });

export function cameraModeReducer(state, event) {
  switch (event && event.type) {
    case 'gesture':
      return state.mode === 'free' ? state : { ...state, mode: 'free' };
    case 'recentre':
    case 'destination':
    case 'simulate':
      return { ...state, mode: state.hasFix ? 'follow' : 'free' };
    case 'fix':
      return { ...state, hasFix: !!event.hasFix };
    default:
      return state;
  }
}

export function showRecentre(state) {
  return state.mode === 'free' && state.hasFix;
}
