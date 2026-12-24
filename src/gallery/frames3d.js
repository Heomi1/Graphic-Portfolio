// Moulded picture frames: each frame's cross-section (frame-profiles.json, shared with Blender) is swept
// round the picture with mitred corners. Hollows carry their own shading (ambient occlusion worked out on the
// cross-section), and gilding has leaf laps, worn edges with the red bole showing, and uneven shine.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MM, PROFILES, gildingMaps, hash, noise, normalsFromHeight, section, sectionsFor } from './craft.js';
import { work } from './workshop.js';

export const STANDOFF = 0.012; // gap between the frame's back and the wall
// ---- materials ----------------------------------------------------------------------------------

function dataTexture(data, w, h, srgb = false) {
  const t = new THREE.DataTexture(data, w, h);
  t.wrapS = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** pores and fibres of oak over 80 by 400 mm, grain along v; average 0.5 */
function oakPores() {
  const W = 256, H = 512, v = new Float32Array(W * H).fill(1), out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    v[y * W + x] += (noise(x / 2, y / 128 * 4, W / 2) - 0.5) * 0.1 + (noise(x / 8, y / 64, W / 8) - 0.5) * 0.06;
  }
  for (let k = 0; k < 1500; k++) { // open pores: short dark dashes, crowded into bands as in ring-porous wood
    const x = Math.floor(hash(k, 1) * W), y = Math.floor(hash(k, 2) * H);
    if (noise(x / 16, 3, W / 16) < hash(k, 5) * 0.9) continue;
    const len = 4 + hash(k, 3) * 16, deep = 0.12 + 0.22 * hash(k, 4);
    for (let i = 0; i < len; i++) v[((y + i) % H) * W + x] -= deep * Math.sin((Math.PI * (i + 0.5)) / len);
  }
  const mean = v.reduce((a, b) => a + b) / v.length;
  for (let i = 0; i < v.length; i++) { out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = Math.min(255, Math.max(0, (v[i] / mean) * 127.5)); out[i * 4 + 3] = 255; }
  const t = dataTexture(out, W, H);
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

const PAPER = 0.16; // metres of paper in one tile
/** cold-pressed cotton paper: a soft, uneven tooth, as slopes (normal map) and a trace of tone; repeats both ways */
function paperTooth() {
  const N = 512, h = new Float32Array(N * N);
  const layer = (cells, amp, seed) => { // value noise that wraps in both directions
    const at = (i, j) => hash((i % cells) + seed * 57, (j % cells) + seed * 131);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const X = (x / N) * cells, Y = (y / N) * cells, i = Math.floor(X), j = Math.floor(Y), fx = X - i, fy = Y - j;
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
      h[y * N + x] += (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy - 0.5) * amp;
    }
  };
  layer(24, 3.2e-4, 1); layer(56, 4.2e-4, 2); layer(110, 2.4e-4, 3); layer(230, 7e-5, 4); // from 7 mm swells to fibres
  const nor = new Uint8Array(N * N * 4), tone = new Uint8Array(N * N * 4), k = N / PAPER / 2;
  const at = (x, y) => h[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4, nx = -(at(x + 1, y) - at(x - 1, y)) * k, ny = -(at(x, y + 1) - at(x, y - 1)) * k;
    const l = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
    nor[i] = 127.5 + nx * l; nor[i + 1] = 127.5 + ny * l; nor[i + 2] = 127.5 + l; nor[i + 3] = 255;
    tone[i] = tone[i + 1] = tone[i + 2] = 245 + Math.max(-22, Math.min(10, h[y * N + x] * 4.5e4)); tone[i + 3] = 255; // hollows a shade darker
  }
  const [normalMap, map] = [dataTexture(nor, N, N), dataTexture(tone, N, N, true)];
  for (const t of [normalMap, map]) t.wrapT = THREE.RepeatWrapping;
  return { normalMap, map };
}

const THREADS = 16, PITCH = 0.0008; // plain-woven linen, 12.5 threads to the centimetre
/** the slopes of plain-woven canvas, THREADS threads each way; repeats both ways */
function canvasWeave() {
  const N = 256, h = new Float32Array(N * N), out = new Uint8Array(N * N * 4), per = N / THREADS;
  const even = Array.from({ length: 2 * THREADS }, (_, i) => 0.75 + 0.5 * hash(i, 9)); // no two threads are alike
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    // hand-stretched: the threads wander a little
    const X = (x + 0.5) / per + 0.45 * (noise(y / 24 + 7, 5, N / 24 | 0) - 0.5) * Math.sin((Math.PI * y) / N), Y = (y + 0.5) / per + 0.9 * (noise(x / 32, 3, N / 32) - 0.5);
    const i = (Math.floor(X) + THREADS) % THREADS, j = (Math.floor(Y) + THREADS) % THREADS, u = X - Math.floor(X), v = Y - Math.floor(Y);
    // whichever thread lies on top here: a low ridge along its own direction, dipping where it goes under
    const [across, along, own] = (i + j) % 2 ? [u, v, even[i]] : [v, u, even[THREADS + j]];
    h[y * N + x] = Math.sin(Math.PI * across) ** 0.8 * (0.88 + 0.12 * Math.sin(Math.PI * along)) * own * 0.00004;
  }
  const k = N / (THREADS * PITCH) / 2;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const at = (a, b) => h[((b + N) % N) * N + ((a + N) % N)], i = (y * N + x) * 4;
    const nx = -(at(x + 1, y) - at(x - 1, y)) * k, ny = -(at(x, y + 1) - at(x, y - 1)) * k;
    out[i] = 127.5 + 127.5 * Math.max(-1, Math.min(1, nx)); out[i + 1] = 127.5 + 127.5 * Math.max(-1, Math.min(1, ny)); out[i + 2] = out[i + 3] = 255;
  }
  const t = dataTexture(out, N, N);
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

let weave = null;
/** the canvas showing through a picture's paint, for lightWork; oils and acrylics are taken to be
 * on canvas unless they name another support; null for the rest */
export function weaveFor({ w, h }, medium = '') {
  const woven = /canvas|linen/i.test(medium) || (/\b(oil|acrylic)/i.test(medium) && !/board|panel|wood|copper|mdf/i.test(medium));
  if (!woven || /paper/i.test(medium)) return null;
  weave ??= canvasWeave();
  return { map: weave, scale: new THREE.Vector2(w, h).divideScalar(THREADS * PITCH) };
}

// make_ornament.py's strip: its pieces end to end, in mm, and the height its brightest red stands for
const ORNAMENT = { band: 56, top: 14, total: 328, arm: [0, 156], sprig: [156, 78], flower: [234, 62], plain: [299, 26], step: 2 };

function gilding({ W, H, colour, orm, normal }) {
  const map = dataTexture(colour, W, H, true), rough = dataTexture(orm, W, H), normalMap = dataTexture(normal, W, H);
  return new THREE.MeshStandardMaterial({ map, roughnessMap: rough, metalnessMap: rough, normalMap, metalness: 1, roughness: 1, vertexColors: true });
}

/** works out the gilding of these frames in the background, for FrameMaker's `gilded` */
export async function prepareGilding(names) {
  const known = [...new Set(names.map((n) => (PROFILES[n] ? n : 'gilded-classic')))].filter((n) => PROFILES[n].parts.some((p) => p.mat === 'gold'));
  return new Map(await Promise.all(known.map(async (n) => [n, await work('gildingMaps', [n])])));
}

/** textures: { oakColour, oakNormal } (1.83 m scans, grain along v); prepare: called once on each new material */
export class FrameMaker {
  constructor({ oakColour, oakNormal, ornament, gilded = new Map(), prepare = () => {} }) {
    this.ornament = ornament;
    for (const t of [oakColour, oakNormal]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
    this.prepare = prepare;
    const S = (o) => new THREE.MeshPhysicalMaterial(o);
    const wood = { map: oakColour, normalMap: oakNormal, vertexColors: true };
    this.pores = { map: oakPores(), scale: new THREE.Vector2(1.83 / 0.08, 1.83 / 0.4) };
    this.make = {
      oak: () => S({ ...wood, color: new THREE.Color(0.95, 0.86, 0.72), roughness: 0.55 }),
      darkOak: () => S({ ...wood, color: new THREE.Color(0.42, 0.29, 0.2), roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.3 }),
      black: () => S({ color: 0x141312, roughness: 0.38, vertexColors: true }),
      white: () => S({ color: 0xf2f0eb, roughness: 0.5, vertexColors: true }),
      mat: () => S({ color: 0xf5f2ea, roughness: 0.95, vertexColors: true }),
      paper: () => S({ ...(this.paper ??= paperTooth()), color: 0xf4f1ea, roughness: 0.97, vertexColors: true }),
      side: () => S({ color: 0xe9e3d6, roughness: 0.95, vertexColors: true }),
    };
    this.gilding = new Map([...gilded].map(([name, maps]) => [name, gilding(maps)]));
  }

  /**
   * A framed picture. iw/ih = visible picture size (m). The group's origin is the picture's centre on the wall.
   * Returns { group, picture, materials, outerW, outerH, depth, lip }: lip = how far the frame stands above
   * the picture's surface at its edge, for shadows cast onto it.
   */
  build(name, iw, ih, { mat = null, prepare = this.prepare } = {}) {
    if (!PROFILES[name]) name = 'gilded-classic';
    const f = sectionsFor(name);
    const mount = mat ?? f.mat * MM, W = iw + 2 * (mount + f.width * MM), H = ih + 2 * (mount + f.width * MM);
    const group = new THREE.Group(), materials = [];
    const own = (m) => { prepare(m); materials.push(m); return m; };
    const mesh = (geo, m, z = 0) => {
      const o = new THREE.Mesh(geo, m);
      o.position.z = z; o.castShadow = o.receiveShadow = true;
      group.add(o);
      return o;
    };
    for (const part of f.parts) {
      const gold = part.mat === 'gold';
      let m;
      if (gold) {
        if (!this.gilding.has(name)) this.gilding.set(name, gilding(gildingMaps(name)));
        m = own(this.gilding.get(name).clone());
      } else {
        m = this.make[part.mat]();
        // gesso and leaf cover a gilded frame's corners; bare and painted wood shows the joint
        m.userData.mitre = /oak/i.test(part.mat) ? 0.55 : 0.3;
        if (m.map) m.userData.grain = this.pores;
        own(m);
      }
      mesh(sweep(part, W, H, gold, f.beads), m, STANDOFF);
    }
    if (f.band) {
      const { map, normalMap, rough } = this.ornament;
      this.relief ??= readHeights(rough.image);
      mesh(mergeGeometries([carve(f, W, H, this.relief), clasps(f, W, H, this.relief)]), own(new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap: rough, metalnessMap: rough, metalness: 1, roughness: 1, vertexColors: true })), STANDOFF);
    }
    const pz = STANDOFF + f.picture * MM;
    const openW = iw + 2 * mount, openH = ih + 2 * mount;
    let z = pz;
    if (!f.parts.length) mesh(tint(new THREE.BoxGeometry(iw, ih, pz - 0.0004)), own(this.make.side()), pz / 2 - 0.0002);
    if (mount) { // a 3 mm mount board with its window cut at 45 degrees
      const t = 3, b = mount / MM;
      const board = section({ pts: [[0, t], [b - t, t], [b, 0]] }, [[[0, t], [b - t, t]], [[b - t, t], [b, 0]]]);
      const m = own(this.make[f.board || 'mat']());
      if (f.parts.length) m.userData.shade = { open: new THREE.Vector2(openW / 2, openH / 2), lip: (innerLip(f) - f.picture) * MM - 0.003 };
      const geo = sweep(board, openW, openH), p = geo.attributes.position, uv = geo.attributes.uv;
      // cut from one sheet: its texture runs on past the corners
      for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / PAPER, p.getY(i) / PAPER);
      mesh(geo, m, pz);
    }
    const picture = mesh(new THREE.PlaneGeometry(iw, ih), null, z);
    picture.castShadow = picture.receiveShadow = false; // the frame's shade on it is worked out in its material
    const top = Math.max(0, ...f.parts.flatMap((p) => p.segs.map((s) => Math.max(s.a[1], s.b[1]))));
    // the frame edge that shades the picture: its own rebate, or the mount's bevel
    const lip = mount ? 0.003 : f.parts.length ? (innerLip(f) - f.picture) * MM : 0;
    return { group, picture, materials, outerW: W, outerH: H, depth: f.parts.length ? STANDOFF + top * MM : pz, lip };
  }
}

function readHeights(image) {
  const cv = document.createElement('canvas');
  cv.width = image.width; cv.height = image.height;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const px = ctx.getImageData(0, 0, cv.width, cv.height).data, out = new Uint8Array(cv.width * cv.height);
  for (let i = 0; i < out.length; i++) out[i] = px[i * 4];
  return { data: out, w: cv.width, h: cv.height };
}

/** what lies along half a side of `half` mm, from the corner to the middle: [piece start, its length, how much of it] */
function layPieces(half) {
  const O = ORNAMENT, x0 = O.arm[1], out = [];
  const plain = (len) => { for (let left = len; left > 0.01; left -= O.plain[1]) out.push([O.plain[0], Math.min(O.plain[1], left)]); };
  if (half <= x0) return [[O.arm[0], half]]; // a tiny frame: the arms meet
  out.push(O.arm);
  let free = half - x0;
  const middle = free >= O.flower[1];
  if (middle) free -= O.flower[1];
  const n = Math.floor(free / O.sprig[1]), gap = (free - n * O.sprig[1]) / (n + 1);
  for (let k = 0; k < n; k++) { plain(gap); out.push(O.sprig); }
  plain(gap);
  if (middle) out.push(O.flower);
  return out;
}

/** the carved band: a grid over it, raised to the relief, each half side mirrored about the middle and the corner */
function carve(f, W, H, relief) {
  const pos = [], nor = [], uv = [], col = [], idx = [], O = ORNAMENT, [c0, c1] = f.carved;
  const rows = Math.round((c1 - c0) / O.step) + 1, band = [];
  for (let r = 0; r < rows; r++) { // the band's own height, slope and openness under each row
    const x = c0 + ((c1 - c0) * r) / (rows - 1), s = f.band.find((g) => x <= g.b[0] + 1e-6) || f.band.at(-1);
    const t = Math.min(1, Math.max(0, (x - s.a[0]) / (s.b[0] - s.a[0]))), mix = (a, b) => a + (b - a) * t;
    band.push({ c: x - c0, z: mix(s.a[1], s.b[1]), n: [mix(s.na[0], s.nb[0]), mix(s.na[1], s.nb[1])], open: mix(s.oa, s.ob) });
  }
  const sides = [[[1, 0], [0, 1], W, H], [[0, 1], [-1, 0], H, W], [[-1, 0], [0, -1], W, H], [[0, -1], [1, 0], H, W]];
  for (const [r, q, len, across] of sides) {
    const half = (len / MM) / 2 - c0;
    for (const end of [-1, 1]) {
      let from = 0;
      for (const [start, L] of layPieces(half)) {
        const cols = Math.max(1, Math.round(L / O.step)), first = pos.length / 3;
        for (let i = 0; i <= cols; i++) for (const b of band) {
          const a = Math.max(from + (L * i) / cols, b.c), u = Math.min(start + a - from, start + L); // nothing past the mitre
          const h = heightAt(relief, Math.min(u, start + L - 0.2), b.c);
          const along = end * (half - a) * MM, off = (b.c + c0) * MM - across / 2;
          pos.push(r[0] * along + q[0] * off, r[1] * along + q[1] * off, (b.z + h) * MM);
          nor.push(q[0] * b.n[0], q[1] * b.n[0], b.n[1]);
          uv.push(u / O.total, 1 - b.c / O.band);
          const o = 0.35 + 0.65 * Math.min(1, b.open + h * 0.06);
          col.push(o, o, o);
        }
        for (let i = 0; i < cols; i++) for (let k = 0; k < rows - 1; k++) {
          const p = first + i * rows + k, n = p + rows;
          if (end < 0) idx.push(p, n, n + 1, p, n + 1, p + 1); else idx.push(p, n + 1, n, p, p + 1, n + 1);
        }
        from += L;
      }
    }
  }
  return geometry(pos, nor, uv, col, idx);
}

/** height of the relief, in mm, u mm along make_ornament.py's strip and c mm across it */
function heightAt(relief, u, c) {
  const x = Math.min(relief.w - 1, ((u / ORNAMENT.total) * relief.w) | 0), y = Math.min(relief.h - 1, ((c / ORNAMENT.band) * relief.h) | 0);
  return (relief.data[y * relief.w + x] / 255) * ORNAMENT.top;
}

function geometry(pos, nor, uv, col, idx) {
  const geo = new THREE.BufferGeometry();
  for (const [name, data, size] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2], ['color', col, 3]]) geo.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
  geo.setIndex(idx);
  return geo;
}

/** the corner leaf again, small, folded over each corner of the inner laurel moulding */
function clasps(f, W, H, relief) {
  const pos = [], nor = [], uv = [], col = [], idx = [], N = 30, k = 0.46, x0 = f.laurel[0] - 3.5, size = ORNAMENT.band * k;
  const segs = f.parts[0].segs;
  const under = (x) => Math.max(...segs.filter((s) => x >= Math.min(s.a[0], s.b[0]) && x <= Math.max(s.a[0], s.b[0]) && s.a[0] !== s.b[0])
    .map((s) => s.a[1] + ((s.b[1] - s.a[1]) * (x - s.a[0])) / (s.b[0] - s.a[0])), 0);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const first = pos.length / 3;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
      const a = (i / N) * size, b = (j / N) * size, u = Math.max(a, b) / k, c = Math.min(a, b) / k;
      // only the great leaf: within reach of the diagonal, and nothing of the sprays beside it
      const h = u - c < 26 ? heightAt(relief, u, c) : 0, low = h < 0.4;
      pos.push(sx * (W / 2 - (x0 + a) * MM), sy * (H / 2 - (x0 + b) * MM), (under(x0 + Math.min(a, b)) + (low ? -1.2 : h * k + 0.2)) * MM);
      nor.push(0, 0, 1);
      uv.push(u / ORNAMENT.total, 1 - c / ORNAMENT.band);
      col.push(0.95, 0.95, 0.95);
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const p = first + i * (N + 1) + j, n = p + N + 1;
      if (sx * sy > 0) idx.push(p, n, n + 1, p, n + 1, p + 1); else idx.push(p, n + 1, n, p, p + 1, n + 1);
    }
  }
  return geometry(pos, nor, uv, col, idx);
}

function innerLip(f) {
  // the highest point within the last 10 mm next to the picture
  return Math.max(...f.parts.flatMap((p) => p.segs.flatMap((s) => [s.a, s.b])).filter(([x]) => x > f.width - 10).map(([, z]) => z));
}

function tint(geo) {
  const c = new Float32Array(geo.attributes.position.count * 3).fill(1);
  return geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
}

/** the cross-section round a W x H rectangle; u runs along the frame, v across it (swapped for wood grain) */
function sweep(part, W, H, gilded = false, beads = null) {
  const pos = [], nor = [], uv = [], col = [], idx = [], mitre = [];
  const sides = [ // run direction, inward direction, half length, half distance
    [[1, 0], [0, 1], W / 2, H / 2], [[0, 1], [-1, 0], H / 2, W / 2],
    [[-1, 0], [0, -1], W / 2, H / 2], [[0, -1], [1, 0], H / 2, W / 2],
  ];
  sides.forEach(([r, q, hl, hd], side) => {
    const put = ([x, z], n, open, s, end) => {
      const along = end * (hl - x * MM), off = x * MM - hd;
      pos.push(r[0] * along + q[0] * off, r[1] * along + q[1] * off, z * MM);
      nor.push(q[0] * n[0], q[1] * n[0], n[1]);
      mitre.push(along, hl - x * MM); // place along the run, and where the corner cuts it
      const a = along + side * 0.37;
      if (gilded) uv.push(a, s / part.len); else uv.push((s * MM + side * 0.31) / 1.83, a / 1.83);
      const c = 0.2 + 0.8 * open;
      col.push(c, c, c);
    };
    for (const g of part.segs) {
      const i = pos.length / 3;
      put(g.a, g.na, g.oa, g.s0, -1); put(g.a, g.na, g.oa, g.s0, 1);
      put(g.b, g.nb, g.ob, g.s1, 1); put(g.b, g.nb, g.ob, g.s1, -1);
      idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    }
    if (beads) { // a string of pearls along the sight edge
      const x = beads.x * MM, run = 2 * (hl - x), n = Math.round(run / (beads.pitch * MM));
      const ball = new THREE.SphereGeometry(beads.r * MM, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2);
      const bp = ball.attributes.position, bn = ball.attributes.normal;
      for (let k = 0; k < n; k++) {
        const a = -run / 2 + ((k + 0.5) * run) / n, i = pos.length / 3;
        for (let v = 0; v < bp.count; v++) {
          pos.push(r[0] * a + q[0] * (x - hd) + bp.getX(v), r[1] * a + q[1] * (x - hd) + bp.getY(v), beads.z * MM + bp.getZ(v));
          nor.push(bn.getX(v), bn.getY(v), bn.getZ(v));
          uv.push(a + side * 0.37 + bp.getX(v), 0.3);
          mitre.push(0, 1);
          const c = 0.35 + (0.65 * bp.getZ(v)) / (beads.r * MM);
          col.push(c, c, c);
        }
        for (const t of ball.index.array) idx.push(i + t);
      }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('mitre', new THREE.Float32BufferAttribute(mitre, 2));
  geo.setIndex(idx);
  return geo;
}

// ---- the picture's surface ----------------------------------------------------------------------

/**
 * A normal map for the picture itself, from its photograph: brush ridges for oils and acrylics, a faint paper
 * tooth and cockle for works on paper. It only bends the light; the picture's colours are untouched.
 */
export async function pictureRelief(image, widthM, heightM, medium = '') {
  const paper = /watercolou?r|paper|ink|pencil|gouache|pastel/i.test(medium);
  const k = Math.min(1, 1280 / Math.max(image.width, image.height));
  const w = Math.round(image.width * k), h = Math.round(image.height * k);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.translate(0, h); ctx.scale(1, -1); // rows run upwards, like the texture's v
  ctx.drawImage(image, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const t = dataTexture(await work('reliefMap', [px, w, h, widthM, heightM, paper]), w, h);
  t.wrapS = THREE.ClampToEdgeWrapping;
  return { normalMap: t, roughness: paper ? 0.92 : 0.5 };
}
