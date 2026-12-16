// POST /api/reminders-send: push the reminders that are due (#40, D25). Contract: contract/api.md.
// Called every minute by Supabase pg_cron (pg_net), with "Authorization: Bearer <REMINDERS_CRON_SECRET>".
// Response: { due, sent, gone, failed, cleaned }
// The push carries { key } only. The phone shows its own text for that key (sw.js).

import crypto from 'node:crypto';
import webpush from 'web-push';

const WINDOW_MS = 30 * 60000; // a reminder more than 30 min late isn't worth sending
const MAX_ATTEMPTS = 3;
const BATCH = 200;
const KEEP_MS = 7 * 86400000; // sent (or long missed) reminders are deleted after this
const TTL_S = 1800;
const PUSH_TIMEOUT_MS = 8000;
const PARALLEL = 10;
const IDS_PER_CALL = 50; // keeps "id=in.(…)" URLs short
const DB_TIMEOUT_MS = 8000;

// Swappable in tests.
export const deps = { webpush };

// ---------- shared helpers (kept local so each function deploys on its own) ----------

function sendError(res, status, code, message) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json({ error: { code, message } });
}

// Supabase REST with the service key, server-side only. null when it isn't configured.
function db() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return null;
  const base = `${url.replace(/\/+$/, '')}/rest/v1/`;
  const headers = { apikey: key, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`; // a legacy JWT key; new secret keys go in apikey only
  return async (method, query, { body, prefer } = {}) => {
    const r = await fetch(base + query, {
      method,
      headers: prefer ? { ...headers, Prefer: prefer } : headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(DB_TIMEOUT_MS),
    });
    if (!r.ok) throw new Error(`database ${r.status}`);
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  };
}

// ---------- auth ----------

// Constant-time: both sides are hashed to the same length first.
export function authorized(header, secret) {
  if (!secret || typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const h = (s) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(h(header.slice(7)), h(secret));
}

// ---------- sending ----------

const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const inList = (ids) => `in.(${ids.map(encodeURIComponent).join(',')})`;

async function eachLimited(list, n, fn) {
  let i = 0;
  const worker = async () => { while (i < list.length) { const k = i++; await fn(list[k]); } };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendError(res, 405, 'method_not_allowed', 'Use POST.');
  }
  const headers = req.headers || {};
  if (!authorized(headers.authorization || headers.Authorization, process.env.REMINDERS_CRON_SECRET)) {
    return sendError(res, 401, 'unauthorized', 'Missing or wrong secret.');
  }
  const rest = db();
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = process.env;
  if (!rest || !publicKey || !privateKey || !subject) return sendError(res, 503, 'not_configured', 'Reminders are not set up on this server.');

  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const q = (ms) => `"${iso(ms)}"`; // quoted: inside and=(…)/or=(…) PostgREST reserves . and :
  const out = { due: 0, sent: 0, gone: 0, failed: 0, cleaned: 0 };
  try {
    const due = await rest('GET', 'reminders?select=id,reminder_key,attempts,subscription_id,push_subscriptions(endpoint,p256dh,auth)'
      + `&sent_at=is.null&attempts=lt.${MAX_ATTEMPTS}&and=(send_at.lte.${q(now)},send_at.gt.${q(now - WINDOW_MS)})`
      + `&order=send_at.asc&limit=${BATCH}`);
    out.due = due.length;

    const sent = [];
    const gone = new Set();
    const failed = []; // [{ id, attempts }]
    await eachLimited(due, PARALLEL, async (r) => {
      const s = r.push_subscriptions;
      if (!s) return;
      try {
        await deps.webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ key: r.reminder_key }),
          { TTL: TTL_S, timeout: PUSH_TIMEOUT_MS, vapidDetails: { subject, publicKey, privateKey } },
        );
        sent.push(r.id);
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) gone.add(r.subscription_id);
        else failed.push({ id: r.id, attempts: (r.attempts || 0) + 1 });
      }
    });

    for (const ids of chunks(sent, IDS_PER_CALL)) {
      await rest('PATCH', `reminders?id=${inList(ids)}`, { body: { sent_at: iso(now) }, prefer: 'return=minimal' });
    }
    // The phone is gone (unsubscribed or uninstalled): forget it and its reminders.
    for (const ids of chunks([...gone], IDS_PER_CALL)) {
      await rest('DELETE', `push_subscriptions?id=${inList(ids)}`, { prefer: 'return=minimal' });
    }
    const byAttempts = new Map();
    for (const f of failed) byAttempts.set(f.attempts, [...(byAttempts.get(f.attempts) || []), f.id]);
    for (const [attempts, all] of byAttempts) {
      for (const ids of chunks(all, IDS_PER_CALL)) {
        await rest('PATCH', `reminders?id=${inList(ids)}`, { body: { attempts }, prefer: 'return=minimal' });
      }
    }
    out.sent = sent.length;
    out.gone = gone.size;
    out.failed = failed.length;

    // Old rows: sent more than 7 days ago, or never sent and due more than 7 days ago.
    const old = q(now - KEEP_MS);
    const cleaned = await rest('DELETE', `reminders?or=(sent_at.lt.${old},and(sent_at.is.null,send_at.lt.${old}))&select=id`, { prefer: 'return=representation' });
    out.cleaned = Array.isArray(cleaned) ? cleaned.length : 0;
  } catch {
    return sendError(res, 502, 'store_unavailable', 'The reminder store could not be reached.');
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(out);
}
