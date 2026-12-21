// Applies data/place-fixes.json to data/places.json, without fetching anything.
// Usage: npm run fix-places
import fs from 'node:fs';
import { applyFixes, teachingCategory } from './place-fixes.js';

const OUT = new URL('../data/places.json', import.meta.url);
const places = JSON.parse(fs.readFileSync(OUT, 'utf8'));
const { fixes, add } = JSON.parse(fs.readFileSync(new URL('../data/place-fixes.json', import.meta.url), 'utf8'));

// Data built before 'academic' existed filed every school and department under 'lecture'
// or 'admin'. Key places (described by hand) keep what they were given.
for (const p of places) {
  if (p.description || !['lecture', 'admin'].includes(p.category)) continue;
  const c = teachingCategory(p.name);
  if (c) p.category = c;
  else if (p.category === 'lecture' && fixes[p.id]?.category !== 'lecture') p.category = 'academic';
}

const r = applyFixes(places, fixes, add);
const out = r.places.map(({ id, name, aliases, category, tags, ...rest }) => ({ id, name, aliases, category, ...(tags?.length ? { tags } : {}), ...rest }));
fs.writeFileSync(OUT, `${JSON.stringify(out, null, 1)}\n`);
console.log(r.log.join('\n'));
console.log(`Wrote ${r.places.length} places`);
