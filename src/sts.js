// Read UG's Student Timetable System (STS) exam pages (#38). Pure: no network, no DOM.
// STS: https://sts.ug.edu.gh/timetable/generate?course_code[]=DCIT204&course_code[]=DCIT208
// Each paper is one table row: [code - title, "August 31, 2026", "7:30 am", <ul> of "venue | range"].
// The valid codes are the <option> values of the page's course_code[] select.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

export function decodeEntities(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

function text(html) {
  return decodeEntities(String(html).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// "August 31, 2026" -> "2026-08-31"; null if it doesn't read as a date.
export function parseDate(s) {
  const m = String(s).trim().match(/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (!m) return null;
  const month = MONTHS.findIndex((name) => name.startsWith(m[1].toLowerCase()) && m[1].length >= 3);
  if (month < 0) return null;
  return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

// "7:30 am" -> "07:30", "3:00 pm" -> "15:00", "12:00 pm" -> "12:00"; null if unreadable.
export function parseTime(s) {
  const m = String(s).trim().match(/^(\d{1,2})[:.](\d{2})\s*([ap])\.?m\.?$/i);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === 'p') h += 12;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

// One venue item, "UGCS Lab 4A | 22383156-22388774", "Akuafo Hall Lab | 10980665 - 22273207",
// "J.R.A ICT CENTER | (22496616 - 22496673)" or "CENTRAL CAFETERIA |" (no range).
// from/to are strings (index numbers), or null when STS gives no range.
export function parseVenue(item) {
  const t = text(item);
  const bar = t.lastIndexOf('|');
  const name = (bar >= 0 ? t.slice(0, bar) : t).trim();
  const tail = bar >= 0 ? t.slice(bar + 1) : '';
  const range = tail.match(/(\d{5,})\s*-\s*(\d{5,})/);
  return { name, from: range ? range[1] : null, to: range ? range[2] : null };
}

function parseVenues(cell) {
  const items = cell.match(/<li[^>]*>[\s\S]*?<\/li>/gi);
  if (items) return items.map(parseVenue).filter((v) => v.name);
  // No list: fall back to "name | range name | range …" as plain text.
  const t = text(cell);
  const out = [];
  const re = /([^|]+?)\s*\|\s*(\(?\s*(\d{5,})\s*-\s*(\d{5,})\s*\)?)?/g;
  for (let m; (m = re.exec(t)); ) out.push({ name: m[1].trim(), from: m[3] || null, to: m[4] || null });
  return out.filter((v) => v.name);
}

// html: an STS generate page. Returns [{ code, title, date, time, venues: [{ name, from, to }] }].
export function parseSchedule(html) {
  const papers = [];
  const rows = String(html).match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
  for (const tr of rows) {
    const cells = tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi);
    if (!cells || cells.length < 4) continue;
    const course = text(cells[0]);
    const dash = course.indexOf(' - ');
    papers.push({
      code: (dash >= 0 ? course.slice(0, dash) : course).trim(),
      title: dash >= 0 ? course.slice(dash + 3).trim() : '',
      date: parseDate(text(cells[1])),
      time: parseTime(text(cells[2])),
      venues: parseVenues(cells[3]),
    });
  }
  return papers;
}

// The <option> values of the course_code[] select. STS writes them unquoted
// (<option value=UGBS104-Main Campus batch 1>), so a value is cut at its first space,
// exactly as a browser reads it; the label is kept to spot those.
export function parseOptions(html) {
  const select = String(html).match(/<select[^>]*name=["']?course_code\[\][^>]*>([\s\S]*?)<\/select>/i);
  if (!select) return [];
  const out = [];
  const re = /<option\b([^>]*)>([^<]*)/gi;
  for (let m; (m = re.exec(select[1])); ) {
    const attr = m[1].match(/value\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const label = decodeEntities(m[2]).trim();
    const value = attr ? decodeEntities(attr[1] ?? attr[2] ?? attr[3]).trim() : label;
    if (label) out.push({ value, label });
  }
  return out;
}

// The plain course codes an STS code covers: "UGRC210-Batch-1" -> [UGRC210],
// "DCIT216/DCIT206-Batch 1" -> [DCIT216, DCIT206], "PAHS/PADM411" -> [PAHS411, PADM411],
// "chem112/114- CHS" -> [CHEM112, CHEM114].
export function baseCodes(stsCode) {
  const head = String(stsCode).split('-')[0].toUpperCase().replace(/\s+/g, '');
  const parts = head.split('/').filter(Boolean);
  const letters = (parts.find((p) => /^[A-Z]+/.test(p)) || '').match(/^[A-Z]*/)[0];
  const digits = ([...parts].reverse().find((p) => /\d{3}$/.test(p)) || '').match(/\d*$/)[0];
  return parts.map((p) => {
    if (/^[A-Z]{3,5}\d{3}$/.test(p)) return p;
    if (/^\d{3}$/.test(p) && letters) return letters + p;
    if (/^[A-Z]{3,5}$/.test(p) && digits) return p + digits;
    return p;
  });
}

// html: any STS generate page (it carries the full option list). codes: what the student typed,
// e.g. ['DCIT204', 'UGRC210']. A plain code covers itself (if STS lists it) and every batch
// option of that course. Returns:
//   request:     STS codes to ask for, de-duplicated, in option order after the plain codes
//   unknown:     typed codes STS does not list at all
//   unreachable: batch options STS lists but cannot serve (their value has a space, see parseOptions)
//   unreachableFor: typed codes with at least one unreachable option
//   owner:       Map STS code (upper case) -> typed code it was requested for
export function expandCodes(html, codes) {
  const options = parseOptions(html);
  const request = [];
  const unknown = [];
  const unreachable = [];
  const unreachableFor = new Set();
  const owner = new Map();
  const add = (stsCode, typed) => {
    const key = stsCode.toUpperCase();
    if (owner.has(key)) return;
    owner.set(key, typed);
    request.push(stsCode);
  };
  for (const typed of codes) {
    const want = typed.toUpperCase();
    let found = false;
    for (const { value, label } of options) {
      const exact = label.toUpperCase() === want;
      const batch = !exact && !want.includes('-') && label.toUpperCase() !== want && baseCodes(label).includes(want);
      if (!exact && !batch) continue;
      found = true;
      if (value !== label) {
        unreachable.push(label);
        unreachableFor.add(typed);
      } else add(value, typed);
    }
    if (!found) unknown.push(typed);
  }
  return { request, unknown, unreachable: [...new Set(unreachable)], unreachableFor, owner };
}
