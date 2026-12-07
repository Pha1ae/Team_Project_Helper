import { actionMenu, dangerMenuItem, menuItem } from '../core/action-popover.js';
import { tr } from '../i18n.js';
import { E, btn, blank, $, toast } from '../core/ui.js';
import { data, view, memberName } from '../core/state.js';
import { projectFile } from '../core/project-paths.js';
import { action } from '../core/api.js';
import { openModal, field, input, area, val, readFile } from '../core/dialog.js';

export function chooseNote(id) {
  view.noteId = id;
  view.noteDetail = true;
}

function noteSections(body) {
  const headings = /^(?:#{1,4}\s*)?(논의 내용|결정 사항|관련 자료|Discussion|Decisions|Related resources)\s*[:：]?\s*$/gmi;
  const marks = [...body.matchAll(headings)];
  if (!marks.length) return `<div class="note-section"><h3>${tr('논의 내용')}</h3><p>${E(body)}</p></div>`;
  const result = [];
  if (marks[0].index > 0 && body.slice(0, marks[0].index).trim())
    result.push([tr('논의 내용'), body.slice(0, marks[0].index).trim()]);
  marks.forEach((m, i) => result.push([tr(m[1]), body.slice(m.index + m[0].length, marks[i + 1]?.index ?? body.length).trim()]));
  return result.filter(([, value]) => value).map(([title, value]) =>
    `<div class="note-section"><h3>${E(title)}</h3><p>${E(value)}</p></div>`
  ).join('');
}

function noteReader(note) {
  if (!note) return '';
  return `<article class="note-reader">
    <header class="note-reader-heading">
      ${btn(tr('기록 목록으로'), 'note-list', '', 'notes-back')}
      <div class="note-title">
        <h2 id="noteDetailTitle" tabindex="-1">${E(note.title)}</h2>
        <p class="note-byline"><time datetime="${E(note.date)}">${E(note.date)}</time> · ${E(memberName(note.author))}</p>
      </div>
      <div class="note-tools">${btn(tr('AI로 정리'), 'review-note', note.id, 'button-tonal')}
        ${actionMenu('note-actions', tr('기록 옵션'), menuItem(tr('수정'), { act: 'edit-note', id: note.id, icon: 'edit' }) + dangerMenuItem(tr('삭제'), { act: 'delete-note', id: note.id }))}</div>
    </header>
    <div class="note-copy" data-scroll-area="note-${E(note.id)}">
      ${note.body ? noteSections(note.body) : ''}
      ${note.attachments?.length ? `<section class="note-section"><h3>${tr('첨부 파일')}</h3><ul>${note.attachments.map(file =>
        `<li><a href="${E(projectFile(file.id))}" download>${E(file.name)}</a></li>`).join('')}</ul></section>` : ''}
      ${note.original_body ? `<details class="note-original"><summary>${tr('원본 보기')}</summary><p>${E(note.original_body)}</p></details>` : ''}
    </div>
  </article>`;
}

export function notes() {
  const sorted = [...data.notes].reverse().sort((a, b) => b.date.localeCompare(a.date));
  const selected = sorted.find((note) => note.id === view.noteId) || sorted[0];
  const showDetail = selected && view.noteDetail && view.noteId === selected.id;
  return `<div class="notes-layout${showDetail ? ' notes-detail-active' : ''}">
    <section class="notes-list" aria-label="${E(tr('기록 목록'))}">
      <div class="notes-list-bar"><span class="note-total">${tr('전체 기록')} <strong>${sorted.length}</strong></span>
        ${btn(tr('+ 새 기록'), 'new-note', '', 'primary')}</div>
      ${sorted.length ? `<ul data-scroll-area="note-list">${sorted.map((note) => `<li data-motion-key="${E(note.id)}">
        <button type="button" data-act="select-note" data-id="${E(note.id)}" ${note === selected ? 'aria-current="true"' : ''}>
          <strong>${E(note.title)}</strong>
          <small class="note-meta"><time datetime="${E(note.date)}">${E(note.date)}</time> · ${E(memberName(note.author))}</small>
        </button></li>`).join('')}</ul>` : blank(tr('아직 회의 기록이 없습니다.'))}
    </section>
    ${noteReader(selected)}
  </div>`;
}

export function noteDialog(note = null) {
  const current = note?.attachments || [];
  const uploadLimit = 10 * 1024 * 1024;
  openModal(
    tr(note ? '회의 기록 수정' : '회의 기록 추가'),
    field(tr('회의 제목'), input('nTitle', note?.title || '', 'text', true)) +
    field(tr('회의 날짜'), input('nDate', note?.date || view.today, 'date', true)) +
    field(tr('텍스트 파일 가져오기'), '<input id="nFile" type="file" accept=".txt,text/plain">') +
    `<small>${tr('녹음은 먼저 텍스트로 변환한 뒤 붙여 넣거나 .txt로 등록하세요.')}</small>` +
    field(tr('회의 메모'), area('nBody', note?.body || '')) +
    field(tr('첨부 파일'), '<input id="noteAttachments" type="file" multiple>') +
    `<small>${tr('첨부 파일은 최대 5개, 한 번에 총 10MB까지 등록할 수 있습니다.')}</small>` +
    current.map(file => `<label class="row note-attachment-remove"><input type="checkbox" value="${E(file.id)}"> ${tr('삭제')}: ${E(file.name)}</label>`).join(''),
    async () => {
      if ($('#nFile').disabled) throw Error(tr('파일을 읽는 중입니다.'));
      const files = [...$('#noteAttachments').files];
      const removeAttachments = [...document.querySelectorAll('.note-attachment-remove input:checked')].map(input => input.value);
      if (current.length - removeAttachments.length + files.length > 5) {
        throw Error(tr('첨부 파일은 최대 5개까지 등록할 수 있습니다.'));
      }
      if (files.some(file => !file.size) || files.reduce((total, file) => total + file.size, 0) > uploadLimit) {
        throw Error(tr('파일은 10MB 이하만 가능합니다.'));
      }
      const attachments = [];
      for (const file of files) attachments.push({ name: file.name, content: await readFile(file, uploadLimit) });
      await action('note_save', { id: note?.id, title: val('nTitle'), date: val('nDate'), body: val('nBody'), attachments, removeAttachments },
        (state) => chooseNote(note?.id || state.notes.at(-1).id));
      toast(tr('회의 기록을 저장했습니다.'));
    },
  );
  $('#nFile').onchange = async (event) => {
    const input = event.target;
    const file = input.files[0];
    if (!file) return;
    const error = $('#modalError');
    input.disabled = true;
    error.textContent = '';
    try {
      if (!/\.txt$/i.test(file.name) || file.size > 64 * 1024) {
        throw Error(tr('64KB 이하의 .txt 파일을 선택하세요.'));
      }
      const body = await file.text();
      if (!body.trim() || body.length > 16000)
        throw Error(tr('회의 메모는 1~16000자로 입력하세요.'));
      if (!input.isConnected) return;
      $('#nBody').value = body;
      if (!val('nTitle')) $('#nTitle').value = file.name.replace(/\.txt$/i, '').slice(0, 200);
    } catch (e) {
      if (input.isConnected) error.textContent = tr(e.message);
    } finally {
      input.disabled = false;
    }
  };
}
