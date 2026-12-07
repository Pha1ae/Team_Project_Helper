import { DAYS, QUARTERS, SLOT_STEP, hour, short } from './dates.js';
import { tr } from '../i18n.js';
import { bookingRange, sweptSlots } from './calendar-range.js';

export function bindCalendar(root, { save, book, onError, refresh }) {
  let stroke, heldSelection, saving = false, frame = 0, pointer, lastScrollFrame;
  const slotAt = (grid, day, row) => grid.querySelector(`.slot[data-day="${day}"][data-row="${row}"]`);
  const pos = button => ({ day: Number(button.dataset.day), row: Number(button.dataset.row) });
  const selectStatus = (grid, message) => {
    const panel = grid.closest('.schedule-calendar');
    if (!panel) return;
    const hint = panel.querySelector('#calendarHint');
    const status = panel.querySelector('#calendarSelection');
    hint.classList.toggle('calendar-hint-muted', !!message);
    hint.setAttribute('aria-hidden', String(!!message));
    status.hidden = !message;
    if (status.textContent !== message) status.textContent = message;
  };
  function rangeText(first, last) {
    const label = (slot, end) => {
      const [date] = slot.dataset.id.split('|');
      return `${short(date)} ${tr(DAYS[pos(slot).day])} ${hour(QUARTERS[pos(slot).row] + (end ? SLOT_STEP : 0))}`;
    };
    return pos(first).day === pos(last).day
      ? `${label(first, false)}–${hour(QUARTERS[pos(last).row] + SLOT_STEP)}`
      : `${label(first, false)} – ${label(last, true)}`;
  }
  function paint(button, available, override) {
    button.classList.toggle('free', available);
    button.classList.toggle('override', override);
    button.setAttribute('aria-pressed', String(available));
  }
  function clearSelection() {
    if (!heldSelection) return;
    const { grid, buttons } = heldSelection;
    buttons.forEach(button => button.classList.remove('booking-selection', 'booking-first', 'booking-last'));
    selectStatus(grid, '');
    heldSelection = null;
  }
  async function submit(grid, keys, available) {
    saving = true;
    grid.setAttribute('aria-busy', 'true');
    try { await save(keys, available); }
    catch (error) { onError(error); }
    finally {
      saving = false;
      grid.removeAttribute('aria-busy');
      selectStatus(grid, '');
      refresh();
    }
  }
  function applyTarget(target) {
    if (!stroke || !target) return;
    const { grid, start } = stroke;
    if (stroke.common) {
      const canBook = row => slotAt(grid, start.day, row)?.hasAttribute('data-bookable');
      const range = bookingRange(start.row, target.row, canBook);
      if (!range || range.first === stroke.range?.first && range.last === stroke.range?.last) return;
      clearSelection();
      const buttons = [];
      for (let row = range.first; row <= range.last; row++) {
        const button = slotAt(grid, start.day, row);
        button.classList.add('booking-selection');
        if (row === range.first) button.classList.add('booking-first');
        if (row === range.last) button.classList.add('booking-last');
        buttons.push(button);
      }
      heldSelection = { grid, buttons };
      stroke.range = range;
      selectStatus(grid, rangeText(buttons[0], buttons.at(-1)));
    } else {
      for (const { day, row } of sweptSlots(stroke.last, target)) {
        const button = slotAt(grid, day, row);
        if (!button || button.disabled || stroke.touched.has(button)) continue;
        stroke.touched.set(button, [button.getAttribute('aria-pressed') === 'true', button.classList.contains('override')]);
        paint(button, stroke.available, stroke.available !== (button.dataset.base === 'true'));
        const index = day * QUARTERS.length + row;
        if (!stroke.first || index < stroke.first.index) stroke.first = { index, button };
        if (!stroke.end || index > stroke.end.index) stroke.end = { index, button };
      }
      stroke.last = target;
      if (stroke.first) selectStatus(grid, rangeText(stroke.first.button, stroke.end.button));
    }
  }
  function targetAt(x, y) {
    const { grid, wrap } = stroke;
    const clip = wrap.getBoundingClientRect();
    const box = grid.getBoundingClientRect();
    const head = wrap.querySelector('.calendar-date-header').getBoundingClientRect();
    const yy = Math.max(box.top, Math.max(clip.top, head.bottom, Math.min(y, clip.bottom - 1)));
    const row = Math.max(0, Math.min(QUARTERS.length - 1, Math.floor((yy - box.top) * QUARTERS.length / box.height)));
    const xx = Math.max(clip.left, Math.min(x, clip.right - 1));
    const columns = [...grid.querySelectorAll('.calendar-day')];
    const column = columns.findIndex(day => day.getBoundingClientRect().right > xx);
    return { day: column < 0 ? DAYS.length - 1 : column, row };
  }
  function autoscroll(now) {
    frame = 0;
    if (!stroke || !pointer) return;
    const { wrap, common } = stroke;
    const clip = wrap.getBoundingClientRect();
    const head = wrap.querySelector('.calendar-date-header').getBoundingClientRect();
    const speed = (point, low, high) => {
      const edge = Math.min(38, (high - low) / 3);
      if (edge <= 0) return 0;
      if (point < low + edge) return -Math.min(1, (low + edge - point) / edge);
      if (point > high - edge) return Math.min(1, (point - high + edge) / edge);
      return 0;
    };
    const distance = Math.min(now - (lastScrollFrame ?? now - 16), 32) * .55;
    lastScrollFrame = now;
    const x = common ? 0 : speed(pointer.x, clip.left, clip.right);
    const y = speed(pointer.y, Math.max(clip.top, head.bottom), clip.bottom);
    if (!x && !y) { lastScrollFrame = undefined; return; }
    const left = wrap.scrollLeft, top = wrap.scrollTop;
    // Round away from zero so even a slow approach still moves a device pixel.
    const pixels = direction => Math.sign(direction) * Math.ceil(Math.abs(direction) * distance);
    wrap.scrollBy(pixels(x), pixels(y));
    if (left !== wrap.scrollLeft || top !== wrap.scrollTop) {
      applyTarget(targetAt(pointer.x, pointer.y));
      frame = requestAnimationFrame(autoscroll);
    } else lastScrollFrame = undefined;
  }
  function cancel({ repaint = false } = {}) {
    cancelAnimationFrame(frame);
    frame = 0;
    lastScrollFrame = undefined;
    pointer = null;
    const old = stroke;
    stroke = null;
    if (old) {
      if (old.grid.hasPointerCapture(old.id)) old.grid.releasePointerCapture(old.id);
      old.touched.forEach(([free, override], button) => paint(button, free, override));
      selectStatus(old.grid, '');
    }
    clearSelection();
    if (old && repaint) refresh();
  }
  root.addEventListener('pointerdown', event => {
    const button = event.target.closest('.calendar .slot');
    if (!button || button.disabled || !event.isPrimary || event.button !== 0 || stroke || saving) return;
    const grid = button.closest('.calendar');
    const common = grid.dataset.mode === 'common';
    if (common && !button.hasAttribute('data-bookable')) return;
    event.preventDefault();
    const start = pos(button);
    stroke = { id: event.pointerId, grid, wrap: grid.closest('.calendar-wrap'), start, last: start, common,
      available: button.getAttribute('aria-pressed') !== 'true', touched: new Map() };
    grid.setPointerCapture(event.pointerId);
    focusSlot(button);
    applyTarget(start);
  });
  root.addEventListener('pointermove', event => {
    if (stroke?.id !== event.pointerId) return;
    pointer = { x: event.clientX, y: event.clientY };
    applyTarget(targetAt(pointer.x, pointer.y));
    if (!frame) frame = requestAnimationFrame(autoscroll);
  });
  root.addEventListener('pointerup', event => {
    if (stroke?.id !== event.pointerId) return;
    if (pointer) applyTarget(targetAt(event.clientX, event.clientY));
    const { grid, start, common, range, touched, available } = stroke;
    stroke = null;
    pointer = null;
    cancelAnimationFrame(frame);
    frame = 0;
    lastScrollFrame = undefined;
    if (common && range) {
      const day = slotAt(grid, start.day, range.first).dataset.id.split('|')[0];
      try { book(day, QUARTERS[range.first], QUARTERS[range.last] + SLOT_STEP); }
      catch (error) { clearSelection(); onError(error); refresh(); }
    } else if (touched.size) {
      submit(grid, [...touched.keys()].map(button => button.dataset.id), available);
    }
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    root.addEventListener(type, event => { if (stroke?.id === event.pointerId) cancel({ repaint: true }); });
  }
  window.addEventListener('blur', () => { if (stroke) cancel({ repaint: true }); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && stroke) cancel({ repaint: true }); });
  root.addEventListener('keydown', event => {
    const button = event.target.closest('.calendar .slot');
    if (!button) return;
    if (event.key === 'Escape' && stroke) { cancel({ repaint: true }); return; }
    const delta = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    if (!delta) return;
    event.preventDefault();
    const { day, row } = pos(button);
    const next = slotAt(button.closest('.calendar'), day + delta[0], row + delta[1]);
    if (next && !next.disabled) {
      focusSlot(next);
      revealCalendarItem(next, next.closest('.calendar-wrap'));
    }
  });
  return {
    busy: () => !!stroke || saving,
    cancel,
    clearSelection,
    activate(button) {
      if (saving || stroke || !button || button.disabled) return;
      const grid = button.closest('.calendar');
      if (grid.dataset.mode === 'common') {
        if (!button.hasAttribute('data-bookable')) throw Error(tr('모든 팀원이 가능한 시간을 선택하세요.'));
        const start = QUARTERS[pos(button).row];
        book(button.dataset.id.split('|')[0], start, start + SLOT_STEP);
      } else {
        const available = button.getAttribute('aria-pressed') !== 'true';
        paint(button, available, available !== (button.dataset.base === 'true'));
        submit(grid, [button.dataset.id], available);
      }
    },
  };
}

export function focusSlot(button) {
  const grid = button.closest('.calendar');
  grid.querySelector('.slot[tabindex="0"]')?.setAttribute('tabindex', '-1');
  button.tabIndex = 0;
  button.focus({ preventScroll: true });
}

export function revealCalendarItem(item, pane) {
  const box = item.getBoundingClientRect();
  const clip = pane.getBoundingClientRect();
  const top = Math.max(clip.top, pane.querySelector('.calendar-date-header')?.getBoundingClientRect().bottom ?? clip.top);
  const dx = box.left < clip.left ? box.left - clip.left : Math.max(0, box.right - clip.right);
  const dy = box.top < top ? box.top - top : Math.max(0, box.bottom - clip.bottom);
  if (dx || dy) pane.scrollBy(dx, dy);
}
