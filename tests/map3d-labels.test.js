import test from 'node:test';
import assert from 'node:assert/strict';
import { declutter, labelCandidates, uprightAngle, anchorBox, createLabelLayer } from '../src/map3d/labels.js';
import { ICONS } from '../src/map3d/icons.js';
import { makeProjector } from '../src/map3d/camera.js';

const VIEW = { top: 60, bottom: 200, width: 400, height: 800 };
const box = (id, priority, l, t, w = 50, h = 16) => ({ id, priority, l, t, r: l + w, b: t + h });

// ---------- declutter ----------

test('declutter: of two overlapping boxes only the higher priority is kept', () => {
  // Passed in the wrong order on purpose: priority wins over order.
  const got = declutter([box('road', 3, 100, 300), box('poi', 1, 120, 305)], VIEW);
  assert.deepEqual([...got], ['poi']);
});

test('declutter: equal priority keeps the first', () => {
  const got = declutter([box('a', 2, 100, 300), box('b', 2, 130, 302)], VIEW);
  assert.deepEqual([...got], ['a']);
});

test('declutter: boxes within the 6 px / 4 px margin count as overlapping', () => {
  assert.equal(declutter([box('a', 2, 100, 300), box('b', 2, 155, 300)], VIEW).size, 1); // 5 px gap in x
  assert.equal(declutter([box('a', 2, 100, 300), box('b', 2, 157, 300)], VIEW).size, 2); // 7 px gap in x
  assert.equal(declutter([box('a', 2, 100, 300), box('b', 2, 100, 319)], VIEW).size, 1); // 3 px gap in y
  assert.equal(declutter([box('a', 2, 100, 300), box('b', 2, 100, 321)], VIEW).size, 2); // 5 px gap in y
});

test('declutter: a box reaching into the top bar is rejected', () => {
  assert.equal(declutter([box('a', 0, 100, 50)], VIEW).size, 0);
  assert.equal(declutter([box('a', 0, 100, 60)], VIEW).size, 1);
});

test('declutter: a box inside the bottom band is rejected', () => {
  assert.equal(declutter([box('a', 0, 100, 620)], VIEW).size, 0); // b = 636 > 600
  assert.equal(declutter([box('a', 0, 100, 584)], VIEW).size, 1); // b = 600
});

test('declutter: off-screen boxes are rejected', () => {
  assert.equal(declutter([box('l', 1, -10, 300)], VIEW).size, 0);
  assert.equal(declutter([box('r', 1, 380, 300)], VIEW).size, 0);
});

// ---------- labelCandidates ----------

const origin = { lat: 5.65, lng: -0.187 };
const project = makeProjector(origin);
const M = 1 / 110540; // ~1 m of latitude

// A square footprint (metres, x east / z south) around a local point.
const square = (cx, cz, half) => [
  { x: cx - half, z: cz - half },
  { x: cx + half, z: cz - half },
  { x: cx + half, z: cz + half },
  { x: cx - half, z: cz + half },
];
const building = (name, cx, cz, half, h = 9) => ({
  outline: square(cx, cz, half),
  holes: [],
  h,
  centroid: { x: cx, z: cz },
  name,
});

const places = [
  { id: 'gcb', name: 'GCB Bank Legon Branch', aliases: ['GCB', 'Ghana Commercial Bank'], category: 'bank', lat: origin.lat, lng: origin.lng },
  { id: 'jqb', name: 'Jones Quartey Building', aliases: ['JQB'], category: 'lecture', lat: origin.lat + 200 * M, lng: origin.lng },
  { id: 'shop', name: 'Corner Kiosk', aliases: [], category: 'shop', lat: origin.lat - 300 * M, lng: origin.lng },
  { id: 'lect', name: 'N Block Lecture Theatre', aliases: ['A very long alias here'], category: 'lecture', description: 'Big theatre.', lat: origin.lat - 400 * M, lng: origin.lng },
];

const buildings = [
  building('Commerce House', 0, 0, 20), // contains the GCB place -> no building label
  building('Small Hut', 500, 0, 5, 4.5),
  building('Great Hall', 0, 500, 40, 12),
  building(null, 900, 900, 30),
];

const roads = [
  ['road', 'University Avenue', [0, 600, 100, 600]], // 100 m
  ['road', 'University Avenue', [0, 700, 300, 700]], // 300 m: the longest way
  ['path', null, [0, 0, 50, 50]],
  ['major', 'Okponglo Road', [1000, 0, 1000, 80]],
];

const run = (destId = null) => labelCandidates({ places, buildings, roads, project, destId });

test('labelCandidates: an icon-category place becomes a poi with its short alias and icon', () => {
  const c = run().find((x) => x.id === 'poi:gcb');
  assert.ok(c);
  assert.equal(c.kind, 'poi');
  assert.equal(c.priority, 1);
  assert.equal(c.text, 'GCB');
  assert.equal(c.icon, 'bank');
  assert.ok(Math.abs(c.x) < 1e-6 && Math.abs(c.z) < 1e-6);
});

test('labelCandidates: a place with a description but no icon category is a poi without icon', () => {
  const c = run().find((x) => x.id === 'poi:lect');
  assert.ok(c);
  assert.equal(c.text, 'N Block Lecture Theatre'); // alias longer than 16 -> name
  assert.equal(c.icon, undefined);
  assert.equal(run().find((x) => x.id === 'poi:shop'), undefined); // no icon, no description
});

test('labelCandidates: the destination place is kind dest with priority 0', () => {
  const cs = run('jqb');
  const c = cs.find((x) => x.kind === 'dest');
  assert.ok(c);
  assert.equal(c.id, 'dest:jqb');
  assert.equal(c.priority, 0);
  assert.equal(c.text, 'JQB');
  assert.equal(cs.filter((x) => x.kind === 'dest').length, 1);
  assert.equal(run().find((x) => x.kind === 'dest'), undefined);
});

test('labelCandidates: a named building containing a labelled place gets no label', () => {
  const names = run().filter((x) => x.kind === 'building').map((x) => x.text);
  assert.ok(!names.includes('Commerce House'));
  assert.deepEqual(names, ['Great Hall', 'Small Hut']); // bigger footprint first, unnamed skipped
  const hall = run().find((x) => x.text === 'Great Hall');
  assert.equal(hall.priority, 2);
  assert.equal(hall.x, 0);
  assert.equal(hall.z, 500);
  assert.ok(hall.y >= 12);
});

test('labelCandidates: a building whose hole holds the place still gets its label', () => {
  const ring = building('Courtyard Block', 0, 0, 30);
  ring.holes = [square(0, 0, 10)];
  const cs = labelCandidates({ places: [places[0]], buildings: [ring], roads: [], project, destId: null });
  assert.ok(cs.some((x) => x.text === 'Courtyard Block'));
});

test('labelCandidates: a road with two ways of the same name gives one candidate at the longest way', () => {
  const rs = run().filter((x) => x.kind === 'road');
  assert.deepEqual(rs.map((x) => x.text).sort(), ['Okponglo Road', 'University Avenue']);
  const ua = rs.find((x) => x.text === 'University Avenue');
  assert.equal(ua.priority, 3);
  assert.equal(ua.x, 150);
  assert.equal(ua.z, 700);
  assert.deepEqual(ua.roadDir, [{ x: 0, z: 700 }, { x: 300, z: 700 }]);
});

test('labelCandidates: candidates come sorted by priority with sizes for decluttering', () => {
  const cs = run('jqb');
  for (let i = 1; i < cs.length; i++) assert.ok(cs[i - 1].priority <= cs[i].priority);
  for (const c of cs) assert.ok(c.w > 0 && c.h > 0, c.id);
});

// ---------- screen helpers ----------

test('uprightAngle keeps road text upright', () => {
  assert.equal(uprightAngle(0, 0, 10, 0), 0);
  assert.equal(uprightAngle(10, 0, 0, 0), 0); // right-to-left flips to left-to-right
  assert.ok(Math.abs(uprightAngle(0, 0, 10, 10) - 45) < 1e-9);
  assert.ok(Math.abs(uprightAngle(10, 10, 0, 0) - 45) < 1e-9);
  const a = uprightAngle(0, 0, 0, 10);
  assert.ok(a >= -90 && a <= 90);
});

test('anchorBox: centred labels, the pin sits above its anchor, rotation widens the box', () => {
  assert.deepEqual(anchorBox('building', 100, 200, 40, 20, 0), { l: 80, t: 190, r: 120, b: 210 });
  assert.deepEqual(anchorBox('dest', 100, 200, 40, 30, 0), { l: 80, t: 170, r: 120, b: 200 });
  const r = anchorBox('road', 100, 200, 40, 10, 90);
  assert.ok(Math.abs(r.r - r.l - 10) < 1e-9 && Math.abs(r.b - r.t - 40) < 1e-9);
});

// ---------- icons ----------

test('ICONS covers the ten categories with a colour and a white single-path SVG', () => {
  const cats = ['bank', 'eatery', 'library', 'health', 'hall', 'transport', 'religious', 'sports', 'academic', 'admin'];
  assert.deepEqual(Object.keys(ICONS).sort(), [...cats].sort());
  for (const k of cats) {
    const { bg, svg } = ICONS[k];
    assert.match(bg, /^#[0-9A-F]{6}$/i, k);
    assert.match(svg, /^<svg [^>]*viewBox="0 0 24 24"/, k);
    assert.match(svg, /fill="#fff"/, k);
    assert.equal((svg.match(/<path /g) || []).length, 1, k);
    assert.doesNotMatch(svg, /<text/, k);
  }
});

test('labelCandidates: inherited object keys are not icon categories', () => {
  const cs = labelCandidates({
    places: [{ id: 'x', name: 'Odd', aliases: [], category: 'toString', lat: origin.lat, lng: origin.lng }],
    buildings: [],
    roads: [],
    project,
  });
  assert.equal(cs.length, 0);
});

// ---------- label layer (minimal stub DOM) ----------

// Just enough DOM for createLabelLayer. Element sizes come from `sizeOf`,
// which the test can change to simulate a web font arriving.
function stubDom(sizeOf) {
  let fontsReady;
  const doc = {
    head: { children: [], appendChild(el) { this.children.push(el); } },
    getElementById(id) { return this.head.children.find((e) => e.id === id) || null; },
    createElement() { return makeEl(doc); },
    fonts: { ready: new Promise((r) => { fontsReady = r; }) },
  };
  function makeEl(ownerDocument) {
    const el = {
      ownerDocument,
      children: [],
      parent: null,
      style: {},
      className: '',
      _text: '',
      innerHTML: '',
      setAttribute() {},
      get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); },
      set textContent(t) { this._text = t; this.children = []; },
      appendChild(c) { c.parent = this; this.children.push(c); return c; },
      append(...cs) { for (const c of cs) this.appendChild(c); },
      remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; },
      get offsetWidth() { return sizeOf(this).w; },
      get offsetHeight() { return sizeOf(this).h; },
    };
    return el;
  }
  const container = makeEl(doc);
  container.clientWidth = 400;
  container.clientHeight = 800;
  return { doc, container, fontsReady: () => fontsReady() };
}

// Identity matrices: world (x, y) in [-1, 1] maps straight to the screen.
const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const camera = { matrixWorldInverse: { elements: I4 }, projectionMatrix: { elements: I4 } };
const cand = (id, x, y) => ({ id, kind: 'building', priority: 2, text: id, x, y, z: 0, w: 40, h: 14 });

test('label layer: elements for ids that left the candidates are removed', () => {
  const { container } = stubDom(() => ({ w: 40, h: 14 }));
  const layer = createLabelLayer(container);
  const A = cand('A', -0.5, 0);
  const B = cand('B', 0.5, 0);
  layer.update(camera, [A, B], {}, { now: 0 });
  assert.equal(layer.element.children.length, 2);
  assert.equal(layer.element.children.filter((e) => e.style.visibility === 'visible').length, 2);
  layer.update(camera, [A], {}, { now: 10 });
  assert.deepEqual(layer.element.children.map((e) => e.textContent), ['A']);
});

test('label layer: sizes are measured once, and again after remeasure()', () => {
  let width = 40;
  let reads = 0;
  const { container } = stubDom(() => { reads++; return { w: width, h: 14 }; });
  const layer = createLabelLayer(container);
  // Two labels 160 px apart on screen: fit at 40 px wide, overlap at 200 px.
  const cs = [cand('A', -0.4, 0), cand('B', 0.4, 0)];
  layer.update(camera, cs, {}, { now: 0 });
  const visible = () => layer.element.children.filter((e) => e.style.visibility === 'visible').length;
  assert.equal(visible(), 2);
  const after = reads;
  width = 200; // the web font arrives: text is wider now
  layer.update(camera, cs, {}, { now: 1000, force: true });
  assert.equal(reads, after); // cached, not read again
  assert.equal(visible(), 2);
  layer.remeasure();
  layer.update(camera, cs, {}, { now: 1001 });
  assert.ok(reads > after);
  assert.equal(visible(), 1);
});

test('label layer: remeasures once the document fonts are ready', async () => {
  let width = 40;
  const { container, fontsReady } = stubDom(() => ({ w: width, h: 14 }));
  const layer = createLabelLayer(container);
  const cs = [cand('A', -0.4, 0), cand('B', 0.4, 0)];
  layer.update(camera, cs, {}, { now: 0 });
  width = 200;
  fontsReady();
  await new Promise((r) => setTimeout(r, 0));
  layer.update(camera, cs, {}, { now: 1 }); // not forced: remeasure must force the declutter
  assert.equal(layer.element.children.filter((e) => e.style.visibility === 'visible').length, 1);
});

test('label layer: works without document.fonts', () => {
  const { doc, container } = stubDom(() => ({ w: 40, h: 14 }));
  delete doc.fonts;
  const layer = createLabelLayer(container);
  layer.update(camera, [cand('A', 0, 0)], {}, { now: 0 });
  assert.equal(layer.element.children.length, 1);
});

test('label layer: an empty-text keep-out box has no element and is never measured', () => {
  let reads = 0;
  const { container } = stubDom(() => { reads++; return { w: 40, h: 14 }; });
  const layer = createLabelLayer(container);
  const you = { id: 'you', kind: 'you', priority: -1, text: '', x: 0, y: 0, z: 0, w: 30, h: 30 };
  const A = cand('A', 0.02, 0); // overlaps the box
  const B = cand('B', 0.6, 0);
  layer.update(camera, [you, A, B], {}, { now: 0 });
  assert.deepEqual(layer.element.children.map((e) => e.textContent), ['A', 'B']);
  const visible = () => layer.element.children.filter((e) => e.style.visibility === 'visible').map((e) => e.textContent);
  assert.deepEqual(visible(), ['B']); // the box still keeps A off your dot
  const after = reads;
  layer.update(camera, [you, A, B], {}, { now: 1000, force: true });
  assert.equal(reads, after);
});

test('label layer: only shown labels carry will-change', () => {
  const { container } = stubDom(() => ({ w: 40, h: 14 }));
  const layer = createLabelLayer(container);
  const A = cand('A', 0, 0);
  const B = cand('B', 0.02, 0); // hidden behind A
  layer.update(camera, [A, B], {}, { now: 0 });
  const [a, b] = layer.element.children;
  assert.equal(a.style.willChange, 'transform');
  assert.ok(!b.style.willChange);
  layer.update(camera, [B], {}, { now: 10 });
  assert.equal(b.style.willChange, 'transform');
});
