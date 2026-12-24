"""Stage A5: bake the room shell's lighting into a lightmap and export it for the browser.

Called from build_room.py with --bake DIR, after the room is built. What is baked:
  - the main room's shell: walls (with their doorways), ceiling, skirting, cornice, picture rail,
    architraves, door sills, and a floor plane standing in for the planks;
  - the light from the wall-washers and everything it bounces off (the rooms beyond the doorways
    included), as diffuse irradiance: the browser multiplies it by each surface's own colour.
What is not: the works, their labels and their framing spots. Those depend on what hangs where, so
the site keeps them live (real-time spotlights over the baked room).

Writes DIR/shell.glb (three.js axes; UV0 world-scale box mapping for surface textures, UV1 the
lightmap) and DIR/lightmap.exr (linear, half float, ZIP).
"""
import json
import math
import os
import subprocess
import sys
import tempfile

import bpy  # noqa: F401  (first: makes bmesh and mathutils importable)
import bmesh
import numpy as np

SHELL_PREFIXES = ('wall', 'skirting', 'cornice', 'picture_rail', 'architrave', 'threshold')


def _select_only(objs, active):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active


def _drop_dynamic():
    """remove what the site keeps live: the works, their labels, their framing spots"""
    for ob in list(bpy.data.objects):
        n = ob.name
        if n.startswith(('work', 'label', 'spotcan')) or (ob.type == 'LIGHT' and n.startswith('spot')):
            bpy.data.objects.remove(ob, do_unlink=True)


def _neutral_lights():
    """bake white light: the renders' white balance (2800 K against 3000 K lamps) leaves the lamps
    near neutral, so a neutral bake reads the same in a browser that has no white balance"""
    for ld in bpy.data.lights:
        ld.use_temperature = False
        ld.color = (1, 1, 1)


def _floor_proxy(S, mat):
    h = S / 2 + 0.02
    bm = bmesh.new()
    vs = [bm.verts.new((x, y, 0.0004)) for x, y in ((-h, -h), (h, -h), (h, h), (-h, h))]
    bm.faces.new(vs)
    # a few cuts so the lightmap has room for the floor's shading near the walls
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=7, use_grid_fill=True)
    me = bpy.data.meshes.new('floor_bake')
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    ob = bpy.data.objects.new('floor_bake', me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _box_uv(me, layer_name='UVMap', scale=1.0):
    """world-scale box mapping (1 unit = 1 m) for surface textures in the browser"""
    uv = me.uv_layers.get(layer_name) or me.uv_layers.new(name=layer_name)
    for poly in me.polygons:
        n = poly.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            u, v = ((co.y, co.z), (co.x, co.z), (co.x, co.y))[ax]
            uv.data[li].uv = (u / scale, v / scale)
    return uv


def _shell_copy(S, floor_mat):
    """one mesh: the main room's shell with modifiers applied, plus the floor stand-in"""
    dg = bpy.context.evaluated_depsgraph_get()
    src = [o for o in bpy.data.objects if o.type == 'MESH' and (o.name == 'ceiling' or o.name.startswith(SHELL_PREFIXES))]
    copies = []
    for o in src:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
        c = bpy.data.objects.new(o.name + '_bake', me)
        c.matrix_world = o.matrix_world.copy()
        bpy.context.scene.collection.objects.link(c)
        copies.append(c)
        o.hide_render = True  # the copy stands in for it during the bake
    floor = _floor_proxy(S, floor_mat)
    copies.append(floor)
    for o in bpy.data.objects:
        if o.name == 'floor':  # the planks: under the stand-in, not needed for the bake
            o.hide_render = True
    _select_only(copies, copies[0])
    bpy.ops.object.join()
    shell = bpy.context.view_layer.objects.active
    shell.name = 'shell'
    # apply transforms so the exported vertices are in room coordinates
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return shell, src


def _trim_hidden(shell, S, door_w=1.9, room_h=4.6):
    """delete faces no visitor can see (the walls' outsides, ends and tops, the ceiling's upper side,
    undersides), so the lightmap spends its texels on the room"""
    h = S / 2
    bm = bmesh.new()
    bm.from_mesh(shell.data)
    bm.normal_update()
    drop = []
    for f in bm.faces:
        c, n = f.calc_center_median(), f.normal
        horiz = [(abs(c.x), c.y, n.x * (1 if c.x > 0 else -1)), (abs(c.y), c.x, n.y * (1 if c.y > 0 else -1))]
        out = False
        for beyond, other, outward in horiz:
            if beyond > h + 0.05 and abs(other) > door_w / 2 + 0.01:
                out = True      # outside the room and not in a doorway
            if beyond > h + 0.2 and outward > 0.5:
                out = True      # a wall's outer face or end (the doorway's reveals face sideways and stay)
        if c.z > room_h + 0.001 or (n.z > 0.5 and c.z > room_h - 0.01) or (n.z < -0.5 and c.z < 0.01):
            out = True          # tops of walls, the ceiling's upper side, undersides
        if out:
            drop.append(f)
    bmesh.ops.delete(bm, geom=drop, context='FACES')
    # cut the mouldings at the room's corners (their mitres lie on the diagonals |x| = |y|): a moulding
    # that runs all the way round would otherwise unwrap as a hollow square and waste the lightmap
    near_corner = lambda v: abs(abs(v.co.x) - abs(v.co.y)) < 1e-3 and abs(v.co.x) > h - 0.5
    mitres = [e for e in bm.edges if near_corner(e.verts[0]) and near_corner(e.verts[1])]
    bmesh.ops.split_edges(bm, edges=mitres)
    bm.to_mesh(shell.data)
    bm.free()
    print('trimmed', len(drop), 'hidden faces; cut', len(mitres), 'mitre edges', flush=True)


def _lightmap_uv(shell, margin, keep=False, small=None):
    """UV1 for the lightmap. keep: the mesh already has its surface UVs. small: { material name: scale } for
    surfaces a visitor barely sees, which can do with fewer texels"""
    me = shell.data
    if not keep:
        for layer in list(me.uv_layers):
            me.uv_layers.remove(layer)
        _box_uv(me, 'UVMap')
    lm = me.uv_layers.new(name='lightmap')
    me.uv_layers.active = lm
    _select_only([shell], shell)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=margin, area_weight=0.0,
                             correct_aspect=True, scale_to_bounds=False)
    if small:
        bpy.ops.object.mode_set(mode='OBJECT')
        for poly in me.polygons:
            k = small.get(shell.material_slots[poly.material_index].material.name, 1)
            for li in poly.loop_indices:
                me.uv_layers['lightmap'].data[li].uv *= k
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
    # repack tightly: the default packing leaves large holes
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(udim_source='CLOSEST_UDIM', rotate=True, margin_method='FRACTION', margin=margin, shape_method='AABB')
    bpy.ops.object.mode_set(mode='OBJECT')


def save_lightmap(img, path):
    """half-float EXR with DWAB compression: about 2 MB instead of 7 for a 2048 lightmap, 0.07% average error,
    and still no steps in the light (measured against ZIP, PIZ and rounded values)"""
    sc = bpy.context.scene
    ims = sc.render.image_settings
    ims.file_format, ims.color_depth, ims.color_mode = 'OPEN_EXR', '16', 'RGB'
    ims.exr_codec, ims.quality = 'DWAB', 97
    img.save_render(path, scene=sc)


def _denoise(img, iterations=3):
    """light filtering inside the lightmap's islands: the light is soft, so a small blur that never
    crosses into empty texels removes most of the bake noise without bleeding across seams"""
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    rgb = px[..., :3]
    mask = (px[..., 3] > 0.5).astype(np.float32)
    k = np.array([1, 4, 6, 4, 1], dtype=np.float32)
    k /= k.sum()
    def blur(a):
        for axis in (0, 1):
            a = sum(np.roll(a, i - 2, axis=axis) * k[i] for i in range(5))
        return a
    num, den = rgb * mask[..., None], mask
    for _ in range(iterations):
        num, den = blur(num), blur(den)
    out = np.where(den[..., None] > 1e-4, num / np.maximum(den[..., None], 1e-4), rgb)
    px[..., :3] = np.where(mask[..., None] > 0, out, rgb)
    img.pixels.foreach_set(px.ravel())


def smooth_runs(shell, px, names=('Cornice', 'Skirting'), sigma=0.25, layer='lightmap'):
    """smooth the light along the length of the mouldings. A moulding is a bundle of long facets only a
    texel or two wide, which a denoiser sees as fine stripes and leaves noisy; but along its length the light
    changes slowly, so each facet is averaged lengthwise (about `sigma` metres) and never across its edges.
    px: the lightmap as (size, size, 3), changed in place."""
    size = px.shape[0]
    me = shell.data
    uv = me.uv_layers[layer].data
    moulding = [i for i, s in enumerate(shell.material_slots) if any(n in s.material.name for n in names)]
    covered = np.zeros((size, size), dtype=bool)
    touched = np.zeros((size, size), dtype=bool)
    out = px.copy()
    me.calc_loop_triangles()
    tris = {}
    for t in me.loop_triangles:
        tris.setdefault(t.polygon_index, []).append(t)
    for poly in me.polygons:
        cells, points = [], []
        for t in tris[poly.index]:
            q = np.array([uv[l].uv[:] for l in t.loops]) * size - 0.5
            p = np.array([me.vertices[v].co[:] for v in t.vertices])
            x0, y0 = np.maximum(np.floor(q.min(0)).astype(int), 0)
            x1, y1 = np.minimum(np.ceil(q.max(0)).astype(int), size - 1)
            a, b = q[1] - q[0], q[2] - q[0]
            det = a[0] * b[1] - a[1] * b[0]
            if abs(det) < 1e-9 or x1 < x0 or y1 < y0:
                continue
            X, Y = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
            u = ((X - q[0][0]) * b[1] - (Y - q[0][1]) * b[0]) / det
            v = ((Y - q[0][1]) * a[0] - (X - q[0][0]) * a[1]) / det
            inside = (u >= -1e-4) & (v >= -1e-4) & (u + v <= 1 + 1e-4)
            cells.append(np.stack([Y[inside], X[inside]], 1))
            points.append(p[0] + u[inside][:, None] * (p[1] - p[0]) + v[inside][:, None] * (p[2] - p[0]))
        if not cells:
            continue
        c, p = np.concatenate(cells), np.concatenate(points)
        covered[c[:, 0], c[:, 1]] = True
        if poly.material_index not in moulding or not len(c):
            continue
        vs = [me.vertices[i].co for i in poly.vertices]
        run = max((vs[i] - vs[i - 1] for i in range(len(vs))), key=lambda e: e.length)
        length = run.length
        d = np.array(run.normalized())
        w = np.array(poly.normal.cross(run.normalized()))
        texel = 0.017
        t, s = p @ d, p @ w
        ti, si = np.round((t - t.min()) / texel).astype(int), np.round((s - s.min()) / texel).astype(int)
        sums = np.zeros((si.max() + 1, ti.max() + 1, 4))
        np.add.at(sums, (si, ti), np.concatenate([px[c[:, 0], c[:, 1]], np.ones((len(c), 1))], 1))
        sg = max(min(sigma, length / 8) / texel, 0.5)
        r = int(3 * sg)
        k = np.exp(-0.5 * (np.arange(-r, r + 1) / sg) ** 2)
        pad = np.pad(sums, ((0, 0), (r, r), (0, 0)))
        sm = np.stack([np.stack([np.convolve(pad[i, :, j], k, 'valid') for j in range(4)], 1) for i in range(len(pad))])
        out[c[:, 0], c[:, 1]] = sm[si, ti, :3] / np.maximum(sm[si, ti, 3:], 1e-6)
        touched[c[:, 0], c[:, 1]] = True
    # refill the margin round those facets, so nothing noisy is blended back in at their edges
    fill = touched.copy()
    for _ in range(4):
        num, den = np.zeros_like(out), np.zeros((size, size, 1))
        for ax, sh in ((0, 1), (0, -1), (1, 1), (1, -1)):
            f = np.roll(fill, sh, ax)[..., None]
            num += np.roll(out, sh, ax) * f
            den += f
        new = (den[..., 0] > 0) & ~fill & ~covered
        out[new] = (num / np.maximum(den, 1))[new]
        fill |= new
    px[...] = out
    return touched


def _oidn(shell, light, lm_path, size):
    """denoise the raw bake with Open Image Denoise, guided by each texel's surface direction (baked
    here in a few seconds), so the light is smoothed along a wall but never across a corner"""
    sc = bpy.context.scene
    nimg = bpy.data.images.new('lightmap_normal', size, size, alpha=False, float_buffer=True)
    for slot in shell.material_slots:
        nt = slot.material.node_tree
        node = nt.nodes.new('ShaderNodeTexImage')
        node.image = nimg
        nt.nodes.active = node
    samples = sc.cycles.samples
    sc.cycles.samples = 4
    print('baking surface directions for the denoiser', flush=True)
    bpy.ops.object.bake(type='NORMAL', normal_space='OBJECT', use_clear=True, target='IMAGE_TEXTURES')
    sc.cycles.samples = samples
    px = np.empty(size * size * 4, dtype=np.float32)
    nimg.pixels.foreach_get(px)
    px = px.reshape(-1, 4)
    px[:, :3] = px[:, :3] * 2 - 1
    nimg.pixels.foreach_set(px.ravel())
    with tempfile.TemporaryDirectory() as tmp:
        nrm = os.path.join(tmp, 'normal.exr')
        raw = os.path.join(tmp, 'raw.exr')
        ims = sc.render.image_settings
        ims.color_depth = '32'
        nimg.save_render(nrm, scene=sc)
        ims.color_depth = '16'
        os.replace(lm_path, raw)
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'denoise_lightmap.py')
        subprocess.run([sys.executable, script, raw, nrm, lm_path], check=True)
    # OIDN leaves grain on the mouldings: smooth those along their length, then a small blur within islands
    den = bpy.data.images.load(lm_path)
    d = np.empty(size * size * 4, dtype=np.float32)
    den.pixels.foreach_get(d)
    px = np.empty(size * size * 4, dtype=np.float32)
    light.pixels.foreach_get(px)
    px = px.reshape(-1, 4)
    px[:, :3] = d.reshape(-1, 4)[:, :3]
    rgb = px[:, :3].reshape(size, size, 3).astype(np.float64)
    smooth_runs(shell, rgb)
    px[:, :3] = rgb.reshape(-1, 3)
    light.pixels.foreach_set(px.ravel())
    _denoise(light, iterations=3)
    save_lightmap(light, lm_path)


def bake_floor_colour(out_dir, S, size=4096, samples=4):
    """the parquet's own colour (every plank's tone and grain, as Blender renders it), baked from the
    planks onto a square covering the floor: the browser lays it over the floor so it shows the same
    oak, with the lightmap's light on top. Saved as floor_colour.jpg (sRGB); it spans x, y in ±(S/2 + 0.02)."""
    sc = bpy.context.scene
    planks = bpy.data.objects.get('floor')
    h = S / 2 + 0.02
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    f = bm.faces.new([bm.verts.new((x, y, 0.002)) for x, y in ((-h, -h), (h, -h), (h, h), (-h, h))])
    for loop, uv in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uvl].uv = uv
    me = bpy.data.meshes.new('floor_colour')
    bm.to_mesh(me)
    bm.free()
    img = bpy.data.images.new('floor_colour', size, size, alpha=False, float_buffer=False)
    m = bpy.data.materials.new('floor_colour_target')
    m.use_nodes = True
    node = m.node_tree.nodes.new('ShaderNodeTexImage')
    node.image = img
    m.node_tree.nodes.active = node
    me.materials.append(m)
    target = bpy.data.objects.new('floor_colour', me)
    sc.collection.objects.link(target)
    sc.cycles.samples = samples
    sc.render.bake.margin = 4
    _select_only([planks, target], target)
    print('baking floor colour', size, flush=True)
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'}, use_selected_to_active=True,
                        cage_extrusion=0.02, max_ray_distance=0.05, use_clear=True, target='IMAGE_TEXTURES')
    img.filepath_raw = os.path.join(os.path.abspath(out_dir), 'floor_colour.jpg')
    img.file_format = 'JPEG'
    sc.render.image_settings.quality = 90
    img.save()
    bpy.data.objects.remove(target, do_unlink=True)
    print('baked floor colour', flush=True)


def _bake_in_passes(img, out_dir, size, samples, per_pass=32, passes_of=('DIRECT', 'INDIRECT')):
    """the light in passes of 32 samples, each with its own random seed, averaged. The sum so far is kept in
    `_progress.npz`, so a bake that is interrupted carries on from its last finished pass when run again"""
    sc = bpy.context.scene
    passes = max(1, round(samples / per_pass))
    sc.cycles.samples = min(samples, per_pass)
    path = os.path.join(out_dir, '_progress.npz')
    total, done = np.zeros(size * size * 4, dtype=np.float64), 0
    if os.path.exists(path):
        kept = np.load(path)
        if kept['total'].size == total.size and int(kept['passes']) == passes:
            total, done = kept['total'], int(kept['done'])
            print('carrying on after pass', done, flush=True)
    px = np.empty(size * size * 4, dtype=np.float32)
    for k in range(done, passes):
        sc.cycles.seed = k
        bpy.ops.object.bake(type='DIFFUSE', pass_filter=set(passes_of), use_clear=True, target='IMAGE_TEXTURES')
        img.pixels.foreach_get(px)
        total += px
        np.savez(path + '.tmp.npz', total=total, done=k + 1, passes=passes)
        os.replace(path + '.tmp.npz', path)
        print('pass', k + 1, 'of', passes, flush=True)
    img.pixels.foreach_set((total / passes).astype(np.float32))


def bake_shell(out_dir, S, doors, mats, size=2048, samples=64, margin=0.002, parts=('lightmap', 'floor'), denoise='oidn'):
    os.makedirs(out_dir, exist_ok=True)
    sc = bpy.context.scene
    _drop_dynamic()
    _neutral_lights()
    with open(os.path.join(out_dir, 'meta.json'), 'w') as f:
        json.dump({'S': round(S, 4), 'floorHalf': round(S / 2 + 0.02, 4), 'doors': doors}, f)
        f.write('\n')
    if 'floor' in parts:
        bake_floor_colour(out_dir, S)
    if 'lightmap' not in parts:
        return
    floor_mat = mats['floor_bake']
    shell, _ = _shell_copy(S, floor_mat)
    _trim_hidden(shell, S)
    _lightmap_uv(shell, margin)
    bake_light(shell, out_dir, size, samples, denoise)


def bake_light(shell, out_dir, size, samples, denoise='oidn'):
    """bakes the light on `shell` (its lightmap UVs ready) and writes lightmap.exr, shell.glb and materials.txt"""
    sc = bpy.context.scene
    img = bpy.data.images.new('lightmap', size, size, alpha=True, float_buffer=True)
    for slot in shell.material_slots:
        nt = slot.material.node_tree
        node = nt.nodes.new('ShaderNodeTexImage')
        node.image = img
        for n in nt.nodes:
            n.select = False
        node.select = True
        nt.nodes.active = node

    sc.cycles.samples = samples
    sc.cycles.use_denoising = False
    sc.render.bake.margin = 6
    sc.render.bake.margin_type = 'EXTEND'
    _select_only([shell], shell)
    print('baking', size, 'x', size, 'at', samples, 'samples', flush=True)
    _bake_in_passes(img, out_dir, size, samples)
    if denoise == 'blur':
        _denoise(img)

    # lossless for the denoiser; the finished lightmap is saved compact
    ims = sc.render.image_settings
    ims.file_format = 'OPEN_EXR'
    ims.color_depth = '16'
    ims.color_mode = 'RGB'
    ims.exr_codec = 'ZIP'
    lm_path = os.path.join(os.path.abspath(out_dir), 'lightmap.exr')
    img.save_render(lm_path, scene=sc)
    if denoise == 'oidn':
        _oidn(shell, img, lm_path, size)
    else:
        save_lightmap(img, lm_path)
    # glTF: keep only the shell, with plain materials named after the room's materials (the browser
    # sets its own surfaces by these names; no textures travel in the file)
    for slot in shell.material_slots:
        src = slot.material
        m = bpy.data.materials.new('gl_' + src.name)
        m.use_nodes = True
        bsdf = m.node_tree.nodes['Principled BSDF']
        sb = src.node_tree.nodes.get('Principled BSDF')
        if sb is not None and not sb.inputs['Base Color'].is_linked:
            bsdf.inputs['Base Color'].default_value = sb.inputs['Base Color'].default_value
        slot.material = m
    _select_only([shell], shell)
    bpy.ops.export_scene.gltf(filepath=os.path.join(os.path.abspath(out_dir), 'shell.glb'), export_format='GLB',
                              use_selection=True, export_texcoords=True, export_normals=True,
                              export_materials='EXPORT', export_yup=True, export_apply=True)
    if os.path.exists(os.path.join(out_dir, '_progress.npz')):
        os.remove(os.path.join(out_dir, '_progress.npz'))
    names = [s.material.name for s in shell.material_slots]
    with open(os.path.join(out_dir, 'materials.txt'), 'w') as f:
        f.write('\n'.join(names) + '\n')
    print('baked', out_dir, 'materials:', names, flush=True)
