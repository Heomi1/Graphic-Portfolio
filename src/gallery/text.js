// Text drawn onto canvases: museum labels beside each work and "vinyl" lettering on the wall.
import { LABEL_W } from './plan.js';
import * as THREE from 'three';

export const SERIF = '"Cormorant Garamond", Georgia, serif';
export const SANS = 'Manrope, "Helvetica Neue", Arial, sans-serif';

function wrap(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

const PX_PER_M = 5200; // label canvas resolution: crisp when the camera walks up

/**
 * Museum label. Returns { mesh, widthM, heightM, redraw(lang) }.
 * The card is a thin box (so it catches light and casts a tiny shadow).
 */
export function createLabel(work, lang) {
  const widthM = LABEL_W;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const W = Math.round(widthM * PX_PER_M);
  const pad = 64;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;

  const front = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.9 });
  const edge = new THREE.MeshStandardMaterial({ color: 0xefebe3, roughness: 0.9 });
  const geo = new THREE.BoxGeometry(widthM, 0.1, 0.004);
  const mesh = new THREE.Mesh(geo, [edge, edge, edge, edge, front, edge]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const layout = (l) => {
    const blocks = [];
    const titleFont = `600 96px ${SERIF}`;
    const metaFont = `500 46px ${SANS}`;
    const bodyFont = `500 44px ${SANS}`;
    const inner = W - pad * 2;
    ctx.font = titleFont;
    for (const t of wrap(ctx, work.title[l], inner)) blocks.push({ font: titleFont, text: t, lh: 100, color: '#1d1a17' });
    blocks.push({ gap: 18 });
    const meta = [work.year, work.medium[l], work.sizeLabel].filter(Boolean);
    ctx.font = metaFont;
    for (const m of meta) for (const t of wrap(ctx, m, inner)) blocks.push({ font: metaFont, text: t, lh: 62, color: '#3f3932' });
    if (work.description[l]) {
      blocks.push({ gap: 34 });
      blocks.push({ rule: true });
      blocks.push({ gap: 40 });
      ctx.font = bodyFont;
      const lines = wrap(ctx, work.description[l], inner).slice(0, 16);
      for (const t of lines) blocks.push({ font: bodyFont, text: t, lh: 64, color: '#1f1c19' });
    }
    const H = pad * 2 + blocks.reduce((s, b) => s + (b.lh || b.gap || 2), 0);
    return { blocks, H };
  };

  const api = { mesh, widthM, heightM: 0.1 };
  api.redraw = (l) => {
    const { blocks, H } = layout(l);
    canvas.width = W;
    canvas.height = H;
    ctx.fillStyle = '#f6f3ec';
    ctx.fillRect(0, 0, W, H);
    let y = pad;
    ctx.textBaseline = 'top';
    for (const b of blocks) {
      if (b.gap) { y += b.gap; continue; }
      if (b.rule) { ctx.fillStyle = '#b8afa3'; ctx.fillRect(pad, y, 90, 3); y += 2; continue; }
      ctx.font = b.font;
      ctx.fillStyle = b.color;
      ctx.fillText(b.text, pad, y + (b.lh - parseInt(b.font.match(/(\d+)px/)[1], 10)) / 2);
      y += b.lh;
    }
    texture.dispose(); // canvas size changed: let three re-upload
    texture.needsUpdate = true;
    api.heightM = H / PX_PER_M;
    mesh.scale.y = api.heightM / 0.1;
  };
  api.redraw(lang);
  return api;
}

/**
 * Wall lettering: lines of text on a transparent canvas, as if painted/vinyl on the plaster.
 * lines: [{ text, font, size (m), color, gap (m, before) }]
 */
export function createWallText(lines, { width = 3, align = 'left', pxPerM = 900 } = {}) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const material = new THREE.MeshStandardMaterial({ map: texture, transparent: true, roughness: 0.75, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.receiveShadow = true;

  const api = { mesh, widthM: width, heightM: 0 };
  api.set = (newLines) => {
    const W = Math.round(width * pxPerM);
    const measured = [];
    for (const ln of newLines) {
      ctx.font = `${ln.weight || 400} ${ln.style || ''} ${Math.round(ln.size * pxPerM)}px ${ln.family || SERIF}`;
      for (const t of wrap(ctx, ln.text, W)) measured.push({ ...ln, text: t });
    }
    const H = Math.ceil(measured.reduce((s, l) => s + (l.gap || 0) * pxPerM + l.size * pxPerM * 1.25, 0)) + 8;
    canvas.width = W;
    canvas.height = H;
    let y = 0;
    ctx.textBaseline = 'top';
    ctx.textAlign = align;
    for (const l of measured) {
      y += (l.gap || 0) * pxPerM;
      ctx.font = `${l.weight || 400} ${l.style || ''} ${Math.round(l.size * pxPerM)}px ${l.family || SERIF}`;
      ctx.fillStyle = l.color || '#2a2622';
      if (l.tracking) ctx.letterSpacing = `${l.tracking}px`; else ctx.letterSpacing = '0px';
      ctx.fillText(l.text, align === 'center' ? W / 2 : 0, y + l.size * pxPerM * 0.1);
      y += l.size * pxPerM * 1.25;
    }
    texture.dispose();
    texture.needsUpdate = true;
    api.heightM = H / pxPerM;
    mesh.scale.set(width, api.heightM, 1);
  };
  api.set(lines);
  return api;
}

/**
 * Turns wall lettering into raised metal letters standing `lift` off the wall (whose face is at `wall`): a few copies one behind the other
 * give them thickness, and a blurred one on the wall is their shadow, falling downwards from lamps above.
 * Returns the meshes that need the wall's light (the shadow takes none).
 */
export function raiseLetters({ mesh }, { wall = 0, lift = 0.012, depth = 0.018, drop = 0.03 } = {}) {
  const map = mesh.material.map;
  const shadow = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ map, color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false }));
  shadow.material.onBeforeCompile = (sh) => {
    // the smaller copies of the image are blurred ones: read the letters' shape from those
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', 'diffuseColor.a *= ( texture2D( map, vMapUv, 1.5 ).a + texture2D( map, vMapUv, 3.0 ).a ) * 0.5;');
  };
  shadow.raycast = () => {};
  mesh.add(shadow);
  const N = 4, sides = [];
  for (let k = 0; k < N; k++) {
    const m = mesh.material.clone();
    m.map = map;
    m.color.setScalar(0.45); // the letters' edges, in their own shade
    const s = new THREE.Mesh(mesh.geometry, m);
    s.position.z = -depth * (1 - k / N);
    s.renderOrder = 4 + k;
    s.raycast = () => {};
    mesh.add(s);
    sides.push(s);
  }
  shadow.renderOrder = 3;
  mesh.renderOrder = 4 + N;
  const place = () => {
    mesh.position.z = wall + lift + depth;
    shadow.position.set(0, -drop / mesh.scale.y, -(lift + depth) + 0.001);
  };
  place();
  return { meshes: [mesh, ...sides], place };
}
