// POST /api/reminders-off: forget this phone (#40, D25). Contract: contract/api.md.
// Request: { endpoint }. Response: { ok: true }. Deleting the subscription removes its
// reminders too (on delete cascade). Idempotent: an unknown endpoint is fine.

const DB_TIMEOUT_MS = 8000;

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

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendError(res, 405, 'method_not_allowed', 'Use POST.');
  }
  const { body, error } = parseBody(req);
  if (error) return sendError(res, 400, 'bad_input', error);
  const { endpoint } = body;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || endpoint.length > 1000) {
    return sendError(res, 400, 'bad_input', 'endpoint must be the push address (https).');
  }
  const rest = db();
  if (!rest) return sendError(res, 503, 'not_configured', 'Reminders are not set up on this server.');
  try {
    await rest('DELETE', `push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`, { prefer: 'return=minimal' });
  } catch {
    return sendError(res, 502, 'store_unavailable', 'Reminders could not be turned off. Try again.');
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ ok: true });
}
