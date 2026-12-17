// Picking exam courses from a list in My exams (#70, decisions.md D30). Pure: no DOM, no network.
// Courses come from data/courses.json: [{ code, title, level, lastExam }]. Reading typed codes and
// the 12-code limit are exams-core's.

import { parseCodes, MAX_CODES } from './exams-core.js';

// Names for the letters in front of a course code. Only those the course titles make plain:
// any other subject shows its letters alone. UG publishes no such list.
const SUBJECT_NAMES = {
  ABCS: 'Animal Biology', ACCT: 'Accounting', ACTU: 'Actuarial Science', ADLT: 'Adult Education',
  AGEC: 'Agricultural Economics', AGEX: 'Agricultural Extension', AGRC: 'Agriculture', ANIM: 'Animal Science',
  ARAB: 'Arabic', ARCH: 'Archaeology', AREN: 'Agricultural Engineering', BCMB: 'Biochemistry',
  BMEN: 'Biomedical Engineering', CHEM: 'Chemistry', CHIN: 'Chinese', CLAS: 'Classics',
  CPEN: 'Computer Engineering', CROP: 'Crop Science', CSIT: 'Information Technology', DANS: 'Dance',
  DCIT: 'Computer Science', EASC: 'Earth Science', ECON: 'Economics', EDTE: 'Teacher Education',
  ENGL: 'English', FCOS: 'Family and Consumer Sciences', FINC: 'Finance', FISH: 'Fisheries', FLAW: 'Law',
  FOSC: 'Food Science', FPEN: 'Food Process Engineering', FREN: 'French', GEOD: 'Geography', GEOG: 'Geography',
  HIST: 'History', HSMA: 'Health Services Management', INFS: 'Information Studies', KISW: 'Kiswahili',
  LNGS: 'Linguistics', MASC: 'Marine Science', MATH: 'Mathematics', MIDW: 'Midwifery', MKTG: 'Marketing',
  MTEN: 'Materials Engineering', MUSC: 'Music', NURS: 'Nursing', NUTN: 'Nutrition', PADM: 'Public Administration',
  PEBO: 'Plant Biology', PESS: 'Sport Science', PHIL: 'Philosophy', PHMD: 'Pharmacy', PHYS: 'Physics',
  POLI: 'Political Science', PSYC: 'Psychology', RUSS: 'Russian', SENG: 'Engineering', SOCI: 'Sociology',
  SOIL: 'Soil Science', SOWK: 'Social Work', SPAN: 'Spanish', SREL: 'Study of Religions', STAT: 'Statistics',
  TEEG: 'Early Grade Education', TEJS: 'Junior High Education', TEUP: 'Upper Primary Education',
  THEA: 'Theatre Arts', UGBS: 'Business', UGRC: 'University required courses',
};

export const REQUIRED = 'UGRC';

export const subjectOf = (code) => code.replace(/\d.*$/, '');

// The subjects in the list, named ones first by name, then the bare letters.
export function subjectOptions(list) {
  const ids = [...new Set(list.map((c) => subjectOf(c.code)))];
  return ids
    .map((id) => ({ id, named: !!SUBJECT_NAMES[id], label: SUBJECT_NAMES[id] ? `${SUBJECT_NAMES[id]} (${id})` : id }))
    .sort((a, b) => b.named - a.named || a.label.localeCompare(b.label))
    .map(({ id, label }) => ({ id, label }));
}

// Every level in the list. 0 (codes such as LANG008) isn't a level a student is in.
export const levelOptions = (list) => [...new Set(list.map((c) => c.level))].filter((l) => l > 0).sort((a, b) => a - b);

export const coursesFor = (list, subject, level) =>
  list.filter((c) => c.level === level && subjectOf(c.code) === subject).sort((a, b) => a.code.localeCompare(b.code));

// Course codes in what was typed: "dcit 204, UGRC210-Batch-1" -> ['DCIT204', 'UGRC210-BATCH-1'].
// [] unless all of it is codes, so a title is never taken for one.
export function codesTyped(text) {
  const parts = String(text || '').replace(/\b([A-Za-z]{3,5})[ \t-]+(\d{3})\b/g, '$1$2').split(/[\s,;]+/).filter(Boolean);
  const read = parts.map((p) => parseCodes(p).codes[0]); // one at a time: parseCodes stops at the limit
  return read.every(Boolean) ? [...new Set(read)] : [];
}

const squash = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const words = (s) => s.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);

// Courses whose code starts with the query, then those with every word of it in their title.
export function searchCourses(list, query, limit = 8) {
  const q = squash(String(query || ''));
  if (q.length < 2) return { found: [], more: false };
  const qWords = words(query);
  const byCode = [];
  const byTitle = [];
  for (const c of list) {
    if (c.code.startsWith(q)) byCode.push(c);
    else {
      const t = words(c.title);
      if (qWords.every((w) => t.some((x) => x.startsWith(w)))) byTitle.push(c);
    }
  }
  const all = [...byCode, ...byTitle];
  return { found: all.slice(0, limit), more: all.length > limit };
}

// picks with codes added, up to the limit. full: some didn't fit.
export function addPicks(picks, codes) {
  const all = [...new Set([...picks, ...codes])];
  return { picks: all.slice(0, MAX_CODES), full: all.length > MAX_CODES };
}
