import { tr } from '../i18n.js';
import { $, E, opt } from './ui.js';

let saveModal = null;
let modalEpoch = 0;
let busy = false;

function openModal(title, html, save, label = tr('저장'), { variant = '', headerActions = '' } = {}) {
  modalEpoch++;
  const modal = $('#modal');
  modal.dataset.variant = variant;
  const actions = $('#modalHeaderActions');
  actions.innerHTML = headerActions;
  actions.hidden = !headerActions;
  const heading = $('#modalTitle');
  heading.textContent = title;
  heading.title = variant === 'task' ? title : '';
  $('#modalBody').innerHTML = html;
  $('#modalError').textContent = '';
  $('#modalSubmit').textContent = label;
  $('#modalSubmit').disabled = false;
  saveModal = save;
  modal.showModal();
  $('#modalContent').scrollTop = 0;
}
function closeModal() {
  modalEpoch++;
  $('#modal').close();
  saveModal = null;
}
const val = (id) => $('#' + id).value,
  field = (label, html) => `<label class="field">${E(label)}${html}</label>`,
  input = (id, v = '', type = 'text', required = false) =>
    `<input id="${id}" type="${type}" value="${E(v)}" ${required ? 'required' : ''}>`,
  area = (id, v = '', required = false) =>
    `<textarea id="${id}" ${required ? 'required' : ''}>${E(v)}</textarea>`;
const select = (id, values, v) => `<select id="${id}">${opt(values, v)}</select>`;
function readFile(file, limit) {
  return new Promise((resolve, reject) => {
    if (!file || file.size > limit || file.size === 0)
      return reject(Error(tr('파일 크기 또는 선택을 확인하세요.')));
    const r = new FileReader();
    r.onerror = () => reject(Error(tr('파일 읽기 실패')));
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.readAsDataURL(file);
  });
}
async function aiButton(b, fn) {
  const old = b.textContent,
    epoch = modalEpoch;
  b.disabled = true;
  b.textContent = tr('AI 처리 중…');
  $('#modalError').textContent = '';
  try {
    await fn(() => epoch === modalEpoch && $('#modal').open);
  } catch (e) {
    if (epoch === modalEpoch) $('#modalError').textContent = tr(e.message);
  } finally {
    b.disabled = false;
    b.textContent = old;
  }
}
export { openModal, closeModal, val, field, input, area, select, readFile, aiButton };

export function bindModal() {
  $('#cancelModal').onclick = $('#closeModal').onclick = closeModal;
  $('#modal').addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!busy) closeModal();
  });

  $('#modalForm').onsubmit = async (event) => {
    event.preventDefault();
    if (!saveModal || busy) return;
    busy = true;
    const buttons = [$('#modalSubmit'), $('#cancelModal'), $('#closeModal')];
    buttons.forEach((button) => {
      button.disabled = true;
    });
    $('#modalError').textContent = '';
    try {
      await saveModal();
      closeModal();
    } catch (error) {
      $('#modalError').textContent = tr(error.message);
    } finally {
      busy = false;
      buttons.forEach((button) => {
        button.disabled = false;
      });
    }
  };
}
