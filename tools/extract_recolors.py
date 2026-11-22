#!/usr/bin/env python3
"""Generate recolored chromatic dragon sprite sheets (White, Black, Green, Blue) from DRAKE7*.CMP.

Verified from MAIN.EXE (FUN_1000_5ff9 @ 0x5ff9, FUN_1000_60a4 @ 0x60a4):
  - CS:0x6170 maps entity types 3..7 (White, Black, Green, Blue, Red) to DRAKE788/768/748.CMP.
  - CS:0x617d provides the recolor table offset into CS:0x618d:
      type 3 (White) -> +19 (0x13)
      type 4 (Black) -> +38 (0x26)
      type 5 (Green) -> +57 (0x39)
      type 6 (Blue)  -> +76 (0x4C)
      type 7 (Red)   ->   0 (base sprite, no remap)
  - Each row at CS:0x618d is 19 bytes (source Red indices -> target dragon indices).
    Note: MAIN.EXE:0x60e8 loops i=0..19 (off-by-one 0x14 vs stride 0x13), accidentally
    re-mapping White's 121 -> 35 on DRAKE788. We apply the intended 19-entry LUT cleanly
    (pass --dos-quirk to reproduce the original 20-step sequential loop verbatim).
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path
from PIL import Image, ImageDraw

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from extract_cmp import HEIGHT, WIDTH, decompress_cmp, load_palettes  # noqa: E402

TABLE_CS_OFFSET = 0x618D
STRIDE = 19

CHROMATIC_DRAGONS = [
    (3, "DRAKE3", "white", "White Dragon", 19),
    (4, "DRAKE4", "black", "Black Dragon", 38),
    (5, "DRAKE5", "green", "Green Dragon", 57),
    (6, "DRAKE6", "blue", "Blue Dragon", 76),
]

SIZES = ["48", "68", "88"]


def load_main_image(main_exe_path: Path) -> bytes:
    raw = main_exe_path.read_bytes()
    hdr = struct.unpack_from("<H", raw, 8)[0] * 16
    return raw[hdr:]


def apply_recolor(pixels: bytes, src_row: list[int], dst_row: list[int], dos_quirk: bool = False) -> bytes:
    if dos_quirk:
        buf = bytearray(pixels)
        for s, d in zip(src_row, dst_row):
            for i, v in enumerate(buf):
                if v == s:
                    buf[i] = d
        return bytes(buf)
    lut = list(range(256))
    for s, d in zip(src_row[:STRIDE], dst_row[:STRIDE]):
        lut[s] = d
    return bytes(lut[b] for b in pixels)


def build_comparison_sheet(rows: list[tuple[str, list[Image.Image]]], out_path: Path) -> None:
    tw, th = 220, 138
    pad_x, pad_y = 10, 22
    margin, header_h = 16, 30
    cols = 3
    w = margin * 2 + cols * tw + (cols - 1) * pad_x
    h = margin * 2 + header_h + len(rows) * (th + pad_y)

    sheet = Image.new("RGB", (w, h), (16, 18, 24))
    draw = ImageDraw.Draw(sheet)
    draw.text(
        (margin, 10),
        "DragonStrike v1.1 - Chromatic Dragon Sprite Recolors (DRAKE7*.CMP + MAIN.EXE:0x618D)",
        fill=(235, 225, 195),
    )

    for r_idx, (title, imgs) in enumerate(rows):
        y0 = margin + header_h + r_idx * (th + pad_y)
        for c_idx, (sz, im) in enumerate(zip(SIZES, imgs)):
            x0 = margin + c_idx * (tw + pad_x)
            thumb = im.convert("RGB").resize((tw, th), Image.Resampling.NEAREST)
            draw.rectangle([x0 - 1, y0 - 1, x0 + tw, y0 + th], outline=(65, 74, 92))
            sheet.paste(thumb, (x0, y0))
            draw.text((x0 + 2, y0 + th + 3), f"{title} ({sz})", fill=(205, 218, 235))

    sheet.save(out_path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate recolored White/Black/Green/Blue dragon sprite sheets.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"), help="Original data/ directory")
    parser.add_argument("--output", type=Path, default=Path("extracted/graphics/drakes"), help="Output directory")
    parser.add_argument("--dos-quirk", action="store_true", help="Reproduce MAIN.EXE 20-step sequential loop quirk")
    args = parser.parse_args()

    mimg = load_main_image(args.data_dir / "MAIN.EXE")
    pal0 = load_palettes(args.data_dir / "PAL.CMP")[0]
    args.output.mkdir(parents=True, exist_ok=True)

    src_row = list(mimg[TABLE_CS_OFFSET : TABLE_CS_OFFSET + (20 if args.dos_quirk else STRIDE)])
    base_pixels: dict[str, bytes] = {}
    red_imgs: list[Image.Image] = []
    for sz in SIZES:
        pix, _, _ = decompress_cmp((args.data_dir / f"DRAKE7{sz}.CMP").read_bytes())
        base_pixels[sz] = pix
        im = Image.frombytes("P", (WIDTH, HEIGHT), pix)
        im.putpalette(pal0)
        red_imgs.append(im)

    sheet_rows: list[tuple[str, list[Image.Image]]] = [("Red Dragon (DRAKE7 base)", red_imgs)]
    tables_json = []

    for type_id, prefix, slug, label, tbl_off in CHROMATIC_DRAGONS:
        dst_row = list(mimg[TABLE_CS_OFFSET + tbl_off : TABLE_CS_OFFSET + tbl_off + (20 if args.dos_quirk else STRIDE)])
        imgs: list[Image.Image] = []
        outputs = []
        for sz in SIZES:
            recolored = apply_recolor(base_pixels[sz], src_row, dst_row, dos_quirk=args.dos_quirk)
            im = Image.frombytes("P", (WIDTH, HEIGHT), recolored)
            im.putpalette(pal0)
            out_png = args.output / f"{prefix}{sz}_{slug}.png"
            im.save(out_png)
            imgs.append(im)
            outputs.append(out_png.name)
        sheet_rows.append((f"{label} ({prefix})", imgs))
        tables_json.append(
            {
                "type_id": type_id,
                "name": label,
                "prefix": prefix,
                "table_offset": tbl_off,
                "cs_address": f"0x{TABLE_CS_OFFSET + tbl_off:04x}",
                "mapping": {str(s): d for s, d in zip(src_row[:STRIDE], dst_row[:STRIDE])},
                "output_files": outputs,
            }
        )

    build_comparison_sheet(sheet_rows, args.output / "contact_sheet_chromatic_dragons.png")
    (args.output / "recolor_tables.json").write_text(
        json.dumps(
            {
                "source_exe": "data/MAIN.EXE",
                "base_sprites": ["DRAKE748.CMP", "DRAKE768.CMP", "DRAKE788.CMP"],
                "table_cs_offset": f"0x{TABLE_CS_OFFSET:04x}",
                "stride": STRIDE,
                "dos_quirk_mode": args.dos_quirk,
                "source_red_indices": src_row[:STRIDE],
                "dragons": tables_json,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"Generated 12 recolored chromatic dragon sheets (White/Black/Green/Blue x 3 LODs) -> {args.output}")


if __name__ == "__main__":
    main()
