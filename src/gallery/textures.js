// Procedural textures, drawn on canvases at start-up, so the site ships no texture files.
import * as THREE from 'three';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Tileable value noise with several octaves, values 0..1.
function noiseField(size, { octaves = 5, base = 4, seed = 1, persistence = 0.5 } = {}) {
  const out = new Float32Array(size * size);
  const rand = rng(seed);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const cells = base << o;
    const lattice = new Float32Array(cells * cells).map(() => rand());
    const step = size / cells;
    for (let y = 0; y < size; y++) {
      const gy = y / step, y0 = Math.floor(gy), fy = gy - y0;
      const sy = fy * fy * (3 - 2 * fy);
      const r0 = (y0 % cells) * cells, r1 = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < size; x++) {
        const gx = x / step, x0 = Math.floor(gx), fx = gx - x0;
        const sx = fx * fx * (3 - 2 * fx);
        const c0 = x0 % cells, c1 = (x0 + 1) % cells;
        const a = lattice[r0 + c0] + (lattice[r0 + c1] - lattice[r0 + c0]) * sx;
        const b = lattice[r1 + c0] + (lattice[r1 + c1] - lattice[r1 + c0]) * sx;
        out[y * size + x] += (a + (b - a) * sy) * amp;
      }
    }
    total += amp;
    amp *= persistence;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function canvasTexture(canvas, { srgb = false, repeat = true } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function fieldToCanvas(size, fn) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const [r, g, b] = fn(i);
    img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// Fine plaster: subtle colour mottling + a bump map that catches the spotlights.
export function makePlaster() {
  const size = 512;
  const low = noiseField(size, { octaves: 4, base: 3, seed: 11 });
  const high = noiseField(size, { octaves: 3, base: 64, seed: 12, persistence: 0.6 });
  const map = fieldToCanvas(size, (i) => {
    const v = 238 + (low[i] - 0.5) * 22 + (high[i] - 0.5) * 6;
    return [v, v, v];
  });
  const bump = fieldToCanvas(size, (i) => {
    const v = 128 + (high[i] - 0.5) * 200 + (low[i] - 0.5) * 60;
    return [v, v, v];
  });
  return { map: canvasTexture(map, { srgb: true }), bump: canvasTexture(bump) };
}

// Long-board oak floor (as in the skylit hall references), tileable.
export function makeFloor() {
  const W = 2048, H = 2048;
  const rand = rng(7);
  const color = document.createElement('canvas');
  color.width = W; color.height = H;
  const rough = document.createElement('canvas');
  rough.width = W; rough.height = H;
  const cx = color.getContext('2d');
  const rx = rough.getContext('2d');
  const grain = noiseField(512, { octaves: 4, base: 2, seed: 3 });
  const grainCanvas = fieldToCanvas(512, (i) => {
    const v = 128 + (grain[i] - 0.5) * 120;
    return [v, v, v];
  });

  const rows = 16; // board width = H / rows
  const bh = H / rows;
  for (let r = 0; r < rows; r++) {
    let x = -rand() * W;
    while (x < W) {
      const len = W * (0.35 + rand() * 0.45);
      const hue = 26 + rand() * 6;
      const light = 40 + rand() * 12;
      const sat = 34 + rand() * 10;
      for (const off of [0, W]) {
        const px = x + off;
        cx.fillStyle = `hsl(${hue} ${sat}% ${light}%)`;
        cx.fillRect(px, r * bh, len, bh);
        // grain streaks, stretched along the board
        cx.save();
        cx.globalAlpha = 0.18;
        cx.globalCompositeOperation = 'overlay';
        cx.drawImage(grainCanvas, (rand() * 400) | 0, (rand() * 400) | 0, 100, 8, px, r * bh, len, bh);
        cx.restore();
        for (let k = 0; k < 10; k++) {
          cx.strokeStyle = `rgba(60,35,20,${0.05 + rand() * 0.08})`;
          cx.lineWidth = 0.6 + rand() * 1.4;
          const yy = r * bh + rand() * bh;
          cx.beginPath();
          cx.moveTo(px, yy);
          cx.bezierCurveTo(px + len * 0.3, yy + (rand() - 0.5) * 6, px + len * 0.7, yy + (rand() - 0.5) * 6, px + len, yy);
          cx.stroke();
        }
        const rv = 90 + rand() * 50;
        rx.fillStyle = `rgb(${rv},${rv},${rv})`;
        rx.fillRect(px, r * bh, len, bh);
        // seams
        cx.fillStyle = 'rgba(25,14,8,0.75)';
        cx.fillRect(px, r * bh, 2, bh);
        rx.fillStyle = 'rgb(230,230,230)';
        rx.fillRect(px, r * bh, 3, bh);
      }
      x += len;
    }
    cx.fillStyle = 'rgba(25,14,8,0.7)';
    cx.fillRect(0, r * bh, W, 2);
    rx.fillStyle = 'rgb(230,230,230)';
    rx.fillRect(0, r * bh, W, 3);
  }
  return {
    map: canvasTexture(color, { srgb: true }),
    roughness: canvasTexture(rough),
    boardWidth: 0.18, // metres; texture spans rows * boardWidth
    span: rows * 0.18,
  };
}

// Oak / walnut grain for frames.
export function makeWood({ base = [176, 132, 88], seed = 5, contrast = 1 } = {}) {
  const size = 512;
  const n = noiseField(size, { octaves: 4, base: 2, seed });
  const fine = noiseField(size, { octaves: 2, base: 128, seed: seed + 1 });
  const c = fieldToCanvas(size, (i) => {
    const y = Math.floor(i / size);
    const ring = Math.sin((y / size) * 90 + n[i] * 14) * 0.5 + 0.5;
    const k = 1 - contrast * (0.12 * ring + 0.06 * fine[i]);
    return [base[0] * k, base[1] * k, base[2] * k];
  });
  return canvasTexture(c, { srgb: true });
}

// Repeating carved pattern used as a bump map on the ornate gilded frame.
export function makeOrnament() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#808080';
  g.fillRect(0, 0, size, size);
  const blob = (x, y, r, v) => {
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, `rgba(${v},${v},${v},1)`);
    grd.addColorStop(1, `rgba(${v},${v},${v},0)`);
    g.fillStyle = grd;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  };
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const x = i * 64 + 32, y = j * 64 + 32;
      blob(x, y, 26, 230);
      blob(x, y, 10, 90);
      for (let a = 0; a < 6; a++) {
        const ang = (a / 6) * Math.PI * 2;
        blob(x + Math.cos(ang) * 20, y + Math.sin(ang) * 20, 8, 250);
      }
    }
  }
  return canvasTexture(c);
}

// Soft rectangle used for the contact shadow behind every frame.
export function makeSoftShadow() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  // smooth falloff computed per pixel (canvas blur filters are not supported everywhere)
  const inset = 0.2, soft = 0.2;
  const s = (v) => { const t = Math.min(Math.max(v, 0), 1); return t * t * (3 - 2 * t); };
  return canvasTexture(fieldToCanvas(size, (i) => {
    const u = (i % size) / (size - 1), v = Math.floor(i / size) / (size - 1);
    const a = s((u - inset + soft) / soft) * s((1 - u - inset + soft) / soft) * s((v - inset + soft) / soft) * s((1 - v - inset + soft) / soft);
    const k = Math.round(a * 255);
    return [k, k, k];
  }), { repeat: false });
}

// Herringbone parquet in honey oak, tileable. Planks are drawn axis-aligned; the floor's UVs
// turn the pattern 45° so it runs diagonally across the room.
// The tile spans 2 plank lengths; returns the span in metres.
export function makeHerringbone() {
  const S = 2048;
  const n = 5;                      // plank length = n × plank width
  const L = S / 2, w = L / n;       // in pixels
  const plankW = 0.09;              // metres
  const span = (2 * n) * plankW;    // metres covered by one tile
  const rand = rng(21);

  const color = document.createElement('canvas');
  color.width = color.height = S;
  const rough = document.createElement('canvas');
  rough.width = rough.height = S;
  const cx = color.getContext('2d');
  const rx = rough.getContext('2d');
  rx.fillStyle = 'rgb(92,92,92)';
  rx.fillRect(0, 0, S, S);

  // one look per plank class, so planks cut by the tile edge match their copy on the other side
  const looks = { h: [], v: [] };
  for (const o of ['h', 'v']) {
    for (let i = 0; i < 2 * n; i++) {
      looks[o].push({
        hue: 29 + rand() * 5, sat: 34 + rand() * 8, light: 45 + rand() * 7,
        streaks: Array.from({ length: 9 }, () => ({ t: rand(), a: 0.04 + rand() * 0.09, lw: 0.6 + rand() * 1.6, wob: rand() * 6 })),
        knot: rand() < 0.25 ? { t: rand(), s: rand() } : null,
        rough: 66 + rand() * 24,
      });
    }
  }
  const mod = (a, b) => ((a % b) + b) % b;

  const drawPlank = (x, y, pw, ph, look, horizontal) => {
    if (x > S || y > S || x + pw < 0 || y + ph < 0) return;
    cx.fillStyle = `hsl(${look.hue} ${look.sat}% ${look.light}%)`;
    cx.fillRect(x, y, pw, ph);
    // grain runs along the plank
    for (const s of look.streaks) {
      cx.strokeStyle = `rgba(70,40,18,${s.a})`;
      cx.lineWidth = s.lw;
      cx.beginPath();
      if (horizontal) {
        const yy = y + s.t * ph;
        cx.moveTo(x, yy);
        cx.bezierCurveTo(x + pw * 0.3, yy + s.wob - 3, x + pw * 0.7, yy - s.wob + 3, x + pw, yy);
      } else {
        const xx = x + s.t * pw;
        cx.moveTo(xx, y);
        cx.bezierCurveTo(xx + s.wob - 3, y + ph * 0.3, xx - s.wob + 3, y + ph * 0.7, xx, y + ph);
      }
      cx.stroke();
    }
    if (look.knot) {
      const kx = horizontal ? x + look.knot.t * pw : x + pw * 0.5;
      const ky = horizontal ? y + ph * 0.5 : y + look.knot.t * ph;
      const grd = cx.createRadialGradient(kx, ky, 0, kx, ky, 9);
      grd.addColorStop(0, 'rgba(70,40,20,0.35)');
      grd.addColorStop(1, 'rgba(70,40,20,0)');
      cx.fillStyle = grd;
      cx.fillRect(kx - 10, ky - 10, 20, 20);
    }
    // seams
    cx.strokeStyle = 'rgba(45,26,12,0.55)';
    cx.lineWidth = 2;
    cx.strokeRect(x + 1, y + 1, pw - 2, ph - 2);
    rx.fillStyle = `rgb(${look.rough},${look.rough},${look.rough})`;
    rx.fillRect(x, y, pw, ph);
    rx.strokeStyle = 'rgb(200,200,200)';
    rx.lineWidth = 3;
    rx.strokeRect(x + 1, y + 1, pw - 2, ph - 2);
  };

  for (let m = -n - 2; m <= n + 2; m++) {
    for (let k = -3 * n; k <= 3 * n; k++) {
      const ox = k * w + m * L, oy = k * w - m * L;
      const key = mod(k - n * m, 2 * n);
      drawPlank(ox, oy, L, w, looks.h[key], true);
      drawPlank(ox + L, oy - (L - w), w, L, looks.v[key], false);
    }
  }
  return { map: canvasTexture(color, { srgb: true }), roughness: canvasTexture(rough), span };
}

// The pool of light a track spotlight throws on the wall: a tall soft oval, brightest just
// above the middle. Used additively, so every work looks lit without a real light each.
export function makeLightPool() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, 256, 512);
  g.save();
  g.scale(1, 2);
  const grd = g.createRadialGradient(128, 118, 0, 128, 128, 128);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.8)');
  grd.addColorStop(0.65, 'rgba(255,255,255,0.32)');
  grd.addColorStop(0.85, 'rgba(255,255,255,0.08)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  g.restore();
  return canvasTexture(c, { srgb: true, repeat: false });
}

// Floor point to click, like a Street View marker: a soft ring with a bright core.
export function makeMarker() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const m = S / 2;
  const glow = g.createRadialGradient(m, m, 0, m, m, m);
  glow.addColorStop(0, 'rgba(255,255,255,0.32)');
  glow.addColorStop(0.62, 'rgba(255,255,255,0.18)');
  glow.addColorStop(0.8, 'rgba(255,255,255,0.05)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineWidth = 9;
  g.beginPath(); g.arc(m, m, m * 0.66, 0, Math.PI * 2); g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.beginPath(); g.arc(m, m, m * 0.16, 0, Math.PI * 2); g.fill();
  return canvasTexture(c, { srgb: true, repeat: false });
}
