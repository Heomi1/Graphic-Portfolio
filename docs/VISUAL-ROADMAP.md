# Visual roadmap: towards a photoreal museum

Plan for raising the visual quality of the 3D gallery. Agreed direction (December 2026):

- **Target:** photoreal museum: rooms that read like a photograph of a real gallery.
- **Assets:** free CC0 libraries (Poly Haven, ambientCG) for materials and models; AI-generated 3D
  (Higgsfield) for props where no CC0 model fits.
- **Budget:** quality first. A heavier first load (20 MB+) with a loading screen is acceptable.
- **Priorities:** 1. lighting and rendering, 2. room architecture. Props and animation come after.
- **Colour:** the paintings' true colour comes first. Tone mapping, grading and light colour must
  not shift it.
- **Ceiling:** plain for now (no skylight); a laylight can come in a later version.
- **Room sizes:** unchanged for now. Later, rooms get different sizes tied to their number of works,
  and the author can set a room's size in `room.txt`.
- **Baking:** set up early, so the room shell is built for baking from the start.
- **This session:** build and create the visuals (room shell, materials, baked lighting, preview
  renders). Integrating them into the site comes after.

## Where it stands (v2)

- Everything is procedural: plaster, parquet, frame wood and gilding are canvas textures made in
  `src/gallery/textures.js`; rooms are boxes made in `src/gallery/scene.js`. No model or texture files.
- Lighting: one hemisphere light plus ambient fill, painted-on additive light pools, and 3–5
  shadow-casting spotlights that follow the visitor. No ambient occlusion, no bounce light, and no
  post-processing, so corners, the ceiling joint and the floor along the walls all look flat.
- Rooms are bare: flat ceiling, a thin black skirting, plain door casings, no cornice, no furniture.
- Scale: a room is at least 9 × 9 × 4.6 m with works about 0.5–1 m across, so the walls look empty.
  Real museum rooms are smaller relative to the works, or use more detail to fill the space.

## The key technical choice: hybrid lighting

Rooms are built from the content (their number and order change when works are added), so a single
pre-baked scene would go stale. The plan instead:

- **Baked:** the room shell (walls, ceiling, floor, cornice, doorways). Today all rooms are the same
  size, so one **room module** is baked once per doorway arrangement (door in the north, east or west
  wall: 3 variants, plus the last room and the foyer). The bake holds soft ceiling light, bounce
  light and ambient occlusion in a lightmap. The bake script takes the room size and door positions
  as parameters, so when rooms get their own sizes later, each distinct shell is baked at build time
  and cached by its parameters; nothing is redesigned.
- **Real-time:** the spotlights on the works (they depend on where each work hangs), shadows of the
  frames, reflections on glass and gilding, and post-processing.

Blender can run headless in this project's build environment (the `bpy` package from PyPI), so the
bake can be a script (`scripts/bake/`) that rebuilds the lightmaps when the room module changes,
with no one having to open Blender by hand.

## Phase 0: tooling (do first)

1. **Screenshot harness:** `scripts/shots.mjs` (Playwright) renders a fixed set of views (room
   overview, a wall, a close-up, the doorway, the foyer) at 2× scale into `docs/shots/<label>/`.
   Every later step is judged by before/after shots from the same cameras.
2. **Quality tiers:** a `quality` setting (`high` / `medium` / `low`) chosen from the GPU
   (`renderer.capabilities`, a short frame-time probe) and overridable by `?q=high`. Heavy features
   below hang off it.
3. **Asset pipeline:** `public/assets/` for `.glb` models (meshopt-compressed) and textures in KTX2
   (`KTX2Loader` + Basis); a script that converts downloaded CC0 files with `gltf-transform`.
   Uncompressed, one 4K texture costs about 64 MB of GPU memory; KTX2 cuts that 4–8 times.
4. **Loading screen:** a progress bar under the opening glass card while assets stream in.
5. **Network access:** Poly Haven and ambientCG are not reachable from the cloud sessions yet. Either
   allow `dl.polyhaven.org` / `api.polyhaven.com` / `ambientcg.com` in the environment, or download
   the chosen files by hand into `assets-src/`.

## Phase 1: lighting and rendering (priority 1)

Each step is small, visible, and kept only if the before/after shots are better.

1. **Post-processing chain** (`EffectComposer`): `RenderPass` → `GTAOPass` (ambient occlusion in
   corners, under frames, along skirting) → subtle `UnrealBloomPass` on the lamp lenses only →
   `OutputPass` → `SMAAPass`. Tone mapping switched from ACES to Neutral (or AgX) to keep the
   paintings' colours true (ACES shifts reds and saturated greens). The paintings themselves are
   checked against their source images: same hue, no clipped highlights.
2. **Light the room like a museum:** replace the hemisphere fill with what a real room has:
   - soft, even ceiling light from a plain ceiling (baked; a frosted-glass laylight is left for a
     later version);
   - spotlights with real falloff (physical units, `decay = 2`, intensities in candela), a warmer
     3000 K colour, and a cookie/IES-like beam texture so the wall shows a crisp edge and soft halo;
   - remove the painted additive pools where real spotlights are active, keep them only for far
     walls in the low tier.
3. **Environment map:** a CC0 HDRI of a bright interior (Poly Haven) or, better, a cube map rendered
   from inside the room module, for believable reflections on gilding, glass and the polished floor.
4. **Floor reflections:** glossy parquet with a blurred reflection (screen-space reflections on
   `high`, the current env map on `low`).
5. **Baked room lightmap** (the hybrid above): bake the room module in Blender (Cycles, about 1,024
   samples, denoised), export the second UV set and `lightMap`; load the matching variant per room.
   This is the step that makes it look like a photograph.
6. **Colour grading and lens:** grading on the room only, never on the paintings (they are
   rendered in a separate pass or masked out); a very slight vignette, and optional depth of field while zoomed into a painting.
7. **Shadows:** soft contact shadows from frames (PCSS or VSM on `high`), cast by the real
   spotlights, replacing the drawn shadow decal near the camera.

## Phase 2: room architecture (priority 2)

1. **Real materials** from CC0 scans, replacing the canvas textures: fine plaster (with normal and
   roughness maps), oak herringbone parquet, a marble or stone threshold in each doorway. Colour stays
   tinted from `ROOM_WALL` and per-work `wall:` panels so content still controls it.
2. **Mouldings:** a cornice at the ceiling, a taller profiled skirting (about 18 cm), a picture rail
   at about 3.6 m, and proper architraves round the doorways. Built by sweeping a 2D profile along each
   wall (`ExtrudeGeometry` or a `.glb` profile), so they follow any room size.
3. **Ceiling:** plain and flat for now, with a shadow gap where it meets the cornice and the track
   lights recessed into a slot instead of hanging as bare rails. A laylight or coffers can come later.
4. **Doorways:** deeper reveals (the wall thickness shows), a stone threshold, and a slightly wider
   opening with a room number or title lettered above it (room title from `room.txt`).
5. **Small real-world details** (they sell realism): floor vents, a thermostat, a fire alarm, a small
   exit sign, a wall-mounted security camera, light switches near the doorways. Low-poly, CC0 or
   AI-generated, placed by rule (near doors and corners).
6. **Room sizes (later version):** each room sized to its number of works, with a `size:` field in
   `room.txt` the author can set (for example `size: small | medium | large` or metres). Kept as they
   are for now; the bake already takes the size as a parameter.
7. **Foyer:** a proper entrance hall: a stone floor, a reception desk, the artist's name in raised
   letters, and daylight through tall windows.

## Phase 3: the works themselves

1. **Glass on glazed works** (watercolours, works on paper): a thin glass plane with faint
   reflections of the room, more visible at an angle; a new `glass: yes` field in `info.txt`.
2. **Surface of the painting:** a canvas weave normal map for oils and a paper grain for
   watercolours (chosen from `medium_en`), so light grazes them like real paint.
3. **Frames:** scanned gilding and wood materials with wear in the corners; more profiles (carved
   ornate, float frame for canvas).
4. **Higher resolution:** load the full 3000–4000 px image at zoom level 2 (needs the larger scans
   from the artist).

## Phase 4: props (after phases 1–2)

Benches in the centre of larger rooms, a plinth with a sculpture (AI-generated from a reference
photo), potted plants, rope barriers, a room info stand. Each as a `.glb` from CC0 or Higgsfield,
cleaned up and compressed, placed by rule from the room plan.

## Phase 5: motion and atmosphere (after phases 1–2)

- Spotlights warming on as you enter a room; a short fade-up of the laylight.
- Dust in the spotlight beams (a few hundred instanced particles, `high` tier only).
- A gentle head sway while walking, and easing on turns.
- The intro card's glass catching the room lights as it clears.

## Suggested order of work

Baking is set up early: the room shell, its mouldings and materials are modelled for baking from the
start, so nothing has to be rebuilt or re-baked when they are added later.

**Stage A: create the visuals (this session).** Built in Blender from a script, judged on preview
renders, not yet in the site.

| Step | What | Visible gain | Effort |
|---|---|---|---|
| A1 | Room shell as a parametric Blender script (size, doors), plain ceiling | foundation | medium |
| A2 | Mouldings: cornice, skirting, architraves, door reveals, thresholds (2.2, 2.4) | medium–high | medium |
| A3 | Materials: CC0 plaster, parquet, stone (2.1) | high | medium |
| A4 | Lighting: ceiling fill, 3000 K spotlights, colour-true view transform (1.2) | high | medium |
| A5 | Bake: lightmap + AO per room variant, preview renders from the site's cameras (1.5) | very high | large |

**Stage B: integrate into the site.** Planned in detail below ("Stage B plan").

## Progress

### A1: room shell in Blender (done, December 2026)

- `scripts/blender/extract-layout.cjs` reads room 1's layout (room size, doorways, each work's
  position, frame and image) and the site's camera views out of the running site (`npm run build`,
  `npx vite preview --port 4173`, then `node scripts/blender/extract-layout.cjs layout.json`).
- `scripts/blender/build_room.py` builds that room in Blender from the layout and renders it from the
  same cameras: walls with doorways, plain ceiling, herringbone parquet as real planks (0.09 × 0.45 m,
  per-plank tone and grain, polished), skirting, door casings, stone thresholds, the works in their
  frames, one 3500 K spotlight per work on a ceiling track, and soft fill under the ceiling.
  Run it with Blender's Python (`pip install bpy` in a venv; Blender 5.3).
- Colour: Khronos PBR Neutral view transform with white balance 3300 K / tint −10. Checked on the
  first picture: rendered hue and saturation match the source image (30°, 0.20 against 30°, 0.19).
- Renders and side-by-side comparisons with the site: `docs/renders/a1/` (Cycles, 96 samples,
  denoised; about 5 minutes a view at 1280 × 800 on 4 CPU cores).
- Placeholders, left for later steps: the rooms beyond the doorways are plain boxes, labels are
  blank cards, frames use simple materials (A3), and lighting is rendered, not yet baked (A5).

### A2: mouldings and doorways (done, December 2026)

- Mouldings are 2D profiles swept along the room's outline with mitred corners (`sweep` in
  `scripts/blender/build_room.py`), so they follow any room size:
  - skirting: 18 cm, profiled (flat face, rounded top, bead), dark as before; it stops at the
    architraves;
  - cornice: 27 cm deep, 22 cm out, a large cove between beads, off-white like the ceiling;
  - picture rail at 3.5 m, small and off-white;
  - architraves: 14 cm, stepped with a bead, round each doorway on both sides.
- Doorways: a wall with a doorway is now two walls thick (rooms stand back to back, as on the
  site), so the reveal is 60 cm deep, with a stone sill through its full depth.
- The rooms beyond the doorways now get the same shell (parquet, mouldings), empty and softly lit.
- The ceiling track is a rectangle 1.7 m in from the walls (the site's tracks cross and overrun).
- Two close-up views check the joints: `detail-door` and `detail-corner`.
- Renders: `docs/renders/a2/`, with A1 → A2 comparisons. With the furnished rooms beyond the doors, a
  view takes about 10–12 minutes at 1280 × 800 (96 samples, 4 CPU cores).

### A3: scanned materials (done, December 2026)

- Network: `api.polyhaven.com`, `dl.polyhaven.org` and `ambientcg.com` were added to this project's
  cloud environment.
- `scripts/blender/fetch_textures.py` downloads the texture sets from Poly Haven (CC0) into
  `assets-src/textures/` (not in git; about 13 MB at 2k):
  - plaster: `beige_wall_001` (smooth painted interior wall, 3 m sample), tinted so its average is
    exactly `ROOM_WALL`; the scan only adds the fine surface and its sheen;
  - wood: `oak_veneer_01` (1.83 m sample) for every parquet plank (grain turned along the plank,
    a random offset and tone per plank, a lacquer finish that warms and deepens it) and for the oak
    frames;
  - stone: `marble_01` for the door sills.
- `build_room.py --textures assets-src/textures` uses them (`mat_scanned`); without the flag it
  falls back to the code-made materials of A1–A2.
- Gilded frames (`mat_gilding`): gold leaf with uneven shine, darker in the hollows, and a little red
  bole where the leaf is worn. Code-made: no scanned gilding is available under CC0.
- Renders: `docs/renders/a3/`, with A2 → A3 comparisons.

### A4: museum lighting (done, December 2026)

- The invisible ceiling fill light is gone. The general light now comes from what a real
  plain-ceiling gallery uses: **wall-washers** on the track (wide, soft, every ~2 m, aimed at their
  wall a little above the works). Walls get an even wash with soft scallops at the top; ceiling and
  floor are lit only by what bounces, so the ceiling reads darker, as in a real room.
- **Framing spots** have a photometric (IES) profile generated per work (`write_ies`): an even core
  that takes in the frame with a small margin, a steep edge, and a faint halo. The rooms beyond the
  doorways get the same track and washers.
- Every light is **3000 K**. White balance 2800 K / tint −10 (Khronos PBR Neutral view transform)
  keeps the paintings true: measured on the first picture, hue 30° and saturation 0.17 against the
  source's 30° and 0.19. Walls look a little warmer than their paint, from the light bouncing off the
  oak floor, as in a real room.
- Contrast: a painting is about 1.8× brighter than the wall beside it (linear), without clipping.
- Light levels are flags (`--washer`, `--spot`, `--wb`, `--tint`, `--exposure`).
- Renders: `docs/renders/a4/`, with A3 → A4 comparisons.
- Floor made less reflective at the owner's request: a thin satin lacquer (coat 0.4 → 0.22, coat
  roughness 0.1 → 0.22, wood roughness ×0.7 → ×0.85). Reflections are a soft sheen, no mirror
  images. (A middle setting, coat 0.3 / 0.15, was tried and found still too glossy.)
  Before/after: `docs/renders/a4-floor/`.

### A5: baked lighting (done for room 1, December 2026)

- `build_room.py --bake DIR` builds the room as for a render, then (`scripts/blender/bake_room.py`):
  - removes what the site keeps live: the works, their labels and framing spots (whole fittings: a
    lens left floating in a washer's beam cast a large false shadow);
  - bakes white light (the renders' white balance leaves the 3000 K lamps near neutral, and a
    browser has no white balance), so the browser shows the same balance;
  - joins the main room's shell (walls with doorways, ceiling, skirting, cornice, picture rail,
    architraves, sills) with a floor plane standing in for the planks; deletes faces no visitor
    sees (wall outsides and tops, the ceiling's upper side); cuts the mouldings at the corners so
    they unwrap as straight strips; unwraps and packs a lightmap UV;
  - bakes the wall-washers' light and all its bounces (the rooms beyond the doorways included) as
    diffuse irradiance, 2048 × 2048, 256 samples (about 40 minutes), then filters it inside the UV
    islands;
  - writes `shell.glb` (three.js axes; UV0 world-scale box mapping in metres for surface textures,
    UV1 the lightmap; plain materials named `gl_<material>`) and `lightmap.exr` (half float, ZIP).
- The main room's walls are now one solid, two walls thick all round (rooms stand back to back),
  with the doorways cut through (`solid_walls`): overlapping boxes left hidden faces that drew dark
  lines in the bake where the pieces met.
- Baked for room 1 (doorways south and east): `assets/baked/room1/`. Another room shape is the
  same command with that room's layout file.
- In three.js (`scripts/blender/preview.html`, not part of the site): `lightMap` on channel 1,
  `flipY = true`, `lightMapIntensity = π` (three divides diffuse light by π, Cycles' bake does not),
  `NeutralToneMapping` (the same curve as Blender's Khronos PBR Neutral) at exposure 2^0.2.
  The site's own plaster and parquet textures go on UV0; the works hang over it with one real-time
  spotlight each. Run `npx vite` and open `/scripts/blender/preview.html?view=overview`.
- Comparison of the browser preview with the Blender renders: `docs/renders/a5/`.
- Floor in the browser (owner: "too dark and orange", "a little more reflective"):
  - `--bake-parts floor` bakes the parquet's own colour from Blender's planks (each plank's tone
    and grain) into `floor_colour.jpg`, 4096 × 4096 over the whole floor (~3.7 MB), in about two
    minutes; the browser lays it on the floor, with the lightmap on top;
  - reflections: an environment map captured from the middle of the room, **box-projected** onto
    the room's walls (a small shader patch in `preview.js`), so the paintings and their light pools
    are mirrored where they should be; roughness 0.17 blurs them into soft pools. `floorRough` and
    `floorEnv` in the preview's address tune it.
  - Before/after: `docs/renders/a5-floor/`.

## Decision: optional full bake per room (owner, December 2026)

A room's `room.txt` gets a `REBAKE` setting (true or false):

- **`REBAKE: false` (the default), live works:** the room shell stays baked (the wall-washers and
  their bounce, as in A5). The works, their frames and their framing spots are drawn live in the
  browser on top of it. Any change to the works shows at the next deploy, with no bake.
- **`REBAKE: true`, everything baked:** set it once a room's works are settled (sizes, positions,
  frames). The next deploy bakes the whole room, including the spot pools, the frames' shadows and
  the light the paintings bounce onto the floor and walls.
- **How a deploy starts the bake:** a GitHub Action, not the Vercel build. A bake is about
  40 minutes a room on 4 CPU cores, which is close to Vercel's build-time limit, and Blender is a
  ~400 MB install. On each push the Action bakes only rooms that have `REBAKE: true` and whose
  works changed. It commits the baked files, and that commit deploys on Vercel as usual. For the
  author it works the same: set `REBAKE: true` and push, and the baked room is live after the bake.
- **Never stale:** each baked room records a fingerprint of what it was baked with (works, sizes,
  positions, frames). If the room no longer matches, the site shows that room with live works
  until the bake finishes, so a moved painting never sits in an old shadow.
- **What a full bake adds:**
  - spot pools with true soft edges, and light bouncing off them (a lit wall warms the floor in
    front of it);
  - real contact shadows under every frame;
  - no real-time shadow maps, so it is lighter on phones.
- **What stays live either way:** shine that changes as you move, such as glints on the gilding
  and the floor's reflections.

### Wall noise (owner: "the walls have this noisy look, especially where there are shadows")

- Cause: noise left in the baked light, not the plaster texture. With the texture switched off
  (`plain=1` in the preview's address) the walls still showed blotches 10–20 cm across, most
  visible where the light is low. The earlier masked blur had merged the bake's fine grain into
  blotches too large to smooth away.
- Fix: the raw bake goes through **Open Image Denoise** (Blender's compositor Denoise node, on the
  CPU, about 3 s for 2048 × 2048) in `denoise_lightmap.py`. It is guided by each texel's surface
  direction, baked in a few seconds, so light is smoothed along a wall but not across a corner or
  between neighbouring islands in the atlas. Average brightness changes by less than 0.3 %.
  OIDN leaves grain on the cornice: it is lit only by bounced light, and its curved profile
  changes surface direction every texel, which OIDN reads as detail. So the old island-aware blur
  still runs after OIDN: it smooths the cornice and changes nothing visible on the flat walls.
  `--bake-denoise oidn` (the default) does both; `blur` keeps the old filter alone.
- Before/after: `docs/renders/a6-denoise/`.


### A7: works, colour and cornice in the browser (owner: "the frames and the pictures ... are unacceptably flat")

- **Frames** (`src/gallery/frames3d.js`): real moulding cross-sections swept round each picture, with
  shading in the hollows, gilding with leaf laps and worn edges, and scanned oak. All seven styles are
  done, at the same widths as before. The cross-sections are in `frame-profiles.json` (made by
  `make_frame_profiles.py`) and Blender builds its frames from the same file.
- **Pictures:** brush relief for oils and a faint paper surface for watercolours, worked out from the
  photograph. It bends the light only; the colours are untouched.
- **Light on the works** (`src/gallery/museum-light.js`): the washers' light was only in the walls'
  lightmap, so works were about three times too dark. Their materials now add it themselves, take the
  bounced light from the wall behind, and reflect the room. The spotlight has the strength (61.8 cd) and
  beam shape measured in Blender. Frame shadows are calculated exactly rather than from a shadow map.
- **Colour:** Blender's camera white balance is applied before tone mapping, and the walls use the
  scanned plaster.
- **Cornice:** the light is smoothed along each moulding's length. New bakes do it themselves;
  `smooth_lightmap.py` did it for room 1 without a re-bake.
- B3 should use these modules in the site; most of B6's frame and canvas work is therefore done.
- Before/after: `docs/renders/a7-works/`.

## Stage B plan (owner's decisions, December 2026)

Decisions:
- **Rollout behind a switch.** The new rooms appear only with `?baked=1` in the address, room 1
  first, then the others. They are switched on for everyone once every room looks right. The old
  rooms stay in the code as a fallback until then.
- **Phones get the same quality as computers.** The opening scene's glass card doubles as the
  loading screen and shows the progress.
- **The foyer is modelled and baked too,** like the rooms.
- **REBAKE comes last.** Works, frames and their spotlights stay live in every room through
  Stage B. The full-bake option and its GitHub Action are the final step.

What the site has today, which the plan has to fit:
- 5 rooms in a snake, all the same size (`S` = the largest any room needs) and height (4.6 m).
- A foyer outside room 1: 6 m high, with the entrance facade, the intro text, the portrait and
  the signature.
- Each room differs in its doors (entry west, exit on another wall; the last room's exit wall
  holds the thank-you note). Each room is therefore baked on its own.
- Lighting is ACES tone mapping, a few shadow-casting spotlights that follow the visitor, and
  "painted" light pools on the walls.

### Steps

| Step | What | Visible gain | Effort |
|---|---|---|---|
| B1 | Foundation: asset pipeline, lightmap format, `?baked=1` switch, site-vs-Blender screenshot check | none yet | small–medium |
| B2 | Bake all 5 rooms (layouts read from the site, about 40 min each, run in the background) | none yet | small (mostly waiting) |
| B3 | Room shells in the site: lightmaps, scanned materials, Neutral tone mapping, live works and spots matched to Blender | very high | medium–large |
| B4 | Floor reflections per room, glass-card loading screen, rooms loaded as you walk | high | medium |
| B5 | Foyer: model in Blender (facade, intro wall, portrait wall), bake, bring into the site | high | medium–large |
| B6 | Frames, glass and canvas closer to the Blender renders; light post-processing | medium | medium |
| B7 | Switch on for everyone; checks on phones, tablets and computers; remove the old room code | n/a | small |
| B8 | `REBAKE` in `room.txt`: full bake per room plus the GitHub Action | high, per room | medium |

### Progress: B1 to B6 (most of B4) are in place

- **Two bakes instead of five.** Works and their spotlights are not in the bakes, so a room's bake
  depends only on its size and its doors. Rooms 1 and 4 share `assets/baked/doors-2-3`; rooms 2 and 3
  are its mirror image and use it mirrored; the last room uses `doors-3`. (Doors: 0 west, 1 north,
  2 east, 3 south.) New rooms added to the snake repeat these same layouts.
- **Lightmaps** are half-float EXR with DWAB compression: 2.1 MB instead of 6.8, average error 0.07%,
  no banding, and three.js reads them as they are. All baked files together are about 10 MB, so the
  rooms are loaded at once, behind the glass card, not one by one.
- **Build:** `build-content.mjs` copies `assets/baked` and `assets/surfaces` to `public/baked` with a
  fingerprint in each name and lists them in `src/generated/baked.json`.
- **In the site:** `src/gallery/baked.js` builds the rooms and `museum-light.js` lights them.
  Spotlights are formulas in the materials, not three.js lights: every work is lit all the time, with
  no shadow maps. The room's own reflections are captured once and again when its pictures arrive.
- **If the works outgrow the baked size** (11.37 m), or a file is missing, the site shows the old rooms
  until there is a new bake. Fewer or smaller works keep the baked size.
- **Checks:** the site itself replaces the separate preview page.
  `extract-layout.cjs` writes every room's layout and cameras for Blender.
- **Bakes run in passes** of 32 samples (about 4 minutes each on 4 cores, 8 passes a room). Progress is
  saved after each, so an interrupted bake carries on when the same command is run again.
- Pictures of the site: `docs/renders/b3-site/`.
- **Navigation** is version 3 from `main`: the middle of each room, 90° turns (30° on phones), Q / E.
  Like the rest of the site, baked rooms are drawn only when something changes.
- **The entrance hall** is baked too (B5 below).
- **Still to do:** tests on real
  phones and computers (B7); decoding the lightmaps off the main thread if B7 shows a stutter.

### B1: foundation
- **Serving the files.** `assets/baked/` is not served by the site today. The build will copy
  each room's files into `public/baked/` with a content hash in each name, listed in a manifest
  that `gallery.json` points to. This matters: `vercel.json` caches `/assets/*` for a year, so
  without new names a re-bake would never reach visitors.
- **Lightmap format.** The EXR is 10 MB a room, about 60 MB with the foyer. I'll measure and
  compare RGBM in lossless WebP or PNG (8-bit with a brightness scale, about 2–3 MB) against
  half-float KTX2. Whichever keeps the light pools free of banding at the smallest size wins.
- **Floor colour.** Every room has the same floor, so the 3.7 MB oak image is shared, not
  repeated per room.
- **Screenshot check.** The browser views beside the Blender renders, as in A5, run for every
  room. This is how each later step is judged.

### B2: bake all rooms
- `extract-layout.cjs` reads every room's layout and cameras, not just room 1's.
- Bake each room's shell (OIDN, 2048, 256 samples), its floor and its door layout. This runs
  about 3½ hours in the background. The neighbouring rooms' light through the doors is part of
  each bake.

### B3: room shells in `scene.js` (behind `?baked=1`)
- Replace the code-built walls, ceiling, floor, skirting, cornice and door surrounds with each
  room's `shell.glb` and its lightmap. Apply the scanned plaster, oak and marble textures.
- Tone mapping switches from ACES to Neutral with exposure 2^0.2, as in Blender, so the
  paintings' colours match the renders.
- Works, frames and labels stay as they are. The painted pools and the spotlights that follow the
  visitor are recalibrated to the Blender pool brightness (the painting about 1.8× the wall),
  checked by measuring screenshots.
- Doorways show the next room's real shell instead of black.

### B4: reflections, loading, memory
- The box-projected floor reflections from the preview, one capture per room.
- **Loading screen:** the opening scene's glass card shows the progress while the foyer and room
  1 load. The other rooms load in the background while the visitor reads the intro.
- **Memory:** a 2048 lightmap takes about 32 MB of graphics memory. Since phones get full
  quality, only the current room and its neighbours keep theirs on the GPU, and the rest are
  released, so 6 rooms never sit in memory at once.

### B5: the foyer
- Three sketches for the owner to choose from (`scripts/blender/foyer_sketches.py`, pictures in
  `docs/renders/b5-sketches/`): A classical stone portal, B dark salon, C modern limestone.
- Model the foyer in Blender as A1–A4 did for room 1: the 6 m volume, the entrance facade with
  its stone and mouldings, the intro text wall, the portrait and signature wall, and its own
  lighting design (a higher space, likely a softer wash and a feature light on the portrait).
- Bake it, bring it into the site the same way, and compare with renders.
- **Done.** The owner chose C, without its bench and with the rooms' parquet. `foyer_sketches.py --design C
  --bake assets/baked/hall` bakes it (`bake_hall.py`); `BakedRooms.buildHall` puts it in the site. The name
  (raised letters, redrawn with the language), the portrait and their two spotlights are drawn live, so
  changing them needs no new bake. The limestone's pattern is made by `make_stone.py`. A little brighter
  than the sketch on purpose. Pictures: `docs/renders/b5-hall/`.

### B6: details
- Frames: profiles and gilding closer to Blender's, glass with a faint reflection on the works
  that have it, canvas texture on unglazed paintings.
- Light post-processing only where it helps the paintings: subtle ambient occlusion at the
  frames, no bloom on the works.
- **Done, without glass** (the owner's choice). Pictures: `docs/renders/b6-details/`.
  - Frame shadows on the wall and on the picture soften with distance from the frame (`SOFT` in
    `museum-light.js`), instead of ending in a knife edge. With the darkening beside the frames that was
    already there, no post-processing was needed.
  - Oak has pores and fibres, wooden and painted frames a hairline joint at the corners, and gilding wears
    in small chips rather than long smears.
  - `oak-thin` and `black-thin` come with a 7 cm white mount of textured cotton paper (`mat_cm` changes the
    width, 0 leaves it out); `white-gallery` keeps its smooth one. `docs/renders/b6-mats/`.
  - `gilded-ornate` carved anew: a great acanthus leaf lies over each corner joint, a flower sits in the middle of
    each side, and leaf sprays between them are mirrored about it, on punched gold; a laurel moulding inside. The
    pieces come from `scripts/blender/make_ornament.py` (numpy, scipy, Pillow) and the site bends real geometry to
    them for any size of work. Same width as before, so no new bake. `docs/renders/b6-ornate/`.
  - A faint canvas weave on oils and acrylics, going by the work's `medium` text: "Oil on canvas" or plain
    "Oil" gets it; paper, wood, board (unless "canvas board") and works with no medium do not. It bends
    the light only: the average colour of the measured pictures stays within 1 %.

### B7: release
- **On for everyone** without `?baked=1`; `?baked=0` shows the old rooms.
- **Loading.** Lightmaps, gilding and the relief of each picture are worked out in background workers
  (`workshop.js`, `worker.js`, `craft.js`), downloads start with the page, colour scans are served as WebP
  (12 MB of baked files became 9.6), and all shaders are built before the first picture instead of during it.
  In the test browser (software graphics, slowed four times, 10 Mbit/s) the wait fell from 50 s to about 30 s,
  nearly all of the rest being its software graphics; the site's own work on the page fell from about 9 s to under 2 s.
- **Safety nets.** The old rooms are shown if a file is missing, if the works outgrow the bake, or if the last try
  in the same tab ended in a crash (a phone out of memory). Without workers the page does the work itself. If the
  graphics card's memory is lost, the page starts again where the visitor stood.
- **Still to do:** try it on real phones and tablets; about 470 MB of graphics memory is the thing to watch.
  Remove the old room code once the new one has been live a while (it is the safety net until then).

### B8: REBAKE (last)
What was built, and where it differs from the plan above:
- **Only bounced light is baked per room** (`bake_bounce.py`): the light the spotlights throw back off paintings,
  coloured panels and plaster. The spotlights and shadows themselves stay live, because they are now sharper than a
  lightmap's 2 cm texels. It adds about 9% to a room's light (more beside lit works), 0.45 MB and one or two minutes
  of baking, on the shared shell's own UVs. The works' colours do not change. `docs/renders/b8-bounce/`.
- **Outgrown rooms:** a room with `REBAKE: true` also has every shell, the hall and the floor baked at a larger size,
  rounded up to half a metre. Without it the site keeps showing the old rooms (decided).
- **How a bake starts:** works come from Google Drive, whose changes make no push, and Vercel reports no deployments to
  GitHub, so `.github/workflows/bake.yml` looks at the site's `/rebake.json` every half hour. `scripts/bake/plan.mjs`
  reads the layouts from the site itself, so GitHub needs no access to Drive.
- **Never stale:** each bake records what it was made for (`Gallery.bakeKey`); if a room has changed, its bounced light is
  left out until the next bake.
- **Published by itself,** after `scripts/bake/install.py` has checked every file and its brightness and the site has
  come up with them. If anything fails, nothing changes.

### Open points, to settle as they come up
- Room sizes set by the author (decided earlier: later, not in Stage B). Every size and door
  layout is its own bake.
