// Reads the works (from Google Drive when it is set up, see sync-drive.mjs; otherwise content/, a
// mirror of the Drive "Portfolio" folder kept in the repository) and produces
//   public/media/…            web-sized images (small preview + large)
//   public/baked/…            the rooms baked in Blender (listed in src/generated/baked.json)
//   src/generated/gallery.json  everything the site needs to lay out the gallery
//
// Folder rules (same as in Drive):
//   content/_about/            about.txt (+ photo.*, signature.*)
//   content/gallery/NN - Title/            a work (contains an image + info.txt)
//   content/gallery/NN - Room/NN - Title/  a work inside a room (room.txt optional)
//   Anything starting with "_" is skipped (e.g. "_TEMPLATE - copy me").
//   The NN number decides the order.

import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import { parseInfo, parseSize, slugify, splitOrderName } from './parse-info.mjs';
import { syncDrive } from './sync-drive.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
let CONTENT = path.join(ROOT, 'content'); // or .drive-content/, see main()
const OUT_MEDIA = path.join(ROOT, 'public', 'media');
const OUT_BAKED = path.join(ROOT, 'public', 'baked');
const OUT_JSON = path.join(ROOT, 'src', 'generated', 'gallery.json');
// encoded images, kept between builds by their source's content hash (Vercel keeps node_modules
// between builds), so a build only encodes new or changed images
const CACHE = path.join(ROOT, 'node_modules', '.cache', 'gallery-media');

const IMAGE_RE = /\.(jpe?g|png|webp|tiff?)$/i;
const INFO_RE = /^(info|description)(\.(txt|md))?$/i;
const FRAMES = ['gilded-classic', 'gilded-ornate', 'oak-thin', 'oak-wide', 'black-thin', 'white-gallery', 'none'];
const DEFAULT_FRAME = 'gilded-classic';
const PREVIEW_PX = 640;
const LARGE_PX = 2560;

const warnings = [];
const warn = (msg) => warnings.push(msg);

async function listDir(dir) {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => !e.name.startsWith('_') && !e.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  } catch {
    return [];
  }
}

async function readText(file) {
  try { return await fs.readFile(file, 'utf8'); } catch { return null; }
}

async function findFile(dir, re) {
  const entries = await listDir(dir);
  const hit = entries.find((e) => e.isFile() && re.test(e.name));
  return hit ? path.join(dir, hit.name) : null;
}

// the wall: line of an info doc: which wall (seen on entering the room), a colour for the wall behind, or both.
// Sides as the site numbers them: 0 left, 1 front, 2 right, 3 back
const SIDES = [
  [1, /^(1|front|far|спереду|передня)$/i], [2, /^(2|right|праворуч|права)$/i],
  [3, /^(3|back|позаду|задня)$/i], [0, /^(4|left|ліворуч|ліва)$/i],
];
function parseWall(value, folder) {
  const out = { side: null, colour: null };
  for (const word of (value || '').split(/[\s,;]+/).filter(Boolean)) {
    const side = SIDES.find(([, re]) => re.test(word));
    if (side) [out.side] = side;
    else if (/^#?[0-9a-f]{6}$/i.test(word)) out.colour = `#${word.replace('#', '')}`;
    else warn(`"${folder}": "${word}" is not a wall (front, right, back, left or 1 to 4) or a colour, ignored.`);
  }
  return out;
}

const yes = (v) => /^(true|yes|on|1|так)$/i.test((v || '').trim());

async function exists(file) {
  try { await fs.access(file); return true; } catch { return false; }
}

async function processImage(src, outBase) {
  await fs.mkdir(path.dirname(path.join(OUT_MEDIA, outBase)), { recursive: true });
  await fs.mkdir(CACHE, { recursive: true });
  const bytes = await fs.readFile(src);
  const hash = createHash('sha1').update(bytes).digest('hex').slice(0, 16);
  const meta = await sharp(bytes).metadata();
  const portraitSwap = (meta.orientation ?? 1) >= 5; // EXIF-rotated: width and height swap
  const width = portraitSwap ? meta.height : meta.width;
  const height = portraitSwap ? meta.width : meta.height;
  const write = async (px, suffix, quality) => {
    // the content's fingerprint is in the name: a changed picture (e.g. replaced in Drive) gets a new
    // address, so no browser or cache can go on showing the old one
    const rel = `${outBase}-${hash.slice(0, 10)}-${suffix}.webp`;
    const cached = path.join(CACHE, `${hash}-${px}-${quality}.webp`);
    if (!(await exists(cached))) {
      await sharp(bytes).rotate()
        .resize({ width: px, height: px, fit: 'inside', withoutEnlargement: true })
        .webp({ quality })
        .toFile(cached);
    }
    await fs.copyFile(cached, path.join(OUT_MEDIA, rel));
    return `/media/${rel}`;
  };
  const preview = await write(PREVIEW_PX, 'preview', 78);
  const large = await write(LARGE_PX, 'large', 90);
  if (Math.max(width, height) < 2000) {
    warn(`${path.relative(CONTENT, src)} is only ${width}×${height}px; it will look soft up close (3000–4000px recommended).`);
  }
  return { width, height, hash, preview, large };
}

async function buildWork(dir, roomSlug) {
  const folder = path.basename(dir);
  const { order, name } = splitOrderName(folder);
  const imageFile = await findFile(dir, IMAGE_RE);
  if (!imageFile) { warn(`"${folder}" has no image, skipped.`); return null; }
  const infoFile = await findFile(dir, INFO_RE);
  const info = infoFile ? parseInfo(await readText(infoFile)) : {};
  if (!infoFile) warn(`"${folder}" has no info file; using the folder name as title.`);

  const slug = `${roomSlug}/${slugify(name) || order}`;
  const image = await processImage(imageFile, slug);

  let frame = (info.frame || '').trim().toLowerCase() || DEFAULT_FRAME;
  if (!FRAMES.includes(frame)) { warn(`"${folder}": unknown frame "${frame}", using ${DEFAULT_FRAME}.`); frame = DEFAULT_FRAME; }

  // Real size: from size_cm, otherwise 60 cm on the long side.
  let size = parseSize(info.size_cm);
  if (!size) {
    const aspect = image.width / image.height;
    size = aspect >= 1 ? { w: 60, h: 60 / aspect } : { w: 60 * aspect, h: 60 };
  }
  const wall = parseWall(info.wall, folder);

  return {
    id: slug,
    order,
    title: { en: info.title_en || name, uk: info.title_uk || info.title_en || name },
    year: info.year || '',
    medium: { en: info.medium_en || '', uk: info.medium_uk || info.medium_en || '' },
    description: { en: info.description_en || '', uk: info.description_uk || info.description_en || '' },
    sizeCm: { w: +size.w.toFixed(1), h: +size.h.toFixed(1) },
    sizeLabel: info.size_cm ? info.size_cm.replace(/\s*[x×х]\s*/i, ' × ') + ' cm' : '',
    frame,
    matCm: info.mat_cm ? parseFloat(info.mat_cm) || 0 : null,
    wall: wall.colour,
    side: wall.side,
    barrier: yes(info.barrier),
    image,
  };
}

async function isWorkDir(dir) {
  return Boolean(await findFile(dir, IMAGE_RE));
}

async function buildAbout() {
  const dir = path.join(CONTENT, '_about');
  const raw = await readText(path.join(dir, 'about.txt'));
  const info = raw ? parseInfo(raw, { multi: ['link'] }) : {};
  const photoFile = await findFile(dir, /^photo\./i);
  const signFile = await findFile(dir, /^signature\./i);
  const out = {
    name: { en: info.name_en || 'Artist', uk: info.name_uk || info.name_en || 'Художниця' },
    tagline: { en: info.tagline_en || '', uk: info.tagline_uk || '' },
    bio: { en: info.bio_en || '', uk: info.bio_uk || info.bio_en || '' },
    email: info.email || '',
    links: (info.link || []).map((l) => {
      const [label, url] = l.split('|').map((s) => s.trim());
      return { label, url };
    }).filter((l) => l.url),
    photo: null,
    signature: null,
  };
  if (photoFile) out.photo = await processImage(photoFile, 'about/photo');
  if (signFile) {
    await fs.mkdir(path.join(OUT_MEDIA, 'about'), { recursive: true });
    const png = await sharp(signFile).resize({ width: 1200, withoutEnlargement: true }).png().toBuffer();
    const name = `about/signature-${createHash('sha1').update(png).digest('hex').slice(0, 10)}.png`; // fingerprinted, as above
    await fs.writeFile(path.join(OUT_MEDIA, name), png);
    out.signature = `/media/${name}`;
  }
  return out;
}

// The rooms baked in Blender and their scanned surfaces, copied to public/baked with a fingerprint in each name:
// browsers may keep them for a year, and a new bake still reaches everyone at once.
async function buildBaked(rooms) {
  await fs.rm(OUT_BAKED, { recursive: true, force: true });
  await fs.mkdir(OUT_BAKED, { recursive: true });
  const publish = async (file, name, webp = false) => {
    let data = await fs.readFile(file);
    if (webp) data = await sharp(data).webp({ quality: 88, smartSubsample: true }).toBuffer();
    const out = `${name}-${createHash('sha256').update(data).digest('hex').slice(0, 10)}${webp ? '.webp' : path.extname(file)}`;
    await fs.writeFile(path.join(OUT_BAKED, out), data);
    return `/baked/${out}`;
  };
  const list = { surfaces: {}, floors: [], shells: [], bounces: {} };
  for (const f of (await listDir(path.join(ROOT, 'assets', 'surfaces'))).filter((x) => IMAGE_RE.test(x.name))) {
    const name = path.parse(f.name).name;
    list.surfaces[name] = await publish(path.join(ROOT, 'assets', 'surfaces', f.name), name, /_(colour|tone)$/.test(name)); // colours only: WebP would blur a normal map
  }
  for (const d of await listDir(path.join(ROOT, 'assets', 'baked'))) {
    const dir = path.join(ROOT, 'assets', 'baked', d.name);
    const meta = JSON.parse(await fs.readFile(path.join(dir, 'meta.json'), 'utf8'));
    if (meta.bounce) { // the light a room's own works send round it (REBAKE: true)
      list.bounces[meta.bounce] = { key: meta.key, lightmap: await publish(path.join(dir, 'bounce.exr'), d.name) };
      continue;
    }
    const files = { shell: await publish(path.join(dir, 'shell.glb'), `${d.name}-shell`), lightmap: await publish(path.join(dir, 'lightmap.exr'), `${d.name}-lightmap`) };
    if (meta.hall) { list.hall = { S: meta.S, ...meta.hall, ...files }; continue; } // the entrance hall
    list.shells.push({ doors: meta.doors, S: meta.S, ...files });
  }
  // the parquet, as one image over a whole floor; half: how far it reaches from the room's middle (m)
  const floors = JSON.parse(await fs.readFile(path.join(ROOT, 'assets', 'surfaces', 'floors.json'), 'utf8'));
  for (const [name, half] of Object.entries(floors)) {
    list.floors.push({ half, colour: list.surfaces[name] });
    delete list.surfaces[name];
  }
  // read by the bake on GitHub (.github/workflows/bake.yml): the rooms whose room.txt says REBAKE: true
  await fs.writeFile(path.join(ROOT, 'public', 'rebake.json'), JSON.stringify({ rooms: rooms.filter((r) => r.rebake).map((r) => r.id) }));
  await fs.writeFile(path.join(path.dirname(OUT_JSON), 'baked.json'), JSON.stringify(list, null, 2));
}

async function main() {
  CONTENT = await syncDrive();
  await fs.rm(OUT_MEDIA, { recursive: true, force: true });
  await fs.mkdir(OUT_MEDIA, { recursive: true });

  const rooms = [];
  // the first room's own room.txt lies beside its works; only REBAKE is read from it
  const first = parseInfo((await readText(path.join(CONTENT, 'gallery', 'room.txt'))) || '');
  const loose = { id: 'main', title: null, rebake: yes(first.rebake), works: [] };
  for (const entry of await listDir(path.join(CONTENT, 'gallery'))) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(CONTENT, 'gallery', entry.name);
    if (await isWorkDir(dir)) {
      const w = await buildWork(dir, 'main');
      if (w) loose.works.push(w);
      continue;
    }
    const { name } = splitOrderName(entry.name);
    const roomSlug = slugify(name) || 'room';
    const info = parseInfo((await readText(path.join(dir, 'room.txt'))) || '');
    const room = {
      id: roomSlug,
      title: { en: info.title_en || name, uk: info.title_uk || info.title_en || name },
      rebake: yes(info.rebake),
      works: [],
    };
    for (const sub of await listDir(dir)) {
      if (!sub.isDirectory()) continue;
      const w = await buildWork(path.join(dir, sub.name), roomSlug);
      if (w) room.works.push(w);
    }
    if (room.works.length) rooms.push(room);
  }
  if (loose.works.length) rooms.unshift(loose);

  const data = { about: await buildAbout(), rooms };
  await fs.mkdir(path.dirname(OUT_JSON), { recursive: true });
  await fs.writeFile(OUT_JSON, JSON.stringify(data, null, 2));
  await buildBaked(rooms);

  const count = rooms.reduce((n, r) => n + r.works.length, 0);
  console.log(`Gallery built: ${rooms.length} room(s), ${count} work(s).`);
  for (const w of warnings) console.warn(`  ⚠ ${w}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
