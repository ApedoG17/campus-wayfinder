import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromLocal } from '../src/geo.js';
import { createTravelTracker, arrivalWords } from '../src/guide.js';

const origin = { lat: 5.6524, lng: -0.187 };
const at = (x, y) => fromLocal({ x, y }, origin);

function clock(start = 1000) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

test('course is known after a move of 3 m or more', () => {
  const c = clock();
  const tr = createTravelTracker(3, { now: c.now });
  assert.equal(tr.update(at(0, 0)), null);
  assert.equal(tr.update(at(1, 0)), null, 'under 3 m is jitter');
  const course = tr.update(at(5, 0));
  assert.ok(Math.abs(course - 90) < 1, `east: ${course}`);
  assert.ok(Math.abs(tr.course - 90) < 1);
});

test('course expires 10 s after the last 3 m move', () => {
  const c = clock();
  const tr = createTravelTracker(3, { now: c.now });
  tr.update(at(0, 0));
  tr.update(at(5, 0));
  c.advance(9000);
  tr.update(at(5.5, 0)); // standing still: jitter does not refresh the course
  assert.ok(tr.course !== null, 'still known at 9 s');
  c.advance(1001);
  assert.equal(tr.course, null, 'north-up after 10 s without a move');
  assert.equal(tr.update(at(6, 0)), null);
});

test('a further 3 m move refreshes the expiry', () => {
  const c = clock();
  const tr = createTravelTracker(3, { now: c.now });
  tr.update(at(0, 0));
  tr.update(at(5, 0));
  c.advance(8000);
  tr.update(at(5, 5)); // now walking north
  c.advance(8000);
  assert.ok(Math.abs(tr.course - 0) < 1 || Math.abs(tr.course - 360) < 1, `north: ${tr.course}`);
});

test('reset clears the course and the anchor', () => {
  const c = clock();
  const tr = createTravelTracker(3, { now: c.now });
  tr.update(at(0, 0));
  tr.update(at(5, 0));
  tr.reset();
  assert.equal(tr.course, null);
  assert.equal(tr.update(at(10, 0)), null, 'first fix after reset only sets the anchor');
  assert.ok(tr.update(at(15, 0)) !== null);
});

test('arrivalWords: a short last bit keeps "is ahead"', () => {
  assert.deepEqual(arrivalWords({ name: 'JQB', metres: 120, lastBitM: 25, compassOn: true, pt: 'north' }),
    { metres: 120, dir: 'JQB is ahead' });
  assert.deepEqual(arrivalWords({ name: 'JQB', metres: 120, lastBitM: 0, compassOn: false, pt: 'north' }),
    { metres: 120, dir: 'Head north to JQB' });
});

test('arrivalWords: a last bit over 40 m is "no mapped path", counted to where the path ends', () => {
  assert.deepEqual(arrivalWords({ name: 'Labs', metres: 200, lastBitM: 76, compassOn: true, pt: 'east' }),
    { metres: 124, dir: 'then head straight to Labs (no mapped path)' });
  assert.deepEqual(arrivalWords({ name: 'Labs', metres: 200, lastBitM: 76, compassOn: false, pt: 'east' }),
    { metres: 124, dir: 'head east, then head straight to Labs (no mapped path)' });
});

test('arrivalWords: on the unmapped last bit itself', () => {
  assert.deepEqual(arrivalWords({ name: 'Labs', metres: 50, lastBitM: 76, compassOn: true, pt: 'east' }),
    { metres: 50, dir: 'Head straight to Labs (no mapped path)' });
  assert.deepEqual(arrivalWords({ name: 'Labs', metres: 50, lastBitM: 76, compassOn: false, pt: 'east' }),
    { metres: 50, dir: 'Head east straight to Labs (no mapped path)' });
});
