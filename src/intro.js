// Opening scene: a frosted-glass card over a blurred grid of all the works.
// Step 1 (card)  → first scroll / swipe / tap: the card fades and the grid comes into focus.
// Step 2 (grid)  → next scroll enters the gallery; clicking a work enters at that work.
// Scrolling back from the grid brings the card back.

const COL_MIN_W = 240;   // narrowest column, px
const GAP = 14;

function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Masonry: works keep their real proportions. Use as many columns as it takes for every
// work to fit on screen once, then top up the short columns with repeats so the screen is full.
function layout(works, vw, vh) {
  const ratio = (w) => w.image.height / w.image.width;
  let cols = Math.max(2, Math.floor(vw / COL_MIN_W));
  const fits = (n) => {
    const colW = (vw - GAP * (n + 1)) / n;
    const total = works.reduce((s, w) => s + colW * ratio(w) + GAP, 0);
    return total / n <= vh * 1.05;
  };
  while (cols < 14 && !fits(cols)) cols++;
  const colW = (vw - GAP * (cols + 1)) / cols;
  const columns = Array.from({ length: cols }, () => ({ h: 0, items: [] }));
  const shortest = () => columns.reduce((a, b) => (b.h < a.h ? b : a));
  const place = (w) => { const c = shortest(); c.items.push(w); c.h += colW * ratio(w) + GAP; };

  shuffled(works).forEach(place);
  // fill: columns start at a random offset above the top edge, so they need a bit more than vh
  let pool = [];
  let guard = 0;
  while (shortest().h < vh * 1.35 && guard++ < 400) {
    if (!pool.length) pool = shuffled(works);
    place(pool.pop());
  }
  return { cols, colW, columns };
}

export class Intro {
  constructor(root, { works, getText, onEnter }) {
    this.root = root;
    this.works = works;
    this.getText = getText;
    this.onEnter = onEnter; // (workId | null) => void
    this.state = 'card';
    this.grid = root.querySelector('.intro-grid');
    this.card = root.querySelector('.glass-card');
    this.build();
    this.render();
    this.bind();
    document.body.classList.add('in-intro', 'intro-step-card');
  }

  get active() { return this.state !== 'gone'; }

  build() {
    const vw = window.innerWidth, vh = window.innerHeight;
    const { columns, colW } = layout(this.works, vw, vh);
    this.grid.style.setProperty('--gap', `${GAP}px`);
    this.grid.innerHTML = '';
    columns.forEach((c, k) => {
      const col = document.createElement('div');
      col.className = 'intro-col';
      // stagger the columns a little, like a salon wall
      col.style.transform = `translateY(${-Math.round(((k * 37) % 100) / 100 * colW * 0.35)}px)`;
      c.items.forEach((w) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'intro-tile';
        b.dataset.id = w.id;
        b.tabIndex = this.state === 'grid' ? 0 : -1;
        b.style.aspectRatio = `${w.image.width} / ${w.image.height}`;
        b.innerHTML = `<img src="${w.image.preview}" alt="" decoding="async" draggable="false" />`;
        col.appendChild(b);
      });
      this.grid.appendChild(col);
    });
    this.applyTileLabels();
  }

  applyTileLabels() {
    this.grid.querySelectorAll('.intro-tile').forEach((b) => {
      const w = this.works.find((x) => x.id === b.dataset.id);
      b.setAttribute('aria-label', this.getText('title', w));
    });
  }

  render() {
    this.card.querySelector('.glass-name').textContent = this.getText('name');
    this.card.querySelector('.glass-mark').textContent = this.getText('mark');
    this.card.querySelector('.glass-cue').textContent = this.getText('cue');
    this.root.querySelector('.intro-hint').textContent = this.getText('gridHint');
    this.applyTileLabels();
  }

  setState(next) {
    if (next === this.state) return;
    this.state = next;
    const b = document.body.classList;
    b.toggle('intro-step-card', next === 'card');
    b.toggle('intro-step-grid', next === 'grid');
    this.root.querySelectorAll('.intro-tile').forEach((t) => { t.tabIndex = next === 'grid' ? 0 : -1; });
  }

  step(dir) {
    if (this.state === 'card' && dir > 0) this.setState('grid');
    else if (this.state === 'grid' && dir < 0) this.setState('card');
    else if (this.state === 'grid' && dir > 0) this.enter(null);
  }

  enter(workId) {
    if (this.state === 'gone') return;
    this.state = 'gone';
    document.body.classList.add('intro-leaving');
    document.body.classList.remove('intro-step-card', 'intro-step-grid');
    this.onEnter(workId);
    setTimeout(() => {
      document.body.classList.remove('in-intro', 'intro-leaving');
      this.root.hidden = true;
      this.unbind();
    }, 1300);
  }

  bind() {
    const root = this.root;
    // wheel / trackpad: one step per gesture; momentum is ignored until the events pause
    let acc = 0, last = 0, locked = false;
    this.onWheel = (e) => {
      e.preventDefault();
      if (!this.active) return;
      const now = e.timeStamp || performance.now();
      const gap = now - last;
      last = now;
      if (locked && gap < 260) return;
      locked = false;
      if (gap > 260) acc = 0;
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      acc += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * scale;
      if (Math.abs(acc) >= 40) { this.step(Math.sign(acc)); acc = 0; locked = true; }
    };
    root.addEventListener('wheel', this.onWheel, { passive: false });

    let touch = null;
    this.onTouchStart = (e) => {
      touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    };
    this.onTouchMove = (e) => { if (touch) e.preventDefault(); };
    this.onTouchEnd = (e) => {
      if (!touch || !this.active) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - touch.x, dy = t.clientY - touch.y;
      touch = null;
      if (Math.max(Math.abs(dx), Math.abs(dy)) > 35) {
        e.preventDefault();
        this.step(Math.sign(Math.abs(dx) >= Math.abs(dy) ? -dx : -dy));
      }
      // a short tap falls through to the click handler
    };
    root.addEventListener('touchstart', this.onTouchStart, { passive: true });
    root.addEventListener('touchmove', this.onTouchMove, { passive: false });
    root.addEventListener('touchend', this.onTouchEnd, { passive: false });

    this.onClick = (e) => {
      if (!this.active) return;
      if (this.state === 'card') { this.step(1); return; }
      const tile = e.target.closest('.intro-tile');
      if (tile) this.enter(tile.dataset.id);
    };
    root.addEventListener('click', this.onClick);

    // keys: captured before the gallery's own handler sees them
    this.onKey = (e) => {
      if (!this.active || document.querySelector('dialog[open]')) return;
      const k = e.key;
      const fwd = ['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(k);
      const back = ['ArrowLeft', 'ArrowUp', 'PageUp'].includes(k);
      if (k === 'Enter' && this.state === 'grid' && document.activeElement?.classList.contains('intro-tile')) return; // click
      if (!fwd && !back && k !== 'Enter' && k !== 'Home' && k !== 'End' && k !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (fwd || k === 'Enter') this.step(1);
      else if (back) this.step(-1);
      else if (k === 'End') this.enter(null);
    };
    window.addEventListener('keydown', this.onKey, true);

    let resizeTimer = null;
    this.onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (this.active) this.build(); }, 250);
    };
    window.addEventListener('resize', this.onResize);
  }

  unbind() {
    const root = this.root;
    root.removeEventListener('wheel', this.onWheel);
    root.removeEventListener('touchstart', this.onTouchStart);
    root.removeEventListener('touchmove', this.onTouchMove);
    root.removeEventListener('touchend', this.onTouchEnd);
    root.removeEventListener('click', this.onClick);
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('resize', this.onResize);
  }
}
