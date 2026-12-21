// Puts files from /collect.html into data/place-fixes.json and data/rooms.json (D36).
//   npm run import-collected -- file1.txt file2.txt            shows what would change
//   npm run import-collected -- file1.txt file2.txt --write    does it
import fs from 'node:fs';
import { formatFixes, formatRooms, mergeCollected, readExport } from '../src/collect-core.js';

const data = (f) => new URL(`../data/${f}`, import.meta.url);
const json = (f) => JSON.parse(fs.readFileSync(data(f), 'utf8'));
const files = process.argv.slice(2).filter((a) => a !== '--write');
if (!files.length) {
  console.error('Usage: npm run import-collected -- <file from the collect page>... [--write]');
  process.exit(2);
}
const lists = files.map((f) => {
  try { return readExport(fs.readFileSync(f, 'utf8')); } catch (err) { console.error(`${f}: ${err.message}. Nothing written.`); process.exit(1); }
});
const r = mergeCollected(lists, { places: json('places.json'), placeFixes: json('place-fixes.json'), rooms: json('rooms.json') });
console.log(`New: ${r.count.places} buildings, ${r.count.doors} doors, ${r.count.rooms} room names, ${r.count.names} other names`);
if (r.problems.length) console.log(`To check:\n  ${r.problems.join('\n  ')}`);
if (process.argv.includes('--write')) {
  fs.writeFileSync(data('place-fixes.json'), formatFixes(r.placeFixes));
  fs.writeFileSync(data('rooms.json'), formatRooms(r.rooms));
  console.log('Written. Now run: npm run fix-places && npm run offline-list && npm test');
} else console.log('Nothing written yet: add --write to save it.');
