"""Clean the mouldings of a room that is already baked, without baking it again (new bakes do this themselves).

    python scripts/blender/smooth_lightmap.py assets/baked/room1"""
import os
import sys

import bpy
import bmesh
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bake_room import smooth_runs  # noqa: E402

folder = os.path.abspath(sys.argv[-1])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(folder, 'shell.glb'))
shell = next(o for o in bpy.context.scene.objects if o.type == 'MESH')
# glTF stores triangles with split corners: weld them and restore the long facets
bm = bmesh.new()
bm.from_mesh(shell.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
bmesh.ops.dissolve_limit(bm, angle_limit=0.002, verts=bm.verts, edges=bm.edges, delimit={'MATERIAL', 'UV'})
bm.to_mesh(shell.data)
bm.free()
path = os.path.join(folder, 'lightmap.exr')
img = bpy.data.images.load(path)
size = img.size[0]
px = np.empty(size * size * 4, dtype=np.float32)
img.pixels.foreach_get(px)
px = px.reshape(size, size, 4)
rgb = px[..., :3].astype(np.float64)
before = rgb.copy()
layer = shell.data.uv_layers[1].name
done = smooth_runs(shell, rgb, layer=layer)
print('faces', len(shell.data.polygons), 'moulding texels', int(done.sum()), 'mean before/after', before[done].mean(), rgb[done].mean())
assert (before[done] > 0).mean() > 0.99, 'the lightmap does not match this shell'
out = bpy.data.images.new('out', size, size, alpha=True, float_buffer=True)
px[..., :3], px[..., 3] = rgb, 1
out.pixels.foreach_set(px.ravel())
sc = bpy.context.scene
ims = sc.render.image_settings
ims.file_format, ims.color_depth, ims.color_mode, ims.exr_codec = 'OPEN_EXR', '16', 'RGB', 'ZIP'
out.save_render(path, scene=sc)
print('smoothed', path)
