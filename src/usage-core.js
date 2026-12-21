// What is counted, and how (#51, decisions.md D34). Pure; shared by the phone and the server.
// Only the name of an event ever leaves the phone: no id, search text, place or position.

export const EVENTS = [
  'active',    // this phone's first open in a week (Monday to Sunday, Ghana time)
  'returning', // the same, for a phone that was also used in an earlier week
  'arrival',
  'search_room', 'search_alias', 'search_course', 'search_name', 'search_other',
];

export const USAGE_KEY = 'cw-usage';

// The Monday of the week, "2026-12-21". Ghana is on UTC all year.
export function weekOf(ms) {
  const d = new Date(ms);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

// The events for opening the app, given the week saved at the last count (or null).
export function openEvents(lastWeek, now) {
  const week = weekOf(now);
  if (lastWeek === week) return [];
  return lastWeek ? ['active', 'returning'] : ['active'];
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// How a typed search found its place, or null when nothing was typed (a chip, or the list).
export function searchEvent({ query, place, room = false, course = false }) {
  const q = norm(query);
  if (!q) return null;
  if (course) return 'search_course';
  if (room) return 'search_room';
  if (norm(place.name).includes(q)) return 'search_name';
  return (place.aliases || []).some((a) => norm(a).includes(q)) ? 'search_alias' : 'search_other';
}
