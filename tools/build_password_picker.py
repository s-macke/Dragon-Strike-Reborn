#!/usr/bin/env python3
"""Build a single self-contained HTML copy-protection password picker for DragonStrike v1.1.

Reads directly from original DOS assets (never modifies data/):
  - data/MAIN.EXE   : Dual copy-protection tables (CS:0x98AE / CS:0xCE64), cipher (0x105 - b),
                      22 sprite rects (CS:0x2FA0 / CS:0x2FCC), 32 composite coat-of-arms recipes
                      (CS:0x2FF8), and 32 Knighthood rank names (CS:0x8CDC).
  - data/BRIEFT.CMP : Compressed 320x200 sprite sheet containing the heraldic crest pieces.
  - data/PAL.CMP    : Palette 0 (VGA 6-bit DAC RGB) used during the copy-protection screen.

Outputs:
  - extracted/password_picker.html  (single offline HTML file, zero external dependencies)
  - extracted/copy_protection.json  (structured dump of all 40 challenges, 32 crests, 22 sprites)
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import struct
import sys
from pathlib import Path

from PIL import Image

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from extract_cmp import decompress_cmp, load_palettes  # noqa: E402

# Verified MAIN.EXE CS offsets (relative to end of MZ header, 0x200 bytes)
OFF_HOOK_NEWGAME = 0x03FB
OFF_HOOK_LOADGAME = 0x03FD
OFF_SPRITE_POS = 0x2FA0       # 22 x uint16_le: (x/8)<<8 | y
OFF_SPRITE_SIZE = 0x2FCC      # 22 x uint16_le: (w/8)<<8 | h
OFF_SYMBOL_RECIPES = 0x2FF8   # 32 x uint16_le pointers to 0-terminated (spr, dx, dy)
OFF_RANK_NAMES = 0x8CDC       # 32 flat NUL-terminated ASCII strings
OFF_TABLE_NEWGAME = 0x98AE    # 40 x uint16_le pointers to <BBHH> records
OFF_KEY_NEWGAME = 0x9AEB      # cipher key byte (0x00)
OFF_ORDINALS_LOAD = 0xCD85    # 20 x 5-byte encrypted ordinal strings
OFF_TABLE_LOADGAME = 0xCE64   # 40 x uint16_le pointers to <BBHH> records
OFF_KEY_LOADGAME = 0xD0A1     # cipher key byte (0x00)

SPRITE_COUNT = 22
SYMBOL_COUNT = 32
ENTRY_COUNT = 40

# Verified visual motif names for sprites 1..17 used in the 32 Knighthood crests
SPRITE_MOTIFS: dict[int, str] = {
    1: "Scepter",
    2: "Sword",
    4: "Helm",
    5: "Shield",
    6: "Flail",
    7: "Rose",
    8: "Kingfisher",
    9: "Emerald Ring",
    10: "Sword & Cloak",
    11: "Book",
    12: "Crown",
    13: "Heart",
    14: "Scales",
    15: "Dragon",
    16: "Candelabra",
    17: "Teardrops",
}


def order_for_rank(sym_id: int) -> str:
    if sym_id < 10:
        return "Crown"
    if sym_id < 20:
        return "Sword"
    return "Rose"


def ordinal_str(n: int) -> str:
    if 11 <= (n % 100) <= 13:
        return f"{n}th"
    return {1: f"{n}st", 2: f"{n}nd", 3: f"{n}rd"}.get(n % 10, f"{n}th")


def decrypt_string(img: bytes, addr: int, key: int = 0) -> str:
    """Decrypt NUL-terminated string using MAIN.EXE:0x9AEC / 0xD0A2 cipher: ((key + 5) - b) & 0xFF."""
    out = bytearray()
    pos = addr
    while img[pos] != 0:
        out.append(((key + 5) - img[pos]) & 0xFF)
        pos += 1
    return out.decode("ascii")


def load_main_image(main_exe: Path) -> bytes:
    raw = main_exe.read_bytes()
    if raw[:2] != b"MZ":
        raise ValueError(f"{main_exe} is not a valid MZ executable")
    hdr_paras = struct.unpack_from("<H", raw, 8)[0]
    return raw[hdr_paras * 16 :]


def extract_ranks(img: bytes) -> list[str]:
    ranks: list[str] = []
    pos = OFF_RANK_NAMES
    for _ in range(SYMBOL_COUNT):
        end = img.index(0, pos)
        ranks.append(img[pos:end].decode("ascii"))
        pos = end + 1
    return ranks


def extract_sprite_rects(img: bytes) -> list[dict]:
    rects: list[dict] = []
    for idx in range(SPRITE_COUNT):
        ax = struct.unpack_from("<H", img, OFF_SPRITE_POS + idx * 2)[0]
        bx = struct.unpack_from("<H", img, OFF_SPRITE_SIZE + idx * 2)[0]
        rects.append(
            {
                "sprite_id": idx + 1,
                "x": (ax >> 8) * 8,
                "y": ax & 0xFF,
                "w": (bx >> 8) * 8,
                "h": bx & 0xFF,
                "motif": SPRITE_MOTIFS.get(idx + 1),
            }
        )
    return rects


def extract_symbol_recipes(img: bytes) -> list[list[dict]]:
    recipes: list[list[dict]] = []
    for sym_id in range(SYMBOL_COUNT):
        ptr = struct.unpack_from("<H", img, OFF_SYMBOL_RECIPES + sym_id * 2)[0]
        layers: list[dict] = []
        pos = ptr
        while True:
            spr_id = struct.unpack_from("<H", img, pos)[0]
            if spr_id == 0:
                break
            dx, dy = struct.unpack_from("<hh", img, pos + 2)
            layers.append({"sprite_id": spr_id, "dx": dx, "dy": dy})
            pos += 6
        recipes.append(layers)
    return recipes


def extract_challenges(img: bytes, table_off: int, key: int) -> list[dict]:
    challenges: list[dict] = []
    for idx in range(ENTRY_COUNT):
        rec_ptr = struct.unpack_from("<H", img, table_off + idx * 2)[0]
        word_num, paragraph, sym_id, word_ptr = struct.unpack_from("<BBHH", img, rec_ptr)
        word = decrypt_string(img, word_ptr, key)
        if not word.isalpha() or not word.islower():
            raise ValueError(f"Unexpected decrypted word at entry {idx}: {word!r}")
        ord_txt = ordinal_str(word_num)
        prompt = (
            f"Please enter the {ord_txt} word in paragraph {paragraph} from the page in "
            f"your DragonStrike user's manual where this symbol appears."
        )
        challenges.append(
            {
                "index": idx,
                "record_cs": f"0x{rec_ptr:04X}",
                "word_cs": f"0x{word_ptr:04X}",
                "sym_id": sym_id,
                "word_num": word_num,
                "word_ordinal": ord_txt,
                "paragraph": paragraph,
                "answer": word,
                "prompt": prompt,
            }
        )
    return challenges


def render_crests_rgba(
    brieft_pixels: bytes,
    pal0_rgb: list[int],
    sprite_rects: list[dict],
    recipes: list[list[dict]],
) -> tuple[list[tuple[Image.Image, str]], tuple[int, int]]:
    """Composite all 32 Knighthood crests onto a uniform transparent canvas and base64-encode PNGs."""
    # Pre-extract 22 RGBA sprites (color index 0 -> transparent)
    sprites: dict[int, Image.Image] = {}
    for rect in sprite_rects:
        w, h = rect["w"], rect["h"]
        sx, sy = rect["x"], rect["y"]
        spr_img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        px = spr_img.load()
        for py in range(h):
            row_off = (sy + py) * 320 + sx
            for col in range(w):
                ci = brieft_pixels[row_off + col]
                if ci != 0:
                    r, g, b = pal0_rgb[ci * 3 : ci * 3 + 3]
                    px[col, py] = (r, g, b, 255)
        sprites[rect["sprite_id"]] = spr_img

    # Composite each crest onto a generous scratch canvas and find tight non-empty bounds
    raw_renders: list[tuple[Image.Image, tuple[int, int, int, int]]] = []
    max_w = 0
    max_h = 0
    for layers in recipes:
        canvas = Image.new("RGBA", (128, 160), (0, 0, 0, 0))
        for layer in layers:
            spr = sprites[layer["sprite_id"]]
            canvas.alpha_composite(spr, (layer["dx"] + 16, layer["dy"]))
        bbox = canvas.getbbox()
        if bbox is None:
            raise ValueError("Empty composite crest")
        cw = bbox[2] - bbox[0]
        ch = bbox[3] - bbox[1]
        max_w = max(max_w, cw)
        max_h = max(max_h, ch)
        raw_renders.append((canvas, bbox))

    # Place every crest centered onto a uniform canvas (plus clean padding) so grid alignment is crisp
    pad = 4
    out_w = max_w + pad * 2
    out_h = max_h + pad * 2

    results: list[tuple[Image.Image, str]] = []
    for canvas, bbox in raw_renders:
        crop = canvas.crop(bbox)
        out = Image.new("RGBA", (out_w, out_h), (0, 0, 0, 0))
        ox = (out_w - crop.width) // 2
        oy = (out_h - crop.height) // 2
        out.alpha_composite(crop, (ox, oy))
        buf = io.BytesIO()
        out.save(buf, format="PNG", optimize=True)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        results.append((out, f"data:image/png;base64,{b64}"))

    return results, (out_w, out_h)


HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>DragonStrike v1.1 — Visual Copy-Protection Password Picker</title>
<style>
  :root {
    --bg: #0b101b;
    --bg-elev: #121a2b;
    --bg-card: #172136;
    --bg-card-hover: #1e2c48;
    --border: #2a3a5c;
    --border-bright: #4a6494;
    --gold: #e0b868;
    --gold-dim: #9c7e42;
    --cyan: #67d4f6;
    --emerald: #4ade80;
    --rose: #f87171;
    --amber: #fbbf24;
    --text: #e6edf7;
    --muted: #8ea0bf;
    --crown: #e0b868;
    --sword: #7dd3fc;
    --rose-ord: #f472b6;
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: radial-gradient(circle at top center, #162038 0%, var(--bg) 55%);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    min-height: 100vh;
  }

  header {
    border-bottom: 1px solid var(--border);
    background: rgba(11, 16, 27, 0.92);
    backdrop-filter: blur(8px);
    position: sticky;
    top: 0;
    z-index: 40;
  }
  .header-inner {
    max-width: 1320px;
    margin: 0 auto;
    padding: 14px 20px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .brand-crest {
    width: 34px;
    height: 44px;
    object-fit: contain;
    image-rendering: pixelated;
  }
  .brand h1 {
    margin: 0;
    font-size: 1.15rem;
    letter-spacing: 0.03em;
    color: var(--gold);
  }
  .brand p {
    margin: 2px 0 0;
    font-size: 0.78rem;
    color: var(--muted);
  }

  .tabs {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .tab-btn {
    border: 1px solid var(--border);
    background: var(--bg-elev);
    color: var(--muted);
    padding: 8px 14px;
    border-radius: 8px;
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
  }
  .tab-btn:hover {
    color: var(--text);
    border-color: var(--border-bright);
  }
  .tab-btn.active {
    background: linear-gradient(180deg, #273758 0%, #1c2842 100%);
    color: var(--gold);
    border-color: var(--gold-dim);
    box-shadow: 0 0 0 1px rgba(224, 184, 104, 0.25);
  }

  main {
    max-width: 1320px;
    margin: 0 auto;
    padding: 20px;
  }
  .tab-panel { display: none; }
  .tab-panel.active { display: block; }

  /* Answer spotlight panel */
  .answer-panel {
    background: linear-gradient(135deg, #16223a 0%, #11192b 100%);
    border: 1px solid var(--gold-dim);
    border-radius: 14px;
    padding: 18px 20px;
    margin-bottom: 18px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
  }
  .answer-empty {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    color: var(--muted);
    font-size: 0.94rem;
  }
  .answer-empty strong { color: var(--gold); }
  .answer-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--border);
    margin-bottom: 14px;
  }
  .selected-crest-meta {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .selected-crest-img {
    height: 92px;
    width: auto;
    image-rendering: pixelated;
    background: #0c1220;
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 6px 10px;
  }
  .selected-crest-title {
    margin: 0;
    font-size: 1.15rem;
    color: var(--gold);
  }
  .selected-crest-sub {
    margin: 4px 0 0;
    font-size: 0.82rem;
    color: var(--muted);
  }
  .clear-btn {
    border: 1px solid var(--border-bright);
    background: transparent;
    color: var(--text);
    padding: 7px 13px;
    border-radius: 8px;
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
  }
  .clear-btn:hover { background: rgba(255, 255, 255, 0.07); }

  .match-cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 12px;
  }
  .match-card {
    background: #0d1424;
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 10px;
  }
  .match-card.exact {
    border-color: var(--emerald);
    box-shadow: 0 0 0 1px rgba(74, 222, 128, 0.35);
  }
  .match-prompt {
    font-size: 0.88rem;
    line-height: 1.45;
    color: #cdd8eb;
  }
  .hl-num {
    color: var(--cyan);
    font-weight: 700;
    background: rgba(103, 212, 246, 0.12);
    padding: 1px 6px;
    border-radius: 5px;
  }
  .match-answer-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-top: 6px;
    border-top: 1px dashed rgba(255, 255, 255, 0.08);
  }
  .answer-word {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 1.65rem;
    font-weight: 800;
    letter-spacing: 0.06em;
    color: var(--emerald);
    text-transform: uppercase;
  }
  .answer-word-lower {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.78rem;
    color: var(--muted);
    margin-left: 6px;
  }
  .copy-btn {
    border: 1px solid rgba(74, 222, 128, 0.5);
    background: rgba(74, 222, 128, 0.14);
    color: #b7f7cd;
    padding: 7px 14px;
    border-radius: 8px;
    font-size: 0.82rem;
    font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
  }
  .copy-btn:hover { background: rgba(74, 222, 128, 0.24); }
  .copy-btn.copied {
    background: var(--emerald);
    color: #062111;
    border-color: var(--emerald);
  }
  .match-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.75rem;
    color: var(--muted);
  }

  /* Filter toolbar */
  .filters-box {
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 14px 16px;
    margin-bottom: 18px;
    display: flex;
    flex-direction: column;
    gap: 11px;
  }
  .filter-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .filter-label {
    font-size: 0.76rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    min-width: 96px;
    font-weight: 700;
  }
  .pill-group {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .pill {
    border: 1px solid var(--border);
    background: #0d1424;
    color: #c5d2e8;
    padding: 5px 10px;
    border-radius: 999px;
    font-size: 0.79rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.12s ease;
  }
  .pill:hover {
    border-color: var(--border-bright);
    color: #fff;
  }
  .pill.active {
    background: rgba(103, 212, 246, 0.18);
    border-color: var(--cyan);
    color: var(--cyan);
  }
  .pill.motif.active {
    background: rgba(224, 184, 104, 0.18);
    border-color: var(--gold);
    color: var(--gold);
  }
  .search-input {
    background: #0b111e;
    border: 1px solid var(--border);
    color: var(--text);
    padding: 7px 12px;
    border-radius: 8px;
    font-size: 0.86rem;
    min-width: 240px;
    flex: 1;
    max-width: 360px;
  }
  .search-input:focus {
    outline: none;
    border-color: var(--cyan);
  }

  /* Symbol picker grid */
  .section-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
  }
  .section-bar h2 {
    margin: 0;
    font-size: 1rem;
    color: var(--gold);
  }
  .section-bar .hint {
    font-size: 0.82rem;
    color: var(--muted);
  }

  .crest-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(154px, 1fr));
    gap: 12px;
  }
  .crest-card {
    position: relative;
    background: var(--bg-card);
    border: 2px solid var(--border);
    border-radius: 12px;
    padding: 12px 10px 10px;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    transition: transform 0.12s ease, border-color 0.12s ease, background 0.12s ease, opacity 0.12s ease;
    user-select: none;
  }
  .crest-card:hover {
    background: var(--bg-card-hover);
    border-color: var(--gold-dim);
    transform: translateY(-2px);
  }
  .crest-card.selected {
    border-color: var(--gold);
    background: linear-gradient(180deg, #243354 0%, #19243d 100%);
    box-shadow: 0 0 0 2px rgba(224, 184, 104, 0.3), 0 8px 20px rgba(0, 0, 0, 0.4);
  }
  .crest-card.dimmed {
    opacity: 0.24;
  }
  .crest-card.dimmed:hover {
    opacity: 0.7;
  }
  .crest-stage {
    width: 100%;
    height: 152px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: radial-gradient(circle at center, #111a2e 0%, #0a101d 100%);
    border-radius: 8px;
    margin-bottom: 8px;
    border: 1px solid rgba(255, 255, 255, 0.05);
  }
  .crest-stage img {
    image-rendering: pixelated;
    width: __IMG_W2__px;
    height: __IMG_H2__px;
    max-width: 100%;
    max-height: 146px;
    object-fit: contain;
  }
  .crest-name {
    font-size: 0.81rem;
    font-weight: 700;
    color: var(--text);
    line-height: 1.25;
  }
  .crest-sub {
    font-size: 0.72rem;
    color: var(--muted);
    margin-top: 3px;
  }
  .badge-count {
    position: absolute;
    top: 8px;
    right: 8px;
    font-size: 0.69rem;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(103, 212, 246, 0.16);
    color: var(--cyan);
    border: 1px solid rgba(103, 212, 246, 0.35);
  }
  .badge-unused {
    background: rgba(142, 160, 191, 0.12);
    color: var(--muted);
    border-color: rgba(142, 160, 191, 0.25);
  }
  .badge-id {
    position: absolute;
    top: 8px;
    left: 8px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.68rem;
    color: var(--muted);
    background: rgba(11, 16, 27, 0.75);
    padding: 2px 6px;
    border-radius: 6px;
  }
  .order-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    margin-right: 4px;
    vertical-align: middle;
  }
  .order-Crown { background: var(--crown); }
  .order-Sword { background: var(--sword); }
  .order-Rose  { background: var(--rose-ord); }

  .order-heading {
    margin: 22px 0 10px;
    font-size: 0.96rem;
    color: var(--gold);
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .order-heading:first-of-type { margin-top: 4px; }

  /* Full 40-entry table */
  .table-wrap {
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--bg-elev);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.85rem;
  }
  th, td {
    padding: 9px 12px;
    text-align: left;
    border-bottom: 1px solid rgba(42, 58, 92, 0.65);
    vertical-align: middle;
  }
  th {
    background: #101828;
    color: var(--gold);
    font-size: 0.76rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    position: sticky;
    top: 0;
  }
  tr:hover td { background: rgba(255, 255, 255, 0.03); }
  .tbl-thumb {
    height: 54px;
    width: auto;
    image-rendering: pixelated;
    display: block;
  }
  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
  .tbl-answer {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-weight: 800;
    font-size: 0.96rem;
    color: var(--emerald);
    letter-spacing: 0.04em;
  }

  .tech-box {
    margin-top: 22px;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 16px 20px;
    font-size: 0.86rem;
    line-height: 1.6;
    color: #cdd8eb;
  }
  .tech-box h3 {
    margin: 0 0 10px;
    color: var(--gold);
    font-size: 0.98rem;
  }
  .tech-box ul {
    margin: 6px 0 0;
    padding-left: 20px;
  }
  .tech-box code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    background: #0a101d;
    border: 1px solid var(--border);
    padding: 1px 5px;
    border-radius: 5px;
    color: var(--cyan);
    font-size: 0.82rem;
  }

  @media (max-width: 680px) {
    .crest-grid { grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); }
    .answer-word { font-size: 1.35rem; }
  }
</style>
</head>
<body>
<header>
  <div class="header-inner">
    <div class="brand">
      <img id="brand-crest" class="brand-crest" alt="Crown Crest" />
      <div>
        <h1>DragonStrike v1.1 — Password Picker</h1>
        <p>Visual copy-protection lookup extracted directly from <code>MAIN.EXE</code>, <code>BRIEFT.CMP</code> &amp; <code>PAL.CMP</code></p>
      </div>
    </div>
    <nav class="tabs" role="tablist">
      <button class="tab-btn active" data-tab="picker">Visual Picker (20 Crests)</button>
      <button class="tab-btn" data-tab="all32">All 32 Knighthood Crests</button>
      <button class="tab-btn" data-tab="table40">All 40 Answers &amp; RE Notes</button>
    </nav>
  </div>
</header>

<main>
  <!-- TAB 1: VISUAL PICKER -->
  <section id="tab-picker" class="tab-panel active">
    <div id="answer-panel" class="answer-panel"></div>

    <div class="filters-box">
      <div class="filter-row">
        <span class="filter-label">Word #</span>
        <div id="word-pills" class="pill-group"></div>
      </div>
      <div class="filter-row">
        <span class="filter-label">Paragraph #</span>
        <div id="para-pills" class="pill-group"></div>
      </div>
      <div class="filter-row">
        <span class="filter-label">Visual Motif</span>
        <div id="motif-pills" class="pill-group"></div>
      </div>
      <div class="filter-row">
        <span class="filter-label">Quick Search</span>
        <input id="picker-search" class="search-input" type="text" placeholder="Filter by rank name, motif, or answer word..." />
        <button id="reset-filters" class="clear-btn">Reset All</button>
      </div>
    </div>

    <div class="section-bar">
      <h2>Click the Symbol Shown in DragonStrike</h2>
      <span id="picker-count" class="hint"></span>
    </div>
    <div id="picker-grid" class="crest-grid"></div>
  </section>

  <!-- TAB 2: ALL 32 KNIGHTHOOD CRESTS -->
  <section id="tab-all32" class="tab-panel">
    <div class="section-bar">
      <h2>All 32 Solamnic Knighthood Rank Coats-of-Arms</h2>
      <span class="hint">Composited from 22 sprites in <code>BRIEFT.CMP</code> using <code>PAL.CMP[0]</code> &amp; <code>MAIN.EXE CS:0x2FF8</code>. Click any active crest to open its answers.</span>
    </div>
    <div id="gallery-32"></div>
  </section>

  <!-- TAB 3: ALL 40 ANSWERS & RE NOTES -->
  <section id="tab-table40" class="tab-panel">
    <div class="section-bar">
      <h2>Complete 40-Entry Manual Check Table</h2>
      <input id="table-search" class="search-input" type="text" placeholder="Search all 40 entries (word, rank, sym #)..." />
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Crest</th>
            <th>Symbol / Rank</th>
            <th>Word #</th>
            <th>Para #</th>
            <th>Answer</th>
            <th>Copy</th>
            <th>MAIN.EXE CS</th>
          </tr>
        </thead>
        <tbody id="table-body"></tbody>
      </table>
    </div>

    <div class="tech-box">
      <h3>Reverse-Engineering Summary (<code>MAIN.EXE</code> v1.1)</h3>
      <ul>
        <li><strong>Anti-Piracy Hook &amp; Booby Trap</strong>: <code>MAIN.EXE:0x7F27</code> (New Game) calls <code>[CS:0x03FB]</code> and <code>0x7F47</code> (Load Game) calls <code>[CS:0x03FD]</code>. On disk, both vectors point to <code>0x70E5</code> (an infinite crash trap calling <code>int 0</code>). Startup init (<code>0x43F6..0x4403</code>) patches them to <code>0x961D</code> (New Game check) and <code>0xCBDA</code> (Load Game check).</li>
        <li><strong>Dual Identical Tables</strong>: Both routines allow <strong>2 attempts</strong> before exiting to DOS (<code>0xE0DB</code>) and pick a random entry <code>0..39</code> (<code>mod 40</code>) from two byte-identical 40-entry pointer tables (<code>CS:0x98AE</code> and <code>CS:0xCE64</code>). Only 20 of the 32 Knighthood crests appear across the 40 questions.</li>
        <li><strong>String Cipher &amp; Case-Insensitivity</strong>: Prompt text and answers are obfuscated via <code>plain = (0x105 - encoded) &amp; 0xFF</code> (<code>0x9AEC</code> / <code>0xD0A2</code>, key byte <code>0x00</code>). Typed input is lowercased and encrypted in place by <code>0x95F5</code> before comparing directly against the stored ciphertext — so answers are <strong>case-insensitive</strong>.</li>
        <li><strong>Secondary Anti-Tamper Flag</strong>: On a correct answer, <code>0xCD57</code> writes <code>[CS:0x03BF] = [DS:0x21C9] + 1</code> before returning with Carry set (<code>STC</code>).</li>
        <li><strong>Composite Crest Renderer</strong>: Loads <code>PAL.CMP[0]</code>, decompresses <code>BRIEFT.CMP</code>, slices 22 sprites (<code>CS:0x2FA0</code> positions, <code>CS:0x2FCC</code> sizes, color 0 transparent), and blits each symbol's <code>0</code>-terminated <code>(sprite_1based, dx, dy)</code> recipe from <code>CS:0x2FF8[sym_id * 2]</code>.</li>
      </ul>
    </div>
  </section>
</main>

<script>
const DATA = __DATA_JSON__;

const state = {
  selectedSym: null,
  wordNum: null,
  paraNum: null,
  motif: null,
  search: "",
  tableSearch: "",
};

const crestsById = Object.fromEntries(DATA.crests.map(c => [c.sym_id, c]));
const activeCrests = DATA.crests.filter(c => c.challenge_count > 0);

document.getElementById("brand-crest").src = crestsById[0].image;

// Tabs
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
  });
});

function copyText(text, btn) {
  const done = () => {
    const old = btn.textContent;
    btn.textContent = "Copied!";
    btn.classList.add("copied");
    setTimeout(() => {
      btn.textContent = old;
      btn.classList.remove("copied");
    }, 1100);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}

function fallbackCopy(text, cb) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); } catch (_) {}
  document.body.removeChild(ta);
  cb();
}

function challengeMatchesFilters(ch) {
  if (state.wordNum !== null && ch.word_num !== state.wordNum) return false;
  if (state.paraNum !== null && ch.paragraph !== state.paraNum) return false;
  const crest = crestsById[ch.sym_id];
  if (state.motif !== null && !crest.motifs.includes(state.motif)) return false;
  if (state.search.trim()) {
    const q = state.search.trim().toLowerCase();
    const hay = `${ch.answer} ${crest.rank} ${crest.order} ${crest.motifs.join(" ")} sym ${ch.sym_id} ${ch.word_ordinal} paragraph ${ch.paragraph}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function crestMatchesFilters(crest) {
  if (state.motif !== null && !crest.motifs.includes(state.motif)) return false;
  const matching = DATA.challenges.filter(ch => ch.sym_id === crest.sym_id && challengeMatchesFilters(ch));
  return matching.length > 0;
}

function buildFilterPills() {
  const wordWrap = document.getElementById("word-pills");
  const wordNums = [...new Set(DATA.challenges.map(c => c.word_num))].sort((a, b) => a - b);
  const ordMap = {1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th", 6: "6th"};
  wordWrap.innerHTML = "";
  wordNums.forEach(n => {
    const b = document.createElement("button");
    b.className = "pill" + (state.wordNum === n ? " active" : "");
    b.textContent = ordMap[n] || `${n}th`;
    b.addEventListener("click", () => {
      state.wordNum = state.wordNum === n ? null : n;
      renderAll();
    });
    wordWrap.appendChild(b);
  });

  const paraWrap = document.getElementById("para-pills");
  const paraNums = [...new Set(DATA.challenges.map(c => c.paragraph))].sort((a, b) => a - b);
  paraWrap.innerHTML = "";
  paraNums.forEach(p => {
    const b = document.createElement("button");
    b.className = "pill" + (state.paraNum === p ? " active" : "");
    b.textContent = `Para ${p}`;
    b.addEventListener("click", () => {
      state.paraNum = state.paraNum === p ? null : p;
      renderAll();
    });
    paraWrap.appendChild(b);
  });

  const motifWrap = document.getElementById("motif-pills");
  const motifs = [...new Set(activeCrests.flatMap(c => c.motifs))].sort();
  motifWrap.innerHTML = "";
  motifs.forEach(m => {
    const b = document.createElement("button");
    b.className = "pill motif" + (state.motif === m ? " active" : "");
    b.textContent = m;
    b.addEventListener("click", () => {
      state.motif = state.motif === m ? null : m;
      renderAll();
    });
    motifWrap.appendChild(b);
  });
}

function renderPromptHtml(ch) {
  return `Please enter the <span class="hl-num">${ch.word_ordinal}</span> word in paragraph <span class="hl-num">${ch.paragraph}</span> from the page in your DragonStrike user's manual where this symbol appears.`;
}

function renderAnswerPanel() {
  const panel = document.getElementById("answer-panel");
  const hasFilters = state.wordNum !== null || state.paraNum !== null || state.motif !== null || state.search.trim() !== "";

  let matches = DATA.challenges.filter(ch => {
    if (state.selectedSym !== null && ch.sym_id !== state.selectedSym) return false;
    return challengeMatchesFilters(ch);
  });

  // If a symbol is selected, and word/para filters exclude it, fall back to all challenges for that symbol
  let filterNote = "";
  if (state.selectedSym !== null && matches.length === 0) {
    matches = DATA.challenges.filter(ch => ch.sym_id === state.selectedSym);
    filterNote = " (showing all prompts for this crest — current filters didn't match it)";
  }

  if (state.selectedSym === null && !hasFilters) {
    panel.innerHTML = `
      <div class="answer-empty">
        <div>
          <strong>Step 1:</strong> Click the heraldic symbol shown on the DragonStrike copy-protection screen below.<br />
          <strong>Optional:</strong> Narrow by <strong>Word #</strong> (1st–6th), <strong>Paragraph #</strong> (1–5), or <strong>Visual Motif</strong>. Answers are case-insensitive.
        </div>
        <div class="hint">20 unique crests &middot; 40 total prompts</div>
      </div>`;
    return;
  }

  if (state.selectedSym !== null) {
    const crest = crestsById[state.selectedSym];
    panel.innerHTML = `
      <div class="answer-header">
        <div class="selected-crest-meta">
          <img class="selected-crest-img" src="${crest.image}" alt="${crest.rank}" />
          <div>
            <h3 class="selected-crest-title">Symbol #${crest.sym_id} — ${crest.rank}</h3>
            <p class="selected-crest-sub">
              <span class="order-dot order-${crest.order}"></span>Order of the ${crest.order}
              &middot; Motifs: ${crest.motifs.join(", ")}
              &middot; ${matches.length} matching prompt${matches.length === 1 ? "" : "s"}${filterNote}
            </p>
          </div>
        </div>
        <button class="clear-btn" id="clear-sym-btn">Clear Selection</button>
      </div>
      <div class="match-cards" id="match-cards"></div>`;
    document.getElementById("clear-sym-btn").addEventListener("click", () => {
      state.selectedSym = null;
      renderAll();
    });
  } else {
    panel.innerHTML = `
      <div class="answer-header">
        <div>
          <h3 class="selected-crest-title">${matches.length} Matching Challenge${matches.length === 1 ? "" : "s"}</h3>
          <p class="selected-crest-sub">Click any highlighted crest below to focus on a single symbol.</p>
        </div>
        <button class="clear-btn" id="clear-flt-btn">Clear Filters</button>
      </div>
      <div class="match-cards" id="match-cards"></div>`;
    document.getElementById("clear-flt-btn").addEventListener("click", resetFilters);
  }

  const cardsWrap = document.getElementById("match-cards");
  if (matches.length === 0) {
    cardsWrap.innerHTML = `<div class="answer-empty">No prompts match the current filter combination. Try resetting Word # or Paragraph #.</div>`;
    return;
  }

  const shown = matches.slice(0, 12);
  shown.forEach(ch => {
    const crest = crestsById[ch.sym_id];
    const card = document.createElement("div");
    card.className = "match-card" + (matches.length === 1 ? " exact" : "");
    card.innerHTML = `
      <div class="match-meta">
        <span>${state.selectedSym === null ? `<strong>#${ch.sym_id} ${crest.rank}</strong> &middot; ` : ""}Entry #${ch.index} (${ch.record_cs})</span>
        <span>Word <strong>${ch.word_ordinal}</strong> &middot; Para <strong>${ch.paragraph}</strong></span>
      </div>
      <div class="match-prompt">${renderPromptHtml(ch)}</div>
      <div class="match-answer-row">
        <div>
          <span class="answer-word">${ch.answer}</span>
          <span class="answer-word-lower">(${ch.answer})</span>
        </div>
        <button class="copy-btn" type="button">Copy</button>
      </div>`;
    card.querySelector(".copy-btn").addEventListener("click", (e) => copyText(ch.answer, e.currentTarget));
    cardsWrap.appendChild(card);
  });

  if (matches.length > shown.length) {
    const more = document.createElement("div");
    more.className = "answer-empty";
    more.style.gridColumn = "1 / -1";
    more.textContent = `Showing first ${shown.length} of ${matches.length} matches — click a symbol below to pinpoint the exact answer.`;
    cardsWrap.appendChild(more);
  }
}

function renderPickerGrid() {
  const grid = document.getElementById("picker-grid");
  grid.innerHTML = "";
  let matchCount = 0;

  activeCrests.forEach(crest => {
    const isMatch = crestMatchesFilters(crest);
    if (isMatch) matchCount++;

    const card = document.createElement("div");
    card.className = "crest-card"
      + (state.selectedSym === crest.sym_id ? " selected" : "")
      + (!isMatch ? " dimmed" : "");
    card.innerHTML = `
      <span class="badge-id">#${crest.sym_id}</span>
      <span class="badge-count">${crest.challenge_count}×</span>
      <div class="crest-stage"><img src="${crest.image}" alt="${crest.rank}" /></div>
      <div class="crest-name">${crest.rank}</div>
      <div class="crest-sub"><span class="order-dot order-${crest.order}"></span>${crest.motifs.join(" · ")}</div>`;
    card.addEventListener("click", () => {
      state.selectedSym = state.selectedSym === crest.sym_id ? null : crest.sym_id;
      renderAll();
      if (state.selectedSym !== null) {
        document.getElementById("answer-panel").scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
    grid.appendChild(card);
  });

  document.getElementById("picker-count").textContent = `${matchCount} of ${activeCrests.length} crests match filters`;
}

function renderAll32Gallery() {
  const container = document.getElementById("gallery-32");
  container.innerHTML = "";
  const orders = [
    { key: "Crown", title: "Order of the Crown (Ranks 0–9)" },
    { key: "Sword", title: "Order of the Sword (Ranks 10–19)" },
    { key: "Rose",  title: "Order of the Rose (Ranks 20–31)" },
  ];

  orders.forEach(ord => {
    const h = document.createElement("h3");
    h.className = "order-heading";
    h.innerHTML = `<span class="order-dot order-${ord.key}"></span>${ord.title}`;
    container.appendChild(h);

    const grid = document.createElement("div");
    grid.className = "crest-grid";
    DATA.crests.filter(c => c.order === ord.key).forEach(crest => {
      const card = document.createElement("div");
      card.className = "crest-card";
      const badgeCls = crest.challenge_count > 0 ? "badge-count" : "badge-count badge-unused";
      const badgeTxt = crest.challenge_count > 0 ? `${crest.challenge_count} check${crest.challenge_count > 1 ? "s" : ""}` : "Unused";
      const layerDesc = crest.layers.map(l => `spr${l.sprite_id}`).join("+");
      card.innerHTML = `
        <span class="badge-id">#${crest.sym_id}</span>
        <span class="${badgeCls}">${badgeTxt}</span>
        <div class="crest-stage"><img src="${crest.image}" alt="${crest.rank}" /></div>
        <div class="crest-name">${crest.rank}</div>
        <div class="crest-sub">${crest.motifs.join(" · ")}</div>
        <div class="crest-sub mono">${layerDesc}</div>`;
      if (crest.challenge_count > 0) {
        card.title = "Click to inspect copy-protection answers for this crest";
        card.addEventListener("click", () => {
          state.selectedSym = crest.sym_id;
          state.wordNum = null;
          state.paraNum = null;
          state.motif = null;
          state.search = "";
          document.getElementById("picker-search").value = "";
          document.querySelector('.tab-btn[data-tab="picker"]').click();
          renderAll();
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
      }
      grid.appendChild(card);
    });
    container.appendChild(grid);
  });
}

function renderTable40() {
  const tbody = document.getElementById("table-body");
  tbody.innerHTML = "";
  const q = state.tableSearch.trim().toLowerCase();

  DATA.challenges.forEach(ch => {
    const crest = crestsById[ch.sym_id];
    const hay = `${ch.index} ${ch.answer} ${crest.rank} ${crest.order} ${crest.motifs.join(" ")} #${ch.sym_id} ${ch.word_ordinal} p${ch.paragraph}`.toLowerCase();
    if (q && !hay.includes(q)) return;

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td class="mono">${ch.index}</td>
      <td><img class="tbl-thumb" src="${crest.image}" alt="${crest.rank}" /></td>
      <td>
        <strong>#${ch.sym_id} ${crest.rank}</strong><br />
        <span class="crest-sub"><span class="order-dot order-${crest.order}"></span>${crest.motifs.join(" · ")}</span>
      </td>
      <td><span class="hl-num">${ch.word_ordinal}</span></td>
      <td><span class="hl-num">${ch.paragraph}</span></td>
      <td class="tbl-answer">${ch.answer}</td>
      <td><button class="copy-btn" type="button">Copy</button></td>
      <td class="mono" style="font-size:0.76rem;color:var(--muted)">rec ${ch.record_cs}<br/>str ${ch.word_cs}</td>`;
    tr.querySelector(".copy-btn").addEventListener("click", (e) => copyText(ch.answer, e.currentTarget));
    tbody.appendChild(tr);
  });
}

function resetFilters() {
  state.selectedSym = null;
  state.wordNum = null;
  state.paraNum = null;
  state.motif = null;
  state.search = "";
  document.getElementById("picker-search").value = "";
  renderAll();
}

function renderAll() {
  buildFilterPills();
  renderAnswerPanel();
  renderPickerGrid();
}

document.getElementById("picker-search").addEventListener("input", e => {
  state.search = e.target.value;
  renderAll();
});
document.getElementById("reset-filters").addEventListener("click", resetFilters);
document.getElementById("table-search").addEventListener("input", e => {
  state.tableSearch = e.target.value;
  renderTable40();
});

renderAll();
renderAll32Gallery();
renderTable40();
</script>
</body>
</html>
"""


def main() -> None:
    parser = argparse.ArgumentParser(description="Build DragonStrike v1.1 visual copy-protection password picker HTML.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"), help="Path to original DOS data/ directory")
    parser.add_argument("--out-html", type=Path, default=Path("extracted/password_picker.html"), help="Output HTML file")
    parser.add_argument("--out-json", type=Path, default=Path("extracted/copy_protection.json"), help="Output JSON dump")
    args = parser.parse_args()

    main_exe = args.data_dir / "MAIN.EXE"
    brieft_cmp = args.data_dir / "BRIEFT.CMP"
    pal_cmp = args.data_dir / "PAL.CMP"

    img = load_main_image(main_exe)

    # Verify initial trap hooks & cipher keys
    hook_new = struct.unpack_from("<H", img, OFF_HOOK_NEWGAME)[0]
    hook_load = struct.unpack_from("<H", img, OFF_HOOK_LOADGAME)[0]
    key_new = img[OFF_KEY_NEWGAME]
    key_load = img[OFF_KEY_LOADGAME]

    challenges_new = extract_challenges(img, OFF_TABLE_NEWGAME, key_new)
    challenges_load = extract_challenges(img, OFF_TABLE_LOADGAME, key_load)

    # Verify both tables have identical logical challenge tuples
    sig_new = [(c["sym_id"], c["word_num"], c["paragraph"], c["answer"]) for c in challenges_new]
    sig_load = [(c["sym_id"], c["word_num"], c["paragraph"], c["answer"]) for c in challenges_load]
    if sig_new != sig_load:
        raise ValueError("Mismatch between New Game (0x98AE) and Load Game (0xCE64) copy-protection tables!")

    ranks = extract_ranks(img)
    sprite_rects = extract_sprite_rects(img)
    recipes = extract_symbol_recipes(img)

    # Decompress BRIEFT.CMP and composite all 32 Knighthood crests with PAL.CMP[0]
    pals = load_palettes(pal_cmp)
    brieft_pixels, brieft_tag, brieft_meta = decompress_cmp(brieft_cmp.read_bytes())
    brieft_meta = {"tag": brieft_tag, **brieft_meta}
    if len(brieft_pixels) != 320 * 200:
        raise ValueError(f"Unexpected BRIEFT.CMP decompressed size: {len(brieft_pixels)}")

    crest_renders, (out_w, out_h) = render_crests_rgba(brieft_pixels, pals[0], sprite_rects, recipes)

    # Count challenge occurrences per symbol
    counts = {i: 0 for i in range(SYMBOL_COUNT)}
    for ch in challenges_load:
        counts[ch["sym_id"]] += 1

    crests_data: list[dict] = []
    crests_json: list[dict] = []
    for sym_id in range(SYMBOL_COUNT):
        layers = recipes[sym_id]
        motifs = list(dict.fromkeys(SPRITE_MOTIFS[l["sprite_id"]] for l in layers if l["sprite_id"] in SPRITE_MOTIFS))
        base_entry = {
            "sym_id": sym_id,
            "rank": ranks[sym_id],
            "order": order_for_rank(sym_id),
            "motifs": motifs,
            "challenge_count": counts[sym_id],
            "layers": layers,
        }
        crests_json.append(base_entry)
        crests_data.append({**base_entry, "image": crest_renders[sym_id][1]})

    html_payload = {
        "crest_size": {"width": out_w, "height": out_h},
        "crests": crests_data,
        "challenges": challenges_load,
    }

    html_out = (
        HTML_TEMPLATE
        .replace("__IMG_W2__", str(out_w * 2))
        .replace("__IMG_H2__", str(out_h * 2))
        .replace("__DATA_JSON__", json.dumps(html_payload, separators=(",", ":")))
    )

    args.out_html.parent.mkdir(parents=True, exist_ok=True)
    args.out_html.write_text(html_out, encoding="utf-8")

    json_dump = {
        "source_files": [str(main_exe), str(brieft_cmp), str(pal_cmp)],
        "brieft_compression": brieft_meta,
        "hooks": {
            "new_game_vector_cs": f"0x{OFF_HOOK_NEWGAME:04X}",
            "load_game_vector_cs": f"0x{OFF_HOOK_LOADGAME:04X}",
            "initial_trap_cs": f"0x{hook_new:04X}",
            "initial_trap_load_cs": f"0x{hook_load:04X}",
            "patched_new_game_cs": "0x961D",
            "patched_load_game_cs": "0xCBDA",
            "tables_identical": True,
        },
        "cipher": {
            "formula": "((key + 5) - encoded_byte) & 0xFF",
            "key_new_game": key_new,
            "key_load_game": key_load,
        },
        "crest_canvas_px": {"width": out_w, "height": out_h},
        "sprite_rects": sprite_rects,
        "crests": crests_json,
        "challenges": challenges_load,
    }
    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(json_dump, indent=2) + "\n", encoding="utf-8")

    used_syms = sorted(s for s, c in counts.items() if c > 0)
    print(f"Verified dual tables (0x98AE == 0xCE64): {len(challenges_load)} challenges across {len(used_syms)} unique crests")
    print(f"Rendered {SYMBOL_COUNT} Knighthood crests ({out_w}x{out_h} px transparent PNGs)")
    print(f"Wrote {args.out_html} ({args.out_html.stat().st_size:,} bytes)")
    print(f"Wrote {args.out_json} ({args.out_json.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
