"""Bakes the entrance hall (the limestone design, C in foyer_sketches.py) for the browser:

    python scripts/blender/foyer_sketches.py --design C --layout scripts/blender/layout-room1.json \\
        --textures assets-src/textures --fonts <fonts> --portrait <image> --out /tmp/hall --bake assets/baked/hall

Room 1, lit as on the site, shines in through the doorway. The name, the portrait and their two spotlights are
left out: the site draws those live. Writes the same files as a room's bake (bake_room.py).
"""
import json
import math
import os
import random

import bpy
import bmesh

import build_room as br
from bake_room import _neutral_lights, _select_only, bake_light, _lightmap_uv

T = 0.03            # the stone stands this far off the wall
JOINT = 0.006
PANEL_W, D = 1.9, br.DOOR_W / 2
# the parquet repeats every 0.6364 m along the facade and 0.1273 m away from it: these multiples of that fit in
# the rooms' floor image, so the hall is laid with whole copies of it and the pattern runs on across them
UNIT = br.PLANK_W * math.sqrt(2)
TILE_X, TILE_Y = 17 * br.PLANK_N * UNIT, 88 * UNIT


def _mesh(name, faces, mats):
    """faces: (corner points anticlockwise from the front, their UVs, material index)"""
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    for pts, uvs, mi in faces:
        f = bm.faces.new([bm.verts.new(p) for p in pts])
        f.material_index = mi
        for loop, uv in zip(f.loops, uvs):
            loop[uvl].uv = uv
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _stone_wall(F, XL, XR, H, lime, joint):
    """the slabs' faces and the joints between them as one flat sheet, so it is one piece of the lightmap"""
    top = br.DOOR_H + 0.1
    edge = D + 0.06
    xs, u = [], -edge
    while u > XL:
        xs.append((max(u - PANEL_W, XL), u)); u -= PANEL_W
    xs.reverse()
    xs.append((-edge, edge))
    u = edge
    while u < XR:
        xs.append((u, min(u + PANEL_W, XR))); u += PANEL_W
    zs = [(0, 0.967), (0.967, 1.933), (1.933, top)] + [(top + k, min(top + k + 1, H)) for k in range(3)]
    g, y = JOINT / 2, F - T
    cuts = lambda spans: sorted({v for a, b in spans for v in (a, a + g, b - g, b)})
    U, Z = cuts(xs), cuts(zs)
    rnd = random.Random(4)
    shift = {}
    faces = []
    for a, b in zip(U, U[1:]):
        for c, d in zip(Z, Z[1:]):
            mu, mz = (a + b) / 2, (c + d) / 2
            if abs(mu) < edge and mz < top:
                continue
            col = next(i for i, s in enumerate(xs) if s[0] <= mu <= s[1])
            row = next(i for i, s in enumerate(zs) if s[0] <= mz <= s[1])
            slab = b - a > JOINT and d - c > JOINT
            du, dz = shift.setdefault((col, row), (rnd.random() * 7, rnd.random() * 7))
            uv = [(p + du, q + dz) for p, q in ((a, c), (b, c), (b, d), (a, d))]
            faces.append(([(a, y, c), (b, y, c), (b, y, d), (a, y, d)], uv, (row * 5 + col * 7) % 3 if slab else 3))
    return _mesh('hall_stone', faces, [*lime, joint])


def _floor(F, XL, XR, depth, mat):
    faces = []
    x1 = -2.65 + TILE_X / 2
    while x1 < XR:
        x1 += TILE_X
    while x1 > XL:
        x0, y1 = x1 - TILE_X, F
        while y1 > F - depth:
            y0 = y1 - TILE_Y
            a, b, c, d = max(x0, XL), min(x1, XR), max(y0, F - depth), y1
            uv = lambda x, y: (x - (x0 + x1) / 2, y - (y0 + y1) / 2)
            pts = [(a, c), (b, c), (b, d), (a, d)]
            faces.append(([(x, y, 0.0004) for x, y in pts], [uv(x, y) for x, y in pts], 0))
            y1 = y0
        x1 = x0
    return _mesh('hall_floor', faces, [mat])


def _planes(F, XL, XR, H, depth, wall, ceiling):
    y0, y1 = F - depth, F - T
    sides = [([(XL, y0, 0), (XL, y1, 0), (XL, y1, H), (XL, y0, H)], (1, 2)), ([(XR, y1, 0), (XR, y0, 0), (XR, y0, H), (XR, y1, H)], (1, 2)),
             ([(XR, y0, 0), (XL, y0, 0), (XL, y0, H), (XR, y0, H)], (0, 2))]
    walls = _mesh('hall_walls', [(p, [(v[i], v[j]) for v in p], 0) for p, (i, j) in sides], [wall])
    c = [(XL, y1, H), (XR, y1, H), (XR, y0, H), (XL, y0, H)]
    return [walls, _mesh('hall_ceiling', [(c, [(v[0], v[1]) for v in c], 0)], [ceiling])]


def _portal(F, bronze):
    """a bronze lining that runs through the wall and stands proud of the stone; 6 mm inside the opening, so it
    covers the plaster of room 1's reveal"""
    top, i, o = br.DOOR_H + 0.1, D - 0.006, D + 0.06
    parts = [br.box('portal_l', -o, -i, F - 0.16, F + 0.29, 0, br.DOOR_H - 0.006, bronze), br.box('portal_r', i, o, F - 0.16, F + 0.29, 0, br.DOOR_H - 0.006, bronze),
             br.box('portal_t', -o, o, F - 0.16, F + 0.29, br.DOOR_H - 0.006, top, bronze)]
    return parts


def bake_hall(out_dir, F, XL, XR, H, depth, S, size, samples):
    os.makedirs(out_dir, exist_ok=True)
    sc = bpy.context.scene
    M = bpy.data.materials
    # what the site draws live, and the letters
    for ob in list(bpy.data.objects):
        if ob.name.startswith(('work', 'label', 'spot', 'namespot', 'facespot')) or ob.type == 'FONT':
            bpy.data.objects.remove(ob, do_unlink=True)
    # the sketch's own surfaces make way for clean ones made for baking (the lamps and their track stay)
    for ob in list(bpy.data.objects):
        if ob.name.startswith(('slab', 'facade', 'portal', 'hall_w', 'hall_e', 'hall_s', 'hall_c', 'hall_floor', 'hall_subfloor', 'slot')):
            bpy.data.objects.remove(ob, do_unlink=True)
    _neutral_lights()
    lime = [M['Lime0'], M['Lime1'], M['Lime2']]
    bronze = br.mat_simple('Bronze2', br.hex_lin('#4a3524'), 0.35)  # not metal: a metal has no diffuse light to bake
    M['Bronze'].name = 'BronzeOld'
    bronze.name = 'Bronze'
    M['HallPlaster'].name = 'HallWall'
    parts = [_stone_wall(F, XL, XR, H, lime, M['Joint']), _floor(F, XL, XR, depth, br.mat_simple('Floor', br.hex_lin('#7a5038'), 0.5)),
             *_planes(F, XL, XR, H, depth, M['HallWall'], M['Ceiling']), *_portal(F, bronze),
             br.box('slot', XL + 0.3, XR - 0.3, F - 0.42, F - 0.36, H - 0.16, H, M['White'])]
    for ob in parts:
        if not ob.data.uv_layers:
            ob.data.uv_layers.new(name='UVMap')
        else:
            ob.data.uv_layers[0].name = 'UVMap'
    # behind the sheets, so no light leaks past them
    for name, *b in (('stop_l', XL - 0.3, -D - 0.06, F - 0.02, F + 0.3, 0, H), ('stop_r', D + 0.06, XR + 0.3, F - 0.02, F + 0.3, 0, H),
                     ('stop_t', -D - 0.06, D + 0.06, F - 0.02, F + 0.3, br.DOOR_H + 0.1, H)):
        br.box(name, *b, M['Joint'])
    _select_only(parts, parts[0])
    bpy.ops.object.join()
    shell = bpy.context.view_layer.objects.active
    shell.name = 'hall'
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    _lightmap_uv(shell, 0.002, keep=True, small={'Ceiling': 0.3, 'HallWall': 0.4, 'White': 0.3})
    with open(os.path.join(out_dir, 'meta.json'), 'w') as f:
        json.dump({'S': round(S, 4), 'hall': {'min': [round(XL, 4), 0, round(-F + T, 4)], 'max': [round(XR, 4), H, round(-F + depth, 4)], 'stone': round(-F + T - S / 2 - br.WALL_T, 4)}}, f)
        f.write('\n')
    bake_light(shell, out_dir, size, samples)
