# VGA Palette Formats (`PAL.CMP` and `TERRAIN.COL`)

Both palette files store **uncompressed 6-bit VGA DAC RGB triplets** (`R, G, B`, each byte in `0x00..0x3F`).
Conversion to 8-bit sRGB uses standard bit replication: `(v << 2) | (v >> 4)` (mapping `0 -> 0`, `63 -> 255`).

All loading and indexing logic below was verified directly by disassembling `MAIN.EXE` and `VGA.EXE`.

---

## `PAL.CMP` (17,664 bytes)

Despite the `.CMP` extension, `data/PAL.CMP` is **uncompressed**. It holds **23 consecutive 256-color VGA palettes** (`23 × 768 = 17,664` bytes).

### Indexing Formula (`MAIN.EXE:0x84a7`, `0xd2ad`)

`MAIN.EXE` selects a palette using a single ASCII code byte (`AL`), seeks to `index * 0x0300` in `PAL.CMP` (file table entry `14`), reads `768` bytes, and uploads all 256 colors via BIOS `INT 10h` (`AX=1012h, BX=0, CX=256`):

| Palette Index | Code (`AL`) | File Offset | Usage (Verified in `MAIN.EXE`) |
| ---: | :---: | :---: | --- |
| `0` | `'0'` (`0x30`) | `0x0000` | Default main game palette: in-flight HUD (`SCREEN.CMP`), dragon/enemy sprites (`DRAKE*`, `MOUNT*`), menus (`PREF`, `LOADSAVE`, `MARBLE`), items/effects, intro logos (`WEST1`, `AND1`, `SSI1`, `PRESENT1`, `DANDD1`, `TITLESN`) |
| `1` | `'2'` (`0x32`) | `0x0300` | World map (`KRYNN.CMP`, loaded at `MAIN.EXE:0x3669`–`0x3684`) |
| `2..22` | `'A'..'U'` (`0x41..0x55`) | `0x0600..0x4200` | Mission briefing illustrations `BRIEFA.CMP`..`BRIEFU.CMP` (`index = 2 + (code - 'A')`). Note: `BRIEFU.CMP` (index `22`, `'U'`) is also used as the title screen backdrop behind `TITLESN.CMP` (`MAIN.EXE:0x83bc`–`0x83e5`). |

### Shared UI Colors (`0..15`)

Most palettes (all except `'2'`/`KRYNN.CMP` and minor tweaks in indices `3`, `6`, `16`) share an identical 16-color base UI/EGA-compatible palette in slots `0..15`:
black, magenta, cyan, green, light green, yellow, light red, brown, dark red, light cyan, light blue, dark blue, black, dark gray, light gray, white.

### Mission-to-Briefing Letter Table (`MAIN.EXE:0x0194`)

For the 24 missions (`0..23`), `MAIN.EXE:0x6d57` reads the briefing/palette letter from `CS:0x0194`:

```
LAABCDEFGHICJKLACMNOLPQU
```

---

## `TERRAIN.COL` (768 bytes)

`data/TERRAIN.COL` is **not** a single 256-color palette — it is a bank of **5 terrain sub-palettes of 48 colors each** (`5 × 144 = 720` bytes), followed by 16 unused white padding entries `(63, 63, 63)` at bytes `720..767`.

### Loading & Runtime Upload (`MAIN.EXE:0x84ea`, `VGA.EXE:0x06d0`)

1. At startup (`MAIN.EXE:0x6ce3`), `TERRAIN.COL` (file table entry `24`) is read into `VGA.EXE`'s resident buffer at `VGA:0x03c7`.
2. When loading a mission (`MAIN.EXE:0x63c6`), `MAIN.EXE` looks up the mission's terrain theme index `theme ∈ {0..4}` from `CS:0x6694[mission]` and calls `VGA.EXE` slot `0x90` (`VGA:0x06d0`):
   - Computes byte offset `theme * 0x90` (`theme * 144`).
   - Uploads `48` RGB entries (`CX = 0x30`) into **VGA DAC indices `0xD0..0xFF` (`208..255`)** via `INT 10h` (`AX=1012h, BX=00D0h, CX=0030h`).
   - Indices `0..207` remain from `PAL.CMP[0]`.

### Terrain Themes (`3 material ramps × 16 shading steps`)

| Theme | Byte Offset | Color Range | Visual Theme | Missions (`MAIN.EXE:0x6694`) |
| ---: | :---: | :---: | --- | --- |
| `0` | `0x000` (`0`) | `0..47` | Earth / brown / rocky desert | 2, 4, 11, 16, 21, 22 |
| `1` | `0x090` (`144`) | `48..95` | Ochre / dry plains / cream | 8, 19 |
| `2` | `0x120` (`288`) | `96..143` | Grassland / sage / forest | 0, 1, 6, 7, 9, 10, 12, 13, 14, 15, 17, 20, 23 |
| `3` | `0x1B0` (`432`) | `144..191` | Ocean / shallow water / ice | 5 |
| `4` | `0x240` (`576`) | `192..239` | Swamp / dark forest / shadow | 3, 18 |
| *(pad)* | `0x2D0` (`720`) | `240..255` | 16 × `(63, 63, 63)` unused | — |

---

## Extraction & Verification

Run the extractor:

```bash
python3 tools/extract_palettes.py
```

Generated outputs in `extracted/palettes/`:
- `pal_cmp_overview.png` — Contact sheet of all 23 `PAL.CMP` 256-color palettes.
- `terrain_col_overview.png` — Visual breakdown of all 5 terrain sub-palettes (mapped to DAC `0xD0..0xFF`) and trailing padding.
- `pal_cmp.json` & `terrain_col.json` — Raw 6-bit VGA values, 8-bit sRGB triplets/hex codes, and mission mapping tables.
- `gpl/*.gpl` — GIMP/Aseprite palette files for all 23 `PAL.CMP` palettes, 5 terrain themes, and 5 composite in-flight palettes (`PAL0 + TERRAIN0..4`).
