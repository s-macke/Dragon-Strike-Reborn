#!/usr/bin/env python3
"""Render a silent 30-second HD (1280x720 @ 30fps) promotional video + README GIF for DragonStrike Reborn.

Uses the exported web/public/assets/ bundle (generated from read-only data/ by export_web_assets.py)
and pipes raw RGB frames directly into ffmpeg.

Outputs (gitignored under extracted/promo/):
  - extracted/promo/dragonstrike_reborn_promo.mp4  (1280x720 @ 30fps H.264, silent, 30s)
  - extracted/promo/dragonstrike_reborn_promo.gif  (540x304 @ 10fps optimized palette, < 7 MB for GitHub README)
  - extracted/promo/preview_strip.png              (contact sheet of key moments for quick visual check)
"""

from __future__ import annotations

import base64
import json
import math
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFont

W, H = 1280, 720
FPS = 30
CONSOLE_H = 112
VP_H = H - CONSOLE_H  # 608 px 3D sky/world viewport

# Internal 3D terrain raster resolution (fast & razor-sharp faceted polygons, scaled cleanly to 1280x608)
R3D_W, R3D_H = 640, 304


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        "/usr/share/fonts/google-noto-vf/NotoSerif[wght].ttf",
        "/usr/share/fonts/abattis-cantarell-fonts/Cantarell-ExtraBold.otf" if bold else "/usr/share/fonts/abattis-cantarell-fonts/Cantarell-Regular.otf",
        "/usr/share/fonts/abattis-cantarell-fonts/Cantarell-Bold.otf" if bold else "/usr/share/fonts/abattis-cantarell-fonts/Cantarell-Medium.otf",
        "/usr/share/fonts/aajohan-comfortaa-fonts/Comfortaa-Bold.otf" if bold else "/usr/share/fonts/aajohan-comfortaa-fonts/Comfortaa-Regular.otf",
        "/usr/share/fonts/liberation-serif/LiberationSerif-Bold.ttf" if bold else "/usr/share/fonts/liberation-serif/LiberationSerif-Regular.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            f = ImageFont.truetype(path, size)
            if bold and "[wght]" in path:
                try:
                    f.set_variation_by_axes([700])
                except Exception:
                    pass
            return f
    return ImageFont.load_default()


FONT_TITLE = load_font(56, bold=True)
FONT_SUB = load_font(24, bold=False)
FONT_LABEL = load_font(20, bold=True)
FONT_HUD = load_font(15, bold=True)
FONT_SMALL = load_font(13, bold=False)


def ease_in_out(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def crop_heightmap(krynn: bytes, mx: int, my: int) -> list[list[int]]:
    x0, y0 = mx - 32, my - 32
    grid = [[0] * 64 for _ in range(64)]
    for r in range(64):
        sy = y0 + r
        for c in range(64):
            sx = x0 + c
            if 0 <= sx < 320 and 0 <= sy < 200:
                grid[r][c] = krynn[sy * 320 + sx] & 0x3F
    return grid


def rot_cam(x: float, y: float, z: float, cy: float, sy: float, cp: float, sp: float, cr: float, sr: float) -> tuple[float, float, float]:
    x1 = cy * x - sy * z
    z1 = cy * z + sy * x
    z2 = cp * z1 - sp * y
    y2 = cp * y + sp * z1
    y3 = cr * y2 - sr * x1
    x3 = cr * x1 + sr * y2
    return (x3, y3, z2)


def clip_near(pts: list[tuple[float, float, float]], z_near: float = 16.0) -> list[tuple[float, float, float]]:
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


class MissionScene3D:
    """Fast painter's-algorithm faceted 3D terrain + 3D polygon structures + 2D creature sprites."""

    def __init__(self, game_data: dict, models_bundle: dict, assets_dir: Path, mission_id: int):
        self.gd = game_data
        self.models = models_bundle
        self.assets_dir = assets_dir
        self.mid = mission_id
        self.mission = game_data["missions"][mission_id]
        krynn = base64.b64decode(game_data["krynn_heightmap_b64"])
        self.hmap = crop_heightmap(krynn, self.mission["map_center"]["x"], self.mission["map_center"]["y"])

        theme_idx = game_data["mission_terrain_themes"][mission_id]
        self.theme_pal = [tuple(c) for c in game_data["terrain_themes"][theme_idx]]
        self.pal0 = [tuple(c) for c in game_data["pal0"]]
        self.water_rgb = self.pal0[game_data["mission_water_colors"][mission_id]]
        self.sky_rgb = self.pal0[game_data["mission_sky_colors"][mission_id]]
        self.shade_words = game_data["vga_shade_words"]
        self.shade_bytes = game_data["vga_shade_bytes"]

        # Precompute 63x63 cell triangles in render units (rx, y, rz) with BOTH HD and Retro colors
        self.cells = []
        for r in range(63):
            zN = (32 - r) * 4096.0
            zS = (32 - (r + 1)) * 4096.0
            zC = (zN + zS) * 0.5
            for c in range(63):
                xW = (c - 32) * 4096.0
                xE = (c + 1 - 32) * 4096.0
                xC = (xW + xE) * 0.5
                sNW = (self.hmap[r][c] - 15) << 8
                sNE = (self.hmap[r][c + 1] - 15) << 8
                sSW = (self.hmap[r + 1][c] - 15) << 8
                sSE = (self.hmap[r + 1][c + 1] - 15) << 8
                if sNW <= 0 and sNE <= 0 and sSW <= 0 and sSE <= 0:
                    continue
                sC = (((sNW + sNE) >> 1) + ((sSW + sSE) >> 1)) >> 1
                vNW = (xW, max(0.0, float(sNW)), zN)
                vNE = (xE, max(0.0, float(sNE)), zN)
                vSW = (xW, max(0.0, float(sSW)), zS)
                vSE = (xE, max(0.0, float(sSE)), zS)
                vC = (xC, max(0.0, float(sC)), zC)

                tris = [
                    (vNW, vC, vNE, max(sNW, sNE, sC), sNW - sNE, (((sNW + sNE) >> 1) - sC) << 1),
                    (vNE, vC, vSE, max(sNE, sSE, sC), (sC - ((sNE + sSE) >> 1)) << 1, sNE - sSE),
                    (vSE, vC, vSW, max(sSW, sSE, sC), sSW - sSE, (sC - ((sSW + sSE) >> 1)) << 1),
                    (vSW, vC, vNW, max(sNW, sSW, sC), (((sNW + sSW) >> 1) - sC) << 1, sNW - sSW),
                ]
                baked = []
                for va, vb, vc, mh, sdx, sdz in tris:
                    if mh <= 0:
                        continue
                    col_hd = self._shade_hd_normal(va, vb, vc, mh)
                    col_ret = self._shade_retro(mh, sdx)
                    sloped = (va[1] != vb[1]) or (vb[1] != vc[1])
                    baked.append((va, vb, vc, col_hd, col_ret, sloped))
                if baked:
                    self.cells.append((xC, zC, baked))

        # Preload creature sprite sheets
        self.drake_sheets: dict[int, Image.Image] = {}
        for cid in (0, 1, 2, 3, 6, 7):
            p = assets_dir / f"sprites/drakes/creature_{cid:02d}.png"
            if p.exists():
                self.drake_sheets[cid] = Image.open(p).convert("RGBA")

        self.proj_sprites: dict[int, Image.Image] = {}
        for pid in (30, 32, 34, 40):
            p = assets_dir / f"sprites/breath/proj_{pid}.png"
            if p.exists():
                self.proj_sprites[pid] = Image.open(p).convert("RGBA")

    def _shade_hd_normal(
        self,
        va: tuple[float, float, float],
        vb: tuple[float, float, float],
        vc: tuple[float, float, float],
        max_h: int,
    ) -> tuple[int, int, int]:
        """Exact match to web/src/render/TerrainMesh.ts true 3D normal Lambertian lighting across TERRAIN.COL."""
        ax, ay, az = vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]
        bx, by, bz = vc[0] - va[0], vc[1] - va[1], vc[2] - va[2]
        nx = ay * bz - az * by
        ny = az * bx - ax * bz
        nz = ax * by - ay * bx
        if ny < 0:
            nx, ny, nz = -nx, -ny, -nz
        nlen = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
        nx /= nlen
        ny /= nlen
        nz /= nlen

        # NW-high oblique sun (in +Z=North coordinates)
        slen = math.sqrt(0.72 * 0.72 + 0.44 * 0.44 + 0.53 * 0.53)
        ndl = nx * (-0.72 / slen) + ny * (0.44 / slen) + nz * (0.53 / slen)
        centered = (ndl - 0.44) * 2.35
        avg_y = (va[1] + vb[1] + vc[1]) / 3.0
        elev_boost = max(-0.10, min(0.16, (avg_y - 2500.0) / 36000.0))

        band_base = 0 if max_h <= 0x0800 else (16 if max_h <= 0x0C00 else 32)
        lo = band_base + 1
        hi = min(len(self.theme_pal) - 1, band_base + 15)
        t = max(0.0, min(1.0, (centered + 1.0) * 0.5 + elev_boost))
        f_idx = lo + t * (hi - lo)
        i0 = int(f_idx)
        i1 = min(hi, i0 + 1)
        frac = f_idx - i0
        c0, c1 = self.theme_pal[i0], self.theme_pal[i1]
        return (
            int(c0[0] + (c1[0] - c0[0]) * frac),
            int(c0[1] + (c1[1] - c0[1]) * frac),
            int(c0[2] + (c1[2] - c0[2]) * frac),
        )

    def _shade_retro(self, max_h: int, sdx: int) -> tuple[int, int, int]:
        d = (sdx >> 4) if sdx >= 0 else -((-sdx) >> 4)
        d = max(-64, min(64, d))
        shade = max(-7, min(7, self.shade_bytes[d + 64]))
        band = 8 if max_h <= 0x0800 else (24 if max_h <= 0x0C00 else 40)
        idx = max(1, min(len(self.theme_pal) - 1, band + shade))
        return self.theme_pal[idx]

    def render_view(
        self,
        cam_x: float,
        cam_y: float,
        cam_z: float,
        yaw_rad: float,
        pitch_rad: float,
        roll_rad: float,
        width: int,
        height: int,
        fov_scale: float = 0.88,
        retro: bool = False,
        extra_sprites: list[dict] | None = None,
        extra_models: list[dict] | None = None,
    ) -> Image.Image:
        img = Image.new("RGB", (width, height), self.sky_rgb)
        draw = ImageDraw.Draw(img)

        cx_scr = width * 0.5
        cy_scr = height * 0.5
        focal = width * fov_scale

        cy, sy = math.cos(yaw_rad), math.sin(yaw_rad)
        cp, sp = math.cos(pitch_rad), math.sin(pitch_rad)
        cr, sr = math.cos(-roll_rad), math.sin(-roll_rad)

        # 1. Horizon sea half-plane (tilted by pitch & roll)
        sea_q = [(-220000, -40, 220000), (220000, -40, 220000), (220000, -40, 200), (-220000, -40, 200)]
        cpts = [rot_cam(x, y, z, 1.0, 0.0, cp, sp, cr, sr) for x, y, z in sea_q]
        clipped = clip_near(cpts, 20.0)
        if len(clipped) >= 3:
            spts = [(cx_scr + (p[0] * focal) / p[2], cy_scr - (p[1] * focal) / p[2]) for p in clipped]
            draw.polygon(spts, fill=self.water_rgb)

        cam_rx = cam_x * 2.0
        cam_rz = cam_z * 2.0
        max_dist2 = (115000.0 if not retro else 68000.0) ** 2

        # 2. Painter's-sorted terrain cells in front of camera
        vis_cells = []
        fx = math.sin(yaw_rad)
        fz = math.cos(yaw_rad)
        for xc, zc, baked in self.cells:
            dx = xc - cam_rx
            dz = zc - cam_rz
            d2 = dx * dx + dz * dz
            if d2 > max_dist2:
                continue
            # Quick frustum dot product check (generous margin for cell width)
            if dx * fx + dz * fz < -5000.0:
                continue
            vis_cells.append((d2, baked))
        vis_cells.sort(key=lambda item: item[0], reverse=True)

        fog_start = 12000.0
        fog_end = 105000.0
        sr_sky, sg_sky, sb_sky = self.sky_rgb

        for d2, baked in vis_cells:
            fog_t = 0.0
            if not retro and d2 > fog_start * fog_start:
                dist = math.sqrt(d2)
                fog_t = max(0.0, min(0.84, (dist - fog_start) / (fog_end - fog_start)))
            for va, vb, vc, col_hd, col_ret, sloped in baked:
                pa = rot_cam(va[0] - cam_rx, va[1] - cam_y, va[2] - cam_rz, cy, sy, cp, sp, cr, sr)
                pb = rot_cam(vb[0] - cam_rx, vb[1] - cam_y, vb[2] - cam_rz, cy, sy, cp, sp, cr, sr)
                pc = rot_cam(vc[0] - cam_rx, vc[1] - cam_y, vc[2] - cam_rz, cy, sy, cp, sp, cr, sr)
                if pa[2] <= 16.0 and pb[2] <= 16.0 and pc[2] <= 16.0:
                    continue
                cl = clip_near([pa, pb, pc], 16.0)
                if len(cl) < 3:
                    continue
                spts = [(cx_scr + (p[0] * focal) / p[2], cy_scr - (p[1] * focal) / p[2]) for p in cl]
                col = col_ret if retro else col_hd
                if fog_t > 0.01:
                    col = (
                        int(col[0] + (sr_sky - col[0]) * fog_t),
                        int(col[1] + (sg_sky - col[1]) * fog_t),
                        int(col[2] + (sb_sky - col[2]) * fog_t),
                    )
                if not retro and sloped and fog_t < 0.65:
                    # Subtle dark facet crease matching TerrainMesh.ts edgeLines (opacity 0.24)
                    ea = 0.24 * (1.0 - fog_t / 0.65)
                    edge_col = (
                        int(col[0] * (1.0 - ea) + 18 * ea),
                        int(col[1] * (1.0 - ea) + 14 * ea),
                        int(col[2] * (1.0 - ea) + 10 * ea),
                    )
                    draw.polygon(spts, fill=col, outline=edge_col)
                else:
                    draw.polygon(spts, fill=col)

        # 3. Collect 3D structures & sprites for depth-sorted drawing
        drawables = []
        # Mission structures
        for ent in self.mission["entities"]:
            if ent["type_id"] >= 60:
                ex = ent["pos"]["x"] * 2.0
                ey = float(ent["pos"]["y"])
                ez = ent["pos"]["z"] * 2.0
                cp_e = rot_cam(ex - cam_rx, ey - cam_y, ez - cam_rz, cy, sy, cp, sp, cr, sr)
                if cp_e[2] > 60.0:
                    drawables.append((cp_e[2], "model", ent["type_id"], ex, ey, ez, ent["rot"]["yaw"] * 2.0 * math.pi / 65536.0, None))

        if extra_models:
            for em in extra_models:
                ex, ey, ez = em["x"] * 2.0, float(em["y"]), em["z"] * 2.0
                cp_e = rot_cam(ex - cam_rx, ey - cam_y, ez - cam_rz, cy, sy, cp, sp, cr, sr)
                if cp_e[2] > 40.0:
                    drawables.append((cp_e[2], "raw_model", em["key"], ex, ey, ez, em.get("yaw", 0.0), em.get("recolor")))

        if extra_sprites:
            for sp_ent in extra_sprites:
                ex, ey, ez = sp_ent["x"] * 2.0, float(sp_ent["y"]), sp_ent["z"] * 2.0
                cp_e = rot_cam(ex - cam_rx, ey - cam_y, ez - cam_rz, cy, sy, cp, sp, cr, sr)
                if cp_e[2] > 35.0:
                    drawables.append((cp_e[2], "sprite", sp_ent, cp_e[0], cp_e[1], cp_e[2], 0.0, None))

        drawables.sort(key=lambda item: item[0], reverse=True)

        for item in drawables:
            kind = item[1]
            if kind in ("model", "raw_model"):
                if kind == "model":
                    st_info = self.models["structures"].get(str(item[2]))
                    m_key = st_info["intact"] if st_info else "0x316a"
                    recolor = None
                else:
                    m_key = item[2]
                    recolor = item[7]
                raw_m = self.models["models"].get(m_key)
                if not raw_m:
                    continue
                mx, my, mz, myaw = item[3], item[4], item[5], item[6]
                cm_y, sm_y = math.cos(myaw), math.sin(myaw)
                tverts = []
                for vx, vy, vz in raw_m["vertices"]:
                    wx = mx + cm_y * vx + sm_y * vz
                    wy = my + vy
                    wz = mz - sm_y * vx + cm_y * vz
                    tverts.append(rot_cam(wx - cam_rx, wy - cam_y, wz - cam_rz, cy, sy, cp, sp, cr, sr))
                # Sort faces back-to-front
                f_list = []
                for face in raw_m["faces"]:
                    pts = [tverts[idx] for idx in face["verts"] if idx < len(tverts)]
                    if len(pts) < 3:
                        continue
                    avg_z = sum(p[2] for p in pts) / len(pts)
                    if avg_z <= 20.0:
                        continue
                    cidx = face["color"] & 0xFF
                    if recolor and cidx < len(recolor):
                        cidx = recolor[cidx] & 0xFF
                    f_list.append((avg_z, pts, self.pal0[cidx]))
                f_list.sort(key=lambda f: f[0], reverse=True)
                for _, pts, rgb in f_list:
                    cl = clip_near(pts, 20.0)
                    if len(cl) >= 3:
                        spts = [(cx_scr + (p[0] * focal) / p[2], cy_scr - (p[1] * focal) / p[2]) for p in cl]
                        draw.polygon(spts, fill=rgb)
            elif kind == "sprite":
                sp_ent = item[2]
                px_c, py_c, pz_c = item[3], item[4], item[5]
                sx = cx_scr + (px_c * focal) / pz_c
                sy_p = cy_scr - (py_c * focal) / pz_c
                if sp_ent["kind"] == "creature":
                    sheet = self.drake_sheets.get(sp_ent["type_id"])
                    if not sheet:
                        continue
                    col = sp_ent.get("col", 2)
                    row = sp_ent.get("row", 0)
                    tile = sheet.crop((col * 68, row * 44, (col + 1) * 68, (row + 1) * 44))
                    if sp_ent.get("flip", False):
                        tile = tile.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                    w_px = max(8, int((195.0 * focal) / pz_c))
                    h_px = max(6, int(w_px * (44.0 / 68.0)))
                    if w_px > width * 1.4:
                        continue
                    scaled = tile.resize((w_px, h_px), Image.Resampling.NEAREST)
                    img.paste(scaled, (int(sx - w_px * 0.5), int(sy_p - h_px * 0.5)), scaled)
                elif sp_ent["kind"] == "proj":
                    ps = self.proj_sprites.get(sp_ent["type_id"])
                    if not ps:
                        continue
                    sz_px = max(8, int((sp_ent.get("size", 90.0) * focal) / pz_c))
                    scaled = ps.resize((sz_px, sz_px), Image.Resampling.NEAREST)
                    img.paste(scaled, (int(sx - sz_px * 0.5), int(sy_p - sz_px * 0.5)), scaled)

        return img


def composite_hd_saddle(
    vp_img: Image.Image,
    assets_dir: Path,
    mount_idx: int,
    tick: int,
    roll_rad: float,
    yaw_rad: float,
    lance_x: float,
    lance_y: float,
    status_msg: str,
    breath_ready: bool = True,
    radar_foes: list[tuple[float, float]] | None = None,
) -> Image.Image:
    """Composite our framed widescreen HD saddle: bottom-flush flapping wings, turning head, couched lance & carved console."""
    frame = Image.new("RGB", (W, H), (20, 16, 12))
    vp_up = vp_img.resize((W, VP_H), Image.Resampling.BILINEAR)

    # 1. Perspective couched Dragonlance anchored at saddle rim (exact VGA.EXE:0x0EC4!)
    vp_draw = ImageDraw.Draw(vp_up)
    bob_tbl = [0, 1, 4, 2]
    bob = bob_tbl[(tick // 3) & 3]
    base_x = int(W * (74.0 / 224.0))
    base_y = VP_H + 6
    tip_x = int(W * (lance_x / 224.0))
    tip_y = int(VP_H * ((lance_y + bob * 0.5) / 96.0))
    vp_draw.polygon([(base_x - 28, base_y), (base_x + 28, base_y), (tip_x, tip_y)], fill=(76, 110, 152), outline=(28, 38, 56))
    vp_draw.polygon([(base_x - 16, base_y), (base_x + 16, base_y), (tip_x, tip_y)], fill=(142, 180, 220))
    vp_draw.polygon([(base_x - 7, base_y), (base_x + 7, base_y), (tip_x, tip_y)], fill=(238, 246, 255))
    vp_draw.ellipse([tip_x - 5, tip_y - 5, tip_x + 5, tip_y + 5], fill=(255, 244, 200))

    # 2. Bottom-flush flapping dragon wings & banking head (exact MAIN.EXE:0x7CF0!)
    wf = Image.open(assets_dir / f"sprites/hud/mount_{mount_idx}_wing_front.png").convert("RGBA")
    wf_w, wf_h = 192, 128
    wf_r = wf.resize((wf_w, wf_h), Image.Resampling.NEAREST)
    wf_l = wf_r.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    flap = bob * 10
    roll_shift = int(roll_rad * 38)
    ly = VP_H - wf_h + 6 + max(0, flap - roll_shift)
    ry = VP_H - wf_h + 6 + max(0, flap + roll_shift)
    vp_up.paste(wf_l, (0, ly), wf_l)
    vp_up.paste(wf_r, (W - wf_w, ry), wf_r)

    head_idx = 0
    mirror = False
    if roll_rad > 0.22:
        head_idx = 2
        mirror = True
    elif roll_rad > 0.10:
        head_idx = 1
        mirror = True
    elif roll_rad < -0.22:
        head_idx = 2
    elif roll_rad < -0.10:
        head_idx = 1
    head = Image.open(assets_dir / f"sprites/hud/mount_{mount_idx}_head_{head_idx}.png").convert("RGBA")
    if mirror:
        head = head.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    head_s = head.resize((228, 152), Image.Resampling.NEAREST)
    vp_up.paste(head_s, (W // 2 - 114, VP_H - 148 + bob * 3), head_s)

    frame.paste(vp_up, (0, 0))

    # 3. Carved Solamnic Saddle Console beneath viewport
    draw = ImageDraw.Draw(frame)
    draw.rectangle([0, VP_H, W, H], fill=(26, 20, 15))
    draw.line([(0, VP_H), (W, VP_H)], fill=(182, 142, 68), width=3)

    # Crystal Ball (left)
    ox, oy, orad = 68, VP_H + CONSOLE_H // 2, 42
    draw.ellipse([ox - orad - 4, oy - orad - 4, ox + orad + 4, oy + orad + 4], fill=(142, 108, 46), outline=(224, 186, 102), width=2)
    draw.ellipse([ox - orad, oy - orad, ox + orad, oy + orad], fill=(22, 18, 42))
    draw.ellipse([ox - 24, oy - 24, ox - 6, oy - 8], fill=(56, 46, 90))
    draw.polygon([(ox, oy - 5), (ox + 4, oy + 4), (ox - 4, oy + 4)], fill=(246, 232, 188))
    if radar_foes:
        for fx, fy in radar_foes:
            px = ox + int(fx * (orad - 8))
            py = oy - int(fy * (orad - 8))
            draw.ellipse([px - 4, py - 4, px + 4, py + 4], fill=(255, 76, 54))

    # Left bars: BREATH / POWER / SPEED
    def bar(x: int, y: int, label: str, ratio: float, fill_col: tuple[int, int, int]) -> None:
        draw.text((x, y - 2), label, fill=(220, 194, 138), font=FONT_HUD)
        bx = x + 76
        bw = 140
        draw.rectangle([bx, y + 2, bx + bw, y + 13], fill=(14, 10, 8), outline=(120, 92, 44))
        fw = int((bw - 2) * max(0.0, min(1.0, ratio)))
        if fw > 0:
            draw.rectangle([bx + 1, y + 3, bx + 1 + fw, y + 12], fill=fill_col)

    bar(134, VP_H + 18, "BREATH", 1.0 if breath_ready else 0.45, (152, 92, 218))
    bar(134, VP_H + 46, "POWER", 0.86, (218, 166, 56))
    bar(134, VP_H + 74, "SPEED", 0.78, (192, 138, 60))

    # Center carved dragon-voice banner
    draw.rectangle([420, VP_H + 22, 860, VP_H + 64], fill=(16, 12, 9), outline=(150, 116, 54), width=2)
    bbox = draw.textbbox((0, 0), status_msg, font=FONT_LABEL)
    tw = bbox[2] - bbox[0]
    draw.text((640 - tw // 2, VP_H + 31), status_msg, fill=(248, 224, 152), font=FONT_LABEL)
    hint = "HD WIDESCREEN SADDLE  ·  EXACT 36.413 Hz DOS PHYSICS"
    hb = draw.textbbox((0, 0), hint, font=FONT_SMALL)
    draw.text((640 - (hb[2] - hb[0]) // 2, VP_H + 76), hint, fill=(164, 146, 114), font=FONT_SMALL)

    # Sculpted 4-way N / W + E / S Compass Cross
    cx_c, cy_c = 944, VP_H + CONSOLE_H // 2
    draw.ellipse([cx_c - 34, cy_c - 34, cx_c + 34, cy_c + 34], fill=(24, 18, 14), outline=(150, 116, 56), width=2)
    card = int(((yaw_rad / (2.0 * math.pi)) * 4.0 + 0.5)) & 3
    dirs = [("N", 0, -22, 0), ("E", 20, -1, 1), ("S", 0, 18, 2), ("W", -22, -1, 3)]
    draw.text((cx_c - 4, cy_c - 9), "+", fill=(124, 100, 60), font=FONT_HUD)
    for ch, dx_c, dy_c, idx in dirs:
        col = (255, 232, 136) if idx == card else (106, 90, 68)
        draw.text((cx_c + dx_c - 5, cy_c + dy_c - 7), ch, fill=col, font=FONT_HUD)

    # Right bars: DRAGON / RIDER / SALVE
    bar(1018, VP_H + 18, "DRAGON", 0.92, (64, 168, 82))
    bar(1018, VP_H + 46, "RIDER", 1.0, (196, 52, 46))
    draw.text((1018, VP_H + 72), "SALVE", fill=(220, 194, 138), font=FONT_HUD)
    for k in range(3):
        dx = 1102 + k * 20
        dy = VP_H + 80
        draw.polygon([(dx, dy - 6), (dx + 6, dy), (dx, dy + 6), (dx - 6, dy)], fill=(246, 196, 78), outline=(142, 98, 28))

    return frame


def composite_retro_dos(
    vp_224: Image.Image,
    cockpit_img: Image.Image,
    assets_dir: Path,
    mount_idx: int,
    tick: int,
    status_msg: str,
) -> Image.Image:
    """Render authentic 320x200 4:3 SCREEN.CMP Retro Mode centered inside 1280x720."""
    dos = Image.new("RGB", (320, 200), (0, 0, 0))
    dos.paste(vp_224, (48, 28))

    # Couched lance + wings + head inside 224x96 viewport
    d = ImageDraw.Draw(dos)
    bob = [0, 1, 4, 2][(tick // 3) & 3]
    d.polygon([(48 + 72, 28 + 95), (48 + 79, 28 + 95), (48 + 96, 28 + 46 + bob)], fill=(104, 148, 210))
    d.polygon([(48 + 74, 28 + 95), (48 + 77, 28 + 95), (48 + 96, 28 + 46 + bob)], fill=(255, 255, 255))

    wf = Image.open(assets_dir / f"sprites/hud/mount_{mount_idx}_wing_front.png").convert("RGBA")
    dos.paste(wf.transpose(Image.Transpose.FLIP_LEFT_RIGHT), (48, 108 + bob * 3), wf.transpose(Image.Transpose.FLIP_LEFT_RIGHT))
    dos.paste(wf, (248, 108 + bob * 3), wf)
    hd = Image.open(assets_dir / f"sprites/hud/mount_{mount_idx}_head_0.png").convert("RGBA")
    dos.paste(hd, (136, 92 + bob), hd)

    dos.paste(cockpit_img, (0, 0), cockpit_img)
    d = ImageDraw.Draw(dos)
    d.rectangle([153, 144, 197, 151], fill=(176, 104, 255))
    d.rectangle([153, 160, 192, 167], fill=(232, 176, 48))
    d.rectangle([153, 176, 188, 183], fill=(68, 153, 238))
    d.rectangle([288, 144, 310, 151], fill=(68, 204, 85))
    d.rectangle([288, 160, 310, 167], fill=(224, 72, 72))
    d.text((112, 126), status_msg[:18], fill=(255, 224, 102))

    # Scale 320x200 to crisp 4:3 (960x720) centered on dark stone backdrop
    out = Image.new("RGB", (W, H), (10, 8, 7))
    scaled = dos.resize((960, 720), Image.Resampling.NEAREST)
    out.paste(scaled, ((W - 960) // 2, 0))
    return out


def add_banner_caption(frame: Image.Image, text: str, sub: str = "", alpha: float = 1.0) -> Image.Image:
    if alpha <= 0.02:
        return frame
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    a_bg = int(175 * alpha)
    a_fg = int(255 * alpha)
    d.rectangle([0, 16, W, 94 if sub else 70], fill=(14, 10, 7, a_bg))
    d.line([(0, 16), (W, 16)], fill=(214, 174, 84, a_fg), width=2)
    d.line([(0, 94 if sub else 70), (W, 94 if sub else 70)], fill=(214, 174, 84, a_fg), width=2)
    bb = d.textbbox((0, 0), text, font=FONT_LABEL)
    d.text(((W - (bb[2] - bb[0])) // 2, 26), text, fill=(248, 222, 148, a_fg), font=FONT_LABEL)
    if sub:
        sb = d.textbbox((0, 0), sub, font=FONT_HUD)
        d.text(((W - (sb[2] - sb[0])) // 2, 58), sub, fill=(212, 194, 156, a_fg), font=FONT_HUD)
    return Image.alpha_composite(frame.convert("RGBA"), ov).convert("RGB")


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    assets_dir = root / "web/public/assets"
    out_dir = root / "extracted/promo"
    out_dir.mkdir(parents=True, exist_ok=True)

    game_data = json.loads((assets_dir / "game_data.json").read_text(encoding="utf-8"))
    models_bundle = json.loads((assets_dir / "models.json").read_text(encoding="utf-8"))

    titlesn = Image.open(assets_dir / "screens/TITLESN.png").convert("RGBA")
    # Make black pixels transparent on TITLESN logo strip (top 48px) so it floats cleanly over BRIEFU painting!
    title_logo = titlesn.crop((0, 0, 320, 48))
    tl_px = title_logo.load()
    for yy in range(title_logo.height):
        for xx in range(title_logo.width):
            r, g, b, _ = tl_px[xx, yy]
            if r < 12 and g < 12 and b < 12:
                tl_px[xx, yy] = (0, 0, 0, 0)
    briefu = Image.open(assets_dir / "screens/BRIEFU.png").convert("RGB")
    krynn_map = Image.open(assets_dir / "screens/KRYNN.png").convert("RGB")
    cockpit_img = Image.open(assets_dir / "sprites/hud/screen_cockpit.png").convert("RGBA")
    brief_imgs = [
        Image.open(assets_dir / f"screens/BRIEF{ch}.png").convert("RGB") for ch in ("A", "D", "L", "Q")
    ]

    scene_m01 = MissionScene3D(game_data, models_bundle, assets_dir, 1)   # Snow Blind (Grass + Watchtower)
    scene_m04 = MissionScene3D(game_data, models_bundle, assets_dir, 4)   # Sudden Death (Canyon Mountain Maze)
    scene_m00 = MissionScene3D(game_data, models_bundle, assets_dir, 0)   # Flying Citadel Demo
    scene_m05 = MissionScene3D(game_data, models_bundle, assets_dir, 5)   # Icewall Glacier (Ice)
    scene_m22 = MissionScene3D(game_data, models_bundle, assets_dir, 22)  # Neraka Falls (Dark Brown Peaks)

    mp4_path = out_dir / "dragonstrike_reborn_promo.mp4"
    gif_path = out_dir / "dragonstrike_reborn_promo.gif"

    ffmpeg_cmd = [
        "ffmpeg", "-y",
        "-f", "rawvideo", "-vcodec", "rawvideo",
        "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
        "-i", "-",
        "-an",
        "-c:v", "libopenh264", "-b:v", "3400k",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        str(mp4_path),
    ]
    proc = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None

    total_frames = 900  # 30.0 seconds @ 30 FPS
    preview_frames: list[tuple[str, Image.Image]] = []
    preview_targets = {
        45: "01 Title Reveal",
        175: "02 M01 Snow Blind",
        310: "03 M04 Canyon Maze",
        465: "04 Retro vs HD Wipe",
        600: "05 M05 Icewall",
        720: "06 M22 3D Chase",
        840: "07 Campaign & Map",
    }

    flap_cycle = [0, 1, 2, 1]

    for f in range(total_frames):
        if f < 105:
            # --- SCENE 1 (0.0 - 3.5s): Classic BRIEFU Dragon Duel + Transparent DRAGONSTRIKE Logo Reveal ---
            u = ease_in_out(f / 104.0)
            scale = 1.0 + 0.09 * u
            base = briefu.resize((int(W * scale), int(H * scale)), Image.Resampling.NEAREST)
            frame = Image.new("RGB", (W, H), (10, 7, 5))
            frame.paste(base, ((W - base.width) // 2, (H - base.height) // 2))
            logo_s = title_logo.resize((960, 144), Image.Resampling.NEAREST)
            frame.paste(logo_s, ((W - 960) // 2, 22), logo_s)
            if f < 18:
                frame = ImageEnhance.Brightness(frame).enhance(f / 18.0)
            ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            od = ImageDraw.Draw(ov)
            od.rectangle([0, H - 148, W, H], fill=(12, 8, 6, 215))
            od.line([(120, H - 148), (W - 120, H - 148)], fill=(214, 170, 76, 255), width=2)
            t1 = "DRAGONSTRIKE REBORN"
            b1 = od.textbbox((0, 0), t1, font=FONT_TITLE)
            od.text(((W - (b1[2] - b1[0])) // 2, H - 134), t1, fill=(248, 218, 128, 255), font=FONT_TITLE)
            t2 = "1990 AD&D Dragonlance Classic  ·  Clean-Room WebGL2 Engine"
            b2 = od.textbbox((0, 0), t2, font=FONT_SUB)
            od.text(((W - (b2[2] - b2[0])) // 2, H - 58), t2, fill=(224, 206, 168, 255), font=FONT_SUB)
            frame = Image.alpha_composite(frame.convert("RGBA"), ov).convert("RGB")

        elif f < 240:
            # --- SCENE 2 (3.5 - 8.0s): M01 Snow Blind — Sancrist Isle Flight & White Dragon Dogfight ---
            u = (f - 105) / 135.0
            cam_x = -23600 + u * 4400
            cam_y = 2450 - u * 1050 + math.sin(u * math.pi * 2) * 90
            cam_z = -3400 + u * 4200
            yaw = 0.72 + math.sin(u * math.pi * 1.6) * 0.24
            pitch = 0.14 - u * 0.11
            roll = math.sin(u * math.pi * 2.0) * 0.25

            w_row = flap_cycle[(f // 3) & 3]
            sprites = [
                {"kind": "creature", "type_id": 3, "x": cam_x + 420 + math.sin(u * 4.5) * 160, "y": cam_y - 30 + math.cos(u * 3.2) * 55, "z": cam_z + 490, "col": 3, "row": w_row, "flip": False},
                {"kind": "creature", "type_id": 3, "x": cam_x + 700 - u * 140, "y": cam_y + 115, "z": cam_z + 780, "col": 2, "row": flap_cycle[((f + 4) // 3) & 3], "flip": True},
            ]
            if f > 170:
                pu = (f - 170) / 70.0
                sprites.append({"kind": "proj", "type_id": 30, "x": cam_x + 180 + pu * 420, "y": cam_y - 20, "z": cam_z + 220 + pu * 480, "size": 70 + pu * 95})

            vp = scene_m01.render_view(cam_x, cam_y, cam_z, yaw, pitch, roll, R3D_W, R3D_H, extra_sprites=sprites)
            frame = composite_hd_saddle(
                vp, assets_dir, mount_idx=0, tick=f, roll_rad=roll, yaw_rad=yaw,
                lance_x=96 + math.sin(u * 5.5) * 22, lance_y=46 + math.cos(u * 4.2) * 8,
                status_msg="MISSION 01 — SNOW BLIND" if f < 170 else "LIGHTNING BREATH!",
                breath_ready=(f <= 170),
                radar_foes=[(0.35, 0.55), (0.58, 0.72)],
            )
            frame = add_banner_caption(frame, "HD WIDESCREEN SADDLE  ·  FULL 64×64 TERRAIN", "Flapping Mount Wings · Weighted Couched Dragonlance · Sculpted Compass")

        elif f < 390:
            # --- SCENE 3 (8.0 - 13.0s): M04 Sudden Death — Canyon Mountain Maze (True 3D Normal Shading & Ridge Creases!) ---
            u = (f - 240) / 150.0
            # Dive southward into the dramatic 8,500 ft canyon corridor at x=-4096, then pull up cleanly over the ridge turn!
            cam_x = -4096 + math.sin(u * math.pi * 1.5) * 240
            cam_y = 6700 - u * 1350 + (u * u) * 1450
            cam_z = 13200 - u * 9400
            yaw = math.pi + math.sin(u * math.pi * 1.5) * 0.14
            pitch = 0.12 - u * 0.18
            roll = math.cos(u * math.pi * 1.5) * 0.22

            vp = scene_m04.render_view(cam_x, cam_y, cam_z, yaw, pitch, roll, R3D_W, R3D_H, retro=False)
            frame = composite_hd_saddle(
                vp, assets_dir, mount_idx=0, tick=f, roll_rad=roll, yaw_rad=yaw,
                lance_x=94 + math.sin(u * 4.0) * 12, lance_y=48,
                status_msg="MISSION 04 — SUDDEN DEATH",
                breath_ready=True,
                radar_foes=[],
            )
            frame = add_banner_caption(frame, "CRISP 3D NORMAL-SHADED CANYONS  ·  RIDGE CREASE LINES", "Read Every Slope & Peak Through the Mountain Maze of Krynn")

        elif f < 540:
            # --- SCENE 4 (13.0 - 18.0s): Live Retro 1990 <-> HD Reborn Split-Wipe (Flying Citadel!) ---
            u = (f - 390) / 150.0
            cam_x = -2200 + u * 2600
            cam_y = 6550 + math.sin(u * math.pi) * 340
            cam_z = -7600 + u * 3600
            yaw = 0.54 - u * 0.26
            pitch = -0.05 + math.sin(u * math.pi) * 0.08
            roll = -0.18 + u * 0.36

            w_row = flap_cycle[(f // 3) & 3]
            reds = [
                {"kind": "creature", "type_id": 7, "x": 600 + math.cos(u * 5) * 340, "y": 6780, "z": -3500 + math.sin(u * 5) * 300, "col": 1, "row": w_row, "flip": False},
                {"kind": "creature", "type_id": 7, "x": 140 + math.sin(u * 4) * 260, "y": 6520, "z": -4200, "col": 2, "row": flap_cycle[((f + 2) // 3) & 3], "flip": True},
                {"kind": "creature", "type_id": 7, "x": 1200, "y": 7250, "z": -3100, "col": 0, "row": w_row, "flip": False},
            ]
            vp_hd = scene_m00.render_view(cam_x, cam_y, cam_z, yaw, pitch, roll, R3D_W, R3D_H, retro=False, extra_sprites=reds)
            hd_full = composite_hd_saddle(
                vp_hd, assets_dir, mount_idx=2, tick=f, roll_rad=roll, yaw_rad=yaw,
                lance_x=104 + math.sin(u * 5) * 18, lance_y=45,
                status_msg="FLYING CITADEL ASSAULT",
                radar_foes=[(0.12, 0.62), (-0.28, 0.45), (0.38, 0.7)],
            )
            vp_ret = scene_m00.render_view(cam_x, cam_y, cam_z, yaw, pitch, roll, 224, 96, fov_scale=0.62, retro=True, extra_sprites=reds)
            ret_full = composite_retro_dos(vp_ret, cockpit_img, assets_dir, mount_idx=2, tick=f, status_msg="FLYING CITADEL")

            # Smooth gold vertical wipe sweeping right -> left -> right
            if u < 0.55:
                wipe_t = ease_in_out(min(1.0, max(0.0, (u - 0.08) / 0.45)))
                split_x = int(W * (0.86 - wipe_t * 0.72))
            else:
                wipe_t = ease_in_out(min(1.0, max(0.0, (u - 0.58) / 0.34)))
                split_x = int(W * (0.14 + wipe_t * 0.46))
            frame = hd_full.copy()
            if split_x > 0:
                frame.paste(ret_full.crop((0, 0, split_x, H)), (0, 0))
                d = ImageDraw.Draw(frame)
                d.line([(split_x, 0), (split_x, H)], fill=(246, 212, 112), width=4)
            frame = add_banner_caption(frame, "1-KEY INSTANT TOGGLE [R]  :  1990 DOS 320×200  vs.  HD REBORN", "Authentic SCREEN.CMP Cockpit & Byte-Offset Shading vs. Widescreen HD")

        elif f < 660:
            # --- SCENE 5 (18.0 - 22.0s): M05 Sword Quest — Icewall Glacier (Silver Dragon + Frost Cone) ---
            u = (f - 540) / 120.0
            cam_x = -2600 + u * 3400
            cam_y = 2850 - u * 450 + math.sin(u * math.pi) * 120
            cam_z = -9800 + u * 5800
            yaw = 0.28 + math.sin(u * 2.8) * 0.16
            pitch = 0.10
            roll = 0.16 * math.cos(u * 2.5)
            frost = [
                {"kind": "creature", "type_id": 3, "x": cam_x + 320 + math.sin(u * 4) * 120, "y": cam_y - 90, "z": cam_z + 780, "col": 1, "row": flap_cycle[(f // 3) & 3], "flip": False},
                {"kind": "creature", "type_id": 3, "x": cam_x - 160, "y": cam_y + 60, "z": cam_z + 1050, "col": 3, "row": flap_cycle[((f + 3) // 3) & 3], "flip": True},
                {"kind": "proj", "type_id": 32, "x": cam_x + 120 + u * 260, "y": cam_y - 35, "z": cam_z + 300 + u * 380, "size": 65 + u * 105},
            ]
            vp = scene_m05.render_view(cam_x, cam_y, cam_z, yaw, pitch, roll, R3D_W, R3D_H, extra_sprites=frost)
            frame = composite_hd_saddle(
                vp, assets_dir, mount_idx=1, tick=f, roll_rad=roll, yaw_rad=yaw,
                lance_x=92 + math.cos(u * 4) * 14, lance_y=48, status_msg="MISSION 05 — SWORD QUEST",
                breath_ready=(u < 0.2),
                radar_foes=[(0.18, 0.62), (-0.22, 0.78)],
            )
            frame = add_banner_caption(frame, "ALL 24 MISSIONS & ALL 5 KRYNN BIOMES", "Bronze, Silver & Gold Dragon Mounts · Full AD&D 2e Combat Rules")

        elif f < 780:
            # --- SCENE 6 (22.0 - 26.0s): M22 Neraka Falls (Dark Volcanic Peaks + 3D Polygon Gold Dragon Chase!) ---
            u = (f - 660) / 120.0
            cam_x = -3400 + u * 4400
            cam_y = 3400 - u * 420 + math.sin(u * math.pi) * 110
            cam_z = -7600 + u * 5400
            yaw = 0.44 - u * 0.20
            pitch = 0.10
            roll = -0.15 + math.sin(u * math.pi * 2) * 0.14
            d_frame = models_bundle["dragon_frames"][(f // 3) % 5]
            gold_recolor = models_bundle["species_recolors"][2]
            extra_m = [{"key": d_frame, "x": cam_x + 220, "y": cam_y - 52, "z": cam_z + 320, "yaw": yaw, "recolor": gold_recolor}]
            extra_s = [
                {"kind": "creature", "type_id": 7, "x": cam_x + 540 + math.sin(u * 3.5) * 130, "y": cam_y + 45, "z": cam_z + 940, "col": 0, "row": flap_cycle[(f // 3) & 3], "flip": False},
                {"kind": "proj", "type_id": 34, "x": cam_x + 340 + u * 160, "y": cam_y - 10, "z": cam_z + 520 + u * 320, "size": 85 + u * 40},
            ]
            vp = scene_m22.render_view(cam_x, cam_y, cam_z, yaw, pitch, roll, R3D_W, R3D_H, extra_sprites=extra_s, extra_models=extra_m)
            frame = composite_hd_saddle(
                vp, assets_dir, mount_idx=2, tick=f, roll_rad=roll, yaw_rad=yaw,
                lance_x=108, lance_y=46, status_msg="MISSION 22 — NERAKA FALLS",
                radar_foes=[(0.25, 0.72), (-0.18, 0.55)],
            )
            frame = add_banner_caption(frame, "3D POLYGON STRUCTURES & DRAGONS  ·  26 MATH.EXE MODELS", "55-Opcode AI VM · 77 Original Scripts · 3rd-Person View [V]")

        else:
            # --- SCENE 7 (26.0 - 30.0s): Story Campaign Map of Krynn + Briefings + End Card ---
            u = ease_in_out((f - 780) / 119.0)
            frame = Image.new("RGB", (W, H), (18, 13, 9))
            d = ImageDraw.Draw(frame)

            # Left: Map of Krynn with animated campaign trail
            km = krynn_map.resize((576, 360), Image.Resampling.NEAREST)
            kx, ky = 68, 138
            d.rectangle([kx - 4, ky - 4, kx + 580, ky + 364], outline=(188, 146, 68), width=3)
            frame.paste(km, (kx, ky))
            pts_map = [(33, 89), (68, 103), (92, 180), (127, 105), (165, 73), (216, 41), (246, 76)]
            s_pts = [(kx + int(mx * 576 / 320), ky + int(my * 360 / 200)) for mx, my in pts_map]
            d = ImageDraw.Draw(frame)
            shown = max(1, int(u * len(s_pts)))
            for i in range(shown - 1):
                d.line([s_pts[i], s_pts[i + 1]], fill=(255, 212, 92), width=3)
            for i in range(shown):
                px_m, py_m = s_pts[i]
                d.ellipse([px_m - 6, py_m - 6, px_m + 6, py_m + 6], fill=(255, 72, 48), outline=(255, 240, 180), width=2)

            # Right: 2x2 Briefing Painting Collage
            bx0, by0 = 686, 138
            for idx, bim in enumerate(brief_imgs):
                col_i, row_i = idx % 2, idx // 2
                tw, th = 252, 164
                px_b = bx0 + col_i * (tw + 20)
                py_b = by0 + row_i * (th + 32)
                d.rectangle([px_b - 3, py_b - 3, px_b + tw + 3, py_b + th + 3], outline=(168, 130, 58), width=2)
                frame.paste(bim.resize((tw, th), Image.Resampling.NEAREST), (px_b, py_b))

            t_top = "STORY CAMPAIGN  &  MISSION SELECT"
            bt = d.textbbox((0, 0), t_top, font=FONT_TITLE)
            d.text(((W - (bt[2] - bt[0])) // 2, 34), t_top, fill=(246, 214, 124), font=FONT_TITLE)

            t_bot = "Order of the Crown  ·  Order of the Sword  ·  Order of the Rose"
            bb = d.textbbox((0, 0), t_bot, font=FONT_SUB)
            d.text(((W - (bb[2] - bb[0])) // 2, H - 142), t_bot, fill=(230, 206, 152), font=FONT_SUB)

            t_url = "github.com/s-macke/Dragon-Strike-Reborn"
            bu = d.textbbox((0, 0), t_url, font=FONT_LABEL)
            d.text(((W - (bu[2] - bu[0])) // 2, H - 84), t_url, fill=(250, 224, 146), font=FONT_LABEL)

            if f > total_frames - 18:
                fade = (total_frames - 1 - f) / 18.0
                frame = ImageEnhance.Brightness(frame).enhance(max(0.15, fade))

        proc.stdin.write(frame.tobytes())
        if f in preview_targets:
            preview_frames.append((preview_targets[f], frame.copy()))

    proc.stdin.close()
    _, err = proc.communicate()
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg failed ({proc.returncode}):\n{err.decode(errors='replace')}")

    # Build an optimized 540x304 @ 10fps animated GIF (< 7 MB for fast GitHub inline README playback)
    gif_cmd = [
        "ffmpeg", "-y", "-i", str(mp4_path),
        "-vf", "fps=10,scale=540:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=160[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3",
        str(gif_path),
    ]
    subprocess.run(gif_cmd, check=True, capture_output=True)

    # Save 2x4 contact sheet for instant visual inspection
    sheet = Image.new("RGB", (1280, 1436), (12, 10, 8))
    sd = ImageDraw.Draw(sheet)
    for idx, (lbl, im) in enumerate(preview_frames):
        col_i, row_i = idx % 2, idx // 2
        thumb = im.resize((620, 340), Image.Resampling.BILINEAR)
        ox, oy = 14 + col_i * 632, 14 + row_i * 356
        sheet.paste(thumb, (ox, oy))
        sd.rectangle([ox, oy, ox + 220, oy + 24], fill=(12, 8, 6))
        sd.text((ox + 6, oy + 4), lbl, fill=(248, 220, 132), font=FONT_HUD)
    sheet.save(out_dir / "preview_strip.png", optimize=True)

    mp4_kb = mp4_path.stat().st_size / 1024
    gif_kb = gif_path.stat().st_size / 1024
    print(f"PASS: Rendered silent 30s promo video -> {mp4_path} ({mp4_kb:.0f} KB)")
    print(f"PASS: Rendered optimized GIF          -> {gif_path} ({gif_kb:.0f} KB)")
    print(f"PASS: Rendered preview contact sheet  -> {out_dir / 'preview_strip.png'}")


if __name__ == "__main__":
    main()
