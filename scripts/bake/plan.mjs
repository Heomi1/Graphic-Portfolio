// Works out what has to be baked for the rooms that say REBAKE: true, from the site as it is online.
//
//   SITE=https://… node scripts/bake/plan.mjs .bake
//
// The works live in Google Drive, which only Vercel's build may read, so this reads the finished site instead:
// it opens it, takes each room's layout, and compares that with what assets/baked was made for. Writes the
// layouts and the pictures the bakes need to .bake/, and the list of jobs to .bake/plan.json (and, on GitHub, to the
// step's outputs): a room with REBAKE: true whose works differ from its last bake (bake_bounce.py, minutes).
//
// The empty rooms are baked by hand, once for every size and set of doors (docs/HANDOFF.md). TRY: a room's id, to bake
// it as a trial.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const BAKED = path.join(ROOT, 'assets', 'baked');
const SITE = (process.env.SITE || 'http://localhost:4173').replace(/\/$/, '');
const OUT = path.resolve(process.argv[2] || '.bake');

const dir = path.join(OUT, 'layouts');
await fs.rm(dir, { recursive: true, force: true });
await fs.mkdir(dir, { recursive: true });
execFileSync('node', [path.join(ROOT, 'scripts/blender/extract-layout.cjs'), dir], { stdio: 'inherit', env: { ...process.env, SITE } });
const rooms = await Promise.all((await fs.readdir(dir)).map(async (f) => JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'))));

const wanted = rooms.filter((r) => r.rebake || r.id === process.env.TRY).sort((a, b) => a.room - b.room);
if (wanted.some((r) => !r.baked)) {
  throw new Error('The site shows the old rooms, so there is nothing to bake for: a work is too wide for the largest room, or a baked file is missing.');
}
const bounces = [];
for (const r of wanted) {
  if (!/^[a-z0-9-]+$/.test(r.id)) throw new Error(`unexpected room id ${r.id}`);
  const name = `bounce-${r.id}`;
  const meta = await fs.readFile(path.join(BAKED, name, 'meta.json'), 'utf8').then(JSON.parse, () => null);
  if (meta?.key === r.key) continue;
  bounces.push({ name, room: r.room });
  for (const { image } of r.works) { // its pictures
    if (!/^\/media\/[\w./-]+$/.test(image) || image.includes('..')) throw new Error(`unexpected picture address ${image}`);
    const res = await fetch(SITE + image);
    if (!res.ok) throw new Error(`${image}: ${res.status}`);
    const file = path.join(OUT, 'media', image);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, Buffer.from(await res.arrayBuffer()));
  }
}

await fs.writeFile(path.join(OUT, 'plan.json'), `${JSON.stringify({ bounces }, null, 1)}\n`);
const say = !wanted.length ? 'No room says REBAKE: true.' : !bounces.length ? 'Every REBAKE room is baked as it hangs now.'
  : `Baking ${bounces.map((j) => j.name).join(', ')}.`;
console.log(say);
if (process.env.GITHUB_OUTPUT) {
  await fs.appendFile(process.env.GITHUB_OUTPUT, `any=${bounces.length > 0}\nbounces=${JSON.stringify(bounces)}\nsay=${say}\n`);
  await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `${say}\n`);
}
