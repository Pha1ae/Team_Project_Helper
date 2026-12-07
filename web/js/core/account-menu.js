import { menuIcon } from './action-popover.js';
import { languageKey, locale, tr } from '../i18n.js';
import { request } from './api.js';
import { loginPage } from './project-paths.js';

export function bindAccountMenu({ languages, logout, forget, editProfile, onLanguageChange = () => location.reload(), onError }) {
  languages.setAttribute('aria-label', tr('언어'));
  languages.innerHTML = [['ko', '한국어'], ['en', 'English']].map(([code, label]) =>
    `<button type="button" data-language="${code}" lang="${code}"${code === locale ? ' aria-current="true"' : ''}>${menuIcon('language')}${label}${code === locale ? menuIcon('check') : ''}</button>`
  ).join('');
  for (const button of languages.querySelectorAll('button')) button.onclick = () => {
    if (button.dataset.language === locale) return;
    localStorage.setItem(languageKey, button.dataset.language);
    onLanguageChange();
  };
  logout.insertAdjacentHTML('afterbegin', menuIcon('logout'));
  forget.insertAdjacentHTML('afterbegin', menuIcon('forget'));
  editProfile?.insertAdjacentHTML('afterbegin', menuIcon('edit'));

  const buttons = [logout, forget];
  for (const button of buttons) button.onclick = async () => {
    buttons.forEach((item) => { item.disabled = true; });
    try {
      await request('/api/auth/logout', { keepRemembered: button === logout });
      location.replace(loginPage());
    } catch (error) {
      buttons.forEach((item) => { item.disabled = false; });
      onError(error.message);
    }
  };
}
