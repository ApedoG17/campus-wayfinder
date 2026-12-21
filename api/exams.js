// GET /api/exams?codes=DCIT204,UGRC210: exam date, time and venues for each paper (#38).
// Contract: contract/api.md. Source: UG's Student Timetable System (STS), read live.
// Privacy: no index number is ever sent here. Every venue comes back with its index range,
// and the app picks the student's own venue on the phone.

import fs from 'node:fs';
import path from 'node:path';
import {
  parseSchedule, parseOptions, expandCodes, parseQuickSearch, quickEntry, daysToAsk, detailsPath, parseDetails, timesByRoom, baseCodes,
} from '../src/sts.js';
import { matchVenue } from '../src/venues.js';

export const STS_GENERATE = 'https://sts.ug.edu.gh/timetable/generate';
const STS_BASE = 'https://sts.ug.edu.gh/timetable';
const STS_TIMEOUT_MS = 8000;
const QUICK_WAIT_MS = 5000;
const EXTRA_MS = 18000; // from the start: when to stop looking up batches and room times
// STS is a small site: never more than this many details pages for one request, few at once,
// and what was read is kept for a while so classmates don't ask for it again.
const MAX_DETAILS = 24;
const DETAILS_AT_ONCE = 4;
const KEEP_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000; // after STS refuses, leave it alone this long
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

// One STS page, kept in this server's memory once read. read(html) -> value, or null when it
// isn't the page expected. Resolves to null on any failure: these pages only add to an answer.
const kept = new Map(); // url -> { at, value }
const asking = new Map(); // url -> Promise
export const forgetPages = () => { kept.clear(); asking.clear(); };
function page(url, read, signal) {
  const now = Date.now();
  const old = kept.get(url);
  if (old && now - old.at < (old.value ? KEEP_MS : RETRY_MS)) return Promise.resolve(old.value);
  if (!asking.has(url)) {
    asking.set(url, (async () => {
      let value = null;
      try {
        const r = await fetch(url, { signal, redirect: 'manual', headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' } });
        if (r.ok) value = read(await r.text());
      } catch {
        if (signal.aborted) return null; // our own time ran out: not STS refusing
      } finally {
        asking.delete(url);
      }
      for (const [u, k] of kept) if (Date.now() - k.at > KEEP_MS) kept.delete(u);
      kept.set(url, { at: Date.now(), value });
      return value;
    })());
  }
  return asking.get(url);
}

const quickSearch = (signal) => page(`${STS_BASE}/quicksearch`, (html) => {
  const quick = parseQuickSearch(html);
  return quick.size ? quick : null;
}, signal);

// Papers for batches the generate page can't serve, from their details pages (#71).
// Returns { papers, left }: left are the batches that still couldn't be read in full.
async function fetchBatches(labels, quick, signal) {
  const today = new Date().toISOString().slice(0, 10); // Ghana is on UTC
  const papers = [];
  const left = new Set();
  const jobs = [];
  for (const label of labels) {
    const entry = quick && quickEntry(quick, label);
    const days = entry ? daysToAsk(entry, today) : [];
    if (!days.length || jobs.length + days.length > MAX_DETAILS) left.add(label);
    else for (const date of days) jobs.push({ label, entry, date });
  }
  await Promise.all(Array.from({ length: DETAILS_AT_ONCE }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { label, entry, date } = job;
      const day = entry.days.get(date);
      const d = signal.aborted ? null : await page(`${STS_BASE}/details/${detailsPath(day.path, date)}`, parseDetails, signal);
      const parts = d && d.date === date && d.venues.length ? timesByRoom(d, day) : [];
      // A room with no sure time: better to send the student to their own timetable.
      if (!parts.length || parts.some((p) => p.time === null)) left.add(label);
      else for (const p of parts) papers.push({ code: entry.code, title: entry.title, date, ...p });
    }
  }));
  const no = new Set([...left].map((l) => quick && quickEntry(quick, l)?.code));
  return { papers: papers.filter((p) => !no.has(p.code)), left: labels.filter((l) => left.has(l)) };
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
  const extra = new AbortController();
  const extraTimer = setTimeout(() => extra.abort(), EXTRA_MS);
  const quickly = quickSearch(extra.signal);
  let papers;
  let plan;
  let left;
  try {
    // 1. Ask for what was typed. The reply also lists every code STS knows.
    const first = await fetchGenerate(codes, controller.signal);
    plan = expandCodes(first, codes);
    papers = parseSchedule(first);
    // 2. A plain code such as UGRC210 does not return its batches (UGRC210-Batch-1 …): ask for those too.
    const asked = new Set(codes);
    const more = plan.request.filter((c) => !asked.has(c.toUpperCase()));
    if (more.length) papers = papers.concat(parseSchedule(await fetchGenerate(more, controller.signal)));
    clearTimeout(timer);
    // 3. Quick Search says which room is at which time, and where the other batches are.
    //    Without it, the papers stay as they are and those batches stay unreachable.
    //    Only batches are worth a long wait.
    const quick = plan.unreachable.length ? await quickly : await Promise.race([quickly, new Promise((r) => { setTimeout(r, QUICK_WAIT_MS, null).unref?.(); })]);
    if (quick) {
      papers = papers.flatMap((p) => {
        const day = quickEntry(quick, p.code)?.days.get(p.date);
        return day && new Set([...day.rooms.values()].flatMap((s) => [...s])).size > 1 ? timesByRoom(p, day).map((t) => ({ ...p, ...t })) : [p];
      });
    }
    const batches = await fetchBatches(plan.unreachable, quick, extra.signal);
    papers = papers.concat(batches.papers);
    left = batches.left;
  } catch (err) {
    const message = err instanceof StsError ? err.message : 'STS could not be read.';
    return sendError(res, 502, 'sts_unavailable', `${message} Enter your exam details by hand.`);
  } finally {
    clearTimeout(timer);
    clearTimeout(extraTimer);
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
    const course = plan.owner.get(key) || codes.find((c) => key === c || key.startsWith(`${c}-`)) || codes.find((c) => baseCodes(p.code).includes(c)) || null;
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
    // A code whose batches couldn't be read (`unreachable`) is known to STS, so it is not "not found".
    not_found: codes.filter((c) => !found.has(c) && !plan.unreachableFor.has(c)),
    unreachable: left,
    source: 'sts',
    fetched_at: new Date().toISOString(),
  });
}
