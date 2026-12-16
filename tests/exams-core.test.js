import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pickVenue, chosenVenue, sortPapers, nextPaper, mergeRefresh, editPaper, manualPaper, fromApi,
  loadStore, saveStore, emptyStore, parseCodes, examsUrl, cleanIndex,
  fmtDate, fmtTime, relDay, isPast, STORE_KEY, STORE_VERSION, sittingFor, isFolded,
  fromRead, addRead, confirmRead, unchecked, paperHeading,
} from '../src/exams-core.js';

const V = (name, from, to, extra = {}) => ({ name, from, to, place_id: 'p', kind: 'place', note: null, detail: null, ...extra });
const DCIT204 = [
  V('UGCS Lab 3 - Main', '22396343', '22410205'),
  V('Akuafo Hall Lab', '10980665', '22273207'),
  V('School of Nursing', '22410260', '22411474'),
];

// ---------------------------------------------------------------- pickVenue

test('pickVenue: an index inside a range picks that venue', () => {
  assert.equal(pickVenue(DCIT204, '22400000').name, 'UGCS Lab 3 - Main');
  assert.equal(pickVenue(DCIT204, '10999999').name, 'Akuafo Hall Lab');
});

test('pickVenue: both ends of a range count', () => {
  assert.equal(pickVenue(DCIT204, '22396343').name, 'UGCS Lab 3 - Main');
  assert.equal(pickVenue(DCIT204, '22410205').name, 'UGCS Lab 3 - Main');
  assert.equal(pickVenue(DCIT204, '22410260').name, 'School of Nursing');
  assert.equal(pickVenue(DCIT204, '22411474').name, 'School of Nursing');
});

test('pickVenue: compares as numbers, not text', () => {
  // As text "9000000" > "22273207"; as numbers it is below the range.
  assert.equal(pickVenue([V('A', '1000000', '9999999'), V('B', '10000000', '99999999')], '9000000').name, 'A');
});

test('pickVenue: outside every range gives null', () => {
  assert.equal(pickVenue(DCIT204, '22410230'), null); // between two ranges
  assert.equal(pickVenue(DCIT204, '99999999'), null);
});

test('pickVenue: a single venue is the answer, index or not', () => {
  const one = [V('CENTRAL CAFETERIA', null, null)];
  assert.equal(pickVenue(one, '').name, 'CENTRAL CAFETERIA');
  assert.equal(pickVenue(one, '12345678').name, 'CENTRAL CAFETERIA');
});

test('pickVenue: no index (or not an index) gives null; no venues gives null', () => {
  assert.equal(pickVenue(DCIT204, ''), null);
  assert.equal(pickVenue(DCIT204, undefined), null);
  assert.equal(pickVenue(DCIT204, 'abc'), null);
  assert.equal(pickVenue([], '22400000'), null);
  assert.equal(pickVenue(DCIT204.map((v) => ({ ...v, from: null, to: null })), '22400000'), null);
});

test('chosenVenue: a map venue beats the student\'s pick, which beats the index', () => {
  const paper = { ...fromApi({ code: 'DCIT204', venues: DCIT204 }) };
  assert.deepEqual(chosenVenue(paper, '22400000'), { venue: DCIT204[0], how: 'index' });
  assert.deepEqual(chosenVenue({ ...paper, pick: 'School of Nursing' }, '22400000'), { venue: DCIT204[2], how: 'picked' });
  const mapped = { place_id: 'jqb', name: 'JQB', note: null, detail: null };
  assert.equal(chosenVenue({ ...paper, pick: 'School of Nursing', venue: mapped }, '22400000').how, 'edited');
  assert.deepEqual(chosenVenue(paper, ''), { venue: null, how: null });
});

// ---------------------------------------------------------------- sortPapers

const NOW = Date.UTC(2026, 8, 10, 12, 0); // Thu 10 Sep 2026, 12:00 Ghana time
const P = (code, date, time) => ({ code, date, time });

test('sortPapers: upcoming soonest first, then undated, then past (latest first)', () => {
  const papers = [
    P('PAST-OLD', '2026-08-31', '07:30'),
    P('LATER', '2026-09-22', '11:30'),
    P('NODATE', null, null),
    P('SOON', '2026-09-16', '07:30'),
    P('PAST-NEW', '2026-09-09', '15:00'),
    P('SOON-PM', '2026-09-16', '11:30'),
  ];
  assert.deepEqual(sortPapers(papers, NOW).map((p) => p.code), ['SOON', 'SOON-PM', 'LATER', 'NODATE', 'PAST-NEW', 'PAST-OLD']);
});

test('sortPapers: a paper that started under 3 hours ago is still upcoming', () => {
  assert.equal(isPast(P('A', '2026-09-10', '10:00'), NOW), false);
  assert.equal(isPast(P('B', '2026-09-10', '08:30'), NOW), true);
  assert.deepEqual(sortPapers([P('B', '2026-09-10', '08:30'), P('A', '2026-09-10', '10:00')], NOW).map((p) => p.code), ['A', 'B']);
});

test('sortPapers does not change the list it is given', () => {
  const list = [P('B', '2026-09-22', '07:30'), P('A', '2026-09-16', '07:30')];
  sortPapers(list, NOW);
  assert.equal(list[0].code, 'B');
});

test('nextPaper: the soonest upcoming paper that is not deleted', () => {
  const list = [
    { ...P('PAST', '2026-09-01', '07:30') },
    { ...P('GONE', '2026-09-11', '07:30'), deleted: true },
    { ...P('NEXT', '2026-09-12', '07:30') },
  ];
  assert.equal(nextPaper(list, NOW).code, 'NEXT');
  assert.equal(nextPaper([list[0]], NOW), null);
});

// ---------------------------------------------------------------- mergeRefresh

const api = (code, date, time, venues = DCIT204, title = 'TITLE') => ({ course: code.split('-')[0], code, title, date, time, venues });

test('mergeRefresh: an edited field keeps the student\'s value; the rest follows STS', () => {
  const saved = [editPaper(fromApi(api('DCIT204', '2026-08-31', '07:30')), { time: '08:00' })];
  const fresh = [api('DCIT204', '2026-09-01', '07:30', DCIT204.slice(0, 2), 'NEW TITLE')];
  const [p] = mergeRefresh(saved, fresh);
  assert.equal(p.id, saved[0].id);
  assert.equal(p.time, '08:00'); // edited
  assert.equal(p.date, '2026-09-01'); // not edited: STS's new date
  assert.equal(p.title, 'NEW TITLE');
  assert.equal(p.venues.length, 2);
  assert.deepEqual(p.edited, { time: true });
});

test('mergeRefresh: an edited venue, a room pick and a delete survive', () => {
  const jqb = { place_id: 'jqb', name: 'JQB', note: null, detail: 'First floor' };
  const a = editPaper(fromApi(api('DCIT204', '2026-08-31', '07:30')), { venue: jqb });
  const b = { ...fromApi(api('DCIT208', '2026-09-15', '10:30')), pick: 'Akuafo Hall Lab' };
  const c = { ...fromApi(api('UGRC210', '2026-09-22', '11:30')), deleted: true };
  const out = mergeRefresh([a, b, c], [api('DCIT204', '2026-08-31', '07:30'), api('DCIT208', '2026-09-15', '10:30'), api('UGRC210', '2026-09-22', '11:30')]);
  assert.deepEqual(out[0].venue, jqb);
  assert.equal(out[0].edited.venue, true);
  assert.equal(out[1].pick, 'Akuafo Hall Lab');
  assert.equal(out[2].deleted, true);
});

test('mergeRefresh: a pick of a room STS no longer lists is dropped', () => {
  const b = { ...fromApi(api('DCIT208', '2026-09-15', '10:30')), pick: 'School of Nursing' };
  const [p] = mergeRefresh([b], [api('DCIT208', '2026-09-15', '10:30', DCIT204.slice(0, 2))]);
  assert.equal(p.pick, null);
});

test('mergeRefresh: a new paper is added', () => {
  const saved = [fromApi(api('DCIT204', '2026-08-31', '07:30'))];
  const out = mergeRefresh(saved, [api('DCIT204', '2026-08-31', '07:30'), api('UGRC210-Batch-1', '2026-09-16', '07:30')]);
  assert.deepEqual(out.map((p) => p.code), ['DCIT204', 'UGRC210-Batch-1']);
  assert.equal(out[1].manual, false);
  assert.deepEqual(out[1].edited, {});
});

test('mergeRefresh: a paper STS dropped goes, unless it was added by hand', () => {
  const hand = manualPaper({ code: 'ZZZZ999', title: 'Mine', date: '2026-09-20', time: '09:00' });
  const saved = [fromApi(api('DCIT204', '2026-08-31', '07:30')), fromApi(api('DCIT208', '2026-09-15', '10:30')), hand];
  const out = mergeRefresh(saved, [api('DCIT204', '2026-08-31', '07:30')]);
  assert.deepEqual(out.map((p) => p.code), ['DCIT204', 'ZZZZ999']);
  assert.equal(out[1], hand);
});

test('mergeRefresh: two sittings of one course each keep their own edits', () => {
  const first = editPaper(fromApi(api('DCIT204', '2026-08-31', '07:30')), { time: '08:00' });
  const resit = fromApi(api('DCIT204', '2026-09-28', '15:00'));
  const out = mergeRefresh([resit, first], [api('DCIT204', '2026-08-31', '07:30'), api('DCIT204', '2026-09-28', '15:00')]);
  assert.deepEqual(out.map((p) => [p.id, p.time]), [[first.id, '08:00'], [resit.id, '15:00']]);
});

test('editPaper marks only fields that changed', () => {
  const p = fromApi(api('DCIT204', '2026-08-31', '07:30'));
  assert.deepEqual(editPaper(p, { date: '2026-08-31', time: '07:30' }).edited, {});
  const e = editPaper(p, { date: '2026-09-01', time: '07:30' });
  assert.deepEqual(e.edited, { date: true });
  assert.equal(p.date, '2026-08-31'); // the original is not changed
});

// ---------------------------------------------------------------- storage

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, data };
}

test('storage: broken JSON gives an empty list', () => {
  assert.deepEqual(loadStore(memoryStorage({ [STORE_KEY]: '{not json' })), emptyStore());
});

test('storage: nothing saved, old version, wrong shape or storage off gives an empty list', () => {
  assert.deepEqual(loadStore(memoryStorage()), emptyStore());
  assert.deepEqual(loadStore(memoryStorage({ [STORE_KEY]: JSON.stringify({ v: 0, papers: [{ id: 'x', code: 'A' }] }) })), emptyStore());
  assert.deepEqual(loadStore(memoryStorage({ [STORE_KEY]: '[1,2,3]' })), emptyStore());
  assert.deepEqual(loadStore({ getItem() { throw new Error('SecurityError'); } }), emptyStore());
  assert.deepEqual(loadStore(undefined), emptyStore());
});

test('storage: a saved list loads back the same', () => {
  const s = memoryStorage();
  const store = {
    ...emptyStore(),
    codes: ['DCIT204'],
    index: '22400000',
    papers: [editPaper(fromApi(api('DCIT204', '2026-08-31', '07:30')), { time: '08:00' }), manualPaper({ code: 'ZZZZ999' })],
    issues: { not_found: ['ZZZZ999'], unreachable: [] },
    fetchedAt: '2026-12-16T08:00:00.000Z',
  };
  assert.equal(saveStore(s, store), true);
  assert.equal(JSON.parse(s.data[STORE_KEY]).v, STORE_VERSION);
  assert.deepEqual(loadStore(s), store);
});

test('storage: bad papers are dropped, bad fields cleaned', () => {
  const raw = {
    v: STORE_VERSION,
    codes: ['DCIT204', 5],
    index: 'not a number',
    papers: [null, { code: 'NOID' }, { id: 'a', code: 'DCIT204', date: 'soon', time: '7.30', venues: [{ name: 'X', from: 1 }, 'bad'], edited: { time: true, hacked: true } }],
  };
  const out = loadStore(memoryStorage({ [STORE_KEY]: JSON.stringify(raw) }));
  assert.deepEqual(out.codes, ['DCIT204']);
  assert.equal(out.index, '');
  assert.equal(out.papers.length, 1);
  const [p] = out.papers;
  assert.equal(p.date, null);
  assert.equal(p.time, null);
  assert.deepEqual(p.venues, [{ name: 'X', from: null, to: null, place_id: null, kind: null, note: null, detail: null }]);
  assert.deepEqual(p.edited, { time: true });
});

test('storage: a full or blocked store reports false instead of throwing', () => {
  assert.equal(saveStore({ setItem() { throw new Error('QuotaExceededError'); } }, emptyStore()), false);
  assert.equal(saveStore(undefined, emptyStore()), false);
});

// ---------------------------------------------------------------- codes, URL, formatting

test('parseCodes: comma or space separated, de-duplicated, at most 12', () => {
  assert.deepEqual(parseCodes('dcit204, UGRC210 dcit204;ugrc210-batch-1'), { codes: ['DCIT204', 'UGRC210', 'UGRC210-BATCH-1'], bad: [], tooMany: false });
  assert.deepEqual(parseCodes('DCIT204 hello 12'), { codes: ['DCIT204'], bad: ['HELLO', '12'], tooMany: false });
  const many = parseCodes(Array.from({ length: 13 }, (_, i) => `DCIT${200 + i}`).join(' '));
  assert.equal(many.codes.length, 12);
  assert.equal(many.tooMany, true);
});

test('the request carries course codes only, never the index number', () => {
  assert.equal(examsUrl(['DCIT204', 'UGRC210']), '/api/exams?codes=DCIT204,UGRC210');
  assert.doesNotMatch(examsUrl(['DCIT204']), /index/);
});

test('cleanIndex keeps digits of a plausible index number', () => {
  assert.equal(cleanIndex(' 1098 0665 '), '10980665');
  assert.equal(cleanIndex('123'), '');
  assert.equal(cleanIndex(''), '');
});

test('dates and times read the way students say them', () => {
  assert.equal(fmtDate('2027-01-23'), 'Sat 23 Jan');
  assert.equal(fmtDate('2026-08-31'), 'Mon 31 Aug');
  assert.equal(fmtDate(null), '');
  assert.equal(fmtTime('07:30'), '7:30 am');
  assert.equal(fmtTime('15:00'), '3:00 pm');
  assert.equal(fmtTime('12:00'), '12:00 pm');
  assert.equal(fmtTime('00:15'), '12:15 am');
  assert.equal(relDay('2026-09-10', NOW), 'today');
  assert.equal(relDay('2026-09-11', NOW), 'tomorrow');
  assert.equal(relDay('2026-09-13', NOW), 'in 3 days');
  assert.equal(relDay('2026-09-09', NOW), 'yesterday');
  assert.equal(relDay('2026-09-05', NOW), '5 days ago');
});

// ---------------------------------------------------------------- sittings (batches and resits)

test('pickVenue: a lone venue whose range leaves the index out is another batch\'s room', () => {
  const lone = [V("N' BLOCK / K. FOLSON BLDG.", '22394650', '22416632')];
  assert.equal(pickVenue(lone, '22300000'), null);
  assert.equal(pickVenue(lone, '22400000').name, "N' BLOCK / K. FOLSON BLDG.");
  assert.equal(pickVenue(lone, '').name, "N' BLOCK / K. FOLSON BLDG."); // no index: unchanged
});

// UGRC210 as STS returned it (2026-12-16): two batches and a supplementary resit.
const UGRC210 = [
  api('UGRC210', '2026-09-22', '11:30', [V('CENTRAL CAFETERIA', null, null)], 'ACADEMIC WRITING II (SUPPLEMENTARY)'),
  api('UGRC210-Batch-2', '2026-09-16', '11:30', [V("N' BLOCK / K. FOLSON BLDG.", '22394650', '22416632')], 'ACADEMIC WRITING II - MAIN CAMPUS ONLY - BATCH 2'),
  api('UGRC210-Batch-1', '2026-09-16', '07:30', [
    V('JONES QUARTEY BLDG. (FIRST FLOOR)', '22272513', '22379532'),
    V('LARWAY/ ORACCA TETTEH BLDG.', '22379594', '22391845'),
    V('FCOS/ HOME SCIENCE ANNEX', '10618053', '22272375'),
    V('SCHOOL OF AGRIC LT3', '22391849', '22394561'),
  ], 'ACADEMIC WRITING II - MAIN CAMPUS ONLY - BATCH 1'),
].map(fromApi);
const by = (list, code) => list.find((p) => p.code === code);

test('sittingFor: UGRC210 with an index in Batch-2\'s range', () => {
  const index = '22400000';
  assert.equal(sittingFor(by(UGRC210, 'UGRC210-Batch-2'), index), 'mine');
  assert.equal(sittingFor(by(UGRC210, 'UGRC210-Batch-1'), index), 'not_mine');
  assert.equal(sittingFor(by(UGRC210, 'UGRC210'), index), 'resit');
  assert.equal(chosenVenue(by(UGRC210, 'UGRC210-Batch-2'), index).venue.name, "N' BLOCK / K. FOLSON BLDG.");
  assert.equal(chosenVenue(by(UGRC210, 'UGRC210-Batch-1'), index).venue, null);
});

test('sittingFor: and with an index in Batch-1\'s range, Batch-2 is not theirs', () => {
  const index = '22300000';
  assert.equal(sittingFor(by(UGRC210, 'UGRC210-Batch-1'), index), 'mine');
  assert.equal(sittingFor(by(UGRC210, 'UGRC210-Batch-2'), index), 'not_mine');
  assert.equal(chosenVenue(by(UGRC210, 'UGRC210-Batch-2'), index).venue, null); // never routed to Batch-2's room
});

test('sittingFor: no index or missing ranges is unknown; the resit is still a resit', () => {
  for (const p of UGRC210.slice(1)) assert.equal(sittingFor(p, ''), 'unknown');
  assert.equal(sittingFor(by(UGRC210, 'UGRC210'), ''), 'resit');
  const noRanges = fromApi(api('DCIT204', '2026-08-31', '07:30', [V('A', null, null), V('B', '1', '2')]));
  assert.equal(sittingFor(noRanges, '22400000'), 'unknown');
});

test('sittingFor: "This is mine", a room pick, a set venue or a paper added by hand is mine', () => {
  const b1 = by(UGRC210, 'UGRC210-Batch-1');
  assert.equal(sittingFor({ ...b1, mine: true }, '22400000'), 'mine');
  assert.equal(sittingFor({ ...b1, pick: 'SCHOOL OF AGRIC LT3' }, '22400000'), 'mine');
  assert.equal(sittingFor({ ...by(UGRC210, 'UGRC210'), mine: true }, '22400000'), 'mine');
  assert.equal(sittingFor(manualPaper({ code: 'UGRC210', title: 'SUPPLEMENTARY' }), '22400000'), 'mine');
  // Marked as theirs, a lone room outside the range is still shown for it.
  assert.equal(chosenVenue({ ...by(UGRC210, 'UGRC210-Batch-2'), mine: true }, '22300000').venue.name, "N' BLOCK / K. FOLSON BLDG.");
});

test('nextPaper skips folded papers (another batch, a resit)', () => {
  const now = Date.UTC(2026, 8, 1); // 1 Sep 2026, before all three
  // Batch-1 at 07:30 is the soonest, but an index in Batch-2's range makes it not theirs.
  assert.equal(nextPaper(UGRC210, now, '22400000').code, 'UGRC210-Batch-2');
  assert.equal(nextPaper(UGRC210, now, '22300000').code, 'UGRC210-Batch-1');
  assert.ok(isFolded(by(UGRC210, 'UGRC210'), '22400000'));
  // Only a resit left: no next paper.
  assert.equal(nextPaper([by(UGRC210, 'UGRC210')], now, '22400000'), null);
  // Without an index number both batches count.
  assert.equal(nextPaper(UGRC210, now, '').code, 'UGRC210-Batch-1');
});

test('"This is mine" survives a refresh and a reload', () => {
  const saved = UGRC210.map((p) => (p.code === 'UGRC210' ? { ...p, mine: true } : p));
  const out = mergeRefresh(saved, [UGRC210[0], UGRC210[1], UGRC210[2]].map((p) => api(p.code, p.date, p.time, p.venues, p.title)));
  assert.equal(by(out, 'UGRC210').mine, true);
  assert.equal(by(out, 'UGRC210-Batch-1').mine, false);
  assert.equal(sittingFor(by(out, 'UGRC210'), '22400000'), 'mine');
  const s = memoryStorage();
  saveStore(s, { ...emptyStore(), papers: out });
  assert.equal(by(loadStore(s).papers, 'UGRC210').mine, true);
});

// ---------------------------------------------------------------- read papers (paste / upload)

const read = (code, date, time, venues = [], title = '') => ({ course: code.slice(0, 7), code, title, date, time, venues });

test('storage: data saved before `from` migrates: manual -> hand, else sts', () => {
  const old = {
    v: STORE_VERSION, codes: ['DCIT204'], index: '', fetchedAt: null, issues: { not_found: [], unreachable: [] },
    papers: [
      { id: 's1', course: 'DCIT204', code: 'DCIT204', title: '', date: '2026-08-31', time: '07:30', venues: [], src: { date: '2026-08-31', time: '07:30' }, manual: false, edited: {} },
      { id: 'm1', course: 'MATH101', code: 'MATH101', title: '', date: '2026-09-01', time: '09:00', venues: [], src: null, manual: true, edited: {} },
    ],
  };
  const { papers } = loadStore(memoryStorage({ [STORE_KEY]: JSON.stringify(old) }));
  assert.deepEqual(papers.map((p) => [p.id, p.from, p.manual, p.checked]), [['s1', 'sts', false, true], ['m1', 'hand', true, true]]);
  // A saved read paper keeps its `from` and whether it was checked.
  const r = { ...fromRead(read('UGBS104-Main Campus batch 1', '2026-09-02', '15:00')), id: 'r1' };
  const back = loadStore(memoryStorage({ [STORE_KEY]: JSON.stringify({ ...old, papers: [r, { ...r, id: 'r2', checked: true }, { ...r, id: 'x', from: 'elsewhere' }] }) })).papers;
  assert.deepEqual(back.map((p) => [p.from, p.checked, p.manual]), [['read', false, false], ['read', true, false], ['sts', true, false]]);
});

test('new papers carry where they came from', () => {
  assert.equal(fromApi(read('DCIT204', '2026-08-31', '07:30')).from, 'sts');
  assert.equal(manualPaper({ code: 'math101' }).from, 'hand');
  const r = fromRead(read('UGBS104-Main Campus batch 1', '2026-09-02', '15:00'));
  assert.deepEqual([r.from, r.checked, r.manual, r.src.date, r.src.time], ['read', false, false, '2026-09-02', '15:00']);
});

test('addRead skips a sitting already saved; confirmRead clears the banner', () => {
  const sts = fromApi(read('DCIT204', '2026-08-31', '07:30'));
  let papers = addRead([sts], [read('DCIT204', '2026-08-31', '07:30'), read('UGBS104-Main Campus batch 1', '2026-09-02', '15:00')]);
  assert.deepEqual(papers.map((p) => p.from), ['sts', 'read']);
  assert.equal(unchecked(papers).length, 1);
  papers = confirmRead(papers);
  assert.equal(unchecked(papers).length, 0);
  assert.equal(papers[0], sts, 'STS papers are left alone');
});

test('refresh keeps a read paper STS does not list', () => {
  const sts = fromApi(read('DCIT204', '2026-08-31', '07:30'));
  const r = fromRead(read('UGBS104-Main Campus batch 1', '2026-09-02', '15:00', [V('Great Hall', '1', '9')]));
  const hand = manualPaper({ code: 'MATH101', date: '2026-09-03', time: '09:00' });
  const out = mergeRefresh([sts, r, hand], [read('DCIT204', '2026-08-31', '07:30'), read('UGBS104', '2026-09-02', '15:00')]);
  assert.deepEqual(out.map((p) => [p.code, p.from]), [['DCIT204', 'sts'], ['UGBS104', 'sts'], ['UGBS104-Main Campus batch 1', 'read'], ['MATH101', 'hand']]);
  assert.equal(out[2], r, 'kept as it was');
  assert.equal(out[0].id, sts.id);
  // STS no longer listing anything: STS papers go, read and hand papers stay.
  assert.deepEqual(mergeRefresh([sts, r, hand], []).map((p) => p.from), ['read', 'hand']);
});

test('refresh replaces a read paper STS lists with the same code, date and time', () => {
  let r = fromRead(read('DCIT208', '2026-09-04', '12:00', [V('JQB 09', null, null)]));
  r = editPaper({ ...r, mine: true, pick: 'Great Hall' }, { title: 'My title' });
  const fresh = read('DCIT208', '2026-09-04', '12:00', [V('Great Hall', '1', '9'), V('JQB 09', '10', '20')], 'STS TITLE');
  const out = mergeRefresh([r], [fresh]);
  assert.equal(out.length, 1);
  const [p] = out;
  assert.deepEqual([p.id, p.from, p.checked, p.title, p.mine, p.pick], [r.id, 'sts', true, 'My title', true, 'Great Hall']);
  assert.equal(p.venues.length, 2);
  // Same code, another time: not the same sitting, so the read paper stays beside STS's.
  const moved = mergeRefresh([r], [{ ...fresh, time: '15:00' }]);
  assert.deepEqual(moved.map((x) => [x.from, x.time]), [['sts', '15:00'], ['read', '12:00']]);
});

test('a paper with no title shows its code once', () => {
  const hand = manualPaper({ code: 'DCIT204', date: '2027-01-23', time: '07:30' });
  assert.deepEqual(paperHeading(hand), { code: null, title: 'DCIT204' });
  assert.deepEqual(paperHeading({ ...hand, title: '   ' }), { code: null, title: 'DCIT204' });
  assert.deepEqual(paperHeading({ ...hand, title: 'DATA STRUCTURES' }), { code: 'DCIT204', title: 'Data Structures' });
});
