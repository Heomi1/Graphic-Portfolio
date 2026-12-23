"""Downloads the scanned (CC0) texture sets the Blender room uses, from Poly Haven.

    python scripts/blender/fetch_textures.py [--res 2k] [--out assets-src/textures]

Each set goes into its own folder (plaster/, wood/, stone/) as colour, OpenGL normal and roughness
maps, which build_room.py --textures picks up. The files are not kept in git (see .gitignore);
run this again to get them. All Poly Haven assets are CC0: free to use, no credit required.
"""
import argparse
import json
import os
import urllib.request

SETS = {
    # folder: Poly Haven asset id
    'plaster': 'beige_wall_001',    # smooth painted interior wall; tinted to the room colour in Blender
    'wood': 'oak_veneer_01',        # oak grain for each parquet plank and the oak frames
    'stone': 'marble_01',           # pale stone for the door sills
}
MAPS = {'Diffuse': 'diff', 'nor_gl': 'nor_gl', 'Rough': 'rough'}


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'gallery-texture-fetch'})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--res', default='2k')
    ap.add_argument('--out', default='assets-src/textures')
    a = ap.parse_args()
    for folder, asset in SETS.items():
        files = json.loads(get(f'https://api.polyhaven.com/files/{asset}'))
        os.makedirs(os.path.join(a.out, folder), exist_ok=True)
        for key, tag in MAPS.items():
            if key not in files:
                continue
            res = a.res if a.res in files[key] else sorted(files[key])[0]
            fmt = 'jpg' if 'jpg' in files[key][res] else next(iter(files[key][res]))
            dest = os.path.join(a.out, folder, f'{asset}_{tag}_{res}.{fmt}')
            if not os.path.exists(dest):
                with open(dest, 'wb') as f:
                    f.write(get(files[key][res][fmt]['url']))
            print(dest)


if __name__ == '__main__':
    main()
