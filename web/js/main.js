import { bindAccountMenu } from './core/account-menu.js';
import { projectApi, projectStorageKey } from './core/project-paths.js';
import { locale, tr } from './i18n.js';
import { action, request } from './core/api.js';
import { weekDate } from './core/dates.js';
import { bindModal, field, input, openModal, val } from './core/dialog.js';
import { currentWeek, data, onProjectChange, setProject, view } from './core/state.js';
import { $, byId, toast } from './core/ui.js';
import { bindActionPopovers, closeActionPopover } from './core/action-popover.js';
import { files, fileDialog, updateFileSearch } from './features/files.js';
import { home } from './features/home.js';
import { showAssistant, prepareAssistant } from './features/assistant.js';
import { notes, noteDialog, chooseNote } from './features/notes.js';
import {
  schedule,
  allAvail,
  avail,
  meetingDialog,
  templateDialog,
  editMeetingDetails,
} from './features/schedule.js';
import { tasks, taskDialog, taskDetails } from './features/tasks.js';

const pages = {
  home: { title: '프로젝트 홈', render: home },
  tasks: { title: '업무 관리', render: tasks },
  schedule: { title: '일정 조율', render: schedule },
  files: { title: '자료 저장실', render: files },
  notes: { title: '회의 기록', render: notes },
};

let dateNeedsRender = false;
let pageEntrance;

function render() {
  if (!data) return;
  dateNeedsRender = false;
  const active = document.activeElement;
  const searchSelection = view.page === 'files' && active?.id === 'fileSearch'
    ? [active.selectionStart, active.selectionEnd, active.selectionDirection]
    : null;
  const page = pages[view.page] || pages.home;
  $('#heading').textContent = tr(page.title);
  const content = $('#content');
  const scrollOffsets = new Map();
  if (document.body.dataset.page === view.page) {
    content.querySelectorAll('[data-scroll-area]').forEach((el) => {
      scrollOffsets.set(el.dataset.scrollArea, [el.scrollLeft, el.scrollTop]);
    });
  }
  document.body.dataset.page = view.page;
  document.querySelectorAll('#nav button').forEach((button) => {
    const active = button.dataset.page === view.page;
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  content.innerHTML = page.render();
  content.querySelectorAll('[data-scroll-area]').forEach((el) => {
    const offset = scrollOffsets.get(el.dataset.scrollArea);
    if (offset) el.scrollTo(...offset);
  });
  showAssistant(page.render === home);
  if (searchSelection) {
    const search = $('#fileSearch');
    search.focus({ preventScroll: true });
    search.setSelectionRange(...searchSelection);
  }
}

function go(page) {
  const changed = view.page !== page;
  view.page = page;
  sessionStorage.setItem(projectStorageKey('page'), page);
  render();
  const workspace = $('#workspaceBody');
  workspace.scrollTo(0, 0);
  window.scrollTo(0, 0);
  if (changed) {
    pageEntrance?.cancel();
    if (workspace.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const style = getComputedStyle(workspace);
      pageEntrance = workspace.animate([{ opacity: .9 }, { opacity: 1 }], {
        duration: Number(style.getPropertyValue('--time-page-ms')),
        easing: style.getPropertyValue('--ease-ui').trim(),
      });
    }
  }
}

function showWeek(week, control = '#weekSelect') {
  view.week = Math.max(0, Math.min(15, week));
  render();
  const controlToFocus = $(control);
  (controlToFocus?.disabled ? $('#weekSelect') : controlToFocus)?.focus({ preventScroll: true });
}

function reloadView() {
  sessionStorage.setItem(projectStorageKey('week'), String(view.week));
  sessionStorage.setItem(projectStorageKey('mode'), view.mode);
  location.reload();
}

async function clickSlot(button) {
  const { id, day, hour } = button.dataset;
  const d = Number(day);
  const h = Number(hour);
  const { actor, week, mode } = view;
  if (mode === 'mine') {
    const focused = document.activeElement === button;
    await action('availability', {
      slot: id,
      available: !avail(actor, week, d, h),
    });
    if (focused && !button.isConnected && document.activeElement === document.body && view.page === 'schedule' && view.week === week && view.mode === mode) {
      $(`.slot[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    }
  } else if (allAvail(week, d, h)) {
    meetingDialog(id.split('|')[0], h);
  } else {
    toast(tr('모든 팀원이 가능한 시간을 선택하세요.'), true);
  }
}

const clickHandlers = {
  go,
  'edit-meeting': (id) => editMeetingDetails(byId(data.meetings, id)),
  'my-tasks': () => {
    view.filter = view.actor;
    view.taskScope = 'mine';
    go('tasks');
  },
  'new-task': (status) => taskDialog(status ? {status} : {}),
  'task-scope': (scope) => {
    view.taskScope = scope;
    view.filter = scope === 'mine' ? view.actor : '전체';
    render();
    document.querySelector(`[data-act="task-scope"][data-id="${scope}"]`)?.focus();
  },
  'view-task': (id) => taskDetails(byId(data.tasks, id)),
  'select-note': (id, button) => {
    chooseNote(id);
    render();
    const target = matchMedia('(max-width: 699px)').matches
      ? $('#noteDetailTitle')
      : [...document.querySelectorAll('[data-act="select-note"]')].find((b) => b.dataset.id === button.dataset.id);
    target?.focus();
  },
  'note-list': () => {
    view.noteDetail = false;
    render();
    const selected = [...document.querySelectorAll('[data-act="select-note"]')].find((b) => b.dataset.id === view.noteId);
    selected?.focus();
  },
  'book-window': (_, button) => {
    const selected = button.closest('.schedule-detail').querySelector('[name="schedule-window"]:checked');
    if (!selected) return;
    const [date, start] = selected.value.split('|');
    meetingDialog(date, Number(start));
  },
  'new-note': () => noteDialog(render),
  'edit-note': (id) => noteDialog(render, byId(data.notes, id)),
  'review-note': (id) => {
    const note = byId(data.notes, id);
    go('home');
    prepareAssistant(note);
  },
  'new-file': () => fileDialog(),
  revision: fileDialog,
  read: (id) => action('reminder_read', { id }),
  prev: () => showWeek(view.week - 1, '[data-act=prev]'),
  next: () => showWeek(view.week + 1, '[data-act=next]'),
  current: () => showWeek(currentWeek(), '[data-act=current]'),
  template: () => templateDialog(),
  'reset-week': () => {
    if (confirm(tr('이 주의 변경 사항을 초기화할까요?'))) {
      return action('reset_week', { start: weekDate(view.week) });
    }
  },
  slot: (_, button) => clickSlot(button),
};

function bindUI() {
  document.documentElement.lang = locale;
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = tr(element.dataset.i18n);
  }
  $('#closeModal').setAttribute('aria-label', tr('닫기'));
  bindAccountMenu({
    languages: $('#accountLanguages'), logout: $('#logout'), forget: $('#logoutForget'), invite: $('#inviteMember'),
    onLanguageChange: reloadView, onError: (message) => toast(tr(message), true),
  });
  $('#nav').setAttribute('aria-label', tr('프로젝트'));
  $('#nav').addEventListener('click', (event) => {
    const button = event.target.closest('[data-page]');
    if (button) go(button.dataset.page);
  });
  bindModal();
  $('#modal').addEventListener('close', () => {
    if (dateNeedsRender && !$('#modal').open) render();
  });

  const content = $('#content');
  bindActionPopovers(document.body);
  content.addEventListener('input', (event) => {
    if (event.target.id === 'fileSearch') updateFileSearch(event.target.value);
  });
  content.addEventListener('change', async (event) => {
    const field = event.target;
    try {
      if (field.id === 'taskFilter') {
        view.filter = field.value;
        view.taskScope = field.value === view.actor ? 'mine' : 'all';
        render();
        $('#taskFilter')?.focus();
      } else if (field.id === 'fileKind') {
        view.fileKind = field.value;
        updateFileSearch(view.search);
      } else if (field.id === 'weekSelect') {
        showWeek(Number(field.value));
      } else if (field.id === 'calendarMode') {
        view.mode = field.value;
        render();
      } else if (field.name === 'schedule-window' && field.checked) {
        view.scheduleWindow = field.value;
        field.closest('.schedule-detail').querySelector('[data-act="book-window"]').disabled = false;
      } else if (field.dataset.change === 'attendance') {
        await action('attendance', { id: field.dataset.id, status: field.value });
      }
    } catch (error) {
      toast(tr(error.message), true);
      render();
    }
  });
  content.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-act]');
    if (!button || button.disabled) return;
    const { act, id } = button.dataset;
    const popover = button.closest('.action-popover');
    if (popover) closeActionPopover(popover, true);
    try {
      if (Object.hasOwn(clickHandlers, act)) {
        await clickHandlers[act](id, button);
      } else if (act.startsWith('delete-') && confirm(tr('이 항목을 삭제할까요?'))) {
        await action(act.slice(7) + '_delete', { id });
      }
    } catch (error) {
      toast(tr(error.message), true);
    }
  });
}

function showConnection(state, label) {
  const sync = $('#sync');
  if (sync.dataset.state === state && sync.title) return;
  sync.dataset.state = state;
  sync.title = tr(label);
  $('#syncLabel').textContent = sync.title;
}

async function sync() {
  try {
    setProject(await request(projectApi('state')));
    showConnection('online', '연결됨');
  } catch {
    showConnection('offline', '연결 끊김');
  }
}

async function refreshDate() {
  try {
    const { today } = await request('/api/status');
    if (today === view.today) return;
    view.today = today;
    if (view.page !== 'home' && view.page !== 'tasks') return;
    if ($('#modal').open) dateNeedsRender = true;
    else render();
  } catch {
    // The next polling tick can retry.
  }
}

async function start() {
  bindUI();
  onProjectChange(render);
  try {
    const status = await request('/api/status');
    view.today = status.today;
    view.apiReady = status.configured;
    $('#apiStatus').textContent = status.mock
      ? tr('AI 모의 테스트 모드')
      : status.configured
        ? tr('● Gemini 연결 설정됨')
        : tr('AI 미설정 · 기본 기능 사용 가능');
    $('#apiStatus').title = status.model;
    $('#apiStatus').dataset.configured = String(status.configured);

    view.week = currentWeek();
    const savedWeek = sessionStorage.getItem(projectStorageKey('week'));
    if (savedWeek !== null) {
      view.week = Math.max(0, Math.min(15, Number(savedWeek) || 0));
      sessionStorage.removeItem(projectStorageKey('week'));
      view.mode =
        sessionStorage.getItem(projectStorageKey('mode')) === 'common' ? 'common' : 'mine';
    }

    const [metadata, project] = await Promise.all([
      request(projectApi()),
      request(projectApi('state')),
    ]);
    view.isSample = metadata.isSample === true;
    const builtIn = metadata.id === 'default' || view.isSample;
    const projectName = builtIn ? tr(metadata.name) : metadata.name;
    const name = $('#projectName');
    name.textContent = projectName;
    name.title = projectName;
    document.title = projectName;
    view.actor = metadata.actor;
    const invite = $('#inviteMember');
    invite.hidden = !metadata.isOwner || view.isSample;
    $('#workspaceAccountProject').hidden = invite.hidden;
    $('#workspaceSample').hidden = !view.isSample;
    invite.onclick = () => {
      closeActionPopover($('#workspaceAccount'), true);
      openModal(
        tr('팀원 초대'),
        field(tr('이메일'), input('inviteEmail', '', 'email', true)),
        async () => {
          await request(projectApi('invite'), { email: val('inviteEmail') });
          toast(tr('초대 이메일을 보냈습니다.'));
          await sync();
        },
        tr('초대 보내기'),
      );
    };
    setProject(project, { notify: false });
    const member = tr(view.actor);
    const role = tr(view.isSample ? '예시 프로젝트 역할' : '프로젝트 멤버');
    $('#sideMember').textContent = member;
    $('#sideMemberRole').textContent = role;
    $('#sideAvatar').textContent = member.split(/\s+/).at(-1).slice(0, 1);
    $('#workspaceEmail').textContent = metadata.email;
    const accountToggle = $('#workspaceAccountToggle');
    accountToggle.setAttribute('aria-label', `${tr('계정 옵션')}: ${member} · ${role}`);
    accountToggle.hidden = false;
    render();
    await sync();
    setInterval(sync, 2000);
    setInterval(refreshDate, 60000);
  } catch (error) {
    showConnection('offline', '연결 끊김');
    $('#content').textContent = tr('서버 연결 실패: ') + error.message;
  }
}

window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
start();
