import { tr } from '../i18n.js';
import { E, btn, blank, opt, toast, $ } from '../core/ui.js';
import { STATES } from '../core/dates.js';
import { data, view } from '../core/state.js';
import { dueTag } from './task-metrics.js';
import { action } from '../core/api.js';
import { closeModal, openModal, field, input, area, select, val } from '../core/dialog.js';

function taskCard(t) {
  const name = tr(t.person);
  return `<article class="task">
    <button type="button" class="task-open" data-act="view-task" data-id="${E(t.id)}">
      <strong class="task-title">${E(t.name)}</strong>
      ${t.note ? `<span class="task-excerpt">${E(t.note)}</span>` : ''}
      <span class="task-meta"><span class="task-owner"><span class="task-avatar" aria-hidden="true">${E(name.split(/\s+/).at(-1).slice(0, 1))}</span>${E(name)}</span>${dueTag(t)}</span>
    </button>
  </article>`;
}
function tasks() {
  const { filter } = view;
  const ts = data.tasks.filter((t) => filter === '전체' || t.person === filter);
  const mine = view.taskScope === 'mine';
  return `<div class="toolbar tasks-toolbar">
    <div class="task-toolbar-controls">
      <div class="task-tabs" role="group" aria-label="${E(tr('업무 범위'))}">
        <button type="button" data-act="task-scope" data-id="all" aria-pressed="${!mine}">${tr('전체 업무')}</button>
        <button type="button" data-act="task-scope" data-id="mine" aria-pressed="${mine}">${tr('내 업무')}</button>
      </div>
      <label><span>${tr('담당자')}</span> <select id="taskFilter">${opt(['전체', ...data.members], filter)}</select></label>
    </div>
    ${btn(tr('+ 업무 추가'), 'new-task', '', 'primary')}
  </div><div class="kanban">${STATES.map((s, index) => {
    const items = ts.filter((t) => t.status === s);
    return `<section class="column" data-column="${index}">
      <div class="column-head"><h2><span class="column-dot" aria-hidden="true"></span>${E(tr(s))} <span class="column-count">${items.length}</span></h2>
      <button type="button" data-act="new-task" data-id="${E(s)}" class="column-add" aria-label="${E(tr('+ 업무 추가') + ' · ' + tr(s))}">+</button></div>
      <div class="column-items" data-scroll-area="task-column-${index}">${items.map(taskCard).join('') || blank(tr('업무 없음'))}</div>
    </section>`;
  }).join('')}</div>`;
}

function taskDetails(t) {
  if (!t) throw Error(tr('항목을 찾을 수 없습니다. 새로고침하세요.'));
  openModal(
    t.name,
    `<div class="task-detail-meta">
        <dl><div><dt>${tr('담당자')}</dt><dd>${E(tr(t.person))}</dd></div><div><dt>${tr('마감 기한')}</dt><dd>${E(t.due || tr('미정'))}</dd></div></dl>
        <details class="task-menu"><summary aria-label="${E(tr('업무 옵션'))}">⋯</summary>
          <div><button type="button" id="taskDetailEdit">${tr('수정')}</button><button type="button" id="taskDetailDelete">${tr('삭제')}</button></div>
        </details>
     </div>
     <div class="task-detail-body"><h3>${tr('세부 사항')}</h3><p>${E(t.note || tr('설명이 없습니다.'))}</p></div>` +
    field(tr('상태'), select('taskDetailStatus', STATES, t.status)),
    async () => {
      const status = val('taskDetailStatus');
      if (status !== t.status) await action('task_status', { id: t.id, status });
    },
  );
  $('#taskDetailEdit').onclick = () => {
    closeModal();
    taskDialog(t);
  };
  $('#taskDetailDelete').onclick = async (event) => {
    if (!confirm(tr('이 항목을 삭제할까요?'))) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await action('task_delete', { id: t.id });
      closeModal();
      toast(tr('업무를 삭제했습니다.'));
    } catch (error) {
      if (button.isConnected) $('#modalError').textContent = tr(error.message);
    } finally {
      button.disabled = false;
    }
  };
}

function taskDialog(t = {}) {
  const { actor } = view;
  openModal(
    t.id ? tr('업무 수정') : tr('업무 추가'),
    field(tr('업무명'), input('tName', t.name, 'text', true)) +
    `<div class="formrow">${field(tr('담당자'), select('tPerson', data.members, t.person || actor))}${field(tr('마감 기한'), input('tDue', t.due, 'date'))}</div>` +
    field(tr('세부 사항'), area('tNote', t.note)) +
    field(tr('상태'), select('tStatus', STATES, t.status || '할 일')),
    async () => {
      await action('task_save', {
        id: t.id,
        name: val('tName'),
        person: val('tPerson'),
        due: val('tDue'),
        note: val('tNote'),
        status: val('tStatus'),
      });
      toast(tr('업무를 저장했습니다.'));
    },
  );
}

export { tasks, taskDialog, taskDetails };
