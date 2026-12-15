import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { installOffer, detectPhone } from '../src/install.js';

const DAY = 86_400_000;
const base = { standalone: false, canPrompt: false, ios: false, inApp: false, saved: { used: true }, now: 100 * DAY };

test('offered only after directions were used, and never in the installed app', () => {
  assert.equal(installOffer({ ...base, canPrompt: true, saved: {} }), null);
  assert.equal(installOffer({ ...base, canPrompt: true }), 'prompt');
  assert.equal(installOffer({ ...base, canPrompt: true, standalone: true }), null);
  assert.equal(installOffer({ ...base, canPrompt: true, saved: { used: true, installed: true } }), null);
});

test('"Not now" holds for 30 days', () => {
  const at = (days) => installOffer({ ...base, canPrompt: true, saved: { used: true, snoozedAt: base.now - days * DAY } });
  assert.equal(at(29), null);
  assert.equal(at(31), 'prompt');
});

test('iPhones get instructions, except inside other apps; browsers that cannot install get nothing', () => {
  assert.equal(installOffer({ ...base, ios: true }), 'ios');
  assert.equal(installOffer({ ...base, ios: true, inApp: true }), null);
  assert.equal(installOffer(base), null);
});

test('detectPhone knows iPhones, iPads posing as Macs, and in-app browsers', () => {
  assert.equal(detectPhone({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari' }).ios, true);
  assert.equal(detectPhone({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 5 }).ios, true);
  assert.equal(detectPhone({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 0 }).ios, false);
  assert.equal(detectPhone({ userAgent: 'Mozilla/5.0 (iPhone) Instagram 300.0' }).inApp, true);
});

test('the manifest is linked, and every icon exists at the size it claims', () => {
  const root = new URL('../', import.meta.url);
  const html = readFileSync(new URL('index.html', root), 'utf8');
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png"/);
  const m = JSON.parse(readFileSync(new URL('manifest.webmanifest', root), 'utf8'));
  assert.equal(m.display, 'standalone');
  for (const i of [...m.icons, { src: '/icons/apple-touch-icon.png', sizes: '180x180' }]) {
    const file = new URL(`.${i.src}`, root);
    assert.ok(existsSync(file), i.src);
    const png = readFileSync(file);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, i.sizes, i.src);
  }
});
