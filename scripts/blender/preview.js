// Baked room preview: the Blender-baked shell (lightmap on UV1) with the site's own surface textures,
// the works as simple framed pictures, and one real-time spotlight per work, as the site would have.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { makePlaster, makeHerringbone } from '../../src/gallery/textures.js';

const q = new URLSearchParams(location.search);
const base = '/assets/baked/room1/';
const GLB = q.get('glb') || base + 'shell.glb';
const LM = q.get('lm') || base + 'lightmap.exr';
const LAYOUT = q.get('layout') || '/scripts/blender/layout-room1.json';
const VIEW = q.get('view') || 'overview';
const SPOT_CD = Number(q.get('spot') || 40);
const LMI = Number(q.get('lmi') || Math.PI); // three divides diffuse light by π; Cycles' bake does not
const ROOM_H = 4.6;
const TRACK_OFF = 1.7;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping; // the same curve as Blender's Khronos PBR Neutral
renderer.toneMappingExposure = 2 ** 0.2;         // Blender exposure +0.2
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1714);
// works are not in the bake: a little fill so their unlit sides are not black
scene.add(new THREE.AmbientLight(0xffffff, 0.12));

const [gltf, lightmap, layout] = await Promise.all([
  new GLTFLoader().loadAsync(GLB),
  new EXRLoader().loadAsync(LM),
  fetch(LAYOUT).then((r) => r.json()),
]);
lightmap.channel = 1;
lightmap.flipY = q.get('flip') !== '0'; // the EXR's rows run the other way to glTF's UVs
lightmap.colorSpace = THREE.LinearSRGBColorSpace;
lightmap.needsUpdate = true;

const plaster = makePlaster();
for (const t of [plaster.map, plaster.bump]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 1.6, 1 / 1.6); }
const floor = makeHerringbone();
for (const t of [floor.map, floor.roughness]) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / floor.span, 1 / floor.span); t.rotation = Math.PI / 4;
}
const LOOK = {
  gl_PlasterScan: { color: '#d8c8ac', roughness: 0.92, map: plaster.map, bumpMap: plaster.bump, bumpScale: 0.6 },
  gl_Plaster: { color: '#d8c8ac', roughness: 0.92, map: plaster.map, bumpMap: plaster.bump, bumpScale: 0.6 },
  gl_Ceiling: { color: '#f1ece4', roughness: 0.95 },
  gl_Cornice: { color: '#eee8de', roughness: 0.85 },
  gl_Skirting: { color: '#2b2521', roughness: 0.45 },
  gl_StoneScan: { color: '#d9d0bf', roughness: 0.35 },
  gl_Stone: { color: '#bdb6aa', roughness: 0.35 },
  gl_Floor: { color: '#c8a27a', roughness: 0.6, map: floor.map, roughnessMap: floor.roughness },
};
gltf.scene.traverse((o) => {
  if (!o.isMesh) return;
  const look = LOOK[o.material.name] || { color: '#ff00ff' };
  o.material = new THREE.MeshStandardMaterial({ ...look, color: new THREE.Color(look.color), lightMap: lightmap, lightMapIntensity: LMI });
  o.receiveShadow = true;
});
scene.add(gltf.scene);

// the works: framed pictures with a real-time framing spot each
const tl = new THREE.TextureLoader();
const FRAME = { 'gilded-classic': '#b08a44', 'gilded-ornate': '#b08a44', 'oak-thin': '#9b7650', 'oak-wide': '#6e4a2c', 'black-thin': '#141312', 'white-gallery': '#f2f0eb', none: null };
for (const w of layout.works) {
  const c = new THREE.Vector3(...w.center), n = new THREE.Vector3(...w.normal);
  const iw = w.sizeCm.w / 100, ih = w.sizeCm.h / 100;
  const g = new THREE.Group();
  g.position.copy(c);
  g.lookAt(c.clone().add(n));
  const fc = FRAME[w.frame] ?? '#b08a44';
  if (fc) {
    const fr = new THREE.Mesh(new THREE.BoxGeometry(w.outerW, w.outerH, 0.045), new THREE.MeshStandardMaterial({ color: fc, roughness: 0.4, metalness: w.frame.startsWith('gilded') ? 1 : 0 }));
    fr.position.z = 0.0225; fr.castShadow = true; g.add(fr);
  }
  const tex = tl.load(w.image); tex.colorSpace = THREE.SRGBColorSpace;
  const pic = new THREE.Mesh(new THREE.PlaneGeometry(iw, ih), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
  pic.position.z = 0.047; g.add(pic);
  scene.add(g);

  const p = c.clone().addScaledVector(n, TRACK_OFF); p.y = ROOM_H - 0.25;
  const s = new THREE.SpotLight(new THREE.Color(1, 1, 1), SPOT_CD, 0, 0, 0.45, 2);
  const size = Math.max(w.outerW, w.outerH);
  s.angle = Math.atan((size / 2 + 0.3) / p.distanceTo(c)) * 1.5;
  s.position.copy(p); s.target.position.copy(c);
  s.castShadow = true; s.shadow.mapSize.set(1024, 1024); s.shadow.bias = -0.0002; s.shadow.radius = 4;
  scene.add(s, s.target);
}

const cam = layout.cams[VIEW] || layout.cams.overview;
const camera = new THREE.PerspectiveCamera(cam.vfov, innerWidth / innerHeight, 0.05, 90);
camera.position.set(...cam.pos);
camera.lookAt(new THREE.Vector3(...cam.look));

let frames = 0;
renderer.setAnimationLoop(() => {
  renderer.render(scene, camera);
  if (++frames === 30) window.__ready = true; // textures have had time to arrive
});
