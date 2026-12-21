// Drag to reorder: hold an item's handle and move it up or down.
//
// sortable(container, { item, handle, onMove(from, to), canDrop(to) })
//   item    CSS selector of the movable children of container
//   handle  CSS selector of the grip inside an item
//   onMove  called once, on release, with the old and new position
//   canDrop optional: false keeps an item from landing at that position
//
// Uses pointer events (mouse, pen and touch). While dragging, the held item
// follows the pointer and the other items slide aside to show where it will
// land. Only the look changes until release (CSS transforms), so the page's
// data and the items' fields are untouched until onMove.

export function sortable(container, { item, handle, onMove, canDrop = () => true }) {
  // Keyboard: Alt+↑ / Alt+↓ moves the item that has the focus.
  container.addEventListener('keydown', e => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    let it = e.target.closest(item);
    while (it && it.parentElement !== container) it = it.parentElement.closest(item);
    if (!it) return;
    const items = [...container.children].filter(c => c.matches(item));
    const from = items.indexOf(it), to = from + (e.key === 'ArrowUp' ? -1 : 1);
    e.preventDefault(); e.stopPropagation();
    if (to < 0 || to >= items.length || !canDrop(to)) return;
    onMove(from, to);
  });
  container.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const grip = e.target.closest(handle);
    if (!grip || !container.contains(grip)) return;
    // Buttons and fields inside a draggable row keep working normally.
    const control = e.target.closest('button, input, textarea, select, a, label, [contenteditable="true"]');
    if (control && grip.contains(control)) return;
    const dragged = grip.closest(item);
    if (!dragged || dragged.parentElement !== container) return;
    e.preventDefault();

    const items = [...container.children].filter(c => c.matches(item));
    const from = items.indexOf(dragged);
    const scroller = container.closest('.editor') || document.scrollingElement;
    const scrollY = () => scroller.scrollTop;
    const startY = e.clientY, startScroll = scrollY();
    let y = e.clientY, to = from, started = false;
    // Where every item sits before the drag, in scroll-independent coordinates.
    let boxes = [], shift = 0;

    const begin = () => {
      started = true;
      boxes = items.map(it => { const r = it.getBoundingClientRect(); return { top: r.top + startScroll, h: r.height }; });
      // The space the held item takes up: its height plus the gap to its neighbour.
      const me = boxes[from], next = boxes[from + 1], prev = boxes[from - 1];
      const gap = next ? next.top - (me.top + me.h) : prev ? me.top - (prev.top + prev.h) : 0;
      shift = me.h + Math.max(gap, 0);
      items.forEach(it => { if (it !== dragged) it.classList.add('is-shifting'); });
      dragged.classList.add('is-dragging');
      container.classList.add('is-sorting');
      place();
    };

    const place = () => {
      const delta = (y + scrollY()) - (startY + startScroll);
      dragged.style.transform = `translateY(${delta}px)`;
      // The held item's middle decides its new position among the others.
      const mid = boxes[from].top + boxes[from].h / 2 + delta;
      let target = 0;
      for (let i = 0; i < items.length; i++) {
        if (i === from) continue;
        if (boxes[i].top + boxes[i].h / 2 < mid) target++;
      }
      if (canDrop(target)) to = target;
      items.forEach((it, i) => {
        if (i === from) return;
        let d = 0;
        if (from < to && i > from && i <= to) d = -shift;
        else if (to < from && i >= to && i < from) d = shift;
        it.style.transform = d ? `translateY(${d}px)` : '';
      });
    };

    // Scroll the editor while dragging near its top or bottom edge.
    const tick = setInterval(() => {
      if (!started) return;
      const r = scroller.getBoundingClientRect && scroller !== document.scrollingElement
        ? scroller.getBoundingClientRect() : { top: 0, bottom: innerHeight };
      const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
      if (y < top + 50) { scroller.scrollTop -= 14; place(); }
      else if (y > bottom - 50) { scroller.scrollTop += 14; place(); }
    }, 16);

    const move = ev => {
      y = ev.clientY;
      if (!started) { if (Math.abs(y - startY) < 5) return; begin(); }
      place();
    };
    const end = ev => {
      clearInterval(tick);
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      try { grip.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      items.forEach(it => { it.style.transform = ''; it.classList.remove('is-shifting'); });
      dragged.classList.remove('is-dragging');
      container.classList.remove('is-sorting');
      if (!started) return;
      // Swallow the click that follows a drag, so the row does not also toggle.
      const swallow = c => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      if (ev.type === 'pointerup' && to !== from) onMove(from, to);
    };

    grip.setPointerCapture(e.pointerId);
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  });
}

/** Move one item of an array to a new position (returns a new array). */
export function moveItem(arr, from, to) {
  const a = [...arr];
  const [x] = a.splice(from, 1);
  a.splice(to, 0, x);
  return a;
}
