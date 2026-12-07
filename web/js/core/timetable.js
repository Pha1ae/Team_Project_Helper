import { DAYS, HOURS, SLOT_MINUTES, QUARTERS } from './dates.js';

const EN_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const START_MINUTE = HOURS[0] * 60;
const END_MINUTE = (HOURS.at(-1) + 1) * 60;

function weekday(event) {
  if (typeof event.weekday === 'string') {
    const key = event.weekday.normalize('NFKC').trim().toLowerCase().replace(/요일$/, '').replace(/\.$/, '');
    const korean = DAYS.indexOf(key);
    return korean >= 0 ? korean : EN_DAYS.findIndex(day => key === day || key === day.slice(0, 3));
  }
  // Older integrations used Monday=0. Never guess the base from numeric strings.
  return Number.isInteger(event.day) ? event.day : -1;
}

function minuteOfDay(value) {
  if (typeof value !== 'string') return NaN;
  const s = value.normalize('NFKC').trim().toLowerCase();
  const match = /^(?:(오전|오후|am|pm)\s*)?(\d{1,2}):([0-5]\d)(?:\s*(오전|오후|am|pm))?$/.exec(s);
  if (!match || (match[1] && match[4])) return NaN;
  const marker = match[1] || match[4];
  let h = Number(match[2]);
  if (marker) {
    if (h < 1 || h > 12) return NaN;
    h = h % 12 + (marker === 'pm' || marker === '오후' ? 12 : 0);
  }
  return h <= 23 ? h * 60 + Number(match[3]) : NaN;
}

export function clockText(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export function timetableRegistration(events) {
  if (!Array.isArray(events) || !events.length || events.length > DAYS.length * QUARTERS.length) {
    throw Error('수업 시간을 확인할 수 없습니다. 더 선명한 시간표 이미지를 선택하세요.');
  }
  const occupied = new Set();
  const courses = events.map(event => {
    if (!event || typeof event !== 'object') throw Error('수업 시간을 확인할 수 없습니다. 더 선명한 시간표 이미지를 선택하세요.');
    const day = weekday(event), start = minuteOfDay(event.start), end = minuteOfDay(event.end);
    if (day < 0 || day >= DAYS.length || !(start < end)) {
      throw Error('수업 시간을 확인할 수 없습니다. 더 선명한 시간표 이미지를 선택하세요.');
    }
    if (start < START_MINUTE || end > END_MINUTE) throw Error('수업 시간이 달력 범위(08:00~22:00)를 벗어났습니다.');
    // A slot is busy if any course overlaps it. End time is exclusive.
    const from = Math.floor(start / SLOT_MINUTES) * SLOT_MINUTES;
    const to = Math.ceil(end / SLOT_MINUTES) * SLOT_MINUTES;
    for (let t = from; t < to; t += SLOT_MINUTES) occupied.add(`${day}|${t / 60}`);
    return { day, start, end, from, to, title: event.title };
  }).sort((a, b) => a.day - b.day || a.start - b.start || a.end - b.end);
  const slots = [];
  for (let day = 0; day < DAYS.length; day++) {
    for (let t = START_MINUTE; t < END_MINUTE; t += SLOT_MINUTES) {
      const key = `${day}|${t / 60}`;
      if (!occupied.has(key)) slots.push(key);
    }
  }
  return { slots, courses };
}
