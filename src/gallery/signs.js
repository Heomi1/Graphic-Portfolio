// The gallery's direction signs, modelled in code: a framed sign on a stand, and a dark wall panel with an arrow, room
// numbers and lists of works. Lengths in metres. Not placed in the rooms yet.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { DIGITS } from './sign-digits.js';

const SANS = 'Manrope, "Helvetica Neue", Arial, sans-serif';
const WORDS = { room: { en: 'Room', uk: 'Зала' }, entrance: { en: 'Entrance', uk: 'Вхід' }, more: { en: (n) => `${n} more`, uk: (n) => `ще ${n}` } };
/** which way an arrow points, in degrees anticlockwise from "right" */
export const ARROWS = { right: 0, 'ahead-right': 45, ahead: 90, 'ahead-left': 135, left: 180, 'back-left': 225, back: 270, 'back-right': 315 };
const angleOf = (arrow) => THREE.MathUtils.degToRad(ARROWS[arrow] ?? 0);

function canvasTexture(w, h) {
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return { ctx: canvas.getContext('2d'), texture };
}

function roundRect(shape, x, y, w, h, r) {
  shape.moveTo(x + r, y).lineTo(x + w - r, y).absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false)
    .lineTo(x + w, y + h - r).absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false)
    .lineTo(x + r, y + h).absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false)
    .lineTo(x, y + r).absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

// the font size at which `text` is no wider than `max`
function fitted(ctx, text, weight, size, max) {
  ctx.font = `${weight} ${size}px ${SANS}`;
  const w = ctx.measureText(text).width;
  if (w > max) ctx.font = `${weight} ${Math.floor(size * max / w)}px ${SANS}`;
}

// ---------- the sign on a stand ----------
const STAND = { W: 0.6, H: 0.29, DEPTH: 0.024, RIM: 0.011, POLE_R: 0.0135, POLE_H: 1.02, BASE_R: 0.155 };
const FACE_PX = 2600; // pixels per metre

function drawFace({ ctx, texture }, { number, entrance, arrow }, lang) {
  const { width: W, height: H } = ctx.canvas, ink = '#2b2a2b';
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#c3c5c8';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = ctx.strokeStyle = ink;
  // left: the room's number under the word, or a doorway for the entrance
  const cx = W * 0.29;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  fitted(ctx, WORDS[entrance ? 'entrance' : 'room'][lang], 600, H * 0.12, W * 0.36);
  ctx.fillText(WORDS[entrance ? 'entrance' : 'room'][lang], cx, H * 0.235);
  if (entrance) {
    const w = H * 0.32, h = H * 0.52, x = cx - w / 2, y = H * 0.33, t = H * 0.035;
    ctx.fillRect(x - t, y - t, w + 2 * t, h + t);
    ctx.fillStyle = '#c3c5c8';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = ink; // the open leaf
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + w * 0.62, y + h * 0.1); ctx.lineTo(x + w * 0.62, y + h * 1.12); ctx.lineTo(x, y + h);
    ctx.fill();
    ctx.fillStyle = '#c3c5c8';
    ctx.beginPath(); ctx.arc(x + w * 0.47, y + h * 0.6, H * 0.014, 0, 7); ctx.fill();
  } else {
    fitted(ctx, String(number), 600, H * 0.8, W * 0.4);
    ctx.fillText(number, cx, H * 0.87);
  }
  // right: the arrow, its head cut off square to the shaft
  ctx.fillStyle = ink;
  ctx.translate(W * 0.71, H * 0.5);
  ctx.rotate(-angleOf(arrow));
  const u = H * 0.29, t = H * 0.078, k = t * 1.42;
  ctx.fillRect(-u, -t / 2, 2 * u - t, t);
  ctx.beginPath();
  for (const s of [1, -1]) { ctx.moveTo(u, 0); ctx.lineTo(u - u * 0.94, s * u * 0.94); ctx.lineTo(u - u * 0.94 - k, s * u * 0.94); ctx.lineTo(u - k, 0); ctx.closePath(); }
  ctx.fill('nonzero');
  texture.needsUpdate = true;
}

// the same direction as read from behind the sign: left becomes right, ahead becomes back
const fromBehind = (arrow) => Object.keys(ARROWS).find((k) => ARROWS[k] === (ARROWS[arrow] + 180) % 360);

/**
 * The sign on a stand, on the floor at the group's origin, facing +z. sign: { number } or { entrance: true }, with
 * { arrow }, one of ARROWS as seen from the front; the back says the same, its arrow turned to point the same way.
 * Returns { group, materials, height, set(sign, lang) }.
 */
export function createStandSign(sign, lang = 'en') {
  const { W, H, DEPTH, RIM, POLE_R, POLE_H, BASE_R } = STAND;
  const group = new THREE.Group();
  const alu = new THREE.MeshStandardMaterial({ color: 0xc9c6c0, metalness: 1, roughness: 0.34 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xb98f4e, metalness: 1, roughness: 0.28 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x232222, roughness: 0.7 });
  const faces = [0, 1].map(() => canvasTexture(Math.round((W - 2 * RIM) * FACE_PX), Math.round((H - 2 * RIM) * FACE_PX)));
  const faceMats = faces.map(({ texture }) => new THREE.MeshPhysicalMaterial({ map: texture, roughness: 0.5, clearcoat: 0.6, clearcoatRoughness: 0.12 }));
  const add = (geo, mat, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(0, y, z);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    return m;
  };
  const turned = (pts, n = 64) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), n);
  const arc = (r0, y0, r, from, to, n = 6) => Array.from({ length: n + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / n;
    return [r0 + Math.cos(a) * r, y0 + Math.sin(a) * r];
  });

  // the weighted base: a rubber ring, a disc with a rounded edge, and a boss the pole screws into
  add(new THREE.CylinderGeometry(BASE_R - 0.008, BASE_R - 0.008, 0.004, 64), dark, 0.002);
  add(turned([[0, 0.003], [BASE_R - 0.004, 0.003], ...arc(BASE_R - 0.005, 0.01, 0.005, 0, Math.PI / 2), [0.03, 0.019], [0.024, 0.021], [0.022, 0.034], ...arc(0.02, 0.036, 0.002, 0, Math.PI / 2), [POLE_R, 0.038]], 96), alu);
  add(new THREE.CylinderGeometry(POLE_R, POLE_R, POLE_H - 0.03, 40, 1, true), alu, 0.03 + (POLE_H - 0.03) / 2);

  // the brass fitting between pole and sign: a cap, a knurled nut and a neck
  const y = POLE_H, nutR = 0.0165;
  add(turned([[POLE_R, y - 0.012], [0.0155, y - 0.012], ...arc(0.0145, y + 0.001, 0.0015, 0, Math.PI / 2), [0.0095, y + 0.003], [0.0095, y + 0.006]], 48), brass);
  const knurl = new THREE.CylinderGeometry(nutR, nutR, 0.011, 96, 1);
  const p = knurl.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z);
    if (r < 1e-6) continue;
    const s = Math.round((Math.atan2(z, x) / (2 * Math.PI)) * 96) % 2 ? 0.0007 : -0.0004;
    p.setX(i, x * (1 + s / r)); p.setZ(i, z * (1 + s / r));
  }
  knurl.computeVertexNormals();
  add(knurl, brass, y + 0.0115);
  add(turned([[0.0095, y + 0.016], [0.0095, y + 0.02], [0.013, y + 0.022], [0.013, y + 0.026], [0, y + 0.026]], 48), brass);

  // the sign: a rounded aluminium frame round two printed faces
  const mid = y + 0.025 + H / 2, bevel = 0.0025;
  const shape = roundRect(new THREE.Shape(), -W / 2 + bevel, -H / 2 + bevel, W - 2 * bevel, H - 2 * bevel, 0.005);
  shape.holes.push(roundRect(new THREE.Path(), -W / 2 + RIM - bevel, -H / 2 + RIM - bevel, W - 2 * (RIM - bevel), H - 2 * (RIM - bevel), 0.002));
  const frame = new THREE.ExtrudeGeometry(shape, { depth: DEPTH - 2 * bevel, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 6 });
  add(frame, alu, mid, -DEPTH / 2 + bevel);
  for (const [k, side] of [1, -1].entries()) {
    const f = add(new THREE.PlaneGeometry(W - 2 * RIM + 0.002, H - 2 * RIM + 0.002), faceMats[k], mid, side * (DEPTH / 2 - 0.004));
    if (side < 0) f.rotation.y = Math.PI;
  }

  const api = { group, materials: [alu, brass, dark, ...faceMats], height: mid + H / 2 };
  api.set = (s, l = lang) => {
    lang = l;
    drawFace(faces[0], s, l);
    drawFace(faces[1], { ...s, arrow: fromBehind(s.arrow ?? 'right') }, l);
  };
  api.set(sign);
  return api;
}

// ---------- the wall panel ----------
const PANEL = { W: 0.72, SHORT: 0.88, LONG: 1.4, DEPTH: 0.022, GAP: 0.016 };
const COL = { X: [0.04, 0.375], W: 0.305, NUM: 0.088, NUM_Y: [0.355, 0.48], STRIP: 0.076, SEAM: 0.004, TOP: 0.026 }; // NUM_Y: down from the top edge
const LISTED = 4;            // works named per room; the rest are counted on a last strip
const PETROL = '#17303d', ACCENT = '#4fa9c9';
const RAISED = { bevelSize: 0.0012, bevelThickness: 0.0012, bevelSegments: 3, curveSegments: 10 };

/** a flat arrow with a square head, centred on the origin and `size` across at most, whichever way it points */
function arrowShape(size, arrow) {
  const t = size * 0.17, a = t / Math.SQRT2, L = size * 0.92, D = size - a / 2;
  // drawn pointing up and to the left from its corner, then turned
  const pts = [[0, 0], [L, 0], [L, -t], [t + a, -t], [D + a / 2, -D + a / 2], [D - a / 2, -D - a / 2], [t, -t - a], [t, -L], [0, -L]];
  const r = angleOf(arrow) - (3 * Math.PI) / 4, c = Math.cos(r), s = Math.sin(r);
  const turned = pts.reverse().map(([x, y]) => new THREE.Vector2(x * c - y * s, x * s + y * c)); // reversed: anticlockwise
  const box = new THREE.Box2().setFromPoints(turned), mid = box.getCenter(new THREE.Vector2()), { x: w, y: h } = box.getSize(new THREE.Vector2());
  return new THREE.Shape(turned.map((p) => p.sub(mid).multiplyScalar(size / Math.max(w, h))));
}

/** the raised digits of a number, `h` high, from x = 0 */
function numberShapes(number, h) {
  const shapes = [];
  let x = 0;
  for (const d of String(number)) {
    const [advance, path] = DIGITS[d], outline = new THREE.ShapePath();
    for (const [, k, args] of path.matchAll(/([MLQZ])([^MLQZ]*)/g)) {
      const n = args.trim() ? args.trim().split(/\s+/).map((v, i) => v * h + (i % 2 ? 0 : x)) : [];
      if (k === 'M') outline.moveTo(...n);
      else if (k === 'L') outline.lineTo(...n);
      else if (k === 'Q') outline.quadraticCurveTo(...n);
    }
    shapes.push(...outline.toShapes());
    x += advance * h;
  }
  return shapes;
}

// the panel's surface: rows of short punched slots, whose slant drifts across it like filings round a magnet
function drawSlots(W, H) {
  const px = 1500, colour = canvasTexture(W * px, H * px), relief = canvasTexture(W * px, H * px);
  relief.texture.colorSpace = THREE.NoColorSpace;
  const [c, r] = [colour.ctx, relief.ctx];
  c.fillStyle = PETROL; c.fillRect(0, 0, W * px, H * px);
  r.fillStyle = '#fff'; r.fillRect(0, 0, W * px, H * px);
  c.lineCap = r.lineCap = 'round';
  const line = (ctx, len, width, style, dy = 0) => { ctx.strokeStyle = style; ctx.lineWidth = width * px; ctx.beginPath(); ctx.moveTo((-len / 2) * px, dy * px); ctx.lineTo((len / 2) * px, dy * px); ctx.stroke(); };
  const step = 0.0285, row = 0.0235;
  for (let j = 0, y = row * 0.8; y < H - 0.008; j++, y += row) {
    for (let x = (j % 2 ? 0.75 : 0.45) * step; x < W - 0.008; x += step) {
      const a = 0.95 * Math.sin(x * 5.2 + y * 2.1) * Math.cos(y * 4.4 - x * 1.6);
      for (const ctx of [c, r]) { ctx.setTransform(1, 0, 0, 1, x * px, y * px); ctx.rotate(a); }
      line(c, 0.0135, 0.0036, '#2f5162', 0.0004); // the lit lower lip
      line(c, 0.0135, 0.003, '#050d12');
      line(r, 0.0135, 0.0034, '#000');
    }
  }
  return [colour.texture, relief.texture];
}

const STRIP_PX = 3400;
/** one strip's face: a work's title with its picture at the end, or (more) how many are not listed */
function drawStrip({ ctx, texture }, { work, more }, lang, image) {
  const { width: W, height: H } = ctx.canvas, pad = H * 0.17;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = more ? ACCENT : '#eef0f0';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = more ? '#0c2430' : '#1d2a31';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (more) {
    ctx.font = `600 ${H * 0.27}px ${SANS}`;
    ctx.fillText(WORDS.more[lang](more), pad, H * 0.52);
  } else {
    const pic = H * 0.95, max = W - pic - pad * 1.7, words = work.title[lang].split(/\s+/);
    ctx.font = `600 ${H * 0.25}px ${SANS}`;
    const lines = [''];
    for (const w of words) {
      const t = lines.at(-1) ? `${lines.at(-1)} ${w}` : w;
      if (lines.at(-1) && ctx.measureText(t).width > max) lines.push(w); else lines[lines.length - 1] = t;
    }
    if (lines.length > 2) { lines.length = 2; lines[1] += ' …'; }
    for (let i = 0; i < lines.length; i++) {
      while (ctx.measureText(lines[i]).width > max && lines[i].length > 2) lines[i] = `${lines[i].replace(/\s*…$/, '').slice(0, -1)}…`;
      ctx.fillText(lines[i], pad, lines.length === 1 ? H * 0.52 : H * (0.36 + 0.31 * i));
    }
    ctx.fillStyle = '#b9c0c2';
    ctx.fillRect(W - pic, 0, pic, H);
    if (image) { // cropped to fill
      const k = Math.max(pic / image.width, H / image.height), w = pic / k, h = H / k;
      ctx.drawImage(image, (image.width - w) / 2, (image.height - h) / 2, w, h, W - pic, 0, pic, H);
    }
  }
  texture.needsUpdate = true;
}

/**
 * The wall panel, its middle at the group's origin and the wall at z = 0. sign: { arrow, rooms }, rooms: one or two of
 * { number, works: [{ title, image: { preview } }] }, the nearer one first; it goes under the arrow, on the side
 * the arrow points to. onChange: a picture has arrived. Returns { group, materials, width, height, set(sign, lang) }.
 */
export function createWallSign(sign, lang = 'en', onChange = () => {}) {
  const { W, SHORT, LONG, DEPTH, GAP } = PANEL;
  const group = new THREE.Group(), slots = drawSlots(W, LONG), images = new Map();
  const sheet = new THREE.MeshStandardMaterial({ map: slots[0], bumpMap: slots[1], bumpScale: 2, roughness: 0.55, metalness: 0.15 });
  const edge = new THREE.MeshStandardMaterial({ color: 0x122630, roughness: 0.5, metalness: 0.15 });
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f5f4, roughness: 0.45 });
  const stripEdge = new THREE.MeshStandardMaterial({ color: 0xdfe2e2, roughness: 0.5 });
  for (const t of slots) { t.repeat.set(1 / W, 1 / LONG); t.offset.set(0.5, 0.5); } // an extruded shape's uv is its x, y in metres
  let content = [];

  const api = { group, materials: [sheet, edge, white, stripEdge], width: W, height: LONG };
  const mesh = (geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    content.push(m);
    return m;
  };
  const picture = (url) => {
    if (!images.has(url)) {
      images.set(url, null);
      new THREE.ImageLoader().load(url, (img) => { images.set(url, img); redraw(); onChange(); });
    }
    return images.get(url);
  };
  let strips = [];
  const redraw = () => { for (const s of strips) drawStrip(s.face, s.item, lang, s.item.work?.image ? picture(s.item.work.image.preview) : null); };

  api.set = (s, l = lang) => {
    lang = l;
    for (const m of content) { m.removeFromParent(); m.geometry.dispose(); }
    for (const { face, mat } of strips) { face.texture.dispose(); mat.dispose(); }
    content = []; strips = [];
    // the lower edge falls away from the side the arrow points to
    const flip = /right/.test(s.arrow), top = LONG / 2, k = flip ? -1 : 1;
    const corners = [[-W / 2, top], [-W / 2, top - SHORT], [W / 2, top - LONG], [W / 2, top]].map(([x, y]) => new THREE.Vector2(x * k, y));
    const front = GAP + DEPTH;
    mesh(new THREE.ExtrudeGeometry(new THREE.Shape(flip ? corners.reverse() : corners), { depth: DEPTH - 0.002, bevelSize: 0.001, bevelThickness: 0.001, bevelOffset: -0.001, bevelSegments: 2 }), [sheet, edge], 0, 0, GAP + 0.001);
    // two rails hold it off the wall
    for (const y of [top - 0.16, top - SHORT + 0.12]) mesh(new THREE.BoxGeometry(W * 0.7, 0.04, GAP), edge, 0, y, GAP / 2);

    const colX = (c) => (flip ? W - COL.X[c] - COL.W : COL.X[c]) - W / 2;
    const size = 0.235, raise = { ...RAISED, depth: 0.008 };
    const ax = flip ? W / 2 - COL.X[0] - size / 2 : colX(0) + size / 2;
    mesh(new THREE.ExtrudeGeometry(arrowShape(size, s.arrow), raise), white, ax, top - 0.045 - size / 2, front);
    s.rooms.slice(0, 2).forEach((room, c) => {
      const y0 = top - COL.NUM_Y[c];
      mesh(new THREE.ExtrudeGeometry(numberShapes(room.number, COL.NUM), raise), white, colX(c) - 0.004, y0 - COL.NUM / 2, front);
      const items = room.works.slice(0, LISTED).map((work) => ({ work }));
      if (room.works.length > LISTED) items.push({ more: room.works.length - LISTED });
      let y = y0 - COL.NUM / 2 - COL.TOP;
      for (const item of items) {
        const h = item.more ? COL.STRIP * 0.72 : COL.STRIP;
        const face = canvasTexture(Math.round(COL.W * STRIP_PX), Math.round(h * STRIP_PX));
        const mat = new THREE.MeshStandardMaterial({ map: face.texture, roughness: 0.6 });
        mesh(new RoundedBoxGeometry(COL.W, h, 0.007, 2, 0.0012), item.more ? edge : stripEdge, colX(c) + COL.W / 2, y - h / 2, front + 0.0035);
        const f = mesh(new THREE.PlaneGeometry(COL.W - 0.002, h - 0.002), mat, colX(c) + COL.W / 2, y - h / 2, front + 0.0072);
        f.castShadow = false;
        strips.push({ face, mat, item });
        y -= h + COL.SEAM;
      }
    });
    redraw();
  };
  api.set(sign);
  return api;
}
