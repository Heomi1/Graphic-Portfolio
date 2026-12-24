// Works out what has to be baked for the rooms that say REBAKE: true, from the site as it is online.
//
//   SITE=https://… node scripts/bake/plan.mjs .bake
//
// The works live in Google Drive, which only Vercel's build may read, so this reads the finished site instead:
// it opens it, takes each room's layout, and compares that with what assets/baked was made for. Writes the
// layouts and the pictures the bakes need to .bake/, and the list of jobs to .bake/plan.json (and, on GitHub, to the
// step's outputs):
//   - bounces: a room with REBAKE: true whose works differ from its last bake (bake_bounce.py, minutes);
//   - shells, hall: every room's empty shell, if the works have outgrown the baked size (build_room.py, about an
//     hour). Only a room with REBAKE: true starts this; until then the site shows the old rooms.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const BAKED = path.join(ROOT, 'assets', 'baked');
const SITE = (process.env.SITE || 'http://localhost:4173').replace(/\/$/, '');
const OUT = path.resolve(process.argv[2] || '.bake');
const STEP = 0.5; // new sizes are rounded up to this, so that the next larger work does not need a new bake at once
const mirrored = (d) => d.map((w) => ({ 0: 2, 2: 0 }[w] ?? w));
const name = (d) => `doors-${[...d].sort().join('-')}`;

async function layouts(size) {
  const dir = path.join(OUT, 'layouts');
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  execFileSync('node', [path.join(ROOT, 'scripts/blender/extract-layout.cjs'), dir], { stdio: 'inherit', env: { ...process.env, SITE, QUERY: `baked=0&size=${size}` } });
  const files = (await fs.readdir(dir)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return Promise.all(files.map(async (f) => JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'))));
}

const metas = {};
for (const d of await fs.readdir(BAKED)) metas[d] = JSON.parse(await fs.readFile(path.join(BAKED, d, 'meta.json'), 'utf8'));
const bakedS = metas.hall.S;

let rooms = await layouts(Math.max(bakedS, process.env.TRY ? +process.env.TRY_SIZE || 0 : 0)); // no smaller than the baked size
for (const r of rooms) r.rebake ||= r.id === process.env.TRY; // a trial
const wanted = rooms.filter((r) => r.rebake);
let S = bakedS;
const plan = { S, resized: false, shells: [], hall: false, bounces: [] };
if (wanted.length) {
  if (rooms[0].S > bakedS + 1e-3) {
    S = Math.ceil(rooms[0].S / STEP - 1e-6) * STEP;
    rooms = await layouts(S);
    for (const r of rooms) r.rebake ||= r.id === process.env.TRY;
    Object.assign(plan, { S, resized: true, hall: true });
  }
  const have = new Set(plan.resized ? [] : Object.keys(metas));
  for (const r of rooms) {
    if (have.has(name(r.doors)) || have.has(name(mirrored(r.doors)))) continue;
    have.add(name(r.doors));
    plan.shells.push({ name: name(r.doors), room: r.room });
  }
  for (const r of rooms.filter((x) => x.rebake)) {
    if (!/^[a-z0-9-]+$/.test(r.id)) throw new Error(`unexpected room id ${r.id}`);
    if (plan.resized || metas[`bounce-${r.id}`]?.key !== r.key) plan.bounces.push({ name: `bounce-${r.id}`, room: r.room });
  }
}

// the pictures, for the rooms that are baked
const used = new Set([...plan.shells, ...plan.bounces].map((j) => j.room).concat(plan.hall ? [1] : []));
for (const r of rooms.filter((x) => used.has(x.room))) {
  for (const { image } of r.works) {
    if (!/^\/media\/[\w./-]+$/.test(image) || image.includes('..')) throw new Error(`unexpected picture address ${image}`);
    const res = await fetch(SITE + image);
    if (!res.ok) throw new Error(`${image}: ${res.status}`);
    const file = path.join(OUT, 'media', image);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, Buffer.from(await res.arrayBuffer()));
  }
}

await fs.writeFile(path.join(OUT, 'plan.json'), `${JSON.stringify(plan, null, 1)}\n`);
const any = plan.shells.length + plan.bounces.length > 0;
const say = !wanted.length ? 'No room says REBAKE: true.' : !any ? 'Every REBAKE room is baked as it hangs now.'
  : `${plan.resized ? `The works need larger rooms: ${bakedS} m → ${S} m. ` : ''}Baking ${[...plan.shells, ...(plan.hall ? [{ name: 'hall' }] : []), ...plan.bounces].map((j) => j.name).join(', ')}.`;
console.log(say);
if (process.env.GITHUB_OUTPUT) {
  const shells = [...plan.shells, ...(plan.hall ? [{ name: 'hall', room: 1 }, { name: 'floor', room: 1 }] : [])];
  await fs.appendFile(process.env.GITHUB_OUTPUT, `any=${any}\nshells=${JSON.stringify(shells)}\nbounces=${JSON.stringify(plan.bounces)}\nsay=${say}\n`);
  await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `${say}\n`);
}
