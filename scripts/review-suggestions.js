// Review the names students suggested (#41, decisions.md D26).
//   npm run review-suggestions                  list the 'new' ones, oldest first
//   npm run review-suggestions -- accept <id>   mark one accepted
//   npm run review-suggestions -- reject <id>   mark one rejected
// Reads SUPABASE_URL and SUPABASE_SERVICE_KEY from the environment or .env.local (never printed).
// Accepting does not change search. Add the name by hand to that place's "aliases" in
// data/place-fixes.json (D20), then run `npm run fix-places`.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function makeRest(url, key, fetchFn = fetch) {
  const base = `${url.replace(/\/+$/, '')}/rest/v1/`;
  const headers = { apikey: key, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  return async (method, query, { body, prefer } = {}) => {
    const r = await fetchFn(base + query, { method, headers: prefer ? { ...headers, Prefer: prefer } : headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) throw new Error(`database answered ${r.status}`);
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  };
}

// One line per suggestion: date, id, where, name.
export function formatRow(s, placesById) {
  const where = s.place_id
    ? `${placesById.get(s.place_id)?.name || '(unknown place)'} [${s.place_id}]`
    : `spot ${s.lat}, ${s.lng}`;
  return `${String(s.created_at).slice(0, 10)}  ${s.id}  ${where}  →  “${s.suggested_name}”`;
}

// argv: [] | ['accept', id] | ['reject', id]. Returns the exit code.
export async function run(argv, { rest, placesById, log = console.log }) {
  const [cmd, id] = argv;
  if (!cmd || cmd === 'list') {
    const rows = await rest('GET', 'name_suggestions?select=id,place_id,lat,lng,suggested_name,created_at&status=eq.new&order=created_at.asc&limit=500');
    if (!rows.length) { log('No new suggestions.'); return 0; }
    for (const s of rows) log(formatRow(s, placesById));
    log(`\n${rows.length} new. Accept or reject one with: npm run review-suggestions -- accept <id>`);
    return 0;
  }
  if ((cmd === 'accept' || cmd === 'reject') && ID_RE.test(id || '')) {
    const status = cmd === 'accept' ? 'accepted' : 'rejected';
    const rows = await rest('PATCH', `name_suggestions?id=eq.${id}&select=id,place_id,lat,lng,suggested_name,created_at`, { body: { status }, prefer: 'return=representation' });
    if (!rows || !rows.length) { log(`No suggestion with id ${id}.`); return 1; }
    log(`Marked ${status}: ${formatRow(rows[0], placesById)}`);
    if (status === 'accepted') {
      log(rows[0].place_id
        ? `Now add "${rows[0].suggested_name}" to "aliases" for "${rows[0].place_id}" in data/place-fixes.json, then run npm run fix-places.`
        : 'This is a spot, not a place: add the place to places.json first (see README "Fixing a place").');
    }
    return 0;
  }
  log('Usage: npm run review-suggestions [-- accept <id> | -- reject <id>]');
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const envFile = path.join(root, '.env.local');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error('Set SUPABASE_URL and SUPABASE_SERVICE_KEY (in .env.local or the environment).');
    process.exit(2);
  }
  const places = JSON.parse(fs.readFileSync(path.join(root, 'data', 'places.json'), 'utf8'));
  run(process.argv.slice(2), { rest: makeRest(SUPABASE_URL, SUPABASE_SERVICE_KEY), placesById: new Map(places.map((p) => [p.id, p])) })
    .then((code) => process.exit(code))
    .catch((err) => { console.error(err.message); process.exit(1); });
}
