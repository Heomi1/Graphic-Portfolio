"""The light a room's own works send round it (REBAKE: true in room.txt): what the spotlights throw back off the
paintings, frames, coloured panels and plaster onto the floor, ceiling and walls.

    python scripts/blender/bake_bounce.py --layout <layout-roomN.json> --media <site files> --out <folder>

Only the bounced light. The spotlights themselves and the works' shadows stay live in the browser, where they are
sharper than a lightmap's texels, and the wall-washers are in the shared bake (bake_room.py). It is baked on that
bake's own shell.glb, so the two lightmaps share their UVs and simply add up. Needs no scanned textures.
"""
import argparse
import json
import os
import sys
import tempfile
import time

import bpy  # first
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_room as br
from bake_room import _bake_in_passes, _denoise, _neutral_lights, _oidn, _select_only, save_lightmap

BAKED = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'assets', 'baked')
SIGN = 0.55  # the thank-you note's spotlight, against a work's (baked.js)
COLOURS = {  # the shell's surfaces, as plain colours: gl_ names from bake_room.py
    'gl_PlasterScan': br.ROOM_WALL, 'gl_StoneScan': '#bdb6aa', 'gl_Ceiling': '#f1ece4', 'gl_Cornice': '#eee8de',
    'gl_Skirting': '#2b2521', 'gl_Floor': '#7a5038',
}


def find_shell(folder, doors, S):
    """the shared bake for these doors, and whether it is their mirror image (as BakedRooms.find)"""
    flip = {0: 2, 2: 0}
    for mirror in (False, True):
        want = sorted(flip.get(d, d) if mirror else d for d in doors)
        for name in sorted(os.listdir(folder)):
            path = os.path.join(folder, name, 'meta.json')
            meta = json.load(open(path)) if os.path.exists(path) else {}
            if meta.get('doors') and sorted(meta['doors']) == want and abs(meta['S'] - S) < 1e-2:
                return os.path.join(folder, name, 'shell.glb'), mirror
    raise SystemExit(f'no shared bake for doors {doors} at {S:.3f} m')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--layout', required=True)
    ap.add_argument('--media', default='public')
    ap.add_argument('--out', required=True)
    ap.add_argument('--shells', default=BAKED, help='where the shared bakes are')
    ap.add_argument('--size', type=int, default=1024)
    ap.add_argument('--samples', type=int, default=256)
    a = ap.parse_args()
    lay = json.load(open(a.layout))
    S = lay['S']
    path, mirror = find_shell(a.shells, lay['doors'], S)
    os.makedirs(a.out, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=path)
    shell = next(o for o in sc.objects if o.type == 'MESH')
    if mirror:
        shell.scale.x *= -1
    _select_only([shell], shell)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    # mirroring may or may not turn the faces round: the floor must look up, or the bake sees the room's outside
    if min((p for p in shell.data.polygons if abs(p.normal.z) > 0.9), key=lambda p: p.center.z).normal.z < 0:
        shell.data.flip_normals()
    shell.data.uv_layers.active = shell.data.uv_layers[1]
    shell.data.uv_layers[1].name = 'lightmap'
    for slot in shell.material_slots:
        slot.material = br.mat_simple(slot.material.name.split('.')[0], br.hex_lin(COLOURS[slot.material.name.split('.')[0]]), 0.9)

    simple = lambda n, c, r=0.6, **k: br.mat_simple(n, br.hex_lin(c), r, **k)
    mats = {
        'gold': br.mat_gilding('Gold', '#f0c583', 0.3), 'goldDeep': br.mat_gilding('GoldDeep', '#b08a44', 0.4),
        'oak': simple('Oak', '#b98d5c'), 'darkOak': simple('DarkOak', '#6e4a2c'), 'black': simple('Black', '#141312'),
        'white': simple('White', '#f2f0eb'), 'mat': simple('Mat', '#f5f2ea', 0.95), 'canvasSide': simple('CanvasSide', '#e9e3d6', 0.95),
        'back': simple('Back', '#2a2520', 1), 'label': simple('Label', '#f4f1ea', 0.7), 'track': simple('Track', '#1d1b19', 0.4),
        'can': simple('Can', '#e9e6e0', 0.35), 'lens': simple('Lens', '#ffffff'),
    }
    for i, wk in enumerate(lay['works']):
        br.build_work(i, wk, a.media, mats)
        if (p := wk.get('panel')):
            n = br.to_b(wk['normal'])
            t = br.Vector((-n.y, n.x, 0)) * (p['width'] / 2)
            c = br.to_b(p['center']) + n * 0.001
            up = br.Vector((0, 0, br.ROOM_H))
            me = bpy.data.meshes.new(f'panel{i}')
            me.from_pydata([c - t, c + t, c + t + up, c - t + up], [], [(0, 1, 2, 3)])
            me.materials.append(simple(f'Panel{i}', p['colour'], 0.9))
            sc.collection.objects.link(bpy.data.objects.new(f'panel{i}', me))
    ies = tempfile.mkdtemp()
    br.track('', 0, 0, S, mats)
    br.framing_spots(lay['works'], mats, 11000, ies)
    br.framing_spots([{**s, 'outerW': s['size'], 'outerH': s['size']} for s in lay.get('signs', [])], mats, 11000 * SIGN, ies, first=len(lay['works']))
    _neutral_lights()
    sc.world = bpy.data.worlds.new('World')  # black: other rooms' light is in the shared bake

    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.use_denoising = False
    sc.cycles.max_bounces, sc.cycles.diffuse_bounces, sc.cycles.glossy_bounces = 8, 5, 4
    sc.cycles.caustics_reflective = sc.cycles.caustics_refractive = False
    sc.cycles.sample_clamp_indirect = 10
    sc.cycles.light_sampling_threshold = 0.01
    img = bpy.data.images.new('bounce', a.size, a.size, alpha=True, float_buffer=True)
    for slot in shell.material_slots:
        nt = slot.material.node_tree
        node = nt.nodes.new('ShaderNodeTexImage')
        node.image = img
        nt.nodes.active = node
    sc.render.bake.margin, sc.render.bake.margin_type = 6, 'EXTEND'
    _select_only([shell], shell)
    began = time.time()
    _bake_in_passes(img, a.out, a.size, a.samples, passes_of={'INDIRECT'})
    ims = sc.render.image_settings
    ims.file_format, ims.color_depth, ims.color_mode, ims.exr_codec = 'OPEN_EXR', '16', 'RGB', 'ZIP'
    out = os.path.join(os.path.abspath(a.out), 'bounce.exr')
    img.save_render(out, scene=sc)
    _oidn(shell, img, out, a.size)
    px = np.empty(a.size * a.size * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)[:, :3]
    if not np.isfinite(px).all() or px.max() <= 0:
        raise SystemExit('the bake came out empty or broken')
    os.remove(os.path.join(a.out, '_progress.npz'))
    with open(os.path.join(a.out, 'meta.json'), 'w') as f:
        json.dump({'bounce': lay['id'], 'key': lay['key']}, f)
        f.write('\n')
    print(f'baked {out} in {time.time() - began:.0f} s, {os.path.getsize(out) // 1000} kB, mean {px.mean():.4f}, highest {px.max():.3f}', flush=True)


if __name__ == '__main__':
    main()
