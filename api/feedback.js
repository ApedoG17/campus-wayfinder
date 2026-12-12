// POST /api/feedback: record whether a locate result was correct.
// Owner: agent A. Contract: contract/api.md.
// Request:  { place_id, correct }
// Response: { ok: true }
// Vercel's filesystem is read-only, so the function log is the store: one JSON line per call.

import fs from 'node:fs';
import path from 'node:path';

const MAX_BODY_BYTES = 4 * 1024 * 1024;

let placesCache = { mtimeMs: -1, ids: new Set() };
function placeIds() {
  const file = path.join(process.cwd(), 'data', 'places.json');
  const { mtimeMs } = fs.statSync(file);
  if (mtimeMs !== placesCache.mtimeMs) {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    placesCache = { mtimeMs, ids: new Set(list.map((p) => p.id)) };
  }
  return placesCache.ids;
}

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
  if (!body || typeof body !== 'object' || Array.isArray(body)) return sendError(res, 400, 'bad_input', 'Body must be a JSON object.');
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_BODY_BYTES) return sendError(res, 413, 'too_large', 'Request body is over 4 MB.');

  const { place_id: placeId, correct } = body;
  if (typeof placeId !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(placeId)) return sendError(res, 400, 'bad_input', 'place_id must be a place id.');
  if (typeof correct !== 'boolean') return sendError(res, 400, 'bad_input', 'correct must be true or false.');

  try {
    if (!placeIds().has(placeId)) return sendError(res, 400, 'bad_input', 'place_id is not a known place.');
  } catch {
    return sendError(res, 500, 'server_error', 'Places data is unavailable.');
  }

  console.log(JSON.stringify({ place_id: placeId, correct, ts: new Date().toISOString() }));
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ ok: true });
}
