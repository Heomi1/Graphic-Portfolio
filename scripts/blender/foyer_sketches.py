"""Sketches of the entrance hall (stage B5): three designs round the real room 1, for the owner to choose from.

    python scripts/blender/foyer_sketches.py --design A --layout scripts/blender/layout-room1.json \
        --textures assets-src/textures --fonts <folder with serif.ttf, italic.ttf, sans.ttf> \
        --portrait <image> --out docs/renders/b5-sketches [--samples 128 --width 1280 --views front,angle]

A classical stone portal, B dark salon, C modern limestone. `front` is the site's own opening view.
The hall's axes are the room's (Blender: x right along the facade, y into room 1, z up).
"""
import argparse
import json
import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_room as br  # noqa: E402

H = 6.0                      # the hall's height
XL, XR = -14.98, 5.98        # its ends, as on the site
DEPTH = 12.0
NAME_X, FACE_X = -6.5, -3.0  # where the site puts the name's left edge and the portrait
HANG = 1.65

ap = argparse.ArgumentParser()
ap.add_argument('--design', required=True, choices='ABC')
ap.add_argument('--layout', required=True)
ap.add_argument('--media', default='public')
ap.add_argument('--textures', required=True)
ap.add_argument('--fonts', default='', help='not needed with --bake, which leaves out the lettering and the portrait')
ap.add_argument('--portrait', default='')
ap.add_argument('--out', required=True)
ap.add_argument('--samples', type=int, default=128)
ap.add_argument('--width', type=int, default=1280)
ap.add_argument('--views', default='front,angle')
ap.add_argument('--bake', default='', help='design C only: bake the hall into this folder (bake_hall.py)')
ap.add_argument('--bake-size', type=int, default=2048)
ap.add_argument('--bake-samples', type=int, default=256)
a = ap.parse_args()

lay = json.load(open(a.layout))
S = lay['S']
XR = S / 2 + br.WALL_T - 0.004   # room 1's corner
XL = 0.004 - (S / 2 + br.WALL_T + 9)  # FACADE_EXT in scene.js
F = -(S / 2 + br.WALL_T) - 0.004  # the facade's face, just proud of the ends of room 1's side walls
D = br.DOOR_W / 2
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
hx, simple, box = br.hex_lin, br.mat_simple, br.box
maps = lambda s: br.find_maps(os.path.join(a.textures, s))


def stone(name, tint, rough=0.6, vein=0.12, scale=1.6):
    """a cut stone made in code (the marble scan shows its own tile joints): soft clouds and fine grain"""
    m, nt, bsdf = br.node_mat(name)
    N, L = nt.nodes, nt.links
    geo = N.new('ShaderNodeNewGeometry')
    info = N.new('ShaderNodeObjectInfo')  # each block is cut from a different place
    off = N.new('ShaderNodeVectorMath'); off.operation = 'MULTIPLY_ADD'
    L.new(info.outputs['Random'], off.inputs[0]); off.inputs[1].default_value = (31, 17, 23)
    L.new(geo.outputs['Position'], off.inputs[2])
    cloud = N.new('ShaderNodeTexNoise')
    for k, v in (('Scale', scale), ('Detail', 9), ('Roughness', 0.62), ('Distortion', 1.4)):
        cloud.inputs[k].default_value = v
    L.new(off.outputs[0], cloud.inputs['Vector'])
    base = hx(tint)
    ramp = N.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[1].position = 0.3, 0.7
    ramp.color_ramp.elements[0].color = tuple(c * (1 - vein) for c in base[:3]) + (1,)
    ramp.color_ramp.elements[1].color = tuple(min(1, c * (1 + vein)) for c in base[:3]) + (1,)
    L.new(cloud.outputs['Fac'], ramp.inputs['Fac'])
    L.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = rough
    return m


plaster = lambda name, tint: br.mat_scanned(name, maps('plaster'), 3.0, 'box', tint=hx(tint), normal_strength=0.6)

mats = {
    'wall': plaster('PlasterScan', br.ROOM_WALL), 'ceiling': simple('Ceiling', hx('#f1ece4'), 0.95),
    'cornice': simple('Cornice', hx('#eee8de'), 0.85), 'dark': simple('Skirting', hx('#2b2521'), 0.45),
    'stone': br.mat_scanned('StoneScan', maps('stone'), 4.5, 'box', rough_scale=0.8),
    'floor': br.mat_scanned('ParquetScan', maps('wood'), 1.83, 'uv', plank=True, rough_scale=0.85, coat=0.22, coat_rough=0.22, rotate=True, finish=(0.55, 0.42, 0.34, 1)),
    'oak': br.mat_scanned('OakScan', maps('wood'), 1.83, 'box', coat=0.1, finish=(0.85, 0.75, 0.62, 1)),
    'gold': br.mat_gilding('Gold', '#f0c583', 0.3), 'goldDeep': br.mat_gilding('GoldDeep', '#b08a44', 0.4),
    'darkOak': simple('DarkOak', hx('#6e4a2c'), 0.5), 'black': simple('Black', hx('#141312'), 0.45),
    'white': simple('White', hx('#f2f0eb'), 0.55), 'mat': simple('Mat', hx('#f5f2ea'), 0.95),
    'canvasSide': simple('CanvasSide', hx('#e9e3d6'), 0.95), 'back': simple('Back', hx('#2a2520'), 1),
    'label': simple('Label', hx('#f4f1ea'), 0.7), 'track': simple('Track', hx('#1d1b19'), 0.4, 0.4),
    'can': simple('Can', hx('#e9e6e0'), 0.35, 0.2), 'lens': br.mat_emit('Lens', (1, 0.93, 0.82, 1), 40),
    'bronze': simple('Bronze', hx('#4a3524'), 0.35, 1.0),
}
ies = os.path.abspath(os.path.join(a.out, '_ies'))
os.makedirs(ies, exist_ok=True)

# ---- room 1 and the room beyond it, exactly as built for the site ----
h = S / 2
br.room_shell('', 0, 0, S, lay['doors'], mats, skip=(3,))
br.thresholds(h, lay['doors'], mats)
br.build_neighbours(S, [d for d in lay['doors'] if d != 3], mats, 3100, ies)
for i, wk in enumerate(lay['works']):
    br.build_work(i, wk, a.media, mats)
br.track_and_spots(S, lay['works'], mats, 11000, 3100, ies)


# ---- the hall ----
def on(u, z, d):
    """a point on the facade: u along it, z up, d out from it"""
    return Vector((u, F - d, z))


def slab(name, u0, u1, z0, z1, d, mat, bevel=0.0, d0=0.0):
    return box(name, u0, u1, F - d, F - d0, z0, z1, mat, bevel)


def parquet():
    """the rooms' herringbone, cut straight along the facade"""
    ob = br.build_floor(21.2, mats['floor'], -4.5, F - 10.58, 'hall_')
    ob.modifiers.remove(ob.modifiers['clip'])
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, F, 0), plane_no=(0, 1, 0), clear_outer=True)
    bm.to_mesh(ob.data)
    bm.free()


def facade(mat):
    for k, (u0, u1, z0) in enumerate([(XL, -D, 0), (D, XR, 0), (-D, D, br.DOOR_H)]):
        box(f'facade{k}', u0, u1, F, F + br.WALL_T, z0, H, mat)


def shell(wall, ceiling):
    box('hall_w', XL - 0.3, XL, F - DEPTH, F + 0.3, 0, H, wall)
    box('hall_e', XR, XR + 0.3, F - DEPTH, F, 0, H, wall)
    box('hall_s', XL - 0.3, XR + 0.3, F - DEPTH - 0.3, F - DEPTH, 0, H, wall)
    box('hall_c', XL - 0.3, XR + 0.3, F - DEPTH - 0.3, F + 0.3, H, H + 0.1, ceiling)


def rail(name, z, profile, mat, gap=None, z_scale=1.0):
    """a moulding along the facade, left of the doorway and right of it"""
    runs = [(XL, XR)] if gap is None else [(XL, -gap), (gap, XR)]
    for k, (u0, u1) in enumerate(runs):
        br.sweep(f'{name}{k}', [(u1, 0), (u0, 0)], [(o * z_scale, zz * z_scale) for o, zz in profile],
                 lambda p, q, hgt: Vector((p, F + q, z + hgt)), False, mat)


def panel(name, u0, u1, z0, z1, mat):
    prof = [(0, 0), (0.0, 0.012), (0.008, 0.02), (0.016, 0.022), (0.024, 0.018), (0.032, 0.01), (0.045, 0.008), (0.05, 0)]
    br.sweep(name, [(u0, z0), (u1, z0), (u1, z1), (u0, z1)], prof, lambda p, q, d: on(p, q, d), True, mat)


def text(body, font, size, u, z, mat, depth=0.012, lift=0.0, spacing=1.0):
    cu = bpy.data.curves.new(body, 'FONT')
    cu.body, cu.size, cu.extrude, cu.space_character = body, size, depth / 2, spacing
    cu.font = bpy.data.fonts.load(os.path.abspath(os.path.join(a.fonts, font + '.ttf')))
    cu.bevel_depth = min(0.0012, depth / 4)
    ob = bpy.data.objects.new(body, cu)
    ob.data.materials.append(mat)
    ob.location = on(u, z, lift + depth / 2)
    ob.rotation_euler = (math.pi / 2, 0, 0)
    sc.collection.objects.link(ob)


def lettering(mat, size=0.34, z=1.72, depth=0.012, lift=0.0):
    text('PAINTINGS AND DRAWINGS', 'sans', 0.075, NAME_X + 0.02, z + size * 0.95, mat, depth * 0.5, lift, 1.2)
    text('Artist Name', 'serif', size * 1.35, NAME_X, z, mat, depth, lift)
    text('Portfolio', 'italic', size * 0.52, NAME_X + 0.02, z - size * 0.75, mat, depth * 0.6, lift)


def portrait(frame, w=46, tall=60):
    br.build_work(90, {'frame': frame, 'sizeCm': {'w': w, 'h': tall}, 'matCm': None, 'image': os.path.basename(a.portrait),
                       'center': (FACE_X, HANG, -F), 'normal': (0, 0, 1), 'labelW': 0.01, 'labelH': 0.01, 'label': (FACE_X, 1, 0)},
                  os.path.dirname(os.path.abspath(a.portrait)), mats)


def aimed(name, src, dst, power, core, halo=0.1, can=True):
    src, dst = Vector(src), Vector(dst)
    aim = (dst - src).normalized()
    at = br.fixture(name, src, aim, mats, 0.06, 0.2) if can else src
    path = br.write_ies(os.path.join(ies, f'{name}.ies'), core, core * 2, halo=halo)
    br.add_light(br.ies_light(name, 'SPOT', power, path, core * 5), at, aim)


def hall_light(wash, name_power, face_power, fill):
    box('hall_track', XL + 1, XR - 1, F - 2.62, F - 2.58, H - 0.045, H, mats['track'], 0.002)
    path = br.write_ies(os.path.join(ies, 'hall.ies'), 34, 62, halo=0.3)
    n = 9
    for k in range(n):
        u = XL + 1.4 + (XR - XL - 2.8) * k / (n - 1)
        p = Vector((u, F - 2.6, H - 0.045))
        aim = (on(u, 3.0, 0) - p).normalized()
        br.add_light(br.ies_light(f'hallwash{k}', 'SPOT', wash, path, 150), br.fixture(f'hallwash{k}', p, aim, mats, 0.06, 0.13), aim)
    if name_power:
        aimed('namespot', (NAME_X + 1.25, F - 2.6, H - 0.045), on(NAME_X + 1.25, 1.35, 0), name_power, 15)
    aimed('facespot', (FACE_X, F - 2.6, H - 0.045), on(FACE_X, HANG - 0.18, 0), face_power, 7.5)
    ld = bpy.data.lights.new('fill', 'AREA')
    ld.shape, ld.size, ld.size_y, ld.energy = 'RECTANGLE', 14, 6, fill
    ld.use_temperature, ld.temperature = True, br.LIGHT_K
    lo = br.add_light(ld, Vector((-4.5, F - 6.5, H - 0.02)), Vector((0, 0, -1)))
    lo.visible_glossy = lo.visible_camera = False


def tiles(name, size, pick, gap=0.0015):
    """square stone floor tiles over the hall"""
    nx, ny = int((XR - XL) / size) + 1, int(DEPTH / size) + 1
    for i in range(nx):
        for j in range(ny):
            x0, y1 = XL + i * size, F - j * size
            box(f'{name}{i}.{j}', x0 + gap, min(x0 + size, XR) - gap, max(y1 - size, F - DEPTH) + gap, y1 - gap, -0.02, 0, pick(i, j), 0.001)
    box('hall_sub', XL, XR, F - DEPTH, F, -0.04, -0.004, simple('Grout', hx('#6f675b'), 0.9))


def design_a():
    wall, lime = plaster('HallPlaster', '#bba78a'), stone('Limestone', '#dccaa8', 0.7, 0.07)
    pale, dark = stone('PaleMarble', '#cdbd9f', 0.22), stone('GreyMarble', '#94836b', 0.22, 0.2)
    facade(wall)
    shell(wall, mats['ceiling'])
    tiles('tile', 0.8, lambda i, j: dark if (i + j) % 2 else pale)
    # the portal: pilasters on plinths, an entablature and its cornice, in limestone
    for s in (-1, 1):
        u = lambda p, q: sorted((s * p, s * q))
        slab('plinth', *u(D + 0.02, D + 0.44), 0, 0.3, 0.17, lime, 0.006)
        slab('pilaster', *u(D + 0.06, D + 0.4), 0.3, br.DOOR_H + 0.02, 0.12, lime, 0.004)
        slab('pilaster_face', *u(D + 0.12, D + 0.34), 0.5, br.DOOR_H - 0.25, 0.135, lime, 0.008)
        slab('capital0', *u(D + 0.04, D + 0.42), br.DOOR_H - 0.1, br.DOOR_H - 0.06, 0.145, lime, 0.006)
        slab('capital1', *u(D + 0.02, D + 0.44), br.DOOR_H + 0.02, br.DOOR_H + 0.1, 0.17, lime, 0.012)
        slab('reveal', *u(D - 0.03, D + 0.06), 0, br.DOOR_H + 0.02, 0.05, lime, 0.004, d0=-0.3)
    w = D + 0.4
    slab('reveal_top', -D - 0.06, D + 0.06, br.DOOR_H - 0.03, br.DOOR_H + 0.1, 0.05, lime, 0.004, d0=-0.3)
    slab('architrave', -w, w, br.DOOR_H + 0.1, br.DOOR_H + 0.26, 0.13, lime, 0.004)
    slab('frieze', -w, w, br.DOOR_H + 0.26, br.DOOR_H + 0.54, 0.115, lime, 0.003)
    for k, (grow, z0, z1) in enumerate([(0.03, 0.54, 0.6), (0.08, 0.6, 0.65), (0.16, 0.65, 0.74), (0.19, 0.74, 0.78)]):
        slab(f'cornice{k}', -w - grow, w + grow, br.DOOR_H + z0, br.DOOR_H + z1, 0.12 + grow, lime, 0.006)
    # the wall: stone plinth, dado with its rail, framed panels, a deep cornice
    for u0, u1 in ((XL, -D - 0.44), (D + 0.44, XR)):
        slab('base', u0, u1, 0, 0.24, 0.035, lime, 0.006)
    rail('dado', 0.98, [(o * 1.5, z * 1.5) for o, z in br.PICTURE_RAIL], wall, D + 0.4)
    rail('hallcornice', H, br.CORNICE, mats['cornice'], None, 1.7)
    for k, (u0, u1) in enumerate([(XL + 0.4, -7.3), (-6.95, -3.75), (-3.55, -2.45), (2.0, XR - 0.4)]):
        if k != 1 and k != 2:
            panel(f'panel{k}', u0, u1, 1.25, 5.1, wall)
        panel(f'dadopanel{k}', u0, u1, 0.36, 0.86, wall)
    panel('panel_mid', -6.95, -1.95, 1.25, 5.1, wall)
    lettering(mats['bronze'], z=1.75)
    portrait('gilded-classic')
    hall_light(4300, 5500, 15000, 200)


def design_b():
    green = plaster('HallGreen', '#2d3b34')
    paint = simple('GreenWood', hx('#2a3731'), 0.42)
    facade(green)
    shell(green, simple('HallCeiling', hx('#d9d0c0'), 0.95))
    parquet()
    brass = simple('Brass', hx('#c79a52'), 0.28, 1.0)
    # the rooms' own dark architrave, wider, with a brass line round the opening
    br.sweep('portal', [(-D, 0), (-D, br.DOOR_H), (D, br.DOOR_H), (D, 0)], [(o * 1.7, d * 1.7) for o, d in br.ARCHITRAVE], on, False, mats['dark'])
    for s in (-1, 1):
        u = sorted((s * (D - 0.012), s * D))
        slab('brass', *u, 0, br.DOOR_H, 0.03, brass, 0.002, d0=-0.02)
        slab('jamb', *sorted((s * (D - 0.005), s * (D + 0.01))), 0, br.DOOR_H, 0, mats['dark'], 0, d0=-0.3)
    slab('brass_top', -D, D, br.DOOR_H - 0.012, br.DOOR_H, 0.03, brass, 0.002, d0=-0.02)
    gap = D + 0.24
    rail('skirting', 0, br.SKIRTING, mats['dark'], gap, 1.3)
    rail('dado', 0.95, br.PICTURE_RAIL, paint, gap, 1.4)
    rail('picture', 4.5, br.PICTURE_RAIL, brass, None)
    rail('hallcornice', H, br.CORNICE, paint, None, 1.6)
    for k, (u0, u1) in enumerate([(XL + 0.4, -11.2), (-10.9, -7.35), (-7.0, -3.85), (-3.65, -1.5), (1.5, XR - 0.4)]):
        panel(f'dado{k}', u0, u1, 0.36, 0.84, paint)
        panel(f'panel{k}', u0, u1, 1.18, 4.3, paint)
    lettering(simple('GiltLetters', hx('#e0b769'), 0.4, 0.45), z=1.75, depth=0.016)
    portrait('gilded-ornate')
    hall_light(7000, 14000, 17000, 260)


def design_c():
    slabs = [stone(f'Lime{k}', t, 0.75, 0.06) for k, t in enumerate(('#cdb994', '#c6b08a', '#d3c09d'))]
    facade(simple('Joint', hx('#5d5549'), 0.9))
    shell(plaster('HallPlaster', '#d3c8b4'), mats['ceiling'])
    parquet()
    # large limestone slabs with fine open joints, set round the doorway
    sw, sh, g, t = 1.9, 1.0, 0.003, 0.03
    top = br.DOOR_H + 0.1
    for r, (z0, z1) in enumerate([(0, 0.967), (0.967, 1.933), (1.933, top)] + [(top + k * 1.0, min(top + (k + 1) * 1.0, H)) for k in range(3)]):
        lo = r < 3
        spans = []
        u = -D - 0.06
        while u > XL:
            spans.append((max(u - sw, XL), u)); u -= sw
        u = D + 0.06
        while u < XR:
            spans.append((u, min(u + sw, XR))); u += sw
        if not lo:
            spans.append((-D - 0.06, D + 0.06))
        for k, (u0, u1) in enumerate(spans):
            slab(f'slab{r}.{k}', u0 + g, u1 - g, z0 + g, z1 - g, t, slabs[(r * 5 + k * 7) % 3], 0.0015)
    # a slim bronze portal, running through the wall
    for s in (-1, 1):
        slab('portal', *sorted((s * D, s * (D + 0.06))), 0, top, 0.16, mats['bronze'], 0.002, d0=-0.3)
    slab('portal_top', -D - 0.06, D + 0.06, br.DOOR_H, top, 0.16, mats['bronze'], 0.002, d0=-0.3)
    # bronze letters standing clear of the stone, and light falling down the wall from a slot in the ceiling
    if not a.bake:
        lettering(mats['bronze'], size=0.4, z=1.78, depth=0.02, lift=t + 0.014)
        portrait('oak-thin')
    for ob in bpy.data.objects:
        if ob.name.startswith('work90') and ob.parent is None:
            ob.location.y -= t
    box('slot', XL + 0.3, XR - 0.3, F - 0.42, F - 0.36, H - 0.16, H, mats['white'])
    ld = bpy.data.lights.new('graze', 'AREA')
    ld.shape, ld.size, ld.size_y, ld.energy, ld.spread = 'RECTANGLE', XR - XL - 0.6, 0.12, 430, math.radians(75)
    ld.use_temperature, ld.temperature = True, br.LIGHT_K
    br.add_light(ld, Vector(((XL + XR) / 2, F - 0.24, H - 0.03)), Vector((0, 0.05, -1)).normalized())
    hall_light(2000, 3500, 13000, 240)


{'A': design_a, 'B': design_b, 'C': design_c}[a.design]()

# ---- camera and render settings, as build_room.py ----
sc.world = bpy.data.worlds.new('World')
sc.world.use_nodes = True
sc.world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.02, 0.02, 0.02, 1)
sc.render.engine = 'CYCLES'
cy = sc.cycles
cy.device, cy.samples, cy.use_denoising = 'CPU', a.samples, True
cy.max_bounces, cy.diffuse_bounces, cy.glossy_bounces = 8, 5, 4
cy.caustics_reflective = cy.caustics_refractive = False
sc.render.resolution_x, sc.render.resolution_y = a.width, round(a.width / 1.6)
vs = sc.view_settings
vs.view_transform, vs.look, vs.exposure = 'Khronos PBR Neutral', 'None', 0.2
vs.use_white_balance, vs.white_balance_temperature, vs.white_balance_tint = True, 2800, -10
if a.bake:
    from bake_hall import bake_hall
    bake_hall(a.bake, F=F, XL=XL, XR=XR, H=H, depth=DEPTH, S=S, size=a.bake_size, samples=a.bake_samples)
    sys.exit()
views = {
    'front': {'pos': (-2.65, 1.5, -F + 7.0), 'look': (-2.65, 1.31, -F), 'vfov': 42},
    'angle': {'pos': (-9.0, 1.62, -F + 8.4), 'look': (-1.9, 2.35, -F), 'vfov': 56},
}
for v in a.views.split(','):
    sc.camera = br.camera(f'cam_{v}', views[v], 1.6)
    sc.render.filepath = os.path.abspath(os.path.join(a.out, f'{a.design}-{v}.png'))
    bpy.ops.render.render(write_still=True)
    print('rendered', sc.render.filepath, flush=True)
