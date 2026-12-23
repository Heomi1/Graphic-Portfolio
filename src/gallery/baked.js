// The rooms baked in Blender (?baked=1): each room's shell with its lightmap and scanned surfaces, and the works
// lit to match (museum-light.js). Files come from assets/baked and assets/surfaces through the build, which
// lists them in src/generated/baked.json.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { FrameMaker, pictureRelief, STANDOFF } from './frames3d.js';
import { SPOT_CD, framingSpot, lightRoom, lightWork, setWallUV, trackLamps, wallShadow, wallUV, washersFor, whiteBalance } from './museum-light.js';

const LMI = Math.PI;           // three divides diffuse light by π; Cycles' bake does not
const PLASTER_MEAN = 0.5;      // average of the plaster scan's light and dark
const CAPTURE_H = 1.4;         // reflections are taken from the middle of the room, at this height
const ENV_SIZE = 256;
const SAME = 1e-3;

/** thrown when the works no longer fit the baked rooms: the site then shows the old rooms until a new bake */
export class BakeMismatch extends Error {}

/** loads everything the baked rooms need; onProgress(done, total) */
export async function loadBaked(list, { anisotropy = 8, onProgress } = {}) {
  let done = 0, total = 0;
  const step = async (p) => { total++; const r = await p; onProgress?.(++done, total); return r; };
  const image = async (url, srgb, metres) => {
    const t = await step(new THREE.TextureLoader().loadAsync(url));
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = anisotropy;
    if (metres) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / metres, 1 / metres); }
    return t;
  };
  const shell = async (s) => {
    const [gltf, lightMap] = await Promise.all([step(new GLTFLoader().loadAsync(s.shell)), step(new EXRLoader().loadAsync(s.lightmap))]);
    lightMap.channel = 1;
    lightMap.flipY = true; // the EXR's rows run the other way to glTF's UVs
    lightMap.colorSpace = THREE.LinearSRGBColorSpace;
    lightMap.needsUpdate = true;
    return { doors: s.doors, scene: gltf.scene, lightMap };
  };
  const f = list.surfaces;
  const [plaster, plasterNormal, oakColour, oakNormal, floor, ...shells] = await Promise.all([
    image(f.plaster_tone, true, 3), image(f.plaster_normal, false, 3), image(f.oak_colour, true), image(f.oak_normal, false),
    image(f.floor_colour, true), ...list.shells.map(shell),
  ]);
  // the parquet: one image over the whole floor, whose UV0 is (x, -z) in metres
  const h = list.floorHalf;
  floor.repeat.set(1 / (2 * h), -1 / (2 * h));
  floor.offset.set(0.5, (1 + h) / (2 * h));
  return { S: list.S, shells, plaster, plasterNormal, floor, frames: new FrameMaker({ oakColour, oakNormal }) };
}

export class BakedRooms {
  constructor(assets, { roomH, trackOff, wallColour }) {
    Object.assign(this, assets, { roomH, trackOff, wallColour });
    this.rooms = [];
    this.coarser = new Set(); // works back on their small image, whose fine relief can be let go
  }

  prepareRenderer(r) {
    whiteBalance();
    r.toneMapping = THREE.NeutralToneMapping; // as Blender's Khronos PBR Neutral, exposure +0.2
    r.toneMappingExposure = 2 ** 0.2;
    this.renderer = r;
    this.pmrem = new THREE.PMREMGenerator(r);
    // stands in until a room has been captured, so that no material has to be compiled twice
    this.blank = this.pmrem.fromScene(new THREE.Scene(), 0, 0.1, 1, { size: ENV_SIZE }).texture;
  }

  /** the rooms' size; every room must fit a baked shell */
  size(need, doorSets) {
    if (need > this.S + SAME) throw new BakeMismatch(`the works need rooms of ${need.toFixed(2)} m; the bake is ${this.S} m`);
    for (const d of doorSets) if (!this.find(d)) throw new BakeMismatch(`no bake for doors ${d}`);
    return this.S;
  }

  // the shell for a set of doors (0 west, 1 north, 2 east, 3 south); a room whose doors are the mirror image of a
  // baked one uses that one mirrored: the lamps are placed symmetrically, so its light is right too
  find(doors) {
    const key = (d) => [...d].sort().join();
    const flip = (d) => d.map((w) => (w === 0 ? 2 : w === 2 ? 0 : w));
    const straight = this.shells.find((s) => key(s.doors) === key(doors));
    if (straight) return { shell: straight, mirror: false };
    const other = this.shells.find((s) => key(flip(s.doors)) === key(doors));
    return other && { shell: other, mirror: true };
  }

  look(name, room) {
    const std = (o) => new THREE.MeshStandardMaterial({ ...o, lightMap: room.lightMap, lightMapIntensity: LMI });
    switch (name) {
      case 'gl_PlasterScan': return lightRoom(this.plasterMaterial(room, this.wallColour), { ...room.light, clip: true });
      case 'gl_StoneScan': return lightRoom(std({ color: 0xd9d0bf, roughness: 0.35 }), { ...room.light, clip: true });
      case 'gl_Ceiling': return lightRoom(std({ color: 0xf1ece4, roughness: 0.95 }), { spots: [], room: room.light.room });
      case 'gl_Cornice': return lightRoom(std({ color: 0xeee8de, roughness: 0.85 }), room.light);
      case 'gl_Skirting': return lightRoom(std({ color: 0x2b2521, roughness: 0.45 }), room.light);
      case 'gl_Floor': {
        const m = std({ map: this.floor, roughness: 0.17, envMapIntensity: 1.2 });
        room.mirrors.push(m);
        return lightRoom(m, { ...room.light, reflect: true });
      }
      default: throw new Error(`unknown baked material ${name}`);
    }
  }

  plasterMaterial(room, colour) {
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(colour).multiplyScalar(1 / PLASTER_MEAN), roughness: 0.92, map: this.plaster,
      normalMap: this.plasterNormal, normalScale: new THREE.Vector2(0.6, 0.6), lightMap: room.lightMap, lightMapIntensity: LMI,
    });
  }

  /**
   * Builds one room. works: gallery entries (wall, px, cy, frame, label, panel); signs: { wall, x, y, size, meshes }.
   * lampCount: the most spotlights any room has. Returns the wall mesh, for clicks to stop at.
   */
  build(space, doors, works, signs, lampCount) {
    const { shell, mirror } = this.find(doors);
    const centre = space.toWorld(0, 0, 0), S = this.S, H = this.roomH;
    const box = {
      min: new THREE.Vector3(-S / 2, 0, -S / 2).add(centre), max: new THREE.Vector3(S / 2, H, S / 2).add(centre),
      capture: new THREE.Vector3(0, CAPTURE_H, 0).add(centre),
    };
    const lamps = [];
    const spotAt = (c, n, size, cd) => {
      const can = c.clone().addScaledVector(n, this.trackOff); // as fixture() in build_room.py
      can.y = H - 0.215;
      const aim = c.clone().sub(can).normalize();
      lamps.push({ pos: can.clone().addScaledVector(aim, 0.1).sub(centre), aim, radius: 0.055, length: 0.2 });
      return framingSpot(can.clone().addScaledVector(aim, 0.112), c, size, cd);
    };
    const hung = works.map((w) => {
      const c = w.wall.toWorld(w.px, w.cy, 0), n = w.wall.normal.clone().round();
      return { w, c, n, spot: spotAt(c, n, Math.max(w.frame.outerW, w.frame.outerH)) };
    });
    const noted = signs.map((s) => {
      const c = s.wall.toWorld(s.x, s.y, 0), n = s.wall.normal.clone().round();
      return { s, c, n, spot: spotAt(c, n, s.size, SPOT_CD * 0.55) };
    });
    const room = {
      space, lightMap: shell.lightMap, mirrors: [], pending: works.length, group: new THREE.Group(), onWall: [],
      light: { spots: [...hung, ...noted].map((h) => h.spot), room: box },
    };
    // the same number of lamps in every room (the spare ones dark), so all rooms share their shaders
    while (room.light.spots.length < lampCount) room.light.spots.push(framingSpot(box.capture, centre, 1, 0));
    this.rooms.push(room);

    const model = shell.scene.clone(true);
    if (mirror) model.scale.x = -1;
    const byName = new Map();
    model.traverse((o) => {
      if (!o.isMesh) return;
      const name = o.material.name;
      if (!byName.has(name)) byName.set(name, this.look(name, room));
      o.material = byName.get(name);
      if (name === 'gl_PlasterScan') room.walls = o;
      if (name === 'gl_Floor') room.floorMesh = o;
    });
    room.group.add(model);
    space.group.add(room.group);
    room.group.updateWorldMatrix(true, true);

    const washers = (n) => washersFor(n, S, H, this.trackOff, centre);
    for (const { w, c, n, spot } of hung) {
      const g = w.frame.group, light = { normal: n, washers: washers(n), spots: [spot], room: box };
      g.updateMatrixWorld(true);
      const inverse = g.matrixWorld.clone().invert(), toUV = wallUV(room.walls, c, n);
      if (w.panel) this.addPanel(room, w, toUV);
      const shade = wallShadow({ lightMap: room.lightMap, outerW: w.frame.outerW, outerH: w.frame.outerH, depth: w.frame.depth, standoff: STANDOFF, washers: light.washers, normal: n, spot, inverse });
      onTop(shade.material, 2);
      shade.raycast = () => {}; // clicks go to the work, not to its shadow
      g.add(shade);
      const picture = new THREE.MeshPhysicalMaterial({ color: 0x8d857a, roughness: 0.9 });
      w.frame.picture.material = picture;
      const { sizeCm } = w.data;
      for (const m of [...w.frame.materials, picture]) {
        const inside = m === picture ? { open: new THREE.Vector2(sizeCm.w / 200, sizeCm.h / 200), lip: w.frame.lip } : m.userData.shade;
        this.hang(room, m, { ...light, ...(inside ? { ...inside, inverse } : {}) });
      }
      setWallUV(g, toUV, inverse);
      this.addFlat(room, w.label.mesh, light);
    }
    for (const { s, n, spot } of noted) {
      for (const mesh of s.meshes) this.addFlat(room, mesh, { normal: n, washers: washers(n), spots: [spot], room: box });
    }

    for (const [x, z] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      for (const { pos, aim } of washersFor(new THREE.Vector3(x, 0, z), S, H, this.trackOff)) lamps.push({ pos, aim, radius: 0.06, length: 0.13 });
    }
    const track = trackLamps(lamps, S, H, this.trackOff, box);
    track.group.position.copy(centre);
    space.group.attach(track.group);
    room.mirrors.push(...track.materials);
    room.track = track.group;
    for (const m of room.mirrors) m.envMap = this.blank;
    return room.walls;
  }

  hang(room, m, light) {
    m.lightMap = room.lightMap;
    m.lightMapIntensity = LMI;
    lightWork(m, light);
    room.mirrors.push(m);
  }

  // a label or lettering: flat on the wall, redrawn (and resized) when the language changes
  addFlat(room, mesh, light) {
    for (const m of new Set([mesh.material].flat())) this.hang(room, m, light);
    mesh.castShadow = mesh.receiveShadow = false;
    const entry = { room, mesh, normal: light.normal, light };
    room.onWall.push(entry);
    this.fit(entry);
  }

  fit(entry) {
    const { room, mesh, normal } = entry;
    mesh.updateWorldMatrix(true, false);
    const c = new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld);
    c.addScaledVector(normal, -mesh.position.z); // on the wall's face
    const frame = new THREE.Object3D();
    frame.position.copy(c); frame.lookAt(c.clone().add(normal)); frame.updateMatrixWorld(true);
    const toUV = wallUV(room.walls, c, normal), inverse = frame.matrixWorld.clone().invert();
    setWallUV(mesh, toUV, inverse);
    if (!mesh.geometry.parameters.depth) return; // lettering lies on the wall itself
    // a label is a thin card: its small shadow keeps it readable on a pale wall
    const { washers, spots } = entry.light, { width, height, depth } = mesh.geometry.parameters;
    entry.shade?.removeFromParent();
    entry.shade?.geometry.dispose();
    entry.shade?.material.dispose();
    const shade = wallShadow({ lightMap: room.lightMap, outerW: width, outerH: height * mesh.scale.y, depth: depth + 0.002, standoff: 0, washers, normal, spot: spots[0], inverse, pad: 0.03 });
    onTop(shade.material, 2);
    shade.raycast = () => {};
    frame.add(shade);
    room.group.attach(frame);
    setWallUV(shade, toUV, inverse);
    entry.shade = shade;
  }

  refit() { for (const r of this.rooms) r.onWall.forEach((e) => this.fit(e)); }

  // a work can ask for its own wall colour: a painted panel the width of its bay
  addPanel(room, w, toUV) {
    const { x, width, colour } = w.panel;
    const geo = new THREE.PlaneGeometry(width, this.roomH);
    const uv = geo.attributes.uv, pos = geo.attributes.position, uv1 = new Float32Array(uv.count * 2);
    for (let i = 0; i < uv.count; i++) {
      const px = x + pos.getX(i), py = this.roomH / 2 + pos.getY(i);
      uv.setXY(i, px, py);
      uv1.set(toUV(px - w.px, py - w.cy), i * 2);
    }
    geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
    const m = lightRoom(this.plasterMaterial(room, colour), room.light);
    onTop(m, 1);
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, this.roomH / 2, 0.0005);
    w.wall.group.add(mesh);
  }

  // ---------- pictures ----------
  /** a picture's image has arrived: hang it, with its surface relief */
  setPicture(w, texture, level) {
    const m = w.frame.picture.material, old = m.map;
    m.map = texture;
    m.color.set(0xffffff);
    if (!old) this.setRelief(w, texture.image);
    else w.reliefFrom = texture.image; // new relief takes a moment to work out: done once the visitor stands still
    if (old && level === 'preview' && w.fineRelief) this.coarser.add(w);
    else this.coarser.delete(w);
    m.needsUpdate = true;
    old?.dispose();
    const room = this.rooms.find((r) => r.space === w.space);
    if (!old && --room.pending === 0) room.stale = true; // reflect the pictures too
  }

  setRelief(w, image) {
    const m = w.frame.picture.material, { sizeCm, medium } = w.data;
    m.normalMap?.dispose();
    Object.assign(m, pictureRelief(image, sizeCm.w / 100, sizeCm.h / 100, medium?.en));
    m.needsUpdate = true;
  }

  // ---------- each frame ----------
  /** here: the room the visitor is in (-1: the entrance hall). Returns true if the picture has changed */
  update(scene, here, still, current) {
    let changed = false;
    for (const r of this.rooms) {
      const seen = Math.abs(r.space.index - here) <= 2;
      r.space.group.visible = seen;
      if (seen && (!r.env || r.stale)) { this.capture(scene, r); changed = true; break; } // one a frame
    }
    const w = !still ? null : current?.reliefFrom ? current : [...this.coarser][0];
    if (w) {
      if (w.reliefFrom) this.setRelief(w, w.reliefFrom);
      w.reliefFrom = null;
      w.fineRelief = !this.coarser.delete(w);
      changed = true;
    }
    return changed;
  }

  // the room seen from its middle, for its polished floor, gilding and lamps to reflect
  capture(scene, room) {
    const shown = new Map(this.rooms.map((r) => [r, r.space.group.visible]));
    for (const r of this.rooms) r.space.group.visible = r === room;
    room.floorMesh.visible = false;
    const old = room.env;
    room.env = this.pmrem.fromScene(scene, 0, 0.1, 60, { position: room.light.room.capture, size: ENV_SIZE });
    room.floorMesh.visible = true;
    for (const [r, v] of shown) r.space.group.visible = v;
    for (const m of room.mirrors) m.envMap = room.env.texture;
    old?.dispose();
    room.stale = false;
  }
}

function onTop(material, layer) {
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -4 * layer;
}
