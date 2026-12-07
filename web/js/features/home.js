import { resourceType } from './files.js';
import { tr } from '../i18n.js';
import { E, homeCardHeader, btn, blank } from '../core/ui.js';
import { delta, submissionState } from './task-metrics.js';
import { thisWeekMeetings } from './meetings.js';
import { data, view, memberName } from '../core/state.js';

function dDay(task) {
  if (!task.due) return tr('마감일 미정');
  const n = delta(task.due);
  return n < 0 ? 'D+' + Math.abs(n) : n === 0 ? 'D-day' : 'D-' + n;
}

function personalTasks() {
  const tasks = data.tasks
    .filter((t) => t.person === view.actor && t.status !== '완료')
    .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  const t = tasks[0];
  if (!t) return blank(tr('남은 업무가 없습니다.'));
  const withDue = tasks.filter((task) => task.due).length;
  const dueTone = t.due ? (t.due < view.today ? 'bad' : delta(t.due) <= 3 ? 'warn' : '') : '';
  return `<article class="deadline-entry">
      <div class="deadline-title"><h3>${E(t.name)}</h3><span class="tag ${dueTone}">${E(dDay(t))}</span></div>
      <div class="deadline-meta">${t.due ? `<time datetime="${E(t.due)}">${E(t.due)}</time>` : ''}<span>${E(memberName(t.person))}</span></div>
    </article>
    <p class="due-counts">${tr('남은 업무')} <strong>${tasks.length}</strong> · ${tr('마감일이 정해진 업무')} <strong>${withDue}</strong></p>`;
}

const submissionLabels = {
  'on-time': '기한 내 제출',
  late: '지각 제출',
  overdue: '기한 초과 · 미완료',
  pending: '미완료',
  unknown: '제출 기록 없음',
  'no-deadline': '제출 당시 마감일 없음',
};
const studentColumns = ['완료', '기한 내 제출', '지각 제출'];
const studentStat = (label, value) => `<span class="student-stat"><span class="figma-visually-hidden">${E(tr(label))}: </span><b>${value}</b></span>`;

function studentOverview(tasks) {
  return data.members.map((member) => {
    const mine = tasks.filter((t) => t.person === member);
    const done = mine.filter((t) => t.status === '완료');
    const onTime = done.filter((t) => submissionState(t) === 'on-time').length;
    const late = done.filter((t) => submissionState(t) === 'late').length;
    return `<details class="student-result" data-member="${E(member)}">
      <summary class="student-grid">
        <span class="student-name"><span class="task-avatar" aria-hidden="true">${E(memberName(member).split(/\s+/).at(-1).slice(0, 1))}</span><strong>${E(memberName(member))}</strong></span>
        ${studentStat(studentColumns[0], `${done.length}/${mine.length}`)}
        ${studentStat(studentColumns[1], onTime)}
        ${studentStat(studentColumns[2], late)}
      </summary>
      ${mine.length ? `<ul class="student-tasks" role="list">${mine.map((t) => {
      const state = submissionState(t);
      const variant = state === 'on-time' ? 'good' : ['late', 'overdue'].includes(state) ? 'bad' : '';
      const submitted = t.submitted_at ? t.submitted_at.slice(0, 16).replace('T', ' ') + ' KST' : '';
      return `<li><div><strong>${E(t.name)}</strong>${submitted ? `<small>${E(submitted)}${t.submitted_demo ? ' · ' + tr('데모') : ''}</small>` : ''}</div>
          <span class="tag ${variant}">${tr(submissionLabels[state])}</span></li>`;
    }).join('')}</ul>` : `<div class="student-tasks student-tasks-empty">${blank(tr('업무 없음'))}</div>`}
    </details>`;
  }).join('');
}

export function home() {
  const tasks = data.tasks;
  const count = (status) => tasks.filter((t) => t.status === status).length;
  const completed = count('완료');
  const latest = [...data.files].sort((a, b) => b.created.localeCompare(a.created))[0];
  const reminders = data.reminders.filter((r) => r.person === view.actor && !r.read);
  return `
    <div class="home-left">
      <section class="panel upcoming-panel">
        ${homeCardHeader(tr('다가오는 업무'), btn(tr('내 업무 보기'), 'my-tasks'))}
        <div class="home-card-content" data-scroll-area="upcoming-panel">
          ${personalTasks()}
          ${reminders.map((r) => `<div class="notice"><p>${E(r.body)}</p>${btn(tr('읽음'), 'read', r.id)}</div>`).join('')}
        </div>
      </section>
      <section class="panel home-meetings">
        ${homeCardHeader(tr('이번 주 회의'), btn(tr('일정 조율'), 'go', 'schedule'))}
        <div class="home-card-content" data-scroll-area="home-meetings">
          ${thisWeekMeetings()}
        </div>
      </section>
      <section class="panel home-resources">
        ${homeCardHeader(tr('최근 공유 자료'))}
        <div class="home-card-content" data-scroll-area="home-resources">
          ${latest ? `<button type="button" class="home-resource-link" data-act="go" data-id="files">
            <span class="recent-resource-title"><strong>${E(latest.title)}</strong><small>${E(resourceType(latest))}</small></span><small class="recent-resource-author">${E(memberName(latest.author))}</small><span class="recent-resource-arrow" aria-hidden="true">›</span>
          </button>` : blank(tr('검색 결과 또는 등록된 자료가 없습니다.'))}
        </div>
      </section>
    </div>
    <section class="panel overview-panel">
      ${homeCardHeader(tr('전체 업무 현황'))}
      <div class="overview-stats">
        <p class="task-count"><strong>${tasks.length ? Math.round(100 * completed / tasks.length) + '%' : '–'}</strong> <small>${completed} / ${tasks.length} ${tr('업무 완료')}</small></p>
        ${tasks.length ? `<progress class="task-progress" value="${completed}" max="${tasks.length}" aria-label="${E(tr('업무 완료'))}"></progress>` : ''}
      </div>
      <div class="home-card-content student-results" data-scroll-area="overview-panel">
        <div class="student-grid student-columns" aria-hidden="true"><span>${tr('팀원')}</span>${studentColumns.map((label) => `<span>${E(tr(label))}</span>`).join('')}</div>
        ${studentOverview(tasks)}
      </div>
    </section>
  `;
}
