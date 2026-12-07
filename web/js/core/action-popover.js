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
  const anchor = trigger.getBoundingClientRect();
  popover.style.maxHeight = '';
  const { width, height } = popover.getBoundingClientRect();
  const below = clientHeight - anchor.bottom - gap - edge;
  const above = anchor.top - gap - edge;
  const opensAbove = height > below && above > below;
  const available = Math.max(0, opensAbove ? above : below);
  popover.style.maxHeight = `${available}px`;
  popover.style.left = `${Math.max(edge, Math.min(anchor.right - width, clientWidth - width - edge))}px`;
  popover.style.top = `${opensAbove ? anchor.top - gap - Math.min(height, available) : anchor.bottom + gap}px`;
  popover.dataset.positioned = '';
}

export function bindActionPopovers(content) {
  content.addEventListener('beforetoggle', ({ target }) => {
    if (target.matches('.action-popover')) delete target.dataset.positioned;
  }, true);
  content.addEventListener('toggle', ({ target, newState }) => {
    if (newState !== 'open' || !target.matches('.action-popover')) return;
    const trigger = findTrigger(target);
    if (trigger) positionPopover(target, trigger);
  }, true);

  // Don't leave a floating menu behind when its anchor's scroll pane moves.
  window.addEventListener('scroll', ({ target }) => {
    const open = content.querySelector('.action-popover:popover-open');
    if (open && target.contains(findTrigger(open))) closeActionPopover(open);
  }, true);
  window.addEventListener('resize', () => {
    const open = content.querySelector('.action-popover:popover-open');
    if (open) closeActionPopover(open);
  });
}
