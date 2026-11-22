# Missions & 3D Terrain Heightfields (`MISSION.DAT`, `KRYNN.CMP`)

All binary structures and terrain heightfield rules below were verified directly from `MAIN.EXE` (`FUN_1000_63a0`, `FUN_1000_6892`, `FUN_1000_5ff9`) and `MATH.EXE` (`math_dscc_slot11`).

---

## 3D Terrain Heightfield (`KRYNN.CMP`)

There is **no separate heightmap file** — **`data/KRYNN.CMP` (320×200)** serves as both the overworld map illustration and the world elevation heightfield:

1. **Per-mission `64 × 64` crop (`MAIN.EXE:0x6892`)**:
   - Reads the mission's `(map_x, map_y)` center from `MISSION.DAT`.
   - Crops `[map_x - 32 .. map_x + 31] × [map_y - 32 .. map_y + 31]` from the decompressed `320×200` `KRYNN.CMP` frame into `DS:0x0152..0x1151` (`4,096` bytes).
   - Masks each pixel byte with **`& 0x3F`** (`0..63`), stripping the upper 2 palette-band bits.
   - Note: Mission 05 (`y=180 → y1=211`) and Mission 18 (`y=23 → y0=-9`) extend slightly beyond the `0..199` vertical bounds of `KRYNN.CMP`.
2. **Elevation & Sea Level (`MATH.EXE:0x16f7`)**:
   - Grid spacing is `0x0800` (`2,048`) world units per cell; a local 9×9 (`81`-vertex) midpoint-subdivided patch around the player is displaced vertically.
   - **Sea level = `15` (`0x0F`)**:
     ```c
     elev = (height - 15) << 8;
     if (elev < 0) elev = 0;  // h in 0..15 clamps flat to water level 0
     ```
   - Land heights `16..63` span `256 .. 12,288` world units, shaded with the mission's 48-color `TERRAIN.COL` sub-palette (`MAIN.EXE:0x6694`, loaded into VGA DAC `0xD0..0xFF`).

---

## `MISSION.DAT` Binary Format (`4,540` bytes)

`MISSION.DAT` contains **24 sequential length-prefixed mission records** (`0..22` campaign missions + `23` Free-For-All template = `4,536` bytes), followed by 4 trailing zero bytes (`00 00 00 00`).

### Mission Header (`8` bytes)

| Offset | Type | Field | Notes |
| ---: | --- | --- | --- |
| `0x00` | `uint16_le` | `record_size` | Total byte length of this mission record (`8 + entity_count * 24`) |
| `0x02` | `uint16_le` | `map_x` | Center X coordinate on `KRYNN.CMP` (`x0 = map_x - 32`) |
| `0x04` | `uint16_le` | `map_y` | Center Y coordinate on `KRYNN.CMP` (`y0 = map_y - 32`) |
| `0x06` | `uint16_le` | `entity_count` | Number of 24-byte entity entries following (`2..10`) |

### Entity Record (`24` bytes, loaded by `MAIN.EXE:0x63a0`)

Slot `0` is always the player mount; slots `1..N-1` are enemies, allies, and 3D structures.

| Offset | Type | `DS` Array | Field | Notes |
| ---: | --- | :---: | --- | --- |
| `0x00` | `int16_le` | `0x2061` | `pos_x` | Initial world X |
| `0x02` | `int16_le` | `0x2089` | `pos_y` | Initial world altitude (ships = `0`, dragons = `800..7000`) |
| `0x04` | `int16_le` | `0x20b1` | `pos_z` | Initial world Z |
| `0x06` | `uint16_le` | `0x1fe9` | `yaw` | Heading (`0..65535` = `0°..360°`) |
| `0x08` | `int16_le` | `0x2011` | `pitch` | Pitch angle |
| `0x0A` | `int16_le` | `0x1fc1` | `roll` | Bank/roll angle |
| `0x0C` | `uint16_le` | `0x2039` | `speed` | Initial velocity/throttle |
| `0x0E` | `uint16_le` | `0x20d9` | `ai_script_id` | Index into `MAIN.EXE` `CS:0x1e8a` AI/behavior script table (`0x2E` = idle in Preview Landscape mode) |
| `0x10` | `uint8` | `0x1ea2` | `team` | Faction / wing group (`0`, `1`, `2`, ...) |
| `0x11` | `int8` | `0x1dee` | `ac` | AD&D Armor Class (e.g., `-11` Red/Death Dragon, `-6` Bronze, `+3` Wyvern) |
| `0x12` | `uint8` | `0x1e02` | `save_vs_breath` | AD&D Saving Throw vs Breath Weapon / Poison (`0..22`; lower is better) |
| `0x13` | `uint8` | `0x1e16`/`0x1e2a` | `hp` | Initial and maximum Hit Points |
| `0x14` | `int8` | `0x1e3e` | `thac0` | AD&D THAC0 (e.g., `-9` Death Dragon, `-7` Red, `0` Bronze, `+13` Wyvern) |
| `0x15` | `uint8` | `0x1e52` | `breath_dice` | Breath weapon dice count `N` (`0` for non-breath creatures) |
| `0x16` | `uint8` | `0x1e66` | `damage_bonus` | Flat bonus added to both breath damage and melee claw/bite rolls |
| `0x17` | `uint8` | `0x1e8e` | `type_id` | Creature sprite ID (`0..12`) or 3D polygon structure ID (`60..79`) |

---

## Entity Type Table (`MAIN.EXE` `CS:0x6170` & `CS:0x617d`)

Types `3..6` (White, Black, Green, Blue Dragons) reuse the Red Dragon sprite sheets (`DRAKE7*.CMP`) with runtime 19-byte palette-index recolor tables (`FUN_1000_60a4`):

| `type_id` | Creature / Object | Sprite / Model | Recolor Offset |
| ---: | --- | --- | ---: |
| `0` | Bronze Dragon | `MOUNT0.CMP` / `DRAKE0*` | `0` |
| `1` | Silver Dragon | `MOUNT1.CMP` / `DRAKE1*` | `0` |
| `2` | Gold Dragon | `MOUNT2.CMP` / `DRAKE2*` | `0` |
| `3` | White Dragon | `DRAKE7*` | `19` |
| `4` | Black Dragon | `DRAKE7*` | `38` |
| `5` | Green Dragon | `DRAKE7*` | `57` |
| `6` | Blue Dragon | `DRAKE7*` | `76` |
| `7` | Red Dragon | `DRAKE7*` | `0` |
| `8` | Wyvern | `DRAKE8*` | `0` |
| `9` | Draconian | `DRAKE9*` | `0` |
| `10` | Manticore | `DRAKEA*` | `0` |
| `11` | Death Dragon | `DRAKEB*` | `0` |
| `12` | Beholder | `DRAKEC*` | `0` |
| `60..79` | 3D Structures (Towers, Ships, Keeps, Flying Citadels) | `MATH.EXE` 3D polygon models | — |

---

## Extraction & Verification

Run the extractor:

```bash
python3 tools/extract_missions.py
```

Outputs:
- `extracted/terrain/krynn_heightmap_raw.png` & `krynn_heightmap_vis.png` — Full 320×200 Krynn heightfield (`0..63` raw and 4× visible).
- `extracted/terrain/krynn_missions_map.png` — 2× Map of Krynn overlaid with all 24 mission `64×64` crop boxes.
- `extracted/terrain/contact_sheet_terrain.png` — Hillshaded overview of all 24 mission heightmaps colored with their `TERRAIN.COL` themes.
- `extracted/terrain/missions/mission_00..23_{raw,shaded}.png` — Individual `64×64` mission heightmaps.
- `extracted/missions/missions.json` & `missions_summary.txt` — Full parsed `MISSION.DAT` data.
