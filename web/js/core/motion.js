// Each element owns at most one WAAPI effect. CSS handles native control states.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const effects = new WeakMap();
const running = new Set();
const ghosts = new Set();
export const motionEnabled = () => !reduced.matches && typeof Element.prototype.animate === 'function';

export function animate(element, frames, time = 'state', curve = 'enter') {
  if (!element || !motionEnabled()) return;
  effects.get(element)?.cancel();
  const style = getComputedStyle(document.documentElement);
  const animation = element.animate(frames, {
    duration: parseFloat(style.getPropertyValue(`--motion-${time}`)),
    easing: style.getPropertyValue(`--ease-${curve}`).trim(),
  });
  effects.set(element, animation);
  running.add(animation);
  const finished = () => {
    running.delete(animation);
    if (effects.get(element) === animation) effects.delete(element);
  };
  animation.finished.then(finished, finished);
  return animation;
}

export function enter(element, offset = 9) {
  return animate(element, [{ opacity: .35, transform: `translateY(${offset}px) scale(.99)` },
    { opacity: 1, transform: 'none' }], 'space');
}

export function cancelGhosts() {
  for (const ghost of ghosts) {
    effects.get(ghost)?.cancel();
    ghost.remove();
  }
  ghosts.clear();
}

reduced.addEventListener('change', () => {
  if (!reduced.matches) return;
  for (const animation of running) animation.cancel();
  cancelGhosts();
});

export function bindNavMotion(nav) {
  const indicator = document.createElement('span');
  indicator.className = 'nav-motion-indicator';
  indicator.setAttribute('aria-hidden', 'true');
  nav.prepend(indicator);
  const update = (shift = false) => {
    const active = nav.querySelector('[aria-current="page"]');
    if (!active) return;
    if (!shift) delete nav.dataset.motionReady;
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = active;
    Object.assign(indicator.style, {
      translate: `${offsetLeft}px ${offsetTop}px`, width: `${offsetWidth}px`, height: `${offsetHeight}px`,
    });
    if (!nav.hasAttribute('data-motion-ready')) {
      // Commit the initial position, not a slide from the upper left.
      indicator.getBoundingClientRect();
      nav.dataset.motionReady = '';
    } else if (shift) {
      animate(indicator, [{ borderRadius: '7px' }, { borderRadius: '19px', offset: .45 },
        { borderRadius: '7px' }], 'space');
    }
  };
  new ResizeObserver(() => update()).observe(nav);
  return update;
}

export function moveSelection(track) {
  const active = track?.querySelector('button:is([aria-pressed="true"], [aria-current])');
  if (!active?.offsetWidth) return;
  for (const [property, pixels] of Object.entries({
    x: active.offsetLeft, y: active.offsetTop, width: active.offsetWidth, height: active.offsetHeight,
  })) track.style.setProperty(`--selection-${property}`, `${pixels}px`);
  track.dataset.selectionReady = '';
}

const keyed = root => [...root.querySelectorAll('[data-motion-key]')];
const listPane = item => item.closest('[data-scroll-area], #workspaceBody');
const visibleIn = (box, pane) => box.width && box.height && box.bottom > Math.max(0, pane.top) &&
  box.top < Math.min(innerHeight, pane.bottom) && box.right > Math.max(0, pane.left) && box.left < Math.min(innerWidth, pane.right);

export function captureList(root, liveKeys) {
  if (!motionEnabled()) return;
  const panes = new Map();
  return new Map(keyed(root).map(item => {
    const pane = listPane(item);
    if (!panes.has(pane)) panes.set(pane, pane.getBoundingClientRect());
    const clip = panes.get(pane);
    const box = item.getBoundingClientRect();
    const key = item.dataset.motionKey;
    // Only removed, visible items need a detached visual copy.
    const copy = !liveKeys.has(key) && visibleIn(box, clip) ? item.cloneNode(true) : null;
    const columns = copy && item.closest('table')?.querySelector('colgroup')?.cloneNode(true);
    return [key, { box, clip, pane: pane.dataset.scrollArea, item, copy, columns }];
  }));
}

function ghostFor(item, { box, clip, columns }, targetBox) {
  const ghost = document.createElement('div');
  ghost.className = 'motion-ghost';
  ghost.inert = true;
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, {
    left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
  });
  if (!targetBox) {
    ghost.style.clipPath = `inset(${Math.max(0, clip.top - box.top)}px ${Math.max(0, box.right - clip.right)}px ${Math.max(0, box.bottom - clip.bottom)}px ${Math.max(0, clip.left - box.left)}px)`;
  }
  item.querySelectorAll('[id], [popover]').forEach(node => {
    if (node.hasAttribute('popover')) node.remove();
    else node.removeAttribute('id');
  });
  if (item.tagName === 'TR') {
    const table = document.createElement('table');
    table.className = 'file-table';
    if (columns) table.append(columns);
    table.createTBody().append(item);
    ghost.append(table);
  } else ghost.append(item);
  document.body.append(ghost);
  ghosts.add(ghost);
  const animation = animate(ghost, targetBox ? [
    { transform: 'none' },
    { opacity: .95, offset: .72 },
    { transform: `translate(${targetBox.left - box.left}px, ${targetBox.top - box.top}px)`, opacity: 0 },
  ] : [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-6px) scale(.97)' }],
  targetBox ? 'space' : 'exit', targetBox ? 'enter' : 'exit');
  const remove = () => { ghost.remove(); ghosts.delete(ghost); };
  animation.finished.then(remove, remove);
}

export function playList(root, before) {
  if (!before || !motionEnabled()) return;
  cancelGhosts();
  const panes = new Map();
  // Read all final positions first; don't force layout for each animated row.
  const after = keyed(root).map(item => {
    const pane = listPane(item);
    if (!panes.has(pane)) panes.set(pane, pane.getBoundingClientRect());
    return { item, pane, clip: panes.get(pane), box: item.getBoundingClientRect() };
  });
  for (const { item, pane, clip, box } of after) {
    const key = item.dataset.motionKey;
    const old = before.get(key);
    before.delete(key);
    if (!visibleIn(box, clip)) {
      if (old && old.pane !== pane.dataset.scrollArea && visibleIn(old.box, old.clip)) ghostFor(old.item.cloneNode(true), old);
      continue;
    }
    if (!old || !visibleIn(old.box, old.clip)) {
      enter(item, 13);
      continue;
    }
    const x = old.box.left - box.left, y = old.box.top - box.top;
    if (Math.abs(x) < .5 && Math.abs(y) < .5) continue;
    if (old.pane !== pane.dataset.scrollArea) {
      ghostFor(old.item.cloneNode(true), old, box);
      animate(item, [{ opacity: 0 }, { opacity: .15, offset: .45 }, { opacity: 1 }], 'space');
    } else {
      animate(item, [{ transform: `translate(${x}px,${y}px)` }, { transform: 'none' }], 'space', 'spring');
    }
  }
  for (const old of before.values()) if (old.copy) ghostFor(old.copy, old);
}

export function cancelMotion(element) {
  effects.get(element)?.cancel();
}

export function tweenProgress(progress, label, from) {
  if (!progress || !motionEnabled()) return;
  const value = progress.value;
  const end = progress.position;
  const text = label.textContent;
  if (Math.abs(from - end) < .001) return;
  // A WAAPI clock keeps progress and its displayed number on the same easing curve.
  const clock = animate(progress, [{ opacity: 1 }, { opacity: 1 }], 'expand');
  const finish = () => { progress.value = value; label.textContent = text; };
  clock.finished.then(finish, finish);
  const tick = () => {
    if (clock.playState !== 'running' || !progress.isConnected) return;
    const t = clock.effect.getComputedTiming().progress ?? 0;
    const fraction = from + (end - from) * t;
    progress.value = fraction * progress.max;
    label.textContent = `${Math.round(fraction * 100)}%`;
    requestAnimationFrame(tick);
  };
  tick();
}
