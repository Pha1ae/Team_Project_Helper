import { tr } from '../i18n.js';
import { aiDraft } from '../core/api.js';
import { $, E, homeCardHeader } from '../core/ui.js';
import { animate, cancelMotion, enter } from '../core/motion.js';

let running = false;
let failedRequest = null;
let transcript = [];

function resizeAssistantInput(input, animateHeight = false) {
  if (!input.clientWidth) return;
  const content = input.closest('.home-card-content');
  const scrollTop = content.scrollTop;
  const from = input.getBoundingClientRect().height;
  cancelMotion(input);
  input.style.height = '0px';
  const to = input.scrollHeight + input.offsetHeight - input.clientHeight;
  input.style.height = `${to}px`;
  content.scrollTop = scrollTop;
  if (animateHeight && Math.abs(from - to) > 1) {
    animate(input, [{ height: `${from}px` }, { height: `${to}px` }], 'state');
  }
}

function setAssistantInput(value, focus = false) {
  const input = $('#assistantInput');
  input.value = value;
  resizeAssistantInput(input, true);
  if (focus) {
    input.focus({ preventScroll: true });
    const content = input.closest('.home-card-content');
    const delta = input.getBoundingClientRect().top - content.getBoundingClientRect().top;
    if (delta < 0 || delta + input.clientHeight > content.clientHeight) content.scrollTop += delta - 4;
  }
}

function chat(role, text) {
  transcript.push({ role, text });
  const log = $('#assistantChat');
  if (transcript.length > 12) {
    transcript.shift();
    log.firstElementChild?.remove();
  }
  log.insertAdjacentHTML('beforeend', `<div class="chat-turn ${role}"><strong>${tr(role === 'user' ? '나' : 'AI')}</strong><p>${E(text)}</p></div>`);
  if (!$('#assistantMount').hidden) enter(log.lastElementChild, role === 'user' ? 7 : 13);
}

function message(text, isError = false) {
  const node = $('#assistantStatus');
  node.hidden = !text;
  node.textContent = text;
  node.classList.toggle('error', isError);
}

function loading(active) {
  const indicator = $('#assistantLoading');
  indicator.hidden = !active;
  if (active) indicator.textContent = tr('AI 처리 중…');
  $('#assistantChat').setAttribute('aria-busy', String(active));
}

function send(event) {
  event.preventDefault();
  if (running) return;
  const text = $('#assistantInput').value.trim();
  if (!text) return;
  if (failedRequest?.text === text) return generateReply(failedRequest);
  const recent = transcript.slice(-10).map(t => ({ role: t.role, text: t.text.slice(0, 2000) }));
  return generateReply({ text, recent });
}

async function generateReply(input) {
  if (!input || running) return;
  failedRequest = null;
  $('#retryAssistant').hidden = true;
  running = true;
  loading(true);
  $('#sendAssistant').disabled = true;
  message('');
  try {
    const envelope = await aiDraft('assistant', input, undefined, {
      onRetry: () => { $('#assistantLoading').textContent = tr('AI 서비스에 다시 연결 중…'); },
    });
    // Keep failed sends out of history so retrying can add only one exchange.
    chat('user', input.text);
    chat('assistant', envelope.result.text);
    if ($('#assistantInput').value.trim() === input.text) setAssistantInput('');
  } catch (error) {
    failedRequest = input;
    $('#retryAssistant').hidden = false;
    message(tr(error.message), true);
  } finally {
    running = false;
    loading(false);
    $('#sendAssistant').disabled = false;
  }
}

export function showAssistant(visible) {
  const mount = $('#assistantMount');
  mount.hidden = !visible;
  if (!visible || mount.childElementCount) return;
  mount.innerHTML = `
    ${homeCardHeader(tr('프로젝트 AI'))}
    <div class="home-card-content assistant-workspace">
      <div class="assistant-prompts">
        <button type="button" class="button-tonal" data-prompt="프로젝트 브리핑과 현재 진행 상황을 요약해 주세요.">${tr('진행 요약')}</button>
        <button type="button" class="button-tonal" data-prompt="이번 주 회의와 준비 사항을 정리해 주세요.">${tr('회의 준비')}</button>
        <button type="button" class="button-tonal" data-prompt="남은 업무와 마감일을 정리해 주세요.">${tr('남은 업무')}</button>
      </div>
      <div id="assistantChat" class="assistant-chat" aria-live="polite"></div>
      <form id="assistantComposer">
        <div class="assistant-input-group">
          <label for="assistantInput" class="figma-visually-hidden">${tr('AI에게 요청')}</label>
          <textarea id="assistantInput" maxlength="16000" rows="2" placeholder="${E(tr('프로젝트에 대해 무엇이든 물어보세요.'))}"></textarea>
          <div class="assistant-input-actions">
            <span class="muted ai-progress" id="assistantLoading" role="status" hidden>${tr('AI 처리 중…')}</span>
            <button type="submit" id="sendAssistant" class="primary assistant-send" aria-label="${E(tr('AI에게 요청'))}" title="${E(tr('AI에게 요청'))}">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V3m-4 4 4-4 4 4"/></svg>
            </button>
          </div>
        </div>
      </form>
      <p id="assistantStatus" role="status" aria-live="polite" hidden></p>
      <button type="button" class="button-tonal" id="retryAssistant" hidden>${tr('다시 시도')}</button>
    </div>
    <footer class="home-card-footer"><small>${tr('입력과 필요한 프로젝트 정보가 Gemini로 전송됩니다.')}</small></footer>`;
  {
    const input = $('#assistantInput');
    input.addEventListener('input', () => resizeAssistantInput(input, true));
    let lastWidth = 0;
    new ResizeObserver(([entry]) => {
      const { width } = entry.contentRect;
      if (width === lastWidth) return;
      lastWidth = width;
      resizeAssistantInput(input);
    }).observe(input.parentElement);
  }
  mount.querySelectorAll('[data-prompt]').forEach((button) => {
    button.onclick = () => {
      if (running) return;
      setAssistantInput(tr(button.dataset.prompt), true);
    };
  });
  $('#assistantComposer').onsubmit = send;
  $('#retryAssistant').onclick = () => generateReply(failedRequest);
}
