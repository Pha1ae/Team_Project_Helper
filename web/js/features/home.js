import { resourceType } from './files.js';
import { tr } from '../i18n.js';
import { E, heading, btn, blank } from '../core/ui.js';
import { delta, submissionState } from './task-metrics.js';
import { thisWeekMeetings } from './meetings.js';
import { data, view } from '../core/state.js';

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
  return `<article class="entry deadline-entry">
      <div class="deadline-title"><h3>${E(t.name)}</h3><span class="tag ${t.due && t.due < view.today ? 'bad' : 'warn'}">${E(dDay(t))}</span></div>
      <small>${t.due ? E(t.due) + ' · ' : ''}${E(tr(t.person))}</small>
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
function studentOverview(tasks) {
  return data.members.map((member) => {
    const mine = tasks.filter((t) => t.person === member);
    const done = mine.filter((t) => t.status === '완료');
    const onTime = done.filter((t) => submissionState(t) === 'on-time').length;
    const late = done.filter((t) => submissionState(t) === 'late').length;
    return `<details class="student-result">
      <summary>
        <span class="student-name"><span class="task-avatar" aria-hidden="true">${E(tr(member).split(/\s+/).at(-1).slice(0, 1))}</span><strong>${E(tr(member))}</strong></span>
        <span class="student-stat"><small>${tr('완료')}</small><b>${done.length}/${mine.length}</b></span>
        <span class="student-stat"><small>${tr('기한 내 제출')}</small><b>${onTime}</b></span>
        <span class="student-stat"><small>${tr('지각 제출')}</small><b>${late}</b></span>
      </summary>
      ${mine.length ? `<ul>${mine.map((t) => {
      const state = submissionState(t);
      const variant = state === 'on-time' ? 'good' : ['late', 'overdue'].includes(state) ? 'bad' : '';
      const submitted = t.submitted_at ? t.submitted_at.slice(0, 16).replace('T', ' ') + ' KST' : '';
      return `<li><div>${E(t.name)}${submitted ? `<small>${E(submitted)}${t.submitted_demo ? ' · ' + tr('데모') : ''}</small>` : ''}</div>
          <span class="tag ${variant}">${tr(submissionLabels[state])}</span></li>`;
    }).join('')}</ul>` : blank(tr('업무 없음'))}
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
      <section class="panel upcoming-panel" data-scroll-area="upcoming-panel">
        ${heading(tr('다가오는 업무'), btn(tr('내 업무 보기'), 'my-tasks'))}
        ${personalTasks()}
        ${reminders.map((r) => `<div class="notice"><p>${E(r.body)}</p>${btn(tr('읽음'), 'read', r.id)}</div>`).join('')}
      </section>
      <section class="panel home-meetings" data-scroll-area="home-meetings">
        ${heading(tr('이번 주 회의'), btn(tr('일정 조율'), 'go', 'schedule'))}
        ${thisWeekMeetings()}
      </section>
      <section class="panel home-resources" data-scroll-area="home-resources">
        ${heading(tr('최근 공유 자료'))}
        ${latest ? `<button type="button" class="home-resource-link" data-act="go" data-id="files">
          <span class="recent-resource-title"><strong>${E(latest.title)}</strong><small>${E(resourceType(latest))}</small></span><small class="recent-resource-author">${E(tr(latest.author))}</small><span class="recent-resource-arrow" aria-hidden="true">›</span>
        </button>` : blank(tr('검색 결과 또는 등록된 자료가 없습니다.'))}
      </section>
    </div>
    <section class="panel overview-panel" data-scroll-area="overview-panel">
      ${heading(tr('전체 업무 현황'))}
      <p class="task-count"><strong>${tasks.length ? Math.round(100 * completed / tasks.length) + '%' : '–'}</strong> <span>${completed} / ${tasks.length} ${tr('업무 완료')}</span></p>
      ${tasks.length ? `<progress class="task-progress" value="${completed}" max="${tasks.length}" aria-label="${E(tr('업무 완료'))}"></progress>` : ''}
      <div class="student-results">
        ${studentOverview(tasks)}
      </div>
    </section>
  `;
}
