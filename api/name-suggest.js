// POST /api/name-suggest: a name a student knows a place by, for the team to review (#41, D26).
// Contract: contract/api.md.
// Request:  { place_id, name } or { lat, lng, name }
// Response: { ok: true }, the same whether it was queued or skipped (already known, or
//           already waiting for review), so the phone just says thanks.
// Privacy (#33): stored are the place or spot, the name and the date (created_at). No name of
// the student, email, IP or device id: nothing from the request but those fields is used.
// Nothing reaches search until someone accepts it and adds it to data/place-fixes.json (D20).

import fs from 'node:fs';
import path from 'node:path';
import { cleanName, sameName, alreadyKnown, onCampus } from '../src/name-suggest-core.js';

const DB_TIMEOUT_MS = 8000;
const PLACE_ID_RE = /^[a-z0-9-]{1,120}$/;

// ---------- shared helpers (kept local so each function deploys on its own) ----------

let placesCache = { mtimeMs: -1, byId: new Map() };
function placesById() {
  const file = path.join(process.cwd(), 'data', 'places.json');
  const { mtimeMs } = fs.statSync(file);
  if (mtimeMs !== placesCache.mtimeMs) {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    placesCache = { mtimeMs, byId: new Map(list.map((p) => [p.id, p])) };
  }
  return placesCache.byId;
}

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
// Local to this file until the shared one from #40 (PR #64) is merged.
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

// A spot is kept to 4 decimals (about 11 m): enough to find it, and it lets the same spot match.
const round4 = (x) => Math.round(x * 1e4) / 1e4;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendError(res, 405, 'method_not_allowed', 'Use POST.');
  }
  const { body, error } = parseBody(req);
  if (error) return sendError(res, 400, 'bad_input', error);

  const cleaned = cleanName(body.name);
  if (cleaned.error) return sendError(res, 400, 'bad_input', cleaned.error);
  const { name } = cleaned;

  const hasPlace = body.place_id != null;
  const hasSpot = body.lat != null || body.lng != null;
  if (hasPlace === hasSpot) return sendError(res, 400, 'bad_input', 'Send place_id, or lat and lng, with the name.');

  let place = null;
  let row;
  if (hasPlace) {
    if (typeof body.place_id !== 'string' || !PLACE_ID_RE.test(body.place_id)) return sendError(res, 400, 'bad_input', 'place_id is not a place id.');
    let byId;
    try { byId = placesById(); } catch { return sendError(res, 500, 'server_error', 'Place data is unavailable.'); }
    place = byId.get(body.place_id);
    if (!place) return sendError(res, 400, 'unknown_place', 'No place has that id.');
    row = { place_id: place.id, lat: null, lng: null, suggested_name: name };
  } else {
    if (typeof body.lat !== 'number' || typeof body.lng !== 'number' || !onCampus(body.lat, body.lng)) {
      return sendError(res, 400, 'bad_input', 'lat and lng must be a spot on UG Legon campus.');
    }
    row = { place_id: null, lat: round4(body.lat), lng: round4(body.lng), suggested_name: name };
  }

  const ok = () => {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: true });
  };
  // Already the place's name or one of its aliases: nothing to review.
  if (place && alreadyKnown(place, name)) return ok();

  const rest = db();
  if (!rest) return sendError(res, 503, 'not_configured', 'Suggestions are not set up on this server.');
  try {
    const where = place
      ? `place_id=eq.${encodeURIComponent(place.id)}`
      : `place_id=is.null&lat=eq.${row.lat}&lng=eq.${row.lng}`;
    const waiting = await rest('GET', `name_suggestions?select=suggested_name&status=eq.new&${where}&limit=500`);
    // The same name is already waiting for review: skip it, silently.
    if (Array.isArray(waiting) && waiting.some((w) => sameName(w.suggested_name, name))) return ok();
    await rest('POST', 'name_suggestions', { body: row, prefer: 'return=minimal' });
  } catch {
    return sendError(res, 502, 'store_unavailable', 'Your suggestion could not be saved. Try again later.');
  }
  return ok();
}
