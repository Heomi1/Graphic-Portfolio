# Handoff: version 1 → version 2 → version 3 → version 4 → version 5

Read this first when picking the project up in a new session. The sections are in the order things were built, so a later
one overrides an earlier one: for how many works a room takes, go by **v5**; for how the rooms look and are lit, by
**v4**; for getting around, by **v3**.

## What the site is

A portfolio for one artist (mostly academic art, all works rectangular), presented as a walk along a
3D gallery wall. Built with Vite + three.js, deployed on Vercel at https://graphic-portfolio-vpi.vercel.app.
See `README.md` for the folder format, `info.txt` fields and the code map.

## Decisions made with the owner (v1)

- **Look:** reference mix of a modern gallery (partition walls, depth) with classical framing and
  multiple works per wall; wooden floor; spotlight pool on every work, always on.
- **View:** the camera always faces the wall head-on. Scroll / swipe walks along it and settles on
  each work; click / tap walks up to the work (no zoom). Esc, click again or scroll steps back.
- **v1 scope kept deliberately small:** a single continuous wall with a strip of floor; no ceiling,
  benches or freestanding views. Wall colour only (no wall textures/photos per work yet).
- **Labels:** always visible beside each work, like a museum, on phones too. Clicking / tapping a
  label while standing at its work opens it as a large on-screen card (right side on PC, bottom on
  phones); a click on the card, its ×, Esc or walking on closes it.
- **Frames:** chosen per work by code name in `info.txt`; default `gilded-classic`.
- **Languages:** Ukrainian and English with a toggle; remembered per visitor.
- **Sound:** footsteps on wood cut from a recording the owner supplied ("footsteps on wood" by Dragon Studio), seven steps
  packed 0.5 s apart in `public/sound/footsteps-wood.mp3`, played at random with slight pitch/level
  variation; a synthesised step stands in until it loads. Synthesised room tone. Off by default.
- **Content source:** the artist keeps one Google Drive folder per work (image + `info` Google Doc),
  grouped into room folders. The Drive folder is "Portfolio" (owned by the site owner, shared with
  the artist). It contains `_TEMPLATE - copy me` with a bilingual `info` doc to copy for new works.
- **Updates:** a delay of minutes to a day before new works appear is acceptable.
- **Images:** visitors may download full-size images (fine for v1).
- **Maintenance:** the artist adds works; the owner handles problems.

## State at the end of v1

- Content is copied from Drive into `content/` by hand. There is only one real work so far
  ("01 - The First Picture", a 1165 px phone photo, which looks soft up close).
- `content/gallery/90 - Frame samples (demo)` is a demo room built from crops of that picture.
  Remove it when real works arrive.
- `content/_about/about.txt` is placeholder text; no artist photo or signature yet.
- The GitHub repo is public, so everything in `content/` is visible there.
- The Vercel project was deployed by a one-off upload and was not yet linked to the GitHub repo, so
  pushes did not redeploy. Check Vercel → Settings → Git; GitHub commit statuses show when it works.
- Tested in headless Chromium (software rendering) on desktop and an emulated iPhone: wheel and
  trackpad momentum (one step per flick), mouse-wheel notches, swipe, tap, keyboard, language toggle,
  deep links. Not yet tried on a real GPU or with a real trackpad by the owner.

## v2 progress

- Walking speed lowered by 20% (camera smoothing time 0.6 → 0.75 s, walk-up 0.55 → 0.69 s in `scene.js`).
- Opening scene (`src/intro.js`): glass-morphism card on a dark background over a blurred masonry grid
  of all works (repeated to fill the screen while there are few). Scroll / swipe / tap clears the card
  and sharpens the grid; scrolling back brings the card back; the next scroll walks into the gallery at
  the first work; clicking a tile enters at that work. Card text: name from `about.txt` + "Creative
  portfolio" / "Творче портфоліо". Owner chose: no chrome 3D objects, glass card only.
  Deep links skip the opening scene.
- Every work's `size_cm` doubled, as a test of real-size hanging.
- The single long wall is replaced by one room (owner's references: classic museum rooms, warm walls,
  herringbone floor, track lights). Decisions made with the owner:
  - one room for all works for now; several rooms may come later;
  - works on all four walls, spread evenly, in folder order: 3 on the far wall, 2 on the door wall
    (one each side of the door), the rest on the side walls; the room is sized to fit (`planRoom` in
    `scene.js`);
  - from the doorway: a fixed view with a gentle mouse parallax; one floor point per work; clicking a
    point or a painting walks there (the earlier dim + dissolve was replaced by walking at the owner's
    request); scrolling forward starts at the left wall;
  - at a wall: scroll walks work to work, and at a corner walks and turns 90° to the next wall; the
    walk loops round the room; the entrance wall is reached only by walking (not visible from the doorway);
  - Esc steps back from a close look first, then returns to the doorway view; a "Room view" button does
    the same (phones);
  - ceiling with track lights, herringbone parquet, dark skirting, warm beige walls; no benches.
  - The entrance wall (name, portrait) stays; it is now the outside face of the door wall, left of the
    door, under a short entrance hall. One scroll from it walks in through the door: the camera routes
    via the doorway (`via` in `scene.js`) and looks into the room as it walks; walking back out goes
    the same way.
- Lighting: each work has a painted-on light pool (cheap, all always on) plus a small set of real
  shadow-casting spotlights that follow the visitor; pictures have a little self-light so works far
  from the real spotlights still read as lit.
- Direct light (track spotlights and their painted pools on the wall) cut to 30% (`SPOT_LEVEL` in
  `scene.js`); the soft fill light is unchanged.
- Two more real works from Drive: "02 - Sheep" (oil) and "03 - Red Flower" (watercolour). The artist
  put both photos inside the "01 - The First Picture" Drive folder without info docs, so their
  `info.txt` (title, medium, size, frame, description) are placeholders to replace.
- Walls block clicks: a click on a painting seen through a wall does nothing.
- Several rooms (owner's sketch: a snake, 1 → 2 below → 3 right → 4 up → 5 right …). Decisions:
  - each room folder in `content/gallery/` is a room; loose works are room 1. For testing, three demo
    rooms (`91`–`93`) reuse crops of existing works; delete them when real works arrive;
  - all rooms are the same square size (fits the fullest room) and share walls back to back; doorways
    sit in the middle of the walls; each room keeps the 3 / 2 rule, counted from its own entrance;
  - the walk is linear, no loop: foyer → room 1 doorway view → its works → room 2 doorway view → … →
    thank-you wall. Walks between far stops are routed through the doorways (`route` in `scene.js`), so
    jumping from the last room to the start walks back through every room;
  - only the camera's current room gets real spotlights and floor points;
  - accent wall colours #E9E5EE and #F6F4F8 are tried as `wall:` panels behind a few demo works (the
    owner chose accent panels, not whole walls);
  - the last room's exit wall carries the sign-off: "Thank you for visiting" plus the email from
    `about.txt`; clicking the email copies it and a toast says so.
- Long jumps (two or more rooms apart) fade to dark, move, and fade back in (`onFade` in `scene.js`,
  `fadeThrough` in `main.js`); moves to the same or the next room still walk.
- Two close-up levels (`zoom` 0 / 1 / 2 in `scene.js`): the first click walks up to the work and its
  label, a second click brings the framed painting to fill the view. Each Esc / scroll / click steps
  back one level; Enter steps in.
- Turning (`turn` -1 / 0 / 1, `turnBy`, `turnZone` in `scene.js`; edge dwell in `input.js`): the cursor
  resting 0.65 s in the outer 12.5% of the screen turns that way, with an arrow cue; the other edge,
  scroll or Esc turns back. From the doorway view the turn crosses part of the room and looks back
  about 125°, so the works beside the entrance show; at a wall it looks along the room. Phones get
  tappable edge arrows. Not while zoomed in or walking.
- A floor point sits in each doorway between rooms, shared by both rooms; clicking it walks to the
  other room's doorway view. It is out of the straight-ahead room view (kept uncluttered) and shows
  once the visitor turns: the turned view stands across the room and looks back about 125°, taking
  in the side wall's doorway, the works beside the entrance and the entrance doorway. All floor points are 10% more transparent than before (0.65, 0.9 on hover).
- F1 toggles a clean view (`body.clean`): header, bottom bar, hints and turn arrows hidden.
- Version 2 review clean-up:
  - the scene draws only when the picture changes (camera, fading light, a newly loaded image or
    text); standing still it draws nothing, and the floor points' pulse is drawn at a third of the
    frame rate;
  - large images are swapped back to previews once the visitor is more than one work away, so
    phones don't run out of graphics memory;
  - Q / E turn from the keyboard;
  - the content build caches encoded images by content hash (`node_modules/.cache/gallery-media`);
  - removed: the unused plank-floor texture, the unused load-progress callback and the `room.txt`
    wall colour (never shown); one door-casing helper; `focused` now derives from `zoom`; the page's
    turn arrows use the scene's `turnAvailable`.
- Not done (owner's choice): automated tests in the repository; the Playwright checks used during
  development were kept outside it.
- The scene's reflection environment turns with the camera, so the polished floor never mirrors its
  bright panel as a white glare, whichever way a room faces.
- `window.__gallery` also has `mode` ('foyer' | 'overview' | 'wall' | 'signoff'), `toOverview()`,
  `spaces` (rooms, each with `walls`), `regionOf(pos)`.

## v3: click-first navigation

Decisions made with the owner at the start of v3:

- Clicks are the main way round. Scrolling (wheel, trackpad, swipe, arrow keys) only slides along the
  walls: from work to work, turning at the corners (as in v2), and looping round the room. A wall
  without works can't be slid along: the slide stops at its corner (owner's choice), so a room with
  an empty wall has two ends. It never leaves the room. Scrolling in the middle of a room does nothing.
  Scrolling during a close look walks on to the next work, standing back.
- In each room the visitor stands in its middle (`facing` 0–3 in `scene.js`, the wall faced; the old
  doorway view and the 125° `turn` are gone). Turns are 90° on the spot, only in the middle: the side
  arrows (clickable on every device now; the edge dwell is removed), ← / →, Q / E, or a sideways swipe
  on phones. At a wall the arrows are hidden and the keys do nothing: go back to the middle first.
- On narrow (portrait) screens a turn is 30°, not 90° (owner's choice): from the middle a phone sees
  only part of a wall, so whole-wall turns skipped the works at the sides. The view is kept as
  `heading` (degrees clockwise from the west wall); `facing` is the nearest wall. Going back to a
  wide screen squares up to the nearest wall.
- Entering a room (from the entrance or another room, either way) puts the visitor in its middle,
  facing the far wall (`MAIN_WALL`, opposite the entrance).
- At a wall, Esc (or the "Middle of the room" button, formerly "Room view") goes back to the middle,
  facing the wall the visitor was at (`toMiddle`).
- Floor points stay for the works on all four walls, plus one in each doorway. The doorway openings
  can be clicked too (invisible panes in `doorways`). Room 1's entrance has a point just outside, in
  the entrance hall: from the entrance it leads in, from room 1 back out.
- The entrance view now takes in the doorway; a click on it (or Enter) goes in. On phones the entrance
  is three parts (name, photo, doorway), slid between like a wall.
- The opening scene's grid of works is removed (owner's choice): just the glass card on a dark
  background with a faint warm glow, and the first scroll / swipe / click / Enter opens the gallery
  at the entrance. Scrolling back does nothing. `intro.js` is now only the card.
- Drive sync (`scripts/sync-drive.mjs`, called by `build-content.mjs`): a service account reads the
  Portfolio folder on every Production build; the rebuild is started by a Vercel deploy-hook link (no
  schedule yet). Service-account keys are blocked by the owner's org policy, so sign-in is Workload
  Identity Federation: `VERCEL_OIDC_TOKEN` (Team issuer `https://oidc.vercel.com/jorhos`, audience
  `https://vercel.com/jorhos`, Production subject only) → Google STS (pool `vercel`, provider
  `vercel-oidc`) → `generateAccessToken` for the service account, Drive read-only. The GCP_* and
  DRIVE_FOLDER_ID variables are set for Production only, so Preview builds use `content/`. Setup steps
  are in the README. The owner has done the setup; the first real Production build is the test.
  `content/` stays in the repository as the fallback and for the demo rooms (shown while Drive has
  fewer than 4 works). Tested against a stand-in Drive and a stand-in token service only.
  Drive's "01 - The First Picture" folder currently holds the Sheep and Red Flower photos and no info
  doc; the photo of "The First Picture" itself is not in Drive, so it drops out once sync is on.
- Image file names carry a content fingerprint (`<work>-<hash>-preview.webp`), and `/media` is cached
  as immutable. Before, a picture changed in Drive kept its address, and browsers showed the old one for
  up to a day: the owner saw the sheep from afar (old preview) and the sculpture up close (new large).
- The bottom bar's ‹ › still step through all stops in a line (entrance, room middle, works, next room…).
- `window.__gallery`: `facing`, `slide(dir)`, `toMiddle()`, `enter()`, `turnBy(dir)`; `toOverview` and
  `turnZone` are gone.

## v4: the photoreal museum

Version 4 changed how the gallery looks, not how it is walked: the plain code-built rooms became rooms modelled and
lit in Blender, shown in the browser. It is live for everyone. The full story of each step, with the numbers, is
in `docs/VISUAL-ROADMAP.md`; pictures are in `docs/renders/`.

### Decisions made with the owner (v4)

- A photoreal museum; quality comes first, and **the paintings' natural colour matters most**. Phones get the same
  quality as computers.
- CC0 scans (Poly Haven) and models made in code or with AI. A plain ceiling; a skylight may come later.
- The floor (satin oak herringbone) is approved as it is: leave it.
- No glass on the pictures; the canvas weave stays subtle.
- `gilded-classic` stays as it is. `gilded-ornate` was carved anew with mirrored ornament. `oak-thin` and
  `black-thin` have a 7 cm mount of textured white paper.
- Entrance hall: the limestone design (C of three sketches), without its bench, with the rooms' parquet.
- The opening glass card doubles as the loading screen.
- Rooms keep one common size for now; a size set by the author is for later. (v5: three sizes, see below.)
- `REBAKE: true` in a room's doc bakes it; finished bakes are checked and published without asking.

### How it works now

- **Baked, shared by all rooms:** the empty room with its wall-washers' light (`assets/baked/doors-2-3`, `doors-3`,
  mirrored where needed) and the hall (`assets/baked/hall`). They depend only on the room's size and doors.
- **Live:** works, frames, labels, spotlights, frame shadows and the hall's lettering. So new works, frames and
  sizes show at the next deploy without any bake.
- **Baked per room, only with `REBAKE`:** the light the lit works throw back onto walls and floor. A subtle gain.
  If the room changes, it is left out until the next bake.
- **Old rooms** (`?baked=0`) are the safety net: also shown if a file is missing or the last try in the tab crashed.
- **The bake on GitHub** (`.github/workflows/bake.yml`): reads the live site, never Drive. One room takes about
  6 minutes. "Run workflow" has an optional box for a trial that publishes nothing: `try` (a room id). Leave it empty
  for a normal run.

### Checked, and not checked

- Checked: the owner's phone (about 8 s to load, no freezes); fallbacks; navigation on desktop and an emulated phone; one room
  alone, as it will be without the demo rooms; both kinds of bake on GitHub as trials.
- **Not yet run for real:** the last step of a bake, the automatic commit to `main` and the Vercel deploy after it.
  Watch the first room that gets `REBAKE: true`.
- **GitHub's schedule is unreliable.** It is set to every half hour, but ran 3 times in its first 21 hours. To start a
  bake at once, use Actions → Bake rooms → Run workflow after the rebuild is live. It also stops after 60 days without a
  change in the repository.

### State of the content (25 December 2026)

- Works come from Drive on Production builds. It holds 3 works, so the demo rooms fill in; from 4 works on they
  disappear by themselves. No room has `REBAKE` yet.
- The contact details in `content/_about/about.txt` are placeholders (`hello@example.com`).

### Next

1. The first real `REBAKE`, followed through to the live site.
2. Real works, artist photo, signature, bio and contacts in Drive.
3. Once the new rooms have been live a while: decide whether to drop the old rooms' code. A single work too
   wide for the largest room relies on them, so it needs another answer first.
4. Later ideas: room sizes set by the author, a skylight, a management interface (below).

## v5: direction signs

- **Decided with the owner:** framed signs on stands, as in museums, because it was hard to tell where each room is and
  whether a door leads on or back. A dark wall panel with lists of works was modelled too and not chosen.
- **What they say:** "Next room", its number (counted along the walk, overflow rooms included) and an arrow.
- **One in each room** but the last, in turn by the far wall (rooms 1, 3, 5 …), which the visitor faces on coming in, and
  beside the door on (rooms 2, 4 …), which shows once they turn to it: the owner's choice. If a sign would hide a work in
  its place, it takes the other one. There were two in each room and signs to the previous room at first; the owner
  had them taken away.
- **Clicking** a sign from the middle of the room walks to the next room, as its doorway does.
- **How:** `src/gallery/signs.js`; `planSign` picks places where a sign hides no work or label, seen from the middle of
  the room or from the work. They are live, not baked, so nothing needs a bake; each has a lamp of its own
  (`BakedRooms.furnish`).
- On phones the far wall's sign comes into view after one turn: the first view shows only the middle of the wall.

## v5: room capacity

- **The fault:** every work took at least 3 m of wall and the thank-you wall had to take two, so a sixth work in the
  last room needed 12.4 m and put the whole site back in the old rooms.
- **Decided with the owner:** the space round a work depends on its size (half its longest side on either side, 35 to
  90 cm); works that no longer fit go on in a new room right after the full one. The artist can choose a work's wall
  (`wall: front / right / back / left`, or 1 to 4); exact positions can't be set yet, so works are spaced evenly along
  their wall, like CSS `space-evenly`. Works without a wall hang at most 3 to a wall and one each side of a door, so
  that small works don't crowd it. The panels of coloured neighbours meet halfway between them.
  Three room sizes (9, 11.368 and 14 m); each room takes the smallest its works fit in.
- **How:** `src/gallery/plan.js`. A chosen wall takes as many works as fit; one that doesn't fit hangs elsewhere in the
  room (a warning in the browser's console says so). At most 20 works a room, for the graphics card.
- A room that goes on has the id `<room>--2` and the title "Title (2)". `REBAKE` covers it too, as a bake of its own.
- **Rooms of different sizes** stand along the same snake with their doorways lined up. Where that makes two rooms
  overlap, only the rooms next door are drawn, and one further on if it is clear of them (`BakedRooms.update`); a point
  that lies in two rooms belongs to the one nearest along the walk (`Gallery.regionOf`).
- **Bakes:** `assets/baked/doors-…` is the 11.368 m room, `…-s9` and `…-s14` the others. Only the ones in use are
  loaded. The hall was baked outside an 11.368 m room and is moved to where the first room's wall is. The floor is one
  image for every room; `assets/surfaces/floors.json` says how far each reaches, and 14 m rooms need the larger one.
- **Another size** is an entry in `ROOM_SIZES` and two bakes by hand (`doors-2-3` and `doors-3`, about 50 minutes each
  on 4 cores): `scripts/bake/bake.sh doors-3 <room>` with that size as `S` in the room's layout file; the lamps, not
  the works, are in these bakes. Rooms above 14 m also need a floor image. The workflow no longer makes rooms larger.
- Only a single work too wide for any wall of a 14 m room still brings the old rooms back.

## v5: barriers in front of works

- **Chosen by the owner** from three 3D models: a free-standing line of thin brushed-steel posts with a fine cord, 45 cm
  tall, 50 cm from the wall. No platform and nothing fixed to the wall.
- Off unless the artist asks for one (owner's choice): `barrier: yes` in a work's info doc, whatever its size
  (`src/gallery/barriers.js`; the model is `barrier-model.js`). It is a little wider than the frame, with a post every
  1.5 m at most.
- Clicks pass through, and close-up views look over it. It is two meshes a room without textures, and no part of a bake:
  adding one needs no `REBAKE`.

## Open items from earlier versions

- A proper interface for managing the gallery (owner's plan for a later version), instead of
  editing Drive folders and info docs by hand. Until then, content checks such as an unedited
  template info doc or a size that doesn't match the photo were deliberately not added.

- Ideas raised but postponed: freestanding partition walls, benches, wall textures or background
  photos per work, footsteps polish.

- Real artist photo, signature, bio and contact links.
- Larger scans of the works (3000–4000 px on the long side).

## Testing tips

- `npm run dev`, or `npm run build && npx vite preview`.
- `window.__gallery` in the console: `go(i)`, `snap()`, `setFocus(true)`, `stops`, `works`.
- `?baked=0` shows the old rooms, `&size=12` with it lays the rooms out at 12 m.
- Headless screenshots need `--use-angle=swiftshader --enable-unsafe-swiftshader`, and rendering is
  slow there, so call `snap()` before a screenshot instead of waiting for the camera walk.
