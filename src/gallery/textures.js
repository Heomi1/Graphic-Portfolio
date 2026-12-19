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
