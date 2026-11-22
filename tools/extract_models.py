#!/usr/bin/env python3
"""Extract all 3D polygon models from DragonStrike v1.1 (data/MATH.EXE) to Wavefront .obj + .mtl.

Format verified from MATH.EXE (FUN_1000_06c1, math_dsc0_slot08, FUN_1000_236f, FUN_1000_23fb, math_dse4_slot17):
  - uint16_le num_parts              : number of depth-sorted face groups
  - uint16_le part_offs[num_parts]   : byte offsets relative to end of vertex array
  - uint16_le v_start                : starting vertex index (always 0)
  - uint16_le num_verts              : vertex count
  - int16_le  verts[num_verts][3]    : (x, y, z) coordinates (+Y up, right-handed CCW outward faces)
  - Face lists at faces_base + part_offs[p]:
      uint8 color_idx                : VGA PAL.CMP[0] index (or remapped via CS:0x0bdf for dragons)
      uint8 num_edges                : 0 terminates part; 1-2 = 3D polyline; >=3 = closed polygon
      uint8 indices[num_edges + 1]   : closed vertex loop [v0, v1, ..., v_{n-1}, v0] for polygons

Outputs in extracted/models/:
  - palette_pal0.mtl                 : Shared Wavefront .mtl defining all 256 PAL.CMP[0] colors
  - creatures/*.obj                  : 5-frame flying dragon (per-species colored + raw) & Beholder
  - structures/*.obj                 : All 19 referenced 3D structures (types 60..79) + 1 unreferenced model
  - contact_sheet_models.png         : Isometric 3D software-rendered preview of every model
  - manifest.json                    : Full metadata (offsets, vertex/face counts, bounding boxes, usage)
"""

from __future__ import annotations

import argparse
import json
import math
import struct
import sys
from pathlib import Path
from PIL import Image, ImageDraw

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from extract_cmp import load_palettes  # noqa: E402

DRAGON_SPECIES = [
    (0, "bronze_dragon", "Bronze Dragon"),
    (1, "silver_dragon", "Silver Dragon"),
    (2, "gold_dragon", "Gold Dragon"),
    (3, "white_dragon", "White Dragon"),
    (4, "black_dragon", "Black Dragon"),
    (5, "green_dragon", "Green Dragon"),
    (6, "blue_dragon", "Blue Dragon"),
    (7, "red_dragon", "Red Dragon"),
    (8, "wyvern", "Wyvern"),
    (9, "draconian", "Draconian"),
    (10, "manticore", "Manticore"),
    (11, "death_dragon", "Death Dragon"),
]


def load_math_image(math_exe_path: Path) -> bytes:
    raw = math_exe_path.read_bytes()
    hdr = struct.unpack_from("<H", raw, 8)[0] * 16
    return raw[hdr:]


def parse_model(mimg: bytes, off: int, max_offset: int | None = None) -> dict:
    num_parts = struct.unpack_from("<H", mimg, off)[0]
    part_offs = list(struct.unpack_from(f"<{num_parts}H", mimg, off + 2))
    vhdr_off = off + 2 + num_parts * 2
    v_start, num_verts = struct.unpack_from("<HH", mimg, vhdr_off)
    verts = [struct.unpack_from("<hhh", mimg, vhdr_off + 4 + i * 6) for i in range(num_verts)]
    faces_base = vhdr_off + 4 + num_verts * 6

    parts: list[list[dict]] = []
    max_end = faces_base
    for p_idx, po in enumerate(part_offs):
        pos = faces_base + po
        part_prims: list[dict] = []
        while True:
            if max_offset is not None and pos + 1 >= max_offset:
                # Handles 1-byte truncated terminator in @0x25fd (ends with single 0x00 at 0x27cb)
                break
            col = mimg[pos]
            nedges = mimg[pos + 1]
            pos += 2
            if nedges == 0:
                break
            vidxs = list(mimg[pos : pos + nedges + 1])
            pos += nedges + 1
            if nedges >= 3:
                poly = vidxs[:nedges] if vidxs[-1] == vidxs[0] else vidxs
                part_prims.append({"kind": "face", "color": col, "verts": poly})
            else:
                part_prims.append({"kind": "line", "color": col, "verts": vidxs})
        parts.append(part_prims)
        max_end = max(max_end, pos)

    return {
        "offset": off,
        "end_offset": max_end,
        "num_parts": num_parts,
        "v_start": v_start,
        "vertices": verts,
        "parts": parts,
    }


def write_mtl(pal0: list[int], out_path: Path) -> None:
    lines = ["# DragonStrike v1.1 VGA Palette 0 (PAL.CMP[0]) materials\n"]
    for idx in range(256):
        r = pal0[idx * 3] / 255.0
        g = pal0[idx * 3 + 1] / 255.0
        b = pal0[idx * 3 + 2] / 255.0
        lines.append(f"newmtl pal_{idx:03d}")
        lines.append(f"Kd {r:.5f} {g:.5f} {b:.5f}")
        lines.append(f"Ka {r * 0.25:.5f} {g * 0.25:.5f} {b * 0.25:.5f}")
        lines.append("Ks 0.00000 0.00000 0.00000")
        lines.append("d 1.0")
        lines.append("illum 1\n")
    out_path.write_text("\n".join(lines), encoding="ascii")


def write_obj(
    model: dict,
    name: str,
    out_path: Path,
    mtl_rel_path: str,
    color_remap: list[int] | None = None,
    scale: float = 0.01,
) -> tuple[int, int]:
    verts = model["vertices"]
    lines = [
        f"# DragonStrike v1.1 3D model: {name}",
        f"# Source: data/MATH.EXE @ CS:0x{model['offset']:04x} ({len(verts)} vertices, {model['num_parts']} parts)",
        f"mtllib {mtl_rel_path}",
        f"o {name}",
        "",
    ]
    for x, y, z in verts:
        lines.append(f"v {x * scale:.4f} {y * scale:.4f} {z * scale:.4f}")
    lines.append("")

    face_count = 0
    line_count = 0
    last_mat: int | None = None
    for p_idx, prims in enumerate(model["parts"]):
        lines.append(f"g {name}_part{p_idx}")
        for pr in prims:
            c = pr["color"]
            if color_remap is not None and c < len(color_remap):
                c = color_remap[c]
            if c != last_mat:
                lines.append(f"usemtl pal_{c:03d}")
                last_mat = c
            v1 = [str(v + 1) for v in pr["verts"]]  # OBJ is 1-indexed
            if pr["kind"] == "face":
                lines.append("f " + " ".join(v1))
                face_count += 1
            else:
                lines.append("l " + " ".join(v1))
                line_count += 1
        lines.append("")

    out_path.write_text("\n".join(lines), encoding="ascii")
    return face_count, line_count


def render_model_preview(
    model: dict,
    pal0: list[int],
    color_remap: list[int] | None = None,
    size: tuple[int, int] = (180, 140),
    yaw_deg: float = 35.0,
    pitch_deg: float = 25.0,
) -> Image.Image:
    """Simple painter's-algorithm orthographic 3D preview with directional face shading."""
    w, h = size
    img = Image.new("RGB", (w, h), (22, 26, 36))
    draw = ImageDraw.Draw(img)

    verts = model["vertices"]
    if not verts:
        return img

    # Center model around bounding-box midpoint
    xs = [v[0] for v in verts]
    ys = [v[1] for v in verts]
    zs = [v[2] for v in verts]
    cx, cy, cz = (min(xs) + max(xs)) / 2.0, (min(ys) + max(ys)) / 2.0, (min(zs) + max(zs)) / 2.0

    yaw = math.radians(yaw_deg)
    pitch = math.radians(pitch_deg)
    cyw, syw = math.cos(yaw), math.sin(yaw)
    cpt, spt = math.cos(pitch), math.sin(pitch)

    rot_v: list[tuple[float, float, float]] = []
    for x, y, z in verts:
        dx, dy, dz = x - cx, y - cy, z - cz
        # Yaw around Y
        x1 = dx * cyw + dz * syw
        z1 = -dx * syw + dz * cyw
        # Pitch around X
        y2 = dy * cpt - z1 * spt
        z2 = dy * spt + z1 * cpt
        rot_v.append((x1, y2, z2))

    # Fit projected extents to thumbnail
    rx = [v[0] for v in rot_v]
    ry = [v[1] for v in rot_v]
    span = max(max(rx) - min(rx), max(ry) - min(ry), 1.0)
    sc = min(w - 22, h - 22) / span
    mx = (min(rx) + max(rx)) / 2.0
    my = (min(ry) + max(ry)) / 2.0

    def proj(v: tuple[float, float, float]) -> tuple[float, float]:
        return (w / 2.0 + (v[0] - mx) * sc, h / 2.0 - (v[1] - my) * sc)

    # Light direction in view space
    lx, ly, lz = 0.45, 0.7, 0.55

    draw_items: list[tuple[float, str, list[tuple[float, float]], tuple[int, int, int]]] = []
    for prims in model["parts"]:
        for pr in prims:
            c = pr["color"]
            if color_remap is not None and c < len(color_remap):
                c = color_remap[c]
            rgb = (pal0[c * 3], pal0[c * 3 + 1], pal0[c * 3 + 2])
            pts3 = [rot_v[i] for i in pr["verts"]]
            z_avg = sum(p[2] for p in pts3) / len(pts3)
            pts2 = [proj(p) for p in pts3]
            if pr["kind"] == "face" and len(pts3) >= 3:
                # Compute face normal for subtle shading so monochrome white/gray buildings read cleanly
                ax, ay, az = pts3[1][0] - pts3[0][0], pts3[1][1] - pts3[0][1], pts3[1][2] - pts3[0][2]
                bx, by, bz = pts3[2][0] - pts3[0][0], pts3[2][1] - pts3[0][1], pts3[2][2] - pts3[0][2]
                nx, ny, nz = ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx
                nlen = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
                ndotl = abs((nx * lx + ny * ly + nz * lz) / nlen)
                shade = 0.55 + 0.45 * ndotl
                shaded = (min(255, int(rgb[0] * shade)), min(255, int(rgb[1] * shade)), min(255, int(rgb[2] * shade)))
                draw_items.append((z_avg, "face", pts2, shaded))
            else:
                draw_items.append((z_avg, "line", pts2, rgb))

    # Painter's sort back-to-front (smaller z first)
    draw_items.sort(key=lambda it: it[0])
    for _, kind, pts2, col in draw_items:
        if kind == "face":
            draw.polygon(pts2, fill=col, outline=(max(0, col[0] - 25), max(0, col[1] - 25), max(0, col[2] - 25)))
        else:
            draw.line(pts2, fill=col, width=1)

    return img


def build_contact_sheet(items: list[tuple[str, str, Image.Image]], out_path: Path, cols: int = 5) -> None:
    tw, th = 180, 140
    pad_x, pad_y = 12, 30
    margin, header_h = 16, 30
    rows = (len(items) + cols - 1) // cols

    w = margin * 2 + cols * tw + (cols - 1) * pad_x
    h = margin * 2 + header_h + rows * (th + pad_y)
    sheet = Image.new("RGB", (w, h), (16, 18, 24))
    draw = ImageDraw.Draw(sheet)
    draw.text(
        (margin, 10),
        f"DragonStrike v1.1 - All {len(items)} 3D Polygon Models (MATH.EXE -> Wavefront .OBJ)",
        fill=(235, 225, 195),
    )

    for idx, (title, sub, im) in enumerate(items):
        c = idx % cols
        r = idx // cols
        x0 = margin + c * (tw + pad_x)
        y0 = margin + header_h + r * (th + pad_y)
        draw.rectangle([x0 - 1, y0 - 1, x0 + tw, y0 + th], outline=(65, 74, 92))
        sheet.paste(im, (x0, y0))
        draw.text((x0 + 2, y0 + th + 3), title, fill=(215, 225, 240))
        draw.text((x0 + 2, y0 + th + 15), sub, fill=(145, 160, 180))

    sheet.save(out_path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract DragonStrike v1.1 3D polygon models to .obj/.mtl.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"), help="Original data/ directory")
    parser.add_argument("--output", type=Path, default=Path("extracted/models"), help="Output directory")
    parser.add_argument("--scale", type=float, default=0.01, help="Vertex coordinate scale factor (default 0.01)")
    args = parser.parse_args()

    mimg = load_math_image(args.data_dir / "MATH.EXE")
    pal0 = load_palettes(args.data_dir / "PAL.CMP")[0]

    creatures_dir = args.output / "creatures"
    species_dir = creatures_dir / "species"
    structs_dir = args.output / "structures"
    for d in (creatures_dir, species_dir, structs_dir):
        d.mkdir(parents=True, exist_ok=True)

    write_mtl(pal0, args.output / "palette_pal0.mtl")

    manifest_models = []
    previews: list[tuple[str, str, Image.Image]] = []

    # 1. Load 12 creature color remap tables from CS:0x0bdf
    remaps: dict[int, list[int]] = {}
    for tid, slug, label in DRAGON_SPECIES:
        rptr = struct.unpack_from("<H", mimg, 0x0BDF + tid * 2)[0]
        remaps[tid] = list(mimg[rptr : rptr + 25])

    # 2. Extract 5 dragon wing-flap animation frames (using Red Dragon palette for preview/default, plus species variants)
    dragon_offsets = [0x0D6F, 0x0EB1, 0x0FF3, 0x1135, 0x1277]
    for fidx, off in enumerate(dragon_offsets):
        m = parse_model(mimg, off)
        name = f"dragon_frame{fidx}"
        out_obj = creatures_dir / f"{name}.obj"
        fc, lc = write_obj(m, name, out_obj, "../palette_pal0.mtl", color_remap=remaps[7], scale=args.scale)
        previews.append((name, f"0x{off:04x} v={len(m['vertices'])} f={fc}", render_model_preview(m, pal0, remaps[7], yaw_deg=140, pitch_deg=22)))
        manifest_models.append(
            {
                "name": name,
                "category": "creature_animation",
                "offset": f"0x{off:04x}",
                "output_obj": str(out_obj.relative_to(args.output)),
                "parts": m["num_parts"],
                "vertices": len(m["vertices"]),
                "faces": fc,
                "lines": lc,
                "used_by_types": list(range(12)),
            }
        )

    # Also export frame 1 (wings spread) colored for each of the 12 species
    m_spread = parse_model(mimg, 0x0EB1)
    for tid, slug, label in DRAGON_SPECIES:
        out_obj = species_dir / f"{tid:02d}_{slug}.obj"
        write_obj(m_spread, slug, out_obj, "../../palette_pal0.mtl", color_remap=remaps[tid], scale=args.scale)

    # 3. Extract Beholder (type 12 @ 0x13b9)
    m_beh = parse_model(mimg, 0x13B9)
    beh_obj = creatures_dir / "beholder.obj"
    fc, lc = write_obj(m_beh, "beholder", beh_obj, "../palette_pal0.mtl", scale=args.scale)
    previews.append(("beholder (type 12)", f"0x13b9 v={len(m_beh['vertices'])} f={fc}", render_model_preview(m_beh, pal0, yaw_deg=30, pitch_deg=15)))
    manifest_models.append(
        {
            "name": "beholder",
            "category": "creature",
            "offset": "0x13b9",
            "output_obj": str(beh_obj.relative_to(args.output)),
            "parts": m_beh["num_parts"],
            "vertices": len(m_beh["vertices"]),
            "faces": fc,
            "lines": lc,
            "used_by_types": [12],
        }
    )

    # 4. Extract all 19 referenced structures from CS:0x2459 + 1 unreferenced model at 0x30eb
    struct_map: dict[int, list[tuple[int, int]]] = {}
    for t in range(20):
        tid = 60 + t
        arr = struct.unpack_from("<10H", mimg, 0x2459 + t * 20)
        for variant, ptr in enumerate(arr):
            struct_map.setdefault(ptr, []).append((tid, variant))

    all_struct_offs = sorted(set(struct_map.keys()) | {0x30EB})
    for idx, off in enumerate(all_struct_offs):
        next_off = all_struct_offs[idx + 1] if idx + 1 < len(all_struct_offs) else None
        m = parse_model(mimg, off, max_offset=next_off)
        uses = struct_map.get(off, [])
        tids = sorted(set(u[0] for u in uses))
        variants = sorted(set(u[1] for u in uses))
        if not tids:
            name = f"unreferenced_0x{off:04x}"
            label = f"unreferenced @0x{off:04x}"
        else:
            tag = "_".join(str(x) for x in tids)
            suffix = "_destroyed" if variants == [8, 9] else ""
            name = f"struct_t{tag}{suffix}_0x{off:04x}"
            label = f"t{tag}{suffix}"
        out_obj = structs_dir / f"{name}.obj"
        fc, lc = write_obj(m, name, out_obj, "../palette_pal0.mtl", scale=args.scale)
        previews.append((label, f"0x{off:04x} v={len(m['vertices'])} f={fc} l={lc}", render_model_preview(m, pal0)))
        manifest_models.append(
            {
                "name": name,
                "category": "structure" if tids else "unreferenced",
                "offset": f"0x{off:04x}",
                "output_obj": str(out_obj.relative_to(args.output)),
                "parts": m["num_parts"],
                "vertices": len(m["vertices"]),
                "faces": fc,
                "lines": lc,
                "used_by_types": tids,
                "variants": variants,
            }
        )

    build_contact_sheet(previews, args.output / "contact_sheet_models.png", cols=5)

    (args.output / "manifest.json").write_text(
        json.dumps(
            {
                "source": "data/MATH.EXE",
                "scale": args.scale,
                "coordinate_system": "right_handed_y_up_ccw",
                "total_unique_models": len(manifest_models),
                "species_color_variants": len(DRAGON_SPECIES),
                "models": manifest_models,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    print(
        f"Extracted {len(manifest_models)} unique 3D models (+ {len(DRAGON_SPECIES)} species variants) "
        f"to Wavefront .obj/.mtl -> {args.output}"
    )


if __name__ == "__main__":
    main()
