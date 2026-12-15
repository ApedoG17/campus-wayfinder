import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withWalk, walkMinutes } from '../src/search.js';
import { distance } from '../src/geo.js';
import { at, placeAt } from './fixtures/grid-graph.js';

const A = placeAt(100, 0, [], 'a');
const B = placeAt(200, 0, [], 'b');
const origin = at(0, 0);

test('withWalk uses the walking route, and the straight line when there is none', () => {
  const rows = withWalk([A, B], origin, (p) => (p.id === 'a' ? 640 : null));
  assert.equal(rows[0].metres, 640);
  assert.equal(rows[1].metres, distance(origin, B));
});

test('withWalk keeps the order given unless asked to sort by distance', () => {
  const metres = (p) => (p.id === 'a' ? 640 : 250);
  assert.deepEqual(withWalk([A, B], origin, metres).map((r) => r.place.id), ['a', 'b']);
  assert.deepEqual(withWalk([A, B], origin, metres, { byDistance: true }).map((r) => r.place.id), ['b', 'a']);
});

test('walkMinutes is metres / 80 rounded up, at least 1', () => {
  assert.equal(walkMinutes(5), 1);
  assert.equal(walkMinutes(1120), 14);
  assert.equal(walkMinutes(1121), 15);
});
