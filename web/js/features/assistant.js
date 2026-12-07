import { tr } from '../i18n.js';
import { action, aiDraft } from '../core/api.js';
import { field } from '../core/dialog.js';
import { data } from '../core/state.js';
import { $, E, opt, homeCardHeader } from '../core/ui.js';
import { hour } from '../core/dates.js';

let sourceNote = null;
let revision = null;
let running = false;
let saving = false;
let transcript = [];
const selected = (row) => row.querySelector('.include').checked;

const nativeAutoGrow = CSS.supports('field-sizing', 'content');

function resizeAssistantInput(input) {
  if (nativeAutoGrow || !input.clientWidth) return;
  const content = input.closest('.home-card-content');
  const scrollTop = content.scrollTop;
  input.style.height = '0px';
  input.style.height = `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`;
  content.scrollTop = scrollTop;
}

function setAssistantInput(value, focus = false) {
  const input = $('#assistantInput');
  input.value = value;
  resizeAssistantInput(input);
  if (focus) {
    input.focus({ preventScroll: true });
    const content = input.closest('.home-card-content');
    const delta = input.getBoundingClientRect().top - content.getBoundingClientRect().top;
    if (delta < 0 || delta + input.clientHeight > content.clientHeight) content.scrollTop += delta - 4;
  }
}

function renderChat() {
  $('#assistantChat').innerHTML = transcript
    .map(
      (turn) =>
        `<div class="chat-turn ${turn.role}"><strong>${tr(turn.role === 'user' ? '나' : 'AI')}</strong><p>${E(turn.text)}</p></div>`,
    )
    .join('');
}

function chat(role, text) {
  transcript.push({ role, text });
  transcript = transcript.slice(-12);
  renderChat();
}

function sourceBadge() {
  const badge = $('#assistantSource');
  badge.hidden = !sourceNote;
  $('#assistantSourceTitle').textContent = sourceNote?.title ?? '';
}

function message(text, isError = false) {
  const node = $('#assistantStatus');
  node.hidden = !text;
  node.textContent = text;
  node.classList.toggle('error', isError);
}

function toggleReview() {
  const form = $('#assistantReview');
  $('#applyDraft').disabled =
    running || saving || ![...form.querySelectorAll('.include')].some((el) => el.checked);
}

function input(cls, label, value, type = 'text') {
  return field(tr(label), `<input class="${cls}" type="${type}" value="${E(value ?? '')}">`);
}
function area(cls, label, value) {
  return field(tr(label), `<textarea class="${cls}">${E(value ?? '')}</textarea>`);
}
const block = (type, label, body, countId = '', ready = true) =>
  `<section class="draft draft-item" data-draft="${type}" data-id="${E(countId)}">
    <label class="row draft-choice"><input type="checkbox" class="include" ${ready ? 'checked' : ''}> ${E(label)}</label>
    ${body}
  </section>`;

function newOrExisting(task) {
  return task.id ? data.tasks.find((t) => t.id === task.id) : null;
}

function textDraft(result) {
  const parts = [];
  if (result.note?.title || result.note?.body) {
    const n = result.note;
    parts.push(
      block(
        'note',
        tr(sourceNote ? '기존 회의 기록 정리' : '새 회의 기록'),
        [
          input('d-title', '회의 제목', n.title),
          input('d-date', '회의 날짜', n.date || sourceNote?.date, 'date'),
          area('d-body', '정리된 내용', n.body),
        ].join(''),
        sourceNote?.id,
        Boolean(n.title && n.body),
      ),
    );
  }
  for (const t of (result.tasks || []).slice(0, 20)) {
    const known = newOrExisting(t);
    if (t.id && !known) continue;
    parts.push(
      block(
        'task',
        tr(known ? '기존 업무 수정' : '새 업무'),
        [
          input('d-title', '업무명', t.name),
          field(
            tr('담당자'),
            `<select class="d-person">${opt(['', ...data.members], t.person)}</select>`,
          ),
          input('d-date', '마감일', t.due, 'date'),
          area('d-body', '세부 사항', t.note),
        ].join(''),
        t.id,
        Boolean(t.name && data.members.includes(t.person)),
      ),
    );
  }
  const meeting = result.meeting;
  if (meeting?.title || meeting?.date || meeting?.start || meeting?.location) {
    const normalizedHour = (value) => {
      const clock = /^(\d{1,2}):(00|30)$/.exec(value);
      const number = clock ? Number(clock[1]) + (clock[2] === '30' ? .5 : 0) : Number(value);
      return number >= 8 && number <= 22 && Number.isInteger(number * 2) ? number : '';
    };
    const options = (value) => '<option value=""></option>' +
      Array.from({ length: 29 }, (_, i) => 8 + i / 2).map((h) =>
        `<option value="${h}" ${h === normalizedHour(value) ? 'selected' : ''}>${hour(h)}</option>`
      ).join('');
    parts.push(
      block(
        'meeting',
        tr('회의 일정 제안'),
        [
          input('d-title', '회의명', meeting.title),
          input('d-date', '회의 날짜', meeting.date, 'date'),
          `<div class="formrow">${field(tr('시작 시간'), `<select class="d-start">${options(meeting.start)}</select>`)}
      ${field(tr('종료 시간'), `<select class="d-end">${options(meeting.end)}</select>`)}</div>`,
          input('d-location', '장소', meeting.location),
          area('d-body', '회의 전 준비', meeting.preparation),
        ].join(''),
        '',
        Boolean(meeting.title && meeting.date && normalizedHour(meeting.start) !== '' && normalizedHour(meeting.end) > normalizedHour(meeting.start)),
      ),
    );
  }
  return parts;
}

function loading(active) {
  $('#assistantLoading').hidden = !active;
  $('#assistantChat').setAttribute('aria-busy', String(active));
}

async function send(event) {
  event.preventDefault();
  if (running || saving) return;
  const text = $('#assistantInput').value.trim();
  if (!text) return;
  const note = sourceNote;
  running = true;
  loading(true);
  $('#sendAssistant').disabled = true;
  $('#removeAssistantSource').disabled = true;
  toggleReview();
  message('');
  try {
    const recent = transcript.slice(-4).map((t) => ({ role: t.role, text: t.text.slice(0, 1000) }));
    chat('user', text);
    const envelope = await aiDraft('assistant', { text, recent, noteId: note?.id || '' });
    chat('assistant', envelope.result.summary || tr('제안을 확인하세요.'));
    const parts = textDraft(envelope.result);
    $('#draftItems').innerHTML = parts.join('');
    $('#assistantReview').hidden = !parts.length;
    revision = envelope.revision;
    setAssistantInput('');
    sourceNote = null;
    sourceBadge();
  } catch (error) {
    message(tr(error.message), true);
  } finally {
    running = false;
    loading(false);
    $('#sendAssistant').disabled = false;
    $('#removeAssistantSource').disabled = false;
    toggleReview();
  }
}

function payload() {
  const plan = { revision, tasks: [] };
  for (const row of $('#draftItems').querySelectorAll('.draft-item')) {
    if (!selected(row)) continue;
    const get = (cls) => row.querySelector('.d-' + cls)?.value;
    const id = row.dataset.id || undefined;
    switch (row.dataset.draft) {
      case 'note':
        plan.note = { id, title: get('title'), date: get('date'), body: get('body') };
        break;
      case 'task':
        plan.tasks.push({
          id,
          name: get('title'),
          person: get('person'),
          due: get('date'),
          note: get('body'),
        });
        break;
      case 'meeting':
        plan.meeting = {
          title: get('title'),
          date: get('date'),
          start: get('start'),
          end: get('end'),
          location: get('location'),
          preparation: get('body'),
        };
        break;

    }
  }
  return plan;
}

async function apply(event) {
  event.preventDefault();
  if (running || saving || $('#applyDraft').disabled) return;
  saving = true;
  $('#sendAssistant').disabled = true;
  toggleReview();
  message('');
  try {
    await action('assistant_apply', payload());
    revision = null;
    $('#draftItems').replaceChildren();
    $('#assistantReview').hidden = true;
    message(tr('확인한 항목을 프로젝트에 저장했습니다.'));
  } catch (error) {
    message(tr(error.message), true);
  } finally {
    saving = false;
    $('#sendAssistant').disabled = false;
    toggleReview();
  }
}

export function showAssistant(visible) {
  const mount = $('#assistantMount');
  mount.hidden = !visible;
  if (!visible || mount.childElementCount) return;
  mount.innerHTML = `
    ${homeCardHeader(tr('프로젝트 AI'))}
    <div class="home-card-content assistant-workspace">
      <div class="assistant-prompts">
        <button type="button" data-prompt="프로젝트 브리핑과 현재 진행 상황을 요약해 주세요.">${tr('진행 요약')}</button>
        <button type="button" data-prompt="이번 주 회의와 준비 사항을 정리해 주세요.">${tr('회의 준비')}</button>
        <button type="button" data-prompt="남은 업무와 마감일을 정리해 주세요.">${tr('남은 업무')}</button>
      </div>
      <div id="assistantChat" class="assistant-chat" aria-live="polite"></div>
      <form id="assistantComposer">
        <div id="assistantSource" class="row notice" hidden>
          <span>${tr('선택한 회의 기록')}: <strong id="assistantSourceTitle"></strong></span>
          <button id="removeAssistantSource" type="button" class="secondary small">${tr('제거')}</button>
        </div>
        <div class="assistant-input-group">
          <label for="assistantInput" class="figma-visually-hidden">${tr('AI에게 요청')}</label>
          <textarea id="assistantInput" maxlength="16000" rows="2" placeholder="${E(tr('프로젝트에 대해 무엇이든 물어보세요.'))}"></textarea>
          <div class="assistant-input-actions">
            <span class="assistant-loading muted" id="assistantLoading" role="status" hidden>${tr('AI 처리 중…')}</span>
            <button type="submit" id="sendAssistant" class="primary assistant-send" aria-label="${E(tr('AI에게 요청'))}" title="${E(tr('AI에게 요청'))}">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V3m-4 4 4-4 4 4"/></svg>
            </button>
          </div>
        </div>
      </form>
      <form id="assistantReview" class="assistant-review" hidden>
        <p><strong>${tr('저장 전 확인')}</strong> · ${tr('선택한 항목만 저장합니다.')}</p>
        <div id="draftItems"></div>
        <button type="submit" id="applyDraft" class="primary">${tr('선택한 항목 적용')}</button>
      </form>
      <p id="assistantStatus" role="status" aria-live="polite" hidden></p>
    </div>
    <footer class="home-card-footer"><small>${tr('입력과 필요한 프로젝트 정보가 Gemini로 전송됩니다.')}</small></footer>`;
  if (!nativeAutoGrow) {
    const input = $('#assistantInput');
    input.addEventListener('input', () => resizeAssistantInput(input));
    let lastWidth = 0;
    new ResizeObserver(([entry]) => {
      const { width } = entry.contentRect;
      if (width === lastWidth) return;
      lastWidth = width;
      resizeAssistantInput(input);
    }).observe(input.parentElement);
  }
  mount.querySelectorAll('[data-prompt]').forEach((button) => {
    button.onclick = () => {
      if (running || saving) return;
      setAssistantInput(tr(button.dataset.prompt), true);
    };
  });
  $('#assistantComposer').onsubmit = send;
  $('#assistantReview').onsubmit = apply;
  $('#assistantReview').onchange = toggleReview;
  $('#removeAssistantSource').onclick = () => {
    sourceNote = null;
    sourceBadge();
  };
}

export function prepareAssistant(note = null) {
  if (running || saving) return;
  sourceNote = note;
  sourceBadge();
  const text = note ? tr('이 회의 기록을 정리하고 다음 업무와 회의 일정을 제안해 주세요.') : $('#assistantInput').value;
  setAssistantInput(text, true);
}
