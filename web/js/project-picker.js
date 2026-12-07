import { request } from './core/api.js';
import { loginPage, projectApi, projectPage } from './core/project-paths.js';
import { $, E } from './core/ui.js';
import { languageKey, locale, tr } from './i18n.js';

const list = $('#projectList');
const feedback = $('#pickerFeedback');
const form = $('#projectForm');
const dialog = $('#newProjectDialog');
let projects = [];
let saving = false;
let projectBusy = false;
let editing = null;
let filter = 'all';
const summaries = new Map();

function metrics(project) {
  return request(projectApi('state', project.id)).then((state) => {
    const total = state.tasks.length;
    const done = state.tasks.filter((t) => t.status === '완료').length;
    summaries.set(project.id, { total, done, members: state.members });
  }).catch(() => summaries.set(project.id, null));
}

function projectState(summary) {
  if (!summary) return 'unknown';
  if (!summary.total) return 'empty';
  return summary.done === summary.total ? 'done' : 'active';
}


function showFeedback(message, isError = false) {
  feedback.textContent = message;
  feedback.classList.toggle('error', isError);
  feedback.hidden = !message;
}

function showFormError(message) {
  const el = $('#projectFormError');
  el.textContent = message;
  el.hidden = !message;
}

function openProjectForm(project = null) {
  editing = project;
  form.reset();
  if (editing) {
    form.elements.name.value = editing.name;
    form.elements.description.value = editing.description;
  }
  $('#createTitle').textContent = tr(editing ? '프로젝트 수정' : '새 프로젝트');
  $('#createProject').textContent = tr(editing ? '저장' : '프로젝트 추가');
  showFormError('');
  dialog.showModal();
}

function projectCard(project) {
  const tile = document.createElement('article');
  tile.className = 'project-tile';
  const card = document.createElement('a');
  card.className = 'project-card';
  card.href = projectPage(project.id);
  const titleId = 'project-title-' + project.id;
  const title = project.id === 'default' ? tr(project.name) : project.name;
  const description = project.id === 'default' || project.isSample ? tr(project.description) : project.description;
  card.setAttribute('aria-labelledby', titleId);
  if (project.isSample) card.setAttribute('aria-describedby', titleId + '-sample');
  const summary = summaries.get(project.id);
  const status = projectState(summary);
  const statusLabel = tr(({ active: '진행 중', done: '완료', empty: '업무 없음', unknown: '상태 확인 중' })[status]);
  const roster = summary?.members.map(tr).join(' · ') || '';
  const progress = summary
    ? `<progress max="${Math.max(1, summary.total)}" value="${summary.done}" aria-label="${E(summary.total ? tr('업무 완료') : tr('업무 없음'))}"></progress>`
    : '<div class="progress-placeholder" aria-hidden="true"></div>';
  card.innerHTML = `<div class="project-badges">
      ${project.isSample ? `<span class="project-status sample-badge" id="${E(titleId)}-sample">${E(tr('예시 프로젝트'))}</span>` : ''}
      ${status === 'unknown' ? '' : `<span class="project-status ${status}">${E(statusLabel)}</span>`}
    </div>
    <h2 id="${E(titleId)}">${E(title)}</h2>
    ${description ? `<p class="project-excerpt">${E(description)}</p>` : ''}
    <div class="project-meta">
      <div class="project-meta-line"><span>${E(tr('업무 완료'))}</span><strong>${summary ? `${summary.done} / ${summary.total}` : '–'}</strong></div>
      ${progress}
      <div class="project-roster" title="${E(roster)}">${E(roster || (summary ? '–' : tr(summaries.has(project.id) ? '프로젝트 현황을 불러오지 못했습니다.' : '프로젝트 현황 불러오는 중…')))}</div>
    </div>`;
  tile.append(card);
  if (project.canManage) {
    const menu = document.createElement('details');
    menu.className = 'task-menu project-card-menu';
    menu.innerHTML = `<summary aria-label="${E(tr('프로젝트 옵션') + ': ' + title)}">⋯</summary>
      <div><button type="button">${E(tr('수정'))}</button><button type="button" class="danger">${E(tr('삭제'))}</button></div>`;
    const [edit, remove] = menu.querySelectorAll('button');
    edit.onclick = () => { menu.open = false; openProjectForm(project); };
    remove.onclick = () => removeProject(project, menu, remove);
    tile.append(menu);
  }
  return tile;
}

async function removeProject(project, menu, button) {
  const warning = tr(project.isSample
    ? '이 예시 프로젝트를 삭제할까요? 나중에 새 예시를 만들 수 있습니다.'
    : '이 프로젝트를 삭제할까요? 모든 팀원의 목록에서 사라집니다.');
  if (projectBusy || !confirm(warning)) return;
  projectBusy = button.disabled = true;
  try {
    await request(projectApi('delete', project.id), {});
    projects = projects.filter((item) => item.id !== project.id);
    summaries.delete(project.id);
    renderProjects();
    (project.isSample ? $('#createSample') : $('#openProject')).focus();
    showFeedback(tr(project.isSample ? '예시 프로젝트를 삭제했습니다.' : '프로젝트를 삭제했습니다.'));
  } catch (error) {
    menu.open = false;
    showFeedback(error.message, true);
  } finally {
    projectBusy = button.disabled = false;
  }
}

function renderProjects() {
  $('#createSample').hidden = projects.some((project) => project.isSample);
  const filtered = projects.filter((project) => filter === 'all' || projectState(summaries.get(project.id)) === filter);
  const active = document.activeElement?.closest?.('a.project-card')?.getAttribute('href');
  list.replaceChildren(...filtered.map(projectCard));
  if (!filtered.length) {
    const message = document.createElement('p');
    message.className = 'picker-empty muted';
    message.textContent = tr('표시할 프로젝트가 없습니다.');
    list.append(message);
  }
  if (active) [...list.querySelectorAll('a')].find((a) => a.getAttribute('href') === active)?.focus();
  $('#pickerCount').textContent = locale === 'en' ? `${projects.length} projects` : `참여 중인 프로젝트 ${projects.length}개`;
  const labels = { all: '전체', active: '진행 중', done: '완료' };
  document.querySelectorAll('[data-filter]').forEach((button) => {
    const key = button.dataset.filter;
    const count = key === 'all' ? projects.length : projects.filter((p) => projectState(summaries.get(p.id)) === key).length;
    button.setAttribute('aria-pressed', String(key === filter));
    button.textContent = tr(labels[key]) + '  ' + count;
  });
}

function bindPicker() {
  $('#openProject').addEventListener('click', () => openProjectForm());
  $('#createSample').onclick = async (event) => {
    const button = event.currentTarget;
    if (projectBusy) return;
    projectBusy = button.disabled = true;
    try {
      const project = await request('/api/projects/sample', {});
      projects = [project, ...projects.filter((item) => item.id !== project.id)];
      filter = 'all';
      renderProjects();
      list.querySelector(`a[href="${projectPage(project.id)}"]`)?.focus();
      await metrics(project);
      renderProjects();
      showFeedback(tr('예시 프로젝트를 만들었습니다.'));
    } catch (error) {
      showFeedback(error.message, true);
    } finally {
      projectBusy = button.disabled = false;
    }
  };
  const filters = document.querySelector('.picker-filters');
  filters.setAttribute('aria-label', tr('프로젝트 상태'));
  filters.addEventListener('click', (event) => {
    const button = event.target.closest('[data-filter]');
    if (!button) return;
    filter = button.dataset.filter;
    renderProjects();
  });
}

function bindDialog() {
  const submit = $('#createProject');
  const close = $('#closeProjectDialog');
  const cancel = $('#cancelProjectDialog');
  close.setAttribute('aria-label', tr('닫기'));
  close.onclick = cancel.onclick = () => dialog.close();
  dialog.addEventListener('cancel', (event) => {
    if (saving) event.preventDefault();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    saving = submit.disabled = close.disabled = cancel.disabled = true;
    showFormError('');
    showFeedback('');
    const values = new FormData(form);
    try {
      const project = await request(editing ? projectApi('update', editing.id) : '/api/projects', {
        name: values.get('name'),
        description: values.get('description'),
      });
      if (editing) {
        projects = projects.map((item) => item.id === project.id ? project : item);
        showFeedback(tr('프로젝트를 수정했습니다.'));
      } else {
        projects = [...projects, project];
        await metrics(project);
        showFeedback(tr('프로젝트를 추가했습니다.'));
      }
      filter = 'all';
      dialog.close();
      renderProjects();
      list.querySelector(`a[href="${projectPage(project.id)}"]`)?.focus();
    } catch (error) {
      showFormError(error.message);
    } finally {
      saving = submit.disabled = close.disabled = cancel.disabled = false;
    }
  });
}

async function start() {
  document.documentElement.lang = locale;
  document.title = tr('프로젝트');
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = tr(element.dataset.i18n);
  }
  list.setAttribute('aria-label', tr('프로젝트'));
  const account = $('#pickerAccount');
  const accountToggle = $('#pickerAccountToggle');
  accountToggle.setAttribute('aria-label', tr('계정 옵션'));
  document.addEventListener('click', (event) => {
    document.querySelectorAll('.picker-account[open], .project-card-menu[open]').forEach((menu) => {
      if (!menu.contains(event.target)) menu.open = false;
    });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const menu = document.activeElement?.closest('details[open]');
    if (menu && (menu === account || menu.classList.contains('project-card-menu'))) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  const language = $('#pickerLanguage');
  language.setAttribute('aria-label', tr('언어'));
  language.value = locale;
  language.onchange = () => {
    localStorage.setItem(languageKey, language.value);
    location.reload();
  };
  const logoutButtons = [$('#logout'), $('#logoutForget')];
  for (const button of logoutButtons) button.onclick = async () => {
    logoutButtons.forEach((item) => { item.disabled = true; });
    try {
      await request('/api/auth/logout', { keepRemembered: button.id === 'logout' });
      location.replace(loginPage());
    } catch (error) {
      showFeedback(error.message, true);
      logoutButtons.forEach((item) => { item.disabled = false; });
    }
  };
  $('#projectHome').hidden = false;
  bindDialog();
  bindPicker();
  try {
    const response = await request('/api/projects');
    $('#pickerMember').textContent = response.email;
    $('#pickerAvatar').textContent = response.email[0].toUpperCase();
    projects = response.projects;
    renderProjects();
    await Promise.all(projects.map(metrics));
    renderProjects();
  } catch (error) {
    showFeedback(error.message, true);
  } finally {
    list.setAttribute('aria-busy', 'false');
  }
}
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
start();
