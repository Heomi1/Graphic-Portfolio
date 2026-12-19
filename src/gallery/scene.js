import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makePlaster, makeFloor, makeSoftShadow } from './textures.js';
import { buildFrame } from './frames.js';
import { createLabel, createWallText, SERIF, SANS } from './text.js';

const WALL_H = 6;
const WALL_T = 0.3;
const HANG_Y = 1.52;          // centre height of works (museum standard ~1.45–1.55 m)
const DEFAULT_WALL = '#ebe6dd';
const LABEL_GAP = 0.16;
const DOOR_W = 1.7;
const FOV = 42;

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

function worldUV(geometry, scale, mode = 'xy') {
  const pos = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  const tmp = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    tmp.fromBufferAttribute(pos, i);
    if (mode === 'xz') uv.setXY(i, tmp.x / scale, -tmp.z / scale);
    else uv.setXY(i, (tmp.x + tmp.z) / scale, tmp.y / scale);
  }
  uv.needsUpdate = true;
}

export class Gallery {
  constructor(container, data, { lang, lowPower = false, onStop, onFocus, onFootstep, onProgress, onStopsChanged }) {
    this.container = container;
    this.data = data;
    this.lang = lang;
    this.lowPower = lowPower;
    this.cb = { onStop, onFocus, onFootstep, onProgress, onStopsChanged };
    this.works = [];
    this.anchors = [];   // places along the wall the visitor stops at
    this.stops = [];     // anchors expanded for the current screen shape
    this.exhibits = [];   // things that get a spotlight
    this.texts = [];      // { api, build(lang) } — redrawn on language change
    this.index = 0;
    this.focused = false;
    this.vel = {};
    this.walkPhase = 0;
    this.lastStepCount = 0;
    this.settled = false;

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
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.9;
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
    this.scene.environmentIntensity = 0.22;

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 80);
    this.camera.position.set(0, 1.6, 4);
    this.camPos = new THREE.Vector3(0, 1.6, 4);
    this.lookY = HANG_Y;
  }

  initWorld() {
    const plaster = makePlaster();
    this.plaster = plaster;
    this.wallMaterials = new Map();
    const floorTex = makeFloor();
    this.floorMat = new THREE.MeshStandardMaterial({
      map: floorTex.map,
      roughnessMap: floorTex.roughness,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 1.4,
    });
    this.floorSpan = floorTex.span;
    this.softShadow = makeSoftShadow();
    this.baseboardMat = new THREE.MeshStandardMaterial({ color: 0x4a423b, roughness: 0.55 });
    this.textureLoader = new THREE.TextureLoader();
  }

  wallMaterial(color) {
    const key = color || DEFAULT_WALL;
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

  addWall(x0, x1, color) {
    const w = x1 - x0;
    const geo = new THREE.BoxGeometry(w, WALL_H, WALL_T);
    geo.translate(x0 + w / 2, WALL_H / 2, -WALL_T / 2);
    worldUV(geo, 1.6);
    const wall = new THREE.Mesh(geo, this.wallMaterial(color));
    wall.receiveShadow = true;
    this.scene.add(wall);
    const bb = new THREE.Mesh(new THREE.BoxGeometry(w, 0.07, 0.014), this.baseboardMat);
    bb.position.set(x0 + w / 2, 0.035, 0.007);
    bb.receiveShadow = true;
    this.scene.add(bb);
  }

  addText(build, x, yTop, opts) {
    const api = createWallText(build(this.lang), opts);
    api.mesh.position.z = 0.002;
    const place = () => {
      const offset = opts.align === 'center' ? 0 : api.widthM / 2;
      api.mesh.position.set(x + offset, yTop - api.heightM / 2, 0.002);
    };
    place();
    this.scene.add(api.mesh);
    this.texts.push({ redraw: (l) => { api.set(build(l)); place(); } });
    return api;
  }

  // ---------- layout: bays along the x axis ----------
  layout() {
    const { about, rooms } = this.data;
    let x = 0;
    const segments = []; // { x0, x1, color } continuous wall pieces

    // Intro bay: name, tagline, signature, photo
    const introW = 5.2;
    this.addText((l) => [
      { text: about.tagline[l].toUpperCase(), family: SANS, size: 0.06, weight: 500, color: '#6d655b', tracking: 10 },
      { text: about.name[l], family: SERIF, size: 0.34, weight: 500, color: '#24201c', gap: 0.05 },
      { text: l === 'uk' ? 'Портфоліо' : 'Portfolio', family: SERIF, size: 0.12, style: 'italic', color: '#5c544b', gap: 0.02 },
    ], x + 0.55, 2.2, { width: 2.8 });
    if (about.signature) {
      const sig = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.8, depthWrite: false }));
      this.textureLoader.load(about.signature, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        sig.material.map = t;
        sig.material.needsUpdate = true;
        const a = t.image.width / t.image.height;
        sig.scale.set(0.9, 0.9 / a, 1);
      });
      sig.position.set(x + 1.2, 1.15, 0.003);
      this.scene.add(sig);
    }
    // portrait of the artist (placeholder until a photo is supplied)
    const pw = 0.46, ph = 0.6;
    const portrait = buildFrame('oak-thin', pw, ph, 0.05);
    portrait.group.position.set(x + 4.05, HANG_Y + 0.1, 0);
    this.scene.add(portrait.group);
    this.addContactShadow(portrait.group, portrait.outerW, portrait.outerH);
    if (about.photo) this.loadInto(portrait.picture, about.photo.large);
    else portrait.picture.material.map = this.placeholderPortrait(about.name.en);
    portrait.picture.material.needsUpdate = true;
    this.exhibits.push({ x: x + 4.05, y: HANG_Y + 0.1, size: 0.8 });
    this.exhibits.push({ x: x + 1.9, y: 1.75, size: 2.4, soft: true });
    this.anchors.push({
      type: 'intro', cx: x + introW / 2, viewW: introW * 0.96, viewH: 2.4, lookY: HANG_Y + 0.05,
      // on narrow (portrait) screens the entrance is seen in two steps: the name, then the photo
      parts: [
        { cx: x + 1.95, viewW: 3.1, viewH: 2.2, lookY: HANG_Y + 0.2 },
        { cx: x + 4.05, viewW: 1.3, viewH: 1.8, lookY: HANG_Y + 0.1 },
      ],
    });
    segments.push({ x0: x, x1: x + introW, color: null });
    x += introW;

    rooms.forEach((room, ri) => {
      if (room.title) {
        // a titled room starts with a doorway into it
        this.addDoorway(x, x + DOOR_W);
        segments.push({ gap: true });
        x += DOOR_W;
        const tw = 3.2;
        this.addText((l) => [
          { text: (l === 'uk' ? 'Зала ' : 'Room ') + (ri + 1), family: SANS, size: 0.055, weight: 500, color: '#6d655b', tracking: 8 },
          { text: room.title[l], family: SERIF, size: 0.2, weight: 500, color: '#24201c', gap: 0.03 },
        ], x + 0.5, 1.95, { width: tw - 0.8 });
        this.exhibits.push({ x: x + tw / 2, y: 1.8, size: 2.0, soft: true });
        this.anchors.push({ type: 'room', room, cx: x + tw / 2, viewW: tw * 1.05, viewH: 2.2, lookY: HANG_Y + 0.1 });
        segments.push({ x0: x, x1: x + tw, color: room.wall || null });
        x += tw;
      }
      for (const work of room.works) {
        const bay = this.addWork(work, room, x);
        segments.push({ x0: x, x1: x + bay, color: work.wall || room.wall || null });
        x += bay;
      }
    });

    // End bay
    const endW = 4.2;
    this.addText((l) => {
      const a = this.data.about;
      const lines = [
        { text: l === 'uk' ? 'Дякую за візит' : 'Thank you for visiting', family: SERIF, size: 0.2, weight: 500, color: '#24201c' },
      ];
      if (a.email) lines.push({ text: a.email, family: SANS, size: 0.065, color: '#4b443d', gap: 0.12 });
      for (const lk of a.links) lines.push({ text: lk.label, family: SANS, size: 0.065, color: '#4b443d', gap: 0.03 });
      return lines;
    }, x + endW / 2, 2.05, { width: endW - 1.2, align: 'center' });
    this.exhibits.push({ x: x + endW / 2, y: 1.8, size: 2.2, soft: true });
    this.anchors.push({ type: 'end', cx: x + endW / 2, viewW: endW, viewH: 2.4, lookY: HANG_Y + 0.05 });
    segments.push({ x0: x, x1: x + endW + 6, color: null });
    x += endW;

    // Merge neighbouring wall pieces of the same colour; leave a fine reveal where colours change.
    let run = null;
    const flush = () => { if (run) this.addWall(run.x0, run.x1, run.color); run = null; };
    for (const s of [{ x0: -6, x1: 0, color: null }, ...segments]) {
      if (s.gap) { flush(); continue; }
      if (run && run.color === s.color && Math.abs(run.x1 - s.x0) < 1e-6) { run.x1 = s.x1; continue; }
      flush();
      run = { ...s };
      if (s.color) { run.x0 += 0.004; run.x1 -= 0.004; }
    }
    flush();
    this.length = x;

    const floorGeo = new THREE.PlaneGeometry(x + 30, 16);
    floorGeo.rotateX(-Math.PI / 2);
    floorGeo.translate(x / 2, 0, 3);
    worldUV(floorGeo, this.floorSpan, 'xz');
    const floor = new THREE.Mesh(floorGeo, this.floorMat);
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  addDoorway(x0, x1) {
    const back = new THREE.BoxGeometry(x1 - x0 + 3, WALL_H, 0.2);
    back.translate((x0 + x1) / 2, WALL_H / 2, -2.6);
    worldUV(back, 1.6);
    const m = new THREE.Mesh(back, this.wallMaterial('#d9d3c8'));
    m.receiveShadow = true;
    this.scene.add(m);
    // a dim light inside the next room, so the opening reads as depth rather than a hole
    const glow = new THREE.PointLight(0xffe8cc, 2.2, 6, 2);
    glow.position.set((x0 + x1) / 2, 3.2, -1.6);
    this.scene.add(glow);
  }

  addContactShadow(group, w, h) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w + 0.12, h + 0.14),
      new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: this.softShadow, transparent: true, opacity: 0.32, depthWrite: false }),
    );
    m.position.set(group.position.x, group.position.y - 0.025, 0.001);
    this.scene.add(m);
  }

  addWork(work, room, x) {
    const wM = work.sizeCm.w / 100, hM = work.sizeCm.h / 100;
    const frame = buildFrame(work.frame, wM, hM, work.matCm != null ? work.matCm / 100 : null);
    const label = createLabel(work, this.lang);
    const contentW = frame.outerW + LABEL_GAP + label.widthM;
    const bayW = Math.max(contentW + 1.5, 3.0);
    const x0 = x + (bayW - contentW) / 2;
    const cy = Math.max(HANG_Y, frame.outerH / 2 + 0.55);
    const px = x0 + frame.outerW / 2;

    frame.group.position.set(px, cy, 0);
    frame.group.userData.workIndex = this.works.length;
    this.scene.add(frame.group);
    this.addContactShadow(frame.group, frame.outerW, frame.outerH);

    const lx = x0 + frame.outerW + LABEL_GAP + label.widthM / 2;
    const placeLabel = () => {
      // museum habit: the label's bottom lines up with the frame's bottom edge
      const bottom = Math.max(cy - frame.outerH / 2, 0.95);
      label.mesh.position.set(lx, bottom + label.heightM / 2, 0.002);
    };
    placeLabel();
    this.scene.add(label.mesh);
    this.texts.push({ redraw: (l) => { label.redraw(l); placeLabel(); } });

    const entry = {
      data: work, room, frame, label, px, cy,
      cx: x0 + contentW / 2, contentW,
      loaded: 'none',
    };
    this.works.push(entry);
    this.anchors.push({ type: 'work', work: entry, cx: entry.cx, viewW: bayW * 0.98, viewH: frame.outerH + 1.25, lookY: cy - 0.06 });
    this.exhibits.push({ x: px, y: cy, size: Math.max(frame.outerW, frame.outerH), work: entry });
    return bayW;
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

  // ---------- lights: a small pool of spotlights follows the visitor ----------
  initLights() {
    this.scene.add(new THREE.HemisphereLight(0xfff1e0, 0x5a4030, 0.32));
    const fill = new THREE.DirectionalLight(0xfff1e0, 0.18);
    fill.position.set(0, 6, 8);
    this.scene.add(fill);
    this.fill = fill;

    const n = this.lowPower ? 3 : 4;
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
      s.shadow.camera.far = 8;
      this.scene.add(s);
      this.scene.add(s.target);
      s.userData.exhibit = null;
      this.spots.push(s);
    }
  }

  updateSpots() {
    const camX = this.camera.position.x;
    const nearest = [...this.exhibits].sort((a, b) => Math.abs(a.x - camX) - Math.abs(b.x - camX)).slice(0, this.spots.length);
    const free = this.spots.filter((s) => !nearest.includes(s.userData.exhibit));
    for (const ex of nearest) {
      if (this.spots.some((s) => s.userData.exhibit === ex)) continue;
      const s = free.shift();
      s.userData.exhibit = ex;
      const lightPos = new THREE.Vector3(ex.x, 3.9, 1.75);
      const target = new THREE.Vector3(ex.x, ex.y - 0.04, 0);
      s.position.copy(lightPos);
      s.target.position.copy(target);
      const d = lightPos.distanceTo(target);
      const reach = ex.size / 2 + (ex.soft ? 0.6 : 0.42);
      s.angle = Math.min(Math.atan(reach / d) * 1.15, 1.0);
      s.penumbra = ex.soft ? 0.9 : 0.6;
      s.intensity = (ex.soft ? 3.2 : 5.5) * d * d;
      s.shadow.camera.updateProjectionMatrix();
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  // ---------- camera ----------
  get narrow() { return this.camera.aspect < 0.9; }

  buildStops() {
    const current = this.stops[this.index];
    this.stops = [];
    for (const a of this.anchors) {
      if (this.narrow && a.parts) a.parts.forEach((p, k) => this.stops.push({ ...a, ...p, anchor: a, part: k }));
      else this.stops.push({ ...a, anchor: a, part: 0 });
    }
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
    if (wasNarrow !== this.narrow) this.buildStops();
    this.applyStop(false);
  }

  distanceFor(viewW, viewH) {
    const t = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    return Math.max(viewH / 2 / t, viewW / 2 / (t * this.camera.aspect));
  }

  viewFor(stop) {
    if (this.focused && stop.type === 'work') {
      const e = stop.work;
      if (this.narrow) {
        // phones: the painting alone; its label text is shown on screen instead
        const d = Math.max(this.distanceFor(e.frame.outerW + 0.12, e.frame.outerH + 0.5), 0.5);
        return { x: e.px, y: e.cy - 0.12, z: d, lookY: e.cy - 0.12 };
      }
      const h = Math.max(e.frame.outerH, e.label.heightM) + 0.22;
      const d = Math.max(this.distanceFor(e.contentW + 0.3, h), 0.6);
      return { x: e.cx, y: e.cy + 0.01, z: d, lookY: e.cy };
    }
    if (this.narrow && stop.type === 'work') {
      const e = stop.work;
      const d = THREE.MathUtils.clamp(this.distanceFor(e.contentW + 0.45, e.frame.outerH + 1), 2.2, 7.5);
      return { x: e.cx, y: 1.5, z: d, lookY: stop.lookY - 0.1 };
    }
    // stand far enough back that a strip of floor shows below the wall
    const lookY = stop.lookY - 0.36;
    const t = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const floorD = (lookY + 0.3) / t;
    const d = THREE.MathUtils.clamp(Math.max(this.distanceFor(stop.viewW, stop.viewH), floorD), 2.6, this.narrow ? 10 : 7.5);
    return { x: stop.cx, y: 1.5, z: d, lookY };
  }

  applyStop(jump) {
    const stop = this.stops[this.index];
    if (!stop) return;
    this.target = this.viewFor(stop);
    if (jump) {
      this.camPos.set(this.target.x, this.target.y, this.target.z);
      this.lookY = this.target.lookY;
    }
    this.settled = false;
  }

  go(index, { jump = false } = {}) {
    const i = THREE.MathUtils.clamp(index, 0, this.stops.length - 1);
    if (i !== this.index && this.focused) this.setFocus(false, false);
    this.index = i;
    this.applyStop(jump);
    this.cb.onStop?.(this.stops[i], i);
  }

  // jump straight to the current target (used by tests and deep links)
  snap() {
    this.camPos.set(this.target.x, this.target.y, this.target.z);
    this.lookY = this.target.lookY;
    this.vel = {};
  }

  next() { this.go(this.index + 1); }
  prev() { this.go(this.index - 1); }

  setFocus(on, apply = true) {
    const stop = this.stops[this.index];
    on = on && stop.type === 'work';
    if (on === this.focused) return;
    this.focused = on;
    if (on) this.ensureLoaded(stop.work, 'large');
    if (apply) this.applyStop(false);
    this.cb.onFocus?.(on, stop);
  }

  // ---------- picking ----------
  pick(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster ||= new THREE.Raycaster();
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.works.map((w) => w.frame.group), true);
    if (!hits.length) return null;
    let o = hits[0].object;
    while (o && o.userData.workIndex === undefined) o = o.parent;
    return o ? this.works[o.userData.workIndex] : null;
  }

  click(clientX, clientY) {
    const work = this.pick(clientX, clientY);
    if (!work) { if (this.focused) this.setFocus(false); return; }
    if (this.focused && this.stops[this.index].work === work) { this.setFocus(false); return; }
    if (this.index !== work.stopIndex) this.go(work.stopIndex);
    this.setFocus(true);
  }

  // ---------- lazy image loading ----------
  loadInto(mesh, url, onDone) {
    this.textureLoader.load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = this.maxAniso;
      const old = mesh.material.map;
      mesh.material.map = t;
      mesh.material.color.set(0xffffff);
      mesh.material.needsUpdate = true;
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
    for (const w of this.works) {
      const d = Math.abs(w.stopIndex - this.index);
      if (d <= 1) this.ensureLoaded(w, 'large');
      else if (d <= 4) this.ensureLoaded(w, 'preview');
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
    const prevX = this.camPos.x;
    this.camPos.x = smoothDamp(this.camPos.x, t.x, this.vel, 'x', st, dt);
    this.camPos.y = smoothDamp(this.camPos.y, t.y, this.vel, 'y', st, dt);
    this.camPos.z = smoothDamp(this.camPos.z, t.z, this.vel, 'z', st, dt);
    this.lookY = smoothDamp(this.lookY, t.lookY, this.vel, 'look', st, dt);

    // walking: a gentle head bob tied to distance travelled, with footsteps
    const speed = Math.abs(this.vel.x || 0) + Math.abs(this.vel.z || 0) * 0.6;
    this.walkPhase += Math.abs(this.camPos.x - prevX) / 0.75 * Math.PI;
    const steps = Math.floor(this.walkPhase / Math.PI);
    if (steps !== this.lastStepCount) {
      this.lastStepCount = steps;
      if (speed > 0.35) this.cb.onFootstep?.(Math.min(speed / 3, 1));
    }
    const bob = Math.abs(Math.sin(this.walkPhase)) * 0.018 * Math.min(speed / 2, 1);

    this.camera.position.set(this.camPos.x, this.camPos.y + bob, this.camPos.z);
    this.camera.lookAt(this.camPos.x, this.lookY + bob * 0.5, 0);

    const moving = speed > 0.01 || Math.abs(this.camPos.x - t.x) > 0.002;
    if (!moving && !this.settled) this.settled = true;
    if (this.frameCount++ % 10 === 0 || moving) {
      this.updateSpots();
      this.updateLoading();
    }
    this.renderer.render(this.scene, this.camera);
  }
}
Gallery.prototype.frameCount = 0;
