#!/usr/bin/env python3
"""Pack the Poly Haven (CC0) moss, grass and rock assets into small web files for the hero scene.

Usage: python3 scripts/build-nature-assets.py <download-dir> <out-dir>

<download-dir> holds the 1k glTF downloads of moss_01 and grass_medium_01 (plus their *_alpha_1k.jpg)
and the rock_face_03 1k jpg textures. Writes to <out-dir>:

  plants.bin / plants.json   only the plant meshes the scene uses, as raw float32/uint16 arrays
  moss.webp, grass.webp      diffuse + alpha merged into one RGBA texture
  rock_diff.webp, rock_nor.webp
"""

import json
import struct
import sys
from pathlib import Path

from PIL import Image

SRC, OUT = Path(sys.argv[1]), Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)

COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
FMT = {5126: ("f", 4), 5123: ("H", 2), 5125: ("I", 4)}

# Leave out the heavy "large" grass tufts (5-7k verts each); the scene never needs them.
KEEP = {
    "moss_01": None,  # all twelve sprigs
    "grass_medium_01": {"small_a", "small_b", "mid_b", "mid_c", "tall_a", "tall_b", "tall_c", "tiny_a", "tiny_c", "tiny_d", "tiny_e", "tiny_f"},
}


def read_accessor(g, buf, i):
    a = g["accessors"][i]
    bv = g["bufferViews"][a["bufferView"]]
    ch, size = FMT[a["componentType"]]
    n = a["count"] * COMPONENTS[a["type"]]
    start = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = bv.get("byteStride")
    if stride and stride != size * COMPONENTS[a["type"]]:
        raise SystemExit("interleaved buffers not supported")
    return list(struct.unpack_from(f"<{n}{ch}", buf, start))


blob = bytearray()
manifest = {}
for name, keep in KEEP.items():
    g = json.loads((SRC / name / f"{name}.gltf").read_text())
    buf = (SRC / name / g["buffers"][0]["uri"]).read_bytes()
    parts = []
    for node in g["nodes"]:
        if "mesh" not in node:
            continue
        short = node["name"].replace(f"{name}_", "").replace("_LOD0", "")
        if keep is not None and short not in keep:
            continue
        prim = g["meshes"][node["mesh"]]["primitives"][0]
        pos = read_accessor(g, buf, prim["attributes"]["POSITION"])
        nor = read_accessor(g, buf, prim["attributes"]["NORMAL"])
        uv = read_accessor(g, buf, prim["attributes"]["TEXCOORD_0"])
        idx = read_accessor(g, buf, prim["indices"])
        entry = {"name": short, "count": len(pos) // 3, "height": max(pos[1::3])}
        for key, arr, ch in (("position", pos, "f"), ("normal", nor, "f"), ("uv", uv, "f"), ("index", idx, "H")):
            while len(blob) % 4:
                blob.append(0)
            entry[key] = [len(blob), len(arr)]
            blob += struct.pack(f"<{len(arr)}{ch}", *arr)
        parts.append(entry)
    manifest[name] = parts

(OUT / "plants.bin").write_bytes(bytes(blob))
(OUT / "plants.json").write_text(json.dumps(manifest))


def rgba(name, size):
    d = Image.open(SRC / name / "textures" / f"{name}_diff_1k.jpg").convert("RGB")
    a = Image.open(SRC / name / "textures" / f"{name}_alpha_1k.jpg").convert("L")
    im = Image.merge("RGBA", (*d.split(), a))
    im.resize((size, size), Image.LANCZOS).save(OUT / f"{name.split('_')[0]}.webp", quality=88, method=6)


rgba("moss_01", 512)
rgba("grass_medium_01", 1024)
for kind in ("diff", "nor_gl"):
    im = Image.open(SRC / "rock_face_03" / f"rock_face_03_{kind}_1k.jpg").convert("RGB")
    im.resize((512, 512), Image.LANCZOS).save(OUT / f"rock_{kind.split('_')[0]}.webp", quality=85, method=6)

for f in sorted(OUT.iterdir()):
    print(f"{f.stat().st_size:>9}  {f.name}")
