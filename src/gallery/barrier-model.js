// The 3D model of a museum barrier: a free-standing line of turned steel posts on round bases, with a fine taut cord
// through their caps. In metres, for a wall in the plane z = 0 with the visitor on its +z side, x along it, the floor at y = 0.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const OUT = 0.5;       // from the wall to the posts
export const CORD_Y = 0.437;  // the cord's height
export const POST_H = 0.45;
export const BASE_R = 0.085;
const CORD_R = 0.0022;
const APART = 1.5;            // at most, between two posts
const STEEL = 0xc9c6c0, CORD = 0x6f6b66;

// the post's outline, turned round its axis: radius, height
const POST = [
  [0, 0], [BASE_R, 0], [BASE_R, 0.006], [BASE_R - 0.003, 0.009], [0.015, 0.0115], [0.015, 0.021], [0.013, 0.023], [0.008, 0.023],
  [0.008, 0.423], [0.0102, 0.4245], [0.0102, 0.448], [0.0085, POST_H], [0, POST_H],
];

const paint = (geometry, colour) => {
  const { r, g, b } = new THREE.Color(colour), n = geometry.attributes.position.count;
  return geometry.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [r, g, b]).flat(), 3));
};

// each stretch of the outline by itself, so that the edges between them stay crisp
function postGeometry(sides = 32) {
  const rings = POST.slice(1).map((p, i) => new THREE.LatheGeometry([new THREE.Vector2(...POST[i]), new THREE.Vector2(...p)], sides));
  return mergeGeometries(rings);
}

/** where the posts of a barrier `width` wide stand, round its middle */
export function postsAt(width) {
  const n = Math.max(1, Math.ceil(width / APART - 1e-6));
  return Array.from({ length: n + 1 }, (_, i) => -width / 2 + (width * i) / n);
}

/** a barrier `width` wide, its middle at x = 0: one geometry, painted in its vertex colours (see steel()) */
export function barrierModel(width) {
  const posts = postsAt(width).map((x) => paint(postGeometry().translate(x, 0, OUT), STEEL));
  const cord = new THREE.CylinderGeometry(CORD_R, CORD_R, width, 6, 1, true).rotateZ(Math.PI / 2).translate(0, CORD_Y, OUT);
  return mergeGeometries([...posts, paint(cord, CORD)]);
}

/** the brushed steel it is made of */
export const steel = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 1 });
