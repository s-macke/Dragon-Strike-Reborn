# 3D Coordinate Systems, Scales & Boundaries

Complete specification of all coordinate spaces, unit scales, Euler angle conventions, transformations, and world/altitude boundaries in *DragonStrike v1.1*, verified directly from `data/MAIN.EXE` and `data/MATH.EXE`.

---

## Quick Summary

- **Handedness & Axes**: *DragonStrike* uses a **left-handed, Y-up** coordinate system everywhere (same convention as DirectX / Unity):
  - **`+X`** = **East** (World) / **Right** (Model & Camera)
  - **`+Y`** = **Up / Altitude** (World, Model & Camera)
  - **`+Z`** = **North** (World) / **Forward / Nose** (Model & Camera)
- **The Big Surprise — 2:1 Horizontal Scale Compression**:
  - In **World / Simulation Space** (`MISSION.DAT`, physics, AI), **`X` and `Z` are stored at HALF the scale of `Y` (and of 3D render/model space)** so a huge 32×32-cell playable map fits inside signed 16-bit integers (`-32768..+32767`).
  - Whenever `MATH.EXE` transforms entities or terrain into **3D Render Space**, it shifts `ΔX` and `ΔZ` left by 1 (`× 2`) while leaving `ΔY` unscaled (`× 1`):
    ```c
    render_dx = (entity.x - camera.x) * 2;
    render_dy = (entity.y - camera.y);      // altitude is already 1:1 with render/model units!
    render_dz = (entity.z - camera.z) * 2;
    ```
  - Likewise, in the physics integrator (`MATH.EXE:math_dsc4_slot09` @ `0x57a8`), vertical velocity `ΔY` has an explicit `* 2` factor relative to `ΔX` and `ΔZ` so diagonal flight maintains true geometric pitch angles.

---

## The 6 Coordinate Spaces

```
KRYNN.CMP (320×200) ──[crop 64×64]──▶ Mission Heightmap (col 0..63 E, row 0..63 S)
                                              │
                                    1 cell = 2048 world X/Z
                                    center (32,32) = (0, 0)
                                    height = max(0, (h - 15) * 256)
                                              ▼
Local Model Space (int16, 1:1) ──[R_obj]──▶ World / Simulation Space (X,Z half-scale; Y 1:1)
                                              │
                                    ΔX×2, ΔY×1, ΔZ×2
                                              ▼
                                    Yaw-Only Relative Space (DS:0x130E/0x1336/0x135E) ──▶ Crystal Ball Radar
                                              │
                                    Rotate by Camera Pitch & Roll
                                              ▼
                                    Camera / View Space (DS:0x1426/0x144E/0x1476, +Z forward)
                                              │
                                    Perspective divide (focal = 128, center = (160, 76))
                                              ▼
                                    Screen Viewport (224×96 px inside 320×200 VGA)
```

---

## 1. Terrain Heightmap Space (`KRYNN.CMP` → `64×64` Mission Crop)

Verified from `MAIN.EXE:0x6892`, `MAIN.EXE:0x8524`, and `MATH.EXE:math_dscc_slot11` (`0x16f7`).

- **Source**: `data/KRYNN.CMP` (`320 × 200` bytes). For each mission, `MAIN.EXE:0x6892` crops a `64 × 64` window centered on `(map_x, map_y)` from `MISSION.DAT` into `DS:0x0152..0x1151` (`4,096` bytes), masking every byte with `& 0x3F` (`0..63`).
- **Axes**:
  - `col` (`0..63`): increases **East (`+X`)**
  - `row` (`0..63`): increases **South (`-Z`)** — note the Y-flip between 2D image rows and 3D North!
- **Origin & Cell Size**:
  - Grid cell `(col=32, row=32)` corresponds to World `(X=0, Z=0)`.
  - **1 terrain cell** = **`2,048` (`0x0800`) world X/Z units** = **`4,096` (`0x1000`) 3D render units**.
  - World `(X, Z)` → Heightmap `(col, row)` (`MATH.EXE:0x1728..0x1763`, `MAIN.EXE:0x8524`):
    ```c
    // Snapped nearest cell (used by terrain renderer math_dscc_slot11):
    int16 snap_x = (cam_x + 0x0400) & 0xF800;   // round to nearest 2048
    int16 snap_z = (cam_z + 0x0400) & 0xF800;
    int col = (snap_x >> 11) + 32;              // East  (range 16..48)
    int row = 32 - (snap_z >> 11);              // South (range 16..48; +Z = North!)
    int base_idx = (row - 4) * 64 + (col - 4);  // 0x71c = 28*64 + 28 when snap=(0,0)
    ```
- **Why `64×64` when playable world is `~31×31` cells?**
  - Signed 16-bit world coordinates `[-31743 .. +31743]` span `±15.5` cells around `(32, 32)` → cells `16..48`.
  - The terrain renderer (`math_dscc_slot11`) builds a local **`9 × 9`-vertex (`8 × 8`-cell, `±4` cells)** quadtree patch around the snapped camera cell (`MATH.EXE CS:0x1d8e`, `dcol ∈ [-4..+4]`, `drow ∈ [-4..+4]`), spanning `±0x4000` (`±16,384`) render units (`±8,192` world X/Z units).
  - The extra margin in the `64×64` crop guarantees the `±4`-cell visible patch (cells `12..52`) never reads out of bounds near the playable map edge.
- **Elevation Mapping (`MATH.EXE:0x1825`, `MAIN.EXE:0x854b`)**:
  - **Sea level = `15` (`0x0F`)**.
  - `height_world = max(0, (raw_h - 15) * 256)` (`<< 8`).
  - Water (`raw_h ∈ 0..15`) clamps flat to **`Y = 0`**.
  - Land (`raw_h ∈ 16..63`) spans **`Y = 256 .. 12,288`** (note: the flight ceiling is `10,000`, so the highest peaks `raw_h ≥ 55` rise above the flight ceiling!).

---

## 2. World / Simulation Space (Physics, `MISSION.DAT` & AI)

Verified from `MAIN.EXE:0x63a0` (mission loader), `MAIN.EXE:0x4443..0x4600` (physics tick), `MAIN.EXE:0x503b` (AI script interpreter), and `MATH.EXE:math_dsc4_slot09` (`0x57a8`).

All 20 entity slots (`slot 0` = player, `1..19` = creatures, projectiles, structures; indexed by `si = slot * 2`) share **one unified simulation space**:

| Simulation `DS` Array | Render Snapshot `DS` | Type | Field | Notes |
| :---: | :---: | --- | --- | --- |
| `0x2061` (+ frac `0x1F49`) | `0x1D2F` | `int16` (+ `uint16` frac) | `pos_x` | East (`+`) / West (`-`), **half render scale** |
| `0x2089` (+ frac `0x1F71`) | `0x1D57` | `int16` (+ `uint16` frac) | `pos_y` | Altitude Up (`+`), **1:1 render scale** |
| `0x20B1` (+ frac `0x1F99`) | `0x1D7F` | `int16` (+ `uint16` frac) | `pos_z` | North (`+`) / South (`-`), **half render scale** |
| `0x1FE9` | `0x1CB7` | `uint16` (BAM16) | `yaw` | Heading (`0` = North, clockwise) |
| `0x2011` | `0x1CDF` | `int16` (BAM16) | `pitch` | Negative = nose UP, Positive = nose DOWN |
| `0x1FC1` | `0x1C8F` | `int16` (BAM16) | `roll` | Positive = bank RIGHT, Negative = bank LEFT |
| `0x2039` | `0x1D07` | `uint16` | `speed` | Forward airspeed (`0` = landed/stationary) |
| `0x1386` | — | `int16` | `agl` | Height above terrain surface (computed by terrain renderer) |
| `0x12E6` | — | `uint16` | `dist` | Approximate distance to camera (`math_dsd4_slot13 << 1`) |

> **Render Snapshot (`MAIN.EXE:0x8524`)**: Each frame, `MAIN.EXE` copies `0x1FC1..0x20D8` → `0x1C8F..0x1DA6`, adds wing-flap altitude/pitch bobbing to creatures, and applies the player's camera look-direction (`0x1C8B`: `0x0000` Front, `0x4000` Right, `0x8000` Rear, `0xC000` Left via `FUN_1000_8623`) so the simulation state is never corrupted by looking sideways or backward.

### Angle Representation (16-Bit Binary Angular Measure — BAM16)

All angles are 16-bit full-circle binary angles (`0x0000..0xFFFF` = `0°..360°`, `1° ≈ 182.044` units). Trig tables in `MATH.EXE` use the **high byte** (`angle >> 8`, 256 steps = `1.40625°` resolution) indexing signed Q15 fixed-point tables (`[-32767..+32767]`):
- `sin(idx)` at `MATH.EXE CS:0x038B` (`256 × int16`)
- `cos(idx)` at `MATH.EXE CS:0x040B` (`256 × int16`, i.e., `sin[(idx + 64) & 0xFF]`)

#### Compass / Yaw Convention (verified from `MAIN.EXE:0x3D1E` compass & `MATH.EXE:0x57A8`)

| `yaw` (hex) | Degrees | Compass | Movement Direction | Compass HUD Pixel |
| :---: | :---: | :---: | :---: | :---: |
| `0x0000` | `0°` | **North (N)** | `+Z` | `(295, 2)` (Top) |
| `0x4000` | `90°` | **East (E)** | `+X` | `(307, 11)` (Right) |
| `0x8000` | `180°` | **South (S)** | `-Z` | `(296, 20)` (Bottom) |
| `0xC000` | `270°` | **West (W)** | `-X` | `(282, 11)` (Left) |

#### Flight Kinematics (`MATH.EXE:math_dsc4_slot09` @ `0x57A8`)

Every physics tick (`MAIN.EXE:0x4481` / `0x44B2`):
1. **Bank-to-turn coupling**: If `roll != 0`, `yaw += (roll >> 4)` (or `+1` if `roll > 0` and `roll >> 4 == 0`). Positive roll banks right and turns clockwise (increasing `yaw`).
2. **16.16 Fixed-Point Position Integration**:
   ```c
   // Using 8-bit trig index: sin(-a) = -sin(a), cos(-a) = cos(a)
   // speed is scaled by 1/256 per tick (with 16-bit fractional accumulators):
   pos_x_fixed += +sin(yaw) * cos(pitch) * speed;          // +X = East  (half scale)
   pos_y_fixed += -sin(pitch) * speed * 2;                 // +Y = Up    (full scale -> *2!)
   pos_z_fixed += +cos(yaw) * cos(pitch) * speed;          // +Z = North (half scale)
   ```
   - **Pitch `< 0`** (`-0x2800..0`, `-56.25°..0°`) → nose **UP** (`ΔY > 0`, climbing).
   - **Pitch `> 0`** (`0..+0x2800`, `0°..+56.25°`) → nose **DOWN** (`ΔY < 0`, diving).

### Distance Approximation (`MATH.EXE:math_dsd4_slot13` @ `0x496A`, `math_dse0_slot16` @ `0x49B2`)

Instead of `sqrt(dx² + dy² + dz²)`, both AI and LOD sorting use the fast 3D octant norm:
```c
// Sort |dx|, |dy|, |dz| so a >= b >= c:
dist = min(0x7FFE, a + (b >> 1) + (c >> 1));
```
Note that `math_dsd4_slot13` operates directly on **World Space** differences `(ΔX, ΔY, ΔZ)` (without doubling `ΔX`/`ΔZ`), and `math_dsd0_slot12` stores `dist << 1` into `DS:0x12E6`.

### AI & Mission Script Coordinates (`MAIN.EXE:0x503B`)

AI scripts (`CS:0x0440`, pointer table `CS:0x1E8A`, 80 scripts) operate directly in **World / Simulation Space**:
- **Waypoint steering (`0x50A5`)**: Reads literal world `(target_x, target_y, target_z)` straight from script bytecode (`[cs:di+0x442]`, `+0x444`, `+0x446`), computes `dx = target_x - pos_x`, `dz = target_z - pos_z`, calls `0x5E08` (yaw/bank steering toward `(dx, dz)`), and calls `0x5E6E` (pitch steering toward `target_y`).
- **Target pursuit (`0x50EC`)**: Computes `dx = target.x - self.x`, `dz = target.z - self.z`, `dy = (target.y + 12) - self.y` directly in World Space and clamps `pos_y` upward if `agl` (`[si+0x1386]`) drops below `0`.
- **Altitude checks (`0x50C6`, `0x51F3`)**: Branch on absolute altitude `[si+0x2089]` or height-above-ground `[si+0x1386]`.

---

## 3. 3D Local Model & Render Space (`MATH.EXE`)

Verified from `MATH.EXE:math_dsc0_slot08` (`0x2234`) and raw `int16` vertex data in `data/MATH.EXE`.

- **Units**: **1:1 with World `Y` (altitude)**, and **2× World `X`/`Z`**.
  - 1 terrain grid cell = `4,096` render units (`2,048` world X/Z units).
- **Local Model Axes**:
  - **`+X`** = Starboard / Right wing (`dragon_frame0` wingtips at `X = -66` left, `+66` right)
  - **`+Y`** = Dorsal / Up (`dragon_frame0` back at `Y = +4`, Watchtower `Y ∈ [0, +200]`, Tower of High Sorcery `Y ∈ [0, +1200]`, Flying Citadel `Y ∈ [-800, +800]`)
  - **`+Z`** = Forward / Nose (`dragon_frame0` snout at `Z = +48`, tail tip at `Z = -72`)
- **Representative Model Sizes (raw `int16` render units)**:
  - **Flying Dragon**: `132` wide × `31` tall × `120` long (`~3%` of a terrain cell)
  - **Watchtower (`type 60`)**: `200` tall (`~5%` of a terrain cell)
  - **Three-Mast Galleon (`type 76`)**: `128` wide × `400` tall × `328` long
  - **Walled Fortress (`type 65`)**: `2,000 × 800 × 2,000` (`~0.5` terrain cell wide)
  - **Tower of High Sorcery (`type 70`)**: `1,200 × 1,200 × 1,360`
  - **Flying Citadel (`type 69`)**: `750 × 1,600 × 580` (`Y ∈ [-800, +800]`, centered on its keep base)
- **Structures ignore Pitch & Roll**: `FUN_1000_23fb` (`MATH.EXE:0x23fb`) temporarily zeroes `roll` and `pitch` before drawing types `60..79`, so structures only rotate by `yaw`.

---

## 4. Rotation Engine & Camera / View Space (`MATH.EXE:math_dsb0_slot04`)

Verified from `MATH.EXE:0x6132..0x62D1`, `0x2234..0x22A7`, and `0x6374..0x6406`.

`math_dsb0_slot04` applies three sequential 2D Givens rotations to all vertices in the scratch buffer (`X` at `0x0004`, `Y` at `0x0204`, `Z` at `0x0404`):

| Sub-routine | Axis | Angle Input | Equations (`c = cos(θ), s = sin(θ)`) |
| :---: | :---: | --- | --- |
| `0x61C0` | **Y (Yaw)** | `θ = +AX` (`yaw`) | `X' = c·X - s·Z`, `Z' = c·Z + s·X` |
| `0x621B` | **X (Pitch)** | `θ = +BX` (`pitch`) | `Z' = c·Z - s·Y`, `Y' = c·Y + s·Z` |
| `0x6278` | **Z (Roll)** | `θ = -CX` (`-roll`) | `Y' = c·Y - s·X`, `X' = c·X + s·Y` |

The Carry flag (`CF`) chooses forward (World → Camera) vs inverse (Model → World) order:
- **`CF = 0` (`CLC`, World → Camera)**: **`Yaw(yaw)` → `Pitch(pitch)` → `Roll(-roll)`**
  - Used for terrain (`0x17FC`), 3D models after world translation (`0x22A2`), and entity centers (`0x63BF` / `0x63E4`).
- **`CF = 1` (`STC`, Model → World)** with negated `(-yaw, -pitch, -roll)`: **`Roll(+roll)` → `Pitch(-pitch)` → `Yaw(-yaw)`**
  - Exact inverse of the camera transform (`math_dsc0_slot08` @ `0x2256..0x225D`).

### Two-Stage Entity Transform (`FUN_1000_6374`)

For every active entity `di`, `math_dsd0_slot12` calls `FUN_1000_6374` to compute two intermediate spaces:
1. **Yaw + Pitch (no Roll) Space** (`DS:0x130E` X, `DS:0x1336` Y, `DS:0x135E` Z):
   - Used by the **Crystal Ball / Radar (`MAIN.EXE:0x3E27`)**:
     - Radar screen X = `44 + ((X_rel + (X_rel >> 3) + 128) >> 8)` (approx `44 + X_rel / 227.5`, `+X` right)
     - Radar screen Y = `165 - (Z_rel >> 8)` (`+Z` forward = UP on the crystal ball!)
2. **Full Camera Space** (after applying camera `Roll` at `0x63E4` → `DS:0x1426` X, `DS:0x144E` Y, `DS:0x1476` Z):
   - Used by billboard sprite projection (`FUN_1000_157d`, `FUN_1000_08af`) and lance/breath hit-box tests.

---

## 5. Screen / Viewport & Perspective Projection Space

Verified from `MATH.EXE:math_dsb4_slot05` (`0x5A73`), `FUN_1000_5b82` (`0x5B82`), `FUN_1000_08af` (`0x08AF`), and `FUN_1000_157d` (`0x157D`).

- **VGA Framebuffer**: `320 × 200` pixels, origin `(0, 0)` at top-left, `+x` right, `+y` down.
- **3D Viewport Window** (clipped in `FUN_1000_5b82`):
  - Horizontal: `[-112 .. +111]` (`-0x70 .. +0x6F`) around center **`cx = 160` (`0xA0`)** → **`x ∈ [48 .. 271]` (`224` px wide)**.
  - Vertical: `[-48 .. +47]` (`-0x30 .. +0x2F`) around center **`cy = 76` (`0x4C`)** → **`y ∈ [28 .. 123]` (`96` px tall)** (note: polygon scan-converter translates relative to `(-112, -48)` with `+0x70, +0x30`, which `VGA.EXE` offsets to `(48, 28)`).
- **Perspective Projection Formula** (identical for polygons & sprites):
  ```c
  // Focal length f = 128 (0x80): numerator is (coord << 7) = coord * 128
  screen_x = 160 + (X_cam * 128) / Z_cam;
  screen_y =  76 - (Y_cam * 128) / Z_cam;
  ```
- **Field of View (at focal length `f = 128` px)**:
  - Horizontal FOV (square-pixel): `2 * atan(112 / 128) ≈ 82.4°`
  - Vertical FOV (square-pixel): `2 * atan(48 / 128) ≈ 41.1°` (on a 4:3 CRT with `1.2:1` VGA Mode 13h pixel aspect ratio: `~48.4°` vertical).
- **3D Frustum & Near-Plane Clipping**:
  - **3D Polygons (`math_dsb4_slot05` / `FUN_1000_5d73`)**: Near plane at **`Z_cam = 128` (`0x80`)** for fast unclipped path; full 3D frustum clipper (`|X| ≤ Z`, `|Y| ≤ Z`, `Z ≥ 1`) activates whenever any vertex has `Z_cam < 128`.
  - **Billboard Sprites (`FUN_1000_157d` / `FUN_1000_08af`)**: Visible when `Z_cam > 10`, `Z_cam < 16,384` (`0x4000`), `|X_cam| < Z_cam`, and `|Y_cam| < Z_cam`.

---

## 6. Boundaries, Clamps & Thresholds Summary

All values verified directly from `MAIN.EXE` and `MATH.EXE`:

| Parameter | Exact Limit / Value | Source Location | Behavior on Violation |
| --- | --- | --- | --- |
| **World X Bounds** | `[-31,743 .. +31,743]` (`±0x7BFF`) | `MATH.EXE:0x5956..0x597A` | Clamps X, sets `DS:0x0123 = 1` → `MAIN.EXE:0x4485` triggers autopilot script `0x54` (`"WE'VE FLOWN TOO FAR!"`) turning player back inward |
| **World Z Bounds** | `[-31,743 .. +31,743]` (`±0x7BFF`) | `MATH.EXE:0x597C..0x59A0` | Same as World X (`DS:0x0123 = 1` → `"WE'VE FLOWN TOO FAR!"`) |
| **World Y Ceiling** | `10,000` (`0x2710`) | `MATH.EXE:0x5934..0x5944` | Hard clamp `pos_y = 10000`, fractional part zeroed |
| **World Y Floor** | `-8` (`0xFFF8`) | `MATH.EXE:0x5945..0x5955` | Hard clamp `pos_y = -8` (below sea level `0`) |
| **Terrain Sea Level** | `Y = 0` (`raw_h ≤ 15`) | `MATH.EXE:0x1825` | `max(0, (h - 15) * 256)`; land reaches `12,288` (`raw_h = 63`) |
| **Ground Contact / Landing** | `AGL < 10` (`DS:0x1386`) | `MAIN.EXE:0x1F93..0x2015` | If `speed > max_speed/2` or `speed > 768` (`0x300`) → **Crash** (`0x21D2 = 4` land / `7` water); else **Land** (`"YOU HAVE LANDED"`, `speed = pitch = roll = 0`) |
| **Low Altitude Warning** | `90 ≤ AGL < 200` (`0x5A..0xC7`) | `MAIN.EXE:0x4388..0x439D` | Displays `"LOW ALTITUDE!"` (while `speed != 0`) |
| **Very Low Altitude Warning** | `AGL < 90` (`< 0x5A`) | `MAIN.EXE:0x439D..0x43A4` | Displays `"VERY LOW ALTITUDE!"` (while `speed != 0`) |
| **Player Pitch Clamp** | `[-10,240 .. +10,240]` (`±0x2800`, `±56.25°`) | `MAIN.EXE:0x44EB..0x4512` | Clamped during normal flight (`+0x3000` / `+67.5°` during crash/stall dive at `0x5175`) |
| **Player Roll Clamp (Air)** | `[-10,240 .. +10,240]` (`±0x2800`, `±56.25°`) | `MAIN.EXE:0x452B..0x4567` | Clamped when `speed != 0` |
| **Player Roll Clamp (Ground)** | `[-1,280 .. +1,280]` (`±0x0500`, `±7.03°`) | `MAIN.EXE:0x4539..0x4583` | Tighter turn-rate clamp when `speed == 0` (on ground) |
| **Lance Cursor Offset** | `Y ∈ [-44 .. +43]` (`0xFFD4..0x002B`) | `MAIN.EXE:0x45DA..0x45FF` | Vertical aiming reticle clamp (`DS:0x223A`) |
| **Observed `MISSION.DAT` Spawns** | `X ∈ [-29855, 15360]`, `Y ∈ [0, 8192]`, `Z ∈ [-26799, 31657]` | `extracted/missions/missions.json` | All 181 entity spawns across all 24 missions stay strictly inside `±31,743` and `0..10,000` |
