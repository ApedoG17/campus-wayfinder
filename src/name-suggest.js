// "Know it by another name?" on a place's card (#41, decisions.md D26). Used by flow.js on the
// "You're at" card and the arrival screen. A suggestion goes to POST /api/name-suggest for the
// team to review. It never changes search by itself. Only the place id and the name are sent.

import { cleanName } from './name-suggest-core.js';

const TIMEOUT_MS = 10000;
let count = 0;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c) node.append(c);
  return node;
}

// "Known as JQB?" uses an alias the place already has, so the student sees what is meant.
export function promptText(place) {
  const alias = (place.aliases || []).find((a) => a && a.length <= 12 && a !== place.name);
  return alias ? `Known by another name, like “${alias}”?` : 'Know it by another name?';
}

export function suggestNameRow(place) {
  count += 1;
  const id = `ns-${count}`;
  const row = el('div', { class: 'ns' });
  const msg = el('p', { class: 'ns-msg', role: 'status' });

  function closed() {
    row.replaceChildren(
      el('button', { type: 'button', class: 'link-btn ns-open', text: promptText(place), onclick: opened, 'aria-label': `Suggest another name for ${place.name}` }),
      msg,
    );
  }

  function opened() {
    msg.textContent = '';
    const input = el('input', {
      id, class: 'ns-input', type: 'text', maxlength: '80', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false',
      enterkeyhint: 'send', 'aria-describedby': `${id}-hint`,
    });
    const err = el('p', { class: 'ns-error', role: 'alert', hidden: true });
    const send = el('button', { type: 'submit', class: 'pill-btn pill-yes', text: 'Send' });
    const form = el(
      'form',
      {
        class: 'ns-form',
        onsubmit: async (e) => {
          e.preventDefault();
          const { name, error } = cleanName(input.value);
          if (error) {
            err.hidden = false;
            err.textContent = error;
            input.focus();
            return;
          }
          send.disabled = true;
          send.textContent = 'Sending…';
          let ok = false;
          try {
            const r = await fetch('/api/name-suggest', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ place_id: place.id, name }),
              signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            ok = r.ok;
          } catch {
            ok = false;
          }
          closed();
          msg.textContent = ok ? 'Thanks, the team will check it.' : 'We couldn’t send that right now. Please try again later.';
        },
      },
      el('label', { for: id, class: 'ns-label', text: `What do you call ${place.name}?` }),
      input,
      el('p', { id: `${id}-hint`, class: 'ns-hint', text: 'The team checks every name before it shows in search. Nothing about you is sent.' }),
      err,
      el('div', { class: 'ns-actions' }, send, el('button', { type: 'button', class: 'pill-btn', text: 'Cancel', onclick: () => { closed(); row.querySelector('.ns-open')?.focus(); } })),
    );
    row.replaceChildren(form);
    input.focus();
  }

  closed();
  return row;
}
