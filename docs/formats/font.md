# Bitmap Font Format (`DF.FNT`)

## Overview

`data/DF.FNT` is the sole font asset in *DragonStrike v1.1* (verified against the embedded filename table in `MAIN.EXE`).

- **File size**: `1,024` bytes (headerless)
- **Glyph count**: `128` (ASCII codes `0x00`–`0x7F`)
- **Cell dimensions**: `8 × 8` pixels, 1 bit per pixel (`8` bytes per glyph)
- **Byte layout**: Row-major, top-to-bottom (`row 0` .. `row 7`)
- **Bit order**: MSB-first — bit `7` (`0x80`) is leftmost (`x = 0`), bit `0` (`0x01`) is rightmost (`x = 7`)

## Populated Range & Metrics

- **Codes `0x00`–`0x20` (0–32)**: All zero bytes (control codes + space `0x20`).
- **Codes `0x21`–`0x7E` (33–126)**: 94 printable ASCII characters in a stylized serif/fantasy typeface, with four notable non-standard visual glyphs:
  - `0x3C` (`<`): double left angle `«`
  - `0x3E` (`>`): double right angle `»`
  - `0x5E` (`^`): up arrow `↑`
  - `0x5F` (`_`): left arrow `←`
- **Code `0x7F` (127)**: Caret `^` (`10 38 6c c6 00 00 00 00`).
- **Active ink area**: Across all 128 glyphs, bit `0` (rightmost column `x = 7`) and `row 7` (bottom row `y = 7`) are always `0`, leaving a built-in 1-pixel horizontal and vertical spacing margin inside the `8 × 8` cell (effective glyph ink fits within `7 × 7`).

## Extraction & Verification

Run the extractor:

```bash
python3 tools/extract_fonts.py
```

Generated outputs in `extracted/fonts/`:
- `df_fnt_sheet.png` — 128×64 RGBA sprite sheet (16×8 grid of 8×8 glyphs, white on transparent).
- `df_fnt_preview.png` — Scaled (4×) annotated contact sheet for visual verification.
- `df_fnt.json` — Per-glyph bounding boxes and raw hex row bytes.
- `df_fnt.bdf` — Standard BDF bitmap font representation.

Pass `--glyphs` to also write individual 8×8 PNG files under `extracted/fonts/glyphs/`.
