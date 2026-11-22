#!/usr/bin/env python3
"""Reference Python implementation of DragonStrike v1.1's 3D terrain quadtree renderer.

Faithfully reproduces MATH.EXE (math_dscc_slot11 @ 0x16F7, FUN_1000_4cb3 @ 0x4CB3)
and VGA.EXE (vga_ds3c_slot15 @ 0x1AD2) directly from original data/ assets:
  - data/KRYNN.CMP   : 320x200 terrain heightmap (64x64 mission crop, sea level = 15)
  - data/TERRAIN.COL : Per-mission 48-color (3x16) terrain ramps loaded at DAC 0xD0..0xFF
  - data/PAL.CMP     : Base VGA palette 0
  - data/MISSION.DAT : Mission center (map_x, map_y) & player start pose
  - data/MAIN.EXE    : Mission terrain theme index, ground/water (0x6664) & sky (0x667C) colors
  - data/VGA.EXE     : Slope-to-shade lookup table at CS:0x1DDE (both DOS byte-index quirk
                       and intended word-index smooth Lambertian mode)

Outputs:
  - extracted/terrain/demo_3d_views.png : 2x4 contact sheet comparing DOS-authentic shading
                                          vs smooth Lambertian shading across 4 missions.
"""

from __future__ import annotations

import argparse
import math
import struct
import sys
from pathlib import Path

from PIL import Image, ImageDraw

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from extract_cmp import decompress_cmp, load_palettes  # noqa: E402
from extract_missions import load_terrain_themes, parse_missions  # noqa: E402
from extract_palettes import MISSION_TERRAIN_THEMES  # noqa: E402

VIEW_W = 224
VIEW_H = 96
CENTER_X = VIEW_W // 2  # 112 (maps to screen X=160)
CENTER_Y = VIEW_H // 2  # 48  (maps to screen Y=76)
FOCAL = 128.0
NEAR_Z = 4.0


def load_exe_image(path: Path) -> bytes:
    raw = path.read_bytes()
    hdr_paras = struct.unpack_from("<H", raw, 8)[0]
    return raw[hdr_paras * 16 :]


def crop_mission_heightmap(krynn: bytes, map_x: int, map_y: int) -> list[list[int]]:
    """Crop 64x64 heightmap centered at (map_x, map_y), masked with & 0x3F (MAIN.EXE:0x6892)."""
    x0 = map_x - 32
    y0 = map_y - 32
    grid = [[0] * 64 for _ in range(64)]
    for r in range(64):
        sy = y0 + r
        for c in range(64):
            sx = x0 + c
            if 0 <= sx < 320 and 0 <= sy < 200:
                grid[r][c] = krynn[sy * 320 + sx] & 0x3F
            else:
                grid[r][c] = 0
    return grid


def rotate_world_to_cam(
    x: float,
    y: float,
    z: float,
    yaw_rad: float,
    pitch_rad: float,
    roll_rad: float,
) -> tuple[float, float, float]:
    """Exact MATH.EXE math_dsb0_slot04 (CF=0): Yaw(yaw) -> Pitch(pitch) -> Roll(-roll)."""
    cy, sy = math.cos(yaw_rad), math.sin(yaw_rad)
    cp, sp = math.cos(pitch_rad), math.sin(pitch_rad)
    cr, sr = math.cos(-roll_rad), math.sin(-roll_rad)

    # 1. Yaw (0x61C0)
    x1 = cy * x - sy * z
    z1 = cy * z + sy * x
    y1 = y

    # 2. Pitch (0x621B)
    z2 = cp * z1 - sp * y1
    y2 = cp * y1 + sp * z1
    x2 = x1

    # 3. Roll(-roll) (0x6278)
    y3 = cr * y2 - sr * x2
    x3 = cr * x2 + sr * y2
    z3 = z2
    return (x3, y3, z3)


def clip_polygon_near(pts: list[tuple[float, float, float]], z_near: float = NEAR_Z) -> list[tuple[float, float, float]]:
    """Sutherland-Hodgman clip against Z >= z_near."""
    if not pts:
        return []
    out: list[tuple[float, float, float]] = []
    n = len(pts)
    for i in range(n):
        a = pts[i]
        b = pts[(i + 1) % n]
        a_in = a[2] >= z_near
        b_in = b[2] >= z_near
        if a_in and b_in:
            out.append(b)
        elif a_in and not b_in:
            t = (z_near - a[2]) / (b[2] - a[2])
            out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), z_near))
        elif not a_in and b_in:
            t = (z_near - a[2]) / (b[2] - a[2])
            out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), z_near))
            out.append(b)
    return out


def shade_triangle(
    max_h: int,
    slope_dx: int,
    leaf_shift: int,
    water_color: int,
    vga_img: bytes,
    dos_quirk: bool = True,
) -> int:
    """Exact MATH.EXE:0x4E92 + VGA.EXE:0x1AD2 (vga_ds3c_slot15) terrain triangle color."""
    if max_h <= 0:
        return water_color
    # Symmetric shift: sign(dx) * (|dx| >> leaf_shift)
    if slope_dx >= 0:
        d = slope_dx >> leaf_shift
    else:
        d = -((-slope_dx) >> leaf_shift)
    d = max(-64, min(64, d))

    if dos_quirk:
        # Exact DOS VGA.EXE:0x1AF0 bug: byte offset d into int16_le table at 0x1DDE, keeping low byte
        shade = struct.unpack_from("<b", vga_img, 0x1DDE + d)[0]
    else:
        # Intended smooth Lambertian curve: word index d into int16_le table at 0x1DDE
        shade = struct.unpack_from("<h", vga_img, 0x1DDE + d * 2)[0]

    if max_h <= 0x0800:
        band = 0xD8
    elif max_h <= 0x0C00:
        band = 0xE8
    else:
        band = 0xF8
    return (band + shade) & 0xFF


def render_terrain_frame(
    hmap: list[list[int]],
    palette: list[tuple[int, int, int]],
    water_color: int,
    sky_color: int,
    vga_img: bytes,
    cam_x: int,
    cam_y: int,
    cam_z: int,
    yaw_bam: int,
    pitch_bam: int,
    roll_bam: int,
    detail: int = 5,
    dos_quirk: bool = True,
) -> Image.Image:
    """Render a 224x96 DragonStrike 3D terrain viewport frame using the exact MATH.EXE quadtree."""
    yaw_rad = yaw_bam * (2.0 * math.pi / 65536.0)
    pitch_rad = pitch_bam * (2.0 * math.pi / 65536.0)
    roll_rad = roll_bam * (2.0 * math.pi / 65536.0)

    img = Image.new("RGB", (VIEW_W, VIEW_H), palette[sky_color])
    draw = ImageDraw.Draw(img)

    # 1. Horizon ground half-plane (FUN_1000_1b6e): tilted by pitch & roll only
    ground_quads = [
        [(-448, 0, 128), (448, 0, 128), (448, -224, 0), (-448, -224, 0)],
        [(448, -224, 0), (448, 0, -128), (-448, 0, -128), (-448, -224, 0)],
    ]
    for q in ground_quads:
        cpts = [rotate_world_to_cam(x, y, z, 0.0, pitch_rad, roll_rad) for x, y, z in q]
        clipped = clip_polygon_near(cpts, 1.0)
        if len(clipped) >= 3:
            spts = [(CENTER_X + (p[0] * FOCAL) / p[2], CENTER_Y - (p[1] * FOCAL) / p[2]) for p in clipped]
            draw.polygon(spts, fill=palette[water_color])

    # 2. Snap camera to nearest 2048-unit terrain grid vertex
    snap_x = (cam_x + 0x0400) & ~0x07FF
    snap_z = (cam_z + 0x0400) & ~0x07FF
    sub_x = (cam_x - snap_x) * 2
    sub_z = (cam_z - snap_z) * 2

    center_col = (snap_x >> 11) + 32
    center_row = 32 - (snap_z >> 11)

    # Pre-rotated up vector (FUN_1000_1b29)
    up_x, up_y, up_z = rotate_world_to_cam(0.0, 1.0, 0.0, yaw_rad, pitch_rad, roll_rad)

    def make_cam_vertex(rx: float, rz: float, raw_h: int) -> tuple[tuple[float, float, float], tuple[float, float, float], int]:
        base = rotate_world_to_cam(rx - sub_x, -float(cam_y), rz - sub_z, yaw_rad, pitch_rad, roll_rad)
        elev = max(0, raw_h)
        disp = (base[0] + up_x * elev, base[1] + up_y * elev, base[2] + up_z * elev)
        return (base, disp, raw_h)

    # Build 9x9 grid vertices (dcol in -4..+4, drow in -4..+4; drow=+1 is South = -Z)
    grid9: list[list[tuple[tuple[float, float, float], tuple[float, float, float], int]]] = []
    for r in range(9):
        row_list = []
        drow = r - 4
        rz = -drow * 4096.0  # +Z = North = decreasing row
        mr = center_row + drow
        for c in range(9):
            dcol = c - 4
            rx = dcol * 4096.0
            mc = center_col + dcol
            raw_cell = hmap[mr][mc] if (0 <= mr < 64 and 0 <= mc < 64) else 0
            raw_h = (raw_cell - 15) << 8
            row_list.append(make_cam_vertex(rx, rz, raw_h))
        grid9.append(row_list)

    def midpoint(v0, v1):
        b0, _, h0 = v0
        b1, _, h1 = v1
        bm = ((b0[0] + b1[0]) * 0.5, (b0[1] + b1[1]) * 0.5, (b0[2] + b1[2]) * 0.5)
        hm = (h0 >> 1) + (h1 >> 1)
        elev = max(0, hm)
        dm = (bm[0] + up_x * elev, bm[1] + up_y * elev, bm[2] + up_z * elev)
        return (bm, dm, hm)

    def centerpoint(nw, ne, sw, se):
        bnw, _, hnw = nw
        bne, _, hne = ne
        bsw, _, hsw = sw
        bse, _, hse = se
        bc = (
            (bnw[0] + bne[0] + bsw[0] + bse[0]) * 0.25,
            (bnw[1] + bne[1] + bsw[1] + bse[1]) * 0.25,
            (bnw[2] + bne[2] + bsw[2] + bse[2]) * 0.25,
        )
        hc = (((hnw + hne) >> 1) + ((hsw + hse) >> 1)) >> 1
        elev = max(0, hc)
        dc = (bc[0] + up_x * elev, bc[1] + up_y * elev, bc[2] + up_z * elev)
        return (bc, dc, hc)

    def emit_tri(va, vb, vc, color_idx: int):
        if color_idx == water_color:
            return
        pa, pb, pc = va[1], vb[1], vc[1]
        if pa[2] <= 0 and pb[2] <= 0 and pc[2] <= 0:
            return
        clipped = clip_polygon_near([pa, pb, pc], NEAR_Z)
        if len(clipped) < 3:
            return
        spts = [(CENTER_X + (p[0] * FOCAL) / p[2], CENTER_Y - (p[1] * FOCAL) / p[2]) for p in clipped]
        draw.polygon(spts, fill=palette[color_idx])

    bp_shift = {6: 4, 4: 3, 2: 2, 0: 0}

    def recurse_quad(nw, ne, sw, se, qcx: float, qcz: float, half_span: float, bp: int, min_bp: int):
        c_vert = centerpoint(nw, ne, sw, se)
        flat = (nw[2] == ne[2] == sw[2] == se[2])
        bp_next = bp - 2

        if bp_next > min_bp and not flat:
            n_mid = midpoint(nw, ne)
            s_mid = midpoint(sw, se)
            w_mid = midpoint(nw, sw)
            e_mid = midpoint(ne, se)
            hs = half_span * 0.5
            children = [
                # (sub_quad_tuple, center_x, center_z)
                ((nw, n_mid, w_mid, c_vert), qcx - hs, qcz + hs),
                ((n_mid, ne, c_vert, e_mid), qcx + hs, qcz + hs),
                ((w_mid, c_vert, sw, s_mid), qcx - hs, qcz - hs),
                ((c_vert, e_mid, s_mid, se), qcx + hs, qcz - hs),
            ]
            # Strict back-to-front painter's order relative to (sub_x, sub_z)
            children.sort(key=lambda item: (item[1] - sub_x) ** 2 + (item[2] - sub_z) ** 2, reverse=True)
            for (c_nw, c_ne, c_sw, c_se), cx, cz in children:
                recurse_quad(c_nw, c_ne, c_sw, c_se, cx, cz, hs, bp_next, min_bp)
            return

        # Leaf quad: 4 triangles fanning from center C
        shift = bp_shift.get(bp_next, 0)
        hnw, hne, hsw, hse, hc = nw[2], ne[2], sw[2], se[2], c_vert[2]

        tris = [
            # North (C, NW, NE)
            (qcx, qcz + half_span * 0.5, c_vert, nw, ne, max(hnw, hne, hc), hnw - hne),
            # South (C, SE, SW)
            (qcx, qcz - half_span * 0.5, c_vert, se, sw, max(hsw, hse, hc), hsw - hse),
            # East (C, NE, SE)
            (qcx + half_span * 0.5, qcz, c_vert, ne, se, max(hne, hse, hc), (hc - ((hne + hse) >> 1)) << 1),
            # West (C, SW, NW)
            (qcx - half_span * 0.5, qcz, c_vert, sw, nw, max(hnw, hsw, hc), (((hnw + hsw) >> 1) - hc) << 1),
        ]
        tris.sort(key=lambda t: (t[0] - sub_x) ** 2 + (t[1] - sub_z) ** 2, reverse=True)
        for _, _, va, vb, vc, max_h, slope_dx in tris:
            col = shade_triangle(max_h, slope_dx, shift, water_color, vga_img, dos_quirk=dos_quirk)
            emit_tri(va, vb, vc, col)

    # 3. Traverse all 64 tiles in concentric back-to-front order (exact 4-ring LOD rules)
    detail_bp_tbl = [6, 6, 6, 6, 4, 2]
    detail_bp = detail_bp_tbl[max(0, min(5, detail))]

    tiles = []
    for tr in range(8):
        for tc in range(8):
            # Tile center in snapped render coords
            dcol_c = (tc - 4) + 0.5
            drow_c = (tr - 4) + 0.5
            tcx = dcol_c * 4096.0
            tcz = -drow_c * 4096.0
            # Ring distance (0 = outermost 28 tiles, 1 = 20, 2 = 12, 3 = center 4)
            ring_dist = max(abs(tc - 3.5), abs(tr - 3.5))
            if ring_dist > 3.0:
                min_bp = detail_bp + 4
            elif ring_dist > 2.0:
                min_bp = detail_bp + 2
            else:
                min_bp = detail_bp
            dist2 = (tcx - sub_x) ** 2 + (tcz - sub_z) ** 2
            tiles.append((dist2, tr, tc, tcx, tcz, min_bp))

    tiles.sort(key=lambda t: t[0], reverse=True)
    for _, tr, tc, tcx, tcz, min_bp in tiles:
        nw = grid9[tr][tc]
        ne = grid9[tr][tc + 1]
        sw = grid9[tr + 1][tc]
        se = grid9[tr + 1][tc + 1]
        # All-water early-out (CS:0x1ED2 == 4)
        if nw[2] <= 0 and ne[2] <= 0 and sw[2] <= 0 and se[2] <= 0:
            continue
        recurse_quad(nw, ne, sw, se, tcx, tcz, 2048.0, 8, min_bp)

    return img


def main() -> None:
    parser = argparse.ArgumentParser(description="Render sample 3D terrain views using DragonStrike's exact quadtree.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"))
    parser.add_argument("--out", type=Path, default=Path("extracted/terrain/demo_3d_views.png"))
    args = parser.parse_args()

    krynn_pixels, _, _ = decompress_cmp((args.data_dir / "KRYNN.CMP").read_bytes())
    pal0_rgb = load_palettes(args.data_dir / "PAL.CMP")[0]
    terrain_themes = load_terrain_themes(args.data_dir / "TERRAIN.COL")
    main_img = load_exe_image(args.data_dir / "MAIN.EXE")
    vga_img = load_exe_image(args.data_dir / "VGA.EXE")
    missions, _ = parse_missions(args.data_dir / "MISSION.DAT")

    def build_pal(m_idx: int) -> list[tuple[int, int, int]]:
        pal = [(pal0_rgb[i * 3], pal0_rgb[i * 3 + 1], pal0_rgb[i * 3 + 2]) for i in range(256)]
        t_idx = MISSION_TERRAIN_THEMES[m_idx]
        for i, rgb in enumerate(terrain_themes[t_idx]):
            pal[0xD0 + i] = rgb
        return pal

    # 5 scenic mission viewpoints covering all 5 TERRAIN.COL themes (looking toward nearby peaks)
    samples = [
        (0,  "M00: Solamnic Grasslands (Theme 2)", None,   None,   0x0C00,  0x0400),
        (5,  "M05: Icewall Glacier (Theme 3)",    (0, 3400, -14000), 0x0000, 0x0A00, -0x0500),
        (19, "M19: Ochre Plains & Peaks (Theme 1)", None, None,   0x0C00,  0x0300),
        (3,  "M03: Dark Forest / Swamp (Theme 4)", None,  None,   0x0B00, -0x0400),
        (22, "M22: Neraka Rock Peaks (Theme 0)",  None,   None,   0x0E00,  0x0300),
    ]

    scale = 2
    cell_w = VIEW_W * scale
    cell_h = VIEW_H * scale
    pad = 14
    hdr_h = 26
    sheet_w = pad * 3 + cell_w * 2
    sheet_h = pad + len(samples) * (cell_h + hdr_h + pad)
    sheet = Image.new("RGB", (sheet_w, sheet_h), (12, 16, 26))
    sdraw = ImageDraw.Draw(sheet)

    for row, (m_idx, label, pos_ovr, yaw_ovr, pitch_bam, roll_bam) in enumerate(samples):
        m = missions[m_idx]
        hmap = crop_mission_heightmap(krynn_pixels, m["map_center"]["x"], m["map_center"]["y"])
        pal = build_pal(m_idx)
        water_col = main_img[0x6664 + m_idx]
        sky_col = main_img[0x667C + m_idx]
        p0 = m["entities"][0]
        if pos_ovr is None:
            cam_x, cam_y, cam_z = p0["pos"]["x"], max(p0["pos"]["y"], 2200), p0["pos"]["z"]
        else:
            cam_x, cam_y, cam_z = pos_ovr
        yaw = p0["rot"]["yaw"] if yaw_ovr is None else yaw_ovr

        for col_idx, (quirk, mode_label) in enumerate([(True, "DOS-Authentic (VGA.EXE byte offset)"), (False, "Intended Word-Indexed Lambertian")]):
            frame = render_terrain_frame(
                hmap, pal, water_col, sky_col, vga_img,
                cam_x, cam_y, cam_z, yaw, pitch_bam, roll_bam,
                detail=5, dos_quirk=quirk,
            )
            up = frame.resize((cell_w, cell_h), Image.Resampling.NEAREST)
            ox = pad + col_idx * (cell_w + pad)
            oy = pad + row * (cell_h + hdr_h + pad)
            sdraw.text((ox, oy + 4), f"{label}  -  {mode_label}", fill=(224, 184, 104))
            sheet.paste(up, (ox, oy + hdr_h))
            sdraw.rectangle([ox - 1, oy + hdr_h - 1, ox + cell_w, oy + hdr_h + cell_h], outline=(60, 80, 120))

    args.out.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(args.out, optimize=True)
    print(f"Wrote {args.out} ({sheet.width}x{sheet.height} px)")


if __name__ == "__main__":
    main()
