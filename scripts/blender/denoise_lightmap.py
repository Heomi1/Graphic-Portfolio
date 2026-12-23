"""Denoise a baked lightmap with Open Image Denoise (Blender's compositor Denoise node), on the CPU.

    python denoise_lightmap.py <light.exr> <normal.exr> <out.exr>

normal.exr holds each texel's surface direction (-1..1). OIDN uses it as an edge guide, so light is
not smoothed across a corner, nor across the border between two islands that sit side by side in
the atlas. Run in its own process: it sets up its own scene to drive the compositor."""
import os
import sys

import bpy

src, nrm, dst = (os.path.abspath(p) for p in sys.argv[-3:])
sc = bpy.context.scene
light = bpy.data.images.load(src)
normal = bpy.data.images.load(nrm)
normal.colorspace_settings.name = 'Non-Color'
w, h = light.size

ng = bpy.data.node_groups.new('denoise', 'CompositorNodeTree')
sc.compositing_node_group = ng
n_light = ng.nodes.new('CompositorNodeImage')
n_light.image = light
n_norm = ng.nodes.new('CompositorNodeImage')
n_norm.image = normal
den = ng.nodes.new('CompositorNodeDenoise')
den.inputs['HDR'].default_value = True
out = ng.nodes.new('NodeGroupOutput')
ng.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
ng.links.new(n_light.outputs['Image'], den.inputs['Image'])
ng.links.new(n_norm.outputs['Image'], den.inputs['Normal'])
ng.links.new(den.outputs['Image'], out.inputs[0])

# the compositor runs as part of a render: an empty scene, one sample, CPU only (no GPU here)
sc.render.engine = 'CYCLES'
sc.cycles.samples = 1
sc.cycles.use_denoising = False
sc.cycles.device = 'CPU'
sc.render.use_compositing = True
sc.render.compositor_device = 'CPU'
sc.render.compositor_precision = 'FULL'
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = w, h, 100
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
sc.collection.objects.link(cam)
sc.camera = cam
ims = sc.render.image_settings
ims.file_format = 'OPEN_EXR'
ims.color_depth = '16'
ims.color_mode = 'RGB'
ims.exr_codec = 'ZIP'
sc.render.filepath = dst
bpy.ops.render.render(write_still=True)
print('denoised', dst, flush=True)
