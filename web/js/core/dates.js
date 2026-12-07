import { tr } from '../i18n.js';

const START = '2026-08-31',
  END = '2026-12-18',
  DAYS = ['월', '화', '수', '목', '금', '토', '일'],
  HOURS = Array.from({ length: 14 }, (_, i) => i + 8),
  STATES = ['할 일', '진행 중', '완료'];
const shift = (d, n) => {
  const x = new Date(d + 'T12:00:00Z');
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
},
  weekDate = (w, d = 0) => shift(START, w * 7 + d),
  short = (d) => (d ? d.slice(5).replace('-', '/') : tr('미정')),
  hour = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${h % 1 ? '30' : '00'}`;

export { shift as shiftDate, START, END, DAYS, HOURS, STATES, weekDate, short, hour };
