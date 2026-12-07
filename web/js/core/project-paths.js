const match = location.pathname.match(/^\/project\/(default|[a-f0-9]{32})\/?$/);

export const activeProjectId = match?.[1] ?? null;
export const projectPage = (id) => '/project/' + encodeURIComponent(id);
export const projectStorageKey = (key) => 'tph-' + key + ':' + activeProjectId;
export const projectApi = (operation = '', id = activeProjectId) =>
  '/api/projects/' + id + (operation ? '/' + operation : '');
export const projectFile = (id) =>
  projectPage(activeProjectId) + '/files/' + encodeURIComponent(id);

export function loginPage(returnTo = '') {
  return returnTo ? '/login?' + new URLSearchParams({ project: returnTo }) : '/login';
}
