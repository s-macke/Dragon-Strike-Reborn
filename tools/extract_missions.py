#!/usr/bin/env python3
"""Extract DragonStrike v1.1 mission definitions (MISSION.DAT) and 3D terrain heightfields (KRYNN.CMP).

Verified from MAIN.EXE (FUN_1000_63a0, FUN_1000_6892) and MATH.EXE (math_dscc_slot11):
  - data/KRYNN.CMP (320x200) doubles as the world terrain heightfield: low 6 bits (pixel & 0x3F)
    encode elevation 0..63, with sea level = 15 (0x0F): elev = max(0, (h - 15) << 8).
  - Each of the 24 missions in MISSION.DAT specifies a center (map_x, map_y) on KRYNN.CMP,
    from which FUN_1000_6892 crops a 64x64 (4,096-byte) heightfield into DS:0x0152..0x1151.
  - Each mission record is length-prefixed: uint16 size, uint16 map_x, uint16 map_y,
    uint16 entity_count, followed by entity_count * 24-byte entity records.
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path
from PIL import Image, ImageDraw

# Reuse verified CMP decompressor and palette tables from sibling scripts
TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from extract_cmp import decompress_cmp, load_palettes  # noqa: E402
from extract_palettes import (  # noqa: E402
    MISSION_BRIEFING_LETTERS,
    MISSION_TERRAIN_THEMES,
    TERRAIN_THEME_LABELS,
    vga6_to_rgb8,
)

# Verified from MAIN.EXE CS:0x6664 (horizon/sky/ground color byte per mission)
MISSION_SKY_COLORS = [
    227, 11, 11, 11, 11, 105, 11, 11, 229, 11, 11, 227,
    227, 227, 227, 227, 227, 11, 11, 229, 227, 227, 227, 11,
]

# Verified from MAIN.EXE CS:0x6170 & CS:0x617d (creature types 0..12) and MISSION.DAT (>= 60 structures)
ENTITY_TYPES: dict[int, tuple[str, str]] = {
    0: ("Bronze Dragon", "MOUNT0.CMP / DRAKE0*"),
    1: ("Silver Dragon", "MOUNT1.CMP / DRAKE1*"),
    2: ("Gold Dragon", "MOUNT2.CMP / DRAKE2*"),
    3: ("White Dragon", "DRAKE7* (recolor=19)"),
    4: ("Black Dragon", "DRAKE7* (recolor=38)"),
    5: ("Green Dragon", "DRAKE7* (recolor=57)"),
    6: ("Blue Dragon", "DRAKE7* (recolor=76)"),
    7: ("Red Dragon", "DRAKE7* (recolor=0)"),
    8: ("Wyvern", "DRAKE8*"),
    9: ("Draconian", "DRAKE9*"),
    10: ("Manticore", "DRAKEA*"),
    11: ("Death Dragon", "DRAKEB*"),
    12: ("Beholder", "DRAKEC*"),
    60: ("Structure #60 (Tower/Outpost)", "3D polygon"),
    61: ("Structure #61 (Swamp/Outpost)", "3D polygon"),
    62: ("Structure #62", "3D polygon"),
    63: ("Structure #63 (Fortification/Tower)", "3D polygon"),
    64: ("Structure #64", "3D polygon"),
    65: ("Structure #65", "3D polygon"),
    66: ("Structure #66", "3D polygon"),
    69: ("Flying Citadel / Fortress (#69)", "3D polygon"),
    70: ("Structure #70", "3D polygon"),
    71: ("Structure #71", "3D polygon"),
    72: ("Structure #72", "3D polygon"),
    73: ("Structure #73 (Citadel/Keep)", "3D polygon"),
    74: ("Ship #74", "3D polygon"),
    75: ("Ship #75", "3D polygon"),
    76: ("Structure #76 (Fortress/Target)", "3D polygon"),
    77: ("Structure #77 (Ship/Target)", "3D polygon"),
    78: ("Structure #78", "3D polygon"),
    79: ("Structure #79", "3D polygon"),
}

SEA_LEVEL = 15
MAP_W = 320
MAP_H = 200
CROP_SIZE = 64


def load_terrain_themes(terrain_col_path: Path) -> list[list[tuple[int, int, int]]]:
    raw = terrain_col_path.read_bytes()
    trips = [(vga6_to_rgb8(raw[i]), vga6_to_rgb8(raw[i + 1]), vga6_to_rgb8(raw[i + 2])) for i in range(0, 720, 3)]
    return [trips[t * 48 : (t + 1) * 48] for t in range(5)]


def parse_missions(mission_dat_path: Path) -> tuple[list[dict], bytes]:
    raw = mission_dat_path.read_bytes()
    missions = []
    off = 0
    idx = 0
    while off + 8 <= len(raw):
        sz, mx, my, count = struct.unpack_from("<4H", raw, off)
        if sz == 0 or off + sz > len(raw):
            break
        expected = 8 + count * 24
        if sz != expected:
            raise ValueError(f"Mission {idx} size mismatch: header={sz}, expected={expected}")

        entities = []
        for ei in range(count):
            eo = off + 8 + ei * 24
            x, y, z, yaw, pitch, roll, speed, ai_script = struct.unpack_from("<hhhHhhHH", raw, eo)
            team, ac, thac0, hp, b20, breath_dmg, melee_dmg, etype = struct.unpack_from("<BbBBbBBB", raw, eo + 16)
            ename, esprite = ENTITY_TYPES.get(etype, (f"Unknown #{etype}", "unknown"))
            entities.append(
                {
                    "slot": ei,
                    "is_player": ei == 0,
                    "pos": {"x": x, "y": y, "z": z},
                    "rot": {"yaw": yaw, "pitch": pitch, "roll": roll},
                    "speed": speed,
                    "ai_script_id": ai_script,
                    "team": team,
                    "ac": ac,
                    "thac0": thac0,
                    "hp": hp,
                    "stat_b20": b20,
                    "breath_dmg": breath_dmg,
                    "melee_dmg": melee_dmg,
                    "type_id": etype,
                    "type_name": ename,
                    "visual_source": esprite,
                    "is_structure": etype >= 60,
                }
            )

        missions.append(
            {
                "mission_id": idx,
                "name": "Free-For-All Template" if idx == 23 else f"Mission {idx:02d}",
                "file_offset": off,
                "record_size": sz,
                "map_center": {"x": mx, "y": my},
                "crop_box": {"x0": mx - 32, "y0": my - 32, "x1": mx + 31, "y1": my + 31},
                "briefing_letter": MISSION_BRIEFING_LETTERS[idx] if idx < len(MISSION_BRIEFING_LETTERS) else None,
                "terrain_theme": MISSION_TERRAIN_THEMES[idx] if idx < len(MISSION_TERRAIN_THEMES) else 0,
                "terrain_theme_label": TERRAIN_THEME_LABELS[MISSION_TERRAIN_THEMES[idx]] if idx < len(MISSION_TERRAIN_THEMES) else "",
                "sky_color_index": MISSION_SKY_COLORS[idx] if idx < len(MISSION_SKY_COLORS) else 0,
                "entity_count": count,
                "entities": entities,
            }
        )
        off += sz
        idx += 1

    return missions, raw[off:]


def crop_heightfield(krynn_pixels: bytes, x0: int, y0: int) -> tuple[list[int], int]:
    """Crop 64x64 heightfield (pixel & 0x3F) matching MAIN.EXE:0x6892."""
    grid: list[int] = []
    oob_count = 0
    for dy in range(CROP_SIZE):
        yy = y0 + dy
        for dx in range(CROP_SIZE):
            xx = x0 + dx
            if 0 <= xx < MAP_W and 0 <= yy < MAP_H:
                grid.append(krynn_pixels[yy * MAP_W + xx] & 0x3F)
            else:
                oob_count += 1
                grid.append(0)
    return grid, oob_count


def render_shaded_patch(grid: list[int], theme_rgb8: list[tuple[int, int, int]]) -> Image.Image:
    """Render 64x64 heightmap with directional hillshading using its TERRAIN.COL theme."""
    img = Image.new("RGB", (CROP_SIZE, CROP_SIZE))
    px = img.load()
    for y in range(CROP_SIZE):
        for x in range(CROP_SIZE):
            h = grid[y * CROP_SIZE + x]
            if h <= SEA_LEVEL:
                # Deep-to-shallow water gradient
                t = h / SEA_LEVEL
                px[x, y] = (int(10 + 25 * t), int(28 + 62 * t), int(85 + 115 * t))
            else:
                # Directional slope lighting (NW sun)
                h_l = max(SEA_LEVEL, grid[y * CROP_SIZE + max(0, x - 1)])
                h_u = max(SEA_LEVEL, grid[max(0, y - 1) * CROP_SIZE + x])
                h_r = max(SEA_LEVEL, grid[y * CROP_SIZE + min(CROP_SIZE - 1, x + 1)])
                h_d = max(SEA_LEVEL, grid[min(CROP_SIZE - 1, y + 1) * CROP_SIZE + x])
                slope = (h_r - h_l) + (h_d - h_u)
                # Select ramp 0/1/2 by elevation band, shade 0..15 by slope + height
                elev = h - SEA_LEVEL  # 1..48
                ramp = min(2, (elev - 1) // 16)
                shade = max(0, min(15, 7 + elev // 8 - slope // 2))
                px[x, y] = theme_rgb8[ramp * 16 + shade]
    return img


def render_krynn_overlay(krynn_pixels: bytes, krynn_pal: list[int], missions: list[dict], out_path: Path) -> None:
    base = Image.frombytes("P", (MAP_W, MAP_H), krynn_pixels)
    base.putpalette(krynn_pal)
    scale = 2
    img = base.convert("RGB").resize((MAP_W * scale, MAP_H * scale), Image.Resampling.NEAREST)
    draw = ImageDraw.Draw(img)

    # Distinct palette for boxes so overlapping missions stay readable
    box_colors = [
        (255, 80, 80), (255, 220, 60), (80, 255, 140), (80, 220, 255),
        (255, 120, 240), (255, 160, 60), (190, 255, 80), (150, 170, 255),
    ]
    for m in missions:
        mid = m["mission_id"]
        if mid == 23:
            continue  # Same center as Mission 00 (Free-For-All template)
        c = box_colors[mid % len(box_colors)]
        b = m["crop_box"]
        x0 = max(0, b["x0"]) * scale
        y0 = max(0, b["y0"]) * scale
        x1 = min(MAP_W - 1, b["x1"]) * scale
        y1 = min(MAP_H - 1, b["y1"]) * scale
        draw.rectangle([x0, y0, x1, y1], outline=c, width=1)
        cx, cy = m["map_center"]["x"] * scale, m["map_center"]["y"] * scale
        draw.line([cx - 3, cy, cx + 3, cy], fill=(255, 255, 255))
        draw.line([cx, cy - 3, cx, cy + 3], fill=(255, 255, 255))
        draw.text((cx + 3, cy - 5), f"{mid:02d}", fill=(0, 0, 0))
        draw.text((cx + 2, cy - 6), f"{mid:02d}", fill=(255, 255, 255))

    img.save(out_path)


def render_terrain_contact_sheet(patches: list[tuple[dict, Image.Image]], out_path: Path) -> None:
    cols = 6
    rows = (len(patches) + cols - 1) // cols
    scale = 2
    tw = CROP_SIZE * scale
    th = CROP_SIZE * scale
    pad_x, pad_y = 12, 32
    margin, header_h = 16, 30

    w = margin * 2 + cols * tw + (cols - 1) * pad_x
    h = margin * 2 + header_h + rows * (th + pad_y)
    sheet = Image.new("RGB", (w, h), (18, 20, 26))
    draw = ImageDraw.Draw(sheet)
    draw.text(
        (margin, 10),
        "DragonStrike v1.1 - All 24 Mission 64x64 Terrain Heightfields (KRYNN.CMP & 0x3F + TERRAIN.COL)",
        fill=(235, 225, 195),
    )

    for idx, (m, patch) in enumerate(patches):
        c = idx % cols
        r = idx // cols
        x0 = margin + c * (tw + pad_x)
        y0 = margin + header_h + r * (th + pad_y)
        thumb = patch.resize((tw, th), Image.Resampling.NEAREST)
        draw.rectangle([x0 - 1, y0 - 1, x0 + tw, y0 + th], outline=(70, 78, 96))
        sheet.paste(thumb, (x0, y0))
        mc = m["map_center"]
        t = m["terrain_theme"]
        b = m["briefing_letter"]
        draw.text((x0, y0 + th + 3), f"M{m['mission_id']:02d} ({mc['x']},{mc['y']}) b={b}", fill=(210, 220, 235))
        draw.text((x0, y0 + th + 15), f"thm={t} ent={m['entity_count']} h={m['height_stats']['min']}..{m['height_stats']['max']}", fill=(150, 165, 185))

    sheet.save(out_path)


def write_summary_txt(missions: list[dict], out_path: Path) -> None:
    lines = ["# DragonStrike v1.1 — MISSION.DAT Summary (24 missions)\n"]
    for m in missions:
        mc = m["map_center"]
        hs = m["height_stats"]
        lines.append(
            f"## {m['name']} | Map ({mc['x']}, {mc['y']}) | Brief '{m['briefing_letter']}' | "
            f"{m['terrain_theme_label']} | Water {hs['water_pct']}% | h={hs['min']}..{hs['max']}"
        )
        for e in m["entities"]:
            role = "PLAYER" if e["is_player"] else ("STRUCT" if e["is_structure"] else "UNIT  ")
            p = e["pos"]
            lines.append(
                f"  [{e['slot']:2d}] {role} {e['type_name']:<32s} "
                f"pos=({p['x']:6d},{p['y']:5d},{p['z']:6d}) spd={e['speed']:5d} "
                f"ai={e['ai_script_id']:2d} tm={e['team']} AC={e['ac']:3d} THAC0={e['thac0']:2d} "
                f"HP={e['hp']:3d} brth={e['breath_dmg']:2d} mel={e['melee_dmg']:2d}"
            )
        lines.append("")
    out_path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract MISSION.DAT and KRYNN.CMP terrain heightfields.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"), help="Original data/ directory")
    parser.add_argument("--output", type=Path, default=Path("extracted"), help="Base output directory")
    args = parser.parse_args()

    missions_dir = args.output / "missions"
    terrain_dir = args.output / "terrain"
    patch_dir = terrain_dir / "missions"
    missions_dir.mkdir(parents=True, exist_ok=True)
    patch_dir.mkdir(parents=True, exist_ok=True)

    krynn_pixels, _, _ = decompress_cmp((args.data_dir / "KRYNN.CMP").read_bytes())
    palettes = load_palettes(args.data_dir / "PAL.CMP")
    themes = load_terrain_themes(args.data_dir / "TERRAIN.COL")

    # 1. Full 320x200 Krynn heightmap (raw 0..63 and 4x-scaled visual grayscale)
    h_raw = bytes(p & 0x3F for p in krynn_pixels)
    h_vis = bytes((p & 0x3F) * 4 for p in krynn_pixels)
    Image.frombytes("L", (MAP_W, MAP_H), h_raw).save(terrain_dir / "krynn_heightmap_raw.png")
    Image.frombytes("L", (MAP_W, MAP_H), h_vis).save(terrain_dir / "krynn_heightmap_vis.png")

    # 2. Parse MISSION.DAT and crop all 24 64x64 heightfields
    missions, trailing = parse_missions(args.data_dir / "MISSION.DAT")
    contact_patches: list[tuple[dict, Image.Image]] = []

    for m in missions:
        b = m["crop_box"]
        grid, oob = crop_heightfield(krynn_pixels, b["x0"], b["y0"])
        water = sum(1 for v in grid if v <= SEA_LEVEL)
        land = len(grid) - water
        m["height_stats"] = {
            "min": min(grid),
            "max": max(grid),
            "water_cells": water,
            "land_cells": land,
            "water_pct": round(100.0 * water / len(grid), 1),
            "out_of_bounds_cells": oob,
        }

        mid = m["mission_id"]
        Image.frombytes("L", (CROP_SIZE, CROP_SIZE), bytes(grid)).save(patch_dir / f"mission_{mid:02d}_raw.png")
        shaded = render_shaded_patch(grid, themes[m["terrain_theme"]])
        shaded.save(patch_dir / f"mission_{mid:02d}_shaded.png")
        contact_patches.append((m, shaded))

    # 3. Overviews & JSON/text outputs
    render_krynn_overlay(krynn_pixels, palettes[1], missions, terrain_dir / "krynn_missions_map.png")
    render_terrain_contact_sheet(contact_patches, terrain_dir / "contact_sheet_terrain.png")

    (missions_dir / "missions.json").write_text(
        json.dumps(
            {
                "source": "data/MISSION.DAT",
                "heightfield_source": "data/KRYNN.CMP",
                "sea_level": SEA_LEVEL,
                "crop_size": CROP_SIZE,
                "mission_count": len(missions),
                "trailing_bytes_hex": trailing.hex(),
                "missions": missions,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    write_summary_txt(missions, missions_dir / "missions_summary.txt")

    print(
        f"Extracted {len(missions)} missions + 24 terrain heightmaps "
        f"(trailing={len(trailing)} B: {trailing.hex()}) -> {missions_dir} & {terrain_dir}"
    )


if __name__ == "__main__":
    main()
