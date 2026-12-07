import { summarizeMeeting } from './features/meeting-ai.js';
import { bindAccountMenu } from './core/account-menu.js';
import { projectApi, projectStorageKey } from './core/project-paths.js';
import { locale, tr } from './i18n.js';
import { action, request } from './core/api.js';
import { bindCalendar, focusSlot, revealCalendarItem } from './core/calendar-interaction.js';
import { weekDate } from './core/dates.js';
import { bindModal, field, input, openModal, val } from './core/dialog.js';
import { currentWeek, data, onProjectChange, setProject, view, memberName } from './core/state.js';
import { $, byId, toast } from './core/ui.js';
import { bindActionPopovers, closeActionPopover, menuIcon } from './core/action-popover.js';
import { files, fileDialog, updateFileSearch } from './features/files.js';
import { home } from './features/home.js';
import { showAssistant } from './features/assistant.js';
import { notes, noteDialog, chooseNote } from './features/notes.js';
import {
  schedule,
  meetingDialog,
  templateDialog,
  editMeetingDetails,
} from './features/schedule.js';
import { tasks, taskBoard, taskDialog, taskDetails, visibleTaskKeys } from './features/tasks.js';
import { animate, bindNavMotion, cancelGhosts, cancelMotion, captureList, enter, motionEnabled, moveSelection, playList, tweenProgress } from './core/motion.js';

const pages = {
  home: { title: '프로젝트 홈', render: home },
  tasks: { title: '업무 관리', render: tasks },
  schedule: { title: '일정 조율', render: schedule },
  files: { title: '자료 저장실', render: files },
  notes: { title: '회의 기록', render: notes },
};

let dateNeedsRender = false;
let updateNav;
let shownWeek;
let shownMode;
let renderedPage;
let lastProgress;
let profileName = '';
let calendarInput;
let selectedMeeting;

function render({ dataChanged = false, pageChanged = false, section } = {}) {
  if (!data) return;
  if (dataChanged && view.page === 'schedule' && calendarInput?.busy()) return;
  renderAccount();
  dateNeedsRender = false;
  const active = document.activeElement;
  const searchSelection = view.page === 'files' && active?.id === 'fileSearch'
    ? [active.selectionStart, active.selectionEnd, active.selectionDirection]
    : null;
  const page = pages[view.page] || pages.home;
  $('#heading').textContent = tr(page.title);
  const content = $('#content');
  const samePage = document.body.dataset.page === view.page;
  const html = page.render();
  // Unrelated sync updates must not replace controls or interrupt a running animation.
  if (samePage && dataChanged && html === renderedPage) return;
  const keys = { tasks: 'tasks', notes: 'notes', files: 'files' }[view.page];
  const before = samePage && dataChanged && keys && motionEnabled()
    ? captureList(content, new Set(data[keys].map(item => item.id))) : null;
  const noteBefore = samePage && view.page === 'notes' ? $('.note-copy')?.dataset.scrollArea : undefined;
  const weekDelta = samePage && view.page === 'schedule' ? view.week - shownWeek : 0;
  const scheduleChanged = samePage && view.page === 'schedule' && (shownWeek !== view.week || shownMode !== view.mode);
  const oldEventIds = samePage && !scheduleChanged && view.page === 'schedule'
    ? new Set([...content.querySelectorAll('.calendar-event')].map(event => event.dataset.meetingId)) : null;
  const focusedSlot = samePage && !scheduleChanged ? active?.closest('.calendar .slot')?.dataset.id : null;
  const progress = samePage && view.page === 'home' ? $('.task-progress') : null;
  const previousProgress = progress?.position ?? lastProgress;
  const expanded = samePage && view.page === 'home' ? new Set([...content.querySelectorAll('.student-result[open]')].map(el => el.dataset.member)) : null;
  const scrollOffsets = new Map();
  if (samePage) {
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
  if (!samePage) cancelGhosts();
  if (samePage && section === 'note') {
    const next = parsePage(html);
    const layout = $('.notes-layout');
    layout.classList.toggle('notes-detail-active', !!next.querySelector('.notes-detail-active'));
    layout.querySelectorAll('[data-act="select-note"]').forEach(button => {
      if (button.dataset.id === view.noteId) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
    if (noteBefore !== next.querySelector('.note-copy')?.dataset.scrollArea) {
      cancelMotion($('.note-copy'));
      $('.note-reader')?.replaceWith(next.querySelector('.note-reader'));
    }
  } else if (samePage && section === 'week') {
    const next = parsePage(html);
    cancelMotion($('.calendar-days'));
    for (const selector of ['.calendar-period', '.calendar-track', '.calendar-caption', '.calendar-registration', '.schedule-aside']) {
      $(selector).replaceWith(next.querySelector(selector));
    }
    $('#weekSelect').value = String(view.week);
    for (const act of ['prev', 'next']) $(`[data-act="${act}"]`).disabled = next.querySelector(`[data-act="${act}"]`).disabled;
  } else if (samePage && view.page === 'tasks') {
    const next = parsePage(html);
    const toolbar = $('.tasks-toolbar');
    const nextToolbar = next.querySelector('.tasks-toolbar');
    // Keep the focused filter and its label nodes alive across task data updates.
    if (toolbar.querySelector('.segmented-controls').innerHTML !== nextToolbar.querySelector('.segmented-controls').innerHTML) {
      toolbar.replaceWith(nextToolbar);
    }
    $('.kanban').replaceWith(next.querySelector('.kanban'));
  } else {
    content.innerHTML = html;
  }
  refreshSelections();
  renderedPage = html;
  if (!samePage) updateNav?.(pageChanged);
  if (expanded) content.querySelectorAll('.student-result').forEach(el => { el.open = expanded.has(el.dataset.member); });
  content.querySelectorAll('[data-scroll-area]').forEach((el) => {
    const offset = scrollOffsets.get(el.dataset.scrollArea);
    if (offset) el.scrollTo(...offset);
  });
  showAssistant(page.render === home);
  playList(content, before);
  if (view.page === 'schedule') {
    shownWeek = view.week;
    shownMode = view.mode;
    if (weekDelta) animate($('.calendar-days'), [
      { transform: `translateX(${Math.sign(weekDelta) * 54}px)`, opacity: .72 }, { transform: 'none', opacity: 1 },
    ], 'space');
    else if (scheduleChanged) animate($('.calendar-days'), [{ opacity: .45 }, { opacity: 1 }], 'state');
    if (oldEventIds) content.querySelectorAll('.calendar-event').forEach(event => {
      if (!oldEventIds.has(event.dataset.meetingId)) enter(event, 3);
    });
    highlightMeeting();
    if (focusedSlot && !$('#modal').open) {
      const slot = $(`.calendar .slot[data-id="${CSS.escape(focusedSlot)}"]`);
      if (slot) focusSlot(slot);
    }
  }
  if (samePage && view.page === 'notes' && $('.note-copy')?.dataset.scrollArea !== noteBefore) enter($('.note-copy'), 6);
  if (view.page === 'home') {
    const currentProgress = $('.task-progress');
    lastProgress = currentProgress?.position;
    if (previousProgress !== undefined) tweenProgress(currentProgress, $('.task-count strong'), previousProgress);
  }
  if (searchSelection) {
    const search = $('#fileSearch');
    search.focus({ preventScroll: true });
    search.setSelectionRange(...searchSelection);
  }
}

function parsePage(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

function refreshSelections() {
  moveSelection($('.task-filters .segmented-controls'));
  moveSelection($('.notes-list ul'));
}

function filterTasks(filter = null, button) {
  if (view.filter === filter) return;
  view.filter = filter;
  const board = $('.kanban');
  const before = captureList(board, visibleTaskKeys());
  const scrolls = [...board.querySelectorAll('.column-items')].map(pane => pane.scrollTop);
  board.replaceWith(parsePage(taskBoard()));
  $('.kanban').querySelectorAll('.column-items').forEach((pane, i) => { pane.scrollTop = scrolls[i]; });
  button.parentElement.querySelectorAll('button').forEach(option => option.setAttribute('aria-pressed', String(option === button)));
  moveSelection(button.parentElement);
  const scroller = button.closest('.task-filters');
  const { offsetLeft: start, offsetWidth: width } = button;
  if (start < scroller.scrollLeft) scroller.scrollLeft = start;
  else if (start + width > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = start + width - scroller.clientWidth;
  renderedPage = tasks();
  playList($('.kanban'), before);
}

function highlightMeeting(id = selectedMeeting, source) {
  if (!id) return;
  const key = CSS.escape(id);
  const event = $(`.calendar-event[data-meeting-id="${key}"]`);
  const card = $(`.schedule-aside .meeting-entry[data-meeting-id="${key}"]`);
  if (!event || !card) { selectedMeeting = null; return; }
  selectedMeeting = id;
  document.querySelectorAll('.calendar-event, .meeting-jump').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.id === id));
  });
  document.querySelectorAll('.schedule-aside .meeting-entry').forEach(item => {
    item.toggleAttribute('data-selected', item === card);
  });
  if (source === 'calendar') revealCalendarItem(card, card.closest('.schedule-detail-body'));
  if (source === 'list') revealCalendarItem(event, event.closest('.calendar-wrap'));
}

function go(page) {
  const changed = view.page !== page;
  if (changed) calendarInput?.cancel();
  view.page = page;
  sessionStorage.setItem(projectStorageKey('page'), page);
  render({ pageChanged: changed });
  const workspace = $('#workspaceBody');
  workspace.scrollTo(0, 0);
  window.scrollTo(0, 0);
  if (changed) enter(workspace, 13);
}

function showWeek(week, control = '#weekSelect') {
  const next = Math.max(0, Math.min(15, week));
  if (next === view.week) return;
  calendarInput?.cancel();
  view.week = next;
  render({ section: 'week' });
  const controlToFocus = $(control);
  (controlToFocus?.disabled ? $('#weekSelect') : controlToFocus)?.focus({ preventScroll: true });
}

function reloadView() {
  sessionStorage.setItem(projectStorageKey('week'), String(view.week));
  sessionStorage.setItem(projectStorageKey('mode'), view.mode);
  location.reload();
}

const clickHandlers = {
  go,
  'edit-meeting': (id) => editMeetingDetails(byId(data.meetings, id)),
  'my-tasks': () => {
    view.filter = view.actor;
    go('tasks');
  },
  'new-task': (status) => taskDialog(status ? {status} : {}),
  'task-scope': filterTasks,
  'view-task': (id) => taskDetails(byId(data.tasks, id)),
  'select-note': (id, button) => {
    const readerWasHidden = !$('.note-reader')?.getClientRects().length;
    chooseNote(id);
    render({ section: 'note' });
    if (readerWasHidden) enter($('.note-reader'), 8);
    const target = matchMedia('(max-width: 699px)').matches
      ? $('#noteDetailTitle')
      : [...document.querySelectorAll('[data-act="select-note"]')].find((b) => b.dataset.id === button.dataset.id);
    target?.focus({ preventScroll: true });
  },
  'note-list': () => {
    view.noteDetail = false;
    render({ section: 'note' });
    const selected = [...document.querySelectorAll('[data-act="select-note"]')].find((b) => b.dataset.id === view.noteId);
    selected?.focus();
  },
  'new-note': () => noteDialog(),
  'edit-note': (id) => noteDialog(byId(data.notes, id)),
  'review-note': (id) => summarizeMeeting(byId(data.notes, id)),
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
  'jump-meeting': (id, button) => highlightMeeting(id, button.matches('.calendar-event') ? 'calendar' : 'list'),
  slot: (_, button, event) => {
    // Physical clicks are committed on pointerup. Keep native keyboard/AT activation.
    if (event.detail === 0 || view.mode === 'common' && !button.hasAttribute('data-bookable')) calendarInput.activate(button);
  },
};

function renderAccount() {
  const member = (view.isSample && profileName) || memberName(view.actor) || '';
  const role = tr(view.isSample ? '예시 프로젝트 역할' : '프로젝트 멤버');
  $('#sideMember').textContent = member;
  $('#sideMemberRole').textContent = role;
  $('#sideAvatar').textContent = Array.from(member.split(/\s+/).at(-1))[0] || '';
  $('#workspaceAccountToggle').setAttribute('aria-label', `${tr('계정 옵션')}: ${member} · ${role}`);
}

async function editProfile() {
  closeActionPopover($('#workspaceAccount'), true);
  try {
    ({ displayName: profileName } = await request('/api/profile'));
    openModal(tr('프로필 수정'),
      field(tr('표시 이름'), '<input id="displayName" type="text" maxlength="40" autocomplete="nickname" required>'),
      async () => {
        ({ displayName: profileName } = await request('/api/profile', { displayName: val('displayName') }));
        await sync();
        renderAccount();
        toast(tr('표시 이름을 저장했습니다.'));
      });
    $('#displayName').value = profileName || memberName(view.actor);
  } catch (error) {
    toast(tr(error.message), true);
  }
}

function bindUI() {
  document.documentElement.lang = locale;
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = tr(element.dataset.i18n);
  }
  $('#closeModal').setAttribute('aria-label', tr('닫기'));
  bindAccountMenu({
    languages: $('#accountLanguages'), logout: $('#logout'), forget: $('#logoutForget'), editProfile: $('#editProfile'),
    onLanguageChange: reloadView, onError: (message) => toast(tr(message), true),
  });
  $('#editProfile').onclick = editProfile;
  $('#inviteMember').insertAdjacentHTML('afterbegin', menuIcon('invite'));
  updateNav = bindNavMotion($('#nav'));
  window.addEventListener('wheel', cancelGhosts, { passive: true });
  window.addEventListener('touchmove', cancelGhosts, { passive: true });
  window.addEventListener('resize', () => { cancelGhosts(); refreshSelections(); });
  $('#nav').setAttribute('aria-label', tr('프로젝트'));
  $('#nav').addEventListener('click', (event) => {
    const button = event.target.closest('[data-page]');
    if (button && button.dataset.page !== view.page) go(button.dataset.page);
  });
  bindModal();
  $('#modal').addEventListener('close', () => {
    calendarInput?.clearSelection();
    if (dateNeedsRender && !$('#modal').open) render();
  });

  const content = $('#content');
  calendarInput = bindCalendar(content, {
    save: (slots, available) => action('availability_batch', { slots, available }),
    book: meetingDialog,
    onError: error => toast(tr(error.message), true),
    refresh: () => { if (view.page === 'schedule') render(); },
  });
  bindActionPopovers(document.body);
  content.addEventListener('input', (event) => {
    if (event.target.id === 'fileSearch') { cancelGhosts(); updateFileSearch(event.target.value); }
  });
  content.addEventListener('change', async (event) => {
    const field = event.target;
    try {
      if (field.id === 'fileKind') {
        cancelGhosts();
        view.fileKind = field.value;
        updateFileSearch(view.search);
      } else if (field.id === 'weekSelect') {
        showWeek(Number(field.value));
      } else if (field.id === 'calendarMode') {
        calendarInput.cancel();
        view.mode = field.value;
        render();
        $('#calendarMode')?.focus({ preventScroll: true });
      }
    } catch (error) {
      toast(tr(error.message), true);
      render();
    }
  });
  content.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-act]');
    if (!button) {
      const card = event.target.closest('.schedule-aside .meeting-entry');
      if (card && !event.target.closest('button, select, a')) highlightMeeting(card.dataset.meetingId, 'list');
      return;
    }
    if (button.disabled) return;
    const { act, id } = button.dataset;
    const popover = button.closest('.action-popover');
    if (popover) closeActionPopover(popover, true);
    try {
      if (Object.hasOwn(clickHandlers, act)) {
        await clickHandlers[act](id, button, event);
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
  onProjectChange(() => render({ dataChanged: true }));
  try {
    const status = await request('/api/status');
    view.today = status.today;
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

    const [metadata, project, profile] = await Promise.all([
      request(projectApi()),
      request(projectApi('state')),
      request('/api/profile'),
    ]);
    profileName = profile.displayName;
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
    $('#workspaceSample').hidden = !view.isSample;
    invite.onclick = () => {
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
    $('#workspaceEmail').textContent = metadata.email;
    $('#workspaceAccountToggle').hidden = false;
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
