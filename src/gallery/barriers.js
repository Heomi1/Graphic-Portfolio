// The low barriers in front of the works whose info doc asks for one (`barrier: yes`). All of a room's barriers are two meshes, the steel and the shadows on the floor, without any texture of their own.
// Clicks pass through them: they are neither among the things that can be clicked nor among the walls that stop a click.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BASE_R, CORD_Y, OUT, POST_H, barrierModel, postsAt, steel } from './barrier-model.js';

const BESIDE = 0.12; // the end posts stand this far outside the frame, short of the label…
const NARROWEST = 1; // …but a small work's barrier is this wide

const widthFor = ({ frame }) => Math.max(frame.outerW + 2 * BESIDE, NARROWEST);

// a soft dark patch on the floor along the line from a to b (x, z), fading out over r on every side
function patch(a, b, r, dark) {
  const d = b.clone().sub(a), len = d.length();
  const u = len > 1e-6 ? d.divideScalar(len) : new THREE.Vector2(1, 0), v = new THREE.Vector2(-u.y, u.x);
  const pos = [], at = [];
  for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const p = (s < 0 ? a : b).clone().addScaledVector(u, s * r).addScaledVector(v, t * r);
    pos.push(p.x, 0.002, p.y);
    at.push(s < 0 ? -r : len + r, t * r, len, r);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('at', new THREE.Float32BufferAttribute(at, 4)); // along the line, across it, the line's length, r
  g.setAttribute('dark', new THREE.Float32BufferAttribute([dark, dark, dark, dark], 1));
  g.setIndex([0, 2, 1, 0, 3, 2]);
  return g;
}

const shadowMaterial = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true, toneMapped: false,
  polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
  vertexShader: `attribute vec4 at; attribute float dark; varying vec4 vAt; varying float vDark;
void main() { vAt = at; vDark = dark; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
  fragmentShader: `varying vec4 vAt; varying float vDark;
void main() {
  float d = length( vec2( vAt.x - clamp( vAt.x, 0.0, vAt.z ), vAt.y ) ) / vAt.w;
  gl_FragColor = vec4( vec3( 1.0 - vDark * ( 1.0 - smoothstep( 0.0, 1.0, d ) ) ), 1.0 );
}`,
});

// the shadows a work's spotlight, `lamp.z` out from the wall and `lamp.y` up, makes its barrier throw
function shadows(w, lamp) {
  const thrown = (x, y) => { const t = lamp.y / (lamp.y - y); return new THREE.Vector2(x * t, lamp.z + (OUT - lamp.z) * t); };
  const xs = postsAt(widthFor(w)), out = [patch(thrown(xs[0], CORD_Y), thrown(xs.at(-1), CORD_Y), 0.016, 0.2)];
  for (const x of xs) {
    const foot = new THREE.Vector2(x, OUT);
    out.push(patch(foot, foot, BASE_R * 1.35, 0.75), patch(foot, thrown(x, POST_H), 0.02, 0.3));
  }
  return mergeGeometries(out);
}

/**
 * Adds the barriers of one room to `group`, the room's own. works: gallery entries (data, wall, px, frame); lamp: where
 * the works' spotlights hang, or null for a room whose lamps throw real shadows. Returns the steel, or null if no work has a barrier.
 */
export function addBarriers(group, works, lamp, material = steel()) {
  const mine = works.filter((w) => w.data.barrier);
  if (!mine.length) return null;
  const put = (make, m) => {
    const mesh = new THREE.Mesh(mergeGeometries(mine.map((w) => make(w).translate(w.px, 0, 0).applyMatrix4(w.wall.group.matrix))), m);
    group.add(mesh);
    return mesh;
  };
  if (lamp) put((w) => shadows(w, lamp), shadowMaterial());
  return put((w) => barrierModel(widthFor(w)), material);
}
