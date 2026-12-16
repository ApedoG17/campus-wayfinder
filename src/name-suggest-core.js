// "Know this place by another name?" (#41, decisions.md D26). Pure: used by the phone
// and by api/name-suggest.js, so both check a suggestion the same way.

export const NAME_MIN = 2;
export const NAME_MAX = 80;
// UG Legon. A spot (lat, lng) outside this box is refused.
export const LEGON = { latMin: 5.62, latMax: 5.68, lngMin: -0.21, lngMax: -0.16 };

const LINK_RE = /(https?:|ftp:|mailto:|www\.|:\/\/|\.(com|net|org|io|gh|co|me|ly|app|xyz|info|biz)\b)/i;
const HTML_RE = /[<>]|&[#a-z0-9]+;/i;
const CONTROL_RE = new RegExp('[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]');

// A typed name -> { name } (trimmed, spaces collapsed) or { error } in words for the student.
export function cleanName(raw) {
  if (typeof raw !== 'string') return { error: 'Type the name you know it by.' };
  const name = raw.replace(/\s+/g, ' ').trim();
  if (name.length < NAME_MIN) return { error: 'Type the name you know it by.' };
  if (name.length > NAME_MAX) return { error: `Keep it under ${NAME_MAX} characters.` };
  if (CONTROL_RE.test(name)) return { error: 'That name has characters we can’t use.' };
  if (HTML_RE.test(name) || LINK_RE.test(name)) return { error: 'Just the name, please: no links or code.' };
  if (!/[\p{L}\p{N}]/u.test(name)) return { error: 'Type the name you know it by.' };
  return { name };
}

// Compare names the way students would: case, spaces and dots don't matter ("J.Q.B" = "jqb").
export const sameName = (a, b) => {
  const k = (s) => String(s || '').toLowerCase().replace(/[\s.'’-]+/g, '');
  return k(a) === k(b);
};

// The place already goes by this name (its name or an alias): nothing to review.
export const alreadyKnown = (place, name) => !!place && [place.name, ...(place.aliases || [])].some((n) => sameName(n, name));

export const onCampus = (lat, lng) =>
  Number.isFinite(lat) && Number.isFinite(lng) && lat >= LEGON.latMin && lat <= LEGON.latMax && lng >= LEGON.lngMin && lng <= LEGON.lngMax;
