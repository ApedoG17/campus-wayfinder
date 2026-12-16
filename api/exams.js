// GET /api/exams?codes=DCIT204,UGRC210: exam date, time and venues for each paper (#38).
// Contract: contract/api.md. Source: UG's Student Timetable System (STS), read live.
// Privacy: no index number is ever sent here. Every venue comes back with its index range,
// and the app picks the student's own venue on the phone.

import fs from 'node:fs';
import path from 'node:path';
import { parseSchedule, parseOptions, expandCodes } from '../src/sts.js';
import { matchVenue } from '../src/venues.js';

export const STS_GENERATE = 'https://sts.ug.edu.gh/timetable/generate';
const STS_TIMEOUT_MS = 8000;
const USER_AGENT = 'CampusWayfinder/0.1 (student project, UG Legon; exam venue lookup)';
const MAX_CODES = 12;
// DCIT204, or a batch code such as UGRC210-Batch-1.
const CODE_RE = /^[A-Z]{3,5}\d{3}(-[A-Z0-9]+){0,4}$/i;

let rulesCache = { mtimeMs: -1, rules: [] };
function venueRules() {
  const file = path.join(process.cwd(), 'data', 'venue-aliases.json');
  const { mtimeMs } = fs.statSync(file);
  if (mtimeMs !== rulesCache.mtimeMs) {
    rulesCache = { mtimeMs, rules: JSON.parse(fs.readFileSync(file, 'utf8')).rules };
  }
  return rulesCache.rules;
}

function sendError(res, status, code, message) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json({ error: { code, message } });
}

class StsError extends Error {}

async function fetchGenerate(codes, signal) {
  const qs = new URLSearchParams();
  for (const c of codes) qs.append('course_code[]', c);
  let r;
  try {
    r = await fetch(`${STS_GENERATE}?${qs}`, { signal, headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' } });
  } catch (err) {
    throw new StsError(signal.aborted ? 'STS did not answer within 8 s.' : 'STS could not be reached.');
  }
  if (!r.ok) throw new StsError(`STS answered ${r.status}.`);
  const html = await r.text().catch(() => { throw new StsError(signal.aborted ? 'STS did not answer within 8 s.' : 'STS reply was cut off.'); });
  // Every generate page carries the course list; without it this is not the page we expect.
  if (parseOptions(html).length === 0) throw new StsError('STS sent a page we could not read.');
  return html;
}

// "DCIT204, dcit208 ,UGRC210" -> ['DCIT204', 'DCIT208', 'UGRC210'], or { error }.
export function readCodes(raw) {
  if (Array.isArray(raw)) raw = raw.join(',');
  if (typeof raw !== 'string' || !raw.trim()) return { error: 'codes is required, e.g. ?codes=DCIT204,DCIT208.' };
  const codes = [...new Set(raw.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (codes.length === 0) return { error: 'codes is required, e.g. ?codes=DCIT204,DCIT208.' };
  if (codes.length > MAX_CODES) return { error: `At most ${MAX_CODES} codes at once.` };
  const bad = codes.find((c) => c.length > 40 || !CODE_RE.test(c));
  if (bad) return { error: `"${bad.slice(0, 40)}" is not a course code like DCIT204.` };
  return { codes };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendError(res, 405, 'method_not_allowed', 'Use GET.');
  }

  const query = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const { codes, error } = readCodes(query.codes);
  if (error) return sendError(res, 400, 'bad_input', error);

  let rules;
  try { rules = venueRules(); } catch { return sendError(res, 500, 'server_error', 'Venue data is unavailable.'); }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STS_TIMEOUT_MS);
  let papers;
  let plan;
  try {
    // 1. Ask for what was typed. The reply also lists every code STS knows.
    const first = await fetchGenerate(codes, controller.signal);
    plan = expandCodes(first, codes);
    papers = parseSchedule(first);
    // 2. A plain code such as UGRC210 does not return its batches (UGRC210-Batch-1 …): ask for those too.
    const asked = new Set(codes);
    const extra = plan.request.filter((c) => !asked.has(c.toUpperCase()));
    if (extra.length) papers = papers.concat(parseSchedule(await fetchGenerate(extra, controller.signal)));
  } catch (err) {
    const message = err instanceof StsError ? err.message : 'STS could not be read.';
    return sendError(res, 502, 'sts_unavailable', `${message} Enter your exam details by hand.`);
  } finally {
    clearTimeout(timer);
  }

  const seen = new Set();
  const found = new Set();
  const out = [];
  for (const p of papers) {
    const key = p.code.toUpperCase();
    // One course can sit more than once (same code, another date or time): keep each sitting.
    const sitting = `${key}|${p.date}|${p.time}`;
    if (seen.has(sitting)) continue;
    seen.add(sitting);
    const course = plan.owner.get(key) || codes.find((c) => key === c || key.startsWith(`${c}-`)) || null;
    if (course) found.add(course);
    out.push({
      course,
      ...p,
      venues: p.venues.map((v) => ({ ...v, ...matchVenue(v.name, rules) })),
    });
  }

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({
    papers: out,
    // A code whose batches are only in `unreachable` is known to STS, so it is not "not found".
    not_found: codes.filter((c) => !found.has(c) && !plan.unreachableFor.has(c)),
    unreachable: plan.unreachable,
    source: 'sts',
    fetched_at: new Date().toISOString(),
  });
}
