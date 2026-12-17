// The course part of My exams' setup card (#70, decisions.md D30): subject and level, their
// courses to tick, and one search box for any other course, by title or by code.
// exams.js owns the form, what is saved, and "Add a paper by hand".

import { loadCourses } from './state.js';
import { titleCase, MAX_CODES } from './exams-core.js';
import { subjectOptions, levelOptions, coursesFor, searchCourses, codesTyped, addPicks, REQUIRED } from './course-pick-core.js';

let list = null; // data/courses.json, once loaded (165 KB, so only when the screen is open)

// deps:
//   el, btn       exams.js's DOM helpers
//   draft         { picks: [code], query } kept by exams.js across redraws; changed here
//   subject, level, onSubject({ subject, level })
//   active        false while the screen is hidden: the list isn't loaded then
//   byHand(title) opens "Add a paper by hand"
export function coursePicker({ el, btn, draft, subject, level, onSubject, active, byHand }) {
  const chosen = el('div', { class: 'pk-chosen' });
  const said = el('p', { class: 'ex-hint pk-said', role: 'status' });
  const courses = el('div', { class: 'pk-courses' });
  const results = el('div', { class: 'pk-results' });
  const subjectEl = el('select', { id: 'ex-subject', class: 'ex-input' });
  const levelEl = el('select', { id: 'ex-level', class: 'ex-input' });
  const search = el('input', {
    id: 'ex-codes', class: 'ex-input', type: 'text', value: draft.query, placeholder: 'e.g. critical thinking, or DCIT204',
    autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search',
  });
  const root = el(
    'div',
    { class: 'pk' },
    el('div', { class: 'ex-row' },
      el('div', { class: 'ex-field' }, el('label', { for: 'ex-subject', class: 'ex-label', text: 'Subject' }), subjectEl),
      el('div', { class: 'ex-field' }, el('label', { for: 'ex-level', class: 'ex-label', text: 'Level' }), levelEl)),
    courses,
    el('label', { for: 'ex-codes', class: 'ex-label', text: 'Find any other course by title or code' }),
    search,
    results,
    chosen,
    said,
  );

  const FULL = `Up to ${MAX_CODES} courses at a time.`;

  // After any change to the picks: the chips and every tick box, without redrawing the lists
  // (that would lose the keyboard's place).
  function sync(message = '') {
    chosen.replaceChildren(
      el('p', { class: 'ex-label', text: draft.picks.length ? `Your courses (${draft.picks.length})` : 'No courses picked yet' }),
      draft.picks.length
        ? el('ul', { class: 'pk-chips', 'aria-label': 'Your courses' }, ...draft.picks.map((code) =>
          el('li', {}, btn(`${code} ✕`, () => { remove(code); search.focus({ preventScroll: true }); }, 'pk-chip', { 'aria-label': `Remove ${code}` }))))
        : '',
    );
    for (const box of root.querySelectorAll('input[data-code]')) box.checked = draft.picks.includes(box.dataset.code);
    said.textContent = message;
  }
  function add(codes) {
    const out = addPicks(draft.picks, codes);
    draft.picks = out.picks;
    sync(out.full ? FULL : '');
    return !out.full;
  }
  function remove(code) {
    draft.picks = draft.picks.filter((c) => c !== code);
    sync();
  }
  function addTyped(codes) {
    if (!add(codes)) return;
    draft.query = search.value = '';
    drawResults();
    search.focus();
  }

  const rows = (items, label) =>
    el('ul', { class: 'pk-list', 'aria-label': label }, ...items.map((c) => {
      const box = el('input', { type: 'checkbox', 'data-code': c.code, onchange: () => (box.checked ? add([c.code]) : remove(c.code)) });
      box.checked = draft.picks.includes(c.code);
      return el('li', {}, el('label', { class: 'pk-row' }, box,
        el('span', { class: 'pk-text' }, el('span', { class: 'pk-title', text: titleCase(c.title) }), el('span', { class: 'pk-code', text: c.code }))));
    }));

  function drawCourses() {
    if (!list) return;
    if (!subject || !level) {
      courses.replaceChildren(el('p', { class: 'ex-hint', text: 'Choose both to see your courses, then tick the ones you take.' }));
      return;
    }
    const mine = coursesFor(list, subject, level);
    const required = subject === REQUIRED ? [] : coursesFor(list, REQUIRED, level);
    courses.replaceChildren(
      mine.length
        ? rows(mine, `${subject} Level ${level} courses`)
        : el('p', { class: 'ex-hint', text: `Our list has no ${subject} courses for Level ${level}. Find yours below.` }),
      required.length
        ? el('details', { class: 'ex-fold' },
          el('summary', { class: 'ex-fold-sum', text: `University required courses, Level ${level} (${required.length})` }),
          rows(required, 'University required courses'))
        : '',
    );
  }

  function drawResults() {
    const typed = codesTyped(draft.query);
    const { found, more } = list ? searchCourses(list, draft.query) : { found: [], more: false };
    const known = typed.length === 1 && found.some((c) => c.code === typed[0]);
    const parts = [];
    if (found.length) parts.push(rows(found, 'Courses found'));
    if (more) parts.push(el('p', { class: 'ex-hint', text: 'Keep typing to see fewer.' }));
    if (typed.length && !known) {
      if (list && typed.length === 1) parts.push(el('p', { class: 'ex-hint', text: `${typed[0]} isn’t in our list, but you can still add it.` }));
      parts.push(btn(`Add ${typed.length === 1 ? typed[0] : `${typed.length} courses`}`, () => addTyped(typed), 'pill-btn pk-add'));
    } else if (list && !found.length && draft.query.trim().length > 1) {
      parts.push(
        el('p', { class: 'ex-hint', text: 'Not in our list. Type its code, like DCIT204, or add the paper yourself.' }),
        btn('Add a paper by hand', () => byHand(draft.query.trim()), 'pill-btn pk-add'),
      );
    }
    results.replaceChildren(...parts);
  }

  function drawSelects() {
    const option = (value, text) => el('option', { value, text });
    subjectEl.replaceChildren(option('', 'Choose'), ...(list ? subjectOptions(list).map((s) => option(s.id, s.label)) : []));
    levelEl.replaceChildren(option('', 'Choose'), ...(list ? levelOptions(list).map((l) => option(l, String(l))) : []));
    subjectEl.value = subject;
    levelEl.value = level ? String(level) : '';
    subjectEl.disabled = levelEl.disabled = !list;
  }

  function load() {
    courses.replaceChildren(el('p', { class: 'ex-hint', text: 'Loading the course list…' }));
    loadCourses().then((all) => {
      list = all;
      draw();
    }).catch(() => {
      courses.replaceChildren(
        el('p', { class: 'ex-hint', text: 'The course list couldn’t load. You can still type course codes below.' }),
        btn('Try again', load, 'link-btn'),
      );
    });
  }

  const draw = () => { drawSelects(); drawCourses(); drawResults(); };

  const pickSubject = () => {
    subject = subjectEl.value;
    level = Number(levelEl.value) || null;
    onSubject({ subject, level });
    drawCourses();
  };
  subjectEl.addEventListener('change', pickSubject);
  levelEl.addEventListener('change', pickSubject);
  search.addEventListener('input', () => { draft.query = search.value; drawResults(); });
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // Enter adds a typed code; it doesn't send the form
    const typed = codesTyped(draft.query);
    if (typed.length) addTyped(typed);
  });

  draw();
  sync();
  if (!list && active) load();
  return root;
}
