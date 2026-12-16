import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSchedule, parseOptions, expandCodes, baseCodes, parseDate, parseTime, parseVenue } from '../src/sts.js';
import handler, { readCodes } from '../api/exams.js';

// Raw STS generate pages, saved 2026-12-16 (STS then held the Aug/Sep 2026 exams).
const fixture = (name) => readFileSync(new URL(`./fixtures/sts-generate-${name}.html`, import.meta.url), 'utf8');
const ONE = fixture('dcit204'); //            ?course_code[]=DCIT204
const TWO = fixture('two'); //                ?course_code[]=DCIT204&course_code[]=DCIT208
const UGRC = fixture('ugrc210'); //           ?course_code[]=UGRC210
const BATCHES = fixture('ugrc210-batch'); //  ?course_code[]=UGRC210-Batch-1&course_code[]=UGRC210-Batch-2
const UNKNOWN = fixture('unknown'); //        ?course_code[]=ZZZZ999&course_code[]=DCIT204

// ---------- parser ----------

test('one plain code: one paper with date, 24 h time and every venue', () => {
  const [p, ...rest] = parseSchedule(ONE);
  assert.equal(rest.length, 0);
  assert.equal(p.code, 'DCIT204');
  assert.equal(p.title, 'DATA STRUCTURES & ALGORITHM I');
  assert.equal(p.date, '2026-08-31');
  assert.equal(p.time, '07:30');
  assert.equal(p.venues.length, 14);
  assert.deepEqual(p.venues[0], { name: 'UGCS Lab 3 - Main', from: '22396343', to: '22410205' });
  assert.equal(p.venues.at(-1).name, 'UGBS Graduate school lab opp. presec');
});

test('a range written with spaces reads the same as one without', () => {
  const akuafo = parseSchedule(ONE)[0].venues.find((v) => v.name === 'Akuafo Hall Lab');
  assert.deepEqual(akuafo, { name: 'Akuafo Hall Lab', from: '10980665', to: '22273207' });
  assert.deepEqual(parseVenue('J.R.A ICT CENTER | <span>(22496616 - 22496673)</span>'), { name: 'J.R.A ICT CENTER', from: '22496616', to: '22496673' });
});

test('entities in venue names are decoded', () => {
  const geo = parseSchedule(ONE)[0].venues.find((v) => v.name.startsWith('Geography'));
  assert.equal(geo.name, 'Geography & Res. Dev. Department Lab 1');
  const [b1, b2] = parseSchedule(BATCHES);
  assert.equal(b2.venues[0].name, "N' BLOCK / K. FOLSON BLDG.");
  assert.equal(b1.venues[0].name, 'JONES QUARTEY BLDG. (FIRST FLOOR)');
});

test('two codes at once: one row each', () => {
  const papers = parseSchedule(TWO);
  assert.deepEqual(papers.map((p) => [p.code, p.date, p.time]), [
    ['DCIT204', '2026-08-31', '07:30'],
    ['DCIT208', '2026-09-15', '10:30'],
  ]);
  assert.equal(papers[1].venues.length, 15);
});

test('a venue with no range has from/to null', () => {
  const [p] = parseSchedule(UGRC);
  assert.equal(p.code, 'UGRC210');
  assert.equal(p.title, 'ACADEMIC WRITING II (SUPPLEMENTARY)');
  assert.equal(p.date, '2026-09-22');
  assert.equal(p.time, '11:30');
  assert.deepEqual(p.venues, [{ name: 'CENTRAL CAFETERIA', from: null, to: null }]);
});

test('batched course: each batch is its own paper with its own time', () => {
  const papers = parseSchedule(BATCHES);
  assert.deepEqual(papers.map((p) => [p.code, p.date, p.time, p.venues.length]), [
    ['UGRC210-Batch-1', '2026-09-16', '07:30', 4],
    ['UGRC210-Batch-2', '2026-09-16', '11:30', 1],
  ]);
  assert.equal(papers[0].title, 'ACADEMIC WRITING II - MAIN CAMPUS ONLY - BATCH 1');
});

test('an unknown code gives no row and no error', () => {
  assert.deepEqual(parseSchedule(UNKNOWN).map((p) => p.code), ['DCIT204']);
});

test('dates and times', () => {
  assert.equal(parseDate('September 2, 2026'), '2026-09-02');
  assert.equal(parseDate('Sept. 2, 2026'), '2026-09-02');
  assert.equal(parseDate('soon'), null);
  assert.equal(parseTime('3:00 pm'), '15:00');
  assert.equal(parseTime('12:00 pm'), '12:00');
  assert.equal(parseTime('12:30 am'), '00:30');
  assert.equal(parseTime('9:05 AM'), '09:05');
  assert.equal(parseTime('noon'), null);
});

// ---------- codes ----------

test('the option list is read the way a browser reads STS\'s unquoted values', () => {
  const options = parseOptions(ONE);
  assert.ok(options.length > 1000);
  assert.deepEqual(options.find((o) => o.label === 'UGRC210-Batch-1'), { value: 'UGRC210-Batch-1', label: 'UGRC210-Batch-1' });
  assert.deepEqual(options.find((o) => o.label === 'UGBS104-Main Campus batch 1'), { value: 'UGBS104-Main', label: 'UGBS104-Main Campus batch 1' });
});

test('baseCodes splits joint and batch codes', () => {
  assert.deepEqual(baseCodes('UGRC210-Batch-1'), ['UGRC210']);
  assert.deepEqual(baseCodes('DCIT216/DCIT206-Batch 1'), ['DCIT216', 'DCIT206']);
  assert.deepEqual(baseCodes('PAHS/PADM411'), ['PAHS411', 'PADM411']);
  assert.deepEqual(baseCodes('chem112/114- CHS'), ['CHEM112', 'CHEM114']);
});

test('a plain code expands to itself plus its batches; unknown codes are reported', () => {
  const plan = expandCodes(ONE, ['DCIT204', 'UGRC210', 'ZZZZ999']);
  assert.deepEqual(plan.request.sort(), ['DCIT204', 'UGRC210', 'UGRC210-Batch-1', 'UGRC210-Batch-2']);
  assert.deepEqual(plan.unknown, ['ZZZZ999']);
  assert.equal(plan.owner.get('UGRC210-BATCH-2'), 'UGRC210');
});

test('batch codes STS cannot serve (a space in the value) are listed as unreachable', () => {
  const plan = expandCodes(ONE, ['UGBS104', 'DCIT206']);
  assert.deepEqual(plan.request, ['UGBS104']);
  assert.ok(plan.unreachable.includes('UGBS104-Main Campus batch 1'));
  assert.ok(plan.unreachable.includes('DCIT216/DCIT206-Batch 1'));
  assert.deepEqual(plan.unknown, []);
});

test('a typed batch code is asked for as STS spells it', () => {
  assert.deepEqual(expandCodes(ONE, ['UGRC210-BATCH-1']).request, ['UGRC210-Batch-1']);
});

test('readCodes validates and normalises', () => {
  assert.deepEqual(readCodes(' dcit204,DCIT208 ,dcit204').codes, ['DCIT204', 'DCIT208']);
  assert.deepEqual(readCodes('UGRC210-Batch-1').codes, ['UGRC210-BATCH-1']);
  assert.ok(readCodes('').error);
  assert.ok(readCodes(undefined).error);
  assert.ok(readCodes('DCIT20').error);
  assert.ok(readCodes('DC204').error);
  assert.ok(readCodes('DCIT2045').error);
  assert.ok(readCodes('DCIT204;DROP').error);
  assert.ok(readCodes(Array.from({ length: 13 }, (_, i) => `DCIT${200 + i}`).join(',')).error);
  assert.equal(readCodes(Array.from({ length: 12 }, (_, i) => `DCIT${200 + i}`).join(',')).codes.length, 12);
});

// ---------- handler (fetch mocked) ----------

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function call(query, method = 'GET') {
  return new Promise((resolve) => {
    const res = {
      headers: {},
      statusCode: 200,
      setHeader(k, v) { this.headers[k] = v; },
      status(s) { this.statusCode = s; return this; },
      json(body) { resolve({ status: this.statusCode, headers: this.headers, body }); return this; },
    };
    handler({ method, query }, res);
  });
}

// Serves fixtures by the codes asked for; records every URL.
function mockSts(pages) {
  const urls = [];
  globalThis.fetch = async (url, opts) => {
    urls.push(String(url));
    assert.match(opts.headers['User-Agent'], /CampusWayfinder/);
    const codes = new URL(url).searchParams.getAll('course_code[]').join(',');
    const html = pages[codes];
    if (html === undefined) throw new Error(`unexpected STS request ${codes}`);
    return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
  };
  return urls;
}

test('GET /api/exams: papers with venues matched to places', async () => {
  mockSts({ 'DCIT204,DCIT208': TWO });
  const { status, headers, body } = await call({ codes: 'dcit204,DCIT208' });
  assert.equal(status, 200);
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(body.source, 'sts');
  assert.ok(!Number.isNaN(Date.parse(body.fetched_at)));
  assert.deepEqual(body.not_found, []);
  assert.deepEqual(body.papers.map((p) => [p.course, p.code, p.date, p.time]), [
    ['DCIT204', 'DCIT204', '2026-08-31', '07:30'],
    ['DCIT208', 'DCIT208', '2026-09-15', '10:30'],
  ]);
  const ugcs = body.papers[0].venues[0];
  assert.equal(ugcs.name, 'UGCS Lab 3 - Main');
  assert.equal(ugcs.from, '22396343');
  assert.equal(ugcs.place_id, 'university-of-ghana-computing-systems-ugcs');
  assert.equal(ugcs.kind, 'place');
  for (const v of body.papers[0].venues) for (const k of ['place_id', 'kind', 'note', 'detail']) assert.ok(k in v, k);
});

test('a plain batched code fetches its batches too', async () => {
  const urls = mockSts({ UGRC210: UGRC, 'UGRC210-Batch-2,UGRC210-Batch-1': BATCHES, 'UGRC210-Batch-1,UGRC210-Batch-2': BATCHES });
  const { status, body } = await call({ codes: 'UGRC210' });
  assert.equal(status, 200);
  assert.equal(urls.length, 2);
  assert.deepEqual(body.papers.map((p) => [p.course, p.code]).sort(), [
    ['UGRC210', 'UGRC210'],
    ['UGRC210', 'UGRC210-Batch-1'],
    ['UGRC210', 'UGRC210-Batch-2'],
  ]);
  const jqb = body.papers.find((p) => p.code === 'UGRC210-Batch-1').venues[0];
  assert.equal(jqb.place_id, 'jqb');
  assert.equal(jqb.detail, 'First floor');
  const caf = body.papers.find((p) => p.code === 'UGRC210').venues[0];
  assert.deepEqual([caf.from, caf.to, caf.place_id], [null, null, 'central-cafeteria']);
});

test('codes STS does not know come back in not_found, not as an error', async () => {
  const urls = mockSts({ 'ZZZZ999,DCIT204': UNKNOWN });
  const { status, body } = await call({ codes: 'ZZZZ999,DCIT204' });
  assert.equal(status, 200);
  assert.equal(urls.length, 1);
  assert.deepEqual(body.not_found, ['ZZZZ999']);
  assert.deepEqual(body.papers.map((p) => p.code), ['DCIT204']);
});

// A real STS page with its result rows replaced.
const withRows = (rows) => ONE.replace(/(<tbody[^>]*>)[\s\S]*?(<\/tbody>)/i, `$1${rows}$2`);
const DCIT204_ROW = ONE.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i)[1];

test('two sittings of one course (same code, another date) are both kept', async () => {
  const resit = DCIT204_ROW.replace('August 31, 2026', 'September 28, 2026').replace('7:30 am', '3:00 pm');
  mockSts({ DCIT204: withRows(DCIT204_ROW + resit + DCIT204_ROW) });
  const { status, body } = await call({ codes: 'DCIT204' });
  assert.equal(status, 200);
  assert.deepEqual(body.papers.map((p) => [p.course, p.code, p.date, p.time]), [
    ['DCIT204', 'DCIT204', '2026-08-31', '07:30'],
    ['DCIT204', 'DCIT204', '2026-09-28', '15:00'],
  ]);
  assert.equal(body.papers[1].venues[0].place_id, 'university-of-ghana-computing-systems-ugcs');
});

test('a code whose batches are all unreachable is in unreachable, not not_found', async () => {
  // DCIT206 is only on STS as "DCIT216/DCIT206-Batch 1" and "… Batch 2", which STS cannot serve.
  const urls = mockSts({ DCIT206: withRows('') });
  const { status, body } = await call({ codes: 'DCIT206' });
  assert.equal(status, 200);
  assert.equal(urls.length, 1);
  assert.deepEqual(body.papers, []);
  assert.deepEqual(body.not_found, []);
  assert.deepEqual(body.unreachable, ['DCIT216/DCIT206-Batch 1', 'DCIT216/DCIT206-Batch 2']);
});

test('bad input is a 400 and STS is not called', async () => {
  globalThis.fetch = async () => { throw new Error('should not fetch'); };
  for (const codes of [undefined, '', 'DCIT20', 'DCIT204,<script>', Array.from({ length: 13 }, (_, i) => `DCIT${200 + i}`).join(',')]) {
    const { status, body } = await call({ codes });
    assert.equal(status, 400, String(codes));
    assert.equal(body.error.code, 'bad_input');
  }
  const { status, headers } = await call({ codes: 'DCIT204' }, 'POST');
  assert.equal(status, 405);
  assert.equal(headers.Allow, 'GET');
});

test('an STS timeout is a 502 sts_unavailable', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = (url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  const pending = call({ codes: 'DCIT204' });
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(8000);
  const { status, headers, body } = await pending;
  assert.equal(status, 502);
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(body.error.code, 'sts_unavailable');
  assert.match(body.error.message, /8 s/);
});

test('an STS error status or unreadable page is a 502 sts_unavailable', async () => {
  globalThis.fetch = async () => new Response('down', { status: 503 });
  let r = await call({ codes: 'DCIT204' });
  assert.equal(r.status, 502);
  assert.equal(r.body.error.code, 'sts_unavailable');

  globalThis.fetch = async () => new Response('<html>maintenance</html>', { status: 200 });
  r = await call({ codes: 'DCIT204' });
  assert.equal(r.status, 502);

  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  r = await call({ codes: 'DCIT204' });
  assert.equal(r.status, 502);
});

test('the request never carries an index number', async () => {
  const urls = mockSts({ DCIT204: ONE });
  await call({ codes: 'DCIT204', index: '10980665' });
  assert.equal(urls.length, 1);
  assert.doesNotMatch(urls[0], /10980665|index/);
});
