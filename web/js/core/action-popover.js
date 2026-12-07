import { E } from './ui.js';

export function actionMenu(id, label, body, triggerClass = '') {
  return `<button type="button" class="icon-button ${E(triggerClass)}" popovertarget="${E(id)}" aria-label="${E(label)}">
      <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="13" cy="8" r="1.25"/></svg>
    </button>
    <div id="${E(id)}" class="action-popover" popover><div class="action-popover-body">${body}</div></div>`;
}

const menuPaths = {
  sparkles: 'M8 1.5 9.7 6.3l4.8 1.7-4.8 1.7L8 14.5 6.3 9.7 1.5 8l4.8-1.7L8 1.5Z',
  edit: 'm3 10 7.8-7.8 3 3L6 13H3zm6.7-6.7 3 3',
  revision: 'M9 2.5H4v11h8v-8zm0 0v3h3M6 9h4m-2-2v4',
  calendar: 'M3 4h10v9H3zm0 3h10M5.5 2.5v3m5-3v3',
  invite: 'M10 12H2.5v-1A3 3 0 0 1 5.5 8h1A3 3 0 0 1 9.5 11v1M12 6v5m-2.5-2.5H14.5M8 4.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  reset: 'M3 2v4h4M3.5 6A5 5 0 1 1 3 10',
  delete: 'M2.5 4.5h11m-9 0 .7 9h5.6l.7-9M6 4.5V2.8h4v1.7M7 7v4m2-4v4',
  language: 'M14 8a6 6 0 1 1-12 0 6 6 0 0 1 12 0ZM2 8h12M8 2a9 9 0 0 1 0 12 9 9 0 0 1 0-12Z',
  check: 'm3.5 8 3 3 6-6',
  logout: 'M7 3H3.5v10H7m3-8 3 3-3 3m3-3H6',
  forget: 'M3 4h10v9H3zm0 2.5h10M6.5 8.5l3 3m0-3-3 3',
};

export function menuIcon(name) {
  return `<svg class="${name === 'check' ? 'menu-check' : 'menu-icon'}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${menuPaths[name]}"/></svg>`;
}

export function menuItem(label, { act, id = '', buttonId, icon, danger = false } = {}) {
  return `<button type="button"${danger ? ' class="danger"' : ''}${buttonId ? ` id="${E(buttonId)}"` : ''}${act ? ` data-act="${E(act)}" data-id="${E(id)}"` : ''}>${icon ? menuIcon(icon) : ''}${E(label)}</button>`;
}

export function dangerMenuItem(label, { reset = false, ...options } = {}) {
  return menuItem(label, { ...options, icon: reset ? 'reset' : 'delete', danger: true });
}

const findTrigger = (popover) =>
  popover.parentElement.querySelector(`[popovertarget="${CSS.escape(popover.id)}"]`);

export function closeActionPopover(popover, restoreFocus = false) {
  popover.hidePopover();
  if (restoreFocus) findTrigger(popover)?.focus({ preventScroll: true });
}

function positionPopover(popover, trigger) {
  const edge = 8;
  const gap = 4;
  const { clientWidth, clientHeight } = document.documentElement;
  const dialog = trigger.closest('dialog[open]')?.getBoundingClientRect();
  const left = Math.max(0, dialog?.left ?? 0) + edge;
  const right = Math.min(clientWidth, dialog?.right ?? clientWidth) - edge;
  const top = Math.max(0, dialog?.top ?? 0) + edge;
  const bottom = Math.min(clientHeight, dialog?.bottom ?? clientHeight) - edge;
  const anchor = trigger.getBoundingClientRect();
  popover.style.maxHeight = '';
  popover.style.maxWidth = `${right - left}px`;
  const { offsetWidth: width, offsetHeight: height } = popover;
  const below = bottom - anchor.bottom - gap;
  const above = anchor.top - gap - top;
  const preferAbove = popover.dataset.placement === 'above';
  const opensAbove = (preferAbove && height <= above) || (height > below && above > below);
  const available = Math.max(0, opensAbove ? above : below);
  popover.style.maxHeight = `${available}px`;
  const x = Math.max(left, Math.min(anchor.right - width, right - width));
  popover.style.left = `${x}px`;
  const origin = Math.max(0, Math.min(width, anchor.left + anchor.width / 2 - x));
  popover.style.setProperty('--menu-origin', `${origin}px ${opensAbove ? 'bottom' : 'top'}`);
  popover.toggleAttribute('data-opens-above', opensAbove);
  popover.style.top = `${opensAbove ? anchor.top - gap - Math.min(height, available) : anchor.bottom + gap}px`;
  popover.dataset.positioned = '';
}

export function bindActionPopovers(content) {
  content.addEventListener('beforetoggle', ({ target, newState }) => {
    if (newState === 'open' && target.matches('.action-popover')) delete target.dataset.positioned;
  }, true);
  content.addEventListener('toggle', ({ target, newState }) => {
    if (newState !== 'open' || !target.matches('.action-popover')) return;
    const trigger = findTrigger(target);
    if (trigger) positionPopover(target, trigger);
  }, true);

  // In a modal, Chromium can dismiss both top-layer surfaces on one Escape.
  // Consume that key only when the inner menu is open, and close it natively.
  content.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const nested = content.querySelector('dialog[open] .action-popover:popover-open');
    if (!nested) return;
    event.preventDefault();
    closeActionPopover(nested, true);
  }, true);

  // Don't leave a floating menu behind when its anchor's scroll pane moves.
  window.addEventListener('scroll', ({ target }) => {
    const open = content.querySelector('.action-popover:popover-open');
    if (open && target.contains?.(findTrigger(open))) closeActionPopover(open);
  }, true);
  window.addEventListener('resize', () => {
    const open = content.querySelector('.action-popover:popover-open');
    if (open) closeActionPopover(open);
  });
}
