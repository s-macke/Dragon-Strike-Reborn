# 3D Terrain Quadtree Renderer & Shading (`MATH.EXE`, `VGA.EXE`)

Complete technical specification of *DragonStrike v1.1*'s real-time 3D terrain renderer, verified directly from `data/MATH.EXE` (`0x16F7..0x2224`, `0x4824..0x5763`), `data/VGA.EXE` (`0x1AD2..0x1B16`, `0x1D5E..0x1E5E`), and `data/MAIN.EXE` (`0x6664..0x6694`, `0x6892`).

- **Reference Python Renderer**: [`tools/render_terrain_demo.py`](../tools/render_terrain_demo.py) → `extracted/terrain/demo_3d_views.png`

---

## 1. High-Level Pipeline (`MATH.EXE:math_dscc_slot11` @ `0x16F7`)

Each frame, `MAIN.EXE` calls `math_dscc_slot11(cam_x, cam_y, cam_z)` to render the sky/ground horizon, the `8 × 8`-cell terrain patch around the camera, and all interleaved entities (structures, dragons, projectiles) in strict back-to-front painter's order:

1. **Horizon Backdrop (`FUN_1000_1b6e` @ `0x1B6E`)**:
   - Before any terrain is drawn, renders a tilted 3D ground half-plane (6 vertices at `X = ±448`, `Y ∈ {0, -224}`, `Z ∈ {-128, 0, +128}` rotated by camera `pitch` and `roll` only — zero `yaw`) filled with the mission's ground/water color `DS:0x1DCD` (from `MAIN.EXE CS:0x6664[mission]`), over the sky color `DS:0x1DCE` (`CS:0x667C[mission] = 0x0A`).
   - Because flat water below sea level matches `DS:0x1DCD`, any pure-ocean terrain tile is skipped completely!
2. **Grid Snapping & Sub-Cell Camera Offset (`0x1724..0x1769`)**:
   - Snaps camera `(cam_x, cam_z)` to the nearest `2,048`-unit (`0x0800`) terrain grid vertex:
     ```c
     snap_x = (cam_x + 0x0400) & 0xF800;
     snap_z = (cam_z + 0x0400) & 0xF800;
     sub_x  = (cam_x - snap_x) * 2;   // CS:0x0181 (render units, in [-2048..+2048])
     sub_z  = (cam_z - snap_z) * 2;   // CS:0x0183 (render units, in [-2048..+2048])
     ```
   - Computes the heightmap index of the NW corner `(-4, -4)` of the `9 × 9` grid inside the `64 × 64` mission crop (`DS:0x0152`):
     ```c
     base_idx = ((snap_x >> 11) - ((snap_z >> 11) * 64)) + 0x071C;  // 0x71C = 28*64 + 28
     ```
3. **4-Corner Camera Transform Optimization (`0x17A2..0x18F0`)**:
   - Instead of rotating all 81 grid vertices (and hundreds of subdivided quadtree vertices) with 3D matrix multiplications, `MATH.EXE` exploits **linearity of 3D rotation**:
     - Places only the **4 outer corners** of the flat sea-level (`Y = 0`) `8 × 8`-cell patch at `(±16384 - sub_x, -cam_y, ±16384 - sub_z)` and rotates those 4 vertices once via `math_dsb0_slot04`.
     - Computes the rotated camera-space unit `+Y` up-vector `(up_x, up_y, up_z)` once in `FUN_1000_1b29` (`0x1B29`, stored in Q15 fixed-point at `CS:0x0179`, `0x017B`, `0x017D`):
       ```c
       up_x =  sin(-roll) * cos(pitch);   // CS:0x0179
       up_y =  cos(-roll) * cos(pitch);   // CS:0x017B
       up_z = -sin(pitch);                // CS:0x017D
       ```
     - Generates all **81 vertices** of the `9 × 9` grid (`CS:0x1C4A` midpoint parent pairs, `CS:0x1D8E` heightmap offsets) using **only bit-shifts and 3 multiplies per vertex**:
       ```c
       raw_elev = (heightmap[base_idx + d_off] - 15) << 8;  // stored at [v + 0x604] (signed!)
       elev = max(0, raw_elev);                             // clamped to sea level 0
       base_cam[v] = (base_cam[p0] >> 1) + (base_cam[p1] >> 1);
       cam[v]      = base_cam[v] + ((up_cam * elev) >> 15);
       ```
   - Keeping **both** the flat sea-level camera position (`base_cam` at `0x800/0xA00/0xC00`) and the signed pre-clamp height (`raw_elev` at `0x600`) allows the recursive quadtree to keep interpolating any further sub-vertices in camera space with zero rotation matrices!

---

## 2. Concentric LOD Rings & Back-to-Front Tile Order (`0x18F1..0x1972`)

The `8 × 8` patch contains **64 terrain tiles** sorted strictly back-to-front according to which sub-cell quadrant `(sub_x < 0, sub_z < 0)` the camera occupies (`CS:0x1ED9` → 4 × 64-entry tables at `0x1EE1`, `0x1F61`, `0x1FE1`, `0x2061`):

| Ring | Tile Count | Distance from Center | `min_bp` (3D Mode `0x21E1 == 0`) | Max Quadtree Splits (`detail=5`, `bp_base=2`) | Triangles / Tile |
| :---: | :---: | :---: | :---: | :---: | :---: |
| **Ring 0** (outer) | `28` | `4` cells | `detail_bp + 4` | `0` (`1×1` quad) | `4` |
| **Ring 1** | `20` | `3` cells | `detail_bp + 2` | `1` (`2×2` quads) | `16` |
| **Ring 2** | `12` | `2` cells | `detail_bp` | `2` (`4×4` quads) | `64` |
| **Ring 3** (under player) | `4` | `1` cell | `detail_bp` | `2` (`4×4` quads) | `64` |

- **Terrain Detail Table (`MATH.EXE CS:0x067D`, indexed by `DS:0x21E5 ∈ 0..5`)**:
  - `detail ∈ {0, 1, 2, 3}` → `detail_bp = 6` (0 splits on all rings; in non-3D modes `0x21E1 != 0`, `detail ≤ 2` also culls Ring 0, and `detail ≤ 1` culls Ring 0 + Ring 1).
  - `detail == 4` → `detail_bp = 4` (1 split on Rings 2 & 3).
  - `detail == 5` → `detail_bp = 2` (1 split on Ring 1, 2 splits on Rings 2 & 3).

---

## 3. Per-Tile Quadtree Subdivision (`FUN_1000_1983`, `FUN_1000_4cb3`..`0x51CD`)

For each of the 64 tiles (`FUN_1000_1983` @ `0x1983`):

1. **Copy 4 Tile Corners** (`NW`, `NE`, `SW`, `SE`) into a local `9 × 9` tile vertex buffer (`0x00A6`, `0x00B6`, `0x01C6`, `0x01D6` — stride `18` bytes / `9` words per row, supporting up to 4 subdivision levels `8×8` subquads!).
2. **All-Water Early-Out (`0x1A04`)**: If all 4 corners have `raw_elev ≤ 0` (`CS:0x1ED2 == 4`), skips the entire terrain quadtree for this tile and only draws entities located over the tile (setting their `AGL = entity.y`).
3. **Recursive Quadtree (`FUN_1000_4cb3` @ `0x4CB3`)**:
   - Computes the center vertex `C` (`FUN_1000_51cd` @ `0x51CD`):
     - `h_C = avg(h_NW, h_NE, h_SW, h_SE) + (noise[(v_idx + tile_seed) & 0xFF] >> shift_center)`
     - Sets **flat-quad flag** `CS:0x5762 = 1` if `h_NW == h_NE == h_SW == h_SE` (halts further subdivision immediately).
     - Interpolates `base_cam[C]` as the 4-corner average and displaces along `up_cam * max(0, h_C)`.
   - Decrements `bp -= 2`. If `bp > min_bp` and not flat (`CS:0x5762 == 0`):
     - Computes the 4 edge midpoints (`N`, `W`, `S`, `E`) via `FUN_1000_5102` (`0x5102`).
     - Recurses into the 4 child sub-quads in **painter's order** based on `(quad_cx - sub_x < 0, quad_cz - sub_z < 0)` (`CS:0x571A` jump table).
   - **Leaf Quad (`0x4D5F..0x4FF1`)**:
     - Emits **4 triangles fanning from center `C`** into the tile's draw queue (`0x1000`, 4 bytes per entry):
       - **North (`0x4EBE`)**: `(C, NW, NE)`
       - **South (`0x4F09`)**: `(C, SE, SW)`
       - **East (`0x4F4E`)**: `(C, NE, SE)`
       - **West (`0x4FA1`)**: `(C, SW, NW)`
     - Emitted in strict back-to-front order (`CS:0x5722` jump table) with **interleaved entity drawing (`FUN_1000_5314`)** right between the far pair and near pair of triangles so ground structures, ships, and low-flying dragons occlude cleanly against hillsides!
4. **Shipped Fractal Noise Table (`CS:0x0187..0x0286`) — Zeroed in v1.1!**
   - Both `FUN_1000_5102` (edge midpoints, shift `[4, 3, 2, 1]`) and `FUN_1000_51cd` (center midpoints, shift `[5, 4, 3, 2]`) index a 256-byte signed fractal displacement table at `MATH.EXE CS:0x0187`.
   - In shipped *DragonStrike v1.1*, **all 256 bytes of `CS:0x0187..0x0286` are `0x00`** (never written at runtime), meaning Westwood disabled fractal roughness before release — turning the quadtree into pure smooth bilinear/diamond interpolation of `KRYNN.CMP`!
   - *(Bonus original quirk)*: `FUN_1000_5102` at `0x51C6` wrote `mov word [0xe00], 1` instead of `mov word [di+0xe00], 1` (omitting the `di` index on the cached-edge flag).

---

## 4. `TERRAIN.COL` Slope & Elevation Shading (`MATH.EXE:0x4E92` + `VGA.EXE:0x1AD2`)

Every emitted terrain triangle computes two inputs before calling `VGA.EXE` `vga_ds3c_slot15` (`DS:0x003C` @ `VGA:0x1AD2`):

1. **Maximum Elevation (`AX`)**: `max(h_v0, h_v1, h_C)` across the triangle's 3 vertices (signed pre-clamp height).
2. **Directional East–West Slope (`DX`)**:
   - North triangle `(C, NW, NE)`: `dx = h_NW - h_NE`
   - South triangle `(C, SE, SW)`: `dx = h_SW - h_SE`
   - East triangle `(C, NE, SE)`: `dx = 2 * (h_C - ((h_NE + h_SE) >> 1))`
   - West triangle `(C, SW, NW)`: `dx = 2 * (((h_NW + h_SW) >> 1) - h_C)`
   - Notice all 4 compute **`h_west - h_east`** (positive when facing **East**, negative when facing **West** — sunlight shines from the East/Upper-East!).
   - Normalized by quadtree leaf scale (`MATH.EXE:0x4E9B..0x4EAE`) using symmetric arithmetic shift `sign(dx) * (|dx| >> shift)`:
     - `shift = CS:[bp + 0x4EB6]`: `4` (`÷16`) at 1×1, `3` (`÷8`) at 2×2, `2` (`÷4`) at 4×4, `0` (`÷1`) at 8×8.
3. **Color Selection in `VGA.EXE:0x1AD2` (`vga_ds3c_slot15`)**:
   - If **`AX ≤ 0`**: returns water color `DS:0x1DCD` (which `FUN_1000_4824` skips drawing because the horizon backdrop already painted it!).
   - Otherwise, clamps `DX` to `[-64 .. +64]`, reads a shade offset from `VGA.EXE CS:0x1DDE`, and adds it to one of the **3 × 16-color `TERRAIN.COL` ramps** loaded into VGA DAC `0xD0..0xFF`:
     - **`AX ≤ 2,048` (`0x0800`, raw height `16..23`)**: Lowlands band **`0xD8 + shade`** (`0xD0..0xDF`)
     - **`2,048 < AX ≤ 3,072` (`0x0C00`, raw height `24..27`)**: Highlands band **`0xE8 + shade`** (`0xE0..0xEF`)
     - **`AX > 3,072` (raw height `28..63`)**: Mountains / Peaks band **`0xF8 + shade`** (`0xF0..0xFF`)

### Verified DOS `VGA.EXE` Shading Quirk (`VGA:0x1AEF`)

`VGA.EXE` stores a smooth 129-entry **`int16_le`** Lambertian lighting curve centered at `CS:0x1DDE` (`word[-64..+64]` spanning `-7` in deep shadow, `+2` on flat land, peaking at `+7` on sunlit slopes `dx ∈ [+15..+20]`, then gently tapering back to `+2` on vertical cliffs).

However, at `VGA.EXE:0x1AEE..0x1AF4`:
```asm
mov si, dx                  ; si = dx in [-64..+64] (missing `shl si, 1`!)
mov dx, [cs:si + 0x1dde]    ; reads 16-bit word at BYTE offset dx!
...
mov bh, dl                  ; keeps low byte only
```
Because `si` is not multiplied by 2 before indexing the 16-bit word table:
- **Even `dx = 2k`** reads `word[k]` (effectively **halving the slope gain** to `[-5 .. +7]` instead of `[-7 .. +7]`). Because raw terrain heights are multiples of `256`, `dx >> shift` is almost always even on Rings 0–2!
- **Odd `dx = 2k + 1`** (which occurs on subdivided sub-quads where midpoint differences are odd after shifting) reads the **high sign-extension byte** of the previous `int16_le` entry (`-1` when negative, `0` when non-negative), snapping odd-slope triangles to neutral mid-tone (`0xD7`/`0xD8`)!

Modern reimplementations can easily offer a toggle between **DOS-Authentic** (`byte[0x1dde + dx]`) and **Intended Word-Indexed Lambertian** (`word[0x1dde + dx * 2]`).

---

## 5. Exact Entity Height-Above-Terrain (`AGL`, `DS:0x1386`)

Whenever `FUN_1000_5314` (`0x5314`) interleaves an entity into its leaf quad, it calls one of 4 per-triangle barycentric plane-interpolation routines (`CS:0x572A` → `0x53F8` North, `0x54A1` East, `0x554A` South, `0x55F3` West) to compute the exact interpolated terrain elevation directly beneath `(entity.x, entity.z)` and stores:
```c
DS[0x1386 + entity*2] = entity.y - ground_y;   // exact height above terrain (AGL)
```
This exact `AGL` value is what `MAIN.EXE` uses on the very next frame for `"LOW ALTITUDE!"` (`< 200`), `"VERY LOW ALTITUDE!"` (`< 90`), safe landing vs crash (`< 10`), and AI ground-avoidance!

---

## 6. Verification

Run the standalone Python reference renderer against the original DOS data:

```bash
python3 tools/render_terrain_demo.py
```

This generates `extracted/terrain/demo_3d_views.png`, rendering 4 authentic mission viewpoints (side-by-side comparison of **DOS-authentic** vs **smooth Lambertian** shading) using the exact `MATH.EXE` quadtree, `KRYNN.CMP` heightmap, `TERRAIN.COL` sub-palettes, and `VGA.EXE` shading table.
