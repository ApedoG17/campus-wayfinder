// Builds data/places.json from OpenStreetMap (Overpass API) for UG Legon.
// Owner: agent A. Usage: npm run fetch-places   (or: node scripts/fetch_places.js [--raw <file>] [--keys-only])
//
// - Queries named buildings and amenities inside the campus bbox with "out geom".
// - Maps OSM tags to the category enum in contract/places.schema.json.
// - Merges hand-curated data for the 15 key places (aliases, category, description),
//   adding any key place OSM does not have from hand coordinates (marked approximate).
// - Links data/photos/<id>.jpg when the file exists.
// - Validates everything before writing; exits non-zero and writes nothing if invalid.
// Flags: --raw <file> (cache the Overpass response), --keys-only (hand data if Overpass is down).

import fs from 'node:fs';
import { applyFixes, teachingCategory } from './place-fixes.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'data', 'places.json');
const PHOTOS = path.join(root, 'data', 'photos');

// South, west, north, east. Covers the main campus from the Okponglo side to the hill.
const BBOX = { s: 5.635, w: -0.2, n: 5.665, e: -0.175 };
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const USER_AGENT = 'campus-wayfinder/0.1';
const CATEGORIES = ['hall', 'lecture', 'academic', 'library', 'admin', 'eatery', 'bank', 'health', 'transport', 'gate', 'religious', 'sports', 'shop', 'other'];

// The 15 key places. `osm` lists exact OSM names to match, in order of preference (checked
// against OpenStreetMap on 2026-12-12). If none is found, the place is added from `fallback`.
// Fallbacks marked "derived" are the mean of named OSM features of that hall (chapel, dining
// hall, annexes); "approximate" means hand-placed and to be checked on the map by a human.
// Descriptions are short and factual.
const KEY_PLACES = [
  {
    id: 'balme-library', name: 'Balme Library', category: 'library',
    aliases: ['Balme', 'Main Library', 'UG Library'],
    osm: ['The Balme Library', 'Balme Library'],
    description: "The University of Ghana's main library, named after David Balme, the university's first Principal.",
    fallback: [5.65205, -0.18704], // approximate
  },
  {
    id: 'jqb', name: 'Jones Quartey Building', category: 'lecture',
    aliases: ['JQB', 'Jones-Quartey Building', 'Jones Quartey'],
    osm: ['James Quartey Building, JQB', 'Jones Quartey Building', 'Jones-Quartey Building', 'JQB'],
    description: 'Jones Quartey Building (JQB), a large block of lecture rooms and classrooms.',
    fallback: [5.65232, -0.18197], // approximate
  },
  {
    id: 'great-hall', name: 'Great Hall', category: 'admin',
    aliases: ['UG Great Hall'],
    osm: ['Great Hall'],
    description: 'The main assembly hall on Legon Hill, used for congregations and major ceremonies.',
    fallback: [5.65064, -0.19622], // approximate
  },
  {
    id: 'night-market', name: 'Night Market', category: 'eatery',
    aliases: ['Legon Night Market'],
    osm: ['Night Market'],
    description: 'Open-air food market popular with students for evening meals.',
    fallback: [5.64211, -0.18559], // approximate
  },
  {
    id: 'commonwealth-hall', name: 'Commonwealth Hall', category: 'hall',
    aliases: ['Vandal', 'Vandal City', 'Vandals', 'Commonwealth', 'Comm Hall'],
    osm: ['Commonwealth Hall'],
    description: 'All-male hall of residence on Legon Hill; its residents are known as Vandals.',
    fallback: [5.65068, -0.19292], // derived: mean of Commonwealth Hall Chapel, Library and Dining hall
  },
  {
    id: 'legon-hall', name: 'Legon Hall', category: 'hall',
    aliases: ['Legon'],
    osm: ['Legon Hall'],
    description: 'Hall of residence; the oldest hall at the University of Ghana.',
    fallback: [5.64743, -0.18858], // derived: mean of Legon Hall Annex A, B and C
  },
  {
    id: 'akuafo-hall', name: 'Akuafo Hall', category: 'hall',
    aliases: ['Akuafo'],
    osm: ['Akuafo Hall'],
    description: 'Hall of residence; "Akuafo" means "farmers" in Twi.',
    fallback: [5.64741, -0.18554], // derived: mean of Akuafo Hall Annex A, B and C
  },
  {
    id: 'volta-hall', name: 'Volta Hall', category: 'hall',
    aliases: ['Volta'],
    osm: ['Volta Hall'],
    description: 'All-female hall of residence.',
    fallback: [5.65181, -0.1895], // approximate
  },
  {
    id: 'mensah-sarbah-hall', name: 'Mensah Sarbah Hall', category: 'hall',
    aliases: ['Sarbah', 'Mensah Sarbah'],
    osm: ['Mensah Sarbah Hall'],
    description: 'Hall of residence named after the Gold Coast lawyer and nationalist John Mensah Sarbah.',
    fallback: [5.64555, -0.18687], // derived: mean of Sarbah Dining Hall, ICT Centre, Mosque and Laundromat
  },
  {
    id: 'business-school', name: 'University of Ghana Business School', category: 'lecture',
    aliases: ['Business School', 'UGBS'],
    osm: ['University of Ghana Business School'],
    description: 'University of Ghana Business School (UGBS).',
    fallback: [5.65281, -0.18863], // approximate
  },
  {
    id: 'central-cafeteria', name: 'Central Cafeteria', category: 'eatery',
    aliases: ['Central Caf', 'CC', 'Caf'],
    osm: ['Central Cafeteria, CC', 'Central Cafeteria'],
    description: 'Central campus cafeteria serving meals to students and staff.',
    fallback: [5.64697, -0.18709], // approximate
  },
  {
    id: 'ug-hospital', name: 'University of Ghana Hospital', category: 'health',
    aliases: ['UG Hospital', 'Legon Hospital', 'University Hospital'],
    osm: ['University of Ghana Hospital', 'Legon Hospital'],
    description: 'The university hospital (Legon Hospital), serving students, staff and the public.',
    fallback: [5.65178, -0.1781], // approximate
  },
  {
    id: 'main-gate', name: 'Main Gate', category: 'gate',
    aliases: ['Legon Main Entrance', 'Main Entrance', 'Legon Gate', 'UG Main Gate', 'Legon Main Gate', 'Front Gate'],
    // Chosen by the user: OSM way/320073867 "Legon Main Entrance".
    osm: ['Legon Main Entrance', 'Main Gate', 'Legon Main Gate', 'University of Ghana Main Gate'],
    description: 'Main entrance to the University of Ghana campus.',
    fallback: [5.65064, -0.18115], // OSM centroid of "Legon Main Entrance", used only with --keys-only
  },
  {
    id: 'main-bank', name: 'Banking Square', category: 'bank',
    aliases: ['Main Bank', 'Bank', 'Banks', 'University of Ghana Banking Square'],
    osm: ['University of Ghana banking square'],
    description: 'Cluster of bank branches and ATMs near the Night Market.',
    fallback: [5.64278, -0.18567], // approximate
  },
  {
    id: 'main-bus-stop', name: 'Legon Hospital Bus Station', category: 'transport',
    aliases: ['Main Bus Stop', 'Bus Stop', 'Bus Station'],
    osm: ['Legon Hospital Bus Station'],
    description: 'Bus station on the eastern edge of campus beside the University Hospital.',
    fallback: [5.64953, -0.17916], // approximate
  },
];

// Extra aliases for non-key places, matched by name.
const ALIAS_RULES = [
  [/^pentagon\b/i, ['Pent', 'Pentagon']],
  [/international students hostel/i, ['ISH']],
  [/^dr\.? hilla limann hall/i, ['Limann', 'Hilla Limann']],
  [/^alexander kwapong hall/i, ['Kwapong']],
  [/^elizabeth frances sey hall/i, ['Sey', 'Sey Hall']],
  [/^jean nelson aka hall/i, ['Jean Nelson', 'Nelson']],
  [/^jubilee hall/i, ['Jubilee']],
];

// ---------- helpers ----------

const inBbox = (lat, lng) => lat >= BBOX.s && lat <= BBOX.n && lng >= BBOX.w && lng <= BBOX.e;
const round6 = (x) => Math.round(x * 1e6) / 1e6;

function slug(name) {
  return name
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'place';
}

function distanceM(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Planar polygon centroid and area (fine at campus scale). ring: [[lat,lng],...] not closed.
function centroidOf(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const [y1, x1] = ring[i], [y2, x2] = ring[(i + 1) % ring.length];
    const f = x1 * y2 - x2 * y1;
    a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  }
  if (Math.abs(a) < 1e-14) {
    const lat = ring.reduce((s, p) => s + p[0], 0) / ring.length;
    const lng = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    return { lat, lng, area: 0 };
  }
  return { lat: cy / (3 * a), lng: cx / (3 * a), area: Math.abs(a / 2) };
}

function ringFromGeometry(geom) {
  if (!Array.isArray(geom) || geom.length < 3) return [];
  let ring = geom.filter((p) => p && typeof p.lat === 'number').map((p) => [round6(p.lat), round6(p.lon)]);
  if (ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) ring = ring.slice(0, -1);
  // Drop consecutive duplicates.
  ring = ring.filter((p, i) => i === 0 || p[0] !== ring[i - 1][0] || p[1] !== ring[i - 1][1]);
  return ring.length >= 3 ? ring : [];
}

// OSM tags decide first; the name is only used when no tag settles it. This keeps e.g.
// "Library Pub" (amenity=pub) an eatery, whatever words its name contains.
const EATERY_AMENITIES = ['restaurant', 'cafe', 'fast_food', 'food_court', 'canteen', 'bar', 'pub', 'ice_cream', 'biergarten'];
const BANK_AMENITIES = ['bank', 'atm', 'bureau_de_change'];
const HEALTH_AMENITIES = ['hospital', 'clinic', 'doctors', 'pharmacy', 'dentist'];
const SPORTS_LEISURE = ['stadium', 'sports_centre', 'pitch', 'swimming_pool', 'track', 'fitness_centre'];

function categorize(t) {
  const name = t.name || '';
  const amen = t.amenity || '', bld = t.building || '', leis = t.leisure || '';

  // 1. Named exceptions.
  if (/^great hall$/i.test(name)) return 'admin';

  // 2. Tags.
  if (EATERY_AMENITIES.includes(amen)) return 'eatery';
  if (BANK_AMENITIES.includes(amen)) return 'bank';
  if (HEALTH_AMENITIES.includes(amen)) return 'health';
  if (t.highway === 'bus_stop' || ['bus_station', 'taxi'].includes(amen)) return 'transport';
  if (t.barrier === 'gate') return 'gate';
  if (amen === 'library') return 'library';
  if (amen === 'place_of_worship') return 'religious';
  if (SPORTS_LEISURE.includes(leis)) return 'sports';
  if (t.shop || amen === 'marketplace') return 'shop';
  if (amen === 'parking') return 'other';
  if (['townhall', 'police', 'post_office', 'courthouse', 'fire_station'].includes(amen) || t.office) return 'admin';

  // 3. Names.
  if (/car park|parking/i.test(name)) return 'other';
  if (/cafeteria|canteen|restaurant|night market|dining|caf[eé]\b|\bpub\b|chop bar|\bfood\b|eatery|kitchen/i.test(name)) return 'eatery';
  if (/\bgate\b/i.test(name)) return 'gate';
  if (/\bbank\b|\batm\b/i.test(name)) return 'bank';
  if (/hospital|clinic|medical centre|pharmacy/i.test(name)) return 'health';
  if (/bus stop|bus station|shuttle|lorry station|trotro|taxi rank/i.test(name)) return 'transport';
  if (/library/i.test(name)) return 'library';
  if (/chapel|church|mosque|cathedral|temple/i.test(name)) return 'religious';
  if (/stadium|basket ?ball|volleyball|astroturf|pool side|sports/i.test(name)) return 'sports';
  if (/\bshop\b|\bmart\b|supermarket|bookshop|\bmall\b|laundr|store\b/i.test(name)) return 'shop';
  // Staff and other housing (flats, residences, quarters) is not a student hall.
  if (/\bflats?\b|residence\b|quarters|bungalow|apartments?\b|courts$/i.test(name)) return 'other';
  if (bld === 'dormitory' || amen === 'dormitory'
    || (/\b(hall|hostel)\b|^pentagon\b/i.test(name) && !/lecture|dining|conference|exam|assembly|theatre|ict|office/i.test(name))) return 'hall';
  // Lecture blocks, then schools, departments and laboratories.
  const teaching = teachingCategory(name);
  if (teaching) return teaching;
  // Centres and offices.
  if (/cent(re|er)\b|\bisser\b|leciad|registry|administration|office|council|bursar|senate|secretariat|police|directorate|porters/i.test(name) || bld === 'office') return 'admin';
  // Remaining named university buildings.
  if (['university', 'college', 'school'].includes(amen) || ['university', 'college', 'school'].includes(bld)) return 'academic';
  return 'other';
}

// ---------- Overpass ----------

function overpassQuery() {
  const b = `${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e}`;
  return `[out:json][timeout:90];
(
  nwr["name"]["building"](${b});
  nwr["name"]["amenity"](${b});
  nwr["name"]["leisure"~"stadium|sports_centre|pitch|swimming_pool|park"](${b});
  nwr["name"]["shop"](${b});
  nwr["name"]["office"](${b});
  node["name"]["highway"="bus_stop"](${b});
  node["name"]["barrier"="gate"](${b});
);
out geom;`;
}

async function fetchOverpass() {
  const body = new URLSearchParams({ data: overpassQuery() });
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
        const json = JSON.parse(text); // throws on the XML/HTML error pages some mirrors return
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

// Areas in square metres (planar approximation at Legon's latitude).
const M2_PER_DEG2 = 111320 * 110600;
const MAX_PLACE_AREA_M2 = 2_000_000;   // larger is the campus boundary itself, not a place
const MAX_OUTLINE_AREA_M2 = 100_000;   // larger (gardens, school compounds) keeps a centroid but no outline

function elementToPlace(el) {
  const t = el.tags || {};
  const name = (t.name || '').trim();
  if (!name) return null;
  let outline = [];
  let lat, lng, area = 0;
  if (el.type === 'way') {
    outline = ringFromGeometry(el.geometry);
  } else if (el.type === 'relation' && Array.isArray(el.members)) {
    // Use the largest outer ring of a multipolygon.
    let best = [];
    for (const m of el.members) {
      if (m.type === 'way' && (m.role === 'outer' || m.role === '')) {
        const ring = ringFromGeometry(m.geometry);
        if (ring.length && centroidOf(ring).area > (best.length ? centroidOf(best).area : -1)) best = ring;
      }
    }
    outline = best;
  }
  if (outline.length) {
    ({ lat, lng, area } = centroidOf(outline));
    const m2 = area * M2_PER_DEG2;
    if (m2 > MAX_PLACE_AREA_M2) return null;
    if (m2 > MAX_OUTLINE_AREA_M2) outline = [];
  } else if (typeof el.lat === 'number') {
    lat = el.lat; lng = el.lon;
  } else if (el.center) {
    lat = el.center.lat; lng = el.center.lon;
  } else if (el.bounds) {
    lat = (el.bounds.minlat + el.bounds.maxlat) / 2; lng = (el.bounds.minlon + el.bounds.maxlon) / 2;
  } else return null;

  const aliases = [t.alt_name, t.short_name, t.old_name, t.official_name, t.loc_name]
    .filter(Boolean).flatMap((s) => s.split(';')).map((s) => s.trim()).filter((s) => s && s !== name);

  return {
    id: slug(name), name, aliases: [...new Set(aliases)], category: categorize({ ...t, name }),
    lat: round6(lat), lng: round6(lng), outline, description: '', photo: null,
    _area: area, _osm: `${el.type}/${el.id}`,
  };
}

// Normalised name for duplicate checks: lower case, no leading "the", no punctuation.
const norm = (s) => s.toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = (s) => new Set(norm(s).split(' ').filter(Boolean));
function nameSimilarity(a, b) {
  const A = tokens(a), B = tokens(b);
  let both = 0;
  for (const t of A) if (B.has(t)) both++;
  return both / (A.size + B.size - both || 1);
}
const SAME_NAME_RADIUS_M = 150;   // same normalised name this close = one place
const NEAR_RADIUS_M = 40;         // similar names this close = one place
const SIMILAR_NAME = 0.8;         // token Jaccard; 'Mensah Sarbah Hall' vs 'Mensah Sarbah Dining Hall' is 0.75
const TOUCHING_RADIUS_M = 20;     // within 20 m, a looser match will do ('Hilla Limann' vs 'Dr. Hilla Limann Hall')
const TOUCHING_SIMILAR = 0.5;

// p may carry aliases (key places): a match on any of its names counts.
const isDuplicate = (p, q) => {
  const d = distanceM(p, q);
  const names = [p.name, ...(p._key ? p.aliases : [])];
  return names.some((n) => norm(n) === norm(q.name)) && d < SAME_NAME_RADIUS_M
    || (d < NEAR_RADIUS_M && nameSimilarity(p.name, q.name) >= SIMILAR_NAME)
    || (d < TOUCHING_RADIUS_M && nameSimilarity(p.name, q.name) >= TOUCHING_SIMILAR);
};

// Keep the better of two duplicates: an outline beats none, then the larger area.
const better = (p, q) => ((p.outline.length > 0) !== (q.outline.length > 0) ? (p.outline.length > 0 ? p : q) : (p._area >= q._area ? p : q));

const sameName = (p, q) => norm(p.name) === norm(q.name) && distanceM(p, q) < SAME_NAME_RADIUS_M;

function mergePass(places, test, log) {
  const out = [];
  for (const p of places) {
    const i = out.findIndex((q) => test(q, p));
    if (i < 0) { out.push(p); continue; }
    const q = out[i];
    const keep = better(q, p), drop = keep === p ? q : p;
    keep.aliases = [...new Set([...keep.aliases, ...drop.aliases, drop.name])].filter((a) => norm(a) !== norm(keep.name));
    log.push(`"${drop.name}" (${drop._osm}) merged into "${keep.name}" (${keep._osm})`);
    out[i] = keep;
  }
  return out;
}

// Merge duplicates (building parts, a node repeating a way, the same name tagged twice).
// Same-name matches go first, so 'Balme Library' joins 'The Balme Library' before the
// similar-name pass could pair it with 'Balme Library Fountain' 4 m away.
function dedupe(places, log = []) {
  return mergePass(mergePass(places, sameName, log), isDuplicate, log);
}

function assignUniqueIds(places) {
  const seen = new Set();
  for (const p of places) {
    let id = p.id, n = 2;
    while (seen.has(id)) id = `${p.id}-${n++}`;
    p.id = id; seen.add(id);
  }
}

// ---------- key places ----------

function applyKeyPlaces(places) {
  const report = { matched: [], added: [] };
  for (const k of KEY_PLACES) {
    let p = null;
    for (const want of k.osm) {
      // Several features may share a name: prefer one with an outline, then the larger one.
      const hits = places.filter((q) => !q._key && norm(q.name) === norm(want));
      hits.sort((a, b) => (b.outline.length > 0) - (a.outline.length > 0) || b._area - a._area);
      if (hits.length) { p = hits[0]; break; }
    }
    if (p) {
      report.matched.push(`${k.id} <- "${p.name}" (${p._osm})`);
      const osmName = p.name;
      // Drop other features with the same name close by (e.g. a node duplicating the outline).
      for (let i = places.length - 1; i >= 0; i--) {
        const q = places[i];
        if (q !== p && !q._key && norm(q.name) === norm(osmName) && distanceM(p, q) < SAME_NAME_RADIUS_M) places.splice(i, 1);
      }
      Object.assign(p, {
        id: k.id, name: k.name, category: k.category, description: k.description,
        aliases: [...new Set([...k.aliases, ...p.aliases, osmName].filter((a) => a && a !== k.name))],
      });
    } else {
      report.added.push(k.id);
      p = {
        id: k.id, name: k.name, aliases: [...k.aliases], category: k.category,
        lat: k.fallback[0], lng: k.fallback[1], outline: [],
        description: k.description, photo: null, _area: 0, _osm: 'hand',
      };
      places.push(p);
    }
    p._key = true;
  }
  // Key ids win: rename any other place that collides with a key id.
  const keyIds = new Set(KEY_PLACES.map((k) => k.id));
  for (const p of places) if (!p._key && keyIds.has(p.id)) p.id = `${p.id}-osm`;
  return report;
}

function applyAliasRules(places) {
  for (const p of places) {
    for (const [re, extra] of ALIAS_RULES) {
      if (re.test(p.name)) p.aliases = [...new Set([...p.aliases, ...extra])].filter((a) => a !== p.name);
    }
  }
}

// After the key places are set: drop any other place that repeats a key place under its
// name or one of its aliases (within 150 m), or a similar name close by (see isDuplicate).
function dedupeAgainstKeys(places, log) {
  const keys = places.filter((p) => p._key);
  for (let i = places.length - 1; i >= 0; i--) {
    const q = places[i];
    if (q._key) continue;
    const k = keys.find((p) => isDuplicate(p, q));
    if (!k) continue;
    if (!k.outline.length && q.outline.length) Object.assign(k, { outline: q.outline, lat: q.lat, lng: q.lng });
    log.push(`"${q.name}" (${q._osm}) merged into key place ${k.id}`);
    places.splice(i, 1);
  }
}

// Pairs that look alike but were kept apart, for a human to check.
function possibleDuplicates(places) {
  const out = [];
  for (let i = 0; i < places.length; i++) {
    for (let j = i + 1; j < places.length; j++) {
      const p = places[i], q = places[j];
      const d = distanceM(p, q);
      if (d < NEAR_RADIUS_M && nameSimilarity(p.name, q.name) >= 0.5) out.push(`${p.id} ~ ${q.id} (${Math.round(d)} m)`);
    }
  }
  return out;
}

function linkPhotos(places) {
  let n = 0;
  for (const p of places) {
    const rel = `data/photos/${p.id}.jpg`;
    p.photo = fs.existsSync(path.join(root, rel)) ? (n++, rel) : null;
  }
  return n;
}

// ---------- validation ----------

function validate(places) {
  const errs = [];
  const ids = new Set();
  const allowed = ['id', 'name', 'aliases', 'category', 'tags', 'lat', 'lng', 'outline', 'entrances', 'description', 'photo'];
  places.forEach((p, i) => {
    const where = `#${i} ${p.id || '(no id)'}`;
    const extra = Object.keys(p).filter((k) => !allowed.includes(k));
    if (extra.length) errs.push(`${where}: unexpected keys ${extra.join(',')}`);
    if (typeof p.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(p.id)) errs.push(`${where}: bad id`);
    if (ids.has(p.id)) errs.push(`${where}: duplicate id`);
    ids.add(p.id);
    if (typeof p.name !== 'string' || !p.name.trim()) errs.push(`${where}: missing name`);
    if (!Array.isArray(p.aliases) || p.aliases.some((a) => typeof a !== 'string')) errs.push(`${where}: bad aliases`);
    if (!CATEGORIES.includes(p.category)) errs.push(`${where}: bad category ${p.category}`);
    if (p.tags && (!Array.isArray(p.tags) || p.tags.some((t) => !CATEGORIES.includes(t)))) errs.push(`${where}: bad tags`);
    if (typeof p.lat !== 'number' || typeof p.lng !== 'number' || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) errs.push(`${where}: missing lat/lng`);
    else if (!inBbox(p.lat, p.lng)) errs.push(`${where}: lat/lng ${p.lat},${p.lng} outside bbox`);
    if (!Array.isArray(p.outline)) errs.push(`${where}: outline not an array`);
    else if (p.outline.length !== 0 && (p.outline.length < 3 || p.outline.some((pt) => !Array.isArray(pt) || pt.length !== 2 || !pt.every(Number.isFinite)))) errs.push(`${where}: outline must have 3+ [lat,lng] points or be []`);
    if (p.entrances && (!Array.isArray(p.entrances) || p.entrances.some((e) => !Number.isFinite(e.lat) || !Number.isFinite(e.lng)))) errs.push(`${where}: bad entrances`);
    if (typeof p.description !== 'string') errs.push(`${where}: description not a string`);
    if (p.photo !== null && (typeof p.photo !== 'string' || !fs.existsSync(path.join(root, p.photo)))) errs.push(`${where}: photo set but file missing`);
  });
  return errs;
}

// ---------- main ----------

// Flags:
//   --raw <file>   read Overpass JSON from <file> if it exists, else fetch and save it there.
//   --keys-only    if Overpass is unreachable, write just the 15 key places from hand data.
function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const rawFile = argValue('--raw');
  let elements = null;
  if (rawFile && fs.existsSync(rawFile)) {
    elements = JSON.parse(fs.readFileSync(rawFile, 'utf8')).elements;
    console.log(`Read ${elements.length} elements from ${rawFile}`);
  } else {
    try {
      elements = await fetchOverpass();
      if (rawFile) fs.writeFileSync(rawFile, JSON.stringify({ elements }));
    } catch (err) {
      if (!process.argv.includes('--keys-only')) throw new Error(`${err.message}\nNothing written. Re-run later, or pass --keys-only to write the 15 key places from hand data.`);
      console.warn(`${err.message}\nWriting the 15 key places only (--keys-only).`);
      elements = [];
    }
  }

  let places = elements.map(elementToPlace).filter(Boolean).filter((p) => inBbox(p.lat, p.lng));
  const merges = [];
  places = dedupe(places, merges);
  const report = applyKeyPlaces(places);
  dedupeAgainstKeys(places, merges);
  applyAliasRules(places);
  assignUniqueIds(places);
  const { fixes, add } = JSON.parse(fs.readFileSync(path.join(root, 'data', 'place-fixes.json'), 'utf8'));
  const fixed = applyFixes(places, fixes, add);
  places = fixed.places;
  console.log(`Hand fixes:${fixed.log.map((m) => '\n  ' + m).join('') || ' all applied'}`);
  const photoCount = linkPhotos(places);

  // Key places first, then the rest by name.
  const keyOrder = new Map(KEY_PLACES.map((k, i) => [k.id, i]));
  places.sort((a, b) => (keyOrder.get(a.id) ?? 1e9) - (keyOrder.get(b.id) ?? 1e9) || a.name.localeCompare(b.name));

  const clean = places.map(({ id, name, aliases, category, tags, lat, lng, outline, entrances, description, photo }) =>
    ({ id, name, aliases, category, ...(tags?.length ? { tags } : {}), lat, lng, outline, ...(entrances?.length ? { entrances } : {}), description, photo }));

  const errs = validate(clean);
  if (errs.length) {
    console.error(`Validation failed (${errs.length}); nothing written:\n  ${errs.slice(0, 50).join('\n  ')}`);
    process.exit(1);
  }

  fs.writeFileSync(OUT, JSON.stringify(clean, null, 1) + '\n');
  const counts = clean.reduce((m, p) => ((m[p.category] = (m[p.category] || 0) + 1), m), {});
  console.log(`Wrote ${clean.length} places to ${path.relative(root, OUT)}`);
  console.log(`By category: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  console.log(`Photos linked: ${photoCount}`);
  console.log(`Duplicates merged (${merges.length}):${merges.map((m) => '\n  ' + m).join('')}`);
  const maybe = possibleDuplicates(clean);
  if (maybe.length) console.log(`Similar names within ${NEAR_RADIUS_M} m, kept apart (check by hand):${maybe.map((m) => '\n  ' + m).join('')}`);
  console.log(`Key places matched in OSM (${report.matched.length}/15):\n  ${report.matched.join('\n  ') || '(none)'}`);
  if (report.added.length) {
    console.log(`Key places MISSING from OSM, added by hand (${report.added.length}):`);
    for (const id of report.added) {
      const k = KEY_PLACES.find((x) => x.id === id);
      console.log(`  ${id} at ${k.fallback.join(',')}`);
    }
  } else {
    console.log('Key places missing: none');
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
