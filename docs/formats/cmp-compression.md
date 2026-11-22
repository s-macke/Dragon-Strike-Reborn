# Compressed Graphics Format (`.CMP`)

All 64 graphics `.CMP` files in `data/` (every `.CMP` file except `PAL.CMP`, which is an uncompressed palette bank) decompress to **320 × 200 8-bit indexed VGA frames (`64,000` bytes = `0xFA00`)**.

All three decompression routines were reverse-engineered directly from `MAIN.EXE` (`FUN_1000_62f5`, `FUN_1000_69fa`, `FUN_1000_6ad3`, `FUN_1000_8671`) and verified against all 64 `.CMP` files.

---

## File Header (`MAIN.EXE:0xd1c8`)

Every compressed `.CMP` file begins with a 3-byte header read into `DS:0x0695..0x0697`:

| Offset | Type | Field | Notes |
| ---: | --- | --- | --- |
| `0x00` | `uint16_le` | `compressed_len` | Payload length used by `FUN_1000_d122` to position the read buffer at `DS:(0xFFFF - compressed_len)`. Equals `filesize - 3` for tag `0x04` and `filesize - 2` for tags `0x03`/`0x06`. |
| `0x02` | `uint8` | `compression_tag` | `0x03` = 12-bit LZW, `0x04` = PackBits RLE, `0x06` = 14-bit LZW |
| `0x03` | `bytes[]` | `payload` | Compressed bitstream starting at file offset 3 |

---

## Compression Algorithms

### 1. Tag `0x03` — 12-bit Fixed-Width LZW (`MAIN.EXE:0x69fa`, 35 files)

- **Payload bytes `0..1`** (`uint16_le`): `target_size` (`0xFA00` = `64,000` in all 35 files).
- **Payload bytes `2..`**: Continuous **MSB-first 12-bit** code stream (2 codes per 3 bytes: `(b0 << 4) | (b1 >> 4)` and `((b1 & 0xF) << 8) | b2`).
- **Dictionary**:
  - Codes `0..255`: single-byte literals.
  - Codes `256..4095`: allocated sequentially (`max_dict = 4096`, `bp < 0x3C00` at 4 bytes/entry).
  - **No clear code / no EOF code**: once full (`4096`), the dictionary freezes and decoding continues until `output_len >= target_size`.
  - Uses standard LZW `KwKwK` handling (`if code >= next_code: emit prev_string + prev_string[0]`).

#### Original Packer Quirks (Verified)
1. **1-byte odd-code truncation (11 files)**: In `DRAKE148`, `DRAKE168`, `DRAKE248`, `DRAKE768`, `DRAKE788`, `DRAKE948`, `DRAKEA48`, `DRAKEA88`, `DRAKEB68`, `DRAKEB88`, and `PREF.CMP`, the original compressor truncated the final byte when the total 12-bit code count was odd — leaving 8 trailing bits whose missing low nibble always formed a dictionary entry expanding to the exact missing number (`6` to `228`) of trailing `0x00` black pixels at the bottom-right of the 320×200 frame. Stopping cleanly at EOF and zero-padding to `64,000` bytes recovers the exact intended image.
2. **Embedded 768-byte palette tail**: Several `.CMP` files (including `BRIEFA..BRIEFT`, `SCREEN`, `KRYNN`, `MOUNT0..2`, `BREATH`, `DIEOTTK`, `SSI1`, `WEST1`, `DANDD1`) were compressed from `64,768`-byte sources (`64,000` pixels + `768`-byte VGA palette), but `target_size = 0xFA00` causes `MAIN.EXE` to stop at byte `64,000` and load palettes from `PAL.CMP` instead.

### 2. Tag `0x06` — 14-bit Fixed-Width LZW (`MAIN.EXE:0x6ad3`, 24 files)

Identical to Tag `0x03`, except:
- **Code width**: **14 bits** MSB-first (4 codes per 7 bytes, decoded by `MAIN.EXE:0x6b8b`).
- **Dictionary limit**: `16,384` entries (`bp < 0xFC00` at 4 bytes/entry).

Used for high-detail full-screen artwork (`BRIEFA..BRIEFS`, `BRIEFU`, `DIEOTTK`, `KRYNN`, `SCREEN`) and `DRAKE988.CMP`.

### 3. Tag `0x04` — PackBits-Style RLE (`MAIN.EXE:0x8671`, 5 files)

Used by `AND1.CMP`, `LANCE.CMP`, `MARBLE.CMP`, `PRESENT1.CMP`, and `SHAPES.CMP`.
- No `target_size` field — payload starts directly at file offset `3` and always decodes to `64,000` (`0xFA00`) bytes.
- Control byte `c`:
  - `c == 0x00`: read big-endian `uint16` `count`, then byte `val`; emit `val` repeated `count` times.
  - `0x01 <= c <= 0x7F`: copy the next `c` literal bytes verbatim.
  - `0x80 <= c <= 0xFF`: `count = (256 - c)` (i.e. `neg cl`), read byte `val`; emit `val` repeated `count` times.

All 5 files consume their entire payload with `0` leftover bytes.

---

## Palette Mapping

| Files | Palette Source |
| --- | --- |
| `BRIEFA.CMP` .. `BRIEFU.CMP` | `PAL.CMP` indices `2..22` (`'A'..'U'`) |
| `TITLESN.CMP` | `PAL.CMP` index `22` (`'U'`), composited over `BRIEFU.CMP` (`MAIN.EXE:0x83d4`–`0x83e7`) |
| `KRYNN.CMP` | `PAL.CMP` index `1` (`'2'`) |
| `WEST1`, `AND1`, `SSI1`, `PRESENT1`, `DANDD1` | Runtime 16-color intro palette remapped by `VGA.EXE:0x1c0c` (`VGA:0x1cca` → `VGA:0x0367`: cyan background with black/bright-cyan/gray beveled lettering) |
| All other `.CMP` files (HUD, sprites, drakes, mounts, menus) | `PAL.CMP` index `0` (`'0'`) |

---

## Extraction & Verification

Run the extractor:

```bash
python3 tools/extract_cmp.py
```

Outputs in `extracted/graphics/`:
- `briefings/`, `screens/`, `logos/`, `mounts/`, `drakes/`, `sprites/` — All 64 lossless 8-bit indexed `320×200` PNGs.
- `contact_sheet_screens.png` & `contact_sheet_sprites.png` — Visual overview sheets for all 64 assets.
- `manifest.json` — Per-file compression metadata and palette assignments.

Pass `--raw` to also export uncompressed `64,000`-byte `.raw` index buffers.
