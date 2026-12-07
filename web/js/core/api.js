import { tr, locale } from '../i18n.js';
import { setProject } from './state.js';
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

export async function action(op, payload = {}, beforeRender) {
  const next = await request(projectApi('action'), {
    op,
    data: payload,
  });
  beforeRender?.(next);
  setProject(next);
  return next;
}

const aiMessages = {
  AI_BUSY: 'AI 서비스가 일시적으로 혼잡합니다. 잠시 후 다시 시도하세요.',
  AI_LIMIT: 'AI 요청 사용 한도에 도달했습니다. 잠시 후 다시 시도하세요.',
  AI_NETWORK: 'AI 서비스에 연결할 수 없습니다. 네트워크 연결을 확인하세요.',
  AI_TIMEOUT: 'AI 응답 시간이 초과되었습니다. 다시 시도하세요.',
  AI_CONFIG: 'AI 서비스 설정에 문제가 있습니다. 관리자에게 문의하세요.',
  AI_FAILED: 'AI 요청에 실패했습니다. 잠시 후 다시 시도하세요.',
};

export class AiRequestError extends Error {
  constructor(code = 'AI_FAILED') {
    super(tr(aiMessages[Object.hasOwn(aiMessages, code) ? code : 'AI_FAILED']));
    this.code = code;
  }
}

function aiFailure(body, status) {
  const fallback = { 429: 'AI_LIMIT', 502: 'AI_BUSY', 503: 'AI_BUSY', 504: 'AI_TIMEOUT' };
  return new AiRequestError(Object.hasOwn(aiMessages, body?.code) ? body.code : fallback[status]);
}

async function readAiEvents(body, onRetry) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new AiRequestError('AI_NETWORK');
      buffer += decoder.decode(value, { stream: true });
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const event = JSON.parse(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        if (event.type === 'retry') onRetry?.(event.attempt);
        else if (event.type === 'result') return { result: event.result, revision: event.revision };
        else if (event.type === 'error') throw aiFailure(event, event.status);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function aiDraft(kind, input = '', image, { onRetry, signal } = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, 60000);
  try {
    const response = await fetch(projectApi('ai'), {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson, application/json' },
      body: JSON.stringify({ kind, input, language: locale, ...(image ? { image } : {}) }),
    });
    if (response.status === 401 && location.pathname !== '/login') location.replace(loginPage(activeProjectId));
    if (response.ok && response.body && response.headers.get('Content-Type')?.includes('application/x-ndjson')) {
      return await readAiEvents(response.body, onRetry);
    }
    const body = await response.json().catch(error => {
      if (!(error instanceof SyntaxError)) throw error;
      return null; // A tunnel may return an HTML error page instead of JSON.
    });
    if (!response.ok) throw aiFailure(body, response.status);
    if (!body?.result) throw new AiRequestError();
    return body;
  } catch (error) {
    if (error instanceof AiRequestError) throw error;
    throw new AiRequestError(controller.signal.aborted ? 'AI_TIMEOUT' : error instanceof TypeError ? 'AI_NETWORK' : 'AI_FAILED');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}
