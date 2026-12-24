#!/usr/bin/env bash
# One job of the plan (plan.mjs):  bake.sh <name> <room>   →  .bake/out/<name>/
#   name: doors-…  hall  floor  bounce-<room id>      PYTHON: a Python with bpy
#   SAMPLES, SIZE: for quick trials only
set -euo pipefail
cd "$(dirname "$0")/../.."
name=$1 room=$2 py=${PYTHON:-python} out=.bake/out/$1
layout=.bake/layouts/layout-room$room.json
mkdir -p "$out" .bake/tmp
textures=(--textures assets-src/textures)
case $name in
  bounce-*)
    # on this run's own shells, if the rooms have a new size
    shells=assets/baked; grep -q '"resized": true' .bake/plan.json && shells=.bake/out
    $py scripts/blender/bake_bounce.py --shells "$shells" --layout "$layout" --media .bake/media --out "$out" --samples "${SAMPLES:-256}" --size "${SIZE:-1024}" ;;
  hall) $py scripts/blender/foyer_sketches.py --design C --layout "$layout" --media .bake/media "${textures[@]}" --out .bake/tmp --bake "$out" --bake-samples "${SAMPLES:-256}" --bake-size "${SIZE:-2048}" ;;
  floor) $py scripts/blender/build_room.py --layout "$layout" --media .bake/media "${textures[@]}" --out .bake/tmp --bake "$out" --bake-parts floor ;;
  doors-*) $py scripts/blender/build_room.py --layout "$layout" --media .bake/media "${textures[@]}" --out .bake/tmp --bake "$out" --bake-parts lightmap --bake-samples "${SAMPLES:-256}" --bake-size "${SIZE:-2048}" ;;
  *) echo "unknown job $name" >&2; exit 1 ;;
esac
# Blender can stop early without an error code: only a finished bake has its image
[ -s "$out/lightmap.exr" ] || [ -s "$out/bounce.exr" ] || [ -s "$out/floor_colour.jpg" ] || { echo "$name wrote nothing" >&2; exit 1; }
