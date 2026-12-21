// POST /api/usage: add one to today's count of an event (#51, D34). Contract: contract/api.md.
// Request:  { event }, one of EVENTS in src/usage-core.js. Response: { ok: true }
// Privacy (#33): the table holds a day, an event name and a number. Nothing else in the
// request is read, stored or logged.

import { EVENTS } from '../src/usage-core.js';

const DB_TIMEOUT_MS = 8000;

function sendError(res, status, code, message) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json({ error: { code, message } });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendError(res, 405, 'method_not_allowed', 'Use POST.');
  }
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return sendError(res, 400, 'bad_input', 'Body must be JSON.'); }
  }
  if (!body || !EVENTS.includes(body.event)) return sendError(res, 400, 'bad_input', 'event is not one we count.');

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return sendError(res, 503, 'not_configured', 'Usage counts are not set up on this server.');
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`; // a legacy JWT key
  try {
    const r = await fetch(`${url.replace(/\/+$/, '')}/rest/v1/rpc/count_usage`, {
      method: 'POST', headers, body: JSON.stringify({ p_event: body.event }), signal: AbortSignal.timeout(DB_TIMEOUT_MS),
    });
    if (!r.ok) throw new Error(`database ${r.status}`);
  } catch {
    return sendError(res, 502, 'store_unavailable', 'The count could not be saved.');
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ ok: true });
}
