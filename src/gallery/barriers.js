// The low barriers in front of the works: thin steel posts on round bases, joined by a fine cord. All of a room's
// barriers are two meshes (steel, and the shadows they throw on the floor) without any texture of their own.
// Clicks pass through them: they are neither among the things that can be clicked nor among the walls that stop a click.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lightRoom } from './museum-light.js';

const OUT = 0.5;            // from the wall to the cord
const POST = { h: 0.45, r: 0.008, base: 0.085, baseH: 0.009 };
const CORD = { r: 0.003, y: 0.435 };
const BESIDE = 0.12;        // the end posts stand this far outside the frame: the label stays clear of the cord…
const NARROWEST = 1;        // …and a small work still gets a barrier this wide
const APART = 1.5;          // at most, between two posts
const PLINTH = { h: 0.1, out: 0.64, beside: 0.16 };

/** where a work's posts stand: x along its wall */
export function postsFor({ px, frame }) {
  const w = Math.max(frame.outerW + 2 * BESIDE, NARROWEST), n = Math.ceil(w / APART);
  return Array.from({ length: n + 1 }, (_, i) => px - w / 2 + (w * i) / n);
}

const rod = (a, b, r, sides) => {
  const d = b.clone().sub(a), g = new THREE.CylinderGeometry(r, r, d.length(), sides, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return g.translate(...a.clone().add(b).multiplyScalar(0.5).toArray());
};

// a soft dark patch on the floor from a to b (x, z), r wide either side; uv runs from -1 to 1, past the ends
function patch(a, b, r, y, dark) {
  const d = b.clone().sub(a), len = d.length();
  const u = len > 1e-6 ? d.divideScalar(len) : new THREE.Vector2(1, 0), v = new THREE.Vector2(-u.y, u.x);
  const pos = [], at = [];
  for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const p = (s < 0 ? a : b).clone().addScaledVector(u, s * r).addScaledVector(v, t * r);
    pos.push(p.x, y, p.y);
    at.push(s < 0 ? -r : len + r, t * r, len, r);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('at', new THREE.Float32BufferAttribute(at, 4));
  g.setAttribute('dark', new THREE.Float32BufferAttribute([dark, dark, dark, dark], 1));
  g.setIndex([0, 2, 1, 0, 3, 2]);
  return g;
}
const shadowMaterial = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true, toneMapped: false, side: THREE.DoubleSide,
  polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
  vertexShader: `attribute vec4 at; attribute float dark; varying vec4 vAt; varying float vDark;
void main() { vAt = at; vDark = dark; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
  fragmentShader: `varying vec4 vAt; varying float vDark;
void main() {
  float d = length( vec2( vAt.x - clamp( vAt.x, 0.0, vAt.z ), vAt.y ) ) / vAt.w;
  float k = 1.0 - smoothstep( 0.0, 1.0, d );
  gl_FragColor = vec4( vec3( 1.0 - vDark * k ), 1.0 );
}`,
});

/**
 * Adds the barriers of one baked room. works: gallery entries (wall, px, cy, frame); room: BakedRooms' own;
 * lampAt: how far out and how high the works' spotlights hang.
 */
export function addBarriers(room, works, lampAt, style = 'wall') {
  if (!works.length) return;
  const steel = [], shade = [], plinths = [];
  for (const w of works) {
    const xs = postsFor(w), y0 = style === 'plinth' ? PLINTH.h : 0, add = (list, g) => list.push(g.applyMatrix4(w.wall.group.matrix));
    // where the work's spotlight throws the shadow of a point on the floor
    const thrown = (x, y, z) => { const t = lampAt.y / (lampAt.y - y); return new THREE.Vector2(w.px + (x - w.px) * t, Math.max(lampAt.z + (z - lampAt.z) * t, 0.03)); };
    const V = (x, y, z) => new THREE.Vector3(x, y0 + y, z), top = CORD.y;
    for (const x of xs) {
      add(steel, rod(V(x, 0, OUT), V(x, POST.h, OUT), POST.r, 14));
      add(steel, new THREE.SphereGeometry(POST.r, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(x, y0 + POST.h, OUT));
      add(steel, new THREE.CylinderGeometry(POST.base - 0.003, POST.base, POST.baseH, 36).translate(x, y0 + POST.baseH / 2, OUT));
      const foot = new THREE.Vector2(x, OUT);
      add(shade, patch(foot, foot, POST.base * 1.35, y0 + 0.002, 0.75));
      add(shade, patch(foot, thrown(x, POST.h, OUT), 0.02, y0 + 0.002, 0.3));
    }
    const line = xs.map((x) => [x, OUT]);
    if (style !== 'open') { line.unshift([xs[0], 0]); line.push([xs.at(-1), 0]); }
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      add(steel, rod(V(a[0], top, a[1]), V(b[0], top, b[1]), CORD.r, 6));
      add(shade, patch(thrown(a[0], top, a[1]), thrown(b[0], top, b[1]), 0.016, y0 + 0.002, 0.2));
    }
    if (style !== 'open') for (const x of [xs[0], xs.at(-1)]) add(steel, new THREE.CylinderGeometry(0.011, 0.011, 0.014, 16).rotateX(Math.PI / 2).translate(x, y0 + top, 0.007));
    if (style === 'plinth') {
      const a = xs[0] - PLINTH.beside, b = xs.at(-1) + PLINTH.beside;
      add(plinths, new THREE.BoxGeometry(b - a, PLINTH.h, PLINTH.out).translate((a + b) / 2, PLINTH.h / 2, PLINTH.out / 2));
      add(shade, patch(new THREE.Vector2(a, PLINTH.out), new THREE.Vector2(b, PLINTH.out), 0.05, 0.002, 0.55));
      for (const x of [a, b]) add(shade, patch(new THREE.Vector2(x, 0), new THREE.Vector2(x, PLINTH.out), 0.05, 0.002, 0.55));
    }
  }
  const metal = lightRoom(new THREE.MeshStandardMaterial({ color: 0x8c8780, roughness: 0.34, metalness: 1 }), { ...room.light, reflect: true });
  const put = (list, material) => { const m = new THREE.Mesh(mergeGeometries(list), material); room.space.group.add(m); return m; };
  put(steel, metal);
  put(shade, shadowMaterial());
  room.mirrors.push(metal);
  if (plinths.length) {
    const white = lightRoom(new THREE.MeshStandardMaterial({ color: 0xeeeae2, roughness: 0.7, lightMap: room.lightMap, lightMapIntensity: Math.PI }), room.light);
    floorUV1(put(plinths, white), room.floorMesh);
  }
}

// lit as the floor below it is
function floorUV1(mesh, floor) {
  mesh.updateWorldMatrix(true, false);
  const p = mesh.geometry.attributes.position, uv = new Float32Array(p.count * 2), v = new THREE.Vector3(), ray = new THREE.Raycaster();
  for (let i = 0; i < p.count; i++) {
    ray.set(v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).setY(1), new THREE.Vector3(0, -1, 0));
    const h = ray.intersectObject(floor)[0];
    if (h?.uv1) uv.set([h.uv1.x, h.uv1.y], i * 2);
  }
  mesh.geometry.setAttribute('uv1', new THREE.BufferAttribute(uv, 2));
}
