// Setting up My exams, one question at a time (#70, decisions.md D30):
//   1 'dept'     the student's department, from a list
//   2 'courses'  their level, then the courses to tick, and a search for any other course
//   3 'finish'   the courses picked, and the index number (optional)
// exams.js owns what is saved, the exam lookup, and "Add a paper by hand".

import { loadCourses } from './state.js';
import { titleCase, MAX_CODES } from './exams-core.js';
import { department, findDepartments, levelsFor, coursesFor, searchCourses, codesTyped, addPicks, isOldCode } from './course-pick-core.js';

export const STEPS = ['dept', 'courses', 'finish'];
const FULL = `You can pick up to ${MAX_CODES} courses.`;
const icon = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CHEVRON = icon('M9.5 6l6 6-6 6');
const CROSS = icon('M6.5 6.5l11 11M17.5 6.5l-11 11');

let list = null; // data/courses.json, once loaded (165 KB, so only when a step needs it)

// deps:
//   el, btn   exams.js's DOM helpers
//   draft     { step, dept, level, picks: [code], query, index, error }: kept by exams.js, changed here
//   go(step)  shows another step
//   byHand(title), onFinish()
//   busy      the exam lookup is running
export function setupStep(deps) {
  const { el, draft } = deps;
  const body = { dept: deptStep, courses: coursesStep, finish: finishStep }[draft.step](deps);
  return el(
    'section',
    { class: 'pk', 'aria-labelledby': 'pk-title' },
    el('p', { class: 'pk-step', text: `Step ${STEPS.indexOf(draft.step) + 1} of ${STEPS.length}` }),
    ...body,
  );
}

const heading = (el, text) => el('h3', { id: 'pk-title', class: 'pk-h', tabindex: '-1', text });

// ---------------------------------------------------------------- 1. department

function deptStep({ el, draft, go }) {
  const box = el('div');
  const search = el('input', {
    id: 'ex-dept', class: 'ex-input pk-search', type: 'search', placeholder: 'Search, e.g. economics or IT',
    'aria-label': 'Search departments', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search',
  });
  const choose = (d) => {
    draft.dept = d.id;
    go('courses');
  };
  const row = (d) =>
    el('li', {}, el(
      'button',
      { type: 'button', class: 'pk-dept', onclick: () => choose(d), 'aria-current': d.id === draft.dept ? 'true' : null },
      el('span', { text: d.name }),
      el('span', { class: 'pk-chev', html: CHEVRON }),
    ));
  const draw = () => {
    const found = findDepartments(search.value);
    box.replaceChildren(...(found.length
      ? found.flatMap(({ school, departments }) => [el('h4', { class: 'pk-group', text: school }), el('ul', { class: 'pk-list' }, ...departments.map(row))])
      : [el('p', { class: 'pk-empty', text: 'No department by that name. Try a shorter word, or your programme.' })]));
  };
  search.addEventListener('input', draw);
  search.addEventListener('keydown', (e) => {
    const found = findDepartments(search.value).flatMap((s) => s.departments);
    if (e.key === 'Enter' && found.length === 1) choose(found[0]);
  });
  draw();
  return [heading(el, 'What’s your department?'), search, box];
}

// ---------------------------------------------------------------- 2. courses

function coursesStep({ el, btn, draft, go, byHand }) {
  const dept = department(draft.dept);
  const levels = el('div', { class: 'pk-levels', role: 'group', 'aria-label': 'Your level' });
  const courses = el('div');
  const results = el('div', { class: 'pk-results' });
  const said = el('p', { class: 'pk-said', role: 'status' });
  const next = btn('', () => go('finish'), 'ex-primary');
  const search = el('input', {
    id: 'ex-codes', class: 'ex-input', type: 'text', value: draft.query, placeholder: 'e.g. critical thinking, or UGRC150',
    autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search',
  });
  const root = el(
    'div',
    {},
    levels,
    courses,
    el('label', { for: 'ex-codes', class: 'pk-group pk-other', text: 'Another course? Search by title or code' }),
    search,
    results,
  );

  // After any change to the picks: the button and every tick box, without redrawing the lists
  // (that would lose the keyboard's place).
  function sync(message = '') {
    const n = draft.picks.length;
    next.textContent = n ? `Next: ${n} course${n === 1 ? '' : 's'} picked` : 'Tick your courses';
    next.disabled = !n;
    for (const box of root.querySelectorAll('input[data-code]')) box.checked = draft.picks.includes(box.dataset.code);
    said.textContent = message;
  }
  function add(codes) {
    const out = addPicks(draft.picks, codes);
    draft.picks = out.picks;
    sync(out.full ? FULL : '');
    return !out.full;
  }
  function addTyped(codes) {
    if (!add(codes)) return;
    draft.query = search.value = '';
    drawResults();
    sync(`Added ${codes.join(', ')}.`);
    search.focus();
  }

  function row(c) {
    const box = el('input', { type: 'checkbox', 'data-code': c.code });
    box.checked = draft.picks.includes(c.code);
    box.addEventListener('change', () => {
      if (box.checked) {
        add([c.code]);
        return;
      }
      draft.picks = draft.picks.filter((x) => x !== c.code);
      sync();
    });
    return el('li', {}, el(
      'label',
      { class: 'pk-row' },
      el(
        'span',
        { class: 'pk-text' },
        el('span', { class: 'pk-title', text: titleCase(c.title) }),
        el('span', { class: 'pk-code', text: isOldCode(c.code) ? `${c.code} · older code` : c.code }),
      ),
      box,
    ));
  }
  const rows = (items, label) => el('ul', { class: 'pk-list', 'aria-label': label }, ...items.map(row));
  const fold = (items, label) =>
    (items.length ? [el('details', { class: 'ex-fold' }, el('summary', { class: 'ex-fold-sum', text: `${label} (${items.length})` }), rows(items, label))] : []);

  function drawLevels() {
    levels.replaceChildren(...levelsFor(list, dept).map((l) =>
      btn(String(l), () => {
        draft.level = l;
        drawLevels();
        drawCourses();
        levels.querySelector('[aria-pressed=true]').focus({ preventScroll: true });
      }, 'pk-level', { 'aria-pressed': String(l === draft.level), 'aria-label': `Level ${l}` })));
  }

  function drawCourses() {
    if (!draft.level) {
      courses.replaceChildren(el('p', { class: 'pk-empty', text: 'Tap your level to see your courses.' }));
      return;
    }
    const { main, required, old } = coursesFor(list, dept, draft.level);
    const parts = [];
    for (const g of main) {
      if (main.length > 1) parts.push(el('h4', { class: 'pk-group', text: `${g.letters} courses` }));
      parts.push(rows(g.courses, `${g.letters} courses, Level ${draft.level}`));
    }
    if (!main.length) parts.push(el('p', { class: 'pk-empty', text: `We don’t have Level ${draft.level} courses for ${dept.name} yet. Search for yours below.` }));
    courses.replaceChildren(
      ...parts,
      ...fold(required, 'University required courses'),
      ...fold(old, `Older ${(dept.old || []).join(' and ')} codes`),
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

  function draw() {
    drawLevels();
    drawCourses();
    drawResults();
  }
  function load() {
    courses.replaceChildren(el('p', { class: 'pk-empty', text: 'Loading the courses…' }));
    loadCourses().then((all) => {
      list = all;
      draw();
    }).catch(() => {
      courses.replaceChildren(
        el('p', { class: 'pk-empty', text: 'The course list couldn’t load. You can still type course codes below.' }),
        btn('Try again', load, 'pill-btn pk-add'),
      );
    });
  }

  search.addEventListener('input', () => { draft.query = search.value; drawResults(); });
  search.addEventListener('keydown', (e) => {
    const typed = codesTyped(draft.query);
    if (e.key === 'Enter' && typed.length) addTyped(typed);
  });

  if (list) draw();
  else {
    drawResults();
    load();
  }
  sync();
  return [
    heading(el, 'Which courses are you taking?'),
    el('p', { class: 'pk-sub' }, el('span', { text: dept.name }), btn('Change', () => go('dept'), 'link-btn', { 'aria-label': 'Change your department' })),
    root,
    el('div', { class: 'pk-bar' }, said, next),
  ];
}

// ---------------------------------------------------------------- 3. check and finish

function finishStep({ el, btn, draft, go, onFinish, busy }) {
  const row = (code) => {
    const known = list && list.find((c) => c.code === code);
    return el(
      'li',
      { class: 'pk-row' },
      el(
        'span',
        { class: 'pk-text' },
        el('span', { class: 'pk-title', text: known ? titleCase(known.title) : code }),
        known ? el('span', { class: 'pk-code', text: code }) : null,
      ),
      el('button', {
        type: 'button', class: 'pk-remove', html: CROSS, 'aria-label': `Remove ${code}`,
        onclick: () => {
          draft.picks = draft.picks.filter((c) => c !== code);
          go(draft.picks.length ? 'finish' : 'courses');
        },
      }),
    );
  };
  const picked = el('ul', { class: 'pk-list pk-check', 'aria-label': 'Your courses' }, ...draft.picks.map(row));
  if (!list) loadCourses().then((all) => { list = all; picked.replaceChildren(...draft.picks.map(row)); }).catch(() => { /* codes alone will do */ });
  const index = el('input', {
    id: 'ex-index', class: 'ex-input', type: 'text', inputmode: 'numeric', value: draft.index, placeholder: 'e.g. 10980665',
    autocomplete: 'off', 'aria-describedby': 'ex-index-hint',
  });
  index.addEventListener('input', () => { draft.index = index.value; });
  return [
    heading(el, 'Check your courses'),
    picked,
    btn('Add or change courses', () => go('courses'), 'link-btn'),
    el(
      'form',
      { onsubmit: (e) => { e.preventDefault(); onFinish(); } },
      el('label', { for: 'ex-index', class: 'pk-group', text: 'Index number (optional)' }),
      index,
      el('p', { id: 'ex-index-hint', class: 'ex-hint', text: 'We use it to find your exam room. It stays on this phone.' }),
      draft.error ? el('p', { class: 'ex-error', role: 'alert', text: draft.error }) : null,
      el('div', { class: 'pk-bar' }, el('button', { type: 'submit', class: 'ex-primary', text: 'Get my exam times', disabled: busy })),
    ),
  ];
}
