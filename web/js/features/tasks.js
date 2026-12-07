import { actionMenu, dangerMenuItem, menuItem, closeActionPopover } from '../core/action-popover.js';
import { tr } from '../i18n.js';
import { E, btn, blank, toast, $ } from '../core/ui.js';
import { STATES } from '../core/dates.js';
import { data, view, memberName } from '../core/state.js';
import { dueTag } from './task-metrics.js';
import { action } from '../core/api.js';
import { closeModal, openModal, field, input, area, select, val } from '../core/dialog.js';

function taskOwner(person) {
  const name = memberName(person);
  return `<span class="task-owner">
    <span class="task-avatar" aria-hidden="true">${E(name.split(/\s+/).at(-1).slice(0, 1))}</span>
    <span class="task-owner-name" title="${E(name)}">${E(name)}</span>
  </span>`;
}

function taskCard(t) {
  return `<article class="task" data-motion-key="${E(t.id)}">
    <button type="button" class="task-open" data-act="view-task" data-id="${E(t.id)}">
      <span class="task-copy">
        <strong class="task-title">${E(t.name)}</strong>
        ${t.note ? `<span class="task-excerpt">${E(t.note)}</span>` : ''}
      </span>
      <span class="task-meta">
        ${taskOwner(t.person)}
        ${dueTag(t)}
      </span>
    </button>
  </article>`;
}
const taskMatches = (task) => view.filter === null || task.person === view.filter;
export const visibleTaskKeys = () => new Set(data.tasks.filter(taskMatches).map(task => task.id));

function tasks() {
  const choices = [
    [null, tr('전체 업무')], [view.actor, tr('내 업무')],
    ...data.members.filter(member => member !== view.actor).map(member => [member, memberName(member)]),
  ];
  return `<div class="toolbar tasks-toolbar">
    <div class="task-filters" data-scroll-area="task-filters">
      <div class="segmented-controls" role="group" aria-label="${E(tr('업무 범위'))}">
        <span class="segment-indicator" aria-hidden="true"></span>
        ${choices.map(([member, label]) => `<button type="button" data-act="task-scope"${member === null ? '' : ` data-id="${E(member)}"`} aria-pressed="${view.filter === member}"><span>${E(label)}</span></button>`).join('')}
      </div>
    </div>
    ${btn(tr('+ 업무 추가'), 'new-task', '', 'primary')}
  </div>${taskBoard()}`;
}

export function taskBoard() {
  const ts = data.tasks.filter(taskMatches);
  return `<div class="kanban">${STATES.map((s, index) => {
    const items = ts.filter((t) => t.status === s);
    return `<section class="column" data-column="${index}">
      <div class="column-head"><h2><span class="column-dot" aria-hidden="true"></span>${E(tr(s))} <span class="column-count">${items.length}</span></h2>
      <button type="button" data-act="new-task" data-id="${E(s)}" class="icon-button column-add" aria-label="${E(tr('+ 업무 추가') + ' · ' + tr(s))}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 8h10M8 3v10"/></svg></button></div>
      <div class="column-items" data-scroll-area="task-column-${index}">${items.map(taskCard).join('') || blank(tr('업무 없음'))}</div>
    </section>`;
  }).join('')}</div>`;
}

function taskDetails(t) {
  if (!t) throw Error(tr('항목을 찾을 수 없습니다. 새로고침하세요.'));
  openModal(
    t.name,
    `<div class="task-dialog-info">
      <div class="task-dialog-field">
        <span class="task-dialog-label">${tr('담당자')}</span>${taskOwner(t.person)}
      </div>
      <div class="task-dialog-field">
        <span class="task-dialog-label">${tr('마감 기한')}</span>${dueTag(t, { includeDate: true })}
      </div>
      ${field(tr('상태'), select('taskDetailStatus', STATES, t.status))}
    </div>
    <section class="task-dialog-description task-detail-body">
      <h3>${tr('세부 사항')}</h3>
      <p>${E(t.note || tr('설명이 없습니다.'))}</p>
    </section>`,
    async () => {
      const status = val('taskDetailStatus');
      if (status !== t.status) await action('task_status', { id: t.id, status });
    },
    undefined,
    { variant: 'task', headerActions: actionMenu('task-actions', tr('업무 옵션'),
      menuItem(tr('수정'), { buttonId: 'taskDetailEdit', icon: 'edit' }) + dangerMenuItem(tr('삭제'), { buttonId: 'taskDetailDelete' })) },
  );
  $('#taskDetailEdit').onclick = () => {
    closeActionPopover($('#task-actions'), true);
    closeModal();
    taskDialog(t);
  };
  $('#taskDetailDelete').onclick = async (event) => {
    if (!confirm(tr('이 항목을 삭제할까요?'))) return;
    const button = event.currentTarget;
    closeActionPopover($('#task-actions'), true);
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
    `<div class="task-dialog-info">
      ${field(tr('담당자'), select('tPerson', ['', ...data.members], t.person ?? actor, memberName))}
      ${field(tr('마감 기한'), input('tDue', t.due, 'date'))}
      ${field(tr('상태'), select('tStatus', STATES, t.status || '할 일'))}
    </div>
    <div class="task-dialog-description">${field(tr('세부 사항'), area('tNote', t.note))}</div>`,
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
    undefined,
    { variant: 'task' },
  );
}

export { tasks, taskDialog, taskDetails };
