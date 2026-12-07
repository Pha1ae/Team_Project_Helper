import { tr, locale } from '../i18n.js';
import { view, setProject } from './state.js';
import { activeProjectId, loginPage, projectApi } from './project-paths.js';

async function request(path, p) {
  const r = await fetch(
    path,
    p === undefined
      ? {}
      : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p),
      },
  );
  let j;
  try {
    j = await r.json();
  } catch {
    throw Error(tr('서버 응답을 읽을 수 없습니다.'));
  }
  if (!r.ok) {
    if (r.status === 401 && location.pathname !== '/login') location.replace(loginPage(activeProjectId));
    throw Error(tr(j.error || `HTTP ${r.status}`));
  }
  return j;
}

export { request };

export async function action(op, payload = {}) {
  const next = await request(projectApi('action'), {
    op,
    data: payload,
  });
  setProject(next);
  return next;
}

export async function aiDraft(kind, input = '', image) {
  if (!view.apiReady) throw Error(tr('Gemini API 키를 설정하고 서버를 다시 실행하세요.'));
  const response = await request(projectApi('ai'), {
    kind,
    input,
    language: locale,
    ...(image ? { image } : {}),
  });
  return response;
}
