// Copies the Google Drive "Portfolio" folder into .drive-content/ in the same layout as content/,
// so build-content.mjs can read either one.
//
// Drive (what the artist edits)            .drive-content/ (what the build reads)
//   Portfolio/_about/about (Google Doc)  →   _about/about.txt   (+ photo.*, signature.*)
//   Portfolio/NN - Title/info (Doc)      →   gallery/NN - Title/info.txt + the image
//   Portfolio/NN - Room/room (Doc)       →   gallery/NN - Room/room.txt
//   Portfolio/room (Doc)                 →   gallery/room.txt   (the first room's)
//   Portfolio/NN - Room/NN - Title/      →   gallery/NN - Room/NN - Title/
//   Folders starting with "_" (other than _about) are skipped, e.g. "_TEMPLATE - copy me".
//
// Sign-in: Workload Identity Federation, no stored key. The build's Vercel OIDC token (VERCEL_OIDC_TOKEN,
// given to builds when the project's OIDC Federation is on) is traded with Google's Security Token
// Service for a federated token, which then borrows the service account's access (read-only Drive).
// It runs only when these are set (on Vercel: Settings → Environment Variables):
//   GCP_PROJECT_NUMBER                       the Google Cloud project's number (not its id)
//   GCP_WORKLOAD_IDENTITY_POOL_ID            the pool, e.g. vercel
//   GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID   the pool's OIDC provider, e.g. vercel-oidc
//   GCP_SERVICE_ACCOUNT_EMAIL                the service account; the Portfolio folder is shared with it
//   DRIVE_FOLDER_ID                          the id of the Portfolio folder (from its address in Drive)
// Without them (as in Preview builds, where they aren't set) the build uses content/ from the repository.
//
// Common slips are mended rather than failing the build (each is reported in the build log):
//   - a work folder with several pictures and no info doc: each picture becomes its own work,
//     titled after the folder ("Title", "Title (2)", …), until the artist sorts them out;
//   - several pictures with an info doc: the first one (by name) is used;
//   - no _about folder in Drive: content/_about from the repository is used.
// While Drive holds fewer than DEMO_BELOW works, the demo rooms in content/gallery (folders whose name
// says "demo") are added, so the building doesn't look empty.
//
// Run on its own with `npm run sync` (with the variables above and a VERCEL_OIDC_TOKEN whose subject the
// service account trusts) to fetch Drive outside a Vercel build.

import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const DRIVE_CONTENT = path.join(ROOT, '.drive-content');
const REPO_CONTENT = path.join(ROOT, 'content');
// downloaded files, kept between builds by Drive file id and checksum (Vercel keeps node_modules)
const CACHE = path.join(ROOT, 'node_modules', '.cache', 'drive-files');
const DEMO_BELOW = 4;

const API = 'https://www.googleapis.com/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const DOC = 'application/vnd.google-apps.document';
const IMAGE_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/tiff': '.tif' };
const INFO_RE = /^(info|description)(\.(txt|md))?$/i;

// ---------- Google sign-in: Vercel OIDC token → federated token → the service account's token ----------

const STS = 'https://sts.googleapis.com/v1/token';
const IAM_CREDENTIALS = 'https://iamcredentials.googleapis.com/v1';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

const GCP_VARS = ['GCP_PROJECT_NUMBER', 'GCP_WORKLOAD_IDENTITY_POOL_ID', 'GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID', 'GCP_SERVICE_ACCOUNT_EMAIL'];

async function failure(step, res) {
  let detail = await res.text();
  try { const j = JSON.parse(detail); detail = j.error_description || j.error?.message || j.error || detail; } catch { /* plain text */ }
  return new Error(`${step} failed (${res.status}): ${detail}`);
}

export async function accessToken(env = process.env) {
  const oidc = env.VERCEL_OIDC_TOKEN;
  if (!oidc) throw new Error('VERCEL_OIDC_TOKEN is missing: turn on OIDC Federation in the Vercel project (Settings → Security), then redeploy.');
  // values pasted with quotes or spaces round them still work
  const v = (k) => env[k].trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  const provider = `//iam.googleapis.com/projects/${v('GCP_PROJECT_NUMBER')}/locations/global/workloadIdentityPools/`
    + `${v('GCP_WORKLOAD_IDENTITY_POOL_ID')}/providers/${v('GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID')}`;

  // 1. Security Token Service: the Vercel token for a federated Google token
  const sts = await fetch(STS, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
      audience: provider,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
      subjectToken: oidc,
      subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
    }),
  });
  // the provider's name goes into the message: comparing it with the one Google Cloud shows is the usual fix
  if (!sts.ok) throw await failure(`Google token exchange with provider ${provider} (check that this is the provider's full name, `
    + 'with the project NUMBER, and that pool and provider are active; then its issuer, allowed audience and attribute condition)', sts);
  const federated = (await sts.json()).access_token;

  // 2. IAM Credentials: the federated token for a short-lived token of the service account
  const email = v('GCP_SERVICE_ACCOUNT_EMAIL');
  const sa = await fetch(`${IAM_CREDENTIALS}/projects/-/serviceAccounts/${email}:generateAccessToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${federated}` },
    body: JSON.stringify({ scope: [DRIVE_SCOPE], lifetime: '3600s' }),
  });
  if (!sa.ok) throw await failure(`Acting as ${email} (check its Workload Identity User grant for this deployment's subject)`, sa);
  return (await sa.json()).accessToken;
}

// ---------- Drive ----------

export function driveClient(token) {
  const get = async (url) => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) return res;
      // rate limits and Google's occasional hiccups: wait and try again a few times
      if ((res.status === 429 || res.status >= 500) && attempt < 4) { await new Promise((r) => setTimeout(r, 800 * 2 ** attempt)); continue; }
      throw new Error(`Drive request failed (${res.status}) for ${url.replace(API, '')}: ${await res.text()}`);
    }
  };
  return {
    async list(folderId) {
      const files = [];
      let pageToken = '';
      do {
        const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
        const fields = encodeURIComponent('nextPageToken, files(id, name, mimeType, md5Checksum, modifiedTime, shortcutDetails)');
        const res = await get(`${API}/files?q=${q}&fields=${fields}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${pageToken ? `&pageToken=${pageToken}` : ''}`);
        const body = await res.json();
        files.push(...body.files);
        pageToken = body.nextPageToken || '';
      } while (pageToken);
      // a shortcut stands for what it points at
      return files.map((f) => (f.shortcutDetails
        ? { ...f, id: f.shortcutDetails.targetId, mimeType: f.shortcutDetails.targetMimeType, md5Checksum: null }
        : f));
    },
    async download(file) {
      return Buffer.from(await (await get(`${API}/files/${file.id}?alt=media&supportsAllDrives=true`)).arrayBuffer());
    },
    async exportText(file) {
      return (await get(`${API}/files/${file.id}/export?mimeType=text%2Fplain`)).text();
    },
  };
}

// ---------- copying ----------

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
const isImage = (f) => f.mimeType.startsWith('image/');
const extOf = (f) => IMAGE_EXT[f.mimeType] || path.extname(f.name).toLowerCase();
const usable = (f) => /^\.(jpe?g|png|webp|tiff?)$/.test(extOf(f)); // e.g. not HEIC from a phone
const isDoc = (f) => f.mimeType === DOC || f.mimeType === 'text/plain';
// file names from Drive, made safe for a folder on disk
const safe = (name) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || '_';

export async function copyDrive(drive, rootId, out, log) {
  const warn = (msg) => log.push(msg);
  let works = 0;

  const text = async (f) => (f.mimeType === DOC ? drive.exportText(f) : (await drive.download(f)).toString('utf8'));

  // images: from the cache when Drive's checksum (or, for files without one, the modified time) is unchanged
  const image = async (f, dir, base) => {
    const ext = extOf(f);
    const cached = path.join(CACHE, `${f.id}-${f.md5Checksum || (f.modifiedTime || '').replace(/\W/g, '')}${ext}`);
    try { await fs.access(cached); } catch {
      await fs.mkdir(CACHE, { recursive: true });
      await fs.writeFile(cached, await drive.download(f));
    }
    await fs.mkdir(dir, { recursive: true });
    await fs.copyFile(cached, path.join(dir, `${safe(base)}${ext}`));
  };

  // a work folder: its picture and its info doc
  const work = async (folder, files, destParent, where) => {
    const images = files.filter((f) => isImage(f) && usable(f)).sort(byName);
    for (const f of files.filter((x) => isImage(x) && !usable(x))) warn(`"${where}/${f.name}" is a ${f.mimeType} file, which the site can't show; save it as JPG or PNG.`);
    if (!images.length) { warn(`"${where}" has no picture the site can show, skipped.`); return; }
    const info = files.find((f) => isDoc(f) && INFO_RE.test(f.name));
    const dest = path.join(destParent, safe(folder.name));
    if (images.length > 1 && !info) {
      // several pictures and nothing to say which: each becomes a work of its own
      warn(`"${where}" has ${images.length} pictures and no info doc; each is shown as a separate work for now. Give each its own folder with an info doc.`);
      const m = folder.name.match(/^\s*(\d+)\s*[-–—.)_]?\s*(.*)$/);
      const [num, title] = m ? [m[1], m[2] || folder.name] : ['999', folder.name];
      for (const [k, img] of images.entries()) {
        const name = k ? `${num} - ${title} (${k + 1})` : folder.name;
        await image(img, path.join(destParent, safe(name)), safe(img.name.replace(/\.[^.]+$/, '')));
        works++;
      }
      return;
    }
    if (images.length > 1) warn(`"${where}" has ${images.length} pictures; using "${images[0].name}". Keep one picture per folder.`);
    await image(images[0], dest, safe(images[0].name.replace(/\.[^.]+$/, '')));
    works++;
    if (info) await fs.writeFile(path.join(dest, 'info.txt'), await text(info));
    else warn(`"${where}" has no info doc; the folder name is used as the title.`);
  };

  await fs.rm(out, { recursive: true, force: true });
  await fs.mkdir(path.join(out, 'gallery'), { recursive: true });
  const top = (await drive.list(rootId)).sort(byName);

  // About: the _about folder (about doc, photo, signature)
  const about = top.find((f) => f.mimeType === FOLDER && f.name.trim().toLowerCase() === '_about');
  if (about) {
    const dir = path.join(out, '_about');
    await fs.mkdir(dir, { recursive: true });
    for (const f of await drive.list(about.id)) {
      const base = f.name.replace(/\.[^.]+$/, '').trim().toLowerCase();
      if (isDoc(f) && base.startsWith('about')) await fs.writeFile(path.join(dir, 'about.txt'), await text(f));
      else if (isImage(f) && (base === 'photo' || base === 'signature')) await image(f, dir, base);
    }
  } else {
    await fs.cp(path.join(REPO_CONTENT, '_about'), path.join(out, '_about'), { recursive: true });
    warn('Drive has no "_about" folder; using the About text from the repository.');
  }

  // the works at the top level hang in the first room; a "room" doc beside them is that room's
  const firstRoom = top.find((x) => isDoc(x) && /^room(\.txt)?$/i.test(x.name));
  if (firstRoom) {
    await fs.mkdir(path.join(out, 'gallery'), { recursive: true });
    await fs.writeFile(path.join(out, 'gallery', 'room.txt'), await text(firstRoom));
  }

  // works and rooms: a folder holding a picture is a work, a folder of folders is a room
  for (const f of top) {
    if (f.mimeType !== FOLDER || f.name.startsWith('_')) continue;
    const files = (await drive.list(f.id)).sort(byName);
    if (files.some(isImage)) { await work(f, files, path.join(out, 'gallery'), f.name); continue; }
    const room = path.join(out, 'gallery', safe(f.name));
    await fs.mkdir(room, { recursive: true });
    const roomDoc = files.find((x) => isDoc(x) && /^room(\.txt)?$/i.test(x.name));
    if (roomDoc) await fs.writeFile(path.join(room, 'room.txt'), await text(roomDoc));
    for (const sub of files) {
      if (sub.mimeType !== FOLDER || sub.name.startsWith('_')) continue;
      const subFiles = await drive.list(sub.id);
      if (subFiles.some(isImage)) await work(sub, subFiles, room, `${f.name}/${sub.name}`);
      else warn(`"${f.name}/${sub.name}" has no picture, skipped.`);
    }
  }

  // too few works yet: bring in the demo rooms from the repository
  if (works < DEMO_BELOW) {
    const demos = (await fs.readdir(path.join(REPO_CONTENT, 'gallery'))).filter((n) => /demo/i.test(n));
    for (const n of demos) await fs.cp(path.join(REPO_CONTENT, 'gallery', n), path.join(out, 'gallery', n), { recursive: true });
    if (demos.length) warn(`Drive has ${works} work(s); the demo rooms are shown too until there are ${DEMO_BELOW}.`);
  }
  return works;
}

// Fetches Drive into .drive-content/ when the credentials are set. Returns the folder the build should
// read: .drive-content/, or content/ when Drive isn't set up. A failed fetch stops the build, so the
// site already online stays as it is rather than being replaced by the repository's copy.
export async function syncDrive() {
  const env = process.env;
  const missing = [...GCP_VARS, 'DRIVE_FOLDER_ID'].filter((k) => !env[k]?.trim());
  if (missing.length === GCP_VARS.length + 1) {
    console.log('Drive sync: not set up here; using content/ from the repository.');
    return REPO_CONTENT;
  }
  if (missing.length) throw new Error(`missing ${missing.join(', ')} (the others are set).`);
  const drive = driveClient(await accessToken(env));
  const folderId = env.DRIVE_FOLDER_ID;
  const log = [];
  const works = await copyDrive(drive, folderId.trim(), DRIVE_CONTENT, log);
  console.log(`Drive sync: ${works} work(s) fetched from Drive.`);
  for (const m of log) console.warn(`  ⚠ ${m}`);
  return DRIVE_CONTENT;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  syncDrive().catch((err) => { console.error(`Drive sync failed: ${err.message}`); process.exit(1); });
}
