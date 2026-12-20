// Clicks are the main way round (see scene.js). Wheel / trackpad / swipe / arrow keys only slide along
// the walls, from work to work; in the middle of a room a sideways swipe or ← / → turns instead.
// Trackpads keep sending events after the fingers lift (inertia), so after each step
// we ignore input until it goes quiet or a clearly new push starts.
export function bindInput(el, gallery, { onActivity, onEscape } = {}) {
  let acc = 0;
  let lockUntil = 0;
  let lastTime = 0;
  let lastMag = 0;
  const THRESHOLD = 40;
  const LOCK_MS = 450;
  const NOTCH_LOCK_MS = 200;

  // one scroll step: on to the next work along the wall (a close look steps back as it goes)
  const step = (dir) => {
    onActivity?.();
    gallery.slide(dir);
  };

  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * scale;
    const now = e.timeStamp || performance.now();
    const mag = Math.abs(d);
    const gap = now - lastTime;
    lastTime = now;
    const prevMag = lastMag;
    lastMag = mag;
    if (now < lockUntil) return; // still walking from the last step: ignore momentum
    // after the lock, a decaying tail of the same flick is still momentum; only a pause
    // or a clearly stronger push counts as a new gesture
    if (lockUntil && gap < 220 && mag <= prevMag * 1.3) return;
    lockUntil = 0;
    if (gap > 220) acc = 0;
    acc += d;
    if (Math.abs(acc) >= THRESHOLD) {
      // a classic mouse wheel sends big discrete "notches"; each notch may be its own step
      const notch = e.deltaMode !== 0 || (mag >= 50 && gap > 120);
      step(Math.sign(acc));
      acc = 0;
      lockUntil = now + (notch ? NOTCH_LOCK_MS : LOCK_MS);
    }
  }, { passive: false });

  // touch: swipe to walk, tap to look closer
  let touch = null;
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { touch = null; return; }
    touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now() };
  }, { passive: true });
  el.addEventListener('touchmove', (e) => { if (touch) e.preventDefault(); }, { passive: false });
  el.addEventListener('touchend', (e) => {
    if (!touch) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch.x, dy = t.clientY - touch.y;
    const dt = performance.now() - touch.t;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > 35) {
      // swipe left (finger moves left) = walk right, like dragging the wall; in the middle of a room a
      // sideways swipe turns the same way
      const side = Math.abs(dx) >= Math.abs(dy);
      const d = side ? -dx : -dy;
      if (gallery.mode === 'overview') { if (side) { onActivity?.(); gallery.turnBy(Math.sign(d)); } }
      else step(Math.sign(d));
    } else if (dt < 400) {
      onActivity?.();
      gallery.click(t.clientX, t.clientY);
    }
    touch = null;
    e.preventDefault();
  }, { passive: false });

  // mouse
  let down = null;
  el.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') down = { x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'mouse' || !down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved < 6) { onActivity?.(); gallery.click(e.clientX, e.clientY); }
  });
  // hover: cursor, floor-point highlight and, in the middle of a room, a gentle parallax
  let hoverQueued = false;
  el.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || hoverQueued) return;
    hoverQueued = true;
    requestAnimationFrame(() => {
      hoverQueued = false;
      el.style.cursor = gallery.pointerMove(e.clientX, e.clientY);
    });
  });

  window.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    const k = e.key;
    const middle = gallery.mode === 'overview';
    // in the middle of a room ← / → turn (like Q / E); elsewhere the arrows slide along the wall
    if (middle && (k === 'ArrowLeft' || k === 'ArrowRight')) { e.preventDefault(); onActivity?.(); gallery.turnBy(k === 'ArrowLeft' ? -1 : 1); }
    else if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(k)) { e.preventDefault(); step(1); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(k)) { e.preventDefault(); step(-1); }
    else if (k === 'Home') { onActivity?.(); gallery.go(0); }
    else if (k === 'End') { onActivity?.(); gallery.go(gallery.stops.length - 1); }
    // Q / E by the physical key, so they work in any keyboard layout (Ukrainian: Й / У)
    else if ((e.code === 'KeyQ' || e.code === 'KeyE') && !e.ctrlKey && !e.metaKey && !e.altKey) { onActivity?.(); gallery.turnBy(e.code === 'KeyQ' ? -1 : 1); }
    else if (k === 'Enter') {
      onActivity?.();
      if (gallery.mode === 'foyer') gallery.enter();
      else if (gallery.zoom < 2) gallery.zoomIn();
      else gallery.setFocus(false);
    }
    // Esc: step back one level from a close look first, then back to the middle of the room
    else if (k === 'Escape') { if (onEscape?.()) return; if (gallery.focused) gallery.stepBack(); else if (gallery.mode === 'wall') gallery.toMiddle(); }
  });
}
