# Digram-Compressed Text Format (`DF.TXT`, `GAME.TXT`)

Both text files (`data/DF.TXT` and `data/GAME.TXT`) use a custom **byte-pair (digram) compression** decoded at runtime by `MAIN.EXE:0x39fb` (`FUN_1000_39fb`) and `MAIN.EXE:0x3a9e` (`FUN_1000_3a9e`).

---

## File Selection (`MAIN.EXE:0x3a0b`–`0x3a1e`)

`FUN_1000_39fb` accepts a single byte `AL`:
- **Bit 7 clear (`0x00..0x7F`)**: Loads file table index `1` (`data/DF.TXT`) and displays record `AL` (0-indexed).
- **Bit 7 set (`0x80..0xFF`)**: Loads file table index `10` (`data/GAME.TXT`) and displays record `AL & 0x7F` (0-indexed).

| File | Size (Compressed) | Decoded Chars | Records (`~`-terminated) | Contents |
| --- | ---: | ---: | ---: | --- |
| `DF.TXT` | 8,158 B | 12,438 | 27 (`0..26`) | Intro blurb + campaign mission briefings |
| `GAME.TXT` | 16,798 B | 25,830 | 90 (`0..89`, `#0` empty) | Mission debriefings, death messages, victory/failure screens, promotions |

---

## Digram Table (`MAIN.EXE` `CS:0x0000..0x008F`, file offset `0x0200..0x028F`)

The 144-byte lookup table resides at the very start of `MAIN.EXE`'s code image:
- **`PRIMARY[0..15]`** (`CS:0x0000..0x000F`): `b" eotranhisudl@gf"`
- **`SECONDARY[0..127]`** (`CS:0x0010..0x008F`): 16 rows × 8 secondary characters:

| Row | First Char | 8 Secondary Characters (`col 0..7`) |
| ---: | :---: | --- |
| `0` | `' '` | `t`, `' '`, `a`, `o`, `d`, `w`, `b`, `y` |
| `1` | `'e'` | `' '`, `r`, `a`, `s`, `@`, `d`, `n`, `l` |
| `2` | `'o'` | `u`, `n`, `r`, `f`, `' '`, `s`, `o`, `l` |
| `3` | `'t'` | `h`, `' '`, `o`, `e`, `i`, `s`, `.`, `@` |
| `4` | `'r'` | `e`, `' '`, `a`, `d`, `i`, `o`, `s`, `y` |
| `5` | `'a'` | `n`, `t`, `r`, `g`, `v`, `' '`, `s`, `l` |
| `6` | `'n'` | `g`, `' '`, `e`, `i`, `o`, `d`, `@`, `t` |
| `7` | `'h'` | `e`, `a`, `i`, `t`, `o`, `' '`, `l`, `@` |
| `8` | `'i'` | `n`, `s`, `g`, `l`, `t`, `c`, `d`, `e` |
| `9` | `'s'` | `' '`, `t`, `e`, `u`, `@`, `i`, `o`, `,` |
| `10` | `'u'` | `r`, `' '`, `n`, `l`, `s`, `e`, `t`, `c` |
| `11` | `'d'` | `' '`, `e`, `r`, `o`, `a`, `i`, `,`, `@` |
| `12` | `'l'` | `' '`, `l`, `y`, `o`, `e`, `i`, `d`, `a` |
| `13` | `'@'` | `' '`, `t`, `K`, `T`, `a`, `w`, `M`, `S` |
| `14` | `'g'` | `h`, `o`, `' '`, `e`, `r`, `a`, `l`, `s` |
| `15` | `'f'` | `' '`, `o`, `@`, `a`, `e`, `t`, `u`, `0x80` *(unused)* |

### Decoding Rule (`MAIN.EXE:0x3aa7`–`0x3aca`)

For each compressed byte `b`:
- If `b < 0x80`: output `b` literally.
- If `b >= 0x80`: let `k = b & 0x7F`; output `PRIMARY[k >> 3]` followed by `SECONDARY[k]`.

---

## Formatting & Control Codes (`MAIN.EXE:0x3a55`–`0x3a93`)

- **`~` (`0x7E`)**: End of record / delimiter between text entries.
- **`@` (`0x40`)**: Explicit newline (`col = 0`, `row += 1`).
- **`\r` (`0x0D`) / `\n` (`0x0A`)**: Ignored by the renderer (present in the source files only as editor line breaks).
- **40-column auto-wrap**: The 320px screen holds 40 `8×8` glyphs per row. Lines that are **exactly 40 characters long** omit `@` because the character-drawing routine (`VGA.EXE` `vga_ds10_slot04`) automatically wraps `col == 40` to `(col = 0, row += 1)`.
- **`*` (`0x2A`)**: Transparent cursor advance (`col += 1`, wrapping at `ds:0x1dcc` without drawing a glyph).
- **`0x1A`**: Standard MS-DOS Ctrl-Z EOF marker at the end of both files.

---

## Extraction & Verification

Run the extractor:

```bash
python3 tools/extract_text.py
```

Outputs in `extracted/text/`:
- `df_txt.txt` & `game_txt.txt` — Human-readable decoded text with exact 40-column screen wrapping.
- `df_txt.json` & `game_txt.json` — Structured per-record JSON (raw decoded stream, 40-column `screen_lines`, and formatted text).
- `digram_table.json` — Full 128-entry byte-to-digram lookup table extracted from `MAIN.EXE`.
