// The 3D model of a museum barrier: turned metal posts on round bases, a fine taut cord through their caps, and small
// eyes that hold the cord's ends on the wall; if wanted, a low platform under it all. In metres, for a wall in the
// plane z = 0 with the visitor on its +z side, x along it, the floor at y = 0.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const OUT = 0.5;       // from the wall to the posts
export const CORD_Y = 0.437;  // the cord's height
export const POST_H = 0.45;
export const BASE_R = 0.085;
export const PLATFORM = { h: 0.1, out: 0.64, beside: 0.16 };
const CORD_R = 0.0022;
const APART = 1.5;            // at most, between two posts

// the post's outline, turned round its axis: radius, height
const POST = [
  [0, 0], [BASE_R, 0], [BASE_R, 0.006], [BASE_R - 0.003, 0.009], [0.015, 0.0115], [0.015, 0.021], [0.013, 0.023], [0.008, 0.023],
  [0.008, 0.423], [0.0102, 0.4245], [0.0102, 0.448], [0.0085, POST_H], [0, POST_H],
];

// each stretch of the outline by itself, so that the edges between them stay crisp
export function postGeometry(sides = 32) {
  const rings = POST.slice(1).map((p, i) => new THREE.LatheGeometry([new THREE.Vector2(...POST[i]), new THREE.Vector2(...p)], sides));
  return mergeGeometries(rings);
}

function cordGeometry(a, b) {
  const d = b.clone().sub(a), g = new THREE.CylinderGeometry(CORD_R, CORD_R, d.length(), 6, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return g.translate(...a.clone().add(b).multiplyScalar(0.5).toArray());
}

// a small rose on the wall with an eye for the cord
function eyeGeometry() {
  const rose = new THREE.CylinderGeometry(0.0105, 0.012, 0.005, 24).rotateX(Math.PI / 2).translate(0, 0, 0.0025);
  const stem = new THREE.CylinderGeometry(0.003, 0.003, 0.008, 10).rotateX(Math.PI / 2).translate(0, 0, 0.009);
  return mergeGeometries([rose, stem, new THREE.TorusGeometry(0.006, 0.0018, 8, 20).rotateY(Math.PI / 2).translate(0, 0, 0.0185)]);
}

/** where the posts of a barrier `width` wide stand, round its middle */
export function postsAt(width) {
  const n = Math.max(1, Math.ceil(width / APART - 1e-6));
  return Array.from({ length: n + 1 }, (_, i) => -width / 2 + (width * i) / n);
}

/** the cord's course: from the wall round the posts and back to the wall, or only from post to post. [x, z] each */
export function cordCourse(xs, toWall) {
  const line = xs.map((x) => [x, OUT]);
  return toWall ? [[xs[0], 0.0185], ...line, [xs.at(-1), 0.0185]] : line;
}

/** a barrier `width` wide, its middle at x = 0. Returns { metal, cord, platform }, platform: null without one */
export function barrierModel({ width, toWall = true, platform = false }) {
  const xs = postsAt(width), up = platform ? PLATFORM.h : 0;
  const metal = xs.map((x) => postGeometry().translate(x, up, OUT));
  if (toWall) for (const x of [xs[0], xs.at(-1)]) metal.push(eyeGeometry().translate(x, up + CORD_Y, 0));
  const at = cordCourse(xs, toWall).map(([x, z]) => new THREE.Vector3(x, up + CORD_Y, z));
  const cord = at.slice(1).map((p, i) => cordGeometry(at[i], p));
  return {
    metal: mergeGeometries(metal), cord: mergeGeometries(cord),
    platform: platform ? new THREE.BoxGeometry(width + 2 * PLATFORM.beside, PLATFORM.h, PLATFORM.out).translate(0, PLATFORM.h / 2, PLATFORM.out / 2) : null,
  };
}
