// "Know it by another name?" (#41): checks, duplicate skip, unknown place, nothing personal sent.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/name-suggest.js';
import { cleanName, sameName, alreadyKnown, onCampus } from '../src/name-suggest-core.js';
import { promptText } from '../src/name-suggest.js';
import { run, formatRow, makeRest } from '../scripts/review-suggestions.js';

const ENV = { SUPABASE_URL: 'https://db.example.supabase.co', SUPABASE_SERVICE_KEY: 'sb_secret_test_not_real' };
const realFetch = globalThis.fetch;
const saved = {};
beforeEach(() => { for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; } });
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(ENV)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

function call(body, { method = 'POST', headers = {} } = {}) {
  return new Promise((resolve) => {
    const res = {
      headers: {},
      statusCode: 200,
      setHeader(k, v) { this.headers[k] = v; },
      status(s) { this.statusCode = s; return this; },
      json(b) { resolve({ status: this.statusCode, headers: this.headers, body: b }); return this; },
    };
    handler({ method, body, headers }, res);
  });
}

// waiting: the 'new' names already queued for the place or spot.
function mockDb(waiting = [], fail = false) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ method: init.method, path: u.pathname.replace('/rest/v1/', ''), query: decodeURIComponent(u.search), body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers });
    if (fail) return new Response('{}', { status: 500 });
    if (init.method === 'GET') return new Response(JSON.stringify(waiting.map((n) => ({ suggested_name: n }))), { status: 200 });
    return new Response('', { status: 201 });
  };
  return calls;
}

test('a suggestion for a place is queued with only place, name (date is the default)', async () => {
  const calls = mockDb();
  const { status, headers, body } = await call({ place_id: 'balme-library', name: '  The   Balme  ' }, { headers: { 'x-forwarded-for': '41.66.1.2', 'user-agent': 'Phone' } });
  assert.equal(status, 200);
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.deepEqual(body, { ok: true });
  assert.equal(calls.length, 2);
  const [check, insert] = calls;
  assert.deepEqual([check.method, check.path], ['GET', 'name_suggestions']);
  assert.match(check.query, /status=eq\.new&place_id=eq\.balme-library/);
  assert.deepEqual([insert.method, insert.path], ['POST', 'name_suggestions']);
  assert.deepEqual(insert.body, { place_id: 'balme-library', lat: null, lng: null, suggested_name: 'The Balme' });
  // Nothing about the student: no IP, user agent or anything else from the request.
  const sent = JSON.stringify(calls);
  assert.ok(!sent.includes('41.66.1.2') && !sent.includes('Phone'));
  assert.equal(insert.headers.apikey, ENV.SUPABASE_SERVICE_KEY);
});

test('a spot on campus is queued, rounded to 4 decimals', async () => {
  const calls = mockDb();
  const r = await call({ lat: 5.6512345, lng: -0.1876543, name: 'Mama Ruth’s spot' });
  assert.equal(r.status, 200);
  assert.match(calls[0].query, /place_id=is\.null&lat=eq\.5\.6512&lng=eq\.-0\.1877/);
  assert.deepEqual(calls[1].body, { place_id: null, lat: 5.6512, lng: -0.1877, suggested_name: 'Mama Ruth’s spot' });
});

test('the same name already waiting, or already the place’s name, is skipped silently', async () => {
  let calls = mockDb(['the balme']);
  let r = await call({ place_id: 'balme-library', name: 'THE  BALME' });
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  assert.deepEqual(calls.map((c) => c.method), ['GET'], 'no insert');
  calls = mockDb();
  r = await call({ place_id: 'jqb', name: 'J.Q.B' }); // JQB is already its alias
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  assert.equal(calls.length, 0);
});

test('bad input is a 400 and nothing is stored', async () => {
  const calls = mockDb();
  const bad = [
    {},
    { place_id: 'jqb' },
    { place_id: 'jqb', name: 'x' },
    { place_id: 'jqb', name: 'y'.repeat(81) },
    { place_id: 'jqb', name: 'see https://evil.example' },
    { place_id: 'jqb', name: 'www.spam' },
    { place_id: 'jqb', name: 'free.com deals' },
    { place_id: 'jqb', name: '<b>JQB</b>' },
    { place_id: 'jqb', name: 'A &amp; B' },
    { place_id: 'jqb', name: '---' },
    { place_id: 'jqb', name: 42 },
    { place_id: 'jqb', lat: 5.65, lng: -0.18, name: 'Both' },
    { place_id: 'JQB; drop', name: 'Bad id' },
    { lat: 5.65, name: 'Half a spot' },
    { lat: 6.7, lng: -1.6, name: 'Kumasi' },
    { lat: '5.65', lng: '-0.18', name: 'Strings' },
  ];
  for (const body of bad) {
    const r = await call(body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.body.error.code, 'bad_input');
  }
  const unknown = await call({ place_id: 'no-such-place', name: 'Somewhere' });
  assert.deepEqual([unknown.status, unknown.body.error.code], [400, 'unknown_place']);
  assert.equal((await call('{nope')).status, 400);
  assert.equal((await call(undefined, { method: 'GET' })).status, 405);
  assert.equal(calls.length, 0);
});

test('no database settings is a 503; a database error a 502', async () => {
  delete process.env.SUPABASE_SERVICE_KEY;
  mockDb();
  assert.equal((await call({ place_id: 'balme-library', name: 'The Balme' })).status, 503);
  process.env.SUPABASE_SERVICE_KEY = ENV.SUPABASE_SERVICE_KEY;
  mockDb([], true);
  const r = await call({ place_id: 'balme-library', name: 'The Balme' });
  assert.deepEqual([r.status, r.body.error.code], [502, 'store_unavailable']);
});

test('the checks, shared with the phone', () => {
  assert.deepEqual(cleanName('  Pent   hostel '), { name: 'Pent hostel' });
  assert.ok(cleanName('a').error);
  assert.ok(cleanName('Click http://x').error);
  assert.ok(cleanName('ok\u0000no').error);
  assert.equal(sameName('J.Q.B', 'jqb'), true);
  assert.equal(sameName('JQB', 'NNB'), false);
  assert.equal(alreadyKnown({ name: 'Jones Quartey Building', aliases: ['JQB'] }, 'jones quartey building'), true);
  assert.equal(onCampus(5.65, -0.187), true);
  assert.equal(onCampus(5.7, -0.187), false);
  assert.equal(promptText({ name: 'Jones Quartey Building', aliases: ['JQB'] }), 'Known by another name, like “JQB”?');
  assert.equal(promptText({ name: 'Balme Library', aliases: [] }), 'Know it by another name?');
});

test('review script: lists new ones with the place name, and marks one accepted or rejected', async () => {
  const calls = [];
  const rows = [{ id: '0b8f8c2e-1111-4a3c-9d2e-123456789abc', place_id: 'jqb', lat: null, lng: null, suggested_name: 'Jones', created_at: '2026-12-16T10:00:00Z' }];
  const rest = makeRest('https://db.example.supabase.co', 'sb_secret_x', async (url, init) => {
    calls.push({ method: init.method, url: decodeURIComponent(url), body: init.body });
    return new Response(JSON.stringify(rows), { status: 200 });
  });
  const placesById = new Map([['jqb', { id: 'jqb', name: 'Jones Quartey Building' }]]);
  const out = [];
  assert.equal(await run([], { rest, placesById, log: (s) => out.push(s) }), 0);
  assert.equal(out[0], '2026-12-16  0b8f8c2e-1111-4a3c-9d2e-123456789abc  Jones Quartey Building [jqb]  →  “Jones”');
  assert.match(calls[0].url, /status=eq\.new&order=created_at\.asc/);

  out.length = 0;
  assert.equal(await run(['accept', rows[0].id], { rest, placesById, log: (s) => out.push(s) }), 0);
  assert.equal(calls[1].method, 'PATCH');
  assert.match(calls[1].url, new RegExp(`id=eq\\.${rows[0].id}`));
  assert.deepEqual(JSON.parse(calls[1].body), { status: 'accepted' });
  assert.match(out[1], /place-fixes\.json/);

  assert.equal(await run(['reject', rows[0].id], { rest, placesById, log: () => {} }), 0);
  assert.deepEqual(JSON.parse(calls[2].body), { status: 'rejected' });
  assert.equal(await run(['accept', 'not-an-id'], { rest, placesById, log: () => {} }), 2);
  assert.equal(calls.length, 3, 'a bad id is never sent');
  assert.equal(formatRow({ ...rows[0], place_id: null, lat: 5.65, lng: -0.18 }, placesById).includes('spot 5.65, -0.18'), true);
});
