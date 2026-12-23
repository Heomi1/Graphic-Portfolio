// Opening scene: a frosted-glass card on a dark background.
// The first scroll / swipe / tap / click (or Enter, Space, ↓ / →) opens the gallery at the entrance.

export class Intro {
  constructor(root, { getText, onEnter }) {
    this.root = root;
    this.getText = getText;
    this.onEnter = onEnter; // () => void
    this.state = 'card';
    this.card = root.querySelector('.glass-card');
    this.render();
    this.bind();
    document.body.classList.add('in-intro', 'intro-step-card');
  }

  get active() { return this.state !== 'gone'; }

  render() {
    this.card.querySelector('.glass-name').textContent = this.getText('name');
    this.card.querySelector('.glass-mark').textContent = this.getText('mark');
    this.card.querySelector('.glass-cue').textContent = this.getText('cue');
  }

  enter() {
    if (this.state === 'gone') return;
    this.state = 'gone';
    document.body.classList.add('intro-leaving');
    document.body.classList.remove('intro-step-card');
    this.onEnter();
    setTimeout(() => {
      document.body.classList.remove('in-intro', 'intro-leaving');
      this.root.hidden = true;
      this.unbind();
    }, 1300);
  }

  bind() {
    const root = this.root;
    // wheel / trackpad: a clear push forward enters (backwards does nothing)
    let acc = 0, last = 0;
    this.onWheel = (e) => {
      e.preventDefault();
      if (!this.active) return;
      const now = e.timeStamp || performance.now();
      if (now - last > 260) acc = 0;
      last = now;
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      acc += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * scale;
      if (acc >= 40) this.enter();
    };
    root.addEventListener('wheel', this.onWheel, { passive: false });

    // touch: any swipe enters; a tap falls through to the click handler
    let touch = null;
    this.onTouchStart = (e) => {
      touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    };
    this.onTouchMove = (e) => { if (touch) e.preventDefault(); };
    this.onTouchEnd = (e) => {
      if (!touch || !this.active) return;
      const t = e.changedTouches[0];
      const moved = Math.max(Math.abs(t.clientX - touch.x), Math.abs(t.clientY - touch.y));
      touch = null;
      if (moved > 35) { e.preventDefault(); this.enter(); }
    };
    root.addEventListener('touchstart', this.onTouchStart, { passive: true });
    root.addEventListener('touchmove', this.onTouchMove, { passive: false });
    root.addEventListener('touchend', this.onTouchEnd, { passive: false });

    this.onClick = () => { if (this.active) this.enter(); };
    root.addEventListener('click', this.onClick);

    // keys: captured before the gallery's own handler sees them
    this.onKey = (e) => {
      if (!this.active || document.querySelector('dialog[open]')) return;
      const k = e.key;
      const fwd = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'End'].includes(k);
      if (!fwd && !['ArrowLeft', 'ArrowUp', 'PageUp', 'Home', 'Escape'].includes(k)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (fwd) this.enter();
    };
    window.addEventListener('keydown', this.onKey, true);
  }

  unbind() {
    const root = this.root;
    root.removeEventListener('wheel', this.onWheel);
    root.removeEventListener('touchstart', this.onTouchStart);
    root.removeEventListener('touchmove', this.onTouchMove);
    root.removeEventListener('touchend', this.onTouchEnd);
    root.removeEventListener('click', this.onClick);
    window.removeEventListener('keydown', this.onKey, true);
  }
}
