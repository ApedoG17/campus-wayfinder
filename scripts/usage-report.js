// Weekly usage (#51, D34): npm run usage
// Reads SUPABASE_URL and SUPABASE_SERVICE_KEY from the environment or .env.local (never printed).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { weekOf } from '../src/usage-core.js';
import { makeRest } from './review-suggestions.js';

// [{ day, event, n }] -> one row per week, oldest first.
export function weekly(rows) {
  const weeks = new Map();
  for (const { day, event, n } of rows) {
    const w = weekOf(Date.parse(`${day}T00:00:00Z`));
    if (!weeks.has(w)) weeks.set(w, {});
    weeks.get(w)[event] = (weeks.get(w)[event] || 0) + Number(n);
  }
  return [...weeks].sort(([a], [b]) => a.localeCompare(b)).map(([week, c]) => {
    const searches = Object.entries(c).reduce((s, [k, n]) => s + (k.startsWith('search_') ? n : 0), 0);
    const local = (c.search_room || 0) + (c.search_alias || 0);
    return {
      week, active: c.active || 0, returning: c.returning || 0, arrivals: c.arrival || 0, searches,
      'room or alias': searches ? `${Math.round((100 * local) / searches)}%` : '-',
    };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const envFile = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), '.env.local');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error('Set SUPABASE_URL and SUPABASE_SERVICE_KEY (in .env.local or the environment).');
    process.exit(2);
  }
  // At most 8 events a day, so a year of weeks fits in 3 pages of 1000.
  const rest = makeRest(SUPABASE_URL, SUPABASE_SERVICE_KEY);
  const rows = [];
  for (let page; !page || page.length === 1000;) {
    page = await rest('GET', `usage_counts?select=day,event,n&order=day.asc,event.asc&limit=1000&offset=${rows.length}`);
    rows.push(...page);
  }
  if (rows.length) console.table(weekly(rows));
  else console.log('Nothing counted yet.');
}
