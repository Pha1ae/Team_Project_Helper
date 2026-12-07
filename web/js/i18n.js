import { EN } from './en.js';

// Language preference stays in this browser, independently of the session.
const languageKey = 'tph-language';
const locale = (localStorage.getItem(languageKey) ?? localStorage.getItem('tph-language:guest')) === 'en' ? 'en' : 'ko';
function tr(s) {
  if (locale !== 'en') return s;
  if (Object.hasOwn(EN, s)) return EN[s];
  for (const [ko, en] of [
    ['Gemini 응답 구조 오류: ', 'Gemini response schema error: '],
    ['Gemini 응답 미완료: ', 'Gemini response incomplete: '],
    ['Gemini 응답 없음: ', 'No Gemini response: '],
  ])
    if (typeof s === 'string' && s.startsWith(ko)) return en + s.slice(ko.length);
  return s;
}

export { locale, languageKey, tr };
