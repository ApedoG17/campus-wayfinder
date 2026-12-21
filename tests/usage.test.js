import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekOf, openEvents, searchEvent } from '../src/usage-core.js';
import { weekly } from '../scripts/usage-report.js';
import handler from '../api/usage.js';

const T = (s) => Date.parse(`${s}T12:00:00Z`);
const JQB = { name: 'Jones Quartey Building', aliases: ['JQB'] };

test('a phone counts once a week, Monday to Sunday, and is returning from its second week', () => {
  assert.equal(weekOf(T('2026-12-21')), '2026-12-21');
  assert.equal(weekOf(T('2026-12-27')), '2026-12-21');
  assert.deepEqual(openEvents(null, T('2026-12-21')), ['active']);
  assert.deepEqual(openEvents('2026-12-21', T('2026-12-27')), []);
  assert.deepEqual(openEvents('2026-12-21', T('2026-12-28')), ['active', 'returning']);
});

test('searches are sorted by how the place was found', () => {
  const kind = (query, more) => searchEvent({ query, place: JQB, ...more });
  assert.equal(kind(''), null);
  assert.equal(kind('jqb'), 'search_alias');
  assert.equal(kind('Jones q'), 'search_name');
  assert.equal(kind('lecture halls'), 'search_other');
  assert.equal(kind('JQB 19', { room: true }), 'search_room');
  assert.equal(kind('DCIT 323', { room: true, course: true }), 'search_course');
});

test('the report adds days into weeks and works out the share', () => {
  const rows = [['2026-12-21', 'active', 5], ['2026-12-22', 'active', 3], ['2026-12-22', 'search_room', 1], ['2026-12-23', 'search_name', 3], ['2026-12-28', 'arrival', 2]]
    .map(([day, event, n]) => ({ day, event, n }));
  assert.deepEqual(weekly(rows), [
    { week: '2026-12-21', active: 8, returning: 0, arrivals: 0, searches: 4, 'room or alias': '25%' },
    { week: '2026-12-28', active: 0, returning: 0, arrivals: 2, searches: 0, 'room or alias': '-' },
  ]);
});

async function call(body, { method = 'POST', dbOk = true, env = true } = {}) {
  const sent = [];
  const old = { fetch: globalThis.fetch, u: process.env.SUPABASE_URL, k: process.env.SUPABASE_SERVICE_KEY };
  globalThis.fetch = async (url, o) => { sent.push([url, o.body]); return new Response('', { status: dbOk ? 200 : 500 }); };
  if (env) Object.assign(process.env, { SUPABASE_URL: 'https://db.test/', SUPABASE_SERVICE_KEY: 'k' });
  else { delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY; }
  const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(j) { this.body = j; return this; } };
  try { await handler({ method, body }, res); } finally {
    globalThis.fetch = old.fetch;
    for (const [n, v] of [['SUPABASE_URL', old.u], ['SUPABASE_SERVICE_KEY', old.k]]) if (v === undefined) delete process.env[n]; else process.env[n] = v;
  }
  return { code: res.code, sent };
}

test('only the event name reaches the database, whatever else is sent', async () => {
  const r = await call({ event: 'arrival', lat: 5.65, name: 'Ama' });
  assert.equal(r.code, 200);
  assert.deepEqual(r.sent, [['https://db.test/rest/v1/rpc/count_usage', '{"p_event":"arrival"}']]);
});

test('unknown events, other methods, no database and a failing one', async () => {
  assert.equal((await call({ event: 'x' })).code, 400);
  assert.equal((await call(null)).code, 400);
  assert.equal((await call({}, { method: 'GET' })).code, 405);
  assert.equal((await call({ event: 'active' }, { env: false })).code, 503);
  assert.equal((await call({ event: 'active' }, { dbOk: false })).code, 502);
});
