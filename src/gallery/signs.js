// The direction signs: framed signs on stands, modelled in code, that show the way to the next room. Every room but the
// last has one: by the far wall, which the visitor faces on coming in, or beside the door on, in turn. Lengths in metres.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DOOR_W } from './plan.js';

const SANS = 'Manrope, "Helvetica Neue", Arial, sans-serif';
const WORDS = { en: 'Next room', uk: 'Наступна зала' };
const STEEL = { color: 0xc9c6c0, metalness: 1, roughness: 0.34 };  // as the barriers in front of the works
const PAPER = '#c3c5c8', INK = '#2b2a2b';

// the sign: W by H, its bottom edge LOW above the floor
const W = 0.6, H = 0.29, LOW = 1.045, DEPTH = 0.024, RIM = 0.011, POLE_R = 0.0135, BASE_R = 0.155;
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

// the metal parts of a stand
function standGeometry() {
  const y = LOW - 0.025, mid = LOW + H / 2, bevel = 0.0025;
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
// the words, the room's number and the arrow, which points right or left
function drawFace(ctx, { number, arrow }, lang) {
  const { width: w, height: h } = ctx.canvas, left = w * 0.075, words = WORDS[lang], font = (px) => `600 ${px}px ${SANS}`;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = INK;
  ctx.font = font(h * 0.17);
  const wide = ctx.measureText(words).width, most = w * 0.56;
  if (wide > most) ctx.font = font(h * 0.17 * most / wide);
  ctx.fillText(words, left, h * 0.25);
  ctx.font = font(h * 0.78);
  ctx.fillText(number, left - h * 0.03, h * 0.9);
  // the arrow: a shaft and a head cut off square to it
  ctx.translate(w * 0.79, h * 0.54);
  if (arrow === 'left') ctx.scale(-1, 1);
  const u = h * 0.3, t = h * 0.085, k = t * 1.42, e = u * 0.06;
  ctx.fillRect(-u, -t / 2, 2 * u - t, t);
  ctx.beginPath();
  for (const s of [1, -1]) { ctx.moveTo(u, 0); ctx.lineTo(e, s * (u - e)); ctx.lineTo(e - k, s * (u - e)); ctx.lineTo(u - k, 0); ctx.closePath(); }
  ctx.fill();
}

let metal = null; // the metal parts' shapes, shared by all stands
/**
 * A stand with its sign, on the floor at its group's origin and facing +z. sign: { number, arrow }. Returns
 * { group, materials, pane, redraw(lang) }: pane, an unseen plane over the sign that can be clicked.
 */
function createStand(sign, lang) {
  metal ??= standGeometry();
  const steel = new THREE.MeshStandardMaterial(STEEL), brass = new THREE.MeshStandardMaterial({ color: 0xb98f4e, metalness: 1, roughness: 0.28 });
  const group = new THREE.Group();
  for (const [geometry, material] of [[metal.steel, steel], [metal.brass, brass]]) {
    const m = new THREE.Mesh(geometry, material);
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
  plate.position.set(0, LOW + H / 2, DEPTH / 2 - 0.004);
  plate.receiveShadow = true;
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial());
  pane.position.set(0, LOW + H / 2, DEPTH / 2 + 0.005);
  pane.visible = false; // never drawn; rays still find it
  group.add(plate, pane, footShadow());
  const redraw = (l) => { drawFace(ctx, sign, l); map.needsUpdate = true; };
  redraw(lang);
  return { group, materials: [steel, brass, face], pane, redraw };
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
const clearest = (places, S, taken) => places.map((x) => ({ x, hides: hidden(x, S, taken) })).reduce((a, b) => (b.hides < a.hides - 1e-6 ? b : a));
const range = (from, to, step) => Array.from({ length: Math.max(1, Math.floor((to - from) / step + 1e-6) + 1) }, (_, i) => from + i * step);

/**
 * Where a room's sign stands; null for the last room. space: the gallery's room, its works hung. Returns
 * { wall, x, turn, number, arrow }: x along the wall from its middle, turn: how far the sign is turned to the visitor.
 */
export function planSign({ index, S, exitWall, last, walls }) {
  if (last) return null;
  const number = index + 2, spots = [];
  // beside the door on: to the right of it if nothing hangs there
  const near = DOOR_W / 2 + 0.07 + 0.08 + W / 2, beside = range(near, near + 0.4, 0.05);
  const d = clearest([...beside, ...beside.map((p) => -p)], S, hung(walls[exitWall]));
  spots.push({ wall: exitWall, ...d, turn: 0, number, arrow: d.x > 0 ? 'left' : 'right' });
  // by the far wall, towards the door's side
  if (exitWall !== MAIN_WALL) {
    const side = exitWall === 0 ? -1 : 1, most = (S / 2 - OUT) * IN_VIEW - W / 2, places = range(0, most, 0.05).reverse();
    const f = clearest([...places.map((p) => p * side), ...places.map((p) => -p * side)], S, hung(walls[MAIN_WALL]));
    spots.push({ wall: MAIN_WALL, ...f, turn: -Math.atan(f.x / (S / 2 - OUT)) * 0.6, number, arrow: side < 0 ? 'left' : 'right' });
  }
  // rooms 1, 3, 5 … have it by the far wall, the others at the door, unless it would hide a work there and not in the other place
  if (index % 2 === 0) spots.reverse();
  return spots.find((s) => !s.hides) ?? spots[0];
}

/**
 * Puts up a room's sign. Returns null for the last room, or { lit, pane, redraw(lang) }: lit: { materials, wall, x, y, z, size },
 * for the room to light, x, y, z being the sign's middle on its wall; pane: the sign's clickable plane.
 */
export function addSign(space, lang) {
  const plan = planSign(space);
  if (!plan) return null;
  const { materials, group, pane, redraw } = createStand(plan, lang), wall = space.walls[plan.wall], x = wall.length / 2 + plan.x;
  group.position.set(x, 0, OUT);
  group.rotation.y = plan.turn;
  wall.group.add(group);
  return { lit: { materials, wall, x, y: LOW + H / 2, z: OUT, size: W }, pane, redraw };
}
