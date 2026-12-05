/* Grab-and-drop for board cards. Pointer events (mouse, pen, touch).
   Mouse/pen: press and move a few pixels to pick the card up.
   Touch: press and hold briefly, then drag (a quick swipe still scrolls the board).
   The app decides what a drop means; this file only tracks the pointer and the column under it. */
(function () {
  const START_PX = 6;          // mouse/pen movement before a press becomes a drag
  const TOUCH_HOLD_MS = 280;   // touch press-and-hold before pick-up
  const TOUCH_SLOP_PX = 10;    // finger movement that cancels a pending hold (it's a scroll)
  const EDGE_PX = 70;          // auto-scroll zone near the board edges
  const NO_DRAG = 'a, input, select, textarea, label, [contenteditable], [data-nodrag], button:not(.card)';

  let d = null;                // active gesture
  let suppressClickUntil = 0;  // swallow the click that follows a drop

  function colAt(x, y) {
    const el = document.elementFromPoint(x, y);
    return el ? el.closest('.col[data-stage]') : null;
  }

  function setOver(col) {
    if (d.over === col) return;
    if (d.over) d.over.classList.remove('drop-ok', 'drop-home', 'drop-reason');
    d.over = col;
    if (!col) return;
    const stage = col.getAttribute('data-stage');
    if (stage === d.fromStage) col.classList.add('drop-home');
    else {
      col.classList.add('drop-ok');
      if (d.opts.needsReason && d.opts.needsReason(stage)) col.classList.add('drop-reason');
    }
  }

  function placeGhost() {
    d.ghost.style.transform = `translate(${d.x - d.offX}px, ${d.y - d.offY}px) rotate(2deg)`;
  }

  function pickUp() {
    const r = d.card.getBoundingClientRect();
    d.offX = d.startX - r.left;
    d.offY = d.startY - r.top;
    const g = d.card.cloneNode(true);
    g.removeAttribute('id');
    g.classList.add('drag-ghost');
    g.classList.remove('selected');
    g.setAttribute('aria-hidden', 'true');
    g.style.width = r.width + 'px';
    document.body.append(g);
    d.ghost = g;
    d.dragging = true;
    d.card.classList.add('drag-source');
    document.body.classList.add('is-dragging');
    if (d.opts.onStart) d.opts.onStart(d.leadId);
    placeGhost();
    setOver(colAt(d.x, d.y));
    d.raf = requestAnimationFrame(autoScroll);
  }

  function autoScroll() {
    if (!d || !d.dragging) return;
    const wrap = document.querySelector('.board-wrap');
    if (wrap) {
      const r = wrap.getBoundingClientRect();
      let dx = 0;
      if (d.x < r.left + EDGE_PX) dx = -Math.ceil((r.left + EDGE_PX - d.x) / 4);
      else if (d.x > r.right - EDGE_PX) dx = Math.ceil((d.x - (r.right - EDGE_PX)) / 4);
      if (dx) { wrap.scrollLeft += dx; setOver(colAt(d.x, d.y)); }
    }
    let dy = 0;
    if (d.y < EDGE_PX) dy = -Math.ceil((EDGE_PX - d.y) / 4);
    else if (d.y > window.innerHeight - EDGE_PX) dy = Math.ceil((d.y - (window.innerHeight - EDGE_PX)) / 4);
    if (dy) { window.scrollBy(0, dy); setOver(colAt(d.x, d.y)); }
    d.raf = requestAnimationFrame(autoScroll);
  }

  function end(commit) {
    if (!d) return;
    const g = d;
    d = null;
    clearTimeout(g.holdTimer);
    cancelAnimationFrame(g.raf);
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    window.removeEventListener('keydown', onKey, true);
    if (!g.dragging) return;
    suppressClickUntil = Date.now() + 400;
    if (g.over) g.over.classList.remove('drop-ok', 'drop-home', 'drop-reason');
    if (g.ghost) g.ghost.remove();
    g.card.classList.remove('drag-source');
    document.body.classList.remove('is-dragging');
    const stage = commit && g.over ? g.over.getAttribute('data-stage') : null;
    if (g.opts.onEnd) g.opts.onEnd(g.leadId);
    if (stage && stage !== g.fromStage) g.opts.onDrop(g.leadId, stage, g.fromStage);
  }

  function onMove(e) {
    if (!d || e.pointerId !== d.pointerId) return;
    d.x = e.clientX; d.y = e.clientY;
    const dist = Math.hypot(d.x - d.startX, d.y - d.startY);
    if (!d.dragging) {
      if (d.touch) { if (dist > TOUCH_SLOP_PX) end(false); return; }
      if (dist < START_PX) return;
      pickUp();
    }
    e.preventDefault();
    placeGhost();
    setOver(colAt(d.x, d.y));
  }
  function onUp(e) { if (d && e.pointerId === d.pointerId) end(true); }
  function onCancel(e) { if (d && e.pointerId === d.pointerId) end(false); }
  function onKey(e) { if (d && e.key === 'Escape') { e.preventDefault(); end(false); } }

  // While a touch drag is live, stop the page/board from panning under the finger.
  document.addEventListener('touchmove', (e) => { if (d && d.dragging) e.preventDefault(); }, { passive: false });

  function attach(card, leadId, fromStage, opts) {
    card.addEventListener('pointerdown', (e) => {
      if (d) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target !== card && e.target.closest(NO_DRAG)) return;
      d = {
        card, leadId, fromStage, opts, pointerId: e.pointerId, touch: e.pointerType === 'touch',
        startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, dragging: false, over: null,
      };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onCancel, true);
      window.addEventListener('keydown', onKey, true);
      if (d.touch) {
        d.holdTimer = setTimeout(() => {
          if (!d || d.dragging) return;
          pickUp();
          if (navigator.vibrate) try { navigator.vibrate(15); } catch (err) {}
        }, TOUCH_HOLD_MS);
      }
    });
    // Do not let the browser start a native drag of the button / text selection.
    card.addEventListener('dragstart', (e) => e.preventDefault());
    // Long-press on touch should not open the context menu while we hold the card.
    card.addEventListener('contextmenu', (e) => { if (d && d.touch) e.preventDefault(); });
  }

  function justDropped() { return Date.now() < suppressClickUntil; }
  function active() { return !!(d && d.dragging); }

  window.LF_DRAG = { attach, justDropped, active };
})();
