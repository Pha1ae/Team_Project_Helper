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
  hour = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
const SLOT_MINUTES = 15;
const SLOT_STEP = SLOT_MINUTES / 60;
const QUARTERS = HOURS.flatMap(h => [h, h + SLOT_STEP, h + 2 * SLOT_STEP, h + 3 * SLOT_STEP]);

export { shift as shiftDate, START, END, DAYS, HOURS, QUARTERS, SLOT_MINUTES, SLOT_STEP, STATES, weekDate, short, hour };
