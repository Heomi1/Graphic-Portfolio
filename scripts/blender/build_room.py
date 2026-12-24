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
from mathutils import Matrix, Vector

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


# ---------- scanned (CC0) texture sets ----------
# A texture set is a folder holding a colour map and, optionally, normal (OpenGL), roughness, AO,
# displacement or a packed ARM (AO, roughness, metal) map, as Poly Haven and ambientCG ship them.
TEX_KEYS = {
    'color': ('_diff', '_albedo', '_basecolor', '_color', '_col'),
    'normal': ('_nor_gl', '_normalgl', '_normal_gl', '_nrm', '_normal'),
    'rough': ('_rough', '_roughness'),
    'ao': ('_ao', '_ambientocclusion'),
    'arm': ('_arm',),
}


def find_maps(folder):
    maps = {}
    if not folder or not os.path.isdir(folder):
        return maps
    files = sorted(os.listdir(folder))
    for key, tags in TEX_KEYS.items():
        for f in files:
            low = f.lower()
            if any(t in low for t in tags) and low.rsplit('.', 1)[-1] in ('jpg', 'jpeg', 'png', 'exr', 'webp', 'tif', 'tiff'):
                if key == 'normal' and '_dx' in low:
                    continue  # DirectX normals: green flipped
                maps[key] = os.path.join(folder, f)
                break
    return maps


def mean_luminance(img):
    import numpy as np
    px = np.empty(len(img.pixels), dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)[::7, :3]
    if img.colorspace_settings.name == 'sRGB':  # Image.pixels holds the stored (encoded) values
        px = np.where(px <= 0.04045, px / 12.92, ((px + 0.055) / 1.055) ** 2.4)
    return float((px @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)).mean())


def mat_scanned(name, maps, size_m, mapping='box', tint=None, plank=False, rough_scale=1.0, coat=0.0, normal_strength=1.0, rotate=False, finish=None, coat_rough=0.1):
    """a PBR material from a scanned texture set.
    mapping: 'box' projects in object space (walls, stone); 'uv' uses the mesh's UVs in metres (planks).
    tint: keep the scan's light and dark but set its average colour (so the wall colour stays ROOM_WALL).
    plank: offset the texture and vary the tone per plank (face attribute 'plank')."""
    m, nt, bsdf = node_mat(name)
    N, L = nt.nodes, nt.links
    vec = N.new('ShaderNodeVectorMath'); vec.operation = 'SCALE'; vec.inputs['Scale'].default_value = 1 / size_m
    if mapping == 'uv':
        uv = N.new('ShaderNodeUVMap')
        src = uv.outputs['UV']
        if plank:
            attr = N.new('ShaderNodeAttribute'); attr.attribute_type = 'GEOMETRY'; attr.attribute_name = 'plank'
            off = N.new('ShaderNodeCombineXYZ')
            for axis, k in (('X', 37.0), ('Y', 11.0)):
                mm = N.new('ShaderNodeMath'); mm.operation = 'MULTIPLY'; mm.inputs[1].default_value = k
                L.new(attr.outputs['Fac'], mm.inputs[0]); L.new(mm.outputs[0], off.inputs[axis])
            add = N.new('ShaderNodeVectorMath'); add.operation = 'ADD'
            sc = N.new('ShaderNodeVectorMath'); sc.operation = 'SCALE'; sc.inputs['Scale'].default_value = 1 / size_m
            L.new(src, sc.inputs[0]); L.new(sc.outputs['Vector'], add.inputs[0]); L.new(off.outputs['Vector'], add.inputs[1])
            coords = add.outputs['Vector']
            if rotate:  # the scan's grain runs along its height: turn it to run along the plank
                rot = N.new('ShaderNodeVectorRotate'); rot.rotation_type = 'Z_AXIS'; rot.inputs['Angle'].default_value = math.pi / 2
                L.new(coords, rot.inputs['Vector']); coords = rot.outputs['Vector']
        else:
            L.new(src, vec.inputs[0]); coords = vec.outputs['Vector']
    else:
        tc = N.new('ShaderNodeTexCoord')
        L.new(tc.outputs['Object'], vec.inputs[0]); coords = vec.outputs['Vector']

    def tex(path, non_color):
        t = N.new('ShaderNodeTexImage')
        t.image = bpy.data.images.load(path, check_existing=True)
        t.image.colorspace_settings.name = 'Non-Color' if non_color else 'sRGB'
        if mapping == 'box':
            t.projection = 'BOX'; t.projection_blend = 0.2
        L.new(coords, t.inputs['Vector'])
        return t

    col = tex(maps['color'], False)
    color_out = col.outputs['Color']
    if tint is not None:
        # scan's luminance around its mean, times the wanted colour
        bw = N.new('ShaderNodeRGBToBW'); L.new(color_out, bw.inputs['Color'])
        k = N.new('ShaderNodeMath'); k.operation = 'MULTIPLY'; k.inputs[1].default_value = 1 / max(mean_luminance(col.image), 1e-3)
        L.new(bw.outputs['Val'], k.inputs[0])
        mix = N.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1
        mix.inputs['A'].default_value = tint
        cmb = N.new('ShaderNodeCombineColor')
        for c in ('Red', 'Green', 'Blue'):
            L.new(k.outputs[0], cmb.inputs[c])
        L.new(cmb.outputs['Color'], mix.inputs['B'])
        color_out = mix.outputs['Result']
    if finish is not None:
        # a finish (oil, lacquer) deepens and warms raw wood: multiply by a linear colour
        fm = N.new('ShaderNodeMix'); fm.data_type = 'RGBA'; fm.blend_type = 'MULTIPLY'; fm.inputs['Factor'].default_value = 1
        fm.inputs['B'].default_value = finish
        L.new(color_out, fm.inputs['A']); color_out = fm.outputs['Result']
    if plank:
        attr2 = N.new('ShaderNodeAttribute'); attr2.attribute_type = 'GEOMETRY'; attr2.attribute_name = 'plank'
        val = N.new('ShaderNodeMapRange'); val.inputs['To Min'].default_value = 0.82; val.inputs['To Max'].default_value = 1.12
        L.new(attr2.outputs['Fac'], val.inputs['Value'])
        hsv = N.new('ShaderNodeHueSaturation'); L.new(color_out, hsv.inputs['Color'])
        L.new(val.outputs['Result'], hsv.inputs['Value'])
        color_out = hsv.outputs['Color']
    if 'ao' in maps:
        ao = tex(maps['ao'], True)
        mul = N.new('ShaderNodeMix'); mul.data_type = 'RGBA'; mul.blend_type = 'MULTIPLY'; mul.inputs['Factor'].default_value = 0.6
        L.new(color_out, mul.inputs['A']); L.new(ao.outputs['Color'], mul.inputs['B'])
        color_out = mul.outputs['Result']
    L.new(color_out, bsdf.inputs['Base Color'])

    rough_src = None
    if 'rough' in maps:
        rough_src = tex(maps['rough'], True).outputs['Color']
    elif 'arm' in maps:
        sep = N.new('ShaderNodeSeparateColor'); L.new(tex(maps['arm'], True).outputs['Color'], sep.inputs['Color'])
        rough_src = sep.outputs['Green']
    if rough_src is not None:
        rs = N.new('ShaderNodeMath'); rs.operation = 'MULTIPLY'; rs.inputs[1].default_value = rough_scale; rs.use_clamp = True
        L.new(rough_src, rs.inputs[0]); L.new(rs.outputs[0], bsdf.inputs['Roughness'])
    if 'normal' in maps:
        nm = N.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = normal_strength
        L.new(tex(maps['normal'], True).outputs['Color'], nm.inputs['Color'])
        L.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    if coat:
        bsdf.inputs['Coat Weight'].default_value = coat
        bsdf.inputs['Coat Roughness'].default_value = coat_rough
    return m


def mat_gilding(name, color_hex, rough=0.3):
    """water gilding: gold leaf with uneven shine and slight wear, darker where dust settles in the
    hollows (ambient occlusion), and a hint of the red bole showing through on the worn high points"""
    m, nt, bsdf = node_mat(name)
    N, L = nt.nodes, nt.links
    tc = N.new('ShaderNodeTexCoord')
    nz = N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 35; nz.inputs['Detail'].default_value = 3
    L.new(tc.outputs['Object'], nz.inputs['Vector'])
    wear = N.new('ShaderNodeTexNoise'); wear.inputs['Scale'].default_value = 25; wear.inputs['Detail'].default_value = 4
    L.new(tc.outputs['Object'], wear.inputs['Vector'])
    gold = hex_lin(color_hex)
    ramp = N.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = tuple(c * 0.92 for c in gold[:3]) + (1,)
    ramp.color_ramp.elements[1].color = tuple(min(1, c * 1.04) for c in gold[:3]) + (1,)
    L.new(nz.outputs['Fac'], ramp.inputs['Fac'])
    # bole: a little red-brown where the leaf is worn
    wr = N.new('ShaderNodeMapRange'); wr.inputs['From Min'].default_value = 0.62; wr.inputs['From Max'].default_value = 0.72
    wr.inputs['To Max'].default_value = 0.25
    L.new(wear.outputs['Fac'], wr.inputs['Value'])
    bole = N.new('ShaderNodeMix'); bole.data_type = 'RGBA'
    L.new(wr.outputs['Result'], bole.inputs['Factor']); L.new(ramp.outputs['Color'], bole.inputs['A'])
    bole.inputs['B'].default_value = hex_lin('#6b2e1c')
    # dust in the hollows
    ao = N.new('ShaderNodeAmbientOcclusion'); ao.inputs['Distance'].default_value = 0.01; ao.samples = 8
    dirt = N.new('ShaderNodeMix'); dirt.data_type = 'RGBA'; dirt.blend_type = 'MULTIPLY'
    L.new(bole.outputs['Result'], dirt.inputs['A'])
    aor = N.new('ShaderNodeMapRange'); aor.inputs['To Min'].default_value = 0.45; aor.inputs['To Max'].default_value = 1.0
    L.new(ao.outputs['AO'], aor.inputs['Value'])
    cmb = N.new('ShaderNodeCombineColor')
    for c in ('Red', 'Green', 'Blue'):
        L.new(aor.outputs['Result'], cmb.inputs[c])
    L.new(cmb.outputs['Color'], dirt.inputs['B']); dirt.inputs['Factor'].default_value = 1
    L.new(dirt.outputs['Result'], bsdf.inputs['Base Color'])
    # metal where gilded, not where the bole shows
    mt = N.new('ShaderNodeMath'); mt.operation = 'SUBTRACT'; mt.inputs[0].default_value = 1.0
    L.new(wr.outputs['Result'], mt.inputs[1]); L.new(mt.outputs[0], bsdf.inputs['Metallic'])
    rr = N.new('ShaderNodeMapRange'); rr.inputs['To Min'].default_value = rough * 0.85; rr.inputs['To Max'].default_value = rough * 1.2
    L.new(nz.outputs['Fac'], rr.inputs['Value']); L.new(rr.outputs['Result'], bsdf.inputs['Roughness'])
    bump = N.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = 0.015; bump.inputs['Distance'].default_value = 0.0002
    L.new(nz.outputs['Fac'], bump.inputs['Height']); L.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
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
OPPOSITE = {0: 2, 1: 3, 2: 0, 3: 1}
# inward normal of each wall's inner face (Blender axes: north = +y)
INWARD = {0: Vector((1, 0, 0)), 1: Vector((0, -1, 0)), 2: Vector((-1, 0, 0)), 3: Vector((0, 1, 0))}


def arc(cx, cz, r, a0, a1, n=6):
    """points on a circular arc, angles in degrees (0 = +offset, 90 = +height)"""
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cz + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


# moulding profiles: (offset out from the wall, height), from the wall at the bottom round to the wall at the top
SKIRTING = ([(0, 0), (0.02, 0)] + arc(0.008, 0.13, 0.012, 0, 90, 5)[0:]
            + [(0.006, 0.146)] + arc(0.006, 0.163, 0.007, -90, 90, 6) + [(0.004, 0.176), (0.004, 0.182), (0, 0.182)])
CORNICE = ([(0, -0.27), (0.012, -0.27)] + arc(0.012, -0.258, 0.008, -90, 90, 6)
           + [(0.02, -0.24), (0.024, -0.236), (0.024, -0.215)] + arc(0.17, -0.215, 0.146, 180, 90, 10)
           + [(0.182, -0.069), (0.182, -0.052)] + arc(0.182, -0.044, 0.008, -90, 90, 5)
           + [(0.205, -0.036), (0.205, -0.018), (0.22, -0.014), (0.22, 0), (0, 0)])
PICTURE_RAIL = ([(0, 0), (0.01, 0)] + arc(0.01, 0.012, 0.012, -90, 0, 4) + [(0.022, 0.026)]
                + arc(0.014, 0.026, 0.008, 0, 90, 4) + [(0.006, 0.038), (0, 0.04)])
# architrave: (distance out from the opening's edge, depth off the wall)
ARCHITRAVE = ([(0, 0)] + arc(0.012, 0.022, 0.012, 180, 90, 5)
              + [(0.024, 0.034), (0.028, 0.03), (0.09, 0.026)] + arc(0.1, 0.026, 0.01, 180, 0, 6)
              + [(0.122, 0.022), (0.13, 0.016), (0.14, 0.012), (0.14, 0)])
ARCH_W = 0.14
PICTURE_RAIL_Z = 3.5


def sweep(name, path, profile, to3d, closed, mat):
    """sweep a 2D profile [(offset, height)] along a 2D polyline, offsetting to the path's left with mitred corners.
    to3d(a, b, height) maps a point of the path plane plus the profile's height to Blender space."""
    n = len(path)
    P = [Vector((p[0], p[1])) for p in path]
    segs = n if closed else n - 1
    nl = []
    for i in range(segs):
        d = (P[(i + 1) % n] - P[i]).normalized()
        nl.append(Vector((-d.y, d.x)))
    bm = bmesh.new()
    rings = []
    for i in range(n):
        if closed or 0 < i < n - 1:
            a, b = nl[(i - 1) % segs], nl[i % segs]
            m = (a + b).normalized()
            k = 1 / max(m.dot(a), 0.2)
        else:
            m, k = (nl[0], 1) if i == 0 else (nl[-1], 1)
        rings.append([bm.verts.new(to3d(*(P[i] + m * k * o), hgt)) for o, hgt in profile])
    for i in range(segs):
        r0, r1 = rings[i], rings[(i + 1) % n]
        for j in range(len(profile) - 1):
            bm.faces.new((r0[j], r0[j + 1], r1[j + 1], r1[j]))
    if not closed:
        bm.faces.new(rings[0])
        bm.faces.new(list(reversed(rings[-1])))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = add_obj(name, bm, mat)
    for f in ob.data.polygons:
        f.use_smooth = True
    ob.data.set_sharp_from_angle(angle=math.radians(35))
    return ob


def loop_runs(h, doors, gap_half):
    """the room's inner outline, anticlockwise from the south-west corner, cut where doorways are.
    Returns (closed, [polylines])."""
    C = [Vector((-h, -h)), Vector((h, -h)), Vector((h, h)), Vector((-h, h))]
    segs = [(C[i], C[(i + 1) % 4], (3, 2, 1, 0)[i]) for i in range(4)]
    with_door = [i for i, sg in enumerate(segs) if sg[2] in doors]
    if not with_door:
        return True, [C]
    runs, cur = [], None
    first = with_door[0]
    for k in range(5):
        p0, p1, w = segs[(first + k) % 4]
        mid, d = (p0 + p1) / 2, (p1 - p0).normalized()
        if k == 0:
            cur = [mid + d * gap_half, p1]
        elif k == 4:
            cur.append(mid - d * gap_half)
            runs.append(cur)
        elif w in doors:
            cur.append(mid - d * gap_half)
            runs.append(cur)
            cur = [mid + d * gap_half, p1]
        else:
            cur.append(p1)
    return False, runs


def wall_boxes(tag, ox, oy, h, doors, skip, mats):
    """four walls, thickness outward, with a doorway in the middle of each wall in `doors`.
    A wall with a doorway is two walls thick (rooms stand back to back), so its reveal is deep.
    Wall ids as on the site: 0 west, 1 north, 2 east, 3 south."""
    H = ROOM_H + 0.05
    for wall in range(4):
        if wall in skip:
            continue
        T = 2 * WALL_T if wall in doors else WALL_T
        if wall in doors:
            d = DOOR_W / 2
            runs = [(-h - WALL_T, -d, 0, H), (d, h + WALL_T, 0, H), (-d, d, DOOR_H, H)]
        else:
            runs = [(-h - WALL_T, h + WALL_T, 0, H)]
        for k, (a, b, z0, z1) in enumerate(runs):
            n = f'{tag}wall{wall}.{k}'
            if wall == 1:   box(n, ox + a, ox + b, oy + h, oy + h + T, z0, z1, mats['wall'])
            elif wall == 3: box(n, ox + a, ox + b, oy - h - T, oy - h, z0, z1, mats['wall'])
            elif wall == 0: box(n, ox - h - T, ox - h, oy + a, oy + b, z0, z1, mats['wall'])
            else:           box(n, ox + h, ox + h + T, oy + a, oy + b, z0, z1, mats['wall'])


def mouldings(tag, ox, oy, h, doors, mats):
    """skirting (18 cm, profiled), cornice, picture rail, and architraves round the doorways"""
    plan = lambda base: (lambda a, b, hgt: Vector((ox + a, oy + b, base + hgt)))
    closed, runs = loop_runs(h, doors, DOOR_W / 2 + ARCH_W)
    for k, run in enumerate(runs):
        sweep(f'{tag}skirting{k}', run, SKIRTING, plan(0.0), closed, mats['dark'])
    C = [(-h, -h), (h, -h), (h, h), (-h, h)]
    sweep(f'{tag}cornice', C, CORNICE, plan(ROOM_H), True, mats['cornice'])
    sweep(f'{tag}picture_rail', C, PICTURE_RAIL, plan(PICTURE_RAIL_Z), True, mats['cornice'])
    up = Vector((0, 0, 1))
    for wall in doors:
        n = INWARD[wall]
        t = (-n).cross(up)  # to the right, for someone facing the wall from inside
        base = Vector((ox, oy, 0)) - n * h
        a = DOOR_W / 2
        to3d = lambda u, z, dd, base=base, t=t, n=n: base + t * u + up * z + n * dd
        sweep(f'{tag}architrave{wall}', [(-a, 0), (-a, DOOR_H), (a, DOOR_H), (a, 0)], ARCHITRAVE, to3d, False, mats['dark'])


def thresholds(h, doors, mats):
    """a stone sill through each doorway's full (two-wall) depth"""
    T, d = 2 * WALL_T, DOOR_W / 2
    for wall in doors:
        if wall == 1:   box(f'threshold{wall}', -d, d, h, h + T, -0.01, 0.006, mats['stone'], 0.002)
        elif wall == 3: box(f'threshold{wall}', -d, d, -h - T, -h, -0.01, 0.006, mats['stone'], 0.002)
        elif wall == 2: box(f'threshold{wall}', h, h + T, -d, d, -0.01, 0.006, mats['stone'], 0.002)
        else:           box(f'threshold{wall}', -h - T, -h, -d, d, -0.01, 0.006, mats['stone'], 0.002)


def solid_walls(tag, ox, oy, h, doors, mats):
    """the four walls as one solid, two walls thick (rooms stand back to back), with the doorways cut
    through: no overlapping boxes, so no hidden faces to shadow the joints in a bake"""
    T, H, d = 2 * WALL_T, ROOM_H + 0.05, DOOR_W / 2
    ob = box(f'{tag}wall_solid', ox - h - T, ox + h + T, oy - h - T, oy + h + T, 0, H, mats['wall'])
    cutters = [box(f'{tag}cut_room', ox - h, ox + h, oy - h, oy + h, -1, H + 1, mats['wall'])]
    for wall in doors:
        if wall in (1, 3):
            cutters.append(box(f'{tag}cut_door{wall}', ox - d, ox + d, oy + (1 if wall == 1 else -1) * (h + T / 2) - T, oy + (1 if wall == 1 else -1) * (h + T / 2) + T, -1, DOOR_H, mats['wall']))
        else:
            cutters.append(box(f'{tag}cut_door{wall}', ox + (1 if wall == 2 else -1) * (h + T / 2) - T, ox + (1 if wall == 2 else -1) * (h + T / 2) + T, oy - d, oy + d, -1, DOOR_H, mats['wall']))
    for c in cutters:
        m = ob.modifiers.new(c.name, 'BOOLEAN')
        m.operation = 'DIFFERENCE'; m.object = c; m.solver = 'EXACT'
        c.hide_render = True; c.hide_viewport = True
    return ob


def room_shell(tag, ox, oy, S, doors, mats, skip=()):
    h = S / 2
    if not skip:
        solid_walls(tag, ox, oy, h, doors, mats)
    else:
        wall_boxes(tag, ox, oy, h, doors, skip, mats)
    build_floor(S, mats['floor'], ox, oy, tag)
    box(f'{tag}ceiling', ox - h - WALL_T, ox + h + WALL_T, oy - h - WALL_T, oy + h + WALL_T, ROOM_H, ROOM_H + 0.1, mats['ceiling'])
    mouldings(tag, ox, oy, h, doors, mats)


def build_floor(S, mat, ox=0.0, oy=0.0, tag='', seed=7):
    """herringbone parquet as real planks (0.09 x 0.45 m), chevrons running across the room (45°)"""
    rnd = random.Random(seed + len(tag))
    W, n = PLANK_W, PLANK_N
    Lp = n * W
    gap = 0.0012
    reach = S / 2 + 0.02  # just under the skirting; the doorways get stone sills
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
            jx, jy = j * n, -j * n
            for (x0, y0, w, hh, along_x) in ((k + jx, k + jy, n, 1, True), (k + n + jx, k + 1 - n + jy, 1, n, False)):
                corners = [rot((x0 + dx) * W, (y0 + dy) * W) for dx, dy in ((0, 0), (w, 0), (w, hh), (0, hh))]
                if all(abs(px) > reach or abs(py) > reach for px, py in corners):
                    continue
                cx = sum(p[0] for p in corners) / 4; cy = sum(p[1] for p in corners) / 4
                if abs(cx) > reach + Lp or abs(cy) > reach + Lp:
                    continue
                shr = []
                for px, py in corners:
                    vx, vy = px - cx, py - cy
                    ln = math.hypot(vx, vy)
                    shr.append((ox + px - vx / ln * gap, oy + py - vy / ln * gap))
                f = bm.faces.new([bm.verts.new((px, py, 0.0)) for px, py in shr])
                f[pl] = rnd.random()
                # UV: u along the plank, v across, in metres (+ random offset via the 'plank' attribute)
                for li, loop in enumerate(f.loops):
                    dx, dy = ((0, 0), (w, 0), (w, hh), (0, hh))[li]
                    loop[uvl].uv = (dx * W, dy * W) if along_x else (dy * W, dx * W)
    ob = add_obj(f'{tag}floor', bm, mat)
    sol = ob.modifiers.new('thick', 'SOLIDIFY'); sol.thickness = 0.008; sol.offset = -1
    bev = ob.modifiers.new('bevel', 'BEVEL'); bev.width = 0.0012; bev.segments = 1; bev.limit_method = 'ANGLE'
    clip = box(f'{tag}floor_clip', ox - reach, ox + reach, oy - reach, oy + reach, -1, 1, None)
    boo = ob.modifiers.new('clip', 'BOOLEAN'); boo.operation = 'INTERSECT'; boo.object = clip; boo.solver = 'EXACT'
    clip.hide_render = True; clip.hide_viewport = True
    # a dark subfloor shows in the joints
    box(f'{tag}subfloor', ox - reach, ox + reach, oy - reach, oy + reach, -0.02, -0.006, mat_simple('Subfloor', hex_lin('#1a120c'), 0.9))
    return ob


def build_neighbours(S, doors, mats, energy, ies_dir):
    """the rooms behind each doorway: the same shell and mouldings, empty, softly lit"""
    P = S + 2 * WALL_T
    for wall in doors:
        dx, dy = {0: (-P, 0), 1: (0, P), 2: (P, 0), 3: (0, -P)}[wall]
        facing = OPPOSITE[wall]
        # the wall facing us is ours (two walls thick, with the doorway): skip its box, keep its mouldings
        room_shell(f'n{wall}_', dx, dy, S, [facing], mats, skip=[facing])
        track(f'n{wall}_', dx, dy, S, mats)
        wall_washers(f'n{wall}_', dx, dy, S, mats, energy, ies_dir)


# ---------- frames and works ----------
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'gallery', 'frame-profiles.json')) as _f:
    FRAMES = json.load(_f)  # cross-sections in mm, made by make_frame_profiles.py


def build_work(i, wk, media_dir, mats):
    """a framed picture, its frame swept from the same cross-sections as the site's (frame-profiles.json)"""
    prof = FRAMES.get(wk['frame'], FRAMES['gilded-classic'])
    mount = wk['matCm'] / 100 if wk.get('matCm') is not None else prof['mat'] / 1000
    iw, ih = wk['sizeCm']['w'] / 100, wk['sizeCm']['h'] / 100
    standoff = 0.012
    parent = bpy.data.objects.new(f'work{i}', None)
    bpy.context.scene.collection.objects.link(parent)
    width = max([p[0] for part in prof['parts'] for p in part['pts']] or [0]) / 1000
    w, h = iw + 2 * (mount + width), ih + 2 * (mount + width)
    rect = lambda a, b: [(-a / 2, -b / 2), (a / 2, -b / 2), (a / 2, b / 2), (-a / 2, b / 2)]  # its left is inwards
    for k, part in enumerate(prof['parts']):
        ob = sweep(f'work{i}.part{k}', rect(w, h), [(x / 1000, z / 1000) for x, z in part['pts']],
                   lambda a, b, z: Vector((a, -standoff - z, b)), True, mats[part['mat']])
        ob.parent = parent
    if prof.get('beads'):
        bd = {k: v / 1000 for k, v in prof['beads'].items()}
        bm = bmesh.new()
        for hx, hy, axis in ((w / 2, h / 2, 0), (h / 2, w / 2, 1)):
            run = 2 * (hx - bd['x'])
            n = round(run / bd['pitch'])
            for sgn in (-1, 1):
                for j in range(n):
                    u, v = -run / 2 + (j + 0.5) * run / n, sgn * (hy - bd['x'])
                    a, b = (u, v) if axis == 0 else (v, u)
                    bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=bd['r'],
                                              matrix=Matrix.Translation((a, -standoff - bd['z'], b)))
        add_obj(f'work{i}.beads', bm, mats['gold'], smooth=True).parent = parent
    recess = prof['picture'] / 1000
    ow, oh = iw + 2 * mount, ih + 2 * mount
    back = box(f'work{i}.back', -ow / 2, ow / 2, -standoff - recess, -standoff, -oh / 2, oh / 2,
               mats['canvasSide'] if not prof['parts'] else (mats['mat'] if mount else mats['back']))
    back.parent = parent
    if mount:  # a 3 mm mount board, its window cut at 45 degrees
        m = sweep(f'work{i}.mat', rect(ow, oh), [(0, 0.003), (mount - 0.003, 0.003), (mount, 0)],
                  lambda a, b, z: Vector((a, -standoff - recess - z, b)), True, mats['mat'])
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


LIGHT_K = 3000  # colour temperature of every gallery light, as in most museums


def write_ies(path, core_deg, halo_deg, halo=0.12):
    """a photometric profile (IESNA LM-63) for a framing spot: an even core of `core_deg` half-angle with a
    steep edge, then a faint halo out to about `halo_deg`, like a real spotlight on a wall"""
    angles = [i * 0.5 for i in range(0, 181)]  # 0..90 degrees from the beam axis
    def cd(t):
        core = math.exp(-((t / core_deg) ** 6))
        spill = halo * math.exp(-((t / halo_deg) ** 2))
        return core * (1 - halo) + spill  # peak 1: the light's power sets the level
    lines = ['IESNA:LM-63-2002', '[TEST] gallery framing spot, generated', 'TILT=NONE',
             f'1 -1 1 {len(angles)} 1 1 2 0.09 0.09 0.0', '1.0 1.0 20',
             ' '.join(f'{a:g}' for a in angles), '0', ' '.join(f'{cd(a):.5f}' for a in angles)]
    with open(path, 'w') as f:
        f.write('\n'.join(lines) + '\n')
    return path


def ies_light(name, kind, energy, ies_path, size_deg):
    ld = bpy.data.lights.new(name, kind)
    ld.energy = energy
    ld.use_temperature = True
    ld.temperature = LIGHT_K
    if kind == 'SPOT':
        ld.spot_size = math.radians(min(size_deg, 179))
        ld.spot_blend = 1.0
    ld.use_nodes = True
    nt = ld.node_tree
    ies = nt.nodes.new('ShaderNodeTexIES'); ies.mode = 'EXTERNAL'; ies.filepath = ies_path
    nt.links.new(ies.outputs['Factor'], nt.nodes['Emission'].inputs['Strength'])
    return ld


def fixture(name, p, aim, mats, radius, depth):
    """a track fixture: stem, can, glowing lens; returns the point where its light sits"""
    bpy.ops.mesh.primitive_cylinder_add(radius=0.008, depth=0.13, location=(p.x, p.y, p.z - 0.065))
    bpy.context.object.data.materials.append(mats['track'])
    bpy.context.object.name = name + '.stem'
    bpy.ops.mesh.primitive_cylinder_add(radius=radius, depth=depth, location=(p.x, p.y, p.z - 0.13 - depth * 0.2))
    can = bpy.context.object
    can.name = name
    can.data.materials.append(mats['can'])
    can.rotation_euler = aim.to_track_quat('Z', 'Y').to_euler()
    bpy.ops.object.shade_smooth()
    front = can.location + aim * (depth / 2 + 0.002)
    bpy.ops.mesh.primitive_circle_add(radius=radius * 0.82, fill_type='NGON', location=front)
    lens = bpy.context.object
    lens.name = name + '.lens'
    lens.rotation_euler = aim.to_track_quat('Z', 'Y').to_euler()
    lens.data.materials.append(mats['lens'])
    return front + aim * 0.01


def add_light(ld, at, aim):
    lo = bpy.data.objects.new(ld.name, ld)
    lo.location = at
    lo.rotation_euler = aim.to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(lo)
    return lo


def track(tag, ox, oy, S, mats):
    """a rectangle of track, TRACK_OFF in from every wall"""
    r = S / 2 - TRACK_OFF
    z0, z1 = ROOM_H - 0.045, ROOM_H
    tw = 0.0175
    box(f'{tag}track_s', ox - r - tw, ox + r + tw, oy - r - tw, oy - r + tw, z0, z1, mats['track'], 0.002)
    box(f'{tag}track_n', ox - r - tw, ox + r + tw, oy + r - tw, oy + r + tw, z0, z1, mats['track'], 0.002)
    box(f'{tag}track_w', ox - r - tw, ox - r + tw, oy - r + tw, oy + r - tw, z0, z1, mats['track'], 0.002)
    box(f'{tag}track_e', ox + r - tw, ox + r + tw, oy - r + tw, oy + r - tw, z0, z1, mats['track'], 0.002)


def wall_washers(tag, ox, oy, S, mats, energy, ies_dir):
    """the room's general light: wide, soft wall-washers on the track, every ~2 m, aimed at their wall
    a little above the works, so each wall is evenly washed and the ceiling and floor get the bounce"""
    path = write_ies(os.path.join(ies_dir, 'washer.ies'), 38, 70, halo=0.3)
    h, r = S / 2, S / 2 - TRACK_OFF
    n = max(2, round(2 * r / 2.2))
    for wall, nrm in INWARD.items():
        t = (-nrm).cross(Vector((0, 0, 1)))
        for k in range(n):
            u = -r + (k + 0.5) * 2 * r / n
            p = Vector((ox, oy, ROOM_H - 0.045)) + t * u - nrm * r
            target = Vector((ox, oy, 2.2)) + t * u - nrm * h
            aim = (target - p).normalized()
            at = fixture(f'{tag}washer{wall}.{k}', p, aim, mats, 0.06, 0.13)
            add_light(ies_light(f'{tag}washer{wall}.{k}', 'SPOT', energy, path, 160), at, aim)


def track_and_spots(S, works, mats, spot_power, washer_power, ies_dir):
    """the room's track, its wall-washers, and one framing spot per work"""
    track('', 0, 0, S, mats)
    wall_washers('', 0, 0, S, mats, washer_power, ies_dir)
    framing_spots(works, mats, spot_power, ies_dir)


def framing_spots(works, mats, spot_power, ies_dir, first=0):
    """one framing spot per work (or anything with a center, normal, outerW and outerH)"""
    for i, wk in enumerate(works, first):
        c, nb = to_b(wk['center']), to_b(wk['normal'])
        p = c + nb * TRACK_OFF
        p.z = ROOM_H - 0.045
        aim = (c - (p - Vector((0, 0, 0.17)))).normalized()
        at = fixture(f'spotcan{i}', p, aim, mats, 0.055, 0.2)
        size = max(wk['outerW'], wk['outerH'])
        dist = (c - at).length
        # the beam's even core takes in the frame with a small margin; its halo fades out beyond
        core = math.degrees(math.atan((size / 2 + 0.3) / dist))
        path = write_ies(os.path.join(ies_dir, f'spot{i}.ies'), core, core * 2.0, halo=0.1)
        add_light(ies_light(f'spot{i}', 'SPOT', spot_power, path, core * 5), at, aim)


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
    ap.add_argument('--washer', type=float, default=3100)
    ap.add_argument('--spot', type=float, default=11000)
    ap.add_argument('--wb', type=float, default=2800)
    ap.add_argument('--tint', type=float, default=-10)
    ap.add_argument('--exposure', type=float, default=0.2)
    ap.add_argument('--blend', default='')
    ap.add_argument('--bake', default='', help='bake the shell lighting into this folder instead of rendering')
    ap.add_argument('--bake-size', type=int, default=2048)
    ap.add_argument('--bake-samples', type=int, default=64)
    ap.add_argument('--bake-denoise', default='oidn', choices=['oidn', 'blur', 'none'], help='oidn: Open Image Denoise on the raw bake')
    ap.add_argument('--bake-parts', default='lightmap,floor', help='lightmap, floor (the parquet colour), or both')
    ap.add_argument('--textures', default='', help='folder of scanned texture sets: plaster/, wood/, stone/')
    a = ap.parse_args(argv)

    lay = json.load(open(a.layout))
    S = lay['S']
    doors = lay.get('doors') or (sorted({3, lay['exitWall']}) if lay['exitWall'] is not None else [3])

    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene

    mats = {
        'wall': mat_plaster(ROOM_WALL),
        'ceiling': mat_simple('Ceiling', hex_lin('#f1ece4'), 0.95),
        'cornice': mat_simple('Cornice', hex_lin('#eee8de'), 0.85),
        'dark': mat_simple('Skirting', hex_lin('#2b2521'), 0.45),
        'stone': mat_simple('Stone', hex_lin('#bdb6aa'), 0.35),
        'floor': mat_wood('Parquet', ['#5e4433', '#6d4f3a', '#7a5a41', '#6a4c38', '#563d2d'], rough=0.38, coat=0.4),
        'gold': mat_gilding('Gold', '#f0c583', 0.3),
        'goldDeep': mat_gilding('GoldDeep', '#b08a44', 0.4),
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
        # the floor's average colour, for the plane that stands in for the planks in a bake
        'floor_bake': mat_simple('Floor', hex_lin('#7a5038'), 0.5),
    }
    # scanned materials replace the code-made ones where a texture set is supplied
    tx = lambda sub: find_maps(os.path.join(a.textures, sub)) if a.textures else {}
    if (mp := tx('plaster')).get('color'):
        mats['wall'] = mat_scanned('PlasterScan', mp, 3.0, 'box', tint=hex_lin(ROOM_WALL), rough_scale=1.0, normal_strength=0.6)
    if (mp := tx('wood')).get('color'):
        mats['floor'] = mat_scanned('ParquetScan', mp, 1.83, 'uv', plank=True, rough_scale=0.85, coat=0.22, coat_rough=0.22, rotate=True, finish=(0.55, 0.42, 0.34, 1))
        mats['oak'] = mat_scanned('OakScan', mp, 1.83, 'box', rough_scale=1.0, coat=0.1, finish=(0.85, 0.75, 0.62, 1))
    if (mp := tx('stone')).get('color'):
        mats['stone'] = mat_scanned('StoneScan', mp, 4.5, 'box', rough_scale=0.8)
    ies_dir = os.path.abspath(os.path.join(a.out, '_ies'))
    os.makedirs(ies_dir, exist_ok=True)
    room_shell('', 0.0, 0.0, S, doors, mats)
    thresholds(S / 2, doors, mats)
    build_neighbours(S, doors, mats, a.washer, ies_dir)
    for i, wk in enumerate(lay['works']):
        build_work(i, wk, a.media, mats)
    track_and_spots(S, lay['works'], mats, a.spot, a.washer, ies_dir)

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
    # close-ups for checking the mouldings (three.js axes, like the layout's cameras)
    h = S / 2
    exit_door = {0: (-h, 0), 1: (0, -h), 2: (h, 0), 3: (0, h)}[lay['exitWall']]  # (x, z) in three.js axes
    ex, ez = exit_door
    detail = {
        'detail-door': {'pos': [ex * 0.62 - (1.7 if ez else 0), 1.45, ez * 0.62 + (1.7 if ex else 0)],
                        'look': [ex, 1.5, ez], 'vfov': 50},
        'detail-corner': {'pos': [-h + 2.6, 2.3, -h + 2.6], 'look': [-h, 4.15, -h], 'vfov': 40},
    }
    for k, v in detail.items():
        cams[k] = camera(f'cam_{k}', v, lay.get('aspect', 1.6))
    if a.bake:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from bake_room import bake_shell
        bake_shell(a.bake, S, doors, mats, size=a.bake_size, samples=a.bake_samples, parts=a.bake_parts.split(','), denoise=a.bake_denoise)
        return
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
