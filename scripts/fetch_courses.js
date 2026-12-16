// Builds data/courses.json, the list of UG courses, from STS's Quick Search page (#69).
// Usage: npm run fetch-courses
// One request. It adds and updates courses and never removes one STS no longer lists, then
// applies data/course-fixes.json. Writes nothing if STS can't be read.

import fs from 'node:fs';
import { parseCourses, mergeCourses, formatCourses } from './courses-lib.js';

const URL_STS = 'https://sts.ug.edu.gh/timetable/quicksearch';
const USER_AGENT = 'CampusWayfinder/0.1 (student project, UG Legon; course list)';
const TIMEOUT_MS = 60000;
const OUT = new URL('../data/courses.json', import.meta.url);
const FIXES = new URL('../data/course-fixes.json', import.meta.url);

async function main() {
  const r = await fetch(URL_STS, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`STS answered ${r.status}`);
  const { courses, skipped } = parseCourses(await r.text());
  if (!courses.length) throw new Error('no courses found on the STS page; has its layout changed?');

  const saved = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : [];
  const { fixes } = JSON.parse(fs.readFileSync(FIXES, 'utf8'));
  const next = mergeCourses(saved, courses, fixes);
  fs.writeFileSync(OUT, formatCourses(next));

  const had = new Set(saved.map((c) => c.code));
  const onSts = new Set(courses.map((c) => c.code));
  console.log(`STS lists ${courses.length} courses. Saved ${next.length}: ${next.filter((c) => !had.has(c.code)).length} new, ${next.filter((c) => !onSts.has(c.code)).length} kept though not on STS now.`);
  if (skipped.length) console.log(`Could not read ${skipped.length}: ${skipped.slice(0, 10).join(', ')}`);
}

main().catch((err) => {
  console.error(`courses.json left as it was: ${err.message}`);
  process.exitCode = 1;
});
