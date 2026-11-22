#!/usr/bin/env python3
"""Extract DragonStrike v1.1 bitmap font (data/DF.FNT).

Outputs:
  - df_fnt_sheet.png    : 128x64 RGBA sprite sheet (16x8 grid of 8x8 cells, white on transparent)
  - df_fnt_preview.png  : Annotated 4x visual inspection sheet with hex/ASCII grid
  - df_fnt.json         : Structured glyph metrics and raw row data
  - df_fnt.bdf          : Standard X11/Adobe BDF bitmap font file
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from PIL import Image, ImageDraw

GLYPH_COUNT = 128
GLYPH_W = 8
GLYPH_H = 8
EXPECTED_SIZE = GLYPH_COUNT * GLYPH_H


def parse_font(raw: bytes) -> list[list[int]]:
    if len(raw) != EXPECTED_SIZE:
        raise ValueError(f"Expected {EXPECTED_SIZE} bytes, got {len(raw)}")
    return [list(raw[i * GLYPH_H : (i + 1) * GLYPH_H]) for i in range(GLYPH_COUNT)]


def glyph_bbox(rows: list[int]) -> dict[str, int] | None:
    xs: list[int] = []
    ys: list[int] = []
    for y, row in enumerate(rows):
        for x in range(GLYPH_W):
            if row & (0x80 >> x):
                xs.append(x)
                ys.append(y)
    if not xs:
        return None
    return {
        "x": min(xs),
        "y": min(ys),
        "width": max(xs) - min(xs) + 1,
        "height": max(ys) - min(ys) + 1,
    }


def write_sheet(glyphs: list[list[int]], out_path: Path) -> None:
    cols, rows_n = 16, 8
    img = Image.new("RGBA", (cols * GLYPH_W, rows_n * GLYPH_H), (0, 0, 0, 0))
    px = img.load()
    for idx, glyph in enumerate(glyphs):
        gx = (idx % cols) * GLYPH_W
        gy = (idx // cols) * GLYPH_H
        for y, byte in enumerate(glyph):
            for x in range(GLYPH_W):
                if byte & (0x80 >> x):
                    px[gx + x, gy + y] = (255, 255, 255, 255)
    img.save(out_path)


def write_preview(glyphs: list[list[int]], out_path: Path, scale: int = 4) -> None:
    cols, rows_n = 16, 8
    cell_w = GLYPH_W * scale + 10
    cell_h = GLYPH_H * scale + 20
    margin_l = 36
    margin_t = 28
    width = margin_l + cols * cell_w + 8
    height = margin_t + rows_n * cell_h + 8

    img = Image.new("RGB", (width, height), (20, 22, 28))
    draw = ImageDraw.Draw(img)

    # Column headers (low nibble 0..F)
    for c in range(cols):
        cx = margin_l + c * cell_w + cell_w // 2 - 3
        draw.text((cx, 8), f"_{c:X}", fill=(140, 160, 190))

    # Row headers (high nibble 0..7)
    for r in range(rows_n):
        ry = margin_t + r * cell_h + cell_h // 2 - 5
        draw.text((8, ry), f"{r:X}_", fill=(140, 160, 190))

    for idx, glyph in enumerate(glyphs):
        c = idx % cols
        r = idx // cols
        x0 = margin_l + c * cell_w
        y0 = margin_t + r * cell_h
        is_populated = any(glyph)
        bg = (34, 38, 48) if is_populated else (25, 27, 33)
        draw.rectangle([x0 + 1, y0 + 1, x0 + cell_w - 2, y0 + cell_h - 2], fill=bg, outline=(55, 62, 78))

        ox = x0 + 5
        oy = y0 + 4
        for y, byte in enumerate(glyph):
            for x in range(GLYPH_W):
                if byte & (0x80 >> x):
                    draw.rectangle(
                        [ox + x * scale, oy + y * scale, ox + (x + 1) * scale - 1, oy + (y + 1) * scale - 1],
                        fill=(245, 225, 165),
                    )

        label = f"{idx:02X}"
        if 32 <= idx <= 126:
            label += f" {chr(idx)}"
        draw.text((x0 + 4, y0 + GLYPH_H * scale + 6), label, fill=(170, 180, 195))

    img.save(out_path)


def write_json(glyphs: list[list[int]], out_path: Path) -> None:
    entries = []
    for idx, rows in enumerate(glyphs):
        bbox = glyph_bbox(rows)
        entries.append(
            {
                "code": idx,
                "hex": f"0x{idx:02x}",
                "char": chr(idx) if 32 <= idx <= 126 else None,
                "empty": bbox is None,
                "bbox": bbox,
                "rows_hex": [f"{b:02x}" for b in rows],
            }
        )
    payload = {
        "source": "data/DF.FNT",
        "glyph_count": GLYPH_COUNT,
        "cell_width": GLYPH_W,
        "cell_height": GLYPH_H,
        "bit_order": "msb_first",
        "populated_count": sum(1 for e in entries if not e["empty"]),
        "glyphs": entries,
    }
    out_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def write_bdf(glyphs: list[list[int]], out_path: Path) -> None:
    lines = [
        "STARTFONT 2.1",
        "FONT -Westwood-DragonStrike-Medium-R-Normal--8-80-75-75-C-80-ISO8859-1",
        "SIZE 8 75 75",
        "FONTBOUNDINGBOX 8 8 0 -1",
        "STARTPROPERTIES 2",
        "FONT_ASCENT 7",
        "FONT_DESCENT 1",
        "ENDPROPERTIES",
        f"CHARS {GLYPH_COUNT}",
    ]
    for idx, rows in enumerate(glyphs):
        name = f"char_{idx:02X}"
        lines.extend(
            [
                f"STARTCHAR {name}",
                f"ENCODING {idx}",
                "SWIDTH 1000 0",
                "DWIDTH 8 0",
                "BBX 8 8 0 -1",
                "BITMAP",
                *[f"{b:02X}" for b in rows],
                "ENDCHAR",
            ]
        )
    lines.append("ENDFONT")
    out_path.write_text("\n".join(lines) + "\n", encoding="ascii")


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract DragonStrike DF.FNT bitmap font.")
    parser.add_argument("--input", type=Path, default=Path("data/DF.FNT"), help="Path to DF.FNT")
    parser.add_argument("--output", type=Path, default=Path("extracted/fonts"), help="Output directory")
    parser.add_argument("--glyphs", action="store_true", help="Also export individual 8x8 glyph PNGs")
    args = parser.parse_args()

    glyphs = parse_font(args.input.read_bytes())
    args.output.mkdir(parents=True, exist_ok=True)

    write_sheet(glyphs, args.output / "df_fnt_sheet.png")
    write_preview(glyphs, args.output / "df_fnt_preview.png")
    write_json(glyphs, args.output / "df_fnt.json")
    write_bdf(glyphs, args.output / "df_fnt.bdf")

    if args.glyphs:
        glyph_dir = args.output / "glyphs"
        glyph_dir.mkdir(parents=True, exist_ok=True)
        for idx, rows in enumerate(glyphs):
            img = Image.new("RGBA", (GLYPH_W, GLYPH_H), (0, 0, 0, 0))
            px = img.load()
            for y, byte in enumerate(rows):
                for x in range(GLYPH_W):
                    if byte & (0x80 >> x):
                        px[x, y] = (255, 255, 255, 255)
            img.save(glyph_dir / f"{idx:03d}_0x{idx:02x}.png")

    populated = sum(1 for g in glyphs if any(g))
    print(f"Extracted {len(glyphs)} glyphs ({populated} non-empty) from {args.input} -> {args.output}")


if __name__ == "__main__":
    main()
