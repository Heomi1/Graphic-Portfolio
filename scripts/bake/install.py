"""Checks finished bakes (.bake/out) and puts them into assets/.   python scripts/bake/install.py [.bake]

Nothing is changed unless every file is there, complete and as bright as bounced light should be. Needs bpy (for the
EXR files).
"""
import json
import os
import shutil
import sys

import bpy
import numpy as np

work = sys.argv[1] if len(sys.argv) > 1 else '.bake'
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
baked, out = os.path.join(root, 'assets', 'baked'), os.path.join(work, 'out')
plan = json.load(open(os.path.join(work, 'plan.json')))


def light(path):
    """mean colour of the lit texels"""
    img = bpy.data.images.load(os.path.abspath(path))
    px = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)[:, :3]
    assert np.isfinite(px).all(), f'{path}: broken values'
    lit = px.max(1) > 1e-4
    assert lit.mean() > 0.2, f'{path}: mostly black'
    return px[lit].mean(0)


jobs = [j['name'] for j in plan['bounces']]
assert jobs, 'nothing to install'
for name in jobs:
    d = os.path.join(out, name)
    meta = json.load(open(os.path.join(d, 'meta.json')))
    mean = light(os.path.join(d, 'bounce.exr'))
    assert 0.0005 < mean.mean() < 0.3, f'{name}: unlikely brightness {mean}'
    assert meta['key'] and f"bounce-{meta['bounce']}" == name
    print('good:', name, 'mean', mean.round(4))

for name in jobs:
    dst = os.path.join(baked, name)
    shutil.rmtree(dst, ignore_errors=True)
    os.makedirs(dst)
    for f in ('meta.json', 'bounce.exr'):
        shutil.copy(os.path.join(out, name, f), dst)
print('installed', ', '.join(jobs))
