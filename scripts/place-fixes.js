// Pure helpers for correcting place data: the teaching categories, worked out from a
// name, and the hand corrections in data/place-fixes.json. Used by fetch_places.js and
// fix_places.js.

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// 'lecture' is only for places with lecture rooms to look for; schools, colleges,
// departments and laboratories are 'academic'. null when the name says neither.
export function teachingCategory(name) {
  if (/\blecture (hall|theatre|building|block)|\blt\b|classroom|auditorium/i.test(name)) return 'lecture';
  if (/school|faculty|college|laborator|\blabs?\b|\bdep'?t\b|department|institute|science|statistics|math|chemistry|physics|biology|\blaw\b/i.test(name)) return 'academic';
  return null;
}

// Applies the corrections to a list of places, in place order. Returns the new list and
// a log of what changed. Running it twice changes nothing more.
export function applyFixes(places, fixes) {
  const log = [];
  const byId = new Map(places.map((p) => [p.id, p]));
  const gone = new Set();
  const addAliases = (p, names) => {
    const seen = new Set([norm(p.name), ...p.aliases.map(norm)]);
    for (const n of names) if (n && !seen.has(norm(n))) { p.aliases.push(n); seen.add(norm(n)); }
  };

  for (const [id, f] of Object.entries(fixes)) {
    const p = byId.get(id);
    if (!p) {
      if (!f.into) log.push(`no place "${id}"`);
      continue;
    }
    if (f.into) {
      const keep = byId.get(f.into);
      if (!keep) { log.push(`"${id}": no place "${f.into}" to merge into`); continue; }
      addAliases(keep, [p.name, ...p.aliases, ...(f.aliases || [])]);
      if (!keep.outline.length && p.outline.length) Object.assign(keep, { outline: p.outline, lat: p.lat, lng: p.lng });
      gone.add(id);
      log.push(`"${id}" merged into "${f.into}"`);
      continue;
    }
    if (f.name && f.name !== p.name) {
      const old = p.name;
      p.name = f.name;
      p.aliases = p.aliases.filter((a) => norm(a) !== norm(f.name));
      if (norm(old) !== norm(f.name)) addAliases(p, [old]);
    }
    if (f.category) p.category = f.category;
    if (f.tags) p.tags = f.tags.filter((t) => t !== p.category);
    if (f.drop) p.aliases = p.aliases.filter((a) => !f.drop.some((d) => norm(d) === norm(a)));
    if (f.aliases) addAliases(p, f.aliases);
  }
  return { places: places.filter((p) => !gone.has(p.id)), log };
}
