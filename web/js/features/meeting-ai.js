import { action, aiDraft } from '../core/api.js';
import { menuIcon } from '../core/action-popover.js';
import { area, field, input, openModal, select } from '../core/dialog.js';
import { data, memberName } from '../core/state.js';
import { $, E, toast } from '../core/ui.js';
import { locale, tr } from '../i18n.js';

const countLabel = n => locale === 'en' ? `Create ${n} ${n === 1 ? 'task' : 'tasks'}` : `업무 ${n}개 생성`;
const selectionLabel = n => locale === 'en' ? `${n} selected` : `${n}개 선택됨`;

function taskFields(task, i) {
  return `<section class="draft meeting-ai-draft">
    <label class="row"><input type="checkbox" class="ai-include" checked> ${E(tr('이 업무 생성'))} ${i + 1}</label>
    ${field(tr('업무 제목'), input(`aiName${i}`, task.name))}
    ${field(tr('세부 사항'), area(`aiDescription${i}`, task.description))}
    <div class="formrow">
      ${field(tr('담당자'), select(`aiPerson${i}`, ['', ...data.members], task.person || '', memberName))}
      ${field(tr('마감 기한'), input(`aiDue${i}`, task.due, 'date'))}
    </div>
  </section>`;
}

function readTasks(panel) {
  return [...panel.querySelectorAll('.meeting-ai-draft')].flatMap(row => {
    if (!row.querySelector('.ai-include').checked) return [];
    return [{ name: row.querySelector('[id^="aiName"]').value.trim(),
      description: row.querySelector('textarea').value, person: row.querySelector('select').value,
      due: row.querySelector('input[type="date"]').value }];
  });
}

export function summarizeMeeting(note) {
  if (!note) return;
  let panel;
  let generating = false;
  let ready = false;
  // This token belongs to the preview, not a click. A lost HTTP reply can be retried safely.
  const batchId = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  openModal(tr('AI 회의 정리'),
    `<div id="meetingAiPanel">
      <p class="muted">${E(note.title)}</p>
      <p class="muted ai-progress" role="status" data-progress hidden></p>
      <button type="button" class="button-tonal" data-retry hidden>${E(tr('다시 시도'))}</button>
      <fieldset data-preview></fieldset>
    </div>`,
    async () => {
      if (!ready || generating) return false;
      const tasks = readTasks(panel);
      if (!tasks.length || tasks.some(t => !t.name)) return false;
      const fields = panel.querySelector('[data-preview]');
      fields.disabled = true;
      try {
        const state = await action('note_tasks_create', { noteId: note.id, batchId, tasks });
        const prefix = `note-ai:${note.id}:${batchId}:`;
        const count = state.tasks.filter(task => task.source?.startsWith(prefix)).length;
        toast(locale === 'en' ? `${count} ${count === 1 ? 'task created' : 'tasks created'}.` : `업무 ${count}개를 생성했습니다.`);
      } finally {
        fields.disabled = false;
      }
    }, countLabel(0), { variant: 'meeting-ai', titleIcon: menuIcon('sparkles') },
  );
  panel = $('#meetingAiPanel');
  const progress = panel.querySelector('[data-progress]');
  const retry = panel.querySelector('[data-retry]');
  const preview = panel.querySelector('[data-preview]');
  const submit = $('#modalSubmit');
  const status = $('#modalFooterStatus');
  let dismissed = false;
  const modal = $('#modal');
  const controller = new AbortController();
  modal.addEventListener('close', () => { dismissed = true; controller.abort(); }, { once: true });
  const isOpen = () => !dismissed && panel.isConnected && modal.open;

  function update() {
    const tasks = readTasks(panel);
    const buttonText = countLabel(tasks.length);
    if (submit.textContent !== buttonText) submit.textContent = buttonText;
    submit.disabled = !ready || generating || !tasks.length || tasks.some(task => !task.name);
    status.hidden = false;
    const selectedText = selectionLabel(tasks.length);
    if (status.textContent !== selectedText) status.textContent = selectedText;
  }

  async function generate() {
    if (generating || ready || !isOpen()) return;
    generating = true;
    retry.hidden = true;
    $('#modalError').textContent = '';
    progress.hidden = false;
    progress.textContent = tr('AI 처리 중…');
    update();
    try {
      const { result } = await aiDraft('meeting_summary', { noteId: note.id }, undefined, {
        onRetry: () => { if (isOpen()) progress.textContent = tr('AI 서비스에 다시 연결 중…'); },
        signal: controller.signal,
      });
      if (!isOpen()) return;
      preview.innerHTML = `<section class="meeting-ai-summary">
          <h3>${tr('회의 요약')}</h3><p>${E(result.summary)}</p>
          <h3>${tr('중요 결정 사항')}</h3>${result.decisions.length ? `<ul>${result.decisions.map(item => `<li>${E(item)}</li>`).join('')}</ul>` : `<p class="muted">${tr('확인된 결정 사항이 없습니다.')}</p>`}
        </section>
        <h3>${tr('생성할 업무')}</h3>${result.tasks.length ? result.tasks.map(taskFields).join('') : `<p class="muted">${tr('생성할 업무가 없습니다.')}</p>`}`;
      for (const name of preview.querySelectorAll('input[id^="aiName"]')) name.maxLength = 200;
      for (const description of preview.querySelectorAll('textarea')) description.maxLength = 4000;
      ready = true;
    } catch (error) {
      if (!isOpen()) return;
      $('#modalError').textContent = tr(error.message);
      retry.hidden = false;
    } finally {
      generating = false;
      if (isOpen()) {
        progress.hidden = true;
        update();
      }
    }
  }
  panel.addEventListener('input', update);
  panel.addEventListener('change', update);
  retry.onclick = generate;
  generate();
}
