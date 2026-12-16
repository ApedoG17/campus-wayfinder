// Match STS exam venue names to places (#38).
// STS spells one building many ways ("JQB FIRST FLOOR", "JONES QUARTEY BLDG.(FIRST FLOOR)"),
// so names are normalised first, then run through the ordered rules in data/venue-aliases.json.

// Upper case, letters/digits/spaces only, index-number ranges and "(T 105)" counts removed.
export function normaliseVenue(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[’']/g, '')
    .replace(/\b\d{7,8}\s*-\s*\d{7,8}\b/g, ' ') // index range
    .replace(/\(\s*T\s*[-:]?\s*\d+\s*\)/g, ' ') // "(T 105)" head counts
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// The floor or room from a venue name, if it says one, e.g. "First floor", "Room 9".
export function venueDetail(raw) {
  const n = normaliseVenue(raw);
  const floor = n.match(/\b(GROUND|FIRST|SECOND|THIRD)\s*FLOOR\b/);
  if (floor) return `${floor[1][0]}${floor[1].slice(1).toLowerCase()} floor`;
  const room = n.match(/\bROOM ?(\w+)\b/);
  if (room) return `Room ${room[1]}`;
  const lt = n.match(/\bLT ?(\d)\b/);
  if (lt) return `LT${lt[1]}`;
  return null;
}

// rules: the "rules" array from data/venue-aliases.json.
// Returns { place_id, kind, note, detail }: kind is 'place', 'online', 'department',
// 'no_venue', or 'unknown' when no rule matched (the student picks the place by hand).
export function matchVenue(raw, rules) {
  const name = normaliseVenue(raw);
  const detail = venueDetail(raw);
  for (const rule of rules) {
    if (new RegExp(rule.match).test(name)) {
      return { place_id: rule.place_id, kind: rule.kind, note: rule.note || null, detail };
    }
  }
  return { place_id: null, kind: 'unknown', note: null, detail };
}
