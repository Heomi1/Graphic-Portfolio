// The direction signs: framed signs on stands, modelled in code. In every room one stands by the far wall, which the
// visitor faces on coming in, and one beside each doorway. Lengths in metres.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DOOR_W } from './plan.js';

const SANS = 'Manrope, "Helvetica Neue", Arial, sans-serif';
const WORDS = { next: { en: 'Next room', uk: 'Наступна зала' }, back: { en: 'Previous room', uk: 'Попередня зала' }, entrance: { en: 'Entrance', uk: 'Вхід' } };
const ANGLES = { right: 0, left: Math.PI, behind: -Math.PI / 2 }; // the arrows, anticlockwise from "right"
const STEEL = { color: 0xc9c6c0, metalness: 1, roughness: 0.34 };  // as the barriers in front of the works
const PAPER = '#c3c5c8', INK = '#2b2a2b';

// the sign: W wide, each line ROW high (one alone ONE); its bottom edge LOW above the floor for one line, LOW2 for two
const W = 0.6, ONE = 0.29, ROW = 0.25, LOW = 1.045, LOW2 = 0.86, DEPTH = 0.024, RIM = 0.011, POLE_R = 0.0135, BASE_R = 0.155;
const FACE_PX = 1500; // pixels per metre

// ---------- the model ----------
function roundRect(shape, x, y, w, h, r) {
  return shape.moveTo(x + r, y).lineTo(x + w - r, y).absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false)
    .lineTo(x + w, y + h - r).absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false)
    .lineTo(x + r, y + h).absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false)
    .lineTo(x, y + r).absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
}
const turned = (pts, n) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), n);
const corner = (r0, y0, r, n = 5) => Array.from({ length: n + 1 }, (_, i) => [r0 + Math.cos((i / n) * Math.PI / 2) * r, y0 + Math.sin((i / n) * Math.PI / 2) * r]);
const merged = (list) => mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)));

// the metal parts of a stand whose sign is H high with its lower edge at `low`
function standGeometry(H, low) {
  const y = low - 0.025, mid = low + H / 2, bevel = 0.0025;
  // a weighted disc with a rounded edge and a boss for the pole; the pole
  const base = turned([[0, 0.003], [BASE_R - 0.004, 0.003], ...corner(BASE_R - 0.005, 0.01, 0.005), [0.03, 0.019], [0.024, 0.021], [0.022, 0.034], ...corner(0.02, 0.036, 0.002), [POLE_R, 0.038]], 72);
  const pole = new THREE.CylinderGeometry(POLE_R, POLE_R, y - 0.03, 32, 1, true).translate(0, 0.03 + (y - 0.03) / 2, 0);
  // the frame, closed at the back
  const shape = roundRect(new THREE.Shape(), -W / 2 + bevel, -H / 2 + bevel, W - 2 * bevel, H - 2 * bevel, 0.005);
  shape.holes.push(roundRect(new THREE.Path(), -W / 2 + RIM - bevel, -H / 2 + RIM - bevel, W - 2 * (RIM - bevel), H - 2 * (RIM - bevel), 0.002));
  const frame = new THREE.ExtrudeGeometry(shape, { depth: DEPTH - 2 * bevel, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 4 }).translate(0, mid, -DEPTH / 2 + bevel);
  const back = new THREE.PlaneGeometry(W - RIM, H - RIM).rotateY(Math.PI).translate(0, mid, -DEPTH / 2 + 0.004);

  // the brass fitting between pole and sign: a cap, a knurled nut and a neck
  const cap = turned([[POLE_R, y - 0.012], [0.0155, y - 0.012], ...corner(0.0145, y + 0.001, 0.0015), [0.0095, y + 0.003], [0.0095, y + 0.006]], 32);
  const knurl = new THREE.CylinderGeometry(0.0165, 0.0165, 0.011, 96, 1), p = knurl.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z);
    if (r < 1e-6) continue;
    const k = 1 + (Math.round((Math.atan2(z, x) / (2 * Math.PI)) * 96) % 2 ? 0.0007 : -0.0004) / r;
    p.setX(i, x * k); p.setZ(i, z * k);
  }
  knurl.computeVertexNormals();
  const neck = turned([[0.0095, y + 0.016], [0.0095, y + 0.02], [0.013, y + 0.022], [0.013, y + 0.026], [0, y + 0.026]], 32);
  return { steel: merged([base, pole, frame, back]), brass: merged([cap, knurl.translate(0, y + 0.0115, 0), neck]) };
}

// ---------- the printed face ----------
// one line of the sign, `h` high from `top`: the words, the room's number (a door for the entrance) and the arrow
function drawLine(ctx, { kind, number, arrow }, lang, top, h) {
  const w = ctx.canvas.width, left = w * 0.075;
  ctx.setTransform(1, 0, 0, 1, 0, top);
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const words = WORDS[kind][lang], font = (px) => `600 ${px}px ${SANS}`;
  ctx.font = font(h * 0.17);
  const wide = ctx.measureText(words).width, most = w * 0.56;
  if (wide > most) ctx.font = font(h * 0.17 * most / wide);
  ctx.fillText(words, left, h * 0.25);
  if (kind === 'entrance') {
    const dw = h * 0.3, dh = h * 0.5, x = left + h * 0.04, y = h * 0.38, t = h * 0.035;
    ctx.fillRect(x - t, y - t, dw + 2 * t, dh + t);
    ctx.fillStyle = PAPER;
    ctx.fillRect(x, y, dw, dh);
    ctx.fillStyle = INK; // the open leaf
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + dw * 0.62, y + dh * 0.1); ctx.lineTo(x + dw * 0.62, y + dh * 1.1); ctx.lineTo(x, y + dh);
    ctx.fill();
    ctx.fillStyle = PAPER;
    ctx.beginPath(); ctx.arc(x + dw * 0.47, y + dh * 0.6, h * 0.014, 0, 7); ctx.fill();
    ctx.fillStyle = INK;
  } else {
    ctx.font = font(h * 0.78);
    ctx.fillText(number, left - h * 0.03, h * 0.9);
  }
  // the arrow: a shaft and a head cut off square to it
  ctx.translate(w * 0.79, h * 0.54);
  ctx.rotate(-ANGLES[arrow]);
  const u = h * 0.3, t = h * 0.085, k = t * 1.42, e = u * 0.06;
  ctx.fillRect(-u, -t / 2, 2 * u - t, t);
  ctx.beginPath();
  for (const s of [1, -1]) { ctx.moveTo(u, 0); ctx.lineTo(e, s * (u - e)); ctx.lineTo(e - k, s * (u - e)); ctx.lineTo(u - k, 0); ctx.closePath(); }
  ctx.fill();
}

const shapes = new Map(); // the metal, shared by all stands of one height
/**
 * A stand with a sign of one or two lines, on the floor at its group's origin and facing +z. lines: { kind, number, arrow },
 * kind: next, back or entrance; materials: { steel, brass }. Returns { group, face, panes, redraw(lang) }: the face's
 * material, and for each line an unseen pane over it that can be clicked.
 */
function createStand(lines, materials, lang) {
  const n = lines.length, H = n > 1 ? n * ROW : ONE, low = n > 1 ? LOW2 : LOW;
  if (!shapes.has(n)) shapes.set(n, standGeometry(H, low));
  const group = new THREE.Group();
  for (const [name, geometry] of Object.entries(shapes.get(n))) {
    const m = new THREE.Mesh(geometry, materials[name]);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  }
  const w = W - 2 * RIM + 0.002, h = H - 2 * RIM + 0.002;
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(w * FACE_PX), height: Math.round(h * FACE_PX) });
  const ctx = canvas.getContext('2d'), map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const face = new THREE.MeshStandardMaterial({ map, roughness: 0.42 });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(w, h), face);
  plate.position.set(0, low + H / 2, DEPTH / 2 - 0.004);
  plate.receiveShadow = true;
  group.add(plate);
  const panes = lines.map((_, i) => {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(W, H / n), new THREE.MeshBasicMaterial());
    pane.position.set(0, low + H - (H / n) * (i + 0.5), DEPTH / 2 + 0.005);
    pane.visible = false; // never drawn; rays still find it
    group.add(pane);
    return pane;
  });
  const redraw = (l) => {
    const { width, height } = canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, width, height);
    lines.forEach((line, i) => drawLine(ctx, line, l, (height / n) * i, height / n));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = 'rgba(43,42,43,0.45)';
    for (let i = 1; i < n; i++) ctx.fillRect(width * 0.075, (height / n) * i - 1, width * 0.85, 3);
    map.needsUpdate = true;
  };
  redraw(lang);
  return { group, face, panes, redraw };
}

// a soft dark patch on the floor round the base
function footShadow() {
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
    vertexShader: 'varying vec2 vAt; void main() { vAt = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: 'varying vec2 vAt; void main() { gl_FragColor = vec4( vec3( 1.0 - 0.62 * ( 1.0 - smoothstep( 0.62, 1.0, length( vAt ) ) ) ), 1.0 ); }',
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(BASE_R * 2.9, BASE_R * 2.9).rotateX(-Math.PI / 2), m);
  mesh.position.y = 0.002;
  return mesh;
}

// ---------- where they stand ----------
const OUT = 0.5;             // from the wall
const APART = 0.08;          // bare wall seen between a sign and what hangs beside it (room for a barrier's end post)
const IN_VIEW = Math.tan(THREE.MathUtils.degToRad(39)); // the far wall's sign stays inside the view on coming in
const MAIN_WALL = 1;

// Works and doorways on a wall, as [from, to] along it from its middle.
const hung = (wall) => wall.works.map((w) => [w.cx - w.contentW / 2 - wall.length / 2, w.cx + w.contentW / 2 - wall.length / 2]);
// How far a sign at x would hide what hangs on the wall, seen from the middle of the room or straight on: 0 is not at all.
function hidden(x, S, taken) {
  const k = (S / 2) / (S / 2 - OUT), l = x - W / 2, r = x + W / 2;
  const a = Math.min(l, l * k) - APART, b = Math.max(r, r * k) + APART;
  return Math.max(0, ...taken.map(([from, to]) => Math.min(b, to) - Math.max(a, from)));
}
// the best of some places, the first ones preferred
const clearest = (places, S, taken) => places.map((x) => ({ x, hides: hidden(x, S, taken) })).reduce((a, b) => (b.hides < a.hides - 1e-6 ? b : a)).x;
const range = (from, to, step) => Array.from({ length: Math.max(1, Math.floor((to - from) / step + 1e-6) + 1) }, (_, i) => from + i * step);

/**
 * The signs of one room. space: the gallery's room, its works hung. Returns
 * [{ wall, x, turn, lines }]: x along the wall from its middle, turn: how far the sign is turned to the visitor.
 */
export function planSigns({ index, S, exitWall, last, walls }) {
  const next = last ? null : { kind: 'next', number: index + 2, to: 1 };
  const back = index ? { kind: 'back', number: index, to: -1 } : { kind: 'entrance', to: -1 };
  // beside a doorway, its arrow pointing to it: to the right of it if nothing hangs there
  const atDoor = (wall, line) => {
    const taken = hung(walls[wall]), near = DOOR_W / 2 + 0.07 + 0.08 + W / 2, places = range(near, near + 0.4, 0.05);
    const x = clearest([...places, ...places.map((p) => -p)], S, taken);
    return { wall, x, turn: 0, lines: [{ ...line, arrow: x > 0 ? 'left' : 'right' }] };
  };
  const signs = [atDoor(3, back)];
  if (next) signs.push(atDoor(exitWall, next));
  // by the far wall, towards the exit's side. The way in is behind you
  if (exitWall !== MAIN_WALL) {
    const side = exitWall === 0 ? -1 : 1, most = (S / 2 - OUT) * IN_VIEW - W / 2, places = range(0, most, 0.05).reverse();
    const x = clearest([...places.map((p) => p * side), ...places.map((p) => -p * side)], S, hung(walls[MAIN_WALL]));
    const lines = [{ ...back, arrow: 'behind' }];
    if (next) lines.unshift({ ...next, arrow: exitWall === 0 ? 'left' : 'right' });
    signs.push({ wall: MAIN_WALL, x, turn: -Math.atan(x / (S / 2 - OUT)) * 0.6, lines });
  }
  return signs;
}

/**
 * Puts up the signs of one room. Returns { lit, panes, redraw(lang) }: lit: [{ materials, wall, x, y, z, size }], for the
 * room to light, x, y, z being the sign's middle on its wall; panes: [{ pane, to }], the clickable lines, to: 1 leads on, -1 back.
 */
export function addSigns(space, lang) {
  const stands = planSigns(space).map(({ wall, x, turn, lines }) => {
    const steel = new THREE.MeshStandardMaterial(STEEL), brass = new THREE.MeshStandardMaterial({ color: 0xb98f4e, metalness: 1, roughness: 0.28 });
    const stand = createStand(lines, { steel, brass }, lang), w = space.walls[wall];
    stand.group.position.set(w.length / 2 + x, 0, OUT);
    stand.group.rotation.y = turn;
    stand.group.add(footShadow());
    w.group.add(stand.group);
    return { ...stand, lines, lit: { materials: [steel, brass, stand.face], wall: w, x: w.length / 2 + x, y: stand.panes.reduce((s, p) => s + p.position.y, 0) / lines.length, z: OUT, size: W } };
  });
  return {
    lit: stands.map((s) => s.lit),
    panes: stands.flatMap((s) => s.panes.map((pane, i) => ({ pane, to: s.lines[i].to }))),
    redraw: (l) => stands.forEach((s) => s.redraw(l)),
  };
}
