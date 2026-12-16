// POST /api/reminders-sync: save this phone's push address and its reminder times (#40, D25).
// Contract: contract/api.md.
// Request:  { subscription: { endpoint, keys: { p256dh, auth } }, reminders: [{ key, send_at }] }
// Response: { ok: true, count }
// The phone's unsent reminders are replaced by the list sent. Privacy: only the push address,
// random keys and send times are stored. No course, room, name or index number reaches here.

const MAX_REMINDERS = 40;
const MAX_AHEAD_MS = 120 * 86400000;
const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;
const DB_TIMEOUT_MS = 8000;
// Push services the browsers use. Anything else is refused, so the server never posts to
// an address someone made up.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

// ---------- shared helpers (kept local so each function deploys on its own) ----------

function sendError(res, status, code, message) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json({ error: { code, message } });
}

function parseBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return { error: 'Body must be JSON.' }; }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Body must be a JSON object.' };
  return { body };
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

// ---------- checking the request ----------

export function checkSubscription(s) {
  if (!s || typeof s !== 'object') return 'subscription is required.';
  if (typeof s.endpoint !== 'string' || s.endpoint.length > 1000) return 'subscription.endpoint must be the push address.';
  let u;
  try { u = new URL(s.endpoint); } catch { return 'subscription.endpoint must be a URL.'; }
  if (u.protocol !== 'https:') return 'subscription.endpoint must be https.';
  if (!PUSH_HOSTS.some((re) => re.test(u.hostname))) return 'subscription.endpoint is not a known push service.';
  const k = s.keys;
  if (!k || typeof k !== 'object' || typeof k.p256dh !== 'string' || typeof k.auth !== 'string') return 'subscription.keys must have p256dh and auth.';
  if (!B64URL_RE.test(k.p256dh) || k.p256dh.length > 200 || !B64URL_RE.test(k.auth) || k.auth.length > 100) return 'subscription.keys are not valid.';
  return null;
}

// -> { list } or { error }
export function checkReminders(list, now) {
  if (!Array.isArray(list)) return { error: 'reminders must be a list.' };
  if (list.length > MAX_REMINDERS) return { error: `At most ${MAX_REMINDERS} reminders.` };
  const seen = new Set();
  const out = [];
  for (const r of list) {
    if (!r || typeof r !== 'object' || typeof r.key !== 'string' || !KEY_RE.test(r.key)) return { error: 'Each reminder key is 8 to 64 letters, digits, - or _.' };
    if (seen.has(r.key)) return { error: 'Reminder keys must be different.' };
    seen.add(r.key);
    const t = typeof r.send_at === 'string' ? Date.parse(r.send_at) : NaN;
    if (!Number.isFinite(t)) return { error: 'send_at must be a date and time, e.g. 2027-01-23T06:40:00Z.' };
    if (t <= now) return { error: 'send_at must be in the future.' };
    if (t > now + MAX_AHEAD_MS) return { error: 'send_at must be within 120 days.' };
    out.push({ key: r.key, send_at: new Date(t).toISOString() });
  }
  return { list: out };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendError(res, 405, 'method_not_allowed', 'Use POST.');
  }
  const { body, error } = parseBody(req);
  if (error) return sendError(res, 400, 'bad_input', error);
  const subError = checkSubscription(body.subscription);
  if (subError) return sendError(res, 400, 'bad_input', subError);
  const now = Date.now();
  const checked = checkReminders(body.reminders, now);
  if (checked.error) return sendError(res, 400, 'bad_input', checked.error);

  const rest = db();
  if (!rest) return sendError(res, 503, 'not_configured', 'Reminders are not set up on this server.');

  const { endpoint, keys } = body.subscription;
  try {
    const rows = await rest('POST', 'push_subscriptions?on_conflict=endpoint&select=id', {
      body: [{ endpoint, p256dh: keys.p256dh, auth: keys.auth, last_seen_at: new Date(now).toISOString() }],
      prefer: 'resolution=merge-duplicates,return=representation',
    });
    const id = Array.isArray(rows) && rows[0] && rows[0].id;
    if (!id) throw new Error('no subscription id');
    // Replace this phone's unsent reminders. One already sent keeps its row (its key won't be sent again).
    await rest('DELETE', `reminders?subscription_id=eq.${encodeURIComponent(id)}&sent_at=is.null`, { prefer: 'return=minimal' });
    if (checked.list.length) {
      await rest('POST', 'reminders?on_conflict=subscription_id,reminder_key', {
        body: checked.list.map((r) => ({ subscription_id: id, reminder_key: r.key, send_at: r.send_at })),
        prefer: 'resolution=ignore-duplicates,return=minimal',
      });
    }
  } catch {
    return sendError(res, 502, 'store_unavailable', 'Reminders could not be saved. Try again.');
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ ok: true, count: checked.list.length });
}
