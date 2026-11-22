# 3D Polygon Model Format (`MATH.EXE`)

All 26 3D polygon models in *DragonStrike v1.1* (the 5-frame flying polygon dragon, the Beholder, 19 structures/ships/citadels, and 1 unreferenced pillar) are embedded directly in `data/MATH.EXE` and rendered by `math_dsc0_slot08` (`MATH:0x2234`, labeled `"DRAW OBJECT"`), `FUN_1000_06c1`, and `FUN_1000_236f`.

---

## Binary Structure (`MATH.EXE:0x06c1`, `0x236f`)

Each model at segment offset `off` consists of:

| Section | Type | Notes |
| --- | --- | --- |
| `num_parts` | `uint16_le` | Number of depth-sorted sub-parts (`1..8`). Vertices `0..num_parts-1` act as painter's-algorithm sort anchors in `math_dsc0_slot08`. |
| `part_offs` | `uint16_le[num_parts]` | Byte offsets to each part's face list, **relative to `faces_base`** (the byte immediately following the vertex array). |
| `v_start` | `uint16_le` | Starting vertex index (always `0`). |
| `num_verts` | `uint16_le` | Total vertex count. |
| `vertices` | `int16_le[num_verts][3]` | Signed 16-bit `(x, y, z)` coordinates (`+X` right, `+Y` up, `+Z` forward/nose — left-handed engine space; see [coordinate-systems.md](../coordinate-systems.md)). |
| `faces` | variable | At `faces_base + part_offs[p]` for each part `p`. |

### Face / Line List Encoding (`MATH.EXE:0x236f`)

Each part is a sequence of primitives terminated by `num_edges == 0`:

| Byte(s) | Field | Notes |
| --- | --- | --- |
| `0` | `uint8 color_idx` | `PAL.CMP[0]` palette index (optionally remapped through `CS:0x0029` for polygon dragon species). |
| `1` | `uint8 num_edges` | `0` = end of part; `1..2` = 3D polyline (no backface culling); `>= 3` = closed convex polygon. |
| `2 .. 2 + num_edges` | `uint8 verts[num_edges + 1]` | For polygons, closed loop `[v0, v1, ..., v_{n-1}, v0]`; for lines (`num_edges == 1`), `[v0, v1]`. |

- **Winding**: Verified via signed volume across all closed meshes (`> 0` in right-handed `(X, Y, Z)`) — vertex order is standard **counter-clockwise (CCW) outward-facing** (directly compatible with Wavefront `.obj`).
- **Data quirk**: Model `@0x25fd` (`type 73`, Temple of Takhisis) ends with a single `0x00` terminator byte at `0x27cb` instead of `00 00` right before `@0x27cc` begins.

---

## Lookup Tables in `MATH.EXE`

- **Creatures (`type_id 0..12`, `MATH.EXE:0x0b98`–`0x0bc4`)**:
  - Model base index: `CS:0x0d25[type_id * 2]` → pointer array at `CS:0x0d3f` (indexed by animation frame).
  - Types `0..11` share the 5-frame dragon mesh (`0x0d6f`, `0x0eb1`, `0x0ff3`, `0x1135`, `0x1277`) with 12 per-species color remap tables at `CS:0x0bdf[type_id]` (`0x0bf9`..`0x0d0c`).
  - Type `12` uses the Beholder mesh (`0x13b9`).
- **Structures (`type_id 60..79`, `MATH.EXE:0x241b`–`0x243e`)**:
  - `20 × 10` table of `uint16` pointers at `CS:0x2459 + (type_id - 60) * 20 + variant * 2`.
  - Variants `0..7` point to the intact mesh; variants `8..9` point to the destroyed/wreckage mesh for destructible camps (`type 63`) and ships (`types 74..77`).

---

## Model Catalog (`26` Unique Models)

| Offset | Types | Verts | Faces / Lines | Visual Identification |
| :---: | --- | ---: | ---: | --- |
| `0x0d6f`–`0x1277` | `0..11` | 24 | 25 / 0 | Flying Dragon (5 wing-flap animation frames; 12 species recolors) |
| `0x13b9` | `12` | 35 | 16 / 0 | Beholder (faceted sphere with yellow eye & vertical pupil) |
| `0x25fd` | `73` | 35 | 39 / 0 | Temple of Takhisis / Neraka Dark Spire |
| `0x27cc` | `66` | 46 | 29 / 0 | Fortified Gatehouse / Archway |
| `0x29b3` | `78` | 20 | 15 / 0 | City Wall / Rampart |
| `0x2a9e` | `79` | 31 | 22 / 0 | Wall Keep with Spire Tower |
| `0x2bf6` | `64` | 64 | 29 / 0 | Icewall Castle / Cliffside Keep |
| `0x2e5b` | `72` | 21 | 1 / 9 | Dark Pit / Crater / Abyss (flat circle with colored sparks) |
| `0x2f16` | `65, 71` | 39 | 32 / 0 | Walled Fortress with 4 Cyan Corner Turrets |
| `0x30eb` | *(unused)* | 12 | 6 / 0 | Unreferenced Rectangular Pillar with ground shadow |
| `0x316a` | `60, 67, 68` | 21 | 14 / 0 | Watchtower with ground shadow |
| `0x3259` | `74..77` (v8–9) | 25 | 8 / 4 | Destroyed / Sunken Shipwreck Debris |
| `0x333d` | `74` | 18 | 11 / 1 | Single-Mast Sloop / Supply Ship |
| `0x3404` | `75` | 30 | 25 / 1 | Dragon-Prow Galley / Warship |
| `0x3570` | `76` | 60 | 46 / 4 | Three-Mast Galleon / Flagship |
| `0x382b` | `61` | 87 | 49 / 0 | Ruined / Breached Keep (Southern Ergoth outpost) |
| `0x3ba4` | `77` | 62 | 50 / 2 | Ice Boat / Outrigger Skiff (Icewall) |
| `0x3e8e` | `70` | 88 | 38 / 0 | Tower of High Sorcery / Octagonal Citadel |
| `0x41c3` | `62` | 35 | 18 / 1 | Mountain Keep with Red Pennant Flag |
| `0x431f` | `63` (v8–9) | 12 | 3 / 0 | Destroyed Siege Camp (burning rubble) |
| `0x4386` | `63` | 34 | 19 / 4 | Siege Camp / Pavilion & Tents |
| `0x44f5` | `69` | 59 | 70 / 1 | Flying Citadel (floating rock cone with castle keep) |

---

## Extraction & Verification

Run the extractor:

```bash
python3 tools/extract_models.py
```

Outputs in `extracted/models/`:
- `palette_pal0.mtl` — Shared Wavefront material library for all 256 `PAL.CMP[0]` colors.
- `creatures/` — `dragon_frame0..4.obj`, `beholder.obj`, and `species/00_bronze_dragon.obj` .. `11_death_dragon.obj`.
- `structures/` — All 20 structure `.obj` files (19 referenced + 1 unreferenced).
- `contact_sheet_models.png` — Isometric 3D software-rendered contact sheet of all 26 unique models.
- `manifest.json` — Model offsets, counts, and type-ID cross-references.
