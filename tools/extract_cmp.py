#!/usr/bin/env python3
"""Extract all 64 compressed DragonStrike v1.1 .CMP graphics assets to 320x200 indexed PNGs.

Compression formats verified from MAIN.EXE (FUN_1000_62f5):
  - Tag 0x03 (FUN_1000_69fa): 12-bit MSB-first fixed-width LZW (max dict 4096, no clear code)
  - Tag 0x04 (FUN_1000_8671): PackBits-style RLE to 64,000 bytes (320x200)
  - Tag 0x06 (FUN_1000_6ad3): 14-bit MSB-first fixed-width LZW (max dict 16384, no clear code)

Note: data/PAL.CMP is an uncompressed 23-palette VGA DAC bank (handled by tools/extract_palettes.py).
"""

from __future__ import annotations

import argparse
import json
import struct
from pathlib import Path
from PIL import Image, ImageDraw

WIDTH = 320
HEIGHT = 200
FRAME_SIZE = WIDTH * HEIGHT

LOGOS = {"WEST1.CMP", "AND1.CMP", "SSI1.CMP", "PRESENT1.CMP", "DANDD1.CMP"}
SCREENS = {"KRYNN.CMP", "SCREEN.CMP", "TITLESN.CMP", "DIEOTTK.CMP", "LOADSAVE.CMP", "PREF.CMP", "MARBLE.CMP"}
SPRITES = {"ITEMS.CMP", "LANCE.CMP", "BREATH.CMP", "SHAPES.CMP"}

# Intro logo 16-color palette verified from VGA.EXE (vga_ds94_slot37 @ 1000:1c0c):
# Maps palette indices 0..15 via VGA:0x1cca -> EGA/VGA RGB6 table at VGA:0x0367.
VGA_BASE16_RGB6 = [
    (0, 0, 0), (0, 0, 42), (0, 42, 0), (0, 42, 42),
    (42, 0, 0), (42, 0, 42), (42, 21, 0), (42, 42, 42),
    (21, 21, 21), (21, 21, 63), (21, 63, 21), (21, 63, 63),
    (63, 21, 21), (63, 42, 63), (63, 63, 21), (63, 63, 63),
]
INTRO_REMAP16 = [3, 3, 3, 0, 0, 0, 3, 3, 3, 11, 9, 3, 3, 8, 3, 3]


def build_intro_palette(base_pal: list[int]) -> list[int]:
    pal = list(base_pal)
    for dst_idx, src_idx in enumerate(INTRO_REMAP16):
        r6, g6, b6 = VGA_BASE16_RGB6[src_idx]
        pal[dst_idx * 3 : dst_idx * 3 + 3] = [((c << 2) | (c >> 4)) for c in (r6, g6, b6)]
    return pal


def load_palettes(pal_cmp_path: Path) -> list[list[int]]:
    raw = pal_cmp_path.read_bytes()
    if len(raw) != 23 * 768:
        raise ValueError(f"Unexpected PAL.CMP size: {len(raw)}")
    pals: list[list[int]] = []
    for i in range(23):
        chunk = raw[i * 768 : (i + 1) * 768]
        pals.append([((b << 2) | (b >> 4)) for b in chunk])
    return pals


def palette_for_file(filename: str) -> tuple[int, str]:
    upper = filename.upper()
    if upper == "KRYNN.CMP":
        return 1, "2"
    if upper == "TITLESN.CMP":
        return 22, "U"
    if upper in LOGOS:
        return -1, "I"
    if upper.startswith("BRIEF") and len(upper) == 10 and "A" <= upper[5] <= "U":
        letter = upper[5]
        return 2 + (ord(letter) - ord("A")), letter
    return 0, "0"


def category_for_file(filename: str) -> str:
    upper = filename.upper()
    if upper.startswith("BRIEF"):
        return "briefings"
    if upper.startswith("DRAKE"):
        return "drakes"
    if upper.startswith("MOUNT"):
        return "mounts"
    if upper in LOGOS:
        return "logos"
    if upper in SCREENS:
        return "screens"
    if upper in SPRITES:
        return "sprites"
    return "other"


def decompress_lzw(payload: bytes, bits: int) -> tuple[bytes, dict]:
    target_size = struct.unpack_from("<H", payload, 0)[0]
    stream = payload[2:]
    max_dict = 1 << bits
    mask = max_dict - 1

    bit_buf = 0
    bit_cnt = 0
    pos = 0

    def next_code() -> int | None:
        nonlocal bit_buf, bit_cnt, pos
        while bit_cnt < bits:
            if pos >= len(stream):
                return None
            bit_buf = (bit_buf << 8) | stream[pos]
            pos += 1
            bit_cnt += 8
        bit_cnt -= bits
        return (bit_buf >> bit_cnt) & mask

    prefix = [0] * max_dict
    suffix = [0] * max_dict
    next_id = 256

    out = bytearray()
    old_code = next_code()
    if old_code is None:
        raise ValueError("Empty LZW stream")
    first_char = old_code & 0xFF
    out.append(first_char)

    while len(out) < target_size:
        code = next_code()
        if code is None:
            break
        cur = code
        stack: list[int] = []
        if cur >= next_id:
            stack.append(first_char)
            cur = old_code
        while cur >= 256:
            stack.append(suffix[cur])
            cur = prefix[cur]
        first_char = cur & 0xFF
        stack.append(first_char)
        out.extend(reversed(stack))
        if next_id < max_dict:
            prefix[next_id] = old_code
            suffix[next_id] = first_char
            next_id += 1
        old_code = code

    short_bytes = max(0, target_size - len(out))
    truncated_12bit_eof = False
    if short_bytes > 0:
        # Known Westwood 12-bit packer quirk: when total code count is odd, the final byte
        # (whose high nibble holds the low 4 bits of the last 12-bit code) is omitted.
        # Verified across all 11 affected files to always be a trailing run of 0x00 pixels.
        truncated_12bit_eof = True
        out.extend(b"\x00" * short_bytes)

    meta = {
        "target_size": target_size,
        "decoded_before_pad": target_size - short_bytes,
        "truncated_eof_padded": short_bytes,
        "truncated_12bit_quirk": truncated_12bit_eof,
        "stream_bytes_consumed": pos,
        "stream_bytes_total": len(stream),
        "has_embedded_tail": (len(stream) - pos) > 4,
    }
    return bytes(out[:target_size]), meta


def decompress_rle(payload: bytes) -> tuple[bytes, dict]:
    out = bytearray()
    pos = 0
    while len(out) < FRAME_SIZE and pos < len(payload):
        b = payload[pos]
        pos += 1
        if b == 0:
            cnt = (payload[pos] << 8) | payload[pos + 1]
            val = payload[pos + 2]
            pos += 3
            out.extend([val] * cnt)
        elif b <= 0x7F:
            out.extend(payload[pos : pos + b])
            pos += b
        else:
            cnt = 256 - b
            val = payload[pos]
            pos += 1
            out.extend([val] * cnt)

    meta = {
        "target_size": FRAME_SIZE,
        "decoded_before_pad": len(out),
        "truncated_eof_padded": max(0, FRAME_SIZE - len(out)),
        "truncated_12bit_quirk": False,
        "stream_bytes_consumed": pos,
        "stream_bytes_total": len(payload),
        "has_embedded_tail": (len(payload) - pos) > 0,
    }
    if len(out) < FRAME_SIZE:
        out.extend(b"\x00" * (FRAME_SIZE - len(out)))
    return bytes(out[:FRAME_SIZE]), meta


def decompress_cmp(raw: bytes) -> tuple[bytes, int, dict]:
    if len(raw) < 4:
        raise ValueError("CMP file too small")
    header_len = struct.unpack_from("<H", raw, 0)[0]
    tag = raw[2]
    payload = raw[3:]
    if tag == 0x03:
        pixels, meta = decompress_lzw(payload, 12)
    elif tag == 0x04:
        pixels, meta = decompress_rle(payload)
    elif tag == 0x06:
        pixels, meta = decompress_lzw(payload, 14)
    else:
        raise ValueError(f"Unsupported CMP compression tag: 0x{tag:02x}")
    meta["header_u16"] = header_len
    return pixels, tag, meta


def build_contact_sheet(items: list[tuple[str, Image.Image]], title: str, out_path: Path, cols: int = 5) -> None:
    if not items:
        return
    tw, th = 160, 100
    pad_x, pad_y = 10, 22
    margin, header_h = 14, 28
    rows = (len(items) + cols - 1) // cols

    w = margin * 2 + cols * tw + (cols - 1) * pad_x
    h = margin * 2 + header_h + rows * (th + pad_y)
    sheet = Image.new("RGB", (w, h), (18, 20, 26))
    draw = ImageDraw.Draw(sheet)
    draw.text((margin, 10), title, fill=(235, 225, 195))

    for idx, (label, im) in enumerate(items):
        c = idx % cols
        r = idx // cols
        x0 = margin + c * (tw + pad_x)
        y0 = margin + header_h + r * (th + pad_y)
        thumb = im.convert("RGB").resize((tw, th), Image.Resampling.NEAREST)
        draw.rectangle([x0 - 1, y0 - 1, x0 + tw, y0 + th], outline=(65, 72, 90))
        sheet.paste(thumb, (x0, y0))
        draw.text((x0 + 2, y0 + th + 4), label, fill=(185, 200, 220))

    sheet.save(out_path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract all DragonStrike v1.1 .CMP graphics files.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"), help="Original data/ directory")
    parser.add_argument("--output", type=Path, default=Path("extracted/graphics"), help="Output directory")
    parser.add_argument("--raw", action="store_true", help="Also write raw 64,000-byte indexed .raw dumps")
    args = parser.parse_args()

    palettes = load_palettes(args.data_dir / "PAL.CMP")
    intro_palette = build_intro_palette(palettes[0])
    args.output.mkdir(parents=True, exist_ok=True)

    cmp_files = sorted(p for p in args.data_dir.glob("*.CMP") if p.name.upper() != "PAL.CMP")
    manifest = []
    screen_thumbs: list[tuple[str, Image.Image]] = []
    sprite_thumbs: list[tuple[str, Image.Image]] = []

    tag_names = {0x03: "lzw12", 0x04: "rle", 0x06: "lzw14"}

    for path in cmp_files:
        raw = path.read_bytes()
        pixels, tag, meta = decompress_cmp(raw)
        if len(pixels) != FRAME_SIZE:
            raise ValueError(f"{path.name}: expected {FRAME_SIZE} bytes, got {len(pixels)}")

        pal_idx, pal_code = palette_for_file(path.name)
        category = category_for_file(path.name)
        cat_dir = args.output / category
        cat_dir.mkdir(parents=True, exist_ok=True)

        img = Image.frombytes("P", (WIDTH, HEIGHT), pixels)
        img.putpalette(intro_palette if pal_idx == -1 else palettes[pal_idx])
        out_png = cat_dir / f"{path.stem}.png"
        img.save(out_png)

        if args.raw:
            raw_dir = args.output / "raw"
            raw_dir.mkdir(parents=True, exist_ok=True)
            (raw_dir / f"{path.stem}.raw").write_bytes(pixels)

        label = f"{path.stem} [{tag_names[tag]} p{pal_code}]"
        if category in ("briefings", "screens", "logos"):
            screen_thumbs.append((label, img))
        else:
            sprite_thumbs.append((label, img))

        manifest.append(
            {
                "file": path.name,
                "category": category,
                "output_png": str(out_png.relative_to(args.output)),
                "compressed_size": len(raw),
                "compression_tag": f"0x{tag:02x}",
                "compression_name": tag_names[tag],
                "width": WIDTH,
                "height": HEIGHT,
                "palette_index": pal_idx,
                "palette_code": pal_code,
                "unique_color_indices": len(set(pixels)),
                **meta,
            }
        )

    build_contact_sheet(
        screen_thumbs,
        f"DragonStrike v1.1 - Screens, Briefings & Logos ({len(screen_thumbs)} assets)",
        args.output / "contact_sheet_screens.png",
        cols=5,
    )
    build_contact_sheet(
        sprite_thumbs,
        f"DragonStrike v1.1 - Mounts, Drakes & Sprite Sheets ({len(sprite_thumbs)} assets)",
        args.output / "contact_sheet_sprites.png",
        cols=5,
    )

    (args.output / "manifest.json").write_text(
        json.dumps(
            {
                "source_dir": str(args.data_dir),
                "total_files": len(manifest),
                "by_compression": {
                    name: sum(1 for m in manifest if m["compression_name"] == name)
                    for name in ("lzw12", "rle", "lzw14")
                },
                "files": manifest,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    print(f"Extracted {len(manifest)}/64 .CMP graphics files -> {args.output}")


if __name__ == "__main__":
    main()
