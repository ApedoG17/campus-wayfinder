import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { installOffer, detectPhone } from '../src/install.js';

const base = { standalone: false, installed: false, canPrompt: false, ios: false, android: false, inApp: false };

test('shown on the first visit, and until it is installed', () => {
  assert.equal(installOffer({ ...base, canPrompt: true }), 'prompt');
  assert.equal(installOffer({ ...base, canPrompt: true, installed: true }), null);
  assert.equal(installOffer({ ...base, canPrompt: true, standalone: true }), null);
});

test('phones whose browser has no install prompt get instructions', () => {
  assert.equal(installOffer({ ...base, ios: true }), 'ios');
  assert.equal(installOffer({ ...base, android: true }), 'android');
  assert.equal(installOffer({ ...base, ios: true, inApp: true }), 'browser');
  assert.equal(installOffer({ ...base, android: true, inApp: true }), 'browser');
});

test('a computer that cannot install it sees nothing', () => {
  assert.equal(installOffer(base), null);
});

test('detectPhone knows iPhones, iPads posing as Macs, and in-app browsers', () => {
  assert.equal(detectPhone({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari' }).ios, true);
  assert.equal(detectPhone({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 5 }).ios, true);
  assert.equal(detectPhone({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 0 }).ios, false);
  assert.equal(detectPhone({ userAgent: 'Mozilla/5.0 (iPhone) Instagram 300.0' }).inApp, true);
  assert.equal(detectPhone({ userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-A155F) Chrome/130 Mobile' }).android, true);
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
