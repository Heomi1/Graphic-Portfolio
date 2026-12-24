// Frame models. Each frame is built from stacked "rings" (a rectangle with a rectangular hole,
// extruded with a bevel), which gives mitred corners for free. Sizes are in metres.
import * as THREE from 'three';
import { makeWood, makeOrnament } from './textures.js';

let materials = null;
function getMaterials() {
  if (materials) return materials;
  const ornament = makeOrnament();
  ornament.repeat.set(5, 5);
  const oak = makeWood({ base: [190, 146, 98], seed: 5 });
  oak.repeat.set(3, 3);
  const darkOak = makeWood({ base: [128, 88, 54], seed: 9, contrast: 1.2 });
  darkOak.repeat.set(3, 3);
  materials = {
    gold: new THREE.MeshStandardMaterial({ color: 0xc9a25a, metalness: 1, roughness: 0.32 }),
    goldDeep: new THREE.MeshStandardMaterial({ color: 0x9c7836, metalness: 1, roughness: 0.42 }),
    goldOrnate: new THREE.MeshStandardMaterial({ color: 0xc39a52, metalness: 1, roughness: 0.38, bumpMap: ornament, bumpScale: 3 }),
    oak: new THREE.MeshStandardMaterial({ map: oak, roughness: 0.62 }),
    darkOak: new THREE.MeshStandardMaterial({ map: darkOak, roughness: 0.55 }),
    black: new THREE.MeshStandardMaterial({ color: 0x141312, roughness: 0.45 }),
    white: new THREE.MeshStandardMaterial({ color: 0xf2f0eb, roughness: 0.6 }),
    mat: new THREE.MeshStandardMaterial({ color: 0xf5f2ea, roughness: 0.95 }),
    canvasSide: new THREE.MeshStandardMaterial({ color: 0xe9e3d6, roughness: 0.95 }),
    back: new THREE.MeshStandardMaterial({ color: 0x2a2520, roughness: 1 }),
  };
  return materials;
}

// Profiles: list of rings from the outside in.
// width = ring width, depth = how far it stands off the wall, bevel = rounded edge.
const PROFILES = {
  'gilded-classic': {
    rings: [
      { width: 0.06, depth: 0.05, bevel: 0.012, mat: 'gold' },
      { width: 0.016, depth: 0.036, bevel: 0.005, mat: 'goldDeep' },
    ],
    mat: 0,
  },
  'gilded-ornate': {
    rings: [
      { width: 0.03, depth: 0.06, bevel: 0.01, mat: 'gold' },
      { width: 0.06, depth: 0.052, bevel: 0.008, mat: 'goldOrnate' },
      { width: 0.018, depth: 0.04, bevel: 0.005, mat: 'goldDeep' },
    ],
    mat: 0,
  },
  'oak-thin': { rings: [{ width: 0.022, depth: 0.038, bevel: 0.002, mat: 'oak' }], mat: 0.07 },
  'oak-wide': {
    rings: [
      { width: 0.055, depth: 0.04, bevel: 0.004, mat: 'darkOak' },
      { width: 0.012, depth: 0.03, bevel: 0.002, mat: 'oak' },
    ],
    mat: 0,
  },
  'black-thin': { rings: [{ width: 0.018, depth: 0.035, bevel: 0.0015, mat: 'black' }], mat: 0.07 },
  'white-gallery': { rings: [{ width: 0.024, depth: 0.04, bevel: 0.002, mat: 'white' }], mat: 0.07 },
  none: { rings: [], mat: 0 },
};

function rectPath(path, w, h) {
  path.moveTo(-w / 2, -h / 2);
  path.lineTo(w / 2, -h / 2);
  path.lineTo(w / 2, h / 2);
  path.lineTo(-w / 2, h / 2);
  path.lineTo(-w / 2, -h / 2);
  return path;
}

function ring(outerW, outerH, innerW, innerH, depth, bevel) {
  // The bevel grows the shape outward (and into the hole), so shrink it first.
  const b = Math.min(bevel, (outerW - innerW) / 4, depth / 3);
  const shape = rectPath(new THREE.Shape(), outerW - 2 * b, outerH - 2 * b);
  shape.holes.push(rectPath(new THREE.Path(), innerW + 2 * b, innerH + 2 * b));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(depth - 2 * b, 0.001),
    bevelEnabled: b > 0,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: b > 0.004 ? 4 : 2,
    curveSegments: 1,
  });
  geo.translate(0, 0, b); // back face sits at z = 0
  // world-ish UVs so wood grain runs at a sensible scale
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i) * 2 + pos.getZ(i) * 2, pos.getY(i) * 2 + pos.getZ(i) * 2);
  }
  return geo;
}

/**
 * Builds a framed picture. innerW/innerH = visible picture size (m).
 * Returns { group, picture (mesh to receive the texture), outerW, outerH, depth }.
 * The group's origin is the picture centre, on the wall plane (z = 0).
 */
export function buildFrame(frameName, innerW, innerH, matOverride = null) {
  const M = getMaterials();
  const profile = PROFILES[frameName] || PROFILES['gilded-classic'];
  const group = new THREE.Group();
  const standoff = 0.012; // gap between frame back and wall (hanging wire)
  const matW = matOverride ?? profile.mat;

  // opening = picture + mat
  const openW = innerW + 2 * matW;
  const openH = innerH + 2 * matW;
  let w = openW + 2 * profile.rings.reduce((s, r) => s + r.width, 0);
  let h = openH + 2 * profile.rings.reduce((s, r) => s + r.width, 0);
  const outerW = w, outerH = h;
  const maxDepth = profile.rings.length ? Math.max(...profile.rings.map((r) => r.depth)) : 0.022;

  for (const r of profile.rings) {
    const mesh = new THREE.Mesh(ring(w, h, w - 2 * r.width, h - 2 * r.width, r.depth, r.bevel), M[r.mat]);
    mesh.position.z = standoff;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    w -= 2 * r.width;
    h -= 2 * r.width;
  }

  // backing board fills the opening behind the picture
  const recess = profile.rings.length ? Math.min(...profile.rings.map((r) => r.depth)) * 0.55 : 0.022;
  const back = new THREE.Mesh(new THREE.BoxGeometry(openW + 0.004, openH + 0.004, recess), !profile.rings.length ? M.canvasSide : matW > 0 ? M.mat : M.back);
  back.position.z = standoff + recess / 2;
  back.castShadow = true;
  back.receiveShadow = true;
  group.add(back);

  // mat (passe-partout) with a bevelled window
  if (matW > 0) {
    const matMesh = new THREE.Mesh(ring(openW, openH, innerW, innerH, 0.003, 0.0012), M.mat);
    matMesh.position.z = standoff + recess;
    matMesh.receiveShadow = true;
    group.add(matMesh);
  }

  const picture = new THREE.Mesh(
    new THREE.PlaneGeometry(innerW, innerH),
    new THREE.MeshStandardMaterial({ color: 0xd8d2c6, roughness: 0.88, metalness: 0 }),
  );
  picture.position.z = standoff + recess + 0.0006;
  picture.receiveShadow = true;
  group.add(picture);

  return { group, picture, outerW, outerH, depth: standoff + maxDepth };
}
