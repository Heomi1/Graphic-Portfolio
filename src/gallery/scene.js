import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makePlaster, makeHerringbone, makeSoftShadow, makeLightPool, makeMarker } from './textures.js';
import { buildFrame } from './frames.js';
import { createLabel, createWallText, raiseLetters, SERIF, SANS } from './text.js';

// ---------- the building ----------
// A row of rooms (see layout), entered from a foyer outside room 1. Each room is built in its own frame:
// you come in through its south wall, looking north. Its walls are numbered clockwise from the left one:
// west (0), north (1), east (2), south (3). Every wall is a group whose local axes match the old single
// wall: x runs left → right as seen by someone facing it, z points out of the wall into the room, y is up.
// The entrance wall with the name and portrait is the outside of room 1's south wall, beside the door.
// Every move is a walk.
// Navigation (v3): in each room the visitor stands in the middle and faces one of its four walls, turning
// 90° on the spot (30° on phones, which see only part of a wall). Clicking a work (or its floor point) walks up to it; at a wall, scroll slides from work
// to work round the room, turning at the corners; Esc goes back to the middle. Rooms are changed by
// clicking a doorway (or its floor point); entering a room puts the visitor in its middle, facing the far wall.
const ROOM_H = 4.6;
const FOYER_H = 6;
const WALL_T = 0.3;
const HANG_Y = 1.52;          // centre height of works (museum standard ~1.45–1.55 m)
const ROOM_WALL = '#d8c8ac';  // warm beige
const LABEL_GAP = 0.16;
const DOOR_W = 1.9;
const DOOR_H = 2.9;
const SIGN_W = 3.4;           // the thank-you note in the last room
const CORNER = 0.9;           // bare wall kept free at each corner
const DOOR_CLEAR = 0.6;       // bare wall either side of the doorway
const TRACK_OFF = 1.7;        // track lights run this far out from the wall
const FACADE_EXT = 9;         // the outside of the south wall runs on this far past the room
const SPOT_LEVEL = 0.3; // direct light (spotlights and their painted pools) at 30% of the original
const STRIDE = 1.6; // metres per footstep, roughly (see planSteps)
const MAX_SPEED = 3.2;        // m/s: long walks across the room don't turn into a rush
const MARKER_OFF = 1.6;       // floor points sit this far out from their wall
const FOV = 42;
const OVERVIEW_HFOV = 84;     // horizontal field of view standing in the middle of a room
const MAIN_WALL = 1;          // the far wall, opposite the entrance: faced on entering a room
const TURN_STEP = 90;         // degrees per turn in the middle of a room…
const TURN_STEP_NARROW = 30;  // …and on narrow (portrait) screens, which see too little of a wall to skip whole walls

// Unity-style critically damped spring: smooth, interruptible motion.
function smoothDamp(cur, target, state, key, smoothTime, dt) {
  const omega = 2 / smoothTime;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = cur - target;
  const v = state[key] || 0;
  const temp = (v + omega * change) * dt;
  state[key] = (v - omega * temp) * exp;
  return target + (change + temp) * exp;
}

function wallUV(geometry, scale) {
  const pos = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + pos.getZ(i)) / scale, pos.getY(i) / scale);
  uv.needsUpdate = true;
}

// floor UVs turned 45°, so the herringbone runs diagonally
function floorUV(geometry, span) {
  const pos = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  const c = Math.SQRT1_2;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    uv.setXY(i, (x * c - z * c) / span, (x * c + z * c) / span);
  }
  uv.needsUpdate = true;
}

// the wall (0 west, 1 north, 2 east, 3 south) of a room turned by `yaw` that faces world direction (dx, dz)
function localWall(yaw, dx, dz) {
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  const x = Math.round(c * dx - sn * dz), z = Math.round(sn * dx + c * dz);
  return x < 0 ? 0 : z < 0 ? 1 : x > 0 ? 2 : 3;
}

const ease = (t) => t * t * (3 - 2 * t);
const wrapAngle = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

export class Gallery {
  constructor(container, data, { lang, lowPower = false, onStop, onFocus, onLabel, onCopyEmail, onFootstep, onStopsChanged, onFade, onTurn, baked = null, size = 0 }) {
    this.minSize = size; // rooms at least this large (m)
    this.baked = baked; // BakedRooms, or null for the rooms built in code
    this.container = container;
    this.data = data;
    this.lang = lang;
    this.lowPower = lowPower;
    this.cb = { onStop, onFocus, onLabel, onCopyEmail, onFootstep, onStopsChanged, onFade, onTurn };
    this.works = [];       // placed works, in walking order
    this.spaces = [];      // the rooms, each with its four walls
    this.anchors = [];     // foyer, then per room its doorway view and works, then the thank-you note
    this.stops = [];       // anchors expanded for the current screen shape
    this.exhibits = [];    // things that get a spotlight
    this.markers = [];     // floor points
    this.doorways = [];    // invisible click targets filling the doorways
    this.texts = [];       // redrawn on language change
    this.index = 0;
    // in the middle of a room: the way the visitor faces, in degrees clockwise from the west wall
    // (0 west, 90 north, 180 east, 270 south); whole walls on wide screens, 30° steps on narrow ones
    this.heading = MAIN_WALL * 90;
    this.zoom = 0; // 0 standing back, 1 close (work + label), 2 closer (the painting fills the view)
    this.fadeToken = null;
    this.vel = {};
    this.walkPhase = 0;
    this.lastStepCount = 0;
    this.parallax = { x: 0, y: 0 };
    this.path = [];        // doorways still to pass on the current walk
    this.markerFade = 0;
    this.frameCount = 0;
    this.needsRender = true; // something changed that the camera alone wouldn't show (a texture, text, light)
    this.lastView = { pos: new THREE.Vector3(Infinity, 0, 0), quat: new THREE.Quaternion(), fov: 0 };

    this.initRenderer();
    this.initWorld();
    this.layout();
    this.initLights();
    this.resize();
    this.applyStop(true);
    this.timer = new THREE.Timer();
    this.renderer.setAnimationLoop(() => this.tick());
    window.addEventListener('resize', () => this.resize());
  }

  initRenderer() {
    const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio, this.lowPower ? 1.5 : 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.debug.checkShaderErrors = import.meta.env.DEV; // asking after each one holds up the page
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.95;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    // nothing in the room moves, so shadow maps are only redrawn when a spotlight is re-aimed
    r.shadowMap.autoUpdate = false;
    r.shadowMap.needsUpdate = true;
    this.container.appendChild(r.domElement);
    this.renderer = r;
    this.maxAniso = r.capabilities.getMaxAnisotropy();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1a1714);
    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.24;

    if (this.baked) {
      this.baked.prepareRenderer(r);
      this.scene.environment.dispose();
      this.scene.environment = null; // each baked room reflects itself
    }

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 90);
    this.camPos = new THREE.Vector3(0, 1.6, 4);
    this.camLook = new THREE.Vector3(0, 1.4, 0);  // the point looked at (drives the spotlights)
    this.yaw = 0;
    this.pitch = 0;
    this.fov = FOV;
  }

  initWorld() {
    this.plaster = makePlaster();
    this.wallMaterials = new Map();
    const floorTex = makeHerringbone();
    floorTex.map.anisotropy = this.maxAniso;
    this.floorMat = new THREE.MeshStandardMaterial({
      map: floorTex.map,
      roughnessMap: floorTex.roughness,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 1.5,
    });
    this.floorSpan = floorTex.span;
    this.softShadow = makeSoftShadow();
    this.poolTex = makeLightPool();
    this.markerTex = makeMarker();
    this.skirtingMat = new THREE.MeshStandardMaterial({ color: 0x2b2521, roughness: 0.5 });
    this.ceilingMat = new THREE.MeshStandardMaterial({ color: 0xf1ece4, roughness: 0.95, emissive: 0x58524a });
    this.trackMat = new THREE.MeshStandardMaterial({ color: 0x1d1b19, roughness: 0.4, metalness: 0.4 });
    this.canMat = new THREE.MeshStandardMaterial({ color: 0xe9e6e0, roughness: 0.35, metalness: 0.2 });
    this.lensMat = new THREE.MeshBasicMaterial({ color: 0xfff1da, toneMapped: false });
    this.textureLoader = new THREE.TextureLoader();
  }

  wallMaterial(color) {
    const key = color || ROOM_WALL;
    if (!this.wallMaterials.has(key)) {
      this.wallMaterials.set(key, new THREE.MeshStandardMaterial({
        color: new THREE.Color(key),
        map: this.plaster.map,
        bumpMap: this.plaster.bump,
        bumpScale: 0.6,
        roughness: 0.92,
        envMapIntensity: 0.6,
      }));
    }
    return this.wallMaterials.get(key);
  }

  // ---------- walls ----------
  // a wall of a room (`space`), placed in the room's frame
  makeWall(space, id, origin, yaw, length, reach) {
    const group = new THREE.Group();
    group.position.copy(origin);
    group.rotation.y = yaw;
    (space ? space.group : this.scene).add(group);
    group.updateMatrixWorld(true);
    const wy = (space ? space.yaw : 0) + yaw;
    const normal = new THREE.Vector3(Math.sin(wy), 0, Math.cos(wy));
    return {
      id, group, yaw, length, normal, space,
      reach,          // how far back a visitor can stand from this wall
      works: [],
      toWorld: (x, y, z) => group.localToWorld(new THREE.Vector3(x, y, z)),
    };
  }

  // a run of wall from x0 to x1 (local), y0 to y1; back: how far its face stands back from the room
  wallBox(wall, x0, x1, y0, y1, color, back = 0) {
    const w = x1 - x0, h = y1 - y0;
    const geo = new THREE.BoxGeometry(w, h, WALL_T - back);
    geo.translate(x0 + w / 2, y0 + h / 2, -(WALL_T + back) / 2);
    wallUV(geo, 1.6);
    const m = new THREE.Mesh(geo, this.wallMaterial(color));
    m.receiveShadow = true;
    wall.group.add(m);
    this.occluders.push(m);
  }

  skirting(wall, x0, x1) {
    const bb = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.13, 0.018), this.skirtingMat);
    bb.position.set((x0 + x1) / 2, 0.065, 0.009);
    bb.receiveShadow = true;
    wall.group.add(bb);
  }

  decal(wall, mesh, z) {
    mesh.material.polygonOffset = true;
    mesh.material.polygonOffsetFactor = -1;
    mesh.material.polygonOffsetUnits = -4 * (z + 1);
    wall.group.add(mesh);
  }

  addContactShadow(wall, x, y, w, h) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w + 0.12, h + 0.14),
      new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: this.softShadow, transparent: true, opacity: 0.32, depthWrite: false }),
    );
    m.position.set(x, y - 0.025, 0.001);
    this.decal(wall, m, 1);
  }

  // the wash of light a track spotlight throws on the wall
  addPool(wall, x, y, size, soft, roomH) {
    const w = size + (soft ? 1.8 : 1.3);
    const h = Math.min(w * 1.75, roomH * 1.2);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        map: this.poolTex, color: new THREE.Color(0xffdcb4).multiplyScalar((soft ? 0.2 : 0.26) * SPOT_LEVEL),
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false,
      }),
    );
    m.position.set(x, y + 0.12, 0.0015);
    this.decal(wall, m, 2);
  }

  addText(wall, build, x, yTop, opts) {
    const api = createWallText(build(this.lang), opts);
    const place = () => {
      const offset = opts.align === 'center' ? 0 : api.widthM / 2;
      api.mesh.position.set(x + offset, yTop - api.heightM / 2, 0.002);
    };
    place();
    wall.group.add(api.mesh);
    this.texts.push({ redraw: (l) => { api.set(build(l)); place(); } });
    return api;
  }

  addExhibit(wall, x, y, size, extra = {}) {
    const ex = { wall, pos: wall.toWorld(x, y, 0), normal: wall.normal.clone(), size, ...extra };
    this.exhibits.push(ex);
    return ex;
  }

  // ---------- layout ----------
  // Rooms follow the content's room folders, laid out in a snake of columns two rooms tall
  // (1 below to 2, right to 3, up to 4, right to 5 …). Every room is the same square, built in its own
  // frame: you always come in through its south wall; the exit is the wall facing the next room.
  // The foyer lies outside room 1, which you enter from the west.
  layout() {
    this.occluders = []; // walls: clicks and hovers stop at them (see firstHit)
    this.spaces = [];
    const rooms = this.data.rooms.filter((r) => r.works.length);
    const n = rooms.length;
    const cell = (k) => { const col = Math.floor(k / 2), r = k % 2; return { col, row: col % 2 === 0 ? r : 1 - r }; };
    const plans = rooms.map((room, k) => {
      const c = cell(k);
      const prev = k > 0 ? cell(k - 1) : { col: c.col - 1, row: c.row };
      const next = cell(k + 1);
      const yaw = Math.atan2(prev.col - c.col, prev.row - c.row); // the entrance faces the way you came from
      const exitWall = localWall(yaw, next.col - c.col, next.row - c.row);
      const items = room.works.map((w) => this.measureWork(w, room));
      return { room, k, c, yaw, exitWall, last: k === n - 1, ...this.planRoom(items, exitWall, k === n - 1) };
    });
    let S = Math.max(9, this.minSize, ...plans.map((p) => p.need));
    if (this.baked) S = this.baked.size(S, plans.map((p) => this.doorsOf(p)));
    this.S = S;
    const P = S + 2 * WALL_T; // rooms stand back to back, their walls touching
    this.gridCols = plans.length ? plans.at(-1).c.col + 1 : 1;

    for (const p of plans) {
      const group = new THREE.Group();
      group.position.set(p.c.col * P, 0, p.c.row * P);
      group.rotation.y = p.yaw;
      this.scene.add(group);
      group.updateMatrixWorld(true);
      const space = {
        index: p.k, room: p.room, group, yaw: p.yaw, exitWall: p.exitWall, last: p.last, doorW: p.doorW,
        toWorld: (x, y, z) => group.localToWorld(new THREE.Vector3(x, y, z)),
      };
      const mk = (id, ox, oz, yaw) => this.makeWall(space, id, new THREE.Vector3(ox, 0, oz), yaw, S, S - 1.2);
      space.walls = [
        mk('west', -S / 2, S / 2, Math.PI / 2),
        mk('north', -S / 2, -S / 2, 0),
        mk('east', S / 2, -S / 2, -Math.PI / 2),
        mk('south', S / 2, S / 2, Math.PI),
      ];
      space.walls.forEach((w, i) => { w.order = i; });
      this.spaces.push(space);
      this.anchors.push({ type: 'overview', space });

      // works, spread evenly over their part of a wall, placed in walking order
      for (const part of p.parts) {
        const dw = p.doorW[part.wall];
        const x0 = part.side === 'B' ? S / 2 + dw / 2 + DOOR_CLEAR : CORNER;
        const x1 = part.side === 'A' ? S / 2 - dw / 2 - DOOR_CLEAR : S - CORNER;
        const used = part.items.reduce((s, it) => s + it.bayW, 0);
        const gap = part.items.length ? (x1 - x0 - used) / part.items.length : 0;
        let x = x0 + gap / 2;
        for (const it of part.items) { it.x = x; it.wallIdx = part.wall; x += it.bayW + gap; }
      }
      for (const it of p.walk) this.placeWork(it, space.walls[it.wallIdx], it.x, it.bayW);
    }

    this.buildSignoff();
    this.buildShell();
    this.buildFoyer();
  }

  // the walls of a room that have a doorway (the last room's far wall holds the thank-you note)
  doorsOf({ exitWall, last }) { return last ? [3] : [exitWall, 3]; }

  /** what a bake of this room's bounced light depends on (REBAKE): a bake with another key no longer fits */
  bakeKey(space) {
    const works = this.works.filter((w) => w.space === space).map(({ data: d, wall, px, cy }) =>
      [d.image.hash, d.sizeCm.w, d.sizeCm.h, d.frame, d.matCm, d.wall, wall.order, px.toFixed(2), cy.toFixed(2)]);
    return JSON.stringify([1, this.S.toFixed(2), this.doorsOf(space), works]);
  }

  measureWork(work, room) {
    const wM = work.sizeCm.w / 100, hM = work.sizeCm.h / 100;
    const mat = work.matCm != null ? work.matCm / 100 : null;
    const frame = this.baked ? this.baked.frames.build(work.frame, wM, hM, { mat }) : buildFrame(work.frame, wM, hM, mat);
    const label = createLabel(work, this.lang);
    const contentW = frame.outerW + LABEL_GAP + label.widthM;
    const bayW = Math.max(contentW + 1.5, 3.0);
    return { work, room, frame, label, contentW, bayW };
  }

  // How many works each wall of a room takes, and in what order they are walked past.
  // A wall with a door (or, in the last room, the thank-you note) takes two, one each side;
  // a back wall without a door takes three; the side walls share whatever is left.
  // The walk goes round from the entrance so that the exit comes as late as possible.
  planRoom(items, exitWall, last) {
    const doorW = { 3: DOOR_W, [exitWall]: last ? SIGN_W : DOOR_W };
    const isDoor = (i) => doorW[i] != null;
    const counts = [0, 0, 0, 0];
    let left = items.length;
    const give = (i, k) => { const g = Math.min(k, left); counts[i] += g; left -= g; };
    if (!isDoor(1)) give(1, 3);
    give(3, 2);
    give(exitWall, 2);
    const sides = [0, 2].filter((i) => !isDoor(i));
    const pool = sides.length ? sides : [0, 1, 2].filter((i) => !isDoor(i));
    for (let j = 0; left > 0; j++) give(pool[j % pool.length], 1);

    // parts of walls, clockwise from just past the entrance door; slots in each run left to right
    const split = (i) => { const a = Math.ceil(counts[i] / 2); return [{ wall: i, side: 'A', count: a }, { wall: i, side: 'B', count: counts[i] - a }]; };
    const partsOf = (i) => (isDoor(i) ? split(i) : [{ wall: i, count: counts[i] }]);
    const [southA, southB] = split(3);
    const parts = [southB, ...partsOf(0), ...partsOf(1), ...partsOf(2), southA];
    const slots = parts.flatMap((part) => Array.from({ length: part.count }, () => part));
    if (exitWall === 0) slots.reverse(); // exit on the left: go round anticlockwise
    parts.forEach((part) => { part.items = []; });
    const walk = items.map((it, i) => { const part = slots[i]; part.items.push(it); return it; });
    // walking anticlockwise meets each part's works right to left: keep them in x order on the wall
    if (exitWall === 0) parts.forEach((part) => part.items.reverse());

    const len = (list) => list.reduce((s, it) => s + it.bayW, 0);
    let need = 0;
    for (const i of [0, 1, 2, 3]) {
      const ps = parts.filter((p) => p.wall === i);
      need = Math.max(need, isDoor(i)
        ? 2 * (Math.max(...ps.map((p) => len(p.items))) + doorW[i] / 2 + DOOR_CLEAR + CORNER)
        : len(ps[0].items) + 2 * CORNER);
    }
    return { need, parts, walk, doorW };
  }

  placeWork(it, wall, x, bayW) {
    const { work, room, frame, label, contentW } = it;
    const x0 = x + (bayW - contentW) / 2;
    const cy = Math.max(HANG_Y, frame.outerH / 2 + 0.55);
    const px = x0 + frame.outerW / 2;

    frame.group.position.set(px, cy, 0);
    frame.group.userData.workIndex = this.works.length;
    wall.group.add(frame.group);
    if (!this.baked) this.addContactShadow(wall, px, cy, frame.outerW, frame.outerH);

    if (work.wall && !this.baked) {
      // a work can ask for its own wall colour: a painted panel the width of its bay
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(bayW, ROOM_H), this.wallMaterial(work.wall));
      panel.position.set(x + bayW / 2, ROOM_H / 2, 0.0005);
      panel.receiveShadow = true;
      this.decal(wall, panel, 0);
    }

    const lx = x0 + frame.outerW + LABEL_GAP + label.widthM / 2;
    const placeLabel = () => {
      // museum habit: the label's bottom lines up with the frame's bottom edge
      const bottom = Math.max(cy - frame.outerH / 2, 0.95);
      label.mesh.position.set(lx, bottom + label.heightM / 2, 0.002);
    };
    placeLabel();
    wall.group.add(label.mesh);
    this.texts.push({ redraw: (l) => { label.redraw(l); placeLabel(); } });

    const entry = {
      data: work, room, frame, label, px, cy, wall, space: wall.space,
      cx: x0 + contentW / 2, contentW,
      loaded: 'none',
      panel: work.wall ? { x: x + bayW / 2, width: bayW, colour: work.wall } : null,
    };
    entry.order = this.works.length;
    this.works.push(entry);
    wall.works.push(entry);
    this.anchors.push({ type: 'work', work: entry, wall, space: wall.space, cx: entry.cx, viewW: bayW * 0.98, viewH: frame.outerH + 1.25, lookY: cy - 0.06 });
    const size = Math.max(frame.outerW, frame.outerH);
    entry.exhibit = this.addExhibit(wall, px, cy, size, { work: entry, track: true });
    if (!this.baked) this.addPool(wall, px, cy, size, false, ROOM_H);
  }

  // The thank-you note on the last room's far wall, where a door to the next room would be.
  // Clicking the email address copies it.
  buildSignoff() {
    const space = this.spaces.at(-1);
    if (!space) return;
    const wall = space.walls[space.exitWall];
    const cx = wall.length / 2;
    const { about } = this.data;
    const note = this.addText(wall, (l) => [
      { text: l === 'uk' ? 'Дякую, що завітали' : 'Thank you for visiting', family: SERIF, size: 0.27, weight: 500, color: '#24201c' },
      { text: l === 'uk' ? 'Буду рада вашому листу' : 'I would love to hear from you', family: SERIF, size: 0.105, style: 'italic', color: '#5c544b', gap: 0.07 },
    ], cx, 2.5, { width: SIGN_W, align: 'center' });
    if (about.email) {
      const email = this.addText(wall, (l) => [
        { text: about.email, family: SANS, size: 0.1, weight: 500, color: '#2a2622' },
        { text: (l === 'uk' ? 'натисніть, щоб скопіювати' : 'click to copy').toUpperCase(), family: SANS, size: 0.038, weight: 500, color: '#8a8176', tracking: 6, gap: 0.035 },
      ], cx, 1.72, { width: SIGN_W, align: 'center' });
      this.emailMesh = email.mesh;
    }
    this.addExhibit(wall, cx, 2.0, SIGN_W - 0.6, { track: true, soft: true });
    if (!this.baked) this.addPool(wall, cx, 1.95, SIGN_W - 0.6, true, ROOM_H);
    this.sign = { wall, x: cx, y: 2.0, size: SIGN_W - 0.6, meshes: [note.mesh, this.emailMesh].filter(Boolean) };
    this.anchors.push({ type: 'signoff', wall, space, cx, viewW: SIGN_W + 1.6, viewH: 2.4, lookY: 2.0 });
  }

  // a wall from x0 to x1 (local) up to height h, with a doorway of width dw in its middle
  doorWall(wall, x0, x1, h, dw) {
    const L = wall.length, d0 = L / 2 - dw / 2, d1 = L / 2 + dw / 2;
    this.wallBox(wall, x0, d0, 0, h);
    this.wallBox(wall, d1, x1, 0, h);
    this.wallBox(wall, d0, d1, DOOR_H, h);
    this.skirting(wall, Math.max(x0, 0), d0);
    this.skirting(wall, d1, Math.min(x1, L));
    this.doorCasing(wall, d0, d1);
  }

  // a dark casing round a doorway from x0 to x1 (local)
  doorCasing(wall, x0, x1) {
    const piece = (w, h, x, y) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.03), this.skirtingMat);
      m.position.set(x, y, 0.015);
      wall.group.add(m);
    };
    piece(0.07, DOOR_H + 0.07, x0 - 0.035, (DOOR_H + 0.07) / 2);
    piece(0.07, DOOR_H + 0.07, x1 + 0.035, (DOOR_H + 0.07) / 2);
    piece(x1 - x0 + 0.14, 0.07, (x0 + x1) / 2, DOOR_H + 0.035);
  }

  // walls, doorways, floor, ceilings, tracks and floor points
  buildShell() {
    const S = this.S;
    if (this.baked) {
      const worksIn = (space) => this.works.filter((w) => w.space === space);
      const lamps = Math.max(0, ...this.spaces.map((s) => worksIn(s).length + (s.last ? 1 : 0)));
      for (const space of this.spaces) {
        this.occluders.push(this.baked.build(space, this.doorsOf(space), worksIn(space), space.last ? [this.sign] : [], lamps, this.bakeKey(space)));
      }
    } else for (const space of this.spaces) {
      const first = space.index === 0;
      for (const wall of space.walls) {
        const L = wall.length;
        const h = ROOM_H + 0.05;
        if (wall.order === 3) {
          // the entrance wall covers both south corners. Room 1's runs on past the room to the left
          // and up to the foyer height: outside, it is the entrance facade.
          if (first) this.doorWall(wall, -WALL_T, L + WALL_T + FACADE_EXT, FOYER_H, DOOR_W);
          else this.doorWall(wall, -WALL_T, L + WALL_T, h, DOOR_W);
        } else {
          // a side wall stopping short of the south corners leaves no end face flush with the facade
          const x0 = wall.order === 0 ? 0 : -WALL_T;
          const x1 = wall.order === 2 ? L : L + WALL_T;
          if (wall.order === space.exitWall && !space.last) this.doorWall(wall, x0, x1, h, DOOR_W);
          else { this.wallBox(wall, x0, x1, 0, h); this.skirting(wall, 0, L); }
        }
        // track along the wall, at the ceiling
        const track = new THREE.Mesh(new THREE.BoxGeometry(Math.max(L - 2 * CORNER + 0.6, 0.5), 0.035, 0.035), this.trackMat);
        track.position.set(L / 2, ROOM_H - 0.03, TRACK_OFF);
        wall.group.add(track);
      }
      const ceil = new THREE.Mesh(new THREE.PlaneGeometry(S + 0.4, S + 0.4), this.ceilingMat);
      ceil.rotation.x = Math.PI / 2;
      ceil.position.set(0, ROOM_H, 0);
      space.group.add(ceil);
    }

    // the entrance hall outside room 1's door: a ceiling and three plain walls. It reaches from the
    // facade's far (left) end to room 1's corner, so the next room along stays out of it.
    const first = this.spaces[0];
    if (first && !this.baked) {
      const hallD = 12, xl = -(S / 2 + WALL_T + FACADE_EXT), xr = S / 2 + WALL_T;
      const hallW = xr - xl, hx = (xl + xr) / 2;
      const z0 = S / 2 + WALL_T;
      const hall = (w, h, d, x, y, z, mat) => {
        const g = new THREE.BoxGeometry(w, h, d);
        wallUV(g, 1.6);
        const m = new THREE.Mesh(g, mat);
        m.position.set(x, y, z);
        m.receiveShadow = true;
        first.group.add(m);
        this.occluders.push(m);
      };
      hall(hallW, 0.2, hallD, hx, FOYER_H + 0.1, z0 + hallD / 2, this.ceilingMat);
      hall(hallW, FOYER_H, 0.3, hx, FOYER_H / 2, z0 + hallD + 0.15, this.wallMaterial());
      hall(0.3, FOYER_H, hallD, xl - 0.15, FOYER_H / 2, z0 + hallD / 2, this.wallMaterial());
      hall(0.3, FOYER_H, hallD, xr + 0.15, FOYER_H / 2, z0 + hallD / 2, this.wallMaterial());
    }

    // floor: one big sheet under every room and the hall (the baked ones bring their own)
    const P = S + 2 * WALL_T;
    const fx0 = -P / 2 - 16, fx1 = (this.gridCols - 1) * P + P / 2 + 2;
    const fz0 = -P / 2 - FACADE_EXT - 3, fz1 = P * 1.5 + 2;
    const floorGeo = new THREE.PlaneGeometry(fx1 - fx0, fz1 - fz0);
    floorGeo.rotateX(-Math.PI / 2);
    floorGeo.translate((fx0 + fx1) / 2, 0, (fz0 + fz1) / 2);
    floorUV(floorGeo, this.floorSpan);
    const floor = new THREE.Mesh(floorGeo, this.floorMat);
    floor.receiveShadow = true;
    if (!this.baked) this.scene.add(floor);

    // track spotlights: one can per work, aimed at it
    const canGeo = new THREE.CylinderGeometry(0.05, 0.06, 0.2, 20);
    canGeo.rotateX(Math.PI / 2);
    const lensGeo = new THREE.CircleGeometry(0.043, 20);
    const stemGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.14, 8);
    for (const ex of this.baked ? [] : this.exhibits.filter((e) => e.track)) {
      const p = ex.pos.clone().addScaledVector(ex.normal, TRACK_OFF);
      p.y = ROOM_H - 0.03;
      const stem = new THREE.Mesh(stemGeo, this.trackMat);
      stem.position.set(p.x, p.y - 0.07, p.z);
      this.scene.add(stem);
      const can = new THREE.Group();
      can.position.set(p.x, p.y - 0.17, p.z);
      can.lookAt(ex.pos);
      const body = new THREE.Mesh(canGeo, this.canMat);
      can.add(body);
      const lens = new THREE.Mesh(lensGeo, this.lensMat);
      lens.position.z = 0.101;
      can.add(lens);
      this.scene.add(can);
      ex.lightPos = can.position.clone();
    }

    // floor points: one in front of every work, and one in each doorway between rooms (seen from both
    // rooms; it leads to the other one). Room 1's entrance has one just outside, in the entrance hall:
    // from the entrance it leads in, from room 1 back out. (`null` stands for the entrance.)
    const spots = this.works.map((w) => ({ p: w.wall.toWorld(w.px, 0, MARKER_OFF), work: w, spaces: [w.space] }));
    for (const sp of this.spaces) {
      const next = this.spaces[sp.index + 1];
      if (next) spots.push({ p: this.doorPoint(sp, sp.exitWall, -WALL_T), spaces: [sp, next], door: (here) => (here === sp ? next : sp).stopIndex });
    }
    if (first) spots.push({ p: this.doorPoint(first, 3, -WALL_T - 1.1), spaces: [first, null], door: (here) => (here === first ? 0 : first.stopIndex) });
    // the doorways themselves can be clicked too: an invisible pane in each opening, leading the same way
    const pane = new THREE.PlaneGeometry(DOOR_W, DOOR_H);
    for (const s of spots.filter((x) => x.door)) {
      const [a, b] = s.spaces;
      const wall = a.walls[b === null ? 3 : a.exitWall];
      const m = new THREE.Mesh(pane, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      m.position.set(wall.length / 2, DOOR_H / 2, -WALL_T / 2);
      m.visible = false; // never drawn; rays still find it
      Object.assign(m.userData, { spaces: s.spaces, door: s.door });
      wall.group.add(m);
      this.doorways.push(m);
    }
    for (const { p, work, spaces, door } of spots) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(0.62, 0.62),
        new THREE.MeshBasicMaterial({ map: this.markerTex, transparent: true, depthWrite: false, toneMapped: false, opacity: 0 }),
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(p.x, 0.012, p.z);
      m.renderOrder = 2;
      Object.assign(m.userData, { work, spaces, door });
      m.visible = false;
      this.scene.add(m);
      this.markers.push(m);
    }
  }

  // the entrance: name, tagline, signature, photo, as in version 1
  buildFoyer() {
    const { about } = this.data;
    const S = this.S;
    const first = this.spaces[0];
    const introW = 5.2;
    // the entrance wall is the outside of room 1's south wall, its right edge a little left of the door
    const ox = -DOOR_W / 2 - 0.9 - introW;
    const foyer = this.makeWall(first, 'foyer', new THREE.Vector3(ox, 0, S / 2 + WALL_T), 0, introW, 9);
    foyer.space = null; // outside every room
    this.foyer = foyer;
    const doorL = -DOOR_W / 2 - ox, doorR = DOOR_W / 2 - ox; // the doorway, in this wall's coordinates
    if (!this.baked) {
      this.skirting(foyer, -(S / 2 + WALL_T + FACADE_EXT) - ox, doorL);
      this.skirting(foyer, doorR, S / 2 + WALL_T - ox);
      this.doorCasing(foyer, doorL, doorR);
    }

    const k = this.baked ? 1.25 : 1; // letters: raised bronze ones on the limestone, or lettering on plaster
    const ink = this.baked ? ['#3a2a1d', '#3a2a1d', '#3a2a1d'] : ['#6d655b', '#24201c', '#5c544b'];
    const name = this.addText(foyer, (l) => [
      { text: about.tagline[l].toUpperCase(), family: SANS, size: 0.06 * k, weight: 500, color: ink[0], tracking: 10 },
      { text: about.name[l], family: SERIF, size: 0.34 * k, weight: 500, color: ink[1], gap: 0.05 },
      { text: l === 'uk' ? 'Портфоліо' : 'Portfolio', family: SERIF, size: 0.12 * k, style: 'italic', color: ink[2], gap: 0.02 },
    ], 0.55, 2.2, { width: this.baked ? 3.1 : 2.8 });
    let sig = null;
    if (about.signature) {
      sig = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.8, depthWrite: false }));
      this.textureLoader.load(about.signature, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        sig.material.map = t;
        sig.material.needsUpdate = true;
        const a = t.image.width / t.image.height;
        sig.scale.set(0.9, 0.9 / a, 1);
        this.baked?.refit();
        this.needsRender = true;
      });
      sig.position.set(1.2, 1.15, 0.003);
      foyer.group.add(sig);
    }
    // portrait of the artist (placeholder until a photo is supplied)
    const face = { wall: foyer, x: 4.05, y: HANG_Y + 0.1, w: 0.46, h: 0.6 };
    const portrait = this.baked ? this.baked.frames.build('oak-thin', face.w, face.h, { mat: 0.05 }) : buildFrame('oak-thin', face.w, face.h, 0.05);
    portrait.group.position.set(face.x, face.y, 0);
    foyer.group.add(portrait.group);
    if (this.baked) {
      const out = this.baked.hall.stoneOut, raised = raiseLetters(name, { wall: out });
      if (sig) sig.position.z += out;
      this.occluders.push(...this.baked.buildHall(first, { face: { ...face, frame: portrait, map: this.placeholderPortrait(about.name.en) }, name: { wall: foyer, x: 1.8, meshes: raised.meshes, raised }, signature: sig }));
      if (about.photo) this.loadInto(portrait.picture, about.photo.large, (t) => this.baked.setPortrait(t), undefined, true);
    } else {
      this.addContactShadow(foyer, face.x, face.y, portrait.outerW, portrait.outerH);
      if (about.photo) this.loadInto(portrait.picture, about.photo.large);
      else portrait.picture.material.map = this.placeholderPortrait(about.name.en);
      portrait.picture.material.needsUpdate = true;
      this.addExhibit(foyer, face.x, face.y, 0.8);
      this.addExhibit(foyer, 1.9, 1.75, 2.4, { soft: true });
      for (const ex of this.exhibits.filter((e) => e.wall === foyer)) {
        ex.lightPos = ex.pos.clone().addScaledVector(ex.normal, 1.75);
        ex.lightPos.y = 3.9;
      }
    }

    // the view takes in the doorway beside the wall: clicking it goes in
    this.anchors.unshift({
      type: 'intro', wall: foyer, cx: (0.1 + doorR + 0.7) / 2, viewW: doorR + 0.6, viewH: 2.9, lookY: HANG_Y + 0.15,
      // on narrow (portrait) screens the entrance is seen in steps along it: the name, the photo, the doorway
      parts: [
        { cx: 1.95, viewW: 3.1, viewH: 2.2, lookY: HANG_Y + 0.2 },
        { cx: 4.05, viewW: 1.3, viewH: 1.8, lookY: HANG_Y + 0.1 },
        { cx: (doorL + doorR) / 2, viewW: DOOR_W + 0.8, viewH: DOOR_H + 0.6, lookY: 1.5 },
      ],
    });
  }

  placeholderPortrait(name) {
    const c = document.createElement('canvas');
    c.width = 460; c.height = 600;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 600);
    grd.addColorStop(0, '#cfc7ba');
    grd.addColorStop(1, '#b3a999');
    g.fillStyle = grd;
    g.fillRect(0, 0, 460, 600);
    g.fillStyle = 'rgba(70,60,50,0.55)';
    g.font = `500 150px ${SERIF}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const initials = name.split(/\s+/).map((s) => s[0]).join('').slice(0, 2);
    g.fillText(initials, 230, 280);
    g.font = `500 24px ${SANS}`;
    g.fillText('PHOTO', 230, 400);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  // ---------- lights ----------
  // Every work has a painted-on pool of light (cheap, always on). A small set of real
  // shadow-casting spotlights follows the visitor, giving nearby frames their highlights and shadows.
  initLights() {
    this.spots = [];
    if (this.baked) return; // the baked rooms carry their own light
    this.scene.add(new THREE.HemisphereLight(0xfff1e0, 0x6a4c34, 0.75));
    this.scene.add(new THREE.AmbientLight(0xfff0e0, 0.12));
    const n = this.lowPower ? 3 : 5;
    for (let i = 0; i < n; i++) {
      const s = new THREE.SpotLight(0xffeedd, 0, 0, 0.4, 0.55, 2);
      s.castShadow = true;
      s.shadow.mapSize.set(this.lowPower ? 1024 : 2048, this.lowPower ? 1024 : 2048);
      s.shadow.bias = -0.0002;
      s.shadow.normalBias = 0.015;
      s.shadow.radius = 6;
      s.shadow.blurSamples = 16;
      s.shadow.camera.near = 0.5;
      s.shadow.camera.far = 9;
      this.scene.add(s);
      this.scene.add(s.target);
      s.userData = { exhibit: null, level: 0, full: 0 };
      this.spots.push(s);
    }
  }

  // which room a point is in: a space index, or -1 outside them all (the entrance)
  regionOf(p) {
    const half = this.S / 2 + WALL_T;
    for (const s of this.spaces) {
      const l = s.group.worldToLocal(p.clone());
      if (Math.abs(l.x) <= half && Math.abs(l.z) <= half) return s.index;
    }
    return -1;
  }

  updateSpots(dt) {
    if (this.baked) return;
    const focus = this.camLook;
    // only light what is in the room the visitor stands in: light doesn't pass through walls
    const here = this.regionOf(this.camPos);
    const nearest = this.exhibits.filter((e) => (e.wall.space ? e.wall.space.index : -1) === here)
      .sort((a, b) => a.pos.distanceToSquared(focus) - b.pos.distanceToSquared(focus))
      .slice(0, this.spots.length);
    const free = this.spots.filter((s) => !nearest.includes(s.userData.exhibit));
    for (const ex of nearest) {
      if (this.spots.some((s) => s.userData.exhibit === ex)) continue;
      const s = free.shift();
      s.userData.exhibit = ex;
      s.userData.level = 0; // fade in, so a re-aimed light doesn't pop
      s.position.copy(ex.lightPos);
      s.target.position.copy(ex.pos).y -= 0.04;
      const d = ex.lightPos.distanceTo(ex.pos);
      const reach = ex.size / 2 + (ex.soft ? 0.6 : 0.3);
      s.angle = Math.min(Math.atan(reach / d) * 1.15, 1.0);
      s.penumbra = ex.soft ? 0.9 : 0.55;
      s.userData.full = (ex.wall === this.foyer ? (ex.soft ? 2.4 : 4) : 1.6) * d * d * SPOT_LEVEL;
      s.shadow.camera.updateProjectionMatrix();
      this.renderer.shadowMap.needsUpdate = true;
    }
    for (const s of this.spots) {
      if (!nearest.includes(s.userData.exhibit)) { s.userData.exhibit = null; s.userData.full = 0; }
      if (s.userData.level < 1) s.userData.level = Math.min(1, s.userData.level + dt / 0.5);
      s.intensity = s.userData.full * ease(s.userData.level);
    }
  }

  // ---------- stops ----------
  get narrow() { return this.camera.aspect < 0.9; }

  // in walking order: the entrance, then for every room its doorway view and its works, then the thank-you note
  buildStops() {
    const current = this.stops[this.index];
    this.stops = [];
    for (const a of this.anchors) {
      if (a.type === 'intro' && this.narrow && a.parts) a.parts.forEach((p, k) => this.stops.push({ ...a, ...p, anchor: a, part: k }));
      else this.stops.push({ ...a, anchor: a, part: 0 });
    }
    this.spaces.forEach((s) => { s.stopIndex = this.stops.findIndex((st) => st.type === 'overview' && st.space === s); });
    this.overviewIndex = this.spaces[0]?.stopIndex ?? 0;
    this.works.forEach((w) => { w.stopIndex = this.stops.findIndex((s) => s.work === w); });
    if (current) {
      const i = this.stops.findIndex((s) => s.anchor === current.anchor && s.part === Math.min(current.part, (s.anchor.parts?.length ?? 1) - 1));
      this.index = Math.max(0, i);
    }
    this.cb.onStopsChanged?.(this.stops, this.index);
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    const wasNarrow = this.stops.length ? this.narrow : null;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (wasNarrow !== this.narrow) {
      this.buildStops();
      if (!this.narrow) this.facing = this.facing; // wide again: square up to the nearest wall
    }
    this.applyStop(false);
    this.needsRender = true;
  }

  distanceFor(viewW, viewH) {
    const t = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    return Math.max(viewH / 2 / t, viewW / 2 / (t * this.camera.aspect));
  }

  overviewFov() {
    const h = THREE.MathUtils.degToRad(OVERVIEW_HFOV / 2);
    return THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(h) / this.camera.aspect)), 46, this.narrow ? 70 : 84);
  }

  // where the camera stands and looks for a stop, in world space
  viewFor(stop) {
    if (stop.type === 'overview') {
      // in the middle of the room, facing the way of `heading`, with a gentle parallax from the mouse
      const px = -this.parallax.x * 0.22, py = -this.parallax.y * 0.08;
      const a = THREE.MathUtils.degToRad(this.heading), r = this.S / 2;
      const pos = stop.space.toWorld(0, 1.62 + py, 0);
      const look = stop.space.toWorld(-Math.cos(a) * r, 1.4, -Math.sin(a) * r);
      const side = new THREE.Vector3().subVectors(look, pos).setY(0).normalize();
      pos.add(new THREE.Vector3(-side.z, 0, side.x).multiplyScalar(px));
      return { pos, look, fov: this.overviewFov() };
    }
    const wall = stop.wall;
    let v;
    if (this.zoom === 2 && stop.type === 'work') {
      // closer still: the framed painting alone fills the view
      const e = stop.work;
      const m = this.narrow ? 1.04 : 1.1;
      const d = Math.max(this.distanceFor(e.frame.outerW * m, e.frame.outerH * m) + e.frame.depth, 0.35);
      v = { x: e.px, y: e.cy, d, lookY: e.cy };
    } else if (this.focused && stop.type === 'work') {
      const e = stop.work;
      // the painting with its label beside it, on phones too (tap the label to read it on screen)
      const h = Math.max(e.frame.outerH, e.label.heightM) + 0.22;
      const d = Math.max(this.distanceFor(e.contentW + (this.narrow ? 0.16 : 0.3), h), 0.6);
      v = { x: e.cx, y: e.cy + 0.01, d, lookY: e.cy };
    } else if (this.narrow && stop.type === 'work') {
      const e = stop.work;
      const d = THREE.MathUtils.clamp(this.distanceFor(e.contentW + 0.45, e.frame.outerH + 1), 2.2, 7.5);
      v = { x: e.cx, y: 1.5, d, lookY: stop.lookY - 0.1 };
    } else {
      // stand far enough back that a strip of floor shows below the wall
      const lookY = stop.lookY - 0.36;
      const t = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
      const floorD = (lookY + 0.3) / t;
      const d = THREE.MathUtils.clamp(Math.max(this.distanceFor(stop.viewW, stop.viewH), floorD), 2.6, this.narrow ? 10 : 7.5);
      v = { x: stop.cx, y: 1.5, d, lookY };
    }
    v.d = Math.min(v.d, wall.reach);
    return { pos: wall.toWorld(v.x, v.y, v.d), look: wall.toWorld(v.x, v.lookY, 0), fov: FOV };
  }

  applyStop(jump) {
    const stop = this.stops[this.index];
    if (!stop || (this.fadeToken && !jump)) return; // hold still while fading to dark
    if (jump) this.path = [];
    this.target = this.path[0] || this.viewFor(stop);
    if (jump) this.snap();
  }

  // ---------- moving ----------
  // Every move is a walk. Between rooms (and between the entrance and room 1) it passes through the doorways.

  // a point on a room's door axis: `out` metres into the room (negative: out through the wall)
  doorPoint(space, wallIdx, out) {
    const w = space.walls[wallIdx];
    return w.toWorld(w.length / 2, 1.6, out);
  }

  // waypoints from one space to another (-1 = the entrance outside), door by door
  route(from, to) {
    const pts = [];
    const sp = this.spaces;
    if (to > from) {
      for (let r = from; r < to; r++) {
        if (r >= 0) pts.push(this.doorPoint(sp[r], sp[r].exitWall, 1.0));
        pts.push(this.doorPoint(sp[r + 1], 3, -0.25));
      }
    } else {
      for (let r = from; r > to; r--) {
        pts.push(this.doorPoint(sp[r], 3, 1.0));
        pts.push(r > 0 ? this.doorPoint(sp[r - 1], sp[r - 1].exitWall, 1.0) : this.doorPoint(sp[0], 3, -1.2));
      }
    }
    return pts;
  }

  // works in the same room, on the same or a neighbouring wall: a click there walks up close at once
  nearby(from, to) {
    if (!from || !to || from.type !== 'work' || to.type !== 'work' || from.space !== to.space) return false;
    if (from.wall === to.wall) return true;
    const d = (to.wall.order - from.wall.order + 4) % 4;
    return d === 1 || d === 3;
  }

  // `facing`: for a room's middle, the wall to face (the far wall unless said otherwise)
  go(index, { jump = false, arrive = false, facing = MAIN_WALL } = {}) {
    const i = THREE.MathUtils.clamp(index, 0, this.stops.length - 1);
    if (i !== this.index && this.focused) this.setFocus(false, false);
    const to = this.stops[i];
    this.index = i;
    this.path = [];
    this.fadeToken = null;
    if (to.type === 'overview') this.facing = facing;
    const from = this.regionOf(this.camPos), toRegion = to.space ? to.space.index : -1;
    if (!jump && Math.abs(toRegion - from) >= 2 && this.cb.onFade) {
      // a long way (through other rooms): fade to dark, move there, fade back in
      const token = (this.fadeToken = {});
      this.target = { pos: this.camPos.clone(), look: this.camLook.clone(), fov: this.fov };
      this.cb.onFade(() => {
        if (this.fadeToken !== token) return false;
        this.fadeToken = null;
        this.applyStop(true);
        this.backOff(0.7);
        this.planSteps(to);
        this.frameCount = 0;
        return true;
      });
      this.cb.onStop?.(to, i);
      return;
    }
    if (!jump) {
      // from wherever the visitor is now (maybe mid-walk) to the room of the new stop
      const end = this.viewFor(to).pos;
      const pts = this.route(from, toRegion);
      while (pts.length && pts.at(-1).distanceTo(end) < 0.4) pts.pop(); // e.g. the doorway view itself
      // look ahead while walking: towards the next point of the walk
      this.path = pts.map((pos, k) => {
        const nextPos = pts[k + 1] || end;
        const look = pos.clone().add(nextPos.clone().sub(pos).setY(0).setLength(3));
        look.y = 1.45;
        return { pos, look, fov: FOV };
      });
    }
    this.applyStop(jump);
    if (arrive) this.backOff(0.7);
    this.planSteps(to);
    this.frameCount = 0; // re-aim the spotlights on the next frame
    this.cb.onStop?.(to, i);
  }

  // Fit whole strides to the walk ahead: about one step per STRIDE metres (at least one), spread evenly,
  // the first half a stride in. Neighbouring works on a wall are two steps apart.
  planSteps(stop) {
    let len = 0, at = this.camPos;
    for (const p of [...this.path.map((w) => w.pos), this.viewFor(stop).pos]) { len += at.distanceTo(p); at = p; }
    len = Math.max(len, 0.01);
    const n = Math.max(1, Math.round(len / STRIDE));
    this.stride = len / n;
    this.walkPhase = Math.PI / 2;
    this.lastStepCount = 0;
  }

  // start a little behind the target and drift in: used when arriving somewhere new
  backOff(m) {
    const dir = this.target.look.clone().sub(this.target.pos).setY(0).normalize();
    this.camPos.addScaledVector(dir, -m);
  }

  // yaw and pitch that look from a view's position at its look point
  static aim(view) {
    const d = view.look.clone().sub(view.pos);
    return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
  }

  snap() {
    this.camPos.copy(this.target.pos);
    this.camLook.copy(this.target.look);
    const a = Gallery.aim(this.target);
    this.yaw = a.yaw;
    this.pitch = a.pitch;
    this.fov = this.target.fov;
    this.vel = {};
  }

  get stop() { return this.stops[this.index]; }
  get focused() { return this.zoom > 0; }
  get mode() { const t = this.stop?.type; return t === 'work' || t === 'signoff' ? 'wall' : t === 'overview' ? 'overview' : 'foyer'; }

  // the stops in a line: entrance, room 1, room 2 … the thank-you note (the bottom bar's arrows)
  next() { if (this.index < this.stops.length - 1) this.go(this.index + 1); }
  prev() { if (this.index > 0) this.go(this.index - 1); }

  // At a wall: on to the next work along the walls of this room (dir 1 right, -1 left), round the corners
  // and on round the room. At the entrance: along its wall (on phones it is seen in parts).
  slide(dir) {
    const st = this.stop;
    if (!st || this.fadeToken) return;
    if (st.type === 'intro') {
      if (this.stops[this.index + dir]?.type === 'intro') this.go(this.index + dir);
      return;
    }
    if (this.mode !== 'wall') return;
    // clockwise round the room is left to right along each wall, wall after wall (west, north, east, south);
    // the slide goes on round the corners and round the room, but never across a wall with no works
    const key = (s) => s.wall.order * this.S + s.cx;
    const loop = this.stops.map((s, i) => ({ s, i }))
      .filter(({ s }) => (s.type === 'work' || s.type === 'signoff') && s.space === st.space)
      .sort((a, b) => key(a.s) - key(b.s));
    if (loop.length < 2) return;
    const k = loop.findIndex((e) => e.i === this.index);
    const to = loop[(k + dir + loop.length) % loop.length];
    // a wall without works can't be slid along: the slide stops at its corner instead of crossing it
    const from = st.wall.order, wrapped = to.s.wall.order === from && (key(to.s) - key(st)) * dir < 0;
    const turns = wrapped ? 4 : (((to.s.wall.order - from) * dir) % 4 + 4) % 4;
    for (let j = 1; j < turns; j++) {
      const w = (from + j * dir + 4) % 4;
      if (!loop.some((e) => e.s.wall.order === w)) return;
    }
    this.go(to.i);
  }

  // back to the middle of the room the visitor is in, facing the wall they were at
  toMiddle() {
    const st = this.stop;
    if (!st?.space || st.type === 'overview') return;
    if (this.focused) this.setFocus(false, false);
    this.go(st.space.stopIndex, { facing: st.wall.order });
  }

  // the entrance: walk in, to the middle of room 1
  enter() {
    if (this.mode === 'foyer' && this.spaces[0]) this.go(this.spaces[0].stopIndex);
  }

  // ---------- turning ----------
  // Only in the middle of a room: a quarter turn on the spot (dir 1 right, -1 left), by the side arrows,
  // Q / E, the arrow keys or a sideways swipe.
  turnAvailable() {
    return this.stop?.type === 'overview' && !this.focused;
  }

  // …and whether it can happen now (not while walking through a doorway or fading)
  canTurn() {
    return !this.fadeToken && !this.path.length && this.turnAvailable();
  }

  // the wall faced (0 west, 1 north, 2 east, 3 south): the nearest one when turned part way on a phone
  get facing() { return Math.round(this.heading / 90) % 4; }
  set facing(wall) { this.heading = wall * 90; }

  turnBy(dir) {
    if (!this.canTurn()) return;
    const step = this.narrow ? TURN_STEP_NARROW : TURN_STEP;
    this.heading = (this.heading + dir * step + 360) % 360;
    this.applyStop(false);
    this.planSteps(this.stop);
    if (this.camPos.distanceTo(this.target.pos) < 0.3) this.stride = Infinity; // turning on the spot: no steps
    this.cb.onTurn?.(this.heading);
  }

  setFocus(on, apply = true) { this.setZoom(on ? 1 : 0, apply); }

  // 0 standing back, 1 close, 2 closer; each Esc / scroll steps back one level
  setZoom(level, apply = true) {
    const stop = this.stop;
    level = stop.type === 'work' ? THREE.MathUtils.clamp(level, 0, 2) : 0;
    if (level === this.zoom) return;
    this.zoom = level;
    if (level) this.ensureLoaded(stop.work, 'large');
    if (apply && !this.fadeToken) this.applyStop(false);
    this.cb.onFocus?.(this.focused, stop, level);
  }

  zoomIn() { this.setZoom(this.zoom + 1); }
  stepBack() { this.setZoom(this.zoom - 1); }

  // ---------- pointer ----------
  ray(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster ||= new THREE.Raycaster();
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster;
  }

  // the wall label under the pointer, as the work it belongs to
  pickLabel(clientX, clientY) {
    const hit = this.firstHit(clientX, clientY, this.works.map((w) => w.label.mesh), false);
    return hit ? this.works.find((w) => w.label.mesh === hit.object) : null;
  }

  // a label can be opened when the visitor stands at its work
  labelHere(clientX, clientY) {
    const w = this.mode === 'wall' ? this.pickLabel(clientX, clientY) : null;
    return w && this.stop.work === w ? w : null;
  }

  // the email address on the thank-you wall
  pickEmail(clientX, clientY) {
    return Boolean(this.emailMesh && this.mode !== 'foyer' && this.firstHit(clientX, clientY, [this.emailMesh], false));
  }

  pick(clientX, clientY) {
    const hit = this.firstHit(clientX, clientY, this.works.map((w) => w.frame.group), true);
    if (!hit) return null;
    let o = hit.object;
    while (o && o.userData.workIndex === undefined) o = o.parent;
    return o ? this.works[o.userData.workIndex] : null;
  }

  // the nearest of `targets` under the pointer, unless a wall is in front of it
  firstHit(clientX, clientY, targets, recursive) {
    const ray = this.ray(clientX, clientY);
    const hits = ray.intersectObjects(targets, recursive);
    if (!hits.length) return null;
    const wall = ray.intersectObjects(this.occluders, false)[0];
    return wall && wall.distance < hits[0].distance - 0.01 ? null : hits[0];
  }

  // a floor point, or a doorway, that can be clicked from here (the middle of a room, or the entrance)
  pickMarker(clientX, clientY) {
    if (this.mode !== 'overview' && this.mode !== 'foyer') return null;
    const here = this.stop.space ?? null;
    const doors = this.doorways.filter((d) => d.userData.spaces.includes(here));
    return this.firstHit(clientX, clientY, [...this.markers.filter((m) => m.visible), ...doors], false)?.object ?? null;
  }

  // the floor point standing for a doorway pane (to highlight it while the doorway is under the pointer)
  markerFor(o) {
    return o && !this.markers.includes(o) ? this.markers.find((m) => m.userData.door === o.userData.door) : o;
  }

  pointerMove(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.parallax.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.parallax.y = ((clientY - rect.top) / rect.height) * 2 - 1;
    if (this.mode === 'overview' && !this.path.length && !this.fadeToken) this.target = this.viewFor(this.stop);
    const hit = this.pickMarker(clientX, clientY);
    const m = this.markerFor(hit);
    if (m !== this.hoverMarker) this.needsRender = true;
    this.hoverMarker = m;
    if (this.pickEmail(clientX, clientY)) return 'copy';
    if (this.mode === 'overview') return (hit || this.pick(clientX, clientY)) ? 'pointer' : 'default';
    if (this.mode === 'foyer') return hit ? 'pointer' : 'default';
    if (this.labelHere(clientX, clientY)) return 'pointer';
    const w = this.pick(clientX, clientY);
    if (w) return this.focused && w === this.stop.work ? (this.zoom === 1 ? 'zoom-in' : 'zoom-out') : 'zoom-in';
    return this.focused ? 'zoom-out' : 'default';
  }

  click(clientX, clientY) {
    if (this.pickEmail(clientX, clientY)) { this.cb.onCopyEmail?.(this.data.about.email); return; }
    if (this.mode === 'overview' || this.mode === 'foyer') {
      const m = this.pickMarker(clientX, clientY);
      if (m?.userData.door) { this.go(m.userData.door(this.stop.space ?? null)); return; } // through the doorway, to the middle of the next room
      if (this.mode === 'foyer') return;
      const work = m ? m.userData.work : this.pick(clientX, clientY);
      if (work) this.go(work.stopIndex);
      return;
    }
    const labelled = this.labelHere(clientX, clientY);
    if (labelled) { this.cb.onLabel?.(labelled.data); return; }
    const work = this.pick(clientX, clientY) || this.pickLabel(clientX, clientY);
    if (!work) { if (this.focused) this.stepBack(); return; }
    // the work itself: closer, then closer still; a click on it at the closest steps back
    if (this.focused && this.stop.work === work) { this.setZoom(this.zoom === 1 ? 2 : 1); return; }
    if (this.index !== work.stopIndex) {
      const far = !this.nearby(this.stop, this.stops[work.stopIndex]);
      this.go(work.stopIndex);
      if (far) return; // a work across the room: walk there, look closer with a second click
    }
    this.setFocus(true);
  }

  // ---------- lazy image loading ----------
  // `current` (optional): checked when the image arrives; if it says no, the image is dropped unused.
  // plain: hand the texture over without hanging it (baked rooms hang their own pictures)
  loadInto(mesh, url, onDone, current = () => true, plain = this.baked && mesh.parent?.userData.workIndex !== undefined) {
    this.textureLoader.load(url, (t) => {
      if (!current()) { t.dispose(); return; }
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = this.maxAniso;
      if (plain) { this.needsRender = true; onDone?.(t); return; }
      const mat = mesh.material;
      const old = mat.map;
      mat.map = t;
      mat.color.set(0xffffff);
      // a little self-light: works far from the visitor's spotlights still read as lit
      mat.emissive.set(0xffffff);
      mat.emissiveMap = t;
      mat.emissiveIntensity = 0.3;
      mat.needsUpdate = true;
      if (old) old.dispose();
      this.needsRender = true;
      onDone?.(t);
    });
  }

  // Show a work at `level` ('preview' or 'large'). Going back down to the preview frees the large
  // image's memory: phones run out of graphics memory if every large image visited stays loaded.
  ensureLoaded(entry, level) {
    const wanted = entry.loading || entry.loaded;
    if (wanted === level) return;
    entry.loading = level;
    const url = level === 'large' ? entry.data.image.large : entry.data.image.preview;
    this.loadInto(entry.frame.picture, url, (t) => {
      if (this.baked) this.baked.setPicture(entry, t, level);
      entry.loaded = level;
      entry.loading = null;
    }, () => entry.loading === level); // a later request (e.g. walked on) wins
  }

  updateLoading() {
    // every work has its preview; the one where the visitor stands and its neighbours, the large image
    const s = this.stop;
    for (const w of this.works) {
      const near = s?.type === 'work' && Math.abs(w.order - s.work.order) <= 1;
      this.ensureLoaded(w, near ? 'large' : 'preview');
    }
  }

  setLanguage(lang) {
    this.lang = lang;
    for (const t of this.texts) t.redraw(lang);
    this.baked?.refit();
    this.renderer.shadowMap.needsUpdate = true;
    this.needsRender = true;
    this.applyStop(false);
  }

  // ---------- frame loop ----------
  tick() {
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 1 / 20);
    // passing a doorway on the way somewhere: once close, head on to the next point
    if (this.path.length && this.camPos.distanceTo(this.path[0].pos) < 0.7) {
      this.path.shift();
      this.target = this.path[0] || this.viewFor(this.stop);
    }
    const t = this.target;
    // smoothing time: larger is slower (v2: 25% longer = 20% slower walk)
    const st = this.focused ? 0.69 : 0.75;
    const prev = this.camPos.clone();
    // aim no further ahead than a walking pace allows, so long walks keep a steady speed
    const goal = t.pos.clone();
    const ahead = goal.clone().sub(this.camPos);
    if (ahead.length() > MAX_SPEED * st) goal.copy(this.camPos).add(ahead.setLength(MAX_SPEED * st));
    for (const k of ['x', 'y', 'z']) this.camPos[k] = smoothDamp(this.camPos[k], goal[k], this.vel, `p${k}`, st, dt);
    // turn by angle, the short way round: walking round a corner turns the head with it
    // on the way through doorways, look ahead along the walk; then at what the stop looks at
    const turnTo = this.path.length
      ? Gallery.aim({ pos: this.camPos, look: this.path[0].look })
      : Gallery.aim(this.fadeToken ? t : this.viewFor(this.stop));
    const yawGoal = this.yaw + wrapAngle(turnTo.yaw - this.yaw);
    this.yaw = smoothDamp(this.yaw, yawGoal, this.vel, 'yaw', st * 0.9, dt);
    this.pitch = smoothDamp(this.pitch, turnTo.pitch, this.vel, 'pitch', st, dt);
    this.fov = smoothDamp(this.fov, t.fov, this.vel, 'fov', st, dt);

    // walking: a gentle head bob tied to distance travelled, with footsteps
    const moved = Math.hypot(this.camPos.x - prev.x, this.camPos.z - prev.z);
    const speed = dt > 0 ? moved / dt : 0;
    this.walkPhase += moved / (this.stride || STRIDE) * Math.PI;
    const steps = Math.floor(this.walkPhase / Math.PI);
    if (steps !== this.lastStepCount) {
      this.lastStepCount = steps;
      if (speed > 0.15) this.cb.onFootstep?.(Math.min(speed / 3, 1));
    }
    const bob = Math.abs(Math.sin(this.walkPhase)) * 0.018 * Math.min(speed / 2, 1);

    this.camera.position.set(this.camPos.x, this.camPos.y + bob, this.camPos.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    // The room environment has one bright panel; keep it behind the viewer so
    // the polished floor never mirrors it as a white glare, whatever the room's direction.
    this.scene.environmentRotation.set(0, this.yaw, 0);
    if (Math.abs(this.camera.fov - this.fov) > 1e-3) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
    // the point being looked at, for choosing which works get the real spotlights
    const reach = t.pos.distanceTo(t.look);
    this.camera.getWorldDirection(this.camLook).multiplyScalar(reach).add(this.camPos);

    const pulsing = this.updateMarkers(dt);
    const moving = speed > 0.01 || this.camPos.distanceTo(t.pos) > 0.002;
    const fading = this.spots.some((s) => s.userData.level < 1);
    if (this.frameCount++ % 10 === 0 || moving || fading) {
      this.updateSpots(dt);
      this.updateLoading();
    }
    if (this.baked?.update(this.scene, this.regionOf(this.camPos), !moving, this.stop?.work)) this.needsRender = true;
    // Draw only when the picture changes: the camera moved or turned, a light is fading, an image or
    // text arrived. Standing still, nothing is drawn, which spares phone batteries. The floor points'
    // slow pulse is drawn at a third of the frame rate.
    const v = this.lastView;
    const viewChanged = v.pos.distanceToSquared(this.camera.position) > 1e-10
      || 1 - Math.abs(v.quat.dot(this.camera.quaternion)) > 1e-10 || v.fov !== this.camera.fov;
    if (viewChanged || fading || this.needsRender || (!this.baked && this.renderer.shadowMap.needsUpdate) || (pulsing && this.frameCount % 3 === 0)) {
      this.renderer.render(this.scene, this.camera);
      v.pos.copy(this.camera.position);
      v.quat.copy(this.camera.quaternion);
      v.fov = this.camera.fov;
      this.needsRender = false;
    }
  }

  // fades the floor points in and out and gives them a slow pulse; true while any is on screen
  updateMarkers(dt) {
    const want = this.mode === 'overview' || this.mode === 'foyer' ? 1 : 0;
    const before = this.markerFade;
    this.markerFade += Math.sign(want - this.markerFade) * Math.min(Math.abs(want - this.markerFade), dt / 0.6);
    if (this.markerFade !== before) this.needsRender = true;
    const time = performance.now() / 1000;
    const here = this.stop?.space ?? null;
    for (const m of this.markers) {
      m.visible = this.markerFade > 0.001 && m.userData.spaces.includes(here);
      const hover = m === this.hoverMarker;
      const s = (hover ? 1.18 : 1) * (1 + Math.sin(time * 2 + m.position.x) * 0.03);
      m.scale.setScalar(s);
      m.material.opacity = this.markerFade * (hover ? 0.9 : 0.65);
    }
    return this.markerFade > 0.001;
  }
}
Gallery.bakedOptions = { roomH: ROOM_H, trackOff: TRACK_OFF, wallColour: ROOM_WALL };
