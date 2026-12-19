import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makePlaster, makeHerringbone, makeSoftShadow, makeLightPool, makeMarker } from './textures.js';
import { buildFrame } from './frames.js';
import { createLabel, createWallText, SERIF, SANS } from './text.js';

// ---------- the building ----------
// One room, entered from the south through a doorway. Standing in the doorway you look north.
// Walls are numbered clockwise from the left one: west (0), north (1), east (2), south (3).
// Every wall is a group whose local axes match the old single wall: x runs left → right as seen
// by someone facing it, z points out of the wall into the room, y is up. The foyer (the entrance
// wall with the name and portrait) is a separate wall south of the room.
const ROOM_H = 4.6;
const FOYER_H = 6;
const WALL_T = 0.3;
const HANG_Y = 1.52;          // centre height of works (museum standard ~1.45–1.55 m)
const ROOM_WALL = '#d8c8ac';  // warm beige
const FOYER_WALL = '#ddd0b8';
const LABEL_GAP = 0.16;
const DOOR_W = 1.9;
const DOOR_H = 2.9;
const CORNER = 0.9;           // bare wall kept free at each corner
const DOOR_CLEAR = 0.6;       // bare wall either side of the doorway
const TRACK_OFF = 1.7;        // track lights run this far out from the wall
const FOYER_GAP = 16;         // the foyer wall stands this far south of the room
const MARKER_OFF = 1.6;       // floor points sit this far out from their wall
const FOV = 42;
const OVERVIEW_HFOV = 78;     // horizontal field of view standing in the doorway
const TELEPORT_S = 1.35;      // dim + dissolve duration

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

const ease = (t) => t * t * (3 - 2 * t);

export class Gallery {
  constructor(container, data, { lang, lowPower = false, onStop, onFocus, onFootstep, onProgress, onStopsChanged }) {
    this.container = container;
    this.data = data;
    this.lang = lang;
    this.lowPower = lowPower;
    this.cb = { onStop, onFocus, onFootstep, onProgress, onStopsChanged };
    this.works = [];       // placed works, clockwise
    this.walls = [];       // the room's four walls, clockwise from the west
    this.anchors = [];     // foyer anchor + one per work
    this.stops = [];       // anchors expanded for the current screen shape, plus the overview
    this.exhibits = [];    // things that get a spotlight
    this.markers = [];     // floor points
    this.texts = [];       // redrawn on language change
    this.index = 0;
    this.focused = false;
    this.vel = {};
    this.walkPhase = 0;
    this.lastStepCount = 0;
    this.parallax = { x: 0, y: 0 };
    this.teleport = null;
    this.markerFade = 0;

    this.initRenderer();
    this.initWorld();
    this.layout();
    this.initLights();
    this.initFader();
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

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 90);
    this.camPos = new THREE.Vector3(0, 1.6, 4);
    this.camLook = new THREE.Vector3(0, 1.4, 0);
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
  makeWall(id, origin, yaw, length, reach) {
    const group = new THREE.Group();
    group.position.copy(origin);
    group.rotation.y = yaw;
    this.scene.add(group);
    group.updateMatrixWorld(true);
    const normal = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    return {
      id, group, yaw, length, normal,
      reach,          // how far back a visitor can stand from this wall
      works: [],
      toWorld: (x, y, z) => group.localToWorld(new THREE.Vector3(x, y, z)),
    };
  }

  // a run of wall from x0 to x1 (local), y0 to y1
  wallBox(wall, x0, x1, y0, y1, color) {
    const w = x1 - x0, h = y1 - y0;
    const geo = new THREE.BoxGeometry(w, h, WALL_T);
    geo.translate(x0 + w / 2, y0 + h / 2, -WALL_T / 2);
    wallUV(geo, 1.6);
    const m = new THREE.Mesh(geo, this.wallMaterial(color));
    m.receiveShadow = true;
    wall.group.add(m);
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
        map: this.poolTex, color: new THREE.Color(0xffdcb4).multiplyScalar(soft ? 0.2 : 0.26),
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
  layout() {
    const items = this.data.rooms.flatMap((room) => room.works.map((w) => this.measureWork(w, room)));
    const { W, D, slots } = this.planRoom(items);
    this.W = W; this.D = D;

    const west = this.makeWall('west', new THREE.Vector3(-W / 2, 0, D / 2), Math.PI / 2, D, W - 1.2);
    const north = this.makeWall('north', new THREE.Vector3(-W / 2, 0, -D / 2), 0, W, D - 1.2);
    const east = this.makeWall('east', new THREE.Vector3(W / 2, 0, -D / 2), -Math.PI / 2, D, W - 1.2);
    const south = this.makeWall('south', new THREE.Vector3(W / 2, 0, D / 2), Math.PI, W, D - 1.2);
    this.walls = [west, north, east, south];
    this.walls.forEach((w, i) => { w.order = i; });
    this.doorX0 = W / 2 - DOOR_W / 2;
    this.doorX1 = W / 2 + DOOR_W / 2;

    // works, spread evenly over their slot
    for (const slot of slots) {
      const wall = this.walls[slot.wall];
      const used = slot.items.reduce((s, it) => s + it.bayW, 0);
      const gap = slot.items.length ? (slot.x1 - slot.x0 - used) / slot.items.length : 0;
      let x = slot.x0 + gap / 2;
      for (const it of slot.items) {
        this.placeWork(it, wall, x, it.bayW);
        x += it.bayW + gap;
      }
    }

    this.buildShell();
    this.buildFoyer();
  }

  measureWork(work, room) {
    const wM = work.sizeCm.w / 100, hM = work.sizeCm.h / 100;
    const frame = buildFrame(work.frame, wM, hM, work.matCm != null ? work.matCm / 100 : null);
    const label = createLabel(work, this.lang);
    const contentW = frame.outerW + LABEL_GAP + label.widthM;
    const bayW = Math.max(contentW + 1.5, 3.0);
    return { work, room, frame, label, contentW, bayW };
  }

  // Size the room so the works, in order, fill the walls clockwise without crowding:
  // each work goes to the wall where its share of the total length falls.
  planRoom(items) {
    const total = items.reduce((s, it) => s + it.bayW, 0);
    let D = 7;
    for (let guard = 0; guard < 400; guard++) {
      const W = Math.max(9, Math.round(D * 1.3 * 4) / 4);
      const slots = [
        { wall: 0, x0: CORNER, x1: D - CORNER },
        { wall: 1, x0: CORNER, x1: W - CORNER },
        { wall: 2, x0: CORNER, x1: D - CORNER },
        { wall: 3, x0: CORNER, x1: W / 2 - DOOR_W / 2 - DOOR_CLEAR },
        { wall: 3, x0: W / 2 + DOOR_W / 2 + DOOR_CLEAR, x1: W - CORNER },
      ].map((s) => ({ ...s, items: [] }));
      const lens = slots.map((s) => s.x1 - s.x0);
      const perimeter = lens.reduce((a, b) => a + b, 0);
      let acc = 0;
      for (const it of items) {
        const f = (acc + it.bayW / 2) / Math.max(total, 1e-6);
        acc += it.bayW;
        let edge = 0, k = 0;
        while (k < slots.length - 1 && f * perimeter > edge + lens[k]) { edge += lens[k]; k++; }
        slots[k].items.push(it);
      }
      const fits = slots.every((s, k) => s.items.reduce((a, it) => a + it.bayW, 0) <= lens[k] + 1e-6);
      if (fits) return { W, D, slots };
      D += 0.25;
    }
    throw new Error('room layout failed');
  }

  placeWork(it, wall, x, bayW) {
    const { work, room, frame, label, contentW } = it;
    const x0 = x + (bayW - contentW) / 2;
    const cy = Math.max(HANG_Y, frame.outerH / 2 + 0.55);
    const px = x0 + frame.outerW / 2;

    frame.group.position.set(px, cy, 0);
    frame.group.userData.workIndex = this.works.length;
    wall.group.add(frame.group);
    this.addContactShadow(wall, px, cy, frame.outerW, frame.outerH);

    if (work.wall) {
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
      data: work, room, frame, label, px, cy, wall,
      cx: x0 + contentW / 2, contentW,
      loaded: 'none',
    };
    entry.order = this.works.length;
    this.works.push(entry);
    wall.works.push(entry);
    this.anchors.push({ type: 'work', work: entry, wall, cx: entry.cx, viewW: bayW * 0.98, viewH: frame.outerH + 1.25, lookY: cy - 0.06 });
    const size = Math.max(frame.outerW, frame.outerH);
    entry.exhibit = this.addExhibit(wall, px, cy, size, { work: entry, track: true });
    this.addPool(wall, px, cy, size, false, ROOM_H);
  }

  // walls, doorway, floor, ceiling, tracks and floor points
  buildShell() {
    const { W, D } = this;
    for (const wall of this.walls) {
      const L = wall.length;
      if (wall.id === 'south') {
        this.wallBox(wall, -WALL_T, this.doorX0, 0, ROOM_H + 0.05);
        this.wallBox(wall, this.doorX1, L + WALL_T, 0, ROOM_H + 0.05);
        this.wallBox(wall, this.doorX0, this.doorX1, DOOR_H, ROOM_H + 0.05);
        this.skirting(wall, 0, this.doorX0);
        this.skirting(wall, this.doorX1, L);
        // a dark casing round the opening
        const casing = (w, h, x, y) => {
          const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.03), this.skirtingMat);
          m.position.set(x, y, 0.015);
          wall.group.add(m);
        };
        casing(0.07, DOOR_H + 0.07, this.doorX0 - 0.035, (DOOR_H + 0.07) / 2);
        casing(0.07, DOOR_H + 0.07, this.doorX1 + 0.035, (DOOR_H + 0.07) / 2);
        casing(DOOR_W + 0.14, 0.07, W / 2, DOOR_H + 0.035);
      } else {
        this.wallBox(wall, -WALL_T, L + WALL_T, 0, ROOM_H + 0.05);
        this.skirting(wall, 0, L);
      }
      // track along the wall, at the ceiling
      const track = new THREE.Mesh(new THREE.BoxGeometry(Math.max(L - 2 * CORNER + 0.6, 0.5), 0.035, 0.035), this.trackMat);
      track.position.set(L / 2, ROOM_H - 0.03, TRACK_OFF);
      wall.group.add(track);
    }

    // vestibule behind the doorway, so the opening reads as depth rather than a hole
    const vestD = 2.6, vestW = DOOR_W + 1.4, vestH = DOOR_H + 0.5;
    const vest = new THREE.Group();
    vest.position.set(0, 0, D / 2);
    const vm = this.wallMaterial('#cbbb9f');
    const box = (w, h, d, x, y, z, mat = vm) => {
      const g = new THREE.BoxGeometry(w, h, d);
      wallUV(g, 1.6);
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      vest.add(m);
    };
    box(vestW, vestH, 0.2, 0, vestH / 2, vestD + WALL_T);
    box(0.2, vestH, vestD, -vestW / 2, vestH / 2, WALL_T + vestD / 2);
    box(0.2, vestH, vestD, vestW / 2, vestH / 2, WALL_T + vestD / 2);
    box(vestW, 0.2, vestD, 0, vestH, WALL_T + vestD / 2, this.ceilingMat);
    this.scene.add(vest);
    const glow = new THREE.PointLight(0xffe2c0, 3, 4.5, 2);
    glow.position.set(0, vestH - 0.4, D / 2 + WALL_T + vestD * 0.6);
    this.scene.add(glow);

    // floor: one big sheet under room, vestibule and foyer
    const fz0 = -D / 2 - 2, fz1 = D / 2 + FOYER_GAP + 14;
    const floorGeo = new THREE.PlaneGeometry(W + 30, fz1 - fz0);
    floorGeo.rotateX(-Math.PI / 2);
    floorGeo.translate(0, 0, (fz0 + fz1) / 2);
    floorUV(floorGeo, this.floorSpan);
    const floor = new THREE.Mesh(floorGeo, this.floorMat);
    floor.receiveShadow = true;
    this.scene.add(floor);

    // ceiling
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W + 0.4, D + 0.4), this.ceilingMat);
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set(0, ROOM_H, 0);
    this.scene.add(ceil);

    // track spotlights: one can per work, aimed at it
    const canGeo = new THREE.CylinderGeometry(0.05, 0.06, 0.2, 20);
    canGeo.rotateX(Math.PI / 2);
    const lensGeo = new THREE.CircleGeometry(0.043, 20);
    const stemGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.14, 8);
    for (const ex of this.exhibits.filter((e) => e.track)) {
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

    // floor points: one in front of every work
    for (const w of this.works) {
      const p = w.wall.toWorld(w.px, 0, MARKER_OFF);
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(0.62, 0.62),
        new THREE.MeshBasicMaterial({ map: this.markerTex, transparent: true, depthWrite: false, toneMapped: false, opacity: 0 }),
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(p.x, 0.012, p.z);
      m.renderOrder = 2;
      m.userData.work = w;
      m.visible = false;
      this.scene.add(m);
      this.markers.push(m);
    }
  }

  // the entrance: name, tagline, signature, photo, as in version 1
  buildFoyer() {
    const { about } = this.data;
    const introW = 5.2;
    const foyer = this.makeWall('foyer', new THREE.Vector3(-introW / 2, 0, this.D / 2 + FOYER_GAP), 0, introW, 9);
    this.foyer = foyer;
    this.wallBox(foyer, -7, introW + 7, 0, FOYER_H, FOYER_WALL);
    this.skirting(foyer, -7, introW + 7);

    this.addText(foyer, (l) => [
      { text: about.tagline[l].toUpperCase(), family: SANS, size: 0.06, weight: 500, color: '#6d655b', tracking: 10 },
      { text: about.name[l], family: SERIF, size: 0.34, weight: 500, color: '#24201c', gap: 0.05 },
      { text: l === 'uk' ? 'Портфоліо' : 'Portfolio', family: SERIF, size: 0.12, style: 'italic', color: '#5c544b', gap: 0.02 },
    ], 0.55, 2.2, { width: 2.8 });
    if (about.signature) {
      const sig = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.8, depthWrite: false }));
      this.textureLoader.load(about.signature, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        sig.material.map = t;
        sig.material.needsUpdate = true;
        const a = t.image.width / t.image.height;
        sig.scale.set(0.9, 0.9 / a, 1);
      });
      sig.position.set(1.2, 1.15, 0.003);
      foyer.group.add(sig);
    }
    // portrait of the artist (placeholder until a photo is supplied)
    const portrait = buildFrame('oak-thin', 0.46, 0.6, 0.05);
    portrait.group.position.set(4.05, HANG_Y + 0.1, 0);
    foyer.group.add(portrait.group);
    this.addContactShadow(foyer, 4.05, HANG_Y + 0.1, portrait.outerW, portrait.outerH);
    if (about.photo) this.loadInto(portrait.picture, about.photo.large);
    else portrait.picture.material.map = this.placeholderPortrait(about.name.en);
    portrait.picture.material.needsUpdate = true;
    this.addExhibit(foyer, 4.05, HANG_Y + 0.1, 0.8);
    this.addExhibit(foyer, 1.9, 1.75, 2.4, { soft: true });
    for (const ex of this.exhibits.filter((e) => e.wall === foyer)) {
      ex.lightPos = ex.pos.clone().addScaledVector(ex.normal, 1.75);
      ex.lightPos.y = 3.9;
    }

    this.anchors.unshift({
      type: 'intro', wall: foyer, cx: introW / 2, viewW: introW * 0.96, viewH: 2.4, lookY: HANG_Y + 0.05,
      // on narrow (portrait) screens the entrance is seen in two steps: the name, then the photo
      parts: [
        { cx: 1.95, viewW: 3.1, viewH: 2.2, lookY: HANG_Y + 0.2 },
        { cx: 4.05, viewW: 1.3, viewH: 1.8, lookY: HANG_Y + 0.1 },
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
    this.scene.add(new THREE.HemisphereLight(0xfff1e0, 0x6a4c34, 0.75));
    this.scene.add(new THREE.AmbientLight(0xfff0e0, 0.12));

    const n = this.lowPower ? 3 : 5;
    this.spots = [];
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

  updateSpots(dt) {
    const focus = this.camLook;
    const nearest = [...this.exhibits]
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
      s.userData.full = (ex.wall === this.foyer ? (ex.soft ? 2.4 : 4) : 1.6) * d * d;
      s.shadow.camera.updateProjectionMatrix();
      this.renderer.shadowMap.needsUpdate = true;
    }
    for (const s of this.spots) {
      if (s.userData.level < 1) s.userData.level = Math.min(1, s.userData.level + dt / 0.5);
      s.intensity = s.userData.full * ease(s.userData.level);
    }
  }

  // ---------- dim + dissolve ----------
  initFader() {
    const c = document.createElement('canvas');
    c.className = 'fader';
    Object.assign(c.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', opacity: '0' });
    const dim = document.createElement('div');
    Object.assign(dim.style, { position: 'absolute', inset: '0', background: '#0b0a09', pointerEvents: 'none', opacity: '0' });
    this.container.append(c, dim);
    this.fader = c;
    this.dimmer = dim;
  }

  // ---------- stops ----------
  get narrow() { return this.camera.aspect < 0.9; }

  buildStops() {
    const current = this.stops[this.index];
    this.stops = [];
    for (const a of this.anchors) {
      if (a.type === 'intro' && this.narrow && a.parts) a.parts.forEach((p, k) => this.stops.push({ ...a, ...p, anchor: a, part: k }));
      else this.stops.push({ ...a, anchor: a, part: 0 });
      if (a.type === 'intro') this.stops.push({ type: 'overview', anchor: 'overview', part: 0 });
    }
    this.overviewIndex = this.stops.findIndex((s) => s.type === 'overview');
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
    this.fader.width = Math.round(w * this.renderer.getPixelRatio());
    this.fader.height = Math.round(h * this.renderer.getPixelRatio());
    const wasNarrow = this.stops.length ? this.narrow : null;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (wasNarrow !== this.narrow) this.buildStops();
    this.applyStop(false);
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
      const z = this.D / 2 + 0.25;
      const px = this.parallax.x * 0.22, py = -this.parallax.y * 0.08;
      return {
        pos: new THREE.Vector3(px, 1.62 + py, z),
        look: new THREE.Vector3(0, 1.3, -this.D / 2),
        fov: this.overviewFov(),
      };
    }
    const wall = stop.wall;
    let v;
    if (this.focused && stop.type === 'work') {
      const e = stop.work;
      if (this.narrow) {
        // phones: the painting alone; its label text is shown on screen instead
        const d = Math.max(this.distanceFor(e.frame.outerW + 0.12, e.frame.outerH + 0.5), 0.5);
        v = { x: e.px, y: e.cy - 0.12, d, lookY: e.cy - 0.12 };
      } else {
        const h = Math.max(e.frame.outerH, e.label.heightM) + 0.22;
        const d = Math.max(this.distanceFor(e.contentW + 0.3, h), 0.6);
        v = { x: e.cx, y: e.cy + 0.01, d, lookY: e.cy };
      }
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
    if (!stop) return;
    this.target = this.viewFor(stop);
    if (jump) this.snap();
  }

  // ---------- moving ----------
  // Along the walls the visitor walks (also round a corner to the next wall);
  // anything further, and to or from the doorway view, is a dim + dissolve.
  walkable(from, to) {
    if (!from || !to) return false;
    if (from.type === 'intro' && to.type === 'intro') return true;
    if (from.type !== 'work' || to.type !== 'work') return false;
    if (from.wall === to.wall) return true;
    const d = (to.wall.order - from.wall.order + 4) % 4;
    return d === 1 || d === 3;
  }

  go(index, { jump = false, arrive = false } = {}) {
    const i = THREE.MathUtils.clamp(index, 0, this.stops.length - 1);
    if (this.teleport && this.teleport.t < 0.55 && !jump) return; // mid-dissolve: ignore
    const from = this.stops[this.index];
    if (i !== this.index && this.focused) this.setFocus(false, false);
    const to = this.stops[i];
    const fly = !jump && i !== this.index && !this.walkable(from, to);
    this.index = i;
    if (fly) {
      this.pendingTeleport = true; // the switch happens in the next frame, right after a snapshot
    } else {
      this.applyStop(jump);
      if (arrive) this.backOff(0.7);
    }
    this.cb.onStop?.(to, i);
  }

  // start a little behind the target and drift in: used when arriving somewhere new
  backOff(m) {
    const dir = this.target.look.clone().sub(this.target.pos).setY(0).normalize();
    this.camPos.addScaledVector(dir, -m);
  }

  snap() {
    this.camPos.copy(this.target.pos);
    this.camLook.copy(this.target.look);
    this.fov = this.target.fov;
    this.vel = {};
  }

  get stop() { return this.stops[this.index]; }
  get mode() { const t = this.stop?.type; return t === 'work' ? 'wall' : t === 'overview' ? 'overview' : 'foyer'; }

  next() {
    const s = this.stop;
    if (s.type === 'intro') return this.go(this.index + 1);
    if (!this.works.length) return;
    if (s.type === 'overview') return this.go(this.works[0].stopIndex);
    this.go(this.works[(s.work.order + 1) % this.works.length].stopIndex);
  }

  prev() {
    const s = this.stop;
    if (s.type === 'intro') return this.go(this.index - 1);
    if (s.type === 'overview') return this.go(this.overviewIndex - 1);
    const n = this.works.length;
    this.go(this.works[(s.work.order - 1 + n) % n].stopIndex);
  }

  toOverview() { if (this.index !== this.overviewIndex) this.go(this.overviewIndex); }

  setFocus(on, apply = true) {
    const stop = this.stop;
    on = on && stop.type === 'work';
    if (on === this.focused) return;
    this.focused = on;
    if (on) this.ensureLoaded(stop.work, 'large');
    if (apply) this.applyStop(false);
    this.cb.onFocus?.(on, stop);
  }

  // ---------- pointer ----------
  ray(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster ||= new THREE.Raycaster();
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster;
  }

  pick(clientX, clientY) {
    const hits = this.ray(clientX, clientY).intersectObjects(this.works.map((w) => w.frame.group), true);
    if (!hits.length) return null;
    let o = hits[0].object;
    while (o && o.userData.workIndex === undefined) o = o.parent;
    return o ? this.works[o.userData.workIndex] : null;
  }

  pickMarker(clientX, clientY) {
    if (this.mode !== 'overview') return null;
    const hits = this.ray(clientX, clientY).intersectObjects(this.markers.filter((m) => m.visible), false);
    return hits.length ? hits[0].object : null;
  }

  pointerMove(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.parallax.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.parallax.y = ((clientY - rect.top) / rect.height) * 2 - 1;
    if (this.mode === 'overview' && !this.teleport) this.target = this.viewFor(this.stop);
    const m = this.pickMarker(clientX, clientY);
    this.hoverMarker = m;
    if (this.mode === 'overview') return (m || this.pick(clientX, clientY)) ? 'pointer' : 'default';
    if (this.mode === 'foyer') return 'default';
    return this.pick(clientX, clientY) ? (this.focused ? 'zoom-out' : 'zoom-in') : (this.focused ? 'zoom-out' : 'default');
  }

  click(clientX, clientY) {
    if (this.mode === 'overview') {
      const m = this.pickMarker(clientX, clientY);
      const work = m ? m.userData.work : this.pick(clientX, clientY);
      if (work) this.go(work.stopIndex);
      return;
    }
    const work = this.pick(clientX, clientY);
    if (!work) { if (this.focused) this.setFocus(false); return; }
    if (this.focused && this.stop.work === work) { this.setFocus(false); return; }
    if (this.index !== work.stopIndex) {
      const far = !this.walkable(this.stop, this.stops[work.stopIndex]);
      this.go(work.stopIndex);
      if (far) return; // a work on another wall: go there, look closer with a second click
    }
    this.setFocus(true);
  }

  // ---------- lazy image loading ----------
  loadInto(mesh, url, onDone) {
    this.textureLoader.load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = this.maxAniso;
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
      onDone?.();
    });
  }

  ensureLoaded(entry, level) {
    const rank = { none: 0, preview: 1, large: 2 };
    if (rank[entry.loaded] >= rank[level] || entry.loading === level) return;
    entry.loading = level;
    const url = level === 'large' ? entry.data.image.large : entry.data.image.preview;
    this.loadInto(entry.frame.picture, url, () => {
      if (rank[level] > rank[entry.loaded]) entry.loaded = level;
      entry.loading = null;
      this.cb.onProgress?.(this.works.filter((w) => w.loaded !== 'none').length, this.works.length);
    });
  }

  updateLoading() {
    // every work is visible from the doorway, so all get their preview; nearby ones the large image
    const s = this.stop;
    const n = this.works.length;
    for (const w of this.works) {
      let near = false;
      if (s?.type === 'work') {
        const d = Math.abs(w.order - s.work.order);
        near = Math.min(d, n - d) <= 1;
      }
      this.ensureLoaded(w, near ? 'large' : 'preview');
    }
  }

  setLanguage(lang) {
    this.lang = lang;
    for (const t of this.texts) t.redraw(lang);
    this.renderer.shadowMap.needsUpdate = true;
    this.applyStop(false);
  }

  // ---------- frame loop ----------
  tick() {
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 1 / 20);
    const t = this.target;
    // smoothing time: larger is slower (v2: 25% longer = 20% slower walk)
    const st = this.focused ? 0.69 : 0.75;
    const prev = this.camPos.clone();
    for (const k of ['x', 'y', 'z']) {
      this.camPos[k] = smoothDamp(this.camPos[k], t.pos[k], this.vel, `p${k}`, st, dt);
      this.camLook[k] = smoothDamp(this.camLook[k], t.look[k], this.vel, `l${k}`, st, dt);
    }
    this.fov = smoothDamp(this.fov, t.fov, this.vel, 'fov', st, dt);

    // walking: a gentle head bob tied to distance travelled, with footsteps
    const moved = Math.hypot(this.camPos.x - prev.x, this.camPos.z - prev.z);
    const speed = dt > 0 ? moved / dt : 0;
    this.walkPhase += moved / 0.75 * Math.PI;
    const steps = Math.floor(this.walkPhase / Math.PI);
    if (steps !== this.lastStepCount) {
      this.lastStepCount = steps;
      if (speed > 0.35 && !this.teleport) this.cb.onFootstep?.(Math.min(speed / 3, 1));
    }
    const bob = this.teleport ? 0 : Math.abs(Math.sin(this.walkPhase)) * 0.018 * Math.min(speed / 2, 1);

    this.camera.position.set(this.camPos.x, this.camPos.y + bob, this.camPos.z);
    this.camera.lookAt(this.camLook.x, this.camLook.y + bob * 0.5, this.camLook.z);
    if (Math.abs(this.camera.fov - this.fov) > 1e-3) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }

    this.updateMarkers(dt);
    const moving = speed > 0.01 || this.camPos.distanceTo(t.pos) > 0.002;
    if (this.frameCount++ % 10 === 0 || moving || this.spots.some((s) => s.userData.level < 1)) {
      this.updateSpots(dt);
      this.updateLoading();
    }
    this.renderer.render(this.scene, this.camera);

    if (this.pendingTeleport) {
      // keep what is on screen now, then move, and dissolve from the kept picture
      this.pendingTeleport = false;
      const g = this.fader.getContext('2d');
      g.drawImage(this.renderer.domElement, 0, 0, this.fader.width, this.fader.height);
      this.teleport = { t: 0, start: performance.now() };
      this.applyStop(true);
      this.backOff(0.45);
      this.markerFade = this.mode === 'overview' ? 0 : this.markerFade;
      this.updateSpots(0);
      this.spots.forEach((s) => { s.userData.level = 1; s.intensity = s.userData.full; });
    }
    if (this.teleport) {
      // real time, not frame time: a slow device must not stretch the dissolve (input waits on it)
      this.teleport.t = (performance.now() - this.teleport.start) / 1000 / TELEPORT_S;
      const p = Math.min(this.teleport.t, 1);
      this.fader.style.opacity = String(1 - ease(Math.min(p / 0.8, 1)));
      this.dimmer.style.opacity = String(0.55 * Math.sin(Math.PI * Math.min(p * 1.15, 1)));
      if (p >= 1) {
        this.teleport = null;
        this.fader.style.opacity = '0';
        this.dimmer.style.opacity = '0';
      }
    }
  }

  updateMarkers(dt) {
    const want = this.mode === 'overview' ? 1 : 0;
    this.markerFade += Math.sign(want - this.markerFade) * Math.min(Math.abs(want - this.markerFade), dt / 0.6);
    const time = performance.now() / 1000;
    for (const m of this.markers) {
      m.visible = this.markerFade > 0.001;
      const hover = m === this.hoverMarker;
      const s = (hover ? 1.18 : 1) * (1 + Math.sin(time * 2 + m.position.x) * 0.03);
      m.scale.setScalar(s);
      m.material.opacity = this.markerFade * (hover ? 1 : 0.72);
    }
  }
}
Gallery.prototype.frameCount = 0;
