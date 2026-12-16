// The course result in search (#37, decisions.md D28): lecture venues, exam papers, each with
// "Take me there", and "Add to My exams". search.js owns where it goes and when it redraws.
// The index number is read on the phone to pick the student's exam room; it is never sent.

import { loadStore, saveStore, STORE_KEY, chosenVenue, sittingFor, fmtDate, fmtTime, relDay, titleCase } from './exams-core.js';
import { courseVenues, examsToShow, examsNote, addCourse } from './course-core.js';

const DAY_NAMES = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c) node.append(c);
  return node;
}

function storage() {
  try { return window.localStorage; } catch { return undefined; }
}

const goBtn = (label, onclick) => el('button', { type: 'button', class: 'cr-go', onclick, 'aria-label': label, text: 'Take me there' });
const roomText = (room) => (room ? (/^\d/.test(room) ? `Room ${room}` : room) : '');

// deps:
//   code, title (from courses.json, or null: then only the code shows), places, venuesData
//   (course-venues.json), result (exams lookup result or null while loading)
//   now, go(place, room) routes there, roomFor(name, placeId) -> room-code room or null
//   retry() asks again after a failure, onAdded() redraws after "Add to My exams"
export function courseCard({ code, title = null, places, venuesData, result, now, go, roomFor, retry, note }) {
  const byId = new Map((places || []).map((p) => [p.id, p]));
  const card = el('article', { class: 'cr', 'aria-labelledby': `cr-h-${code}` });
  card.append(el('p', { class: 'cr-eyebrow', text: 'Course' }), el('h2', { id: `cr-h-${code}`, class: 'cr-code', text: code }));
  if (title) card.append(el('p', { class: 'cr-title', text: title }));

  // Lectures: from the team's table, when it has this course.
  card.append(el('h3', { class: 'cr-head', text: 'Lectures' }));
  const lectures = courseVenues(code, venuesData).filter((v) => byId.has(v.place_id));
  if (!lectures.length) {
    card.append(el('p', { class: 'cr-empty', text: 'Lecture room not added yet.' }));
  } else {
    const ul = el('ul', { class: 'cr-list' });
    for (const v of lectures) {
      const place = byId.get(v.place_id);
      const when = [v.day && DAY_NAMES[v.day], v.time && fmtTime(v.time)].filter(Boolean).join(', ');
      const where = [place.name, roomText(v.room)].filter(Boolean).join(' · ');
      ul.append(
        el(
          'li',
          { class: 'cr-item' },
          el('span', { class: 'cr-text' }, el('span', { class: 'cr-when', text: `${v.kind[0].toUpperCase()}${v.kind.slice(1)}${when ? ` · ${when}` : ''}` }), el('span', { class: 'cr-where', text: where })),
          goBtn(`Take me there: ${where}`, () => go(place, v.room ? roomFor(`${place.name} ${v.room}`, place.id) : null)),
        ),
      );
    }
    card.append(ul);
  }

  // Exams: from /api/exams.
  card.append(el('h3', { class: 'cr-head', text: 'Exams' }));
  const msg = examsNote(code, result);
  const index = loadStore(storage()).index; // on this phone only
  if (result && !result.error && result.papers.length) {
    const { papers, past } = examsToShow(result.papers, now);
    if (past) card.append(el('p', { class: 'cr-hint', text: 'No exams coming up. The last ones were:' }));
    const ul = el('ul', { class: 'cr-list' });
    for (const p of papers) {
      const { venue } = chosenVenue(p, index);
      const venues = venue ? [venue] : [...new Map((p.venues || []).filter((v) => v.place_id).map((v) => [v.place_id, v])).values()];
      const rel = relDay(p.date, now);
      const li = el(
        'li',
        { class: 'cr-item cr-paper' },
        el(
          'span',
          { class: 'cr-text' },
          el('span', { class: 'cr-when', text: [fmtDate(p.date), fmtTime(p.time), past ? null : rel].filter(Boolean).join(' · ') }),
          el('span', { class: 'cr-where', text: p.code !== code ? `${p.code}` : titleCase(p.title) }),
          sittingFor(p, index) === 'not_mine' ? el('span', { class: 'cr-hint', text: 'Not your batch' }) : null,
        ),
      );
      const rooms = el('div', { class: 'cr-rooms' });
      for (const v of venues.slice(0, 3)) {
        const place = byId.get(v.place_id);
        if (!place) continue;
        rooms.append(
          el('div', { class: 'cr-room' }, el('span', { class: 'cr-room-name', text: v.name }), goBtn(`Take me there: ${v.name}`, () => go(place, roomFor(v.name, place.id)))),
        );
      }
      if (!rooms.childElementCount) rooms.append(el('p', { class: 'cr-hint', text: (p.venues || []).length ? 'This room isn’t on the map.' : 'No room listed yet.' }));
      li.append(rooms);
      ul.append(li);
    }
    card.append(ul);
  } else {
    card.append(el('p', { class: result && result.error ? 'cr-empty cr-calm' : 'cr-empty', role: 'status', text: msg }));
    if (result && result.error) card.append(el('button', { type: 'button', class: 'pill-btn cr-retry', text: 'Try again', onclick: retry }));
  }

  // Add to My exams.
  if (result && !result.error) {
    const added = el('p', { class: 'cr-hint', role: 'status', text: note || '' });
    card.append(
      el('button', {
        type: 'button',
        class: 'cr-add',
        text: 'Add to My exams',
        onclick: () => {
          const store = loadStore(storage());
          const out = addCourse(store, code, result.papers);
          if (!saveStore(storage(), out.store)) {
            added.textContent = 'This phone isn’t saving data for this site, so it couldn’t be added.';
            return;
          }
          // My exams reloads on a storage event, as when another tab changes the list.
          try { window.dispatchEvent(new StorageEvent('storage', { key: STORE_KEY })); } catch { /* old browser: it loads next time */ }
          added.textContent = out.full
            ? `My exams already has ${store.codes.length} course codes, so ${code} wasn’t added to the list, but its papers were.`
            : out.added ? `Added ${out.added} paper${out.added === 1 ? '' : 's'} to My exams.` : `${code} is in My exams.`;
        },
      }),
      added,
    );
  }
  return card;
}

