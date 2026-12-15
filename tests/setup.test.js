import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { needsSetup, blockedNote } from '../src/setup.js';
import { mainPlaces } from '../src/search.js';

test('asks on the first open, and not again', () => {
  assert.equal(needsSetup({}), true);
  assert.equal(needsSetup({ saved: { done: true } }), false);
});

test('skips phones that already allow everything, except iPhones, whose compass needs a tap', () => {
  assert.equal(needsSetup({ granted: true }), false);
  assert.equal(needsSetup({ granted: true, needsTap: true }), true);
});

test('the note names only what is blocked', () => {
  assert.equal(blockedNote({ location: 'ok', compass: 'none', camera: 'unsure' }), '');
  assert.match(blockedNote({ location: 'ok', compass: 'ok', camera: 'blocked' }), /without the camera\. To turn it on/);
  assert.match(blockedNote({ location: 'blocked', compass: 'blocked', camera: 'blocked' }), /without location, the compass and the camera\. To turn them on/);
});

test('every iPhone launch image exists at its size', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const links = [...html.matchAll(/apple-touch-startup-image" href="(\/icons\/launch\/(\d+)x(\d+)\.png)"/g)];
  assert.equal(links.length, 12);
  for (const [, href, w, h] of links) {
    const file = new URL(`..${href}`, import.meta.url);
    assert.ok(existsSync(file), href);
    const png = readFileSync(file);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [+w, +h], href);
  }
});

test('the home list is the places described by hand', () => {
  const places = JSON.parse(readFileSync(new URL('../data/places.json', import.meta.url), 'utf8'));
  const main = mainPlaces(places);
  assert.ok(main.length >= 10 && main.length <= 20);
  assert.ok(main.some((p) => p.id === 'jqb'));
});
