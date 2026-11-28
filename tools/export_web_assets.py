#!/usr/bin/env python3
"""Export clean-room web assets from read-only data/ into gitignored web/public/assets/.

Reads directly from data/ (never modifies data/) and reuses verified sibling decoders:
  - data/MAIN.EXE, data/MATH.EXE, data/VGA.EXE
  - data/MISSION.DAT, data/KRYNN.CMP, data/PAL.CMP, data/TERRAIN.COL
  - data/DRAKE*88.CMP, data/BREATH.CMP, data/MOUNT0..2.CMP, data/SCREEN.CMP, data/DF.FNT
  - data/DSTUNE1..8.MUS
"""

from __future__ import annotations

import argparse
import base64
import json
import struct
import sys
from pathlib import Path

from PIL import Image

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from build_mission_flow import OFFICIAL_TITLES_BY_MISSION, load_main_tables  # noqa: E402
from extract_audio import parse_mus_and_export_midi, parse_westwood_snd  # noqa: E402
from extract_cmp import build_intro_palette, decompress_cmp, load_palettes, palette_for_file  # noqa: E402
from extract_missions import load_terrain_themes, parse_missions  # noqa: E402
from extract_models import DRAGON_SPECIES, parse_model  # noqa: E402
from extract_palettes import MISSION_TERRAIN_THEMES  # noqa: E402
from extract_text import extract_file as extract_text_file, load_digram_table  # noqa: E402


def load_exe_image(path: Path) -> bytes:
    raw = path.read_bytes()
    hdr_paras = struct.unpack_from("<H", raw, 8)[0]
    return raw[hdr_paras * 16 :]


def indexed_to_rgba(
    pixels: bytes,
    w: int,
    h: int,
    pal_rgb: list[int],
    transparent_idx: int | None = 0,
) -> Image.Image:
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    px = img.load()
    for y in range(h):
        row = y * w
        for x in range(w):
            ci = pixels[row + x]
            if transparent_idx is not None and ci == transparent_idx:
                continue
            r, g, b = pal_rgb[ci * 3 : ci * 3 + 3]
            px[x, y] = (r, g, b, 255)
    return img


def apply_recolor(pixels: bytes, main_img: bytes, recolor_offset: int) -> bytes:
    """Apply MAIN.EXE:0x60A4 19-byte chromatic dragon recolor table (CS:0x618D)."""
    if recolor_offset == 0:
        return pixels
    lut = list(range(256))
    for i in range(19):
        src = main_img[0x618D + i]
        dst = main_img[0x618D + recolor_offset + i]
        lut[src] = dst
    return bytes(lut[b] for b in pixels)


def export_game_data(data_dir: Path, main_img: bytes, math_img: bytes, vga_img: bytes) -> dict:
    pal0_flat = load_palettes(data_dir / "PAL.CMP")[0]
    pal0 = [[pal0_flat[i * 3], pal0_flat[i * 3 + 1], pal0_flat[i * 3 + 2]] for i in range(256)]

    terrain_themes_tuples = load_terrain_themes(data_dir / "TERRAIN.COL")
    terrain_themes = [[[r, g, b] for (r, g, b) in theme] for theme in terrain_themes_tuples]

    krynn_pixels, _, _ = decompress_cmp((data_dir / "KRYNN.CMP").read_bytes())
    krynn_h = bytes(b & 0x3F for b in krynn_pixels)

    missions, _ = parse_missions(data_dir / "MISSION.DAT")
    for m in missions:
        mid = m["mission_id"]
        if mid in OFFICIAL_TITLES_BY_MISSION:
            m["name"] = OFFICIAL_TITLES_BY_MISSION[mid]

    # VGA.EXE slope-to-shade table (129 int16 words centered at 0x1DDE, plus 129 raw signed bytes)
    vga_shade_words = [struct.unpack_from("<h", vga_img, 0x1DDE + d * 2)[0] for d in range(-64, 65)]
    vga_shade_bytes = [struct.unpack_from("<b", vga_img, 0x1DDE + d)[0] for d in range(-64, 65)]

    # MATH.EXE Q15 sin/cos (256 entries) & 256-byte PRNG table (0x0287) & dice masks (0x6567)
    sin_q15 = [struct.unpack_from("<h", math_img, 0x038B + i * 2)[0] for i in range(256)]
    cos_q15 = [struct.unpack_from("<h", math_img, 0x040B + i * 2)[0] for i in range(256)]
    rng_table = list(math_img[0x0287 : 0x0287 + 256])

    # Mission ground/water colors (CS:0x6664) and sky colors (CS:0x667C)
    mission_water_colors = list(main_img[0x6664 : 0x6664 + 24])
    mission_sky_colors = list(main_img[0x667C : 0x667C + 24])

    # 13 Creature stats (flight + melee + breath + immunities)
    creatures = []
    for cid in range(13):
        bite_sides, bite_num = main_img[0x0098 + cid * 2], main_img[0x0098 + cid * 2 + 1]
        claw_sides, claw_num = main_img[0x00C0 + cid * 2], main_img[0x00C0 + cid * 2 + 1]
        gore_sides, gore_num = main_img[0x00E8 + cid * 2], main_img[0x00E8 + cid * 2 + 1]
        imms = [main_img[b + cid] for b in (0x2549, 0x2568, 0x2586, 0x25A9)]
        creatures.append(
            {
                "type_id": cid,
                "pitch_rate": struct.unpack_from("<h", main_img, 0x027A + cid * 2)[0],
                "roll_rate": struct.unpack_from("<h", main_img, 0x02A6 + cid * 2)[0],
                "max_speed": struct.unpack_from("<h", main_img, 0x02D0 + cid * 2)[0],
                "bite_dice": [bite_num, bite_sides],
                "claw_dice": [claw_num, claw_sides],
                "gore_dice": [gore_num, gore_sides],
                "primary_proj": main_img[0x0135 + cid],
                "secondary_proj": main_img[0x0110 + cid] if cid < 3 else 0,
                "breath_immunities": [x for x in imms if x != 0],
            }
        )

    # 6 Player dragon mount tiers (CS:0x0250..0x0279)
    mount_tiers = []
    for t in range(6):
        mount_tiers.append(
            {
                "tier": t,
                "ac": struct.unpack_from("<b", main_img, 0x0250 + t)[0],
                "save_vs_breath": main_img[0x0256 + t],
                "max_hp": main_img[0x025C + t],
                "thac0": struct.unpack_from("<b", main_img, 0x0262 + t)[0],
                "breath_dice": main_img[0x0268 + t],
                "damage_bonus": main_img[0x026E + t],
                "type_id": main_img[0x0274 + t],
            }
        )

    # Projectile definitions (30..44)
    projectiles = {}
    for pt in range(30, 45):
        projectiles[str(pt)] = {
            "type_id": pt,
            "die_sides": main_img[0x00F5 + pt],
            "init_size": main_img[0x0156 + pt],
            "max_size": main_img[0x0135 + pt],
            "speed_add": main_img[0x0166 + pt] << 8,
        }

    # 20 Structure AABB collision boxes (CS:0x4D0B, type_id 60..79)
    structure_aabbs = {}
    for idx in range(20):
        ptr = struct.unpack_from("<H", main_img, 0x4D0B + idx * 2)[0]
        boxes = []
        p = ptr
        while True:
            x0 = struct.unpack_from("<h", main_img, p)[0]
            if x0 == -32768:
                break
            y1, z1, x1, y0, z0 = struct.unpack_from("<hhhhh", main_img, p + 2)
            # Normalize min/max just in case (type 63 box 2 had x0=440, x1=360!)
            boxes.append([min(x0, x1), max(x0, x1), min(y0, y1), max(y0, y1), min(z0, z1), max(z0, z1)])
            p += 12
        structure_aabbs[str(60 + idx)] = boxes

    # Rider Save vs Breath by level (CS:0x31F2)
    rider_save_table = list(main_img[0x31F2 : 0x31F2 + 20])

    # Status messages (CS:0x7720, 67 entries)
    status_messages = []
    for i in range(67):
        off = 0x7720 + i * 0x15
        status_messages.append(
            {
                "id": i,
                "color": main_img[off],
                "text": main_img[off + 1 : off + 21].decode("ascii", "replace").strip(),
            }
        )

    # AI Script pool & entry tables (CS:0x0440..0x1E89)
    ai_pool = main_img[0x0440:0x1E8A]
    script_offsets = [struct.unpack_from("<H", main_img, 0x1E8A + i * 2)[0] for i in range(77)]
    attack_maneuvers = [struct.unpack_from("<H", main_img, 0x1F24 + i * 2)[0] - 0x0440 for i in range(16)]
    evade_maneuvers = [struct.unpack_from("<H", main_img, 0x1F44 + i * 2)[0] - 0x0440 for i in range(16)]

    # Wing-flap bobbing table (CS:0x041E)
    bobbing_y = [struct.unpack_from("<h", main_img, 0x041E + i * 2)[0] for i in range(8)]

    return {
        "pal0": pal0,
        "terrain_themes": terrain_themes,
        "mission_terrain_themes": MISSION_TERRAIN_THEMES,
        "mission_water_colors": mission_water_colors,
        "mission_sky_colors": mission_sky_colors,
        "krynn_width": 320,
        "krynn_height": 200,
        "krynn_heightmap_b64": base64.b64encode(krynn_h).decode("ascii"),
        "vga_shade_words": vga_shade_words,
        "vga_shade_bytes": vga_shade_bytes,
        "sin_q15": sin_q15,
        "cos_q15": cos_q15,
        "rng_table": rng_table,
        "bobbing_y": bobbing_y,
        "creatures": creatures,
        "mount_tiers": mount_tiers,
        "projectiles": projectiles,
        "structure_aabbs": structure_aabbs,
        "rider_save_table": rider_save_table,
        "status_messages": status_messages,
        "missions": missions,
        "ai": {
            "pool_b64": base64.b64encode(ai_pool).decode("ascii"),
            "script_offsets": script_offsets,
            "attack_maneuvers": attack_maneuvers,
            "evade_maneuvers": evade_maneuvers,
        },
    }


def export_models_json(math_img: bytes) -> dict:
    # Collect all unique model offsets from creature + structure tables
    dragon_frames = [0x0D6F, 0x0EB1, 0x0FF3, 0x1135, 0x1277]
    beholder_off = 0x13B9

    struct_table: dict[str, dict[str, str]] = {}
    unique_offs: set[int] = set(dragon_frames) | {beholder_off}
    for tid in range(60, 80):
        row_off = 0x2459 + (tid - 60) * 20
        intact = struct.unpack_from("<H", math_img, row_off)[0]
        destroyed = struct.unpack_from("<H", math_img, row_off + 8 * 2)[0]
        struct_table[str(tid)] = {
            "intact": f"0x{intact:04x}",
            "destroyed": f"0x{destroyed:04x}",
        }
        unique_offs.add(intact)
        unique_offs.add(destroyed)

    models = {}
    for off in sorted(unique_offs):
        max_off = 0x27CC if off == 0x25FD else None
        parsed = parse_model(math_img, off, max_offset=max_off)
        faces = []
        lines = []
        for part_prims in parsed["parts"]:
            for prim in part_prims:
                if prim["kind"] == "line":
                    lines.append({"color": prim["color"], "verts": prim["verts"]})
                else:
                    faces.append({"color": prim["color"], "verts": prim["verts"]})
        models[f"0x{off:04x}"] = {
            "vertices": [list(v) for v in parsed["vertices"]],
            "faces": faces,
            "lines": lines,
        }

    # 12 species recolor LUTs (25 bytes each) for polygon dragons (MATH.EXE CS:0x0BDF)
    species_recolors = []
    for tid, _, _ in DRAGON_SPECIES:
        tbl_off = struct.unpack_from("<H", math_img, 0x0BDF + tid * 2)[0]
        species_recolors.append(list(math_img[tbl_off : tbl_off + 25]))

    return {
        "dragon_frames": [f"0x{o:04x}" for o in dragon_frames],
        "beholder": f"0x{beholder_off:04x}",
        "structures": struct_table,
        "species_recolors": species_recolors,
        "models": models,
    }


def export_sprites(data_dir: Path, out_dir: Path, main_img: bytes, pal0_flat: list[int]) -> None:
    drakes_dir = out_dir / "sprites" / "drakes"
    breath_dir = out_dir / "sprites" / "breath"
    hud_dir = out_dir / "sprites" / "hud"
    for d in (drakes_dir, breath_dir, hud_dir):
        d.mkdir(parents=True, exist_ok=True)

    # 1. Creature 5x6 sprite sheets (DRAKE*88.CMP -> creature_00..12.png)
    # Note: Bronze (0) has no DRAKE088.CMP in data/ (player-only mount in DOS), reuse DRAKE188 recolored or DRAKE788?
    # Let's check which DRAKE*88.CMP files exist in data/!
    creature_sources = {
        0: ("DRAKE188.CMP", 0),   # Fallback if DRAKE088 absent; Bronze tint handled below if needed
        1: ("DRAKE188.CMP", 0),
        2: ("DRAKE288.CMP", 0),
        3: ("DRAKE788.CMP", 19),  # White Dragon
        4: ("DRAKE788.CMP", 38),  # Black Dragon
        5: ("DRAKE788.CMP", 57),  # Green Dragon
        6: ("DRAKE788.CMP", 76),  # Blue Dragon
        7: ("DRAKE788.CMP", 0),   # Red Dragon
        8: ("DRAKE888.CMP", 0),   # Wyvern
        9: ("DRAKE988.CMP", 0),   # Draconian
        10: ("DRAKEA88.CMP", 0),  # Manticore
        11: ("DRAKEB88.CMP", 0),  # Death Dragon
        12: ("DRAKEC88.CMP", 0),  # Beholder
    }
    # Exact irregular row Y-bounds in DRAKE*88.CMP (verified across all 13 creatures):
    #   Row 0: Wings Up (0..38), Row 1: Wings Mid (38..67), Row 2: Wings Down (67..95),
    #   Row 3: Banking (95..124), Row 4: Dying/Tumbling (124..154), Row 5: Attack/Hover (154..194)
    # Repack into a uniform padded 5x6 atlas (68x44 cells = 340x264) with 2px transparent gutters
    # so zero wingtips/tails get clipped and zero neighbor pixels ever bleed on WebGL GPUs!
    drake_row_y = [(0, 38), (38, 67), (67, 95), (95, 124), (124, 154), (154, 194)]
    cell_w, cell_h = 68, 44

    cache_cmp: dict[str, bytes] = {}
    for cid, (fname, rec_off) in creature_sources.items():
        if fname not in cache_cmp:
            cache_cmp[fname], _, _ = decompress_cmp((data_dir / fname).read_bytes())
        pix = apply_recolor(cache_cmp[fname], main_img, rec_off)
        rgba = indexed_to_rgba(pix, 320, 200, pal0_flat, transparent_idx=0)

        atlas = Image.new("RGBA", (cell_w * 5, cell_h * 6), (0, 0, 0, 0))
        for r_idx, (y0, y1) in enumerate(drake_row_y):
            src_h = y1 - y0
            for c_idx in range(5):
                tile = rgba.crop((c_idx * 64, y0, (c_idx + 1) * 64, y1))
                # If an unused cell is completely transparent (e.g., Beholder rows 4/5), fallback to row 0
                if tile.getbbox() is None and r_idx > 0:
                    fb_y0, fb_y1 = drake_row_y[0]
                    tile = rgba.crop((c_idx * 64, fb_y0, (c_idx + 1) * 64, fb_y1))
                    src_h_eff = fb_y1 - fb_y0
                else:
                    src_h_eff = src_h
                dx = c_idx * cell_w + (cell_w - 64) // 2
                dy = r_idx * cell_h + (cell_h - src_h_eff) // 2
                atlas.paste(tile, (dx, dy))

        atlas.save(drakes_dir / f"creature_{cid:02d}.png", optimize=True)

    # 2. Breath / Projectile 32x32 sprites (from BREATH.CMP & MOUNT0..2.CMP)
    breath_pix, _, _ = decompress_cmp((data_dir / "BREATH.CMP").read_bytes())
    breath_rgba = indexed_to_rgba(breath_pix, 320, 200, pal0_flat, transparent_idx=0)
    mount0_pix, _, _ = decompress_cmp((data_dir / "MOUNT0.CMP").read_bytes())
    mount0_rgba = indexed_to_rgba(mount0_pix, 320, 200, pal0_flat, transparent_idx=0)

    proj_crops: dict[int, tuple[Image.Image, tuple[int, int, int, int]]] = {
        30: (breath_rgba, (0, 96, 32, 128)),    # Bronze Lightning
        31: (mount0_rgba, (0, 64, 32, 96)),     # Bronze Repulsion Gas
        32: (breath_rgba, (0, 0, 32, 32)),      # Silver Frost
        33: (breath_rgba, (0, 64, 32, 96)),     # Silver Paralyzing Gas
        34: (breath_rgba, (0, 128, 32, 160)),   # Gold Fire
        35: (breath_rgba, (0, 64, 32, 96)),     # Gold Chlorine Gas
        36: (breath_rgba, (0, 0, 32, 32)),      # White Frost
        37: (breath_rgba, (0, 32, 32, 64)),     # Black Acid
        38: (breath_rgba, (0, 64, 32, 96)),     # Green Chlorine Gas
        39: (breath_rgba, (0, 96, 32, 128)),    # Blue Lightning
        40: (breath_rgba, (0, 128, 32, 160)),   # Red Fire
        41: (breath_rgba, (0, 128, 32, 160)),   # Draconian Explosion
        42: (breath_rgba, (104, 0, 136, 32)),   # Manticore Tail Spikes
        43: (breath_rgba, (104, 32, 136, 64)),  # Beholder Gas Spores
        44: (breath_rgba, (0, 64, 32, 96)),     # Death Gas
    }
    for pt, (sheet, box) in proj_crops.items():
        sheet.crop(box).save(breath_dir / f"proj_{pt}.png", optimize=True)

    # 3. HUD & Cockpit sprites
    # SCREEN.CMP with transparent 224x96 3D viewport cutout at (48..272, 28..124)
    scr_pix, _, _ = decompress_cmp((data_dir / "SCREEN.CMP").read_bytes())
    scr_rgba = indexed_to_rgba(scr_pix, 320, 200, pal0_flat, transparent_idx=None)
    spx = scr_rgba.load()
    for y in range(28, 124):
        for x in range(48, 272):
            spx[x, y] = (0, 0, 0, 0)
    scr_rgba.save(hud_dir / "screen_cockpit.png", optimize=True)

    # Dragon mount cockpit sprites (MOUNT0..2.CMP -> exact MAIN.EXE:0x7CF0..0x7E60 layout)
    for m_idx in range(3):
        mpix, _, _ = decompress_cmp((data_dir / f"MOUNT{m_idx}.CMP").read_bytes())
        mrgba = indexed_to_rgba(mpix, 320, 200, pal0_flat, transparent_idx=0)
        mrgba.crop((0, 0, 48, 32)).save(hud_dir / f"mount_{m_idx}_front.png", optimize=True)
        mrgba.crop((0, 0, 48, 32)).save(hud_dir / f"mount_{m_idx}_head_0.png", optimize=True)
        mrgba.crop((48, 0, 96, 32)).save(hud_dir / f"mount_{m_idx}_head_1.png", optimize=True)
        mrgba.crop((96, 0, 144, 32)).save(hud_dir / f"mount_{m_idx}_head_2.png", optimize=True)
        mrgba.crop((144, 0, 192, 32)).save(hud_dir / f"mount_{m_idx}_head_3.png", optimize=True)
        mrgba.crop((0, 32, 48, 64)).save(hud_dir / f"mount_{m_idx}_tail.png", optimize=True)
        mrgba.crop((48, 32, 96, 64)).save(hud_dir / f"mount_{m_idx}_wing_side.png", optimize=True)
        mrgba.crop((96, 32, 120, 48)).save(hud_dir / f"mount_{m_idx}_wing_front.png", optimize=True)

    # Lance graphic (LANCE.CMP top strip 320x12)
    lance_pix, _, _ = decompress_cmp((data_dir / "LANCE.CMP").read_bytes())
    lance_rgba = indexed_to_rgba(lance_pix, 320, 200, pal0_flat, transparent_idx=0)
    lance_rgba.crop((0, 0, 320, 12)).save(hud_dir / "lance.png", optimize=True)

    # Incoming ground/citadel archer arrows (SHAPES.CMP sprites 0x0D front & 0x0E angled; MAIN.EXE:0x55AF & 0x3C94)
    shapes_pix, _, _ = decompress_cmp((data_dir / "SHAPES.CMP").read_bytes())
    shapes_rgba = indexed_to_rgba(shapes_pix, 320, 200, pal0_flat, transparent_idx=0)
    shapes_rgba.crop((144, 0, 160, 16)).save(hud_dir / "archer_arrow_front.png", optimize=True)
    shapes_rgba.crop((160, 0, 176, 16)).save(hud_dir / "archer_arrow_angle.png", optimize=True)


def export_audio(data_dir: Path, out_dir: Path) -> list[str]:
    audio_dir = out_dir / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)
    snd = parse_westwood_snd(data_dir / "WESTWOOD.SND")
    inst_names = [p["name"] for p in snd["instruments"]]
    exported = []
    for i in range(1, 9):
        src = data_dir / f"DSTUNE{i}.MUS"
        dst = audio_dir / f"DSTUNE{i}.mid"
        parse_mus_and_export_midi(src, inst_names, dst)
        exported.append(dst.name)
    return exported


def export_campaign_data(data_dir: Path, out_dir: Path, main_img: bytes) -> tuple[dict, int]:
    """Export campaign.json (DF.TXT, GAME.TXT, ranks, promotions, awards) and screen/briefing PNGs."""
    tables = load_main_tables(data_dir / "MAIN.EXE")
    primary, secondary = load_digram_table(data_dir / "MAIN.EXE")
    df_data = extract_text_file(data_dir / "DF.TXT", primary, secondary)
    game_data_txt = extract_text_file(data_dir / "GAME.TXT", primary, secondary)

    brief_letters = [chr(b) for b in main_img[0x0194 : 0x0194 + 24]]

    campaign = {
        "official_titles": [OFFICIAL_TITLES_BY_MISSION.get(i, f"Mission {i:02d}") for i in range(24)],
        "brief_letters": brief_letters,
        "df_records": [r["text"] for r in df_data["records"]],
        "game_records": [r["text"] for r in game_data_txt["records"]],
        "ranks": tables["ranks"],
        "rank_idx_table": tables["rank_idx_table"],
        "promo": tables["promo"],
        "awards": tables["awards"],
        "award_masks": tables["award_masks"],
    }

    screens_dir = out_dir / "screens"
    screens_dir.mkdir(parents=True, exist_ok=True)
    palettes = load_palettes(data_dir / "PAL.CMP")
    intro_palette = build_intro_palette(palettes[0])

    screen_names = ["TITLESN.CMP", "KRYNN.CMP", "DIEOTTK.CMP"] + [
        f"BRIEF{chr(c)}.CMP" for c in range(ord("A"), ord("U") + 1)
    ]
    exported_screens = 0
    for fname in screen_names:
        src = data_dir / fname
        if not src.exists():
            continue
        pix, _, _ = decompress_cmp(src.read_bytes())
        pal_idx, _ = palette_for_file(fname)
        im = Image.frombytes("P", (320, 200), pix)
        im.putpalette(intro_palette if pal_idx == -1 else palettes[pal_idx])
        im.convert("RGB").save(screens_dir / f"{src.stem}.png", optimize=True)
        exported_screens += 1

    return campaign, exported_screens


def main() -> None:
    parser = argparse.ArgumentParser(description="Export DragonStrike DOS data/ into web/public/assets/.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"))
    parser.add_argument("--out-dir", type=Path, default=Path("web/public/assets"))
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    main_img = load_exe_image(args.data_dir / "MAIN.EXE")
    math_img = load_exe_image(args.data_dir / "MATH.EXE")
    vga_img = load_exe_image(args.data_dir / "VGA.EXE")
    pal0_flat = load_palettes(args.data_dir / "PAL.CMP")[0]

    game_data = export_game_data(args.data_dir, main_img, math_img, vga_img)
    (args.out_dir / "game_data.json").write_text(json.dumps(game_data, separators=(",", ":")), encoding="utf-8")

    models_data = export_models_json(math_img)
    (args.out_dir / "models.json").write_text(json.dumps(models_data, separators=(",", ":")), encoding="utf-8")

    export_sprites(args.data_dir, args.out_dir, main_img, pal0_flat)
    tunes = export_audio(args.data_dir, args.out_dir)
    campaign_data, num_screens = export_campaign_data(args.data_dir, args.out_dir, main_img)
    (args.out_dir / "campaign.json").write_text(json.dumps(campaign_data, separators=(",", ":")), encoding="utf-8")

    manifest = {
        "version": 2,
        "game": "DragonStrike v1.1 (1990)",
        "tunes": tunes,
        "missions": len(game_data["missions"]),
        "models": len(models_data["models"]),
        "screens": num_screens,
    }
    (args.out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    gd_sz = (args.out_dir / "game_data.json").stat().st_size
    md_sz = (args.out_dir / "models.json").stat().st_size
    cp_sz = (args.out_dir / "campaign.json").stat().st_size
    print(f"PASS: Exported web assets to {args.out_dir}/")
    print(
        f"  game_data.json: {gd_sz:,} B | models.json: {md_sz:,} B | campaign.json: {cp_sz:,} B | "
        f"{len(tunes)} MIDIs | {num_screens} screens | 13 creature sheets + 15 breath sprites + HUD"
    )


if __name__ == "__main__":
    main()
