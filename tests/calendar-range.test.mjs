import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availableRuns, bookingRange, sweptSlots } from '../web/js/core/calendar-range.js';

test('sparse pointer moves visit every crossed row and can move across days', () => {
  assert.deepEqual(sweptSlots({ day: 2, row: 4 }, { day: 2, row: 9 }).map(p => p.row), [4, 5, 6, 7, 8, 9]);
  assert.deepEqual(sweptSlots({ day: 3, row: 2 }, { day: 0, row: 2 }).map(p => p.day), [3, 2, 1, 0]);
});

test('meeting selections stop at the first unavailable or occupied quarter in either direction', () => {
  const canBook = row => [1, 2, 3, 5, 6, 7].includes(row);
  assert.deepEqual(bookingRange(2, 6, canBook), { first: 2, last: 3 });
  assert.deepEqual(bookingRange(7, 1, canBook), { first: 5, last: 7 });
  assert.deepEqual(bookingRange(3, 3, canBook), { first: 3, last: 3 });
  assert.equal(bookingRange(4, 6, canBook), null);
});


test('each uninterrupted available block has one half-open label range', () => {
  assert.deepEqual(availableRuns([true, true, false, true, false, true, true, true]), [
    { start: 0, end: 2 }, { start: 3, end: 4 }, { start: 5, end: 8 },
  ]);
  assert.deepEqual(availableRuns([false, false]), []);
});
