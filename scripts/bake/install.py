"""Checks finished bakes (.bake/out) and puts them into assets/.   python scripts/bake/install.py [.bake]

Nothing is changed unless every file is there, complete and as bright as it should be: a shell against the one it
replaces, bounced light against the usual share. Needs bpy (for the EXR files).
"""
import json
import os
import shutil
import sys

import bpy
import numpy as np

work = sys.argv[1] if len(sys.argv) > 1 else '.bake'
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
baked, surfaces, out = os.path.join(root, 'assets', 'baked'), os.path.join(root, 'assets', 'surfaces'), os.path.join(work, 'out')
plan = json.load(open(os.path.join(work, 'plan.json')))


def light(path):
    """mean colour of the lit texels, and their share of the map"""
    img = bpy.data.images.load(os.path.abspath(path))
    px = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)[:, :3]
    assert np.isfinite(px).all(), f'{path}: broken values'
    lit = px.max(1) > 1e-4
    assert lit.mean() > 0.2, f'{path}: mostly black'
    return px[lit].mean(0), lit.mean()


jobs = [j['name'] for j in plan['shells'] + plan['bounces']] + (['hall'] if plan['hall'] else [])
assert jobs, 'nothing to install'
for name in jobs:
    d = os.path.join(out, name)
    meta = json.load(open(os.path.join(d, 'meta.json')))
    if name.startswith('bounce-'):
        mean, _ = light(os.path.join(d, 'bounce.exr'))
        assert 0.0005 < mean.mean() < 0.3, f'{name}: unlikely brightness {mean}'
        assert meta['key'] and f"bounce-{meta['bounce']}" == name
    else:
        assert abs(meta['S'] - plan['S']) < 1e-3, f"{name}: baked at {meta['S']} m, not {plan['S']}"
        assert os.path.getsize(os.path.join(d, 'shell.glb')) > 20000, f'{name}: no shell'
        mean, _ = light(os.path.join(d, 'lightmap.exr'))
        old = os.path.join(baked, name, 'lightmap.exr')
        if os.path.exists(old):
            ratio = mean / light(old)[0]
            # larger rooms are a little darker; anything beyond this is a mistake
            assert (ratio > 0.6).all() and (ratio < 1.5).all(), f'{name}: {ratio} times the old brightness'
            assert ratio.max() / ratio.min() < 1.1, f'{name}: its colour has shifted, {ratio}'
    print('good:', name, 'mean', mean.round(4))
if plan['resized']:
    img = bpy.data.images.load(os.path.abspath(os.path.join(out, 'floor', 'floor_colour.jpg')))
    assert tuple(img.size) == (4096, 4096), 'the floor image has the wrong size'

if plan['resized']:  # everything baked at the old size goes
    for name in os.listdir(baked):
        shutil.rmtree(os.path.join(baked, name))
    shutil.copy(os.path.join(out, 'floor', 'floor_colour.jpg'), surfaces)
for name in jobs:
    dst = os.path.join(baked, name)
    shutil.rmtree(dst, ignore_errors=True)
    os.makedirs(dst)
    for f in ('meta.json', 'shell.glb', 'lightmap.exr', 'bounce.exr', 'materials.txt'):
        if os.path.exists(os.path.join(out, name, f)):
            shutil.copy(os.path.join(out, name, f), dst)
print('installed', ', '.join(jobs))
