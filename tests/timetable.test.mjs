import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null };
const { timetableRegistration } = await import('../web/js/core/timetable.js');

function blocked(slots, day) {
  return Array.from({ length: 56 }, (_, i) => i / 4 + 8).filter(t => !slots.includes(`${day}|${t}`));
}

test('named weekdays, legacy indices, AM/PM and overlapping courses map to exact busy slots', () => {
  const rows = [
    { weekday: 'Sunday', start: '오후 8:15', end: '10:00 PM', title: 'Evening' },
    { weekday: '월요일', start: '09:10', end: '10:00' },
    { day: 0, start: '10:00', end: '10:40' },
    { weekday: 'Monday', start: '09:55', end: '10:05' },
    { weekday: 'Fri.', start: '12:00 PM', end: '13:00' },
  ];
  const { slots, courses } = timetableRegistration(rows);
  assert.deepEqual(blocked(slots, 0), [9, 9.25, 9.5, 9.75, 10, 10.25, 10.5]);
  assert.deepEqual(blocked(slots, 1), []);
  assert.deepEqual(blocked(slots, 4), [12, 12.25, 12.5, 12.75]);
  assert.deepEqual(blocked(slots, 6), [20.25, 20.5, 20.75, 21, 21.25, 21.5, 21.75]);
  assert.deepEqual(courses.map(course => course.day), [0, 0, 0, 4, 6]);
  assert.deepEqual(timetableRegistration([...rows].reverse()).slots, slots);
  assert.deepEqual([courses[0].start, courses[0].from, courses[2].to], [550, 540, 645]);
});

test('malformed and out-of-grid rows abort registration instead of silently marking periods free', () => {
  const valid = { weekday: 'Tuesday', start: '08:00', end: '08:30' };
  for (const row of [
    { ...valid, weekday: '1' }, { day: 7, start: '09:00', end: '10:00' },
    { ...valid, start: '午前 08:00' }, { ...valid, start: '8:70' },
    { ...valid, end: '08:00' }, { ...valid, start: '07:45' }, { ...valid, end: '22:01' },
  ]) assert.throws(() => timetableRegistration([valid, row]));
  assert.throws(() => timetableRegistration([]));
  assert.deepEqual(blocked(timetableRegistration([valid]).slots, 1), [8, 8.25]);
});
