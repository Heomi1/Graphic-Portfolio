"""The picture frames' cross-sections, written to src/gallery/frame-profiles.json. Blender and the site both
sweep these round each picture, so a frame has the same shape in a render, a bake and the browser.

    python scripts/blender/make_frame_profiles.py

Each part is a run of points [x, z] in millimetres: x from the frame's outer edge in towards the picture, z
out from the frame's back. The last x is the frame's width; widths match src/gallery/frames.js, so changing
to these frames moves nothing on the walls. `picture` is the height the picture (or mount) sits at, `mat` the usual width
of its mount, and `board` the mount's surface (smooth unless it says paper)."""
import json
import math
import os


def arc(cx, cz, r, a0, a1, n=8):
    """angles in degrees: 180 = outer side, 90 = towards the viewer, 0 = picture side"""
    return [[cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cz + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))] for i in range(n + 1)]


P = {
    # a "Salvator Rosa" style moulding: outer step, cove, burnished top roll, long hollow, sight-edge bead
    'gilded-classic': {'picture': 12, 'mat': 0, 'parts': [{'mat': 'gold', 'pts':
        [[0, 0], [0, 20]] + arc(3, 20, 3, 180, 90, 5) + [[7, 23]] + arc(7, 37, 14, -90, 0, 10) + [[21, 40], [24, 40]]
        + arc(32, 44, 8, 180, 0, 14) + [[43, 44], [43, 41]] + arc(61, 45, 18.4, 193, 262, 12)
        + [[62, 26.5], [62, 29], [64, 29]] + arc(68, 29, 4, 180, 0, 10) + [[72, 23], [76, 21], [76, 11]]}]},
    # after French composition frames: a broad cushion carrying the carved leaves (`carved` is its run of x, which
    # the site replaces with make_ornament.py's relief), a hollow, a small laurel torus and a plain burnished slip
    'gilded-ornate': {'picture': 14, 'mat': 0, 'carved': [10, 66], 'laurel': [70, 84], 'parts': [{'mat': 'gold', 'pts':
        [[0, 0], [0, 27]] + arc(4.5, 30, 4.5, 190, 0, 12) + [[10, 30]] + [[10 + 56 * t / 14, 30 + 14 * math.sin(math.pi * (0.06 + 0.8 * t / 14)) - 2.6] for t in range(1, 14)] + [[66, 33]]
        + [[66, 30], [70, 30]] + arc(77, 30, 7, 180, 0, 14) + [[84, 28], [88, 28]] + arc(89, 27, 1, 90, 0, 3) + [[90, 25], [104, 20.5]]
        + arc(104.5, 21.5, 2, 180, 20, 6)[2:] + [[108, 20], [108, 13]]}]},
    'oak-thin': {'picture': 20, 'mat': 70, 'board': 'paper', 'parts': [{'mat': 'oak', 'pts':
        [[0, 0], [0, 36.5]] + arc(1.5, 36.5, 1.5, 180, 90, 4) + arc(20.5, 36.5, 1.5, 90, 0, 4) + [[22, 19]]}]},
    # dark oak with a rounded shoulder, a fall towards the picture, an ogee step and a pale oak slip
    'oak-wide': {'picture': 11, 'mat': 0, 'parts': [
        {'mat': 'darkOak', 'pts': [[0, 0], [0, 32]] + arc(6, 32, 6, 180, 97, 8) + [[38, 34], [40, 32], [42, 32]]
            + arc(42, 27, 5, 90, 0, 8) + arc(51, 27, 4, 180, 270, 8) + [[55, 23], [55, 19]]},
        {'mat': 'oak', 'pts': [[55, 19]] + arc(56, 20, 1, 180, 90, 3) + [[63, 21], [67, 17], [67, 10]]}]},
    'black-thin': {'picture': 18, 'mat': 70, 'board': 'paper', 'parts': [{'mat': 'black', 'pts':
        [[0, 0], [0, 33.5]] + arc(1.5, 33.5, 1.5, 180, 90, 4) + arc(16.5, 33.5, 1.5, 90, 0, 4) + [[18, 17]]}]},
    'white-gallery': {'picture': 20, 'mat': 70, 'parts': [{'mat': 'white', 'pts':
        [[0, 0], [0, 38]] + arc(2, 38, 2, 180, 90, 5) + arc(22, 38, 2, 90, 0, 5) + [[24, 19]]}]},
    'none': {'picture': 22, 'mat': 0, 'parts': []},
}
WIDTH = {'gilded-classic': 76, 'gilded-ornate': 108, 'oak-thin': 22, 'oak-wide': 67, 'black-thin': 18, 'white-gallery': 24}
for k, f in P.items():
    if f['parts']:
        xs = [p[0] for part in f['parts'] for p in part['pts']]
        assert max(xs) == WIDTH[k] and min(xs) == 0, (k, min(xs), max(xs))
    for part in f['parts']:
        part['pts'] = [[round(x, 3), round(z, 3)] for x, z in part['pts']]

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'gallery', 'frame-profiles.json')
with open(out, 'w') as fh:
    fh.write('{\n' + ',\n'.join(f' {json.dumps(k)}: {json.dumps(v)}' for k, v in P.items()) + '\n}\n')
print('wrote', os.path.normpath(out))
