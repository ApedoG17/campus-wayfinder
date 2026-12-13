// Builds data/paths.json (the walking graph) from OpenStreetMap highways + data/path-overrides.geojson.
// data/places.json lets an island that is some place's nearest path join with a longer connector.
// Usage: npm run fetch-paths   (or: node scripts/fetch_paths.js [--raw <file>])
// --raw <file>: read the Overpass response from <file> if it exists, else fetch and save it there.
// Validates before writing; exits non-zero and writes nothing on failure.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGraphStats } from './paths-lib.js';
import { distance } from '../src/geo.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'data', 'paths.json');
const OVERRIDES = path.join(root, 'data', 'path-overrides.geojson');
const PLACES = path.join(root, 'data', 'places.json');

const BBOX = { s: 5.635, w: -0.2, n: 5.665, e: -0.175 };
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const USER_AGENT = 'campus-wayfinder/0.1';

const query = () => `[out:json][timeout:60];way["highway"](${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e});out geom;`;

async function fetchOverpass() {
  const body = new URLSearchParams({ data: query() });
  const errors = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const url of ENDPOINTS) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 100_000);
        const r = await fetch(url, {
          method: 'POST', body, signal: ctrl.signal,
          headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        });
        clearTimeout(timer);
        const text = await r.text();
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const json = JSON.parse(text);
        if (!Array.isArray(json.elements)) throw new Error('no elements array');
        console.log(`Overpass: ${json.elements.length} elements from ${url}`);
        return json.elements;
      } catch (err) {
        errors.push(`${url}: ${err.message}`);
        console.warn(`Overpass failed (${url}): ${err.message}`);
      }
    }
    const wait = 5000 * 2 ** attempt;
    console.warn(`Retrying in ${wait / 1000}s...`);
    await new Promise((r) => setTimeout(r, wait));
  }
  throw new Error(`All Overpass endpoints failed:\n  ${errors.join('\n  ')}`);
}

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function validate(g) {
  const errs = [];
  if (!g.nodes.length) errs.push('no nodes');
  if (!g.edges.length) errs.push('no edges');
  g.nodes.forEach((n, i) => { if (!Array.isArray(n) || n.length !== 2 || !n.every(Number.isFinite)) errs.push(`node ${i} invalid`); });
  g.edges.forEach((e, i) => {
    if (!Number.isInteger(e[0]) || !Number.isInteger(e[1]) || e[0] < 0 || e[1] < 0 || e[0] >= g.nodes.length || e[1] >= g.nodes.length) errs.push(`edge ${i} has a bad index`);
    if (typeof e[2] !== 'string') errs.push(`edge ${i} has no class`);
  });
  return errs;
}

async function main() {
  const rawFile = argValue('--raw');
  let elements;
  if (rawFile && fs.existsSync(rawFile)) {
    elements = JSON.parse(fs.readFileSync(rawFile, 'utf8')).elements;
    console.log(`Read ${elements.length} elements from ${rawFile}`);
  } else {
    elements = await fetchOverpass();
    if (rawFile) {
      fs.mkdirSync(path.dirname(rawFile), { recursive: true });
      fs.writeFileSync(rawFile, JSON.stringify({ elements }));
    }
  }
  const overrides = JSON.parse(fs.readFileSync(OVERRIDES, 'utf8'));
  const places = JSON.parse(fs.readFileSync(PLACES, 'utf8'));
  const { nodes, edges, dropped, joined } = buildGraphStats(elements, overrides, places);
  const errs = validate({ nodes, edges });
  if (errs.length) {
    console.error(`Validation failed (${errs.length}); nothing written:\n  ${errs.slice(0, 50).join('\n  ')}`);
    process.exit(1);
  }
  const out = {
    version: 1,
    built: new Date().toISOString(),
    source: 'OSM via Overpass + data/path-overrides.geojson',
    nodes, edges,
  };
  fs.writeFileSync(OUT, JSON.stringify(out) + '\n');
  const km = edges.reduce((s, [a, b]) => s + distance({ lat: nodes[a][0], lng: nodes[a][1] }, { lat: nodes[b][0], lng: nodes[b][1] }), 0) / 1000;
  console.log(`Wrote ${nodes.length} nodes, ${edges.length} edges, ${km.toFixed(1)} km to ${path.relative(root, OUT)}`);
  console.log(`Islands joined: ${joined}, dropped: ${dropped}`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
