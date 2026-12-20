# Visual roadmap: towards a photoreal museum

Plan for raising the visual quality of the 3D gallery. Agreed direction (December 2026):

- **Target:** photoreal museum: rooms that read like a photograph of a real gallery.
- **Assets:** free CC0 libraries (Poly Haven, ambientCG) for materials and models; AI-generated 3D
  (Higgsfield) for props where no CC0 model fits.
- **Budget:** quality first. A heavier first load (20 MB+) with a loading screen is acceptable.
- **Priorities:** 1. lighting and rendering, 2. room architecture. Props and animation come after.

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

- **Baked:** the room shell (walls, ceiling, floor, cornice, doorways). All rooms are the same size,
  so one **room module** is baked once per doorway arrangement (door in the north, east or west wall:
  3 variants, plus the last room and the foyer). The bake holds soft daylight from the ceiling,
  bounce light and ambient occlusion in a lightmap.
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
   `OutputPass` → `SMAAPass`. Tone mapping switched from ACES to AgX or Neutral to keep the
   paintings' colours true (ACES shifts reds and saturated greens).
2. **Light the room like a museum:** replace the hemisphere fill with what a real room has:
   - a **laylight** (frosted glass ceiling panel, the classic museum skylight): an emissive panel
     plus a `RectAreaLight` per room for soft top light;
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
6. **Colour grading and lens:** a gentle LUT (warm highlights, neutral shadows), a very slight
   vignette, and optional depth of field while zoomed into a painting.
7. **Shadows:** soft contact shadows from frames (PCSS or VSM on `high`), cast by the real
   spotlights, replacing the drawn shadow decal near the camera.

## Phase 2: room architecture (priority 2)

1. **Real materials** from CC0 scans, replacing the canvas textures: fine plaster (with normal and
   roughness maps), oak herringbone parquet, a marble or stone threshold in each doorway. Colour stays
   tinted from `ROOM_WALL` and per-work `wall:` panels so content still controls it.
2. **Mouldings:** a cornice at the ceiling, a taller profiled skirting (about 18 cm), a picture rail
   at about 3.6 m, and proper architraves round the doorways. Built by sweeping a 2D profile along each
   wall (`ExtrudeGeometry` or a `.glb` profile), so they follow any room size.
3. **Ceiling:** a coffered or vaulted ceiling around the laylight, with recessed track lights instead
   of the current bare rails.
4. **Doorways:** deeper reveals (the wall thickness shows), a stone threshold, and a slightly wider
   opening with a room number or title lettered above it (room title from `room.txt`).
5. **Small real-world details** (they sell realism): floor vents, a thermostat, a fire alarm, a small
   exit sign, a wall-mounted security camera, light switches near the doorways. Low-poly, CC0 or
   AI-generated, placed by rule (near doors and corners).
6. **Room proportions:** reconsider the room size: a ceiling about 4 m, rooms sized more tightly to
   their works, or a centre feature (bench, plinth) so the middle is not empty.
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

| Step | What | Visible gain | Effort |
|---|---|---|---|
| 0.1–0.2 | Screenshot harness, quality tiers | none (foundation) | small |
| 1.1 | Post-processing + AO + tone mapping | high | small |
| 1.2 | Laylight + physical spotlights | high | medium |
| 2.1 | CC0 plaster, parquet, stone | high | medium |
| 2.2 | Cornice, skirting, architraves | medium–high | medium |
| 1.3–1.4 | Environment map, floor reflections | medium | small–medium |
| 1.5 | Baked lightmaps for the room module | very high | large |
| 2.3–2.4 | Ceiling, doorways | medium | medium |
| 3.x | Glass, canvas, frames | medium | medium |
| 2.5–2.7, 4, 5 | Details, props, motion | medium | ongoing |
