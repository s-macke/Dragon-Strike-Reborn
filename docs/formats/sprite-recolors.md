# Chromatic Dragon Sprite Recolors (`MAIN.EXE:0x60a4`)

*DragonStrike v1.1* stores only one evil chromatic dragon sprite sheet set on disk — **`DRAKE748.CMP`**, **`DRAKE768.CMP`**, and **`DRAKE788.CMP`** (the Red Dragon). White, Black, Green, and Blue Dragons are generated at load time by remapping 19 palette indices in-place via `MAIN.EXE:0x60a4`.

---

## Lookup & Remap Tables (`MAIN.EXE`)

- **Sprite file & remap offset** (`MAIN.EXE:0x5ff9`, tables `CS:0x6170` & `CS:0x617d`):

| `type_id` | Dragon Species | Base Sprite Set | Remap Offset (`CS:0x617d`) | Table Address (`CS`) |
| ---: | --- | --- | ---: | :---: |
| `3` | White Dragon | `DRAKE7{48,68,88}.CMP` | `19` (`0x13`) | `0x61A0` |
| `4` | Black Dragon | `DRAKE7{48,68,88}.CMP` | `38` (`0x26`) | `0x61B3` |
| `5` | Green Dragon | `DRAKE7{48,68,88}.CMP` | `57` (`0x39`) | `0x61C6` |
| `6` | Blue Dragon | `DRAKE7{48,68,88}.CMP` | `76` (`0x4C`) | `0x61D9` |
| `7` | Red Dragon | `DRAKE7{48,68,88}.CMP` | `0` | `0x618D` *(source)* |

- **Source indices (`CS:0x618D`, 19 bytes)**:
  `[69, 85, 5, 70, 86, 102, 8, 88, 12, 76, 92, 124, 61, 77, 93, 30, 31, 63, 40]`

### Original DOS Quirk (`MAIN.EXE:0x60e8`)

Each row in `CS:0x618D` has stride **`19`** (`0x13`), but the loop counter at `MAIN.EXE:0x60e8` checks `cmp WORD PTR cs:0x618b, 0x14` (`20` iterations). On the 20th iteration (`i = 19`), `src[19]` spills into `White[0]` (`121`), causing White Dragon sprites in `DRAKE788.CMP` (whose `69`/`5` pixels were mapped to `121`) to have index `121` overwritten with `Black[0] = 35` (green). `tools/extract_recolors.py` applies the intended clean 19-entry LUT by default, and accepts `--dos-quirk` to reproduce the exact 20-step sequential DOS behavior.

---

## Extraction & Verification

```bash
python3 tools/extract_recolors.py
```

Outputs in `extracted/graphics/drakes/`:
- `DRAKE3{48,68,88}_white.png`, `DRAKE4{48,68,88}_black.png`, `DRAKE5{48,68,88}_green.png`, `DRAKE6{48,68,88}_blue.png` (12 indexed `320×200` PNGs)
- `contact_sheet_chromatic_dragons.png` — Side-by-side visual comparison of Red + all 4 recolored chromatic dragons across all 3 LOD tiers
- `recolor_tables.json` — Exact 19-entry index mappings
