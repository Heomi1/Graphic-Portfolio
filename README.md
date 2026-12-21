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

When the two settings below are present, every build fetches the Drive **Portfolio** folder
(`scripts/sync-drive.mjs`, into `.drive-content/`) and builds the gallery from it; without them it
builds from `content/` in the repository. A failed fetch stops the build, so the site already online
stays as it was. After adding works in Drive, open the rebuild link (a Vercel deploy hook).

One-time setup:

1. **Google Cloud** ([console.cloud.google.com](https://console.cloud.google.com)), in the project of
   the service account (an existing one is fine): *APIs & Services → Library → Google Drive API →
   Enable*. The Drive API is free and needs no billing account.
2. *IAM & Admin → Service Accounts →* the account *→ Keys → Add key → Create new key → JSON*. A
   `.json` file downloads; keep it private.
3. In Drive, share the **Portfolio** folder with the service account's email
   (`…@….iam.gserviceaccount.com`, also in the JSON as `client_email`) as **Viewer**.
4. **Vercel →** the project **→ Settings → Environment Variables**, for Production (and Preview if
   wanted):
   - `GOOGLE_SERVICE_ACCOUNT_KEY`: the whole text of the JSON file (or the same in base64), marked
     Sensitive;
   - `DRIVE_FOLDER_ID`: the id at the end of the Portfolio folder's address in Drive
     (`drive.google.com/drive/folders/<id>`).
5. **Vercel → Settings → Git → Deploy Hooks**: create one for the `main` branch. Its URL is the
   rebuild link; opening it starts a new build from Drive.

Run `npm run sync` (with the two variables set in your shell) to fetch Drive locally.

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
  after it, in folder order. In each room: 3 works on the far wall, 2 on the door wall (one each side
  of the door), the rest shared between the side walls; every room is the same size, large enough for
  the fullest one.
- Folders starting with `_` (for example `_TEMPLATE - copy me`) are ignored.
- Recommended image size: 3000–4000 px on the long side. `npm run content` warns about smaller files.
- Encoded images are cached in `node_modules/.cache/gallery-media` by content, so a build only encodes
  new or changed images.

### info.txt

```
title_en: The First Picture
title_uk: Перша картина
year: 2026
medium_en: Watercolour on paper
medium_uk: Акварель на папері
size_cm: 50 x 35          real size: works hang at true scale relative to each other
frame: gilded-classic     gilded-classic (default), gilded-ornate, oak-thin, oak-wide,
                          black-thin, white-gallery (comes with a mat), none
wall: #2f4a42             optional colour for the wall panel behind this work
                          (e.g. the soft accents #E9E5EE and #F6F4F8)
mat_cm: 6                 optional passe-partout width (overrides the frame's default)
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
| `scripts/sync-drive.mjs` | Fetches the Drive Portfolio folder into `.drive-content/` (service account), when set up |
| `scripts/build-content.mjs` | Reads `content/`, writes web images to `public/media/` and `src/generated/gallery.json` |
| `src/gallery/scene.js` | Rooms (snake layout) and entrance, walls, ceiling and track lights, floor points, routed camera walk through doorways, thank-you wall, lazy image loading |
| `src/gallery/frames.js` | Frame models (code names used in `info.txt`) |
| `src/gallery/text.js` | Museum labels and wall lettering |
| `src/gallery/textures.js` | Procedural plaster, herringbone parquet, wood, light pools and floor-point textures |
| `src/intro.js` | Opening scene: glass card on a dark background; the first scroll / swipe / click opens the gallery |
| `src/input.js` | Wheel/trackpad (one step per gesture), swipe, tap, keyboard |
| `src/main.js`, `index.html`, `src/styles.css` | Page UI: header, About and Contacts pop-ups, language toggle, progress |
| `src/audio.js` | Optional footsteps (recorded, from `public/sound/footsteps-wood.mp3`) and room tone (off by default) |

Deep links: every work has its own address, e.g. `/#/main/the-first-picture`; the first room's
doorway view is `/#/room`, other rooms' are `/#/<room id>` (e.g. `/#/demo-room-3`), and the thank-you
wall is `/#/thanks`. A deep link skips the opening card.
