// Shared geo maths (see contract/decisions.md D3). Owner: orchestrator.

const R = 6371000; // Earth radius, metres
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

// Great-circle distance in metres.
export function distance(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Initial bearing from a to b, degrees clockwise from true north, 0-360.
export function bearing(a, b) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x =
    Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

// Signed angle from heading to target bearing, -180..180 (negative = left).
export function relativeAngle(bearingDeg, headingDeg) {
  return ((bearingDeg - headingDeg + 540) % 360) - 180;
}

// Point a fraction t (0..1) of the way from a to b (fine for short campus hops).
export function interpolate(a, b, t) {
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

// Local equirectangular frame: metres east (x) / north (y) of origin.
export function toLocal(p, origin) {
  return {
    x: (p.lng - origin.lng) * 111320 * Math.cos(rad(origin.lat)),
    y: (p.lat - origin.lat) * 110540,
  };
}

export function fromLocal({ x, y }, origin) {
  return {
    lat: origin.lat + y / 110540,
    lng: origin.lng + x / (111320 * Math.cos(rad(origin.lat))),
  };
}

// Closest point on segment a-b to p: { point, t (0..1), distM }.
export function nearestOnSegment(p, a, b) {
  const pb = toLocal(b, a);
  const pp = toLocal(p, a);
  const len2 = pb.x * pb.x + pb.y * pb.y;
  let t = len2 === 0 ? 0 : (pp.x * pb.x + pp.y * pb.y) / len2;
  t = Math.max(0, Math.min(1, t));
  const q = { x: pb.x * t, y: pb.y * t };
  return {
    point: t === 1 ? { lat: b.lat, lng: b.lng } : fromLocal(q, a),
    t,
    distM: Math.hypot(pp.x - q.x, pp.y - q.y),
  };
}

// Ray-casting point-in-polygon; outline is [[lat, lng], ...] (not closed).
export function pointInPolygon(p, outline) {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [yi, xi] = outline[i];
    const [yj, xj] = outline[j];
    if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// Metres from p to a place: 0 inside its outline, else to the nearest edge;
// centroid distance when the place has no outline.
export function distanceToPlace(p, place) {
  const outline = place.outline;
  if (!outline || outline.length < 3) return distance(p, place);
  if (pointInPolygon(p, outline)) return 0;
  let best = Infinity;
  for (let i = 0; i < outline.length; i++) {
    const [la, ga] = outline[i];
    const [lb, gb] = outline[(i + 1) % outline.length];
    const d = nearestOnSegment(p, { lat: la, lng: ga }, { lat: lb, lng: gb }).distM;
    if (d < best) best = d;
  }
  return best;
}

// The campus: within this of its middle counts as being here.
export const CAMPUS = { lat: 5.6506, lng: -0.1869 };
const CAMPUS_RADIUS_M = 2500;
const ROUGH_FIX_M = 300; // a desktop's guess from its internet address is far worse than this

// Can distances and a route start from this position? Yes for a place the student picked,
// or a GPS fix on campus that isn't just a rough guess.
export function usableFix(user) {
  if (!user || !Number.isFinite(user.lat) || !Number.isFinite(user.lng)) return false;
  if (user.picked) return true;
  if (Number.isFinite(user.accuracy) && user.accuracy > ROUGH_FIX_M) return false;
  return distance(user, CAMPUS) < CAMPUS_RADIUS_M;
}
