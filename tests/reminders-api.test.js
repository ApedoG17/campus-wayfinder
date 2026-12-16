// /api/reminders-* with Supabase (globalThis.fetch) and web-push (deps.webpush) mocked.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import sync from '../api/reminders-sync.js';
import off from '../api/reminders-off.js';
import send, { deps, authorized } from '../api/reminders-send.js';
import config from '../api/reminders-config.js';

const ENV = {
  SUPABASE_URL: 'https://db.example.supabase.co',
  SUPABASE_SERVICE_KEY: 'sb_secret_test_not_real',
  VAPID_PUBLIC_KEY: 'BPUBLICKEYTEST',
  VAPID_PRIVATE_KEY: 'privatekeytest',
  VAPID_SUBJECT: 'mailto:owner@example.com',
  REMINDERS_CRON_SECRET: 'cron-secret-test',
};
const realFetch = globalThis.fetch;
const realPush = deps.webpush;
const saved = {};
beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
});
afterEach(() => {
  globalThis.fetch = realFetch;
  deps.webpush = realPush;
  for (const k of Object.keys(ENV)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

function call(handler, { method = 'POST', body, headers = {} } = {}) {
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

// Supabase REST: answer(method, path) -> JSON body (or { status }); every call is recorded.
function mockDb(answer = () => null) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const c = { method: init.method || 'GET', path: u.pathname.replace('/rest/v1/', ''), query: decodeURIComponent(u.search), body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers };
    calls.push(c);
    const a = answer(c);
    if (a && a.status) return new Response(JSON.stringify({ message: 'error' }), { status: a.status });
    return new Response(a === null || a === undefined ? '' : JSON.stringify(a), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return calls;
}

const SUB = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } };
const inMin = (m) => new Date(Date.now() + m * 60000).toISOString();

// ---------------------------------------------------------------- sync

test('sync: upserts the phone, replaces its unsent reminders, stores only key and time', async () => {
  const calls = mockDb((c) => (c.path === 'push_subscriptions' ? [{ id: 'sub-1' }] : null));
  const reminders = [{ key: 'abcdEFGH1234_-xy', send_at: inMin(30) }, { key: 'zzzzzzzzzzzzzzzz', send_at: inMin(600) }];
  const { status, headers, body } = await call(sync, { body: { subscription: SUB, reminders } });
  assert.equal(status, 200);
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.deepEqual(body, { ok: true, count: 2 });
  assert.equal(calls.length, 3);
  const [up, del, ins] = calls;
  assert.deepEqual([up.method, up.path], ['POST', 'push_subscriptions']);
  assert.match(up.query, /on_conflict=endpoint/);
  assert.match(up.headers.Prefer, /resolution=merge-duplicates/);
  assert.deepEqual(Object.keys(up.body[0]).sort(), ['auth', 'endpoint', 'last_seen_at', 'p256dh']);
  assert.equal(up.body[0].endpoint, SUB.endpoint);
  assert.equal(up.headers.apikey, ENV.SUPABASE_SERVICE_KEY);
  assert.equal(up.headers.Authorization, undefined, 'a new secret key goes in apikey only');
  assert.deepEqual([del.method, del.path, del.query], ['DELETE', 'reminders', '?subscription_id=eq.sub-1&sent_at=is.null']);
  assert.deepEqual([ins.method, ins.path], ['POST', 'reminders']);
  assert.match(ins.query, /on_conflict=subscription_id,reminder_key/);
  assert.deepEqual(ins.body.map((r) => Object.keys(r).sort()), [['reminder_key', 'send_at', 'subscription_id'], ['reminder_key', 'send_at', 'subscription_id']]);
  assert.deepEqual(ins.body.map((r) => r.reminder_key), reminders.map((r) => r.key));
});

test('sync: an empty list clears the unsent reminders and inserts nothing', async () => {
  const calls = mockDb((c) => (c.path === 'push_subscriptions' ? [{ id: 'sub-1' }] : null));
  const { status, body } = await call(sync, { body: { subscription: SUB, reminders: [] } });
  assert.equal(status, 200);
  assert.equal(body.count, 0);
  assert.deepEqual(calls.map((c) => c.method), ['POST', 'DELETE']);
});

test('sync: a legacy JWT service key also goes in Authorization', async () => {
  process.env.SUPABASE_SERVICE_KEY = 'eyJhbGciOiJIUzI1NiJ9.test.sig';
  const calls = mockDb((c) => (c.path === 'push_subscriptions' ? [{ id: 'sub-1' }] : null));
  await call(sync, { body: { subscription: SUB, reminders: [] } });
  assert.equal(calls[0].headers.Authorization, 'Bearer eyJhbGciOiJIUzI1NiJ9.test.sig');
});

test('sync: bad input is a 400 and nothing is stored', async () => {
  const calls = mockDb(() => [{ id: 'sub-1' }]);
  const ok = { key: 'abcdefgh', send_at: inMin(30) };
  const bad = [
    { subscription: { ...SUB, endpoint: 'http://fcm.googleapis.com/x' }, reminders: [ok] },
    { subscription: { ...SUB, endpoint: 'https://evil.example.com/push' }, reminders: [ok] },
    { subscription: { ...SUB, endpoint: 'not a url' }, reminders: [ok] },
    { subscription: { endpoint: SUB.endpoint }, reminders: [ok] },
    { subscription: { ...SUB, keys: { p256dh: 5, auth: 'x' } }, reminders: [ok] },
    { reminders: [ok] },
    { subscription: SUB, reminders: 'soon' },
    { subscription: SUB, reminders: Array.from({ length: 41 }, (_, i) => ({ key: `key-${String(i).padStart(4, '0')}`, send_at: inMin(30) })) },
    { subscription: SUB, reminders: [{ key: 'short', send_at: inMin(30) }] },
    { subscription: SUB, reminders: [{ key: 'has spaces in it', send_at: inMin(30) }] },
    { subscription: SUB, reminders: [{ key: 'x'.repeat(65), send_at: inMin(30) }] },
    { subscription: SUB, reminders: [{ key: 'abcdefgh', send_at: inMin(-1) }] },
    { subscription: SUB, reminders: [{ key: 'abcdefgh', send_at: inMin(121 * 24 * 60) }] },
    { subscription: SUB, reminders: [{ key: 'abcdefgh', send_at: 'tomorrow' }] },
    { subscription: SUB, reminders: [ok, ok] },
  ];
  for (const body of bad) {
    const r = await call(sync, { body });
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 120));
    assert.equal(r.body.error.code, 'bad_input');
  }
  assert.equal((await call(sync, { body: '{nope' })).status, 400);
  assert.equal(calls.length, 0);
  // 40 is fine, and 120 days ahead is fine.
  const forty = Array.from({ length: 40 }, (_, i) => ({ key: `key-${String(i).padStart(4, '0')}`, send_at: inMin(119 * 24 * 60) }));
  assert.equal((await call(sync, { body: { subscription: SUB, reminders: forty } })).status, 200);
  // Apple and Mozilla push addresses are accepted.
  for (const endpoint of ['https://web.push.apple.com/QGuQyavXut', 'https://updates.push.services.mozilla.com/wpush/v2/x']) {
    assert.equal((await call(sync, { body: { subscription: { ...SUB, endpoint }, reminders: [] } })).status, 200);
  }
});

test('sync: no database settings is a 503, a database error a 502, GET a 405', async () => {
  delete process.env.SUPABASE_URL;
  mockDb();
  assert.equal((await call(sync, { body: { subscription: SUB, reminders: [] } })).status, 503);
  process.env.SUPABASE_URL = ENV.SUPABASE_URL;
  mockDb(() => ({ status: 500 }));
  const r = await call(sync, { body: { subscription: SUB, reminders: [] } });
  assert.equal(r.status, 502);
  assert.equal(r.body.error.code, 'store_unavailable');
  assert.equal((await call(sync, { method: 'GET' })).status, 405);
});

// ---------------------------------------------------------------- off

test('off: deletes the subscription by endpoint (its reminders go with it), and again is fine', async () => {
  const calls = mockDb();
  for (let i = 0; i < 2; i++) {
    const r = await call(off, { body: { endpoint: SUB.endpoint } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true });
  }
  assert.equal(calls.length, 2);
  assert.deepEqual([calls[0].method, calls[0].path, calls[0].query], ['DELETE', 'push_subscriptions', `?endpoint=eq.${SUB.endpoint}`]);
  assert.equal((await call(off, { body: { endpoint: 'http://x' } })).status, 400);
  assert.equal((await call(off, { body: {} })).status, 400);
  assert.equal((await call(off, { method: 'GET' })).status, 405);
});

// ---------------------------------------------------------------- send

const due = (id, sub, attempts = 0) => ({
  id, reminder_key: `key-${id}-abcdef`, attempts, subscription_id: sub,
  push_subscriptions: { endpoint: `https://fcm.googleapis.com/fcm/send/${sub}`, p256dh: 'p', auth: 'a' },
});

function mockPush(outcome) {
  const pushes = [];
  deps.webpush = {
    async sendNotification(subscription, payload, options) {
      pushes.push({ subscription, payload, options });
      const status = outcome(subscription.endpoint);
      if (status !== 201) throw Object.assign(new Error('push failed'), { statusCode: status });
      return { statusCode: 201 };
    },
  };
  return pushes;
}

const auth = { authorization: `Bearer ${ENV.REMINDERS_CRON_SECRET}` };

test('send: needs the secret', async () => {
  const calls = mockDb(() => []);
  const pushes = mockPush(() => 201);
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: ENV.REMINDERS_CRON_SECRET }, { authorization: `Basic ${ENV.REMINDERS_CRON_SECRET}` }]) {
    const r = await call(send, { headers });
    assert.equal(r.status, 401);
    assert.equal(r.body.error.code, 'unauthorized');
  }
  delete process.env.REMINDERS_CRON_SECRET;
  assert.equal((await call(send, { headers: auth })).status, 401, 'no secret set: nobody gets in');
  assert.equal(calls.length + pushes.length, 0);
  assert.equal(authorized(`Bearer ${'a'.repeat(5)}`, 'a'.repeat(50)), false);
  assert.equal(authorized('Bearer same', 'same'), true);
  assert.equal((await call(send, { method: 'GET', headers: auth })).status, 405);
});

test('send: due window, pushes { key } only, marks sent, 404/410 deletes the phone, other errors count an attempt', async () => {
  const rows = [due('r1', 's1'), due('r2', 's2'), due('r3', 's3', 1), due('r4', 's4')];
  const calls = mockDb((c) => {
    if (c.method === 'GET') return rows;
    if (c.method === 'DELETE' && c.path === 'reminders') return [{ id: 'old1' }, { id: 'old2' }];
    return null;
  });
  const pushes = mockPush((endpoint) => ({ s1: 201, s2: 410, s3: 500, s4: 404 })[endpoint.split('/').pop()]);
  const before = Date.now();
  const { status, body } = await call(send, { headers: auth });
  assert.equal(status, 200);
  assert.deepEqual(body, { due: 4, sent: 1, gone: 2, failed: 1, cleaned: 2 });

  // The query: unsent, under 3 attempts, due now and at most 30 min late, oldest first, 200 at most.
  const q = calls[0];
  assert.deepEqual([q.method, q.path], ['GET', 'reminders']);
  assert.match(q.query, /sent_at=is\.null/);
  assert.match(q.query, /attempts=lt\.3/);
  assert.match(q.query, /order=send_at\.asc/);
  assert.match(q.query, /limit=200/);
  // Timestamps are quoted: inside and=(…) PostgREST reserves . and :
  const lte = Date.parse(q.query.match(/send_at\.lte\."([^"]+)"/)[1]);
  const gt = Date.parse(q.query.match(/send_at\.gt\."([^"]+)"/)[1]);
  assert.ok(lte >= before && lte <= Date.now());
  assert.equal(lte - gt, 30 * 60000);

  // The push: { key } only, TTL 30 min, VAPID from the environment.
  assert.equal(pushes.length, 4);
  for (const p of pushes) {
    assert.deepEqual(Object.keys(JSON.parse(p.payload)), ['key']);
    assert.equal(p.options.TTL, 1800);
    assert.deepEqual(p.options.vapidDetails, { subject: ENV.VAPID_SUBJECT, publicKey: ENV.VAPID_PUBLIC_KEY, privateKey: ENV.VAPID_PRIVATE_KEY });
  }
  assert.equal(JSON.parse(pushes.find((p) => p.subscription.endpoint.endsWith('s1')).payload).key, 'key-r1-abcdef');

  const rest = calls.slice(1);
  const sent = rest.find((c) => c.method === 'PATCH' && c.body.sent_at);
  assert.equal(sent.query, '?id=in.(r1)');
  const gone = rest.find((c) => c.method === 'DELETE' && c.path === 'push_subscriptions');
  assert.deepEqual(gone.query.match(/in\.\((.*)\)/)[1].split(',').sort(), ['s2', 's4']);
  const tried = rest.find((c) => c.method === 'PATCH' && 'attempts' in c.body);
  assert.deepEqual([tried.query, tried.body], ['?id=in.(r3)', { attempts: 2 }]);
  // Clean-up: sent over 7 days ago, or never sent and due over 7 days ago.
  const clean = rest.find((c) => c.method === 'DELETE' && c.path === 'reminders');
  assert.match(clean.query, /or=\(sent_at\.lt\."[^"]+",and\(sent_at\.is\.null,send_at\.lt\."[^"]+"\)\)/);
  const old = Date.parse(clean.query.match(/sent_at\.lt\."([^"]+)",/)[1]);
  assert.ok(Math.abs(Date.now() - 7 * 86400000 - old) < 5000);
});

test('send: nothing due still cleans up; no VAPID settings is a 503; a database error a 502', async () => {
  let calls = mockDb((c) => (c.method === 'GET' ? [] : []));
  const pushes = mockPush(() => 201);
  const r = await call(send, { headers: auth });
  assert.deepEqual(r.body, { due: 0, sent: 0, gone: 0, failed: 0, cleaned: 0 });
  assert.deepEqual(calls.map((c) => c.method), ['GET', 'DELETE']);
  assert.equal(pushes.length, 0);
  delete process.env.VAPID_PRIVATE_KEY;
  assert.equal((await call(send, { headers: auth })).status, 503);
  process.env.VAPID_PRIVATE_KEY = ENV.VAPID_PRIVATE_KEY;
  calls = mockDb(() => ({ status: 500 }));
  assert.equal((await call(send, { headers: auth })).status, 502);
});

// ---------------------------------------------------------------- config

test('config: the VAPID public key, or 503 when it is not set', async () => {
  let r = await call(config, { method: 'GET' });
  assert.deepEqual([r.status, r.body], [200, { publicKey: ENV.VAPID_PUBLIC_KEY }]);
  delete process.env.VAPID_PUBLIC_KEY;
  r = await call(config, { method: 'GET' });
  assert.equal(r.status, 503);
  assert.equal((await call(config, { method: 'POST' })).status, 405);
});
