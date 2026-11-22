# Original Data Assets Inventory

All 89 files (~1.15 MB) reside in `data/` and come from the MS-DOS **DragonStrike v1.1** release.

## Summary by Extension

| Extension | Count | Total Bytes | Purpose |
| --- | ---: | ---: | --- |
| `.CMP` | 65 | 925,661 | Compressed graphics, sprites, UI screens, and raw palettes (`PAL.CMP`) |
| `.EXE` | 9 | 153,269 | 16-bit MS-DOS MZ executables (launcher, main game, math, video/sound drivers, installer) |
| `.MUS` | 8 | 40,242 | Westwood music tracks (`DSTUNE1.MUS` – `DSTUNE8.MUS`) |
| `.TXT` | 2 | 24,956 | Digram-compressed narrative, briefings, and game messages |
| `.DAT` | 2 | 5,758 | Binary mission data (`MISSION.DAT`) and user preferences (`PREF.DAT`) |
| `.SND` | 1 | 2,671 | Westwood sound/instrument bank (`WESTWOOD.SND`) |
| `.FNT` | 1 | 1,024 | 8×8 monochrome bitmap font (`DF.FNT`) |
| `.COL` | 1 | 768 | 256-color 6-bit VGA terrain palette (`TERRAIN.COL`) |

---

## Graphics & Palettes

### Compressed Graphics (`.CMP` — 64 files)

Observed header pattern across compressed `.CMP` files:
- Bytes `0..1` (`uint16_le`): Payload length (`filesize - 2` when byte `2` is `0x03` or `0x06`; `filesize - 3` when byte `2` is `0x04`).
- Byte `2` (`uint8`): Compression tag observed as `0x03`, `0x04`, or `0x06` *(exact algorithms TBD — likely Westwood RLE/LZW/LCW variants)*.

| Group | Files | Count | Notes |
| --- | --- | ---: | --- |
| Mission Briefings | `BRIEFA.CMP` – `BRIEFU.CMP` | 21 | ~13–43 KB each; header tag `0x06` (observed on `BRIEFA`) |
| Enemy Sprites | `DRAKE{1,2,7,8,9,A,B,C}{48,68,88}.CMP` | 24 | 8 enemy/dragon types × 3 scale/size tiers (`48`, `68`, `88`); tag `0x03` |
| Player Mounts | `MOUNT0.CMP`, `MOUNT1.CMP`, `MOUNT2.CMP` | 3 | Good dragon mounts (Bronze, Silver, Gold); tag `0x03` |
| UI & World Screens | `TITLESN.CMP`, `SCREEN.CMP`, `KRYNN.CMP`, `LOADSAVE.CMP`, `PREF.CMP`, `DIEOTTK.CMP` | 6 | Title, cockpit/HUD, Krynn map, menus, death screen |
| HUD / Effects / Shapes | `MARBLE.CMP`, `ITEMS.CMP`, `LANCE.CMP`, `BREATH.CMP`, `SHAPES.CMP` | 5 | Tags `0x03` and `0x04` |
| Intro Logos | `SSI1.CMP`, `WEST1.CMP`, `DANDD1.CMP`, `PRESENT1.CMP`, `AND1.CMP` | 5 | Tags `0x03` and `0x04` |

### Palettes & Font

- **`PAL.CMP`** (17,664 bytes): **Uncompressed**, despite the `.CMP` extension. Exact multiple `23 × 768` bytes of raw 6-bit VGA RGB palettes (`0x00–0x3F` per channel).
- **`TERRAIN.COL`** (768 bytes): Single raw 256-color 6-bit VGA RGB palette (`256 × 3` bytes) for terrain rendering.
- **`DF.FNT`** (1,024 bytes): Raw monochrome 8×8 bitmap font (`128` glyphs × `8` bytes per glyph).

---

## Text & Binary Data

- **`DF.TXT`** (8,158 bytes) & **`GAME.TXT`** (16,798 bytes):
  - Compressed using **digram (byte-pair) encoding**.
  - High-bit bytes (`0x80–0xFF`) expand via a lookup table embedded near the beginning of `MAIN.EXE`.
  - Observed structural delimiters: `~` separates text blocks/records; `@` marks line breaks.
- **`MISSION.DAT`** (4,540 bytes): Binary mission definitions, terrain/scenario parameters *(structure TBD)*.
- **`PREF.DAT`** (1,218 bytes): Saved preferences, graphics options, and control mappings *(structure TBD)*.

---

## Audio

- **`DSTUNE1.MUS` – `DSTUNE8.MUS`** (8 files, 40,242 bytes total): Westwood `.MUS` music tracks *(sequence format TBD)*.
- **`WESTWOOD.SND`** (2,671 bytes): Sound/instrument bank containing named AdLib/FM patches (e.g., `piano1`, `piano1b`, etc.) *(structure TBD)*.
