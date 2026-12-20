# Graphic-Portfolio

An art-gallery styled portfolio. It opens on a frosted-glass card (the artist's name and "Creative
portfolio") over a blurred grid of all the works; one scroll clears the card and brings the grid into
focus, the next leads to the entrance wall with the artist's name and portrait (or click a work in the
grid to go straight to it).

The next scroll enters the first room. There are several rooms, laid out in a snake (down, across, up,
across…), each with warm-beige walls under a ceiling with track lights, on herringbone parquet, joined
by doorways in the middle of their walls. The entrance wall is the outside of the first room's door
wall. From a room's doorway, points on the floor (one in front of every work, and one in each
doorway between rooms, seen once you turn) can be clicked to walk there, like Street View; clicking a painting does the same. Scroll / swipe / arrow keys walk from work
to work, turn round the corners, and go through the doorway into the next room. The walk is linear
(foyer → room 1 → … → last room) and ends at a thank-you wall in the last room, where clicking the
email address copies it. A click on a work walks up to it (the work and its label); a second click
goes closer still, until the painting fills the screen. Esc, scroll or a click steps back one level at a
time, then Esc (or the **Room view** button) returns to the current room's doorway view. Q / E, or resting the cursor at the left or
right eighth (12.5%) of the screen for a moment turns (an arrow shows it is coming; phones get tap arrows at the
edges): from the doorway view the visitor steps in and looks back at the works beside the entrance; at
a wall, they look along the room. The other side, a scroll or Esc turns back. A jump across
two or more rooms (Home, the dots, a deep link) fades to dark instead of walking through every room.
F1 hides the menus and hints for a clean view (F1 again brings them back). Ukrainian and English, switchable at any time.

Built with [Vite](https://vite.dev) and [three.js](https://threejs.org). Textures (plaster, oak floor,
frame wood, gilding) are generated in code, so the only image files are the artworks themselves.

## Running it

```bash
npm install
npm run dev        # builds the content, then serves http://localhost:5173
npm run build      # production build into dist/
```

Deploy on Vercel by importing the repository: it detects Vite and runs `npm run build`.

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
| `scripts/build-content.mjs` | Reads `content/`, writes web images to `public/media/` and `src/generated/gallery.json` |
| `src/gallery/scene.js` | Rooms (snake layout) and entrance, walls, ceiling and track lights, floor points, routed camera walk through doorways, thank-you wall, lazy image loading |
| `src/gallery/frames.js` | Frame models (code names used in `info.txt`) |
| `src/gallery/text.js` | Museum labels and wall lettering |
| `src/gallery/textures.js` | Procedural plaster, herringbone parquet, wood, light pools and floor-point textures |
| `src/intro.js` | Opening scene: glass card, masonry grid of works, card → grid → gallery steps |
| `src/input.js` | Wheel/trackpad (one step per gesture), swipe, tap, keyboard |
| `src/main.js`, `index.html`, `src/styles.css` | Page UI: header, About and Contacts pop-ups, language toggle, progress |
| `src/audio.js` | Optional footsteps (recorded, from `public/sound/footsteps-wood.mp3`) and room tone (off by default) |

Deep links: every work has its own address, e.g. `/#/main/the-first-picture`; the first room's
doorway view is `/#/room`, other rooms' are `/#/<room id>` (e.g. `/#/demo-room-3`), and the thank-you
wall is `/#/thanks`. A deep link skips the opening card.
