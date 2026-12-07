import { EN } from './en.js';

// Language preference stays in this browser, independently of the session.
const languageKey = 'tph-language';
const locale = (localStorage.getItem(languageKey) ?? localStorage.getItem('tph-language:guest')) === 'en' ? 'en' : 'ko';
function tr(s) {
  if (locale !== 'en') return s;
  if (Object.hasOwn(EN, s)) return EN[s];
  return s;
}

export { locale, languageKey, tr };
