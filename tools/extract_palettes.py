#!/usr/bin/env python3
"""Extract DragonStrike v1.1 VGA palettes (data/PAL.CMP and data/TERRAIN.COL).

Verified from MAIN.EXE (0x84a7, 0x84ea, 0xd2ad) and VGA.EXE (0x06d0):
  - PAL.CMP (17,664 B): 23 uncompressed 256-color 6-bit VGA DAC palettes (768 B each).
      index 0 ('0')      : Main game / HUD / sprites / menus / intro logos
      index 1 ('2')      : KRYNN.CMP world map
      index 2..22 ('A'..'U'): BRIEFA.CMP .. BRIEFU.CMP (and TITLE backdrop BRIEFU)
  - TERRAIN.COL (768 B): 5 terrain sub-palettes of 48 colors (144 B each = 3x16 ramps)
      loaded into VGA DAC registers 0xD0..0xFF (208..255), plus 16 unused white padding
      entries at bytes 720..767.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from PIL import Image, ImageDraw

PAL_CMP_COUNT = 23
PAL_SIZE = 768
TERRAIN_THEME_COUNT = 5
TERRAIN_THEME_COLORS = 48
TERRAIN_DAC_BASE = 0xD0

# Per-mission tables verified from MAIN.EXE:
#   CS:0x0194 -> briefing/palette letter ('A'..'U') for missions 0..23
#   CS:0x6694 -> terrain theme index (0..4) for missions 0..23
MISSION_BRIEFING_LETTERS = "LAABCDEFGHICJKLACMNOLPQU"
MISSION_TERRAIN_THEMES = [2, 2, 0, 4, 0, 3, 2, 2, 1, 2, 2, 0, 2, 2, 2, 2, 0, 2, 4, 1, 2, 0, 0, 2]

TERRAIN_THEME_LABELS = [
    "Theme 0 (Earth / Desert / Rock)",
    "Theme 1 (Ochre / Dry Plains)",
    "Theme 2 (Grassland / Forest)",
    "Theme 3 (Ocean / Water / Ice)",
    "Theme 4 (Swamp / Dark Forest)",
]


def vga6_to_rgb8(v: int) -> int:
    """Lossless 6-bit VGA DAC (0..63) -> 8-bit sRGB (0..255) via bit replication."""
    if not 0 <= v <= 63:
        raise ValueError(f"VGA 6-bit channel out of range: {v}")
    return (v << 2) | (v >> 4)


def parse_rgb6_triplets(raw: bytes) -> list[tuple[int, int, int]]:
    if len(raw) % 3 != 0:
        raise ValueError(f"Palette byte length {len(raw)} not divisible by 3")
    return [(raw[i], raw[i + 1], raw[i + 2]) for i in range(0, len(raw), 3)]


def pal_cmp_meta(index: int) -> tuple[str, str]:
    if index == 0:
        return ("0", "Default (HUD / Sprites / Menus)")
    if index == 1:
        return ("2", "KRYNN.CMP (Map of Krynn)")
    letter = chr(ord("A") + (index - 2))
    extra = " (Title Backdrop)" if letter == "U" else ""
    return (letter, f"BRIEF{letter}.CMP{extra}")


def write_gpl(name: str, colors_rgb8: list[tuple[int, int, int]], out_path: Path, columns: int = 16) -> None:
    lines = [
        "GIMP Palette",
        f"Name: {name}",
        f"Columns: {columns}",
        "#",
    ]
    for i, (r, g, b) in enumerate(colors_rgb8):
        lines.append(f"{r:3d} {g:3d} {b:3d}\tIndex {i:3d}")
    out_path.write_text("\n".join(lines) + "\n", encoding="ascii")


def render_pal_cmp_overview(palettes_rgb8: list[list[tuple[int, int, int]]], out_path: Path) -> None:
    cols = 4
    rows = (len(palettes_rgb8) + cols - 1) // cols
    swatch = 10
    grid_w = 16 * swatch
    grid_h = 16 * swatch
    pad_x = 18
    pad_y = 26
    header_h = 28
    margin = 16

    cell_w = grid_w + pad_x
    cell_h = grid_h + pad_y
    width = margin * 2 + cols * cell_w - pad_x
    height = margin * 2 + header_h + rows * cell_h

    img = Image.new("RGB", (width, height), (20, 22, 28))
    draw = ImageDraw.Draw(img)
    draw.text((margin, 12), "DragonStrike v1.1 - PAL.CMP (23 x 256-color VGA Palettes)", fill=(235, 225, 195))

    for idx, colors in enumerate(palettes_rgb8):
        c = idx % cols
        r = idx // cols
        x0 = margin + c * cell_w
        y0 = margin + header_h + r * cell_h
        code, desc = pal_cmp_meta(idx)
        title = f"#{idx:02d} ['{code}'] {desc}"
        draw.text((x0, y0), title[:27], fill=(185, 200, 220))

        gy0 = y0 + 14
        draw.rectangle([x0 - 1, gy0 - 1, x0 + grid_w, gy0 + grid_h], outline=(70, 78, 96))
        for ci, rgb in enumerate(colors):
            sx = x0 + (ci % 16) * swatch
            sy = gy0 + (ci // 16) * swatch
            draw.rectangle([sx, sy, sx + swatch - 1, sy + swatch - 1], fill=rgb)

    img.save(out_path)


def render_terrain_overview(
    themes_rgb8: list[list[tuple[int, int, int]]],
    padding_rgb8: list[tuple[int, int, int]],
    out_path: Path,
) -> None:
    swatch_w = 24
    swatch_h = 20
    margin = 16
    row_gap = 26
    header_h = 34

    width = margin * 2 + 16 * swatch_w + 110
    height = margin * 2 + header_h + len(themes_rgb8) * (3 * swatch_h + row_gap) + (swatch_h + 24)

    img = Image.new("RGB", (width, height), (20, 22, 28))
    draw = ImageDraw.Draw(img)
    draw.text(
        (margin, 12),
        "DragonStrike v1.1 - TERRAIN.COL (5 x 48-color themes -> VGA DAC 0xD0..0xFF)",
        fill=(235, 225, 195),
    )

    y = margin + header_h
    for tidx, colors in enumerate(themes_rgb8):
        missions = [m for m, t in enumerate(MISSION_TERRAIN_THEMES) if t == tidx]
        label = f"{TERRAIN_THEME_LABELS[tidx]}   (missions: {missions})"
        draw.text((margin, y), label, fill=(195, 210, 230))
        y += 14
        for ramp in range(3):
            dac_start = TERRAIN_DAC_BASE + ramp * 16
            draw.text((margin, y + 4), f"DAC 0x{dac_start:02X}-0x{dac_start+15:02X}", fill=(140, 155, 175))
            x0 = margin + 104
            for step in range(16):
                rgb = colors[ramp * 16 + step]
                sx = x0 + step * swatch_w
                draw.rectangle([sx, y, sx + swatch_w - 2, y + swatch_h - 2], fill=rgb, outline=(45, 50, 62))
            y += swatch_h
        y += row_gap - 14

    draw.text((margin, y), "Trailing Padding (bytes 720..767, 16 unused entries)", fill=(150, 160, 175))
    y += 14
    x0 = margin + 104
    for step, rgb in enumerate(padding_rgb8):
        sx = x0 + step * swatch_w
        draw.rectangle([sx, y, sx + swatch_w - 2, y + swatch_h - 2], fill=rgb, outline=(45, 50, 62))

    img.save(out_path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract DragonStrike PAL.CMP and TERRAIN.COL palettes.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"), help="Original data/ directory")
    parser.add_argument("--output", type=Path, default=Path("extracted/palettes"), help="Output directory")
    args = parser.parse_args()

    pal_raw = (args.data_dir / "PAL.CMP").read_bytes()
    if len(pal_raw) != PAL_CMP_COUNT * PAL_SIZE:
        raise ValueError(f"Expected PAL.CMP to be {PAL_CMP_COUNT * PAL_SIZE} bytes, got {len(pal_raw)}")

    terrain_raw = (args.data_dir / "TERRAIN.COL").read_bytes()
    if len(terrain_raw) != PAL_SIZE:
        raise ValueError(f"Expected TERRAIN.COL to be {PAL_SIZE} bytes, got {len(terrain_raw)}")

    args.output.mkdir(parents=True, exist_ok=True)
    gpl_dir = args.output / "gpl"
    gpl_dir.mkdir(parents=True, exist_ok=True)

    # Parse PAL.CMP
    pal_entries_json = []
    palettes_rgb8: list[list[tuple[int, int, int]]] = []
    for idx in range(PAL_CMP_COUNT):
        offset = idx * PAL_SIZE
        raw_trips = parse_rgb6_triplets(pal_raw[offset : offset + PAL_SIZE])
        rgb8_trips = [(vga6_to_rgb8(r), vga6_to_rgb8(g), vga6_to_rgb8(b)) for r, g, b in raw_trips]
        palettes_rgb8.append(rgb8_trips)
        code, desc = pal_cmp_meta(idx)
        pal_entries_json.append(
            {
                "index": idx,
                "code": code,
                "offset": offset,
                "description": desc,
                "unique_colors": len(set(raw_trips)),
                "vga6": [list(t) for t in raw_trips],
                "rgb8": [list(t) for t in rgb8_trips],
                "hex": [f"#{r:02x}{g:02x}{b:02x}" for r, g, b in rgb8_trips],
            }
        )
        write_gpl(f"DragonStrike PAL.CMP #{idx:02d} ({code})", rgb8_trips, gpl_dir / f"pal_{idx:02d}_{code}.gpl")

    # Parse TERRAIN.COL
    terrain_all_6 = parse_rgb6_triplets(terrain_raw)
    terrain_all_8 = [(vga6_to_rgb8(r), vga6_to_rgb8(g), vga6_to_rgb8(b)) for r, g, b in terrain_all_6]

    themes_rgb8: list[list[tuple[int, int, int]]] = []
    themes_json = []
    for tidx in range(TERRAIN_THEME_COUNT):
        start_c = tidx * TERRAIN_THEME_COLORS
        end_c = start_c + TERRAIN_THEME_COLORS
        t6 = terrain_all_6[start_c:end_c]
        t8 = terrain_all_8[start_c:end_c]
        themes_rgb8.append(t8)
        themes_json.append(
            {
                "theme_index": tidx,
                "byte_offset": start_c * 3,
                "dac_start": TERRAIN_DAC_BASE,
                "color_count": TERRAIN_THEME_COLORS,
                "label": TERRAIN_THEME_LABELS[tidx],
                "missions": [m for m, t in enumerate(MISSION_TERRAIN_THEMES) if t == tidx],
                "vga6": [list(t) for t in t6],
                "rgb8": [list(t) for t in t8],
                "hex": [f"#{r:02x}{g:02x}{b:02x}" for r, g, b in t8],
            }
        )
        write_gpl(f"DragonStrike TERRAIN.COL Theme {tidx}", t8, gpl_dir / f"terrain_theme_{tidx}.gpl")
        # Also write full 256-color in-flight composite palette: PAL.CMP[0][0..207] + TERRAIN theme[0..47]
        combined = palettes_rgb8[0][:TERRAIN_DAC_BASE] + t8
        write_gpl(
            f"DragonStrike In-Flight PAL0 + Terrain {tidx}",
            combined,
            gpl_dir / f"inflight_pal0_terrain_{tidx}.gpl",
        )

    padding_6 = terrain_all_6[TERRAIN_THEME_COUNT * TERRAIN_THEME_COLORS :]
    padding_8 = terrain_all_8[TERRAIN_THEME_COUNT * TERRAIN_THEME_COLORS :]

    (args.output / "pal_cmp.json").write_text(
        json.dumps(
            {
                "source": "data/PAL.CMP",
                "palette_count": PAL_CMP_COUNT,
                "colors_per_palette": 256,
                "channel_bits": 6,
                "mission_briefing_letters": list(MISSION_BRIEFING_LETTERS),
                "palettes": pal_entries_json,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    (args.output / "terrain_col.json").write_text(
        json.dumps(
            {
                "source": "data/TERRAIN.COL",
                "theme_count": TERRAIN_THEME_COUNT,
                "colors_per_theme": TERRAIN_THEME_COLORS,
                "dac_load_base": TERRAIN_DAC_BASE,
                "channel_bits": 6,
                "mission_terrain_themes": MISSION_TERRAIN_THEMES,
                "themes": themes_json,
                "trailing_padding": {
                    "byte_offset": 720,
                    "color_count": len(padding_6),
                    "vga6": [list(t) for t in padding_6],
                    "rgb8": [list(t) for t in padding_8],
                },
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    render_pal_cmp_overview(palettes_rgb8, args.output / "pal_cmp_overview.png")
    render_terrain_overview(themes_rgb8, padding_8, args.output / "terrain_col_overview.png")

    print(
        f"Extracted {PAL_CMP_COUNT} palettes from PAL.CMP and "
        f"{TERRAIN_THEME_COUNT} terrain themes (+16 padding) from TERRAIN.COL -> {args.output}"
    )


if __name__ == "__main__":
    main()
