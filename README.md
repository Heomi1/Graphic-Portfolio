# Graphic-Portfolio

An art-gallery styled portfolio. It opens on a frosted-glass card (the artist's name and "Creative
portfolio") over a blurred grid of all the works; one scroll clears the card and brings the grid into
focus, the next leads to the entrance wall with the artist's name and portrait (or click a work in the
grid to go straight to it).

The next scroll enters the room: four warm-beige walls under a ceiling with track lights, on herringbone
parquet. The entrance wall is the outside of the room's door wall, and the visitor walks in through the
door. From the doorway, points on the floor (one in front of every work) can be clicked to walk there,
like Street View; clicking a painting does the same. At a wall, scroll / swipe /
arrow keys walk from work to work and turn round the corners to the next wall; clicking a work walks up
to it. Esc (or the **Room view** button) steps back from a close look, then returns to the doorway view.
Ukrainian and English, switchable at any time.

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
- A folder that directly holds an image is a work; a folder of work folders is a group of works. For now
  all works hang in one room, in folder order: the first 3 on the far wall, the next 2 on the door wall
  (either side of the door), the rest shared between the side walls; the room grows to fit them.
- Folders starting with `_` (for example `_TEMPLATE - copy me`) are ignored.
- Recommended image size: 3000–4000 px on the long side. `npm run content` warns about smaller files.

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
mat_cm: 6                 optional passe-partout width (overrides the frame's default)
description_en: …
description_uk: …
```

Lines starting with `#` are comments. Empty fields fall back to sensible defaults.

The **Frame samples (demo)** room uses crops of the first picture to show the frame styles. Delete
`content/gallery/90 - Frame samples (demo)` once real works are in.

## Code map

| Path | What it does |
|---|---|
| `scripts/build-content.mjs` | Reads `content/`, writes web images to `public/media/` and `src/generated/gallery.json` |
| `src/gallery/scene.js` | Room and entrance, walls, ceiling and track lights, floor points, camera walk (through the doorway), lazy image loading |
| `src/gallery/frames.js` | Frame models (code names used in `info.txt`) |
| `src/gallery/text.js` | Museum labels and wall lettering |
| `src/gallery/textures.js` | Procedural plaster, herringbone parquet, wood, light pools and floor-point textures |
| `src/intro.js` | Opening scene: glass card, masonry grid of works, card → grid → gallery steps |
| `src/input.js` | Wheel/trackpad (one step per gesture), swipe, tap, keyboard |
| `src/main.js`, `index.html`, `src/styles.css` | Page UI: header, About and Contacts pop-ups, language toggle, progress |
| `src/audio.js` | Optional footsteps (recorded, from `public/sound/footsteps-wood.mp3`) and room tone (off by default) |

Deep links: every work has its own address, e.g. `/#/main/the-first-picture`; the doorway view is
`/#/room`. A deep link skips the opening card.
