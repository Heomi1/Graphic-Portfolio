"""Carves the leaf ornament of the gilded-ornate frame and writes assets/surfaces/ornament_*.jpg.

    python scripts/blender/make_ornament.py [--preview <png>]        (needs numpy, scipy, Pillow)

One strip, 56 mm wide (across the frame's broad band, outer edge at the top), holding four pieces end to end:
the arm that runs from a corner, a leaf sprig, half of the flower in the middle of a side, and plain punched gold.
Each side of a frame is these pieces laid from the corner to the middle, and mirrored for the other half; the
corner leaf lies on the diagonal, so two arms meet in one whole leaf over the joint. The site bends real geometry
to the height and takes the fine shape from the normals (src/gallery/frames3d.js).
"""
import argparse
import os

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

BAND = 56.0
PIECES = [('arm', 156.0), ('sprig', 78.0), ('flower', 62.0), ('plain', 32.0)]
TOP = 14.0       # height, in mm, that the full 8 bits stand for
R = 6            # pixels per mm

rng = np.random.default_rng(5)


def spline(points, n=90):
    """Catmull-Rom through the points"""
    p = np.asarray(points, float)
    if len(p) == 2:
        return p[0] + (p[1] - p[0]) * np.linspace(0, 1, n)[:, None]
    q = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    t = np.linspace(0, len(p) - 1 - 1e-9, n)
    i = t.astype(int)
    f = (t - i)[:, None]
    a, b, c, d = q[i], q[i + 1], q[i + 2], q[i + 3]
    return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f**2 + (3 * b - a - 3 * c + d) * f**3)


class Relief:
    def __init__(self, w, h):
        self.H = np.zeros((int(h * R), int(w * R)))

    def stroke(self, pts, radius, height, lift=0.0, groove=0.0, round_=0.5):
        """a carved ridge along pts (mm); radius and height are functions of the way along (0..1)"""
        pts = np.asarray(pts, float)
        run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        fine = np.linspace(0, run[-1], max(2, int(run[-1] * R * 2)))  # half a pixel apart, or the edge shows beads
        pts = np.c_[np.interp(fine, run, pts[:, 0]), np.interp(fine, run, pts[:, 1])]
        t = np.linspace(0, 1, len(pts))
        rad, hgt = np.maximum([radius(v) for v in t], 0.05), np.array([height(v) for v in t])
        m = rad.max() + 0.5
        x0, y0 = np.floor((pts.min(0) - m) * R).astype(int).clip(0)
        x1, y1 = np.ceil((pts.max(0) + m) * R).astype(int)
        x1, y1 = min(x1, self.H.shape[1]), min(y1, self.H.shape[0])
        if x1 <= x0 or y1 <= y0:
            return
        X, Y = np.meshgrid((np.arange(x0, x1) + 0.5) / R, (np.arange(y0, y1) + 0.5) / R)
        d, i = cKDTree(pts).query(np.c_[X.ravel(), Y.ravel()])
        p = d / rad[i]
        z = np.where(p < 1, hgt[i] * np.maximum(1 - p * p, 0) ** round_ * (1 - groove * np.exp(-(p / 0.24) ** 2)) + lift * np.minimum(1, (1 - p).clip(0) * 6), 0)
        v = self.H[y0:y1, x0:x1]
        np.maximum(v, z.reshape(v.shape), out=v)

    def finger(self, base, angle, length, width, height, lift, bend):
        """one lobe of a leaf: broadens, then closes to a soft point that rolls over"""
        s = np.linspace(0, 1, 40)
        a = angle + bend * s**1.4
        pts = np.asarray(base) + np.c_[np.cumsum(np.cos(a)), np.cumsum(np.sin(a))] * length / 39
        self.stroke(pts, lambda t: width * (0.5 + 1.9 * t * (1 - t) ** 0.55) * (1 - 0.35 * t), lambda t: height * (0.5 + 0.5 * np.sin(np.pi * (0.1 + 0.62 * t))), lift, 0.45, 0.6)

    def leaf(self, points, width, lobes, height, lift=0.0, sides=(1, -1), start=0.02, tip=True):
        """an acanthus leaf along a curve: overlapping pairs of fingered lobes folding outwards from a slim rib"""
        c = spline(points, 200)
        tan = np.gradient(c, axis=0)
        ang = np.arctan2(tan[:, 1], tan[:, 0])
        length = np.linalg.norm(np.diff(c, axis=0), axis=1).sum()
        for k in range(lobes):
            t = start + (0.8 - start) * k / max(lobes - 1, 1)
            i = int(t * 199)
            env = max(width * (np.sin(np.pi * (0.3 + 0.6 * t)) ** 0.9), length * 0.12)
            for s in sides:
                for spread, share, up in ((0.95, 0.6, 0.0), (-0.22, 0.86, 0.2), (0.34, 1.0, 0.5)):
                    self.finger(c[i], ang[i] + s * (0.42 + spread), env * share, env * 0.33, height * (0.7 + 0.3 * share), lift + up + 0.14 * k, s * 0.7)
        if tip:
            for d in (0.42, -0.42, 0.0):
                self.finger(c[int(0.74 * 199)], ang[int(0.8 * 199)] + d, length * (0.27 if d == 0 else 0.2), max(width * 0.2, 1.4), height, lift + 0.9, -0.5 * d)
        self.stroke(c[:172], lambda t: 0.35 + width * 0.075 * (1 - t), lambda t: height * (0.95 - 0.35 * t), lift + 0.8, 0.0)

    def scroll(self, points, r0, r1, height, lift=0.0, ball=0.0):
        """a stem, thinning along its way, ending in a little ball"""
        c = spline(points, 220)
        self.stroke(c, lambda t: r0 + (r1 - r0) * t, lambda t: height * (1 - 0.25 * t), lift, 0.3)
        if ball:
            self.dome(c[-1], ball, height * 1.15, lift)

    def dome(self, at, r, height, lift=0.0):
        self.stroke(np.array([at, at]) + [[0, 0], [0.01, 0]], lambda t: r, lambda t: height, lift, 0.0)


def curl(centre, r, turns, start, way):
    """points of a volute winding in towards its centre"""
    t = np.linspace(0, 1, 14)
    a = start + way * t * turns * 2 * np.pi
    q = r * (1 - 0.8 * t)
    return [(centre[0] + q_ * np.cos(a_), centre[1] + q_ * np.sin(a_)) for q_, a_ in zip(q, a)]


def corner():
    """the whole corner, both arms; the diagonal is its axis of symmetry"""
    L = PIECES[0][1]
    rel = Relief(L, L)
    for flip in (False, True):
        half = Relief(L, L)
        # along the arm: a scroll winding into a volute, leaves folding off both of its sides
        half.leaf([(50, 30), (62, 21), (76, 14), (90, 9)], 17, 4, 4.6, 0.3)
        half.leaf([(60, 45), (76, 47), (92, 46), (108, 49)], 14, 4, 4.4, 0.3)
        half.leaf([(110, 37), (124, 41), (136, 39), (145, 31)], 14, 4, 4.2, 0.2)
        half.leaf([(80, 37), (92, 30), (100, 22), (104, 9)], 13, 4, 4.6, 0.9, sides=(-1,))
        half.scroll([(44, 44), (62, 43), (80, 37), (95, 25), (109, 16)] + curl((116, 26.5), 11, 1.2, -1.9, 1), 2.5, 1.2, 4.6, 0.9, 2.9)
        half.leaf([(94, 27), (101, 31), (104, 38), (102, 46)], 8, 3, 3.8, 0.9)
        rel.H = np.maximum(rel.H, half.H.T if flip else half.H)
    # the great leaf over the joint, its tip rolling over the frame's corner
    rel.leaf([(56, 56), (40, 40), (24, 24), (5, 5)], 30, 5, 6.0, 2.4)
    rel.dome((52.5, 52.5), 4.4, 5.4, 2.6)
    return rel.H[:int(BAND * R)]


def sprig():
    """a sprig of leaves growing towards the middle of the side"""
    rel = Relief(PIECES[1][1], BAND)
    rel.leaf([(7, 30), (19, 22), (32, 15), (47, 7)], 15, 4, 4.5, 0.3)
    rel.leaf([(9, 38), (24, 44), (40, 45), (56, 49)], 13, 4, 4.4, 0.3)
    rel.leaf([(50, 38), (60, 41), (66, 38), (71, 31)], 11, 4, 3.9, 0.2)
    rel.scroll([(5, 34), (16, 38), (31, 33), (44, 21)] + curl((55, 27), 10.5, 1.15, -2.4, 1), 2.1, 1.1, 4.4, 0.8, 2.7)
    rel.leaf([(30, 34), (37, 36), (42, 41), (43, 48)], 8, 3, 3.8, 0.8)
    return rel.H


def flower():
    """half of the middle: a full flower on the right-hand edge, leaves spreading from it"""
    w = PIECES[2][1]
    rel = Relief(2 * w, BAND)
    c = np.array([w, BAND / 2])
    for s in (1, -1):
        at = lambda *pts: [(w + s * x, y) for x, y in pts]
        rel.leaf(at((10, 28), (26, 28), (42, 28), (55, 28)), 16, 5, 4.6, 0.6)
        rel.leaf(at((8, 22), (18, 14), (30, 9), (43, 9)), 13, 4, 4.4, 0.5)
        rel.leaf(at((8, 34), (18, 42), (30, 47), (43, 47)), 13, 4, 4.4, 0.5)
    rel.leaf([(w, 20), (w, 13), (w, 7), (w, 2)], 13, 3, 4.8, 1.0)
    rel.leaf([(w, 36), (w, 43), (w, 49), (w, 54)], 13, 3, 4.8, 1.0)
    for ring, (n, length, width, lift, turn) in enumerate(((6, 20.0, 8.6, 3.4, 0.0), (6, 13.0, 6.0, 5.4, np.pi / 6))):
        for k in range(n):
            a = turn + np.pi / 2 + k * 2 * np.pi / n
            d = np.array([np.cos(a), np.sin(a)])
            rel.stroke(c + d * np.linspace(2, length, 40)[:, None], lambda t: width * (0.35 + 0.65 * np.sin(np.pi * (0.12 + 0.68 * t))), lambda t: 3.0 + 1.6 * t, lift, 0.42)
    rel.dome(c, 5.0, 4.6, 6.4)
    for k in range(7):
        a = k * 2 * np.pi / 7
        rel.dome(c + 3.3 * np.array([np.cos(a), np.sin(a)]), 1.3, 2.4, 9.2)
    return rel.H[:, :int(w * R)]


def build():
    parts = [corner(), sprig(), flower(), np.zeros((int(BAND * R), int(PIECES[3][1] * R)))]
    H = np.concatenate(parts, axis=1)
    # no ornament right at the band's edges, where it meets the mouldings
    y = (np.arange(H.shape[0]) + 0.5) / R
    H *= np.clip(np.minimum(y, BAND - y) / 1.2, 0, 1)[:, None] ** 0.5
    return near(H, 0.09 * R)


def near(H, s):
    """blur within each piece; the flower's far edge is a mirror, the others end on bare ground"""
    out, x = np.empty_like(H), 0
    for name, length in PIECES:
        k = int(length * R)
        out[:, x:x + k] = gaussian_filter(H[:, x:x + k], s, mode='reflect')
        x += k
    return out


def shade(H):
    h, w = H.shape
    X, Y = np.meshgrid((np.arange(w) + 0.5) / R, (np.arange(h) + 0.5) / R)
    # the ground: a net of tiny punched lozenges, as on composition frames
    net = np.maximum(np.abs(np.sin(np.pi * (X + Y) / 2.0)), np.abs(np.sin(np.pi * (X - Y) / 2.0)))
    ground = np.clip(1 - H / 0.6, 0, 1)
    F = H + ground * 0.16 * net**6 + 0.03 * gaussian_filter(rng.standard_normal((h, w)), 1.5) * 6
    gy, gx = np.gradient(F, 1 / R)
    gx[:, int((PIECES[0][1] + PIECES[1][1] + PIECES[2][1]) * R) - 1] = 0  # the middle of the flower
    n = np.dstack([-gx, gy, np.ones_like(H)])  # green up, as three.js expects; rows run downwards here
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    # how deep a point lies among its neighbours: dirt gathers there and light does not reach
    deep = sum(k * np.clip(near(H, s * R) - H, 0, None) for s, k in ((0.6, 0.55), (1.4, 0.3), (3.5, 0.1)))
    high = np.clip(H - near(H, 1.1 * R), 0, None)
    ao = np.clip(1 - 1.15 * deep, 0.12, 1)
    soft = gaussian_filter(rng.standard_normal((h, w)), 14); soft *= (1 - ground) / soft.std()  # not on the ground, whose pieces repeat
    fine = gaussian_filter(rng.standard_normal((h, w)), 1.6); fine /= fine.std()
    worn = np.clip((high * 2.2 + 0.22 * soft + 0.2 * fine - 1.0) * 2.2, 0, 1)
    dirt = np.clip((1 - ao) * 1.25 + 0.04 * soft - 0.04, 0, 0.9)
    gold = np.array([0.87, 0.55, 0.225]) * (0.97 + 0.03 * soft + 0.015 * fine)[..., None]
    c = gold + (np.array([0.36, 0.12, 0.05]) - gold) * (worn * 0.45)[..., None]
    c = c + (np.array([0.13, 0.075, 0.035]) - c) * dirt[..., None]
    c *= (0.35 + 0.65 * ao)[..., None]
    rough = np.clip(0.33 + 0.12 * ground + 0.03 * soft + 0.3 * worn + 0.4 * dirt - 0.25 * np.clip(high, 0, 0.4), 0.18, 1)
    metal = np.clip(1 - 0.5 * worn - 0.65 * dirt, 0, 1)
    return n, c, rough, metal


ap = argparse.ArgumentParser()
ap.add_argument('--preview', default='')
a = ap.parse_args()
H = build()
n, c, rough, metal = shade(H)
x = 0
for name, length in PIECES:  # carving cut off at a join would show as a line
    k = int(length * R)
    ends = H[:, x:x + 5].max(), H[:, x + k - 5:x + k].max()
    if (name != 'arm' and ends[0] > 0.05) or (name != 'flower' and ends[1] > 0.05):
        print('CUT OFF at an end:', name, np.round(ends, 2))
    x += k
print('strip', H.shape[1] / R, 'x', H.shape[0] / R, 'mm; highest', H.max().round(1), 'mm')
to8 = lambda v: Image.fromarray((np.clip(v, 0, 1) * 255 + 0.5).astype(np.uint8))
srgb = lambda v: np.where(v <= 0.0031308, 12.92 * v, 1.055 * np.maximum(v, 1e-9) ** (1 / 2.4) - 0.055)
if a.preview:
    l1, l2 = np.array([-0.35, 0.8, 0.6]), np.array([0.5, 0.35, 0.8])
    s = sum(k * np.clip(n @ (l / np.linalg.norm(l)), 0, 1) for l, k in ((l1, 0.95), (l2, 0.35)))
    to8(srgb(np.clip(c * s[..., None] * 1.3, 0, 1))).save(a.preview)
else:
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'assets', 'surfaces')
    opt = dict(quality=92, subsampling=0)
    to8(srgb(c)).save(os.path.join(out, 'ornament_colour.jpg'), quality=90, subsampling=0)
    to8(n / 2 + 0.5).save(os.path.join(out, 'ornament_normal.jpg'), **opt)
    to8(np.dstack([H / TOP, rough, metal])).save(os.path.join(out, 'ornament_height.jpg'), **opt)
