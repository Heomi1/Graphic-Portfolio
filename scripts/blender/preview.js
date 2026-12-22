// Baked room preview: the Blender-baked shell (lightmap on UV1) with the site's own surface textures,
// and the works as the site will draw them: moulded frames, live, one real-time spotlight each.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { makePlaster, makeHerringbone } from '../../src/gallery/textures.js';
import { FrameMaker, pictureRelief, STANDOFF } from '../../src/gallery/frames3d.js';
import { boxProjected, framingSpot, lightWork, setWallUV, trackLamps, wallShadow, wallUV, washersFor, whiteBalance } from '../../src/gallery/museum-light.js';
import gallery from '../../src/generated/gallery.json';

const q = new URLSearchParams(location.search);
const base = '/assets/baked/room1/';
const GLB = q.get('glb') || base + 'shell.glb';
const LM = q.get('lm') || base + 'lightmap.exr';
const LAYOUT = q.get('layout') || '/scripts/blender/layout-room1.json';
const VIEW = q.get('view') || 'overview';
const LMI = Number(q.get('lmi') || Math.PI); // three divides diffuse light by π; Cycles' bake does not
const FLOOR_ROUGH = Number(q.get('floorRough') || 0.17); // the satin lacquer: soft, blurred reflections
const FLOOR_ENV = Number(q.get('floorEnv') || 1.2);    // strength of what the floor reflects
const TINT = new THREE.Color(1, 1, 1); // the bake's lamps are white: whiteBalance() sets the room's tone
const ROOM_H = 4.6;
const TRACK_OFF = 1.7;

whiteBalance(q.get('wb') ? q.get('wb').split(',').map(Number) : undefined);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping; // the same curve as Blender's Khronos PBR Neutral
renderer.toneMappingExposure = 2 ** 0.2;         // Blender exposure +0.2
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1714);

const dir = GLB.slice(0, GLB.lastIndexOf('/') + 1);
const [gltf, lightmap, layout, meta, floorColour] = await Promise.all([
  new GLTFLoader().loadAsync(GLB),
  new EXRLoader().loadAsync(LM),
  fetch(LAYOUT).then((r) => r.json()),
  fetch(dir + 'meta.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
  new THREE.TextureLoader().loadAsync(dir + 'floor_colour.jpg').catch(() => null),
]);
lightmap.channel = 1;
lightmap.flipY = q.get('flip') !== '0'; // the EXR's rows run the other way to glTF's UVs
lightmap.colorSpace = THREE.LinearSRGBColorSpace;
lightmap.needsUpdate = true;

const surface = async (url, srgb, metres) => {
  const t = await new THREE.TextureLoader().loadAsync(url);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / metres, 1 / metres);
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
};
// the plaster scan used in Blender: only its light and dark (average 0.5), painted ROOM_WALL
const [scanColour, scanNormal] = await Promise.all([surface('/assets/surfaces/plaster_tone.jpg', true, 3), surface('/assets/surfaces/plaster_normal.jpg', false, 3)]);
const PLASTER_MEAN = 0.5;
const plaster = makePlaster();
for (const t of [plaster.map, plaster.bump]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 1.6, 1 / 1.6); }
const floor = makeHerringbone();
for (const t of [floor.map, floor.roughness]) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / floor.span, 1 / floor.span); t.rotation = Math.PI / 4;
}
// the parquet baked from Blender's planks: one image over the whole floor. The floor's UV0 is (x, -z) in
// metres (glTF flips v), so map it back onto the image's ±floorHalf square.
let floorLook = { color: '#c8a27a', roughness: 0.6, map: floor.map, roughnessMap: floor.roughness };
if (floorColour && meta) {
  const hh = meta.floorHalf;
  floorColour.colorSpace = THREE.SRGBColorSpace;
  floorColour.anisotropy = renderer.capabilities.getMaxAnisotropy();
  floorColour.repeat.set(1 / (2 * hh), -1 / (2 * hh));
  floorColour.offset.set(0.5, (1 + hh) / (2 * hh));
  floorLook = { color: '#ffffff', roughness: FLOOR_ROUGH, map: floorColour, envMapIntensity: FLOOR_ENV };
}
const LOOK = {
  gl_PlasterScan: q.get('plain')
    ? { color: '#d8c8ac', roughness: 0.92 }
    : { color: new THREE.Color('#d8c8ac').multiplyScalar(1 / PLASTER_MEAN), roughness: 0.92, map: scanColour, normalMap: scanNormal, normalScale: new THREE.Vector2(0.6, 0.6) },
  gl_Plaster: { color: '#d8c8ac', roughness: 0.92, map: plaster.map, bumpMap: plaster.bump, bumpScale: 0.6 },
  gl_Ceiling: { color: '#f1ece4', roughness: 0.95 },
  gl_Cornice: { color: '#eee8de', roughness: 0.85 },
  gl_Skirting: { color: '#2b2521', roughness: 0.45 },
  gl_StoneScan: { color: '#d9d0bf', roughness: 0.35 },
  gl_Stone: { color: '#bdb6aa', roughness: 0.35 },
  gl_Floor: floorLook,
};
gltf.scene.traverse((o) => {
  if (!o.isMesh) return;
  const look = LOOK[o.material.name] || { color: '#ff00ff' };
  o.material = new THREE.MeshStandardMaterial({ ...look, color: new THREE.Color(look.color), lightMap: lightmap, lightMapIntensity: LMI });
});
scene.add(gltf.scene);

// the works
const load = async (url, srgb) => { const t = await new THREE.TextureLoader().loadAsync(url); if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
const [oakColour, oakNormal] = await Promise.all([load('/assets/surfaces/oak_colour.jpg', true), load('/assets/surfaces/oak_normal.jpg')]);
const maker = new FrameMaker({ oakColour, oakNormal });
const S = layout.S, CAPTURE = new THREE.Vector3(0, 1.4, 0);
const room = { min: new THREE.Vector3(-S / 2, 0, -S / 2), max: new THREE.Vector3(S / 2, ROOM_H, S / 2), capture: CAPTURE };
const info = new Map(gallery.rooms.flatMap((r) => r.works).map((w) => [w.id, w]));
const workMaterials = [];
const lamps = [[0, 1], [0, -1], [1, 0], [-1, 0]].flatMap(([x, z]) => washersFor(new THREE.Vector3(x, 0, z), S, ROOM_H, TRACK_OFF))
  .map(({ pos, aim }) => ({ pos, aim, radius: 0.06, length: 0.13 }));
scene.updateMatrixWorld(true);
await Promise.all(layout.works.map(async (w) => {
  const c = new THREE.Vector3(...w.center), n = new THREE.Vector3(...w.normal).round();
  const iw = w.sizeCm.w / 100, ih = w.sizeCm.h / 100;
  const frameName = q.get('frame') || w.frame;
  const f = maker.build(frameName, iw, ih, { mat: w.matCm != null ? w.matCm / 100 : null });
  f.group.position.copy(c);
  f.group.lookAt(c.clone().add(n));
  f.group.updateMatrixWorld(true);
  const inverse = f.group.matrixWorld.clone().invert();
  const washers = washersFor(n, S, ROOM_H, TRACK_OFF);

  const map = await load(w.image, true);
  map.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const relief = pictureRelief(map.image, iw, ih, info.get(w.id)?.medium?.en);
  const pic = new THREE.MeshPhysicalMaterial({ map, ...relief });
  f.picture.material = pic;

  const can = c.clone().addScaledVector(n, TRACK_OFF); can.y = ROOM_H - 0.215; // as fixture() in build_room.py
  const aim = c.clone().sub(can).normalize(), at = can.clone().addScaledVector(aim, 0.112);
  const spot = framingSpot(at, c, Math.max(f.outerW, f.outerH), { colour: TINT });
  scene.add(spot, spot.target);
  lamps.push({ pos: can.clone().addScaledVector(aim, 0.1), aim, radius: 0.055, length: 0.2 });

  const shade = wallShadow({ lightMap: lightmap, outerW: f.outerW, outerH: f.outerH, depth: f.depth, standoff: STANDOFF, washers, normal: n, spot: at, spotCore: spot.userData.core, inverse });
  shade.userData.setTarget(c);
  f.group.add(shade);
  setWallUV(f.group, wallUV(gltf.scene, c, n));
  for (const m of [...f.materials, pic]) {
    m.lightMap = lightmap; m.lightMapIntensity = LMI;
    lightWork(m, { normal: n, washers, tint: TINT, room, ...(m === pic ? { inverse, open: new THREE.Vector2(iw / 2, ih / 2), lip: f.lip, spot: at } : {}) });
    workMaterials.push(m);
  }
  scene.add(f.group);
}));
scene.add(trackLamps(lamps, S, ROOM_H, TRACK_OFF));

// reflections for the floor: the room seen from its middle, blurred by roughness (PMREM)
const pmrem = new THREE.PMREMGenerator(renderer);
const floorMeshes = [];
gltf.scene.traverse((o) => { if (o.isMesh && o.material.map === floorColour && floorColour) floorMeshes.push(o); });
floorMeshes.forEach((o) => { o.visible = false; });
const env = pmrem.fromScene(scene, 0, 0.1, 60, { position: CAPTURE, size: 512 }).texture;
floorMeshes.forEach((o) => { o.visible = true; o.material.envMap = env; o.material.needsUpdate = true; });

// box projection: the reflection is looked up where the reflected ray meets the room's walls, not as if
// the room were infinitely far away, so a lit wall is mirrored in the right place on the floor
for (const { material } of floorMeshes) {
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { bpMin: { value: room.min }, bpMax: { value: room.max }, bpPos: { value: CAPTURE } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 bpWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nbpWorld = worldPosition.xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 bpWorld;\nuniform vec3 bpMin, bpMax, bpPos;')
      .replace('#include <envmap_physical_pars_fragment>', boxProjected('bpMin', 'bpMax', 'bpPos', 'bpWorld'));
  };
}
for (const m of workMaterials) { m.envMap = env; m.needsUpdate = true; }

const free = q.get('cam')?.split(',').map(Number); // cam=x,y,z,lookx,looky,lookz,fov
const cam = free ? { pos: free.slice(0, 3), look: free.slice(3, 6), vfov: free[6] } : layout.cams[VIEW] || layout.cams.overview;
const camera = new THREE.PerspectiveCamera(cam.vfov, innerWidth / innerHeight, 0.05, 90);
camera.position.set(...cam.pos);
camera.lookAt(new THREE.Vector3(...cam.look));

let frames = 0;
renderer.setAnimationLoop(() => {
  renderer.render(scene, camera);
  if (++frames === 30) window.__ready = true; // textures have had time to arrive
});
