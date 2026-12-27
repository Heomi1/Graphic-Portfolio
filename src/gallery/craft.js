// The slow sums behind the frames and pictures, with no three.js in them, so that they can run in a worker
// (workshop.js): cross-sections, gilding, and the relief of a picture's surface.
import PROFILES from './frame-profiles.json';

export { PROFILES };
export const MM = 0.001;
const SMOOTH = Math.cos((40 * Math.PI) / 180); // sharper turns than this stay crisp edges

// ---- cross-section ------------------------------------------------------------------------------

/** a random number (0..1) for a pair of whole numbers */
export const hash = (x, y) => {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul((y | 0) + 0x5bd1, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** value noise, repeating every `per` cells in x */
export function noise(x, y, per) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const w = (i) => ((i % per) + per) % per;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(w(xi), yi), b = hash(w(xi + 1), yi), c = hash(w(xi), yi + 1), d = hash(w(xi + 1), yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** splits long runs so shading can vary along them, and gives every point its normal(s) and occlusion */
export function section(part, all) {
  const pts = [part.pts[0]];
  for (let i = 1; i < part.pts.length; i++) {
    const [ax, az] = part.pts[i - 1], [bx, bz] = part.pts[i];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 4));
    for (let k = 1; k <= n; k++) pts.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  const segs = [];
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1], l = Math.hypot(dx, dz);
    if (l < 1e-6) continue;
    segs.push({ a: pts[i], b: pts[i + 1], n: [-dz / l, dx / l], s0: len, s1: len + l });
    len += l;
  }
  const mean = (p, q) => { const x = p[0] + q[0], z = p[1] + q[1], l = Math.hypot(x, z); return [x / l, z / l]; };
  segs.forEach((s, i) => {
    const prev = segs[i - 1], next = segs[i + 1];
    s.na = prev && prev.n[0] * s.n[0] + prev.n[1] * s.n[1] > SMOOTH ? mean(prev.n, s.n) : s.n;
    s.nb = next && next.n[0] * s.n[0] + next.n[1] * s.n[1] > SMOOTH ? mean(next.n, s.n) : s.n;
    s.oa = openness(s.a, s.na, all);
    s.ob = openness(s.b, s.nb, all);
    // how far the surface turns away here: positive on ridges, where leaf wears through first
    const turn = (p, q) => (p && q ? p.n[0] * q.n[1] - p.n[1] * q.n[0] : 0);
    s.ridge = -(turn(prev, s) + turn(s, next)) / 2;
  });
  return { segs, len };
}

/** share of the light arriving at a point that the frame itself does not block (0..1) */
function openness([px, pz], [nx, nz], all) {
  let open = 0, total = 0;
  const ox = px + nx * 0.05, oz = pz + nz * 0.05;
  for (let k = 0; k < 32; k++) {
    const t = ((k + 0.5) / 32 - 0.5) * Math.PI, c = Math.cos(t), s = Math.sin(t);
    const dx = nx * c - nz * s, dz = nz * c + nx * s;
    total += c;
    let hit = false;
    for (const [a, b] of all) {
      const ex = b[0] - a[0], ez = b[1] - a[1], det = dx * ez - dz * ex;
      if (Math.abs(det) < 1e-9) continue;
      const u = ((a[0] - ox) * ez - (a[1] - oz) * ex) / det, v = ((a[0] - ox) * dz - (a[1] - oz) * dx) / det;
      if (u > 0.01 && v >= 0 && v <= 1) { hit = true; break; }
    }
    if (!hit) open += c;
  }
  return open / total;
}

const sections = new Map();
export function sectionsFor(name) {
  if (sections.has(name)) return sections.get(name);
  const p = PROFILES[name];
  const all = [];
  for (const part of p.parts) for (let i = 1; i < part.pts.length; i++) all.push([part.pts[i - 1], part.pts[i]]);
  const width = Math.max(0, ...p.parts.flatMap((q) => q.pts.map((r) => r[0])));
  if (p.parts.length) all.push([[width, p.picture], [width + 200, p.picture]]); // the picture closes the inner side
  const out = { ...p, width, parts: p.parts.map((q) => ({ mat: q.mat, ...section(q, all) })) };
  if (p.carved) { // the band under the carving is built from its relief instead
    const [a, b] = p.carved, inside = (s) => s.a[0] >= a && s.b[0] <= b && s.b[0] > s.a[0], part = out.parts[0];
    out.band = part.segs.filter(inside);
    part.segs = part.segs.filter((s) => !inside(s));
  }
  sections.set(name, out);
  return out;
}

// ---- surfaces -----------------------------------------------------------------------------------

/** heights (metres) to a tangent-space normal map; the image covers sx by sy metres */
export function normalsFromHeight(height, w, h, sx, sy, wrapX = false) {
  const out = new Uint8Array(w * h * 4);
  const kx = w / sx / 2, ky = h / sy / 2;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1) * w, y1 = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) {
      const x0 = wrapX ? (x + w - 1) % w : Math.max(0, x - 1), x1 = wrapX ? (x + 1) % w : Math.min(w - 1, x + 1);
      const nx = -(height[y * w + x1] - height[y * w + x0]) * kx, ny = -(height[y1 + x] - height[y0 + x]) * ky;
      const l = 127.5 / Math.sqrt(nx * nx + ny * ny + 1), i = (y * w + x) * 4;
      out[i] = 127.5 + nx * l; out[i + 1] = 127.5 + ny * l; out[i + 2] = 127.5 + l; out[i + 3] = 255;
    }
  }
  return out;
}

/** height (0..1) of a bound laurel garland: rows of pointed leaves, each row half covered by the next; u in rows */
function laurelLeaf(u, v) {
  let z = 0;
  for (const [centre, shift, half] of [[0.5, 0, 0.34], [0.17, 0.5, 0.2], [0.83, 0.5, 0.2]]) {
    for (const back of [0, 1]) {
      const t = (((u + shift) % 1) + back) / 1.7; // along the leaf, root to tip
      if (t > 1) continue;
      const w = half * Math.sin(Math.PI * Math.min(1, 0.22 + 0.78 * t)) ** 0.7, d = Math.abs(v - centre) / Math.max(w, 1e-3);
      if (d < 1) z = Math.max(z, (0.35 + 0.65 * t) * Math.sqrt(1 - d * d) * (1 - 0.3 * Math.exp(-((d / 0.2) ** 2))));
    }
  }
  return z;
}

/** one metre of water gilding, laid out along the frame (x) and across its cross-section (y) */
export function gildingMaps(name) {
  const f = sectionsFor(name), part = f.parts.find((p) => p.mat === 'gold'), laurel = f.laurel;
  const W = 2048, H = laurel ? 384 : 192;
  const colour = new Uint8Array(W * H * 4), orm = new Uint8Array(W * H * 4), height = new Float32Array(W * H);
  const gold = laurel ? [0.87, 0.535, 0.215] : [0.88, 0.505, 0.19], BOLE = [0.3, 0.075, 0.035], DIRT = [0.16, 0.095, 0.045];
  const enc = (v) => 255 * Math.min(1, Math.max(0, v)) ** (1 / 2.2);
  for (let y = 0; y < H; y++) {
    const s = ((y + 0.5) / H) * part.len;
    const seg = part.segs.find((g) => s <= g.s1) || part.segs[part.segs.length - 1];
    const t = Math.max(0, (s - seg.s0) / (seg.s1 - seg.s0));
    const open = seg.oa + (seg.ob - seg.oa) * t, x = seg.a[0] + (seg.b[0] - seg.a[0]) * t;
    const edge = Math.min(1, Math.max(0, seg.ridge * 1.6));
    const across = laurel && x > laurel[0] && x < laurel[1] ? (x - laurel[0]) / (laurel[1] - laurel[0]) : -1;
    for (let i = 0; i < W; i++) {
      const u = i / W, k = y * W + i, leaf = across < 0 ? 1 : laurelLeaf(u * 68, across);
      const soft = noise(u * 24, s * 0.05, 24), fine = noise(u * 220, s * 0.5, 220), grit = noise(u * 500, s * 1.2, 500);
      // leaves are about 80 mm wide and overlap by a few millimetres: the double layer reads a touch richer
      const lap = (u * 12 + 0.06 * soft) % 1, lapped = lap < 0.05 ? 1 : 0;
      // worn in patches a few millimetres across, more on ridges and where hands have been
      const patch = noise(u * 130, s * 0.13 + 40, 130);
      const worn = Math.max(0, Math.min(1, (edge * 0.5 + soft * 0.4 + patch * 0.5 + fine * 0.25 + grit * 0.15 - 1.12) * 4));
      const dust = Math.max(0, 0.75 - open) * (0.6 + 0.4 * fine) + 0.75 * Math.max(0, 0.6 - leaf);
      const tone = 0.93 + 0.1 * soft + 0.03 * lapped;
      for (let j = 0; j < 3; j++) {
        const v = gold[j] * tone, a = v + (BOLE[j] - v) * worn * 0.92;
        colour[k * 4 + j] = enc(a + (DIRT[j] - a) * Math.min(0.75, dust));
      }
      colour[k * 4 + 3] = 255;
      orm[k * 4] = 255;
      orm[k * 4 + 1] = 255 * Math.min(1, 0.27 + 0.1 * soft + 0.06 * grit + 0.3 * worn + 0.35 * dust - 0.03 * lapped);
      orm[k * 4 + 2] = 255 * (1 - 0.7 * worn - 0.3 * Math.min(1, dust));
      orm[k * 4 + 3] = 255;
      let z = (soft - 0.5) * 2.2e-4 + (fine - 0.5) * 2.2e-5 + lapped * 6e-6 - worn * 1.5e-5;
      if (across >= 0) z += 0.0034 * leaf;
      height[k] = z;
    }
  }
  return { W, H, colour, orm, normal: normalsFromHeight(height, W, H, 1, part.len * MM, true) };
}

/** the normal map of a picture's surface, from its pixels (RGBA, rows running upwards) and size in metres */
export function reliefMap(px, w, h, widthM, heightM, paper) {
  const lum = new Float32Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11) / 255;
  const wide = blur(lum, w, h, Math.max(2, Math.round(w * 0.012))), near = blur(lum, w, h, 1);
  const height = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, X = (x / w) * widthM, Y = (y / h) * heightM;
    const cockle = (noise(X * 5, Y * 5, 4096) - 0.5) * 0.0012;
    if (paper) height[i] = cockle + (noise(X * 420, Y * 420, 4096) - 0.5) * 6e-5;
    else height[i] = Math.max(-0.25, Math.min(0.25, near[i] - wide[i])) * 0.0017 + (noise(X * 300, Y * 300, 4096) - 0.5) * 8e-5;
  }
  return normalsFromHeight(height, w, h, widthM, heightM);
}

function blur(src, w, h, r) {
  let a = src;
  for (const [n, m, sn, sm] of [[h, w, w, 1], [w, h, 1, w]]) { // along rows, then along columns
    const b = new Float32Array(a.length);
    for (let j = 0; j < n; j++) {
      let sum = 0;
      const at = (i) => a[j * sn + Math.min(m - 1, Math.max(0, i)) * sm];
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < m; i++) { b[j * sn + i * sm] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
    }
    a = b;
  }
  return a;
}

/** a framed picture's outer width (m), as FrameMaker.build makes it; mat: the mount's width, or null for the frame's own */
export function frameWidth(name, w, mat = null) {
  const f = sectionsFor(PROFILES[name] ? name : 'gilded-classic');
  return w + 2 * ((mat ?? f.mat * MM) + f.width * MM);
}
