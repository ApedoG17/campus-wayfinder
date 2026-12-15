import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const [head, body] = html.split('</head>');

// D22: the splash can show only if nothing before it makes the browser wait.
test('nothing in <head> holds up the first paint', () => {
  for (const [tag] of head.matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)) assert.match(tag, /media="print" onload="this\.media='all'"/);
  for (const [tag] of head.matchAll(/<script[^>]*>/g)) assert.match(tag, /type="(importmap|module)"/);
});

test('the splash comes first in <body> and goes before anything needs Leaflet', () => {
  const at = (s) => {
    const i = body.indexOf(s);
    assert.ok(i >= 0, s);
    return i;
  };
  assert.ok(at('id="splash"') < at('/src/ui.css'));
  for (const f of ['search', 'flow', 'start', 'install', 'setup']) assert.ok(at(`/src/${f}.js`) < at("classList.add('splash-done')"), f);
  assert.ok(at("classList.add('splash-done')") < at('leaflet.js'));
  assert.ok(at('leaflet.js') < at('/src/map.js'));
});
