"""
Builds the shared surface detail maps in public/surface/ (src/lib/render/surface-detail.ts) from Poly Haven's CC0
scans (https://polyhaven.com/license), credited in CREDITS.md.

    python3 scripts/webgpu/pack_surface_detail.py <download dir> public/surface

<download dir>/<asset>/ holds each asset's 1K maps as Poly Haven names them: <asset>_nor_gl_1k.png,
<asset>_rough_1k.jpg, <asset>_disp_1k.png (from https://api.polyhaven.com/files/<asset>, "1k"). Per surface:

- <kind>-nr.jpg: red, green = the OpenGL normal's X, Y (+Y along +V); blue = the roughness's deviation from the
  set's mean, +-2.5 standard deviations over 0..1 (the scans' roughness barely varies; the shader scales it).
  4:4:4 JPEG, so the channels keep their own detail.
- <kind>-h.jpg: the height, stretched to 0..1 (0.5 % / 99.5 % percentiles), for Ultra's parallax; asphalt, kerb and
  gravel only.

The downscale is an exact box filter, so the maps keep tiling.
"""
import os
import sys

import numpy as np
from PIL import Image

SETS = {
    "asphalt": "asphalt_track",
    "kerb": "painted_concrete",
    "gravel": "gravel",
    "grass": "sparse_grass",
    "concrete": "brushed_concrete",
}
SIZE = {"asphalt": 512, "kerb": 512, "gravel": 512, "grass": 256, "concrete": 256}
HEIGHT = {"asphalt", "kerb", "gravel"}


def load(path, mode):
    im = Image.open(path)
    if im.mode.startswith("I;16") or im.mode == "I":
        a = np.asarray(im, dtype=np.float64) / 65535.0
        return a[..., :3] if a.ndim == 3 else a
    return np.asarray(im.convert(mode), dtype=np.float64) / 255.0


def down(a, n):
    f = a.shape[0] // n
    return a.reshape(n, f, n, f, *a.shape[2:]).mean(axis=(1, 3))


def main(src, out):
    os.makedirs(out, exist_ok=True)
    for name, asset in SETS.items():
        n = SIZE[name]
        d = os.path.join(src, asset)
        nor = down(load(os.path.join(d, f"{asset}_nor_gl_1k.png"), "RGB"), n) * 2 - 1
        nor /= np.maximum(np.linalg.norm(nor, axis=2, keepdims=True), 1e-6)
        rough = down(load(os.path.join(d, f"{asset}_rough_1k.jpg"), "L"), n)
        rdev = np.clip(0.5 + (rough - rough.mean()) / (5 * max(rough.std(), 1e-4)), 0, 1)
        packed = np.dstack([nor[..., 0] * 0.5 + 0.5, nor[..., 1] * 0.5 + 0.5, rdev])
        Image.fromarray(np.round(packed * 255).astype(np.uint8), "RGB").save(
            os.path.join(out, f"{name}-nr.jpg"), quality=82, subsampling=0
        )
        if name in HEIGHT:
            h = load(os.path.join(d, f"{asset}_disp_1k.png"), "L")
            h = down(h[..., 0] if h.ndim == 3 else h, n)
            lo, hi = np.percentile(h, 0.5), np.percentile(h, 99.5)
            h = np.clip((h - lo) / max(hi - lo, 1e-6), 0, 1)
            Image.fromarray(np.round(h * 255).astype(np.uint8), "L").save(os.path.join(out, f"{name}-h.jpg"), quality=80)
        print(name, asset)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
