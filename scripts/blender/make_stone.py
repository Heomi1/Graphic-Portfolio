"""Makes assets/surfaces/stone_tone.jpg: 2.4 m of honed limestone, light and dark only (average 0.5), seamless.
Soft clouds, faint bedding lines, fine grain and a few fossil flecks, all from repeating noise."""
import os
import sys

import numpy as np
from PIL import Image

N = 1536
rng = np.random.default_rng(11)
fx, fy = np.meshgrid(np.fft.fftfreq(N) * N, np.fft.fftfreq(N) * N)


def cloud(lo, hi, slope, stretch=1.0):
    """repeating noise with detail between lo and hi cycles across the image, longer along x by `stretch`"""
    r = np.hypot(fx * stretch, fy)
    amp = np.where((r >= lo) & (r <= hi), np.maximum(r, 1) ** -slope, 0)
    v = np.fft.ifft2(np.fft.fft2(rng.standard_normal((N, N))) * amp).real
    return v / v.std()


tone = 0.017 * cloud(2, 60, 1.7) + 0.012 * cloud(3, 200, 1.4, 5) + 0.013 * cloud(60, 500, 0.6)
flecks = np.clip(cloud(40, 260, 1.0) - 2.7, 0, 1.2)
v = 1 + tone - 0.09 * flecks + 0.05 * np.clip(cloud(30, 200, 1.0) - 2.9, 0, 1)
v *= 0.5 / v.mean()  # linear light
s = np.where(v <= 0.0031308, 12.92 * v, 1.055 * v ** (1 / 2.4) - 0.055)
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'assets', 'surfaces', 'stone_tone.jpg')
Image.fromarray((np.clip(s, 0, 1) * 255 + 0.5).astype(np.uint8), 'L').save(sys.argv[1] if len(sys.argv) > 1 else out, quality=88)
