"""Builds one gallery room in Blender from the site's own layout, and renders it from the site's cameras.

Stage A1 of docs/VISUAL-ROADMAP.md: the room shell (walls with doorways, plain ceiling, herringbone
parquet, skirting, door casings, track lights) with the works hung where the site hangs them, lit
with soft ceiling fill and one spotlight per work, under a colour-true view transform.

Run with Blender's Python (the `bpy` package from PyPI works headless):

    python scripts/blender/build_room.py --layout scripts/blender/layout-room1.json \
        --media public --out docs/renders/a1 --samples 128 [--views overview,wall] [--blend room.blend]

The layout file comes from scripts/blender/extract-layout.cjs (positions in the room's frame, three.js
axes: x right, y up, z towards the entrance). Blender is z-up, so (x, y, z) -> (x, -z, y).
"""
import argparse
import json
import math
import os
import random
import sys

import bpy  # first: it makes bmesh and mathutils importable
import bmesh
from mathutils import Vector

# ---- the site's constants (src/gallery/scene.js) ----
ROOM_H = 4.6
WALL_T = 0.3
DOOR_W = 1.9
DOOR_H = 2.9
CORNER = 0.9
TRACK_OFF = 1.7
ROOM_WALL = '#d8c8ac'
PLANK_W = 0.09
PLANK_N = 5  # plank length = n x width


def to_b(v):
    """three.js room-local (x, y, z) -> Blender (x, -z, y)"""
    return Vector((v[0], -v[2], v[1]))


def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_lin(h, a=1.0):
    h = h.lstrip('#')
    return tuple(srgb_to_lin(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)) + (a,)


def kelvin_lin(k):
    """approximate colour of a black body at k kelvin, linear RGB normalised to max 1"""
    t = k / 100
    r = 255 if t <= 66 else 329.698727446 * ((t - 60) ** -0.1332047592)
    g = 99.4708025861 * math.log(t) - 161.1195681661 if t <= 66 else 288.1221695283 * ((t - 60) ** -0.0755148492)
    b = 255 if t >= 66 else (0 if t <= 19 else 138.5177312231 * math.log(t - 10) - 305.0447927307)
    rgb = [srgb_to_lin(max(0, min(255, x)) / 255) for x in (r, g, b)]
    m = max(rgb)
    return tuple(x / m for x in rgb)


# ---------- materials ----------
def node_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']
    return m, nt, bsdf


def mat_plaster(color_hex, name='Plaster'):
    m, nt, bsdf = node_mat(name)
    N, L = nt.nodes, nt.links
    tc = N.new('ShaderNodeTexCoord')
    # fine trowel texture for the bump, broad soft variation for the colour
    fine = N.new('ShaderNodeTexNoise'); fine.inputs['Scale'].default_value = 60; fine.inputs['Detail'].default_value = 8
    broad = N.new('ShaderNodeTexNoise'); broad.inputs['Scale'].default_value = 0.6; broad.inputs['Detail'].default_value = 3
    L.new(tc.outputs['Object'], fine.inputs['Vector']); L.new(tc.outputs['Object'], broad.inputs['Vector'])
    base = hex_lin(color_hex)
    ramp = N.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = tuple(c * 0.965 for c in base[:3]) + (1,)
    ramp.color_ramp.elements[1].color = tuple(min(1, c * 1.03) for c in base[:3]) + (1,)
    L.new(broad.outputs['Fac'], ramp.inputs['Fac'])
    L.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    bump = N.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = 0.06; bump.inputs['Distance'].default_value = 0.002
    L.new(fine.outputs['Fac'], bump.inputs['Height']); L.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Roughness'].default_value = 0.92
    return m


def mat_simple(name, color, rough, metal=0.0, coat=0.0):
    m, nt, bsdf = node_mat(name)
    bsdf.inputs['Base Color'].default_value = color
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    if coat:
        bsdf.inputs['Coat Weight'].default_value = coat
    return m


def mat_wood(name, tones, rough=0.4, coat=0.35, grain_scale=(2.5, 40, 1)):
    """oak with a per-plank colour (face attribute 'plank') and grain along the plank's UV u"""
    m, nt, bsdf = node_mat(name)
    N, L = nt.nodes, nt.links
    attr = N.new('ShaderNodeAttribute'); attr.attribute_type = 'GEOMETRY'; attr.attribute_name = 'plank'
    uv = N.new('ShaderNodeUVMap')
    # stretch the noise along u so it reads as grain; offset by the plank's random value
    sep = N.new('ShaderNodeVectorMath'); sep.operation = 'MULTIPLY'; sep.inputs[1].default_value = grain_scale
    L.new(uv.outputs['UV'], sep.inputs[0])
    off = N.new('ShaderNodeVectorMath'); off.operation = 'ADD'
    L.new(sep.outputs['Vector'], off.inputs[0])
    comb = N.new('ShaderNodeCombineXYZ')
    mul = N.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'; mul.inputs[1].default_value = 97.0
    L.new(attr.outputs['Fac'], mul.inputs[0]); L.new(mul.outputs[0], comb.inputs['Z'])
    L.new(comb.outputs['Vector'], off.inputs[1])
    grain = N.new('ShaderNodeTexNoise'); grain.inputs['Scale'].default_value = 1.0; grain.inputs['Detail'].default_value = 10
    grain.inputs['Distortion'].default_value = 0.4
    L.new(off.outputs['Vector'], grain.inputs['Vector'])
    # plank tone
    tone = N.new('ShaderNodeValToRGB')
    els = tone.color_ramp.elements
    els[0].color = hex_lin(tones[0]); els[1].color = hex_lin(tones[-1])
    for i, t in enumerate(tones[1:-1], 1):
        e = els.new(i / (len(tones) - 1)); e.color = hex_lin(t)
    L.new(attr.outputs['Fac'], tone.inputs['Fac'])
    # grain darkens the tone a little
    gr = N.new('ShaderNodeMapRange'); gr.inputs['From Min'].default_value = 0.35; gr.inputs['From Max'].default_value = 0.65
    gr.inputs['To Min'].default_value = 0.78; gr.inputs['To Max'].default_value = 1.06
    L.new(grain.outputs['Fac'], gr.inputs['Value'])
    mix = N.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1
    L.new(tone.outputs['Color'], mix.inputs['A'])
    g3 = N.new('ShaderNodeCombineColor')
    for k in ('Red', 'Green', 'Blue'):
        L.new(gr.outputs['Result'], g3.inputs[k])
    L.new(g3.outputs['Color'], mix.inputs['B'])
    L.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
    rr = N.new('ShaderNodeMapRange'); rr.inputs['To Min'].default_value = rough * 0.8; rr.inputs['To Max'].default_value = rough * 1.25
    L.new(grain.outputs['Fac'], rr.inputs['Value']); L.new(rr.outputs['Result'], bsdf.inputs['Roughness'])
    bump = N.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = 0.08; bump.inputs['Distance'].default_value = 0.0005
    L.new(grain.outputs['Fac'], bump.inputs['Height']); L.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Coat Weight'].default_value = coat
    bsdf.inputs['Coat Roughness'].default_value = 0.12
    return m


def mat_image(path, name):
    m, nt, bsdf = node_mat(name)
    N, L = nt.nodes, nt.links
    tex = N.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(path)
    tex.image.colorspace_settings.name = 'sRGB'
    L.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.85
    return m


def mat_emit(name, color, strength):
    m, nt, bsdf = node_mat(name)
    bsdf.inputs['Base Color'].default_value = color
    bsdf.inputs['Emission Color'].default_value = color
    bsdf.inputs['Emission Strength'].default_value = strength
    return m


# ---------- geometry helpers ----------
def add_obj(name, bm, mat=None, smooth=False):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if mat:
        me.materials.append(mat)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    return ob


def box(name, x0, x1, y0, y1, z0, z1, mat, bevel=0.0):
    """an axis-aligned box in Blender coordinates"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co.x = x0 if v.co.x < 0 else x1
        v.co.y = y0 if v.co.y < 0 else y1
        v.co.z = z0 if v.co.z < 0 else z1
    ob = add_obj(name, bm, mat)
    if bevel:
        mod = ob.modifiers.new('bevel', 'BEVEL'); mod.width = bevel; mod.segments = 2; mod.limit_method = 'ANGLE'
    return ob


def ring(name, ow, oh, iw, ih, depth, mat, bevel=0.0):
    """a rectangular ring (frame moulding) centred on the origin in the XZ plane, extruded towards -Y"""
    bm = bmesh.new()
    def quad(w, h, y):
        return [bm.verts.new((sx * w / 2, y, sz * h / 2)) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    ob_, ib_ = quad(ow, oh, 0), quad(iw, ih, 0)
    of_, if_ = quad(ow, oh, -depth), quad(iw, ih, -depth)
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((of_[i], of_[j], if_[j], if_[i]))       # front
        bm.faces.new((ob_[j], ob_[i], ib_[i], ib_[j]))       # back
        bm.faces.new((ob_[i], ob_[j], of_[j], of_[i]))       # outer side
        bm.faces.new((ib_[j], ib_[i], if_[i], if_[j]))       # inner side
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = add_obj(name, bm, mat)
    if bevel:
        mod = ob.modifiers.new('bevel', 'BEVEL'); mod.width = bevel; mod.segments = 3; mod.limit_method = 'ANGLE'
        ob.modifiers.new('wn', 'WEIGHTED_NORMAL')
    return ob


def place_on_wall(ob, center_b, normal_b):
    """objects are built facing -Y (towards a viewer at -Y); turn so they face the wall normal"""
    ob.rotation_euler = (0, 0, math.atan2(normal_b.x, -normal_b.y))
    ob.location = center_b


# ---------- the room ----------
def build_walls(S, doors, mats):
    """four walls, thickness outward, with a doorway (DOOR_W x DOOR_H) in the middle of each wall in `doors`.
    Wall ids as on the site: 0 west, 1 north, 2 east, 3 south."""
    h = S / 2
    H = ROOM_H + 0.05
    T = WALL_T
    def segs(wall):
        # runs along the wall's length (-h-T .. h+T), split by a door
        if wall in doors:
            d = DOOR_W / 2
            return [(-h - T, -d, 0, H), (d, h + T, 0, H), (-d, d, DOOR_H, H)]
        return [(-h - T, h + T, 0, H)]
    for wall in range(4):
        for k, (a, b, z0, z1) in enumerate(segs(wall)):
            n = f'wall{wall}.{k}'
            if wall == 1:   box(n, a, b, h, h + T, z0, z1, mats['wall'])
            elif wall == 3: box(n, a, b, -h - T, -h, z0, z1, mats['wall'])
            elif wall == 0: box(n, -h - T, -h, a, b, z0, z1, mats['wall'])
            else:           box(n, h, h + T, a, b, z0, z1, mats['wall'])
    # skirting (13 cm, dark) and door casings, as on the site
    sk_h, sk_d = 0.13, 0.018
    for wall in range(4):
        runs = [(-h, -DOOR_W / 2), (DOOR_W / 2, h)] if wall in doors else [(-h, h)]
        for k, (a, b) in enumerate(runs):
            n = f'skirting{wall}.{k}'
            if wall == 1:   box(n, a, b, h - sk_d, h, 0, sk_h, mats['dark'], 0.002)
            elif wall == 3: box(n, a, b, -h, -h + sk_d, 0, sk_h, mats['dark'], 0.002)
            elif wall == 0: box(n, -h, -h + sk_d, a, b, 0, sk_h, mats['dark'], 0.002)
            else:           box(n, h - sk_d, h, a, b, 0, sk_h, mats['dark'], 0.002)
    for wall in doors:
        d, c, cd = DOOR_W / 2, 0.07, 0.03
        # casing pieces in wall-local terms (u along the wall, inward offset), then mapped per wall
        pieces = [(-d - c, -d, 0, DOOR_H + c), (d, d + c, 0, DOOR_H + c), (-d - c, d + c, DOOR_H, DOOR_H + c)]
        for k, (a, b, z0, z1) in enumerate(pieces):
            n = f'casing{wall}.{k}'
            if wall == 1:   box(n, a, b, h - cd, h, z0, z1, mats['dark'], 0.003)
            elif wall == 3: box(n, a, b, -h, -h + cd, z0, z1, mats['dark'], 0.003)
            elif wall == 0: box(n, -h, -h + cd, a, b, z0, z1, mats['dark'], 0.003)
            else:           box(n, h - cd, h, a, b, z0, z1, mats['dark'], 0.003)
        # the reveal (inside of the opening) gets a stone threshold on the floor
        if wall in (1, 3):
            y0, y1 = (h, h + T) if wall == 1 else (-h - T, -h)
            box(f'threshold{wall}', -d, d, y0, y1, -0.01, 0.006, mats['stone'], 0.002)
        else:
            x0, x1 = (h, h + T) if wall == 2 else (-h - T, -h)
            box(f'threshold{wall}', x0, x1, -d, d, -0.01, 0.006, mats['stone'], 0.002)


def build_floor(S, mat, seed=7):
    """herringbone parquet as real planks (0.09 x 0.45 m), chevrons running across the room (45°)"""
    rnd = random.Random(seed)
    W, n = PLANK_W, PLANK_N
    Lp = n * W
    gap = 0.0012
    reach = S / 2 + WALL_T  # run under the walls into the doorways
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    pl = bm.faces.layers.float.new('plank')
    c, s = math.cos(math.pi / 4), math.sin(math.pi / 4)
    rot = lambda x, y: (x * c - y * s, x * s + y * c)
    # staircase strip: H_k = [k, k+n] x [k, k+1], V_k = [k+n, k+n+1] x [k+1-n, k+1] (units of W);
    # strips repeat by (n, -n)
    R = int(reach * 2 / W) + 2 * n
    for j in range(-R // n - 2, R // n + 3):
        for k in range(-R, R):
            ox, oy = j * n, -j * n
            for (x0, y0, w, hh, along_x) in ((k + ox, k + oy, n, 1, True), (k + n + ox, k + 1 - n + oy, 1, n, False)):
                corners = [rot((x0 + dx) * W, (y0 + dy) * W) for dx, dy in ((0, 0), (w, 0), (w, hh), (0, hh))]
                if any(abs(px) > reach + 0.05 or abs(py) > reach + 0.05 for px, py in corners):
                    if all(abs(px) > reach or abs(py) > reach for px, py in corners):
                        continue
                cx = sum(p[0] for p in corners) / 4; cy = sum(p[1] for p in corners) / 4
                if abs(cx) > reach + Lp or abs(cy) > reach + Lp:
                    continue
                # shrink by the joint gap
                shr = []
                for px, py in corners:
                    vx, vy = px - cx, py - cy
                    ln = math.hypot(vx, vy)
                    shr.append((px - vx / ln * gap, py - vy / ln * gap))
                vb = [bm.verts.new((px, py, 0.0)) for px, py in shr]
                f = bm.faces.new(vb)
                r = rnd.random()
                f[pl] = r
                # UV: u along the plank, v across, in metres (+ random offset via the 'plank' attribute)
                for li, loop in enumerate(f.loops):
                    dx, dy = ((0, 0), (w, 0), (w, hh), (0, hh))[li]
                    u, v = (dx * W, dy * W) if along_x else (dy * W, dx * W)
                    loop[uvl].uv = (u, v)
    ob = add_obj('floor', bm, mat)
    sol = ob.modifiers.new('thick', 'SOLIDIFY'); sol.thickness = 0.008; sol.offset = -1
    bev = ob.modifiers.new('bevel', 'BEVEL'); bev.width = 0.0012; bev.segments = 1; bev.limit_method = 'ANGLE'
    # clip to the room plus door reveals with a boolean
    clip = box('floor_clip', -reach, reach, -reach, reach, -1, 1, None)
    boo = ob.modifiers.new('clip', 'BOOLEAN'); boo.operation = 'INTERSECT'; boo.object = clip; boo.solver = 'EXACT'
    clip.hide_render = True; clip.hide_viewport = True
    # a dark subfloor shows in the joints
    box('subfloor', -reach - 1, reach + 1, -reach - 1, reach + 1, -0.02, -0.006, mat_simple('Subfloor', hex_lin('#1a120c'), 0.9))
    return ob


def build_ceiling(S, mats):
    h = S / 2 + WALL_T
    box('ceiling', -h, h, -h, h, ROOM_H, ROOM_H + 0.1, mats['ceiling'])


def build_neighbours(S, doors, mats, energy):
    """plain lit rooms behind each doorway, so the openings don't look into black"""
    P = S + 2 * WALL_T
    h = S / 2
    for wall in doors:
        dx, dy = {0: (-P, 0), 1: (0, P), 2: (P, 0), 3: (0, -P)}[wall]
        box(f'nfloor{wall}', dx - h, dx + h, dy - h, dy + h, -0.02, 0.0, mats['floor'])
        box(f'nceil{wall}', dx - h, dx + h, dy - h, dy + h, ROOM_H, ROOM_H + 0.1, mats['ceiling'])
        for (x0, x1, y0, y1) in ((dx - h - WALL_T, dx - h, dy - h, dy + h), (dx + h, dx + h + WALL_T, dy - h, dy + h),
                                 (dx - h, dx + h, dy - h - WALL_T, dy - h), (dx - h, dx + h, dy + h, dy + h + WALL_T)):
            # skip the neighbour's wall that faces this room: ours stands there, with the doorway
            if abs((x0 + x1) / 2) < h + 2 * WALL_T and abs((y0 + y1) / 2) < h + 2 * WALL_T:
                continue
            box(f'nwall{wall}', x0, x1, y0, y1, 0, ROOM_H, mats['wall'])
        fill = bpy.data.lights.new(f'nfill{wall}', 'AREA'); fill.shape = 'SQUARE'; fill.size = S * 0.8
        fill.energy = energy; fill.use_temperature = True; fill.temperature = 3800
        lo = bpy.data.objects.new(f'nfill{wall}', fill); lo.location = (dx, dy, ROOM_H - 0.05)
        lo.visible_camera = False
        bpy.context.scene.collection.objects.link(lo)


# ---------- frames and works ----------
FRAMES = {
    'gilded-classic': ([(0.06, 0.05, 0.012, 'gold'), (0.016, 0.036, 0.005, 'goldDeep')], 0),
    'gilded-ornate': ([(0.03, 0.06, 0.01, 'gold'), (0.06, 0.052, 0.008, 'gold'), (0.018, 0.04, 0.005, 'goldDeep')], 0),
    'oak-thin': ([(0.022, 0.038, 0.002, 'oak')], 0),
    'oak-wide': ([(0.055, 0.04, 0.004, 'darkOak'), (0.012, 0.03, 0.002, 'oak')], 0),
    'black-thin': ([(0.018, 0.035, 0.0015, 'black')], 0),
    'white-gallery': ([(0.024, 0.04, 0.002, 'white')], 0.07),
    'none': ([], 0),
}


def build_work(i, wk, media_dir, mats):
    rings, mat_w = FRAMES.get(wk['frame'], FRAMES['gilded-classic'])
    if wk.get('matCm') is not None:
        mat_w = wk['matCm'] / 100
    iw, ih = wk['sizeCm']['w'] / 100, wk['sizeCm']['h'] / 100
    standoff = 0.012
    parent = bpy.data.objects.new(f'work{i}', None)
    bpy.context.scene.collection.objects.link(parent)
    w, h = iw + 2 * mat_w + 2 * sum(r[0] for r in rings), ih + 2 * mat_w + 2 * sum(r[0] for r in rings)
    for k, (rw, rd, rb, rm) in enumerate(rings):
        ob = ring(f'work{i}.ring{k}', w, h, w - 2 * rw, h - 2 * rw, rd, mats[rm], rb)
        ob.location.y = -standoff
        ob.parent = parent
        w -= 2 * rw; h -= 2 * rw
    recess = min(r[1] for r in rings) * 0.55 if rings else 0.022
    ow, oh = iw + 2 * mat_w, ih + 2 * mat_w
    back = box(f'work{i}.back', -ow / 2, ow / 2, -standoff - recess, -standoff, -oh / 2, oh / 2,
               mats['canvasSide'] if not rings else (mats['mat'] if mat_w else mats['back']))
    back.parent = parent
    if mat_w:
        m = ring(f'work{i}.mat', ow, oh, iw, ih, 0.003, mats['mat'], 0.0012)
        m.location.y = -standoff - recess
        m.parent = parent
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    vs = [bm.verts.new((sx * iw / 2, 0, sz * ih / 2)) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    f = bm.faces.new(vs)
    for loop, uv in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uvl].uv = uv
    pic = add_obj(f'work{i}.picture', bm, mat_image(os.path.join(media_dir, wk['image'].lstrip('/')), f'Picture{i}'))
    pic.location.y = -standoff - recess - 0.0006
    pic.parent = parent
    place_on_wall(parent, to_b(wk['center']), to_b(wk['normal']))
    # the museum label, a plain card for now
    lab = box(f'label{i}', -wk['labelW'] / 2, wk['labelW'] / 2, -0.004, 0, -wk['labelH'] / 2, wk['labelH'] / 2, mats['label'], 0.0008)
    place_on_wall(lab, to_b(wk['label']), to_b(wk['normal']))


def track_and_spots(S, works, mats, spot_k=3500, spot_power=60):
    """a track 1.7 m out from each wall that has works, with one can per work aimed at it"""
    h = S / 2
    walls_with_works = {}
    for wk in works:
        nb = to_b(wk['normal'])
        walls_with_works.setdefault((round(nb.x), round(nb.y)), []).append(wk)
    for (nx, ny) in walls_with_works:
        # the track runs parallel to the wall, TRACK_OFF in from it
        L = S - 2 * CORNER + 0.6
        z0, z1 = ROOM_H - 0.045, ROOM_H
        if nx == 0:
            y = -ny * (h - TRACK_OFF)
            box(f'track{nx}{ny}', -L / 2, L / 2, y - 0.0175, y + 0.0175, z0, z1, mats['track'], 0.002)
        else:
            x = -nx * (h - TRACK_OFF)
            box(f'track{nx}{ny}', x - 0.0175, x + 0.0175, -L / 2, L / 2, z0, z1, mats['track'], 0.002)
    for i, wk in enumerate(works):
        c, nb = to_b(wk['center']), to_b(wk['normal'])
        p = c + nb * TRACK_OFF
        p.z = ROOM_H - 0.045
        aim = (c - (p - Vector((0, 0, 0.17)))).normalized()
        # can: a short cylinder on a stem
        bpy.ops.mesh.primitive_cylinder_add(radius=0.008, depth=0.13, location=(p.x, p.y, p.z - 0.065))
        bpy.context.object.data.materials.append(mats['track'])
        bpy.ops.mesh.primitive_cylinder_add(radius=0.055, depth=0.2, location=(p.x, p.y, p.z - 0.17))
        can = bpy.context.object
        can.data.materials.append(mats['can'])
        can.rotation_euler = aim.to_track_quat('Z', 'Y').to_euler()
        bpy.ops.object.shade_smooth()
        # the lens and the light itself sit at the front of the can
        front = can.location + aim * 0.102
        bpy.ops.mesh.primitive_circle_add(radius=0.045, fill_type='NGON', location=front)
        lens = bpy.context.object
        lens.rotation_euler = aim.to_track_quat('Z', 'Y').to_euler()
        lens.data.materials.append(mats['lens'])
        ld = bpy.data.lights.new(f'spot{i}', 'SPOT')
        ld.energy = spot_power
        ld.use_temperature = True
        ld.temperature = spot_k
        size = max(wk['outerW'], wk['outerH'])
        dist = (c - front).length
        # the beam takes in the frame with a soft margin, like a framing projector set wide
        ld.spot_size = 2 * math.atan((size / 2 + 0.55) / dist)
        ld.spot_blend = 0.55
        ld.shadow_soft_size = 0.03
        lo = bpy.data.objects.new(f'spot{i}', ld)
        lo.location = front + aim * 0.01
        lo.rotation_euler = (-aim).to_track_quat('Z', 'Y').to_euler()
        lo.rotation_euler = aim.to_track_quat('-Z', 'Y').to_euler()
        bpy.context.scene.collection.objects.link(lo)


def ceiling_fill(S, energy, kelvin=3800):
    """soft general light: a large area light just under the plain ceiling, invisible to the camera.
    In the baked version (A5) this becomes the ceiling's own indirect glow."""
    ld = bpy.data.lights.new('fill', 'AREA'); ld.shape = 'SQUARE'; ld.size = S * 0.75
    ld.energy = energy; ld.use_temperature = True; ld.temperature = kelvin
    lo = bpy.data.objects.new('fill', ld); lo.location = (0, 0, ROOM_H - 0.08)
    lo.visible_camera = False; lo.visible_glossy = False
    bpy.context.scene.collection.objects.link(lo)


def camera(name, cam, aspect):
    cd = bpy.data.cameras.new(name)
    cd.sensor_fit = 'VERTICAL'
    cd.angle_y = math.radians(cam['vfov'])
    cd.clip_start = 0.05
    co = bpy.data.objects.new(name, cd)
    pos, look = to_b(cam['pos']), to_b(cam['look'])
    co.location = pos
    co.rotation_euler = (look - pos).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(co)
    return co


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser()
    ap.add_argument('--layout', required=True)
    ap.add_argument('--media', default='public')
    ap.add_argument('--out', default='renders')
    ap.add_argument('--samples', type=int, default=128)
    ap.add_argument('--views', default='')
    ap.add_argument('--width', type=int, default=1280)
    ap.add_argument('--fill', type=float, default=500)
    ap.add_argument('--spot', type=float, default=260)
    ap.add_argument('--wb', type=float, default=3300)
    ap.add_argument('--tint', type=float, default=-10)
    ap.add_argument('--exposure', type=float, default=0.2)
    ap.add_argument('--blend', default='')
    a = ap.parse_args(argv)

    lay = json.load(open(a.layout))
    S = lay['S']
    doors = sorted({3, lay['exitWall']}) if lay['exitWall'] is not None else [3]

    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene

    mats = {
        'wall': mat_plaster(ROOM_WALL),
        'ceiling': mat_simple('Ceiling', hex_lin('#f1ece4'), 0.95),
        'dark': mat_simple('Skirting', hex_lin('#2b2521'), 0.45),
        'stone': mat_simple('Stone', hex_lin('#bdb6aa'), 0.35),
        'floor': mat_wood('Parquet', ['#5e4433', '#6d4f3a', '#7a5a41', '#6a4c38', '#563d2d'], rough=0.38, coat=0.4),
        'gold': mat_simple('Gold', hex_lin('#d9b16a'), 0.3, metal=1),
        'goldDeep': mat_simple('GoldDeep', hex_lin('#a8803c'), 0.42, metal=1),
        'oak': mat_wood('Oak', ['#b98d5c', '#c49866', '#ad8253'], rough=0.55, coat=0.1, grain_scale=(6, 60, 1)),
        'darkOak': mat_wood('DarkOak', ['#6e4a2c', '#7d5633', '#62412a'], rough=0.5, coat=0.15, grain_scale=(6, 60, 1)),
        'black': mat_simple('Black', hex_lin('#141312'), 0.45),
        'white': mat_simple('White', hex_lin('#f2f0eb'), 0.55),
        'mat': mat_simple('Mat', hex_lin('#f5f2ea'), 0.95),
        'canvasSide': mat_simple('CanvasSide', hex_lin('#e9e3d6'), 0.95),
        'back': mat_simple('Back', hex_lin('#2a2520'), 1),
        'label': mat_simple('Label', hex_lin('#f4f1ea'), 0.7),
        'track': mat_simple('Track', hex_lin('#1d1b19'), 0.4, metal=0.4),
        'can': mat_simple('Can', hex_lin('#e9e6e0'), 0.35, metal=0.2),
        'lens': mat_emit('Lens', (1, 0.93, 0.82, 1), 40),
    }
    build_walls(S, doors, mats)
    build_floor(S, mats['floor'])
    build_ceiling(S, mats)
    build_neighbours(S, doors, mats, a.fill)
    for i, wk in enumerate(lay['works']):
        build_work(i, wk, a.media, mats)
    track_and_spots(S, lay['works'], mats, spot_power=a.spot)
    ceiling_fill(S, a.fill)

    # world: a dim neutral grey, nothing seen through it
    sc.world = bpy.data.worlds.new('World')
    sc.world.use_nodes = True
    sc.world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.02, 0.02, 0.02, 1)

    # render settings: Cycles, colour-true view transform
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = a.samples
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 8
    sc.cycles.diffuse_bounces = 5
    sc.cycles.glossy_bounces = 4
    sc.cycles.caustics_reflective = False
    sc.cycles.caustics_refractive = False
    sc.cycles.light_sampling_threshold = 0.01
    sc.render.resolution_x = a.width
    sc.render.resolution_y = round(a.width / lay.get('aspect', 1.6))
    sc.render.image_settings.file_format = 'PNG'
    vs = sc.view_settings
    vs.view_transform = 'Khronos PBR Neutral'
    vs.look = 'None'
    vs.exposure = a.exposure
    # white balance like a camera set for the room's light: the warm spots read as white light on the
    # paintings, so their colours stay true, while the wall keeps a slight warmth
    vs.use_white_balance = a.wb > 0
    vs.white_balance_temperature = a.wb
    vs.white_balance_tint = a.tint

    cams = {k: camera(f'cam_{k}', v, lay.get('aspect', 1.6)) for k, v in lay['cams'].items()}
    if a.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(a.blend))
    os.makedirs(a.out, exist_ok=True)
    for name in (a.views.split(',') if a.views else cams):
        sc.camera = cams[name]
        sc.render.filepath = os.path.abspath(os.path.join(a.out, f'{name}.png'))
        bpy.ops.render.render(write_still=True)
        print('rendered', sc.render.filepath, flush=True)


if __name__ == '__main__':
    main()
