import { tr } from '../i18n.js';

let toastTimer;

const $ = (s) => document.querySelector(s),
  E = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[c],
    );

const opt = (values, selected, label = tr) =>
  values
    .map((v) => `<option value="${E(v)}" ${v === selected ? 'selected' : ''}>${E(label(v))}</option>`)
    .join('');
const btn = (label, act, id = '', cls = '') =>
  `<button type="button" ${cls ? `class="${cls}" ` : ''}data-act="${act}" data-id="${E(id)}">${E(label)}</button>`;
const blank = (s) => `<div class="blank">${E(tr(s))}</div>`;
const byId = (xs, id) => xs.find((x) => x.id === id);
function toast(s, error = false) {
  const t = $('#toast');
  t.textContent = s;
  t.className = 'show' + (error ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), 3800);
}

const homeCardHeader = (title, action = '') => `<header class="home-card-header"><h2>${E(title)}</h2>${action}</header>`;

export { $, E, opt, btn, blank, byId, toast, homeCardHeader };
