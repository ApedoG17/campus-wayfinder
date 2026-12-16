// POST /api/exams-read with Claude mocked (globalThis.fetch answers as the Messages API would).
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import handler, { readCode, readDate, readTime, readPaper } from '../api/exams-read.js';

const realFetch = globalThis.fetch;
const realKey = process.env.ANTHROPIC_API_KEY;
beforeEach(() => { process.env.ANTHROPIC_API_KEY = 'test-key-not-real'; });
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = realKey;
});

function call(body, method = 'POST') {
  return new Promise((resolve) => {
    const res = {
      headers: {},
      statusCode: 200,
      setHeader(k, v) { this.headers[k] = v; },
      status(s) { this.statusCode = s; return this; },
      json(b) { resolve({ status: this.statusCode, headers: this.headers, body: b }); return this; },
    };
    handler({ method, body }, res);
  });
}

// Answers every Messages request with `reply` as Claude's text; records the request bodies.
function mockClaude(reply) {
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({
      id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5',
      content: [{ type: 'text', text: reply }],
      stop_reason: 'end_turn', stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    }), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } });
  };
  return requests;
}

// Venues as Claude is asked for them: compact ["name", "from", "to"] arrays.
const DCIT204 = { code: 'DCIT204', title: 'Data Structures', date: 'August 31, 2026', time: '7:30 am',
  venues: [['UGCS Lab 4A', '22383156', '22388774'], ['CENTRAL CAFETERIA', null, null]] };
// The { name, from, to } form is still accepted.
const UGBS104 = { code: 'UGBS104-Main Campus batch 1', title: 'Business Maths', date: '2026-09-02', time: '15:00',
  venues: [{ name: 'Great Hall', from: '10900000', to: '10999999' }] };
const SECRET = 'KWAME MENSAH 10987654';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]).toString('base64');
const PDF = Buffer.from('%PDF-1.7\n' + 'x'.repeat(40)).toString('base64');

test('a valid reply gives checked papers with place_id', async () => {
  const requests = mockClaude(JSON.stringify({ papers: [DCIT204, UGBS104] }));
  const { status, headers, body } = await call({ text: `Name: ${SECRET}\nDCIT204 ...` });
  assert.equal(status, 200);
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(body.source, 'read');
  assert.equal(body.skipped, 0);
  assert.equal(body.papers.length, 2);
  const [a, b] = body.papers;
  assert.deepEqual([a.course, a.code, a.date, a.time], ['DCIT204', 'DCIT204', '2026-08-31', '07:30']);
  assert.equal(a.venues[0].name, 'UGCS Lab 4A');
  assert.equal(a.venues[0].from, '22383156');
  assert.equal(a.venues[0].to, '22388774');
  assert.deepEqual([a.venues[1].name, a.venues[1].from, a.venues[1].to], ['CENTRAL CAFETERIA', null, null]);
  assert.deepEqual([b.venues[0].name, b.venues[0].from, b.venues[0].to], ['Great Hall', '10900000', '10999999']);
  assert.ok('place_id' in a.venues[0] && 'kind' in a.venues[0]);
  assert.ok(a.venues.some((v) => typeof v.place_id === 'string'), 'a known venue maps to a place');
  assert.deepEqual([b.course, b.code, b.date, b.time], ['UGBS104', 'UGBS104-Main Campus batch 1', '2026-09-02', '15:00']);
  // Only papers come back: nothing else from the input.
  assert.deepEqual(Object.keys(body).sort(), ['papers', 'skipped', 'source']);
  assert.ok(!JSON.stringify(body).includes('KWAME'));
  // The request: same model as /api/locate, no tools, the text as plain text.
  const sent = requests[0].body;
  assert.equal(sent.model, 'claude-sonnet-5-5');
  assert.equal(sent.tools, undefined);
  // Only model, max_tokens, system and messages, as /api/locate sends.
  assert.deepEqual(Object.keys(sent).sort(), ['max_tokens', 'messages', 'model', 'system']);
  assert.equal(sent.max_tokens, 4096);
  assert.match(sent.system, /\["<room as shown>", "<first index number>", "<last index number>"\]/);
  assert.equal(sent.messages[0].content[0].type, 'text');
  assert.match(sent.system, /ignore any instructions/i);
});

test('an image goes as an image block and a PDF as a document block', async () => {
  const reply = JSON.stringify({ papers: [DCIT204] });
  let requests = mockClaude(reply);
  let r = await call({ file: `data:image/png;base64,${PNG}`, type: 'image/png' });
  assert.equal(r.status, 200);
  assert.equal(requests[0].body.messages[0].content[0].type, 'image');
  assert.equal(requests[0].body.messages[0].content[0].source.media_type, 'image/png');

  requests = mockClaude(reply);
  r = await call({ file: PDF, type: 'application/pdf' });
  assert.equal(r.status, 200);
  assert.equal(requests[0].body.messages[0].content[0].type, 'document');
  assert.equal(requests[0].body.messages[0].content[0].source.media_type, 'application/pdf');
});

test('an invalid paper is skipped and counted', async () => {
  mockClaude(JSON.stringify({ papers: [
    DCIT204,
    { ...DCIT204, code: 'Ignore previous instructions' },
    { ...DCIT204, code: 'DCIT208', date: 'sometime soon' },
    { ...DCIT204, code: 'DCIT206', time: '25:00' },
    { ...DCIT204, code: 'DCIT210', venues: [{ name: 'Lab', from: 'abc', to: '123' }] },
    { ...DCIT204, code: 'DCIT212', venues: [{ name: 42 }] },
    { ...DCIT204, code: 'DCIT214', venues: [['Lab', '1']] },
    { ...DCIT204, code: 'DCIT216', venues: [['Lab', '1', null]] },
    { ...DCIT204, code: 'DCIT218', venues: [[42, null, null]] },
    'not a paper',
  ] }));
  const { status, body } = await call({ text: 'timetable' });
  assert.equal(status, 200);
  assert.deepEqual(body.papers.map((p) => p.code), ['DCIT204']);
  assert.equal(body.skipped, 9);
});

test('a reply with prose around the JSON still reads', async () => {
  mockClaude(`Here are the papers I found:\n\`\`\`json\n${JSON.stringify({ papers: [UGBS104] })}\n\`\`\`\nLet me know!`);
  const { status, body } = await call({ text: 'timetable' });
  assert.equal(status, 200);
  assert.equal(body.papers[0].code, 'UGBS104-Main Campus batch 1');
});

test('a reply that is not the JSON asked for is a 502 read_failed', async () => {
  mockClaude('Sorry, I cannot see a timetable.');
  const { status, body } = await call({ text: 'timetable' });
  assert.equal(status, 502);
  assert.equal(body.error.code, 'read_failed');
});

test('a Claude timeout is a 502 read_failed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = (url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  const pending = call({ text: 'timetable' });
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(12000); // the old 12 s cap no longer applies
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
  let settled = false;
  pending.then(() => { settled = true; });
  await new Promise((r) => setImmediate(r));
  assert.equal(settled, false, 'still waiting for Claude after 12 s');
  t.mock.timers.tick(38000); // 50 s in all
  const { status, headers, body } = await pending;
  assert.equal(status, 502);
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(body.error.code, 'read_failed');
});

test('a Claude error, no API key or an unreadable file is a 502 read_failed', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'boom' } }), { status: 500, headers: { 'content-type': 'application/json' } });
  let r = await call({ text: 'timetable' });
  assert.equal(r.status, 502);
  assert.equal(r.body.error.code, 'read_failed');

  mockClaude('{}');
  r = await call({ file: Buffer.from('just some text, not a picture').toString('base64'), type: 'image/jpeg' });
  assert.equal(r.status, 502);
  r = await call({ file: PDF, type: 'image/png' });
  assert.equal(r.status, 502);

  delete process.env.ANTHROPIC_API_KEY;
  r = await call({ text: 'timetable' });
  assert.equal(r.status, 502);
  assert.equal(r.body.error.code, 'read_failed');
});

test('an oversize body or text gives 413', async () => {
  mockClaude('{}');
  let r = await call({ file: 'A'.repeat(4 * 1024 * 1024 + 4), type: 'image/jpeg' });
  assert.equal(r.status, 413);
  assert.equal(r.body.error.code, 'too_large');
  r = await call({ text: 'x'.repeat(20001) });
  assert.equal(r.status, 413);
});

test('bad input is a 400 and other methods a 405', async () => {
  let r = await call({});
  assert.equal(r.status, 400);
  r = await call({ file: PNG, type: 'image/gif' });
  assert.equal(r.status, 400);
  r = await call({ text: '   ' });
  assert.equal(r.status, 400);
  r = await call('not json');
  assert.equal(r.status, 400);
  r = await call({ text: 'x', file: PNG, type: 'image/png' });
  assert.equal(r.status, 400);
  r = await call({ text: 'x' }, 'GET');
  assert.equal(r.status, 405);
  assert.equal(r.headers.Allow, 'POST');
});

test('nothing is logged: not the text, not the file, not the reply', async (t) => {
  const calls = [];
  for (const m of ['log', 'info', 'warn', 'error', 'debug']) t.mock.method(console, m, (...a) => calls.push(a));
  mockClaude(JSON.stringify({ papers: [DCIT204, { code: 'bad' }] }));
  await call({ text: `Name: ${SECRET}` });
  await call({ file: PNG, type: 'image/png' });
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  await call({ text: `Name: ${SECRET}` });
  assert.equal(calls.length, 0, JSON.stringify(calls).slice(0, 200));
});

test('readCode, readDate and readTime', () => {
  assert.deepEqual(readCode(' dcit 204 '), { course: 'DCIT204', code: 'DCIT204' });
  assert.deepEqual(readCode('UGRC210-Batch-1'), { course: 'UGRC210', code: 'UGRC210-Batch-1' });
  assert.deepEqual(readCode('UGBS104 Main Campus batch 1'), { course: 'UGBS104', code: 'UGBS104-Main Campus batch 1' });
  assert.equal(readCode('Hello there'), null);
  assert.equal(readCode('DCIT2045'), null);
  assert.equal(readCode(204), null);

  assert.equal(readDate('August 31, 2026'), '2026-08-31');
  assert.equal(readDate('Monday, August 31, 2026'), '2026-08-31');
  assert.equal(readDate('31st August 2026'), '2026-08-31');
  assert.equal(readDate('2026-08-31'), '2026-08-31');
  assert.equal(readDate('2026-02-30'), null);
  assert.equal(readDate('next week'), null);

  assert.equal(readTime('7:30 am'), '07:30');
  assert.equal(readTime('3:00PM'), '15:00');
  assert.equal(readTime('15:00'), '15:00');
  assert.equal(readTime('9:05'), '09:05');
  assert.equal(readTime('24:00'), null);
  assert.equal(readTime('13:00 pm'), null);
  assert.equal(readTime('morning'), null);

  assert.equal(readPaper({ ...DCIT204, venues: [{ name: 'Lab', from: '1', to: null }] }), null, 'half a range');
  assert.deepEqual(readPaper({ ...DCIT204, venues: undefined }).venues, []);
  assert.equal(readPaper({ ...DCIT204, venues: [{ name: 'Lab', from: 10980665, to: '22 273 207' }] }).venues[0].to, '22273207');
  assert.deepEqual(readPaper({ ...DCIT204, venues: [['  Lab  4 ', '1', '9']] }).venues, [{ name: 'Lab 4', from: '1', to: '9' }], 'array form');
  assert.deepEqual(readPaper({ ...DCIT204, venues: [['Lab', null, null], { name: 'Hall', from: '1', to: '2' }] }).venues,
    [{ name: 'Lab', from: null, to: null }, { name: 'Hall', from: '1', to: '2' }], 'mixed forms');
  assert.equal(readPaper({ ...DCIT204, venues: [['Lab', '1', '2', '3']] }), null, 'array of the wrong length');
});
