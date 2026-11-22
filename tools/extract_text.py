#!/usr/bin/env python3
"""Extract DragonStrike v1.1 digram-compressed text files (data/DF.TXT and data/GAME.TXT).

Algorithm and table verified from MAIN.EXE:
  - Digram table at CS:0x0000..0x008F (file offset 0x0200..0x028F, 144 bytes):
      PRIMARY[0..15]    = CS:0x0000..0x000F (16 bytes)
      SECONDARY[0..127] = CS:0x0010..0x008F (128 bytes)
  - Decoder (FUN_1000_39fb / FUN_1000_3a9e):
      byte < 0x80  -> literal ASCII byte
      byte >= 0x80 -> k = byte & 0x7F; emits PRIMARY[k >> 3], SECONDARY[k]
  - Control codes:
      '~' (0x7E)   -> record delimiter
      '@' (0x40)   -> explicit newline (col = 0, row += 1)
      '*' (0x2A)   -> transparent cursor advance (+1 col, wraps at line width)
      CR/LF        -> ignored by game renderer (40-column auto-wrap handles full lines)
      0x1A         -> DOS Ctrl-Z EOF marker at end of file
"""

from __future__ import annotations

import argparse
import json
import struct
from pathlib import Path

SCREEN_COLS = 40


def load_digram_table(main_exe_path: Path) -> tuple[bytes, bytes]:
    exe = main_exe_path.read_bytes()
    hdr_paras = struct.unpack_from("<H", exe, 8)[0]
    img_offset = hdr_paras * 16
    primary = exe[img_offset : img_offset + 16]
    secondary = exe[img_offset + 16 : img_offset + 144]
    if primary != b" eotranhisudl@gf":
        raise ValueError(f"Unexpected digram primary table at 0x{img_offset:x}: {primary!r}")
    return primary, secondary


def decode_digram(raw: bytes, primary: bytes, secondary: bytes) -> str:
    out: list[str] = []
    for b in raw:
        if b & 0x80:
            k = b & 0x7F
            out.append(chr(primary[k >> 3]))
            out.append(chr(secondary[k]))
        else:
            out.append(chr(b))
    return "".join(out)


def format_screen_lines(record: str, cols: int = SCREEN_COLS) -> list[str]:
    """Simulate MAIN.EXE:0x3a55 rendering onto a 40-column screen."""
    lines: list[str] = []
    cur: list[str] = []
    for ch in record:
        if ch in ("\r", "\n", "\x1a"):
            continue
        if ch == "@":
            lines.append("".join(cur))
            cur = []
            continue
        # In DF.FNT, tab (0x09) has an all-zero glyph -> 1-cell space; '*' advances cursor 1 cell.
        draw_ch = " " if ch in ("\t", "*") else ch
        cur.append(draw_ch)
        if len(cur) >= cols:
            lines.append("".join(cur))
            cur = []
    if cur:
        lines.append("".join(cur))
    return lines


def extract_file(src_path: Path, primary: bytes, secondary: bytes) -> dict:
    raw = src_path.read_bytes()
    decoded = decode_digram(raw, primary, secondary)

    # Split on '~' delimiter; trailing chunk after the final '~' is whitespace + 0x1A EOF.
    parts = decoded.split("~")
    trailing = parts[-1]
    record_strs = parts[:-1]

    records = []
    for idx, rec in enumerate(record_strs):
        screen_lines = format_screen_lines(rec)
        records.append(
            {
                "index": idx,
                "raw_decoded": rec,
                "screen_lines": screen_lines,
                "text": "\n".join(line.rstrip() for line in screen_lines),
            }
        )

    return {
        "source": str(src_path),
        "compressed_bytes": len(raw),
        "decoded_chars": len(decoded),
        "compression_ratio": round(len(raw) / len(decoded), 4),
        "record_count": len(records),
        "trailing_after_last_tilde": trailing,
        "records": records,
    }


def write_readable_txt(data: dict, out_path: Path) -> None:
    chunks = [
        f"# {Path(data['source']).name} — {data['record_count']} records "
        f"({data['compressed_bytes']} B -> {data['decoded_chars']} chars)\n"
    ]
    for rec in data["records"]:
        chunks.append(f"=== Record {rec['index']:02d} ===")
        chunks.append(rec["text"])
        chunks.append("")
    out_path.write_text("\n".join(chunks), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract DragonStrike v1.1 DF.TXT and GAME.TXT.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"), help="Original data/ directory")
    parser.add_argument("--output", type=Path, default=Path("extracted/text"), help="Output directory")
    args = parser.parse_args()

    primary, secondary = load_digram_table(args.data_dir / "MAIN.EXE")
    args.output.mkdir(parents=True, exist_ok=True)

    # Save digram dictionary reference
    table_map = {
        f"0x{0x80 + k:02x}": chr(primary[k >> 3]) + chr(secondary[k])
        for k in range(128)
    }
    (args.output / "digram_table.json").write_text(
        json.dumps(
            {
                "source": "data/MAIN.EXE",
                "cs_offset": "0x0000..0x008F",
                "file_offset": "0x0200..0x028F",
                "primary": primary.decode("latin1"),
                "secondary_rows": [
                    {
                        "row": r,
                        "first_char": chr(primary[r]),
                        "second_chars": [f"0x{b:02x}" if b >= 0x80 else chr(b) for b in secondary[r * 8 : (r + 1) * 8]],
                    }
                    for r in range(16)
                ],
                "byte_to_pair": table_map,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    for src_name, stem in [("DF.TXT", "df_txt"), ("GAME.TXT", "game_txt")]:
        result = extract_file(args.data_dir / src_name, primary, secondary)
        (args.output / f"{stem}.json").write_text(
            json.dumps(result, indent=2) + "\n", encoding="utf-8"
        )
        write_readable_txt(result, args.output / f"{stem}.txt")
        print(
            f"Extracted {src_name}: {result['compressed_bytes']} B -> {result['decoded_chars']} chars "
            f"({result['record_count']} records) -> {args.output / f'{stem}.txt'}"
        )


if __name__ == "__main__":
    main()
