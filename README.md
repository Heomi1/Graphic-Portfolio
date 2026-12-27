# Graphic-Portfolio

An art-gallery styled portfolio. It opens on a frosted-glass card (the artist's name and "Creative
portfolio") on a dark background; one scroll, swipe or click opens the gallery at the entrance wall
with the artist's name and portrait.

There are several rooms, laid out in a snake (down, across, up, across…), each with warm-beige walls
under a ceiling with track lights, on herringbone parquet, joined by doorways in the middle of their
walls. The entrance wall is the outside of the first room's door wall; clicking its doorway (or Enter)
goes in.

Getting round is mostly by clicking. Entering a room puts the visitor in its middle, facing the far
wall. From there the side arrows, ← / → or Q / E (a sideways swipe on phones) turn a quarter on the
spot (30° at a time on phones, which see only part of a wall), so any of the four walls can be faced. Points on the floor (one in front of every work, one in
each doorway) and the paintings and doorways themselves can be clicked to walk there. At a wall,
scroll / swipe / arrow keys slide from work to work, turning round the corners and on round the room (but
not along a wall without works: the slide stops at its corner);
Esc (or the **Middle of the room** button) goes back to the middle, still facing that wall. The tour
ends at a thank-you wall in the last room, where clicking the email address copies it. A click on a
work walks up to it (the work and its label); a second click goes closer still, until the painting
fills the screen; Esc or a click steps back one level at a time. A jump across two or more rooms (Home,
the dots, a deep link) fades to dark instead of walking through every room. F1 hides the menus and hints for a clean view (F1 again brings them back). Ukrainian and English, switchable at any time.

Built with [Vite](https://vite.dev) and [three.js](https://threejs.org). Textures (plaster, oak floor,
frame wood, gilding) are generated in code, so the only image files are the artworks themselves.

## Running it

```bash
npm install
npm run dev        # builds the content, then serves http://localhost:5173
npm run build      # production build into dist/
```

Deploy on Vercel by importing the repository: it detects Vite and runs `npm run build`.

## Google Drive sync

When the settings below are present (Production only), every build fetches the Drive **Portfolio**
folder (`scripts/sync-drive.mjs`, into `.drive-content/`) and builds the gallery from it; without them
(Preview builds, local builds) it builds from `content/` in the repository. A failed fetch stops the
build, so the site already online stays as it was. After adding works in Drive, open the rebuild link
(a Vercel deploy hook).

Sign-in uses Workload Identity Federation, with no stored key: the build's Vercel OIDC token is traded
with Google's Security Token Service, which then acts as a service account with read-only Drive access.
One-time setup:

1. **Vercel → Settings → Security → OIDC Federation**: on, Team issuer
   (`https://oidc.vercel.com/<team>`, audience `https://vercel.com/<team>`). Builds then get
   `VERCEL_OIDC_TOKEN`; Production's subject is
   `owner:<team>:project:<project>:environment:production`.
2. **Google Cloud**: enable the Drive, IAM Service Account Credentials and Security Token Service
   APIs. Create a Workload Identity pool with an OIDC provider: issuer as above, **allowed audience**
   `https://vercel.com/<team>`, attribute mapping `google.subject = assertion.sub`. Give the pool's
   principal for the Production subject
   (`principal://iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/<pool>/subject/owner:<team>:project:<project>:environment:production`)
   the **Workload Identity User** role on a service account.
3. In Drive, share the **Portfolio** folder with the service account's email as **Viewer**.
4. **Vercel → Settings → Environment Variables** (Production): `GCP_PROJECT_NUMBER`,
   `GCP_WORKLOAD_IDENTITY_POOL_ID`, `GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID`,
   `GCP_SERVICE_ACCOUNT_EMAIL`, and `DRIVE_FOLDER_ID` (the id at the end of the folder's address,
   `drive.google.com/drive/folders/<id>`).
5. **Vercel → Settings → Git → Deploy Hooks**: create one for the `main` branch. Its URL is the
   rebuild link; opening it starts a new build from Drive.

`npm run sync` fetches Drive outside Vercel only with a `VERCEL_OIDC_TOKEN` whose subject the service
account trusts, so in practice Drive is read by Production builds.

In Drive, the Portfolio folder holds what `content/` does, without the `gallery` level: work
folders and room folders at the top, `info` / `room` Google Docs instead of `.txt` files, and an
optional `_about` folder with an `about` Doc, `photo` and `signature` images. Mistakes are mended and
reported in the build log: a work folder with several pictures and no `info` doc is shown as one work
per picture; with an `info` doc, only the first picture is used; HEIC photos are skipped (save as JPG);
without `_about` the repository's About text is used. While Drive holds fewer than 4 works, the demo
rooms in `content/gallery` are added too.

## Adding works

`content/` mirrors the Google Drive **Portfolio** folder:

```
content/
├── _about/about.txt                 name, tagline, bio (UA + EN), email, links
│   (+ photo.jpg, signature.png)     optional; placeholders are shown until they exist
└── gallery/
    ├── 01 - The First Picture/      a work: one image + info.txt
    └── 90 - Frame samples (demo)/   a room: a folder of works (+ optional room.txt)
        └── 01 - Oak thin, portrait/
```

- The number at the start of a folder name sets the order on the wall.
- A folder that directly holds an image is a work; a folder of work folders is a room (its title can
  be set in `room.txt`). Loose works in `gallery/` form the first room; each room folder is a room
  after it, in folder order. `wall:` in a work's info chooses its wall. The others are placed by themselves:
  at most 3 on a wall and one each side of a door, the far wall first, none beside the thank-you note.
- Works are spaced evenly along their wall: the same gap before, between and after them. Each needs bare wall on
  either side: half its longest side, at least 35 cm and at most 90 cm.
- Each room takes the smallest of three sizes its works fit in: 9, 11.37 or 14 m square. Works that no longer fit
  the largest go on in a new room right after the full one (`src/gallery/plan.js`): after 10 works in most rooms,
  8 in the last, sooner if they are large.
- Folders starting with `_` (for example `_TEMPLATE - copy me`) are ignored.
- Recommended image size: 3000–4000 px on the long side. `npm run content` warns about smaller files.
- Encoded images are cached in `node_modules/.cache/gallery-media` by content, so a build only encodes
  new or changed images. Their file names in `public/media/` carry a fingerprint of the content, so a
  picture replaced in Drive gets a new address and browsers (which keep `/media` for a year) never show
  the old one.

### room.txt

```
title_en: Watercolours    the room's name (optional)
title_uk: Акварелі
REBAKE: true              bake the light for this room (default: false)
```

The first room, made of the loose works, has its own `room.txt` beside them (in Drive: a `room` Doc at the
top of the Portfolio folder); only `REBAKE` is read from it.

**While you are hanging works, leave `REBAKE` out.** Changes show at the next deploy: works, frames, spotlights and
shadows are always drawn live. When the room is settled, set `REBAKE: true` and redeploy. GitHub
(`.github/workflows/bake.yml`) looks at the site from time to time, bakes, checks the result and publishes it by itself. What it bakes is the light that the lit works throw back onto the walls and floor of that room.

If you change the room again while it says `true`, it is shown without its bounced light until it has been baked
again. The look is scheduled every half hour, but GitHub often skips it for hours. To start at once, when the deploy is
live: GitHub → Actions → Bake rooms → Run workflow, with the box empty. GitHub switches the schedule off after 60 days
without a change in the repository; the same page turns it on again.

### info.txt

```
title_en: The First Picture
title_uk: Перша картина
year: 2026
medium_en: Watercolour on paper
medium_uk: Акварель на папері
size_cm: 50 x 35          real size: works hang at true scale relative to each other
frame: gilded-classic     gilded-classic (default), gilded-ornate, oak-thin, oak-wide,
                          black-thin, white-gallery, none (oak-thin, black-thin and
                          white-gallery come with a 7 cm white mat)
wall: front               optional: the wall it hangs on, as seen on entering the room: front, right, back or
                          left, or 1, 2, 3, 4. Works on one wall hang left to right in folder order. If the
                          wall is full, the work goes to another one.
                          A colour here paints the wall panel behind the work (e.g. the soft accents #E9E5EE
                          and #F6F4F8); both can be given: wall: left #E9E5EE. The colours of two works side
                          by side meet halfway between them.
barrier: yes              optional: a low steel barrier in front of the work; none unless this says yes
mat_cm: 6                 optional passe-partout width (overrides the frame's default; 0 for none)
description_en: …
description_uk: …
```

Lines starting with `#` are comments. Empty fields fall back to sensible defaults.

The **Frame samples (demo)** room uses crops of the first picture to show the frame styles, and
**Demo room 3–5** (`91`–`93`) reuse crops of the existing works to fill out the rooms. Delete
`content/gallery/90 - Frame samples (demo)` and `91`–`93` once real works are in.

## Code map

| Path | What it does |
|---|---|
| `scripts/sync-drive.mjs` | Fetches the Drive Portfolio folder into `.drive-content/` (Vercel OIDC → Google Workload Identity Federation → service account), when set up |
| `scripts/build-content.mjs` | Reads `content/`, writes web images to `public/media/` and `src/generated/gallery.json` |
| `src/gallery/barrier-model.js`, `barriers.js` | The low steel barrier's 3D model, and placing it in front of the works that ask for one |
| `src/gallery/scene.js` | Rooms (snake layout) and entrance, walls, ceiling and track lights, floor points, routed camera walk through doorways, thank-you wall, lazy image loading |
| `src/gallery/plan.js` | Room sizes, space round each work, sharing works out over the walls, overflow into a new room |
| `src/gallery/baked.js`, `lightmap.js` | The baked rooms and hall: loading, building, reflections |
| `src/gallery/museum-light.js` | Light on walls, works and floor: lightmaps, live spotlights, frame shadows |
| `src/gallery/frames3d.js`, `frame-profiles.json` | Moulded and carved frames |
| `src/gallery/workshop.js`, `worker.js`, `craft.js` | Heavy sums (gilding, picture relief, lightmaps) in background workers |
| `scripts/blender/` | Builds and bakes the rooms, hall and ornament in Blender (`bpy`) |
| `scripts/bake/`, `.github/workflows/bake.yml` | The automatic bake for `REBAKE: true` |
| `assets/baked/`, `assets/surfaces/` | Finished bakes and surface scans |
| `src/gallery/frames.js` | Frame models (code names used in `info.txt`) |
| `src/gallery/signs.js` | Direction signs on stands: the model, where they stand |
| `src/gallery/text.js` | Museum labels and wall lettering |
| `src/gallery/textures.js` | Procedural plaster, herringbone parquet, wood, light pools and floor-point textures |
| `src/intro.js` | Opening scene: glass card on a dark background; the first scroll / swipe / click opens the gallery |
| `src/input.js` | Wheel/trackpad (one step per gesture), swipe, tap, keyboard |
| `src/main.js`, `index.html`, `src/styles.css` | Page UI: header, About and Contacts pop-ups, language toggle, progress |
| `src/audio.js` | Optional footsteps (recorded, from `public/sound/footsteps-wood.mp3`) and room tone (off by default) |

Deep links: every work has its own address, e.g. `/#/main/the-first-picture`; the first room's
doorway view is `/#/room`, other rooms' are `/#/<room id>` (e.g. `/#/demo-room-3`), and the thank-you
wall is `/#/thanks`. A deep link skips the opening card.
