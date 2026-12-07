import { request } from './core/api.js';
import { projectApi, projectPage } from './core/project-paths.js';
import { $ } from './core/ui.js';
import { languageKey, locale, tr } from './i18n.js';

const emailForm = $('#emailForm');
const codeForm = $('#codeForm');
const email = $('#loginEmail');
const code = $('#loginCode');
const send = $('#sendCode');
const verify = $('#verifyCode');
const resend = $('#resendCode');
const feedback = $('#loginFeedback');
const target = new URLSearchParams(location.search).get('project');
let issuedTo = '';
let sending = false;
let verifying = false;

function show(message, error = false) {
  feedback.textContent = message;
  feedback.classList.toggle('error', error);

}

function update() {
  const active = issuedTo && email.value.trim().toLowerCase() === issuedTo;
  codeForm.hidden = !active;
  send.hidden = !!active;
  send.disabled = sending || verifying;
  resend.disabled = sending || verifying;
  verify.disabled = sending || verifying;
  email.readOnly = sending || verifying;

}

async function openWorkspace() {
  if (/^(?:default|[a-f0-9]{32})$/.test(target ?? '')) {
    try {
      await request(projectApi('', target));
      location.replace(projectPage(target));
      return;
    } catch { /* This account may not belong to the requested project. */ }
  }
  location.replace('/');
}

function stageHelp() {
  show(tr(codeForm.hidden
    ? '기억된 브라우저에서는 이메일만 입력하세요. 그 외에는 인증 코드를 보냅니다.'
    : '이메일로 코드를 보냈습니다. 코드는 10분 동안 유효합니다.'));
}

async function requestCode(forceCode = false) {
  if (sending || verifying || !emailForm.reportValidity()) return;
  sending = true;
  update();
  show(tr('이메일 확인 중…'));
  try {
    const result = await request('/api/auth/code', { email: email.value, forceCode });
    if (result.signedIn) {
      verifying = true;
      await openWorkspace();
      return;
    }
    issuedTo = email.value.trim().toLowerCase();
    code.value = '';
  } catch (error) {
    show(error.message, true);
  } finally {
    sending = false;
    update();
    if (!verifying && !feedback.classList.contains('error')) {
      stageHelp();
      if (!codeForm.hidden) code.focus();
    }
  }
}

emailForm.onsubmit = (event) => {
  event.preventDefault();
  if (codeForm.hidden) requestCode();
  else code.focus();
};
resend.onclick = () => requestCode(true);

codeForm.onsubmit = async (event) => {
  event.preventDefault();
  if (!issuedTo || codeForm.hidden || sending || verifying) return;
  verifying = true;
  update();
  show(tr('인증 코드 확인 중…'));
  try {
    await request('/api/auth/verify', { email: issuedTo, code: code.value, remember: $('#rememberBrowser').checked });
    await openWorkspace();
  } catch (error) {
    show(error.message, true);
    verifying = false;
    update();
  }
};

email.oninput = () => { update(); stageHelp(); };
code.placeholder = tr('6자리 코드');
document.documentElement.lang = locale;
document.title = tr('로그인');
for (const element of document.querySelectorAll('[data-i18n]')) element.textContent = tr(element.dataset.i18n);
$('#loginLanguage').setAttribute('aria-label', tr('언어'));
$('#loginLanguage').value = locale;
$('#loginLanguage').onchange = (event) => {
  localStorage.setItem(languageKey, event.target.value);
  location.reload();
};
update();
stageHelp();
