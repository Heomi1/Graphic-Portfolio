// The rooms baked in Blender : each room's shell with its lightmap and scanned surfaces, and the works
// lit to match (museum-light.js). Files come from assets/baked and assets/surfaces through the build, which
// lists them in src/generated/baked.json.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { work } from './workshop.js';
import { addBarriers } from './barriers.js';
import { steel } from './barrier-model.js';
import { FrameMaker, prepareGilding, pictureRelief, weaveFor, STANDOFF } from './frames3d.js';
import { SPOT_CD, WASHERS, framingSpot, lightRoom, lightWork, setWallUV, trackLamps, wallShadow, wallUV, washersFor, whiteBalance } from './museum-light.js';

const LMI = Math.PI;           // three divides diffuse light by π; Cycles' bake does not
const PLASTER_MEAN = 0.5;      // average of the plaster scan's light and dark
const CAPTURE_H = 1.4;         // reflections are taken from the middle of the room, at this height
const ENV_SIZE = 256;
const SAME = 1e-3;
const LIMESTONE = [0xcdbb9e, 0xc6b294, 0xd3c2a7]; // the slabs' three shades (foyer_sketches.py), a touch less yellow to match its renders
const HALL_WALL = 0xd3c8b4;
const HALL_LAMPS = { out: 2.6, y: 5.75, face: { cd: 73, core: 7.5 }, name: { cd: 19.7, core: 15 } };

/** thrown when the works no longer fit the baked rooms: the site then shows the old rooms until a new bake */
export class BakeMismatch extends Error {}

/** loads everything the baked rooms need; rooms: { doors, S } of each room, so that only the sizes in use are loaded; frames: the names of the frames in use; 
 * rebaked: the ids of the rooms whose own bounced light is wanted (REBAKE); onProgress(done, total) */
export async function loadBaked(list, { rooms = [], frames = [], rebaked = [], anisotropy = 8, onProgress } = {}) {
  let done = 0, total = 0;
  const step = async (p) => { total++; const r = await p; onProgress?.(++done, total); return r; };
  const image = async (url, srgb, metres) => {
    const t = await step(new THREE.TextureLoader().loadAsync(url).then(async (x) => { await x.image.decode?.().catch(() => {}); return x; })); // unpacked off the page's thread
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = anisotropy;
    if (metres) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / metres, 1 / metres); }
    return t;
  };
  if (!list.hall) throw new BakeMismatch('no bake for the entrance hall');
  const used = [...new Set(rooms.map((r) => findShell(list.shells, r.doors, r.S).shell))];
  const largest = Math.max(...used.map((s) => s.S)) / 2;
  const parquet = list.floors.filter((x) => x.half > largest).sort((a, b) => a.half - b.half)[0]; // one floor serves every room
  if (!parquet) throw new BakeMismatch('no floor large enough');
  const light = async (url) => {
    const { data, width, height } = await step(work('readLightmap', [new URL(url, location.href).href]));
    const lightMap = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
    lightMap.minFilter = lightMap.magFilter = THREE.LinearFilter;
    lightMap.onUpdate = () => { lightMap.image.data = null; }; // on the graphics card now: 34 MB less to hold
    lightMap.channel = 1;
    lightMap.flipY = true; // the EXR's rows run the other way to glTF's UVs
    lightMap.colorSpace = THREE.LinearSRGBColorSpace;
    lightMap.needsUpdate = true;
    return lightMap;
  };
  const shell = async (s) => {
    const [gltf, lightMap] = await Promise.all([step(new GLTFLoader().loadAsync(s.shell)), light(s.lightmap)]);
    return { doors: s.doors, S: s.S, scene: gltf.scene, lightMap };
  };
  // a room does without its bounced light rather than not be shown
  const bounces = new Map();
  const bounce = async (id) => {
    const b = list.bounces?.[id];
    if (b) await light(b.lightmap).then((map) => bounces.set(id, { key: b.key, map }), (e) => console.warn('No bounced light for', id, e));
  };
  const f = list.surfaces;
  const [hall, stone, plaster, plasterNormal, oakColour, oakNormal, ornMap, ornNormal, ornRough, floor, gilded, , ...shells] = await Promise.all([
    shell(list.hall), image(f.stone_tone, true, 2.4), image(f.plaster_tone, true, 3), image(f.plaster_normal, false, 3), image(f.oak_colour, true), image(f.oak_normal, false),
    image(f.ornament_colour, true), image(f.ornament_normal, false), image(f.ornament_height, false),
    image(parquet.colour, true), step(prepareGilding(frames)), Promise.all(rebaked.map(bounce)), ...used.map(shell),
  ]);
  // the parquet: one image over the whole floor, whose UV0 is (x, -z) in metres
  const h = parquet.half;
  floor.repeat.set(1 / (2 * h), -1 / (2 * h));
  floor.offset.set(0.5, (1 + h) / (2 * h));
  Object.assign(hall, { S: list.hall.S, min: list.hall.min, max: list.hall.max, stoneOut: list.hall.stone });
  return { shells, bounces, hall, stone, plaster, plasterNormal, floor, frames: new FrameMaker({ oakColour, oakNormal, gilded, ornament: { map: ornMap, normalMap: ornNormal, rough: ornRough } }) };
}

// the shell for a set of doors (0 west, 1 north, 2 east, 3 south) at a size; a room whose doors are the mirror image
// of a baked one uses that one mirrored: the lamps are placed symmetrically, so its light is right too
function findShell(shells, doors, S) {
  const key = (d) => [...d].sort().join();
  const flip = (d) => d.map((w) => (w === 0 ? 2 : w === 2 ? 0 : w));
  const sized = shells.filter((s) => Math.abs(s.S - S) < SAME);
  const straight = sized.find((s) => key(s.doors) === key(doors));
  if (straight) return { shell: straight, mirror: false };
  const other = sized.find((s) => key(flip(s.doors)) === key(doors));
  if (!other) throw new BakeMismatch(`no bake of ${S.toFixed(2)} m for doors ${doors}`);
  return { shell: other, mirror: true };
}

export class BakedRooms {
  constructor(assets, { roomH, trackOff, wallColour }) {
    Object.assign(this, assets, { roomH, trackOff, wallColour });
    this.rooms = [];
    this.changed = false; // something finished in the background: draw again
    this.flat = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1); // a picture's surface until its relief is ready
    this.flat.needsUpdate = true;
    this.bare = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); // and its image until that arrives
    this.bare.colorSpace = THREE.SRGBColorSpace;
    this.bare.needsUpdate = true;
    this.coarser = new Set(); // works back on their small image, whose fine relief can be let go
  }

  prepareRenderer(r) {
    whiteBalance();
    r.toneMapping = THREE.NeutralToneMapping; // as Blender's Khronos PBR Neutral, exposure +0.2
    r.toneMappingExposure = 2 ** 0.2;
    this.renderer = r;
    // lost graphics memory (a phone short of it, or a long sleep) takes the captured reflections with it: start again
    r.domElement.addEventListener('webglcontextrestored', () => location.reload());
    this.pmrem = new THREE.PMREMGenerator(r);
    // stands in until a room has been captured, so that no material has to be compiled twice
    this.blank = this.pmrem.fromScene(new THREE.Scene(), 0, 0.1, 1, { size: ENV_SIZE }).texture;
  }

  /** has the graphics card's programs built, side by side, before anything is drawn: one by one they freeze the page */
  async warmUp(scene, camera) {
    const r = this.renderer, { toneMapping } = r;
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    r.setRenderTarget(target); // the reflections are captured as plain light, which takes programs of its own
    r.toneMapping = THREE.NoToneMapping;
    const captured = r.compileAsync(scene, camera);
    r.setRenderTarget(null);
    r.toneMapping = toneMapping;
    await Promise.race([Promise.all([captured, r.compileAsync(scene, camera)]), new Promise((done) => setTimeout(done, 15000))]);
    target.dispose();
  }

  /** throws unless there is a baked shell for such a room */
  check(doors, S) { findShell(this.shells, doors, S); }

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
      // the entrance hall
      case 'gl_Lime0': case 'gl_Lime1': case 'gl_Lime2':
        return lightRoom(std({ color: new THREE.Color(LIMESTONE[name.at(-1)]).multiplyScalar(1 / PLASTER_MEAN), roughness: 0.8, map: this.stone }), room.light);
      case 'gl_Joint': return lightRoom(std({ color: 0x5d5549, roughness: 0.9 }), room.light);
      case 'gl_HallWall': return lightRoom(this.plasterMaterial(room, HALL_WALL), room.light);
      case 'gl_White': return lightRoom(std({ color: 0xf2f0eb, roughness: 0.55 }), { spots: [], room: room.light.room });
      case 'gl_Bronze': {
        const m = std({ color: 0x4a3524, roughness: 0.38, metalness: 0.6 });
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
   * lampCount: the most spotlights any room has; key: Gallery.bakeKey(). Returns the wall mesh, for clicks to stop at.
   */
  build(space, doors, works, signs, lampCount, key) {
    const { shell, mirror } = findShell(this.shells, doors, space.S);
    const centre = space.toWorld(0, 0, 0), { S } = space, H = this.roomH;
    const box = {
      min: new THREE.Vector3(-S / 2, 0, -S / 2).add(centre), max: new THREE.Vector3(S / 2, H, S / 2).add(centre),
      capture: new THREE.Vector3(0, CAPTURE_H, 0).add(centre),
    };
    const own = this.bounces.get(space.room.id);
    box.bounce = own?.key === key ? own.map : null; // null: not baked, or the works have changed since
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

    const model = this.dress(shell, room);
    if (mirror) model.scale.x = -1;
    room.group.add(model);
    space.group.add(room.group);
    room.group.updateWorldMatrix(true, true);

    // a wall of a large room has more washers than a work's material reckons with: the nearest matter
    const washers = (n, c) => washersFor(n, S, H, this.trackOff, centre).sort((a, b) => a.pos.distanceToSquared(c) - b.pos.distanceToSquared(c)).slice(0, WASHERS);
    for (const { w, c, n, spot } of hung) {
      const g = w.frame.group, light = { normal: n, washers: washers(n, c), spots: [spot], room: box };
      g.updateMatrixWorld(true);
      const inverse = g.matrixWorld.clone().invert(), toUV = wallUV(room.walls, c, n);
      if (w.panel) this.addPanel(room, w, toUV);
      const shade = wallShadow({ lightMap: room.lightMap, outerW: w.frame.outerW, outerH: w.frame.outerH, depth: w.frame.depth, standoff: STANDOFF, washers: light.washers, normal: n, spot, inverse });
      onTop(shade.material, 2);
      shade.raycast = () => {}; // clicks go to the work, not to its shadow
      g.add(shade);
      const picture = new THREE.MeshPhysicalMaterial({ color: 0x8d857a, roughness: 0.9, map: this.bare, normalMap: this.flat });
      w.frame.picture.material = picture;
      const { sizeCm, medium } = w.data;
      picture.userData.weave = weaveFor({ w: sizeCm.w / 100, h: sizeCm.h / 100 }, medium?.en);
      for (const m of [...w.frame.materials, picture]) {
        const inside = m === picture ? { open: new THREE.Vector2(sizeCm.w / 200, sizeCm.h / 200), lip: w.frame.lip } : m.userData.shade;
        this.hang(room, m, { ...light, ...(inside ? { ...inside, inverse } : {}) });
      }
      setWallUV(g, toUV, inverse);
      this.addFlat(room, w.label.mesh, light);
    }
    for (const { s, c, n, spot } of noted) {
      for (const mesh of s.meshes) this.addFlat(room, mesh, { normal: n, washers: washers(n, c), spots: [spot], room: box });
    }

    const barriers = addBarriers(space.group, works, { y: H - 0.215, z: this.trackOff }, lightRoom(steel(), { ...room.light, reflect: true }));
    if (barriers) room.mirrors.push(barriers.material);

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

  /** lights something standing in a built room, z out from a wall, with a lamp of its own on the track. materials: its own too */
  furnish(space, { materials, wall, x, y, z, size }) {
    const room = this.rooms.find((r) => r.space === space);
    const spot = framingSpot(wall.toWorld(x, this.roomH - 0.215, this.trackOff), wall.toWorld(x, y, z), size);
    for (const m of materials) {
      lightRoom(m, { spots: [spot], room: room.light.room, reflect: true });
      m.envMap = this.blank;
      room.mirrors.push(m);
    }
  }

  // a baked shell with the site's own surfaces on it
  dress(shell, room) {
    const model = shell.scene.clone(true), byName = new Map();
    model.traverse((o) => {
      if (!o.isMesh) return;
      const name = o.material.name;
      if (!byName.has(name)) byName.set(name, this.look(name, room));
      o.material = byName.get(name);
      if (name === 'gl_PlasterScan') room.walls = o;
      if (name === 'gl_Floor') room.floorMesh = o;
    });
    return model;
  }

  /**
   * The entrance hall, outside `first` (room 1) in whose frame it was baked. face: { wall, x, y, frame }, the
   * portrait; name: { wall, x, y, meshes, raised }, the lettering. Returns the meshes for clicks to stop at.
   */
  buildHall(first, { face, name, signature }) {
    // it was baked outside a room of one size: move it to where this one's wall is
    const { hall } = this, out = (first.S - hall.S) / 2, at = ([x, y, z]) => first.toWorld(x, y, z + out), n = name.wall.normal.clone().round();
    const a = at(hall.min), b = at(hall.max);
    const box = { min: a.clone().min(b), max: a.clone().max(b), capture: at([-2.65, CAPTURE_H, hall.min[2] + 5]) };
    const spot = (x, y, { cd, core }) => {
      const target = name.wall.toWorld(x, y, hall.stoneOut), pos = target.clone().addScaledVector(n, HALL_LAMPS.out).setY(HALL_LAMPS.y);
      return { ...framingSpot(pos, target, 1, cd), core: THREE.MathUtils.degToRad(core) };
    };
    const onFace = spot(face.x, face.y - 0.18, HALL_LAMPS.face), onName = spot(name.x, 1.35, HALL_LAMPS.name);
    const room = {
      space: { index: -1, group: new THREE.Group() }, lightMap: hall.lightMap, mirrors: [], pending: 1, group: new THREE.Group(), onWall: [],
      light: { spots: [onFace, onName], room: box },
    };
    room.space.group.add(room.group);
    first.group.parent.add(room.space.group);
    first.group.updateWorldMatrix(true, false);
    first.group.matrixWorld.decompose(room.space.group.position, room.space.group.quaternion, room.space.group.scale);
    this.rooms.push(room);
    const model = this.dress(hall, room);
    model.position.z += out;
    room.group.add(model);
    room.space.group.updateWorldMatrix(true, true);
    room.walls = model;

    // the portrait, hung as the works are; the lamps that wash this wall are in the bake alone
    const c = face.wall.toWorld(face.x, face.y, hall.stoneOut), g = face.frame.group, light = { normal: n, washers: [], spots: [onFace], room: box };
    g.position.z += hall.stoneOut;
    g.updateMatrixWorld(true);
    const inverse = g.matrixWorld.clone().invert(), toUV = wallUV(model, c, n);
    const shade = wallShadow({ lightMap: hall.lightMap, outerW: face.frame.outerW, outerH: face.frame.outerH, depth: face.frame.depth, standoff: STANDOFF, washers: [], normal: n, spot: onFace, inverse });
    onTop(shade.material, 2);
    g.add(shade);
    const picture = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.9, map: face.map });
    face.frame.picture.material = picture;
    for (const m of [...face.frame.materials, picture]) {
      const inside = m === picture ? { open: new THREE.Vector2(face.w / 2, face.h / 2), lip: face.frame.lip } : m.userData.shade;
      this.hang(room, m, { ...light, ...(inside ? { ...inside, inverse } : {}) });
    }
    setWallUV(g, toUV, inverse);

    // the lettering, and the signature if there is one
    room.lettering = { ...name, toUV: wallUV(model, name.wall.toWorld(name.x, 1.6, hall.stoneOut), n), origin: name.wall.toWorld(name.x, 1.6, hall.stoneOut), n };
    for (const mesh of [...name.meshes, ...(signature ? [signature] : [])]) this.hang(room, mesh.material, { ...light, spots: [onName] });
    room.lettering.meshes = [...name.meshes, ...(signature ? [signature] : [])];
    this.fitLettering(room.lettering);
    for (const m of room.mirrors) m.envMap = this.blank;
    this.setPortrait = (t) => { picture.map = t; picture.needsUpdate = true; room.stale = true; };
    const stops = [];
    model.traverse((o) => { if (o.isMesh) stops.push(o); });
    return stops;
  }

  // the lettering's planes are stretched to fit their text, so their place on the lightmap follows the language
  fitLettering({ meshes, raised, toUV, origin, n }) {
    raised?.place();
    const frame = new THREE.Object3D();
    frame.position.copy(origin); frame.lookAt(origin.clone().add(n)); frame.updateMatrixWorld(true);
    const inverse = frame.matrixWorld.clone().invert(), v = new THREE.Vector3();
    for (const mesh of meshes) {
      mesh.updateWorldMatrix(true, false);
      const p = mesh.geometry.attributes.position, uv = new Float32Array(p.count * 2);
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
        uv.set(toUV(v.x, v.y), i * 2);
      }
      mesh.geometry.setAttribute('uv1', new THREE.BufferAttribute(uv, 2));
    }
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

  refit() {
    for (const r of this.rooms) {
      r.onWall.forEach((e) => this.fit(e));
      if (r.lettering) this.fitLettering(r.lettering);
    }
  }

  // a work can ask for its own wall colour: a painted panel behind it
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
    const m = w.frame.picture.material, old = m.map === this.bare ? null : m.map;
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

  // worked out in the background; only the last one asked for counts
  async setRelief(w, image) {
    const m = w.frame.picture.material, { sizeCm, medium } = w.data, turn = w.reliefTurn = (w.reliefTurn ?? 0) + 1;
    const relief = await pictureRelief(image, sizeCm.w / 100, sizeCm.h / 100, medium?.en);
    if (turn !== w.reliefTurn) { relief.normalMap.dispose(); return; }
    if (m.normalMap !== this.flat) m.normalMap?.dispose();
    Object.assign(m, relief);
    m.needsUpdate = true;
    this.changed = true;
  }

  // ---------- each frame ----------
  /** here: the room the visitor is in (-1: the entrance hall). Returns true if the picture has changed */
  update(scene, here, still, current) {
    let changed = this.changed;
    this.changed = false;
    const near = this.rooms.filter((r) => Math.abs(r.space.index - here) <= 1);
    for (const r of this.rooms) {
      // the rooms next door, and the ones after those unless they stand in the way: rooms of different sizes can overlap
      const seen = near.includes(r) || (Math.abs(r.space.index - here) === 2 && !near.some((o) => overlap(o.light.room, r.light.room)));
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

// do two rooms (their inside, as boxes) take up the same ground?
function overlap(a, b) {
  return ['x', 'z'].every((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]) > 0.01);
}
