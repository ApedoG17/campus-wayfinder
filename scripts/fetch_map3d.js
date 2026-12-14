// Builds data/map3d.json (buildings, ground areas, roads for the 3D view) from OpenStreetMap.
// Usage: npm run fetch-map3d -- [--raw <dir>]
// The campus bbox is fetched as 4 quadrant tiles. --raw <dir> caches each tile response
// (tile-0.json ...) and reuses it when present. Validates before writing; writes nothing and
// exits 1 if a tile is missing or the output is invalid. Over 250 KB gzipped, it rebuilds with
// 0.5 m footprint simplification.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildMap3d, isCompleteResponse } from './map3d-lib.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'data', 'map3d.json');

const BBOX = { s: 5.635, w: -0.2, n: 5.665, e: -0.175 };
const ORIGIN = { lat: 5.6506, lng: -0.1869 };
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const USER_AGENT = 'campus-wayfinder/0.1';
const GZ_TARGET = 250 * 1024;

const midLat = (BBOX.s + BBOX.n) / 2;
const midLng = (BBOX.w + BBOX.e) / 2;
const TILES = [
  { s: BBOX.s, w: BBOX.w, n: midLat, e: midLng },
  { s: BBOX.s, w: midLng, n: midLat, e: BBOX.e },
  { s: midLat, w: BBOX.w, n: BBOX.n, e: midLng },
  { s: midLat, w: midLng, n: BBOX.n, e: BBOX.e },
];

const query = (t) => {
  const b = `(${t.s},${t.w},${t.n},${t.e})`;
  return `[out:json][timeout:90];(way["building"]${b};relation["building"]${b};way["landuse"]${b};way["leisure"]${b};way["natural"]${b};way["amenity"="parking"]${b};relation["landuse"]${b};way["highway"]${b};);out geom;`;
};

async function fetchTile(i) {
  const body = new URLSearchParams({ data: query(TILES[i]) });
  const errors = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 120_000);
      let text;
      let r;
      try {
        r = await fetch(url, {
          method: 'POST', body, signal: ctrl.signal,
          headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        });
        text = await r.text();
      } finally {
        clearTimeout(timer);
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const json = JSON.parse(text);
      if (!isCompleteResponse(json)) throw new Error(json.remark ? `incomplete response: ${json.remark}` : 'no elements array');
      console.log(`tile ${i}: ${json.elements.length} elements from ${url}`);
      return json.elements;
    } catch (err) {
      errors.push(`${url}: ${err.message}`);
      console.warn(`tile ${i} failed (${url}): ${err.message}`);
      if (attempt < 2) await new Promise((r) => setTimeout(r, 5000 * 2 ** attempt));
    }
  }
  console.error(`tile ${i} missing after 3 tries:\n  ${errors.join('\n  ')}`);
  return null;
}

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i > -1 ? process.argv[i + 1] : undefined;
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const flatOk = (a, min) => Array.isArray(a) && a.length >= min && a.length % 2 === 0 && a.every(isNum);

function validate(j) {
  const errs = [];
  if (!j.buildings.length) errs.push('no buildings');
  if (!j.areas.length) errs.push('no areas');
  if (!j.roads.length) errs.push('no roads');
  const AREA = ['builtup', 'parking', 'grass', 'wood', 'park', 'pitch', 'water'];
  const ROAD = ['trunk', 'major', 'road', 'service', 'path'];
  const holesOk = (h) => Array.isArray(h) && h.every((r) => flatOk(r, 6));
  j.buildings.forEach((b, i) => {
    if (!(isNum(b[0]) && b[0] > 0)) errs.push(`building ${i} bad height`);
    if (b[1] !== null && typeof b[1] !== 'string') errs.push(`building ${i} bad name`);
    if (!flatOk(b[2], 6)) errs.push(`building ${i} bad ring`);
    if (!holesOk(b[3])) errs.push(`building ${i} bad holes`);
  });
  j.areas.forEach((a, i) => {
    if (!AREA.includes(a[0])) errs.push(`area ${i} bad class`);
    if (!flatOk(a[1], 6)) errs.push(`area ${i} bad ring`);
    if (!holesOk(a[2])) errs.push(`area ${i} bad holes`);
  });
  j.roads.forEach((r, i) => {
    if (!ROAD.includes(r[0])) errs.push(`road ${i} bad class`);
    if (r[1] !== null && typeof r[1] !== 'string') errs.push(`road ${i} bad name`);
    if (!flatOk(r[2], 4)) errs.push(`road ${i} bad line`);
  });
  return errs;
}

const gz = (j) => zlib.gzipSync(JSON.stringify(j), { level: 9 }).length;

async function main() {
  const rawDir = argValue('--raw');
  const tiles = [];
  for (let i = 0; i < TILES.length; i++) {
    const file = rawDir && path.join(rawDir, `tile-${i}.json`);
    if (file && fs.existsSync(file)) {
      tiles.push(JSON.parse(fs.readFileSync(file, 'utf8')).elements);
      console.log(`tile ${i}: ${tiles[i].length} elements from cache ${file}`);
      continue;
    }
    const els = await fetchTile(i);
    tiles.push(els);
    if (els && file) {
      fs.mkdirSync(rawDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ elements: els }));
    }
  }
  const missing = tiles.map((t, i) => (t ? -1 : i)).filter((i) => i >= 0);
  if (missing.length) {
    console.error(`Missing tile(s): ${missing.join(', ')}; nothing written.`);
    process.exit(1);
  }

  let json = buildMap3d(tiles, ORIGIN, {});
  let size = gz(json);
  console.log(`Unsimplified: ${(size / 1024).toFixed(1)} KB gzipped`);
  if (size > GZ_TARGET) {
    json = buildMap3d(tiles, ORIGIN, { simplifyTolM: 0.5 });
    const size2 = gz(json);
    console.log(`Simplified at 0.5 m: ${(size2 / 1024).toFixed(1)} KB gzipped (was ${(size / 1024).toFixed(1)} KB)`);
    size = size2;
  }
  const errs = validate(json);
  if (errs.length) {
    console.error(`Validation failed (${errs.length}); nothing written:\n  ${errs.slice(0, 50).join('\n  ')}`);
    process.exit(1);
  }
  fs.writeFileSync(OUT, JSON.stringify(json) + '\n');
  console.log(`Wrote ${json.buildings.length} buildings, ${json.areas.length} areas, ${json.roads.length} roads to ${path.relative(root, OUT)}`);
  console.log(`Size: ${(fs.statSync(OUT).size / 1024).toFixed(1)} KB raw, ${(size / 1024).toFixed(1)} KB gzipped${size > GZ_TARGET ? ' (over 250 KB target)' : ''}`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
