import { tr } from '../i18n.js';
import { E } from '../core/ui.js';
import { short } from '../core/dates.js';
import { view } from '../core/state.js';

const delta = (d) =>
  Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(view.today + 'T00:00:00Z')) / 86400000);
const overdue = (t) => t.status !== '완료' && t.due && t.due < view.today;
const soon = (t) => t.status !== '완료' && t.due && delta(t.due) >= 0 && delta(t.due) <= 3;
function dueTag(t, { includeDate = false } = {}) {
  if (!t.due) return `<span class="tag task-due">${E(tr('기한 미정'))}</span>`;
  const date = short(t.due);
  const fullLabel = tr('마감 ') + date;
  const late = overdue(t);
  const near = soon(t);
  const stateLabel = late ? tr('기한 초과')
    : near ? (delta(t.due) === 0 ? tr('오늘 마감') : `D-${delta(t.due)}`) : '';
  const showDate = includeDate || (near && delta(t.due) !== 0);
  const label = stateLabel ? (showDate ? `${stateLabel} · ${date}` : stateLabel) : fullLabel;
  return `<time class="tag task-due ${late ? 'bad' : near ? 'warn' : ''}" datetime="${E(t.due)}"${late ? ` title="${E(fullLabel)}"` : ''}>${E(label)}</time>`;
}

function submissionState(task) {
  if (task.status !== '완료') return overdue(task) ? 'overdue' : 'pending';
  if (!task.submitted_at) return 'unknown';
  const due = task.submitted_due;
  if (!due) return 'no-deadline';
  return task.submitted_at.slice(0, 10) <= due ? 'on-time' : 'late';
}

export { delta, dueTag, submissionState };
