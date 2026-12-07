import { START } from './dates.js';
import { projectStorageKey } from './project-paths.js';

// Project data comes from the server; view preferences stay in the current tab.
export const view = {
  actor: null,
  isSample: false,
  page: sessionStorage.getItem(projectStorageKey('page')) || 'home',
  week: 0,
  mode: 'mine',
  scheduleWindow: '',
  filter: '전체',
  taskScope: 'all',
  search: '',
  fileKind: 'all',
  today: START,
  apiReady: false,
};

export let data;
const listeners = new Set();

export function onProjectChange(listener) {
  listeners.add(listener);
}

export function setProject(next, { notify = true } = {}) {
  if (data && !(next.revision >= data.revision)) return;
  const changed = !data || next.revision !== data.revision;
  data = next;
  if (notify && changed) listeners.forEach((listener) => listener());
}

export function currentWeek() {
  return Math.max(
    0,
    Math.min(15, Math.floor((Date.parse(view.today) - Date.parse(START)) / 604800000)),
  );
}
