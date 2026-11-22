# Flight Physics, Controls, Stamina & Collisions (`MAIN.EXE`, `MATH.EXE`)

Complete specification of *DragonStrike v1.1*'s arcade-sim dragon flight model, verified directly from `data/MAIN.EXE` (`0x1F93`, `0x434D..0x4F53`, `0x63A0`, `0xDC04..0xDDDF`) and `data/MATH.EXE` (`math_dsc4_slot09` @ `0x57A8`).

*(See [coordinate-systems.md](coordinate-systems.md) for the underlying left-handed `+Y`-up axes, 2:1 horizontal scale, BAM16 angle representation, and map bounds.)*

---

## 1. Fixed-Timestep Simulation Loop (`36.413 Hz`)

*DragonStrike*'s physics are completely **CPU-speed and framerate independent**:

- **PIT Timer (`MAIN.EXE:0xDC04..0xDC27`)**: Reprograms PC Timer Channel 0 (`8253/8254`) to divisor `0x1000` (`4,096`) → **`291.304 Hz`** (`16 ×` the standard `18.2065 Hz` BIOS clock).
- **`INT 08h` ISR (`MAIN.EXE:0xDD48..0xDDDF`)**:
  - Counts down `[CS:0xD548]` from `15` (`0x0F`, reload at `[CS:0xD546]`) to `0`.
  - On `0`: reloads `15`, decrements wing-flap animation timer `[CS:0xD52A]`, and chains to the original BIOS `INT 08h` (`18.2065 Hz`).
  - On `12` (`0x0C`) and `4` (`0x04`) — **every 8 PIT ticks** — calls the simulation tick **`0x434D`** at **`36.413 Hz`** (`dt ≈ 27.46 ms`), protected by a re-entrancy guard byte at `[CS:0xDDDF]`.
- **Render Decoupling (`MAIN.EXE:0x8524`)**: The main render loop (`FUN_1000_329b`) snapshots entity arrays `DS:0x1FC1..0x20D8` → `DS:0x1C8F..0x1DA6` once per rendered frame, applies visual wing-flap bobbing (`+0, +1, +4, +2, 0, 0, 0, 0` render units to altitude for flying creatures when `|roll| ≤ 0x700` and `speed > max_speed / 4`), and applies the player's camera look offset.

---

## 2. Per-Creature Flight Performance Tables (`MAIN.EXE`)

Loaded at mission start by `FUN_1000_63a0` (`0x65F0..0x6630`) and for the player's mount by `FUN_1000_4b71` (`0x4BB5..0x4BD7`):

| `type_id` | Creature / Mount | `pitch_rate` (`CS:0x027A`) | `roll_rate` (`CS:0x02A6`) | `max_speed` (`CS:0x02D0`) | Max Turn / Pitch Rate |
| :---: | --- | ---: | ---: | ---: | --- |
| `0` | **Bronze Dragon** *(player)* | `128` (`0x0080`) | `128` (`0x0080`) | `1,536` (`0x0600`) | `25.6°/s` |
| `1` | **Silver Dragon** *(player)* | `160` (`0x00A0`) | `160` (`0x00A0`) | `1,792` (`0x0700`) | `32.0°/s` |
| `2` | **Gold Dragon** *(player)* | `192` (`0x00C0`) | `192` (`0x00C0`) | `2,048` (`0x0800`) | `38.4°/s` |
| `3` | White Dragon | `32` (`0x0020`) | `64` (`0x0040`) | `1,024` (`0x0400`) | `6.4°/s` pitch, `12.8°/s` roll |
| `4` | Black Dragon | `64` (`0x0040`) | `64` (`0x0040`) | `1,280` (`0x0500`) | `12.8°/s` |
| `5` | Green Dragon | `64` (`0x0040`) | `96` (`0x0060`) | `1,536` (`0x0600`) | `12.8°/s` pitch, `19.2°/s` roll |
| `6` | Blue Dragon | `128` (`0x0080`) | `128` (`0x0080`) | `1,792` (`0x0700`) | `25.6°/s` |
| `7` | Red Dragon | `128` (`0x0080`) | `160` (`0x00A0`) | `2,048` (`0x0800`) | `25.6°/s` pitch, `32.0°/s` roll |
| `8` | Wyvern | `32` (`0x0020`) | `32` (`0x0020`) | `512` (`0x0200`) | `6.4°/s` |
| `9` | Draconian | `16` (`0x0010`) | `16` (`0x0010`) | `1,024` (`0x0400`) | `3.2°/s` |
| `10` | Manticore | `128` (`0x0080`) | `128` (`0x0080`) | `1,024` (`0x0400`) | `25.6°/s` |
| `11` | Death Dragon | `128` (`0x0080`) | `128` (`0x0080`) | `1,024` (`0x0400`) | `25.6°/s` |
| `12` | Beholder | `128` (`0x0080`) | `128` (`0x0080`) | `1,024` (`0x0400`) | `25.6°/s` |
| `60..79` | 3D Structures (Ships/Citadels) | `0` | `10` (`0x000A`) | `768` (`0x0300`) | `2.0°/s` yaw |

- **Preview Landscape / Scout Mode (`CS:0x0320 != 0`)**: Overrides player `max_speed` to **`24,576` (`0x6000`)** (`12×` Gold Dragon speed!) with min throttle `200` and throttle increments `±108 / ±114`.

---

## 3. Player Control Actions (`MAIN.EXE:0x4424..0x485B`)

Each `36.413 Hz` tick, `0x4A48` reads keyboard/joystick/mouse input into two bitmasks (`AX` = 16 flight/combat bits, `DX` = 9 view/utility bits) and dispatches through `CS:0x4989` (masks) and `CS:0x49BB` (25 handler pointers):

| Action | Handler | Exact Effect per Tick (`36.413 Hz`) |
| --- | :---: | --- |
| **Pitch Up (Climb)** | `0x44DB` | Ignored if fatigued (`[CS:0x4987] != 0`); else `pitch = max(-0x2800, pitch - pitch_rate)` (`-56.25°`) |
| **Pitch Down (Dive)** | `0x44FA` | Ignored if fatigued; else `pitch = min(+0x2800, pitch + pitch_rate)` (`+56.25°`) |
| **Bank Left** | `0x4519` | Cancels auto-level; `roll = max(-0x2800, roll - roll_rate)` (or `-0x0500` = `-7.03°` if `speed == 0` on ground) |
| **Bank Right** | `0x454F` | Cancels auto-level; `roll = min(+0x2800, roll + roll_rate)` (or `+0x0500` = `+7.03°` if `speed == 0` on ground) |
| **Auto-Level Wings** | `0x4585` | Latches `[CS:0x01B4] = 0x10`; steps `roll` toward `0` by `roll_rate` per tick until `roll == 0` |
| **Throttle Up** | `0x46C7` | `speed += 8` (`+108` in Scout mode), clamped to `< max_speed` (`0..max_speed-1`) |
| **Throttle Down** | `0x46E7` | `speed -= 14` (`-114` in Scout mode), clamped to `> max_speed / 4` (`> 200` in Scout mode) |
| **Lance Aim Up/Down/L/R** | `0x45DA..0x4625` | Moves aiming reticle `(0x2238, 0x223A)` by `±1 px/tick`, clamped to `X ∈ [-108..+107]`, `Y ∈ [-44..+43]` |
| **Center Lance** | `0x4626` | Resets aiming reticle to `(-20, +10)` |
| **Heal Rider / Mount** | `0x4633` / `0x467D` | Consumes 1 Ointment (`DS:0x1ECC`), heals `9..12` HP (`(rand & 3) + 9`), 2-tick debounce |
| **Primary / Secondary Breath** | `0x4716` / `0x4753` | Requires front view (`0x1C8B == 0`) & full breath recharge (`DS:0x1E7A >= 180`); resets `0x1E7A = 0` |
| **Look Front / Right / Rear / Left** | `0x4823..0x4838` | Sets camera view offset `DS:0x1DD4` = `0x0000` / `0x4000` / `0x8000` / `0xC000` |
| **Pause / Menu** | `0x44CE` | Suspends tick (`[CS:0x0324] = 0`, `[CS:0x0401] = 1`) |

---

## 4. Aerodynamics, Gravity & Energy Model (`MAIN.EXE:0x48F0` + `MATH.EXE:0x57A8`)

*DragonStrike*'s flight physics consists of **five simple, deterministic rules** executed in order every tick (`36.413 Hz`):

### Step 1: Fatigue / Stall Auto-Nose-Drop (`MAIN.EXE:0x440F..0x4423`)
If `fatigue_flag [CS:0x4987] != 0` (either climb stamina ran out or airspeed stalled `< 8`):
```c
if (pitch < 0x1000)   // +22.5 deg nose down
    pitch += 0x0060;  // +0.527 deg/tick = +19.2 deg/sec forced dive
```

### Step 2: Steep-Bank Altitude Slip (`MAIN.EXE:0x48F0..0x4914`)
Banking steeper than **`15.47°` (`0x0700`)** causes gentle altitude sink proportional to excess bank angle:
```c
int excess = abs(roll) - 0x0700;
if (excess > 0) {
    // 16.16 fixed-point subtraction from (pos_y, pos_y_frac):
    pos_y_fixed -= ((int32)excess) << 3;   // at max bank 0x2800: ~1.03 alt units/tick (~37.5/s)
}
```

### Step 3: Pitch-to-Airspeed Energy Coupling & Level Drag (`MAIN.EXE:0x4915..0x4985`)
```c
int8 p = ((int8)(pitch >> 8)) >> 1;      // signed pitch / 512
if (p < 0) p >>= 2;                      // climbing decelerates 4x slower than diving accelerates!

if (p != -1 && p != 0 && p != +1) {
    // Active climb or dive (outside -2.8 deg .. +5.6 deg deadzone):
    if (speed != 0) {
        speed = max(1, speed + p);
        int overspeed_cap = max_speed + (max_speed >> 2);  // 125% of max_speed!
        if (speed >= overspeed_cap) speed = overspeed_cap - 1;
    }
} else {
    // Level-flight relaxation toward [25%..100%] of max_speed:
    int min_cruise = scout_mode ? 200 : (max_speed >> 2);
    if (speed > 0 && speed < min_cruise) speed += 6;
    if (speed > max_speed)               speed -= 6;       // overspeed drag bleed
}
```
- **Diving** can push airspeed up to **`125%` of `max_speed`** (e.g., `2,559` on a Gold Dragon); leveling out bleeds overspeed smoothly at `-6/tick`.
- **Steep climbing** bleeds airspeed down to `1` — once `speed < 8`, Step 5 triggers the stall nose-drop!

### Step 4: 3D Kinematics & Turn Coupling (`MATH.EXE:math_dsc4_slot09` @ `0x57A8`)
Run for all 20 entities (player + AI + projectiles):
```c
// 1. Bank-to-turn coupling:
if (roll != 0) {
    int dyaw = roll >> 4;
    if (dyaw == 0) dyaw = 1;       // tiny positive roll still turns slowly
    yaw = (uint16)(yaw + dyaw);
}

// 2. 16.16 fixed-point position integration (MATH.EXE:0x5923..0x599A; top 8 bits index Q15 sin/cos):
if (speed != 0) {
    pos_x_fixed += +sin(yaw) * cos(pitch) * (speed / 512.0);  // +X East  (half render scale)
    pos_y_fixed += -sin(pitch)            * (speed / 256.0);  // +Y Up    (1:1 render scale)
    pos_z_fixed += +cos(yaw) * cos(pitch) * (speed / 512.0);  // +Z North (half render scale)
}

// 3. Hard world bounds:
pos_y = clamp(pos_y, -8, 10000);
if (abs(pos_x) > 0x7BFE || abs(pos_z) > 0x7BFE) {
    pos_x = clamp(pos_x, -0x7BFF, 0x7BFF);
    pos_z = clamp(pos_z, -0x7BFF, 0x7BFF);
    DS[0x0123] = 1;   // triggers "WE'VE FLOWN TOO FAR!" turn-back autopilot (script 0x54)
}
```

### Step 5: Dragon Climb Stamina & Breath Recharge (`MAIN.EXE:0x4884`, `MATH.EXE:0x5813`)
- **Flight / Climb Stamina (`DS:0x1ECF`, max `0x2E00` = `11,776`)**:
  - If `0 < speed < 8` (airborne stall): sets **`fatigue_flag = 1`** (`[CS:0x4987] = 1`).
  - If pitching up steeper than **`-5.625°` (`pitch < -0x0400`)**:
    - Drains `stamina -= (-(pitch + 0x0400)) >> 9` per tick (at max climb `-0x2800`, drains `18/tick` → ~`18 seconds` continuous max climb from full stamina!).
    - When stamina underflows `< 0`: clamps to `0`, sets `fatigue_flag = 1`, displays **`"I MUST REST NOW."`** (`msg 0x3E`), and forces nose down (Step 1).
  - Otherwise (`pitch ≥ -0x0400` or landed `speed == 0`): recovers `stamina = min(0x2E00, stamina + 7)` per tick.
  - Once `stamina ≥ 0x0400` (`1,024` — ~`4.0 seconds` of recovery) and `speed ≥ 8`, clears `fatigue_flag = 0` and restores pitch control.
- **Breath Weapon Recharge (`DS:0x1E7A`, range `0..180` / `0xB4`)**:
  - Increments by `+1` every 4 simulation ticks (`MATH.EXE:0x580F`) → full recharge in **`180 × 4 / 36.413 ≈ 19.77 seconds`** (displays ready indicator at `180`).
- **Hunger Flavor Event (`MAIN.EXE:0x3523`, `0x1FF0`)**:
  - On specific missions (`7, 13, 14, 20, 22`), occasionally displays `"LAND, I'M HUNGRY."` (`msg 0x41`); landing on those missions prints `"CHOMP, CHOMP."` (`msg 0x42`) instead of `"YOU HAVE LANDED"`.

---

## 5. Landing, Takeoff & Ground/Structure Collisions

### Ground Contact (`MAIN.EXE:0x1F93`)
Checked each rendered frame using exact interpolated terrain `AGL` (`DS:0x1386`, computed by `MATH.EXE:0x5314`):
- **Low-altitude warnings (`MAIN.EXE:0x4388`)**: While `speed != 0`: `AGL < 200` → `"LOW ALTITUDE!"`, `AGL < 90` → `"VERY LOW ALTITUDE!"`.
- **Touchdown (`AGL < 10` and `AGL != 1`)**:
  - **Safe Landing** if **`speed <= max_speed / 2` AND `speed <= 768` (`0x0300`)**:
    - Snaps `pos_y` to ground surface (`+11 - AGL`), sets `speed = 0`, `pitch = 0`, `roll = 0`, prints `"YOU HAVE LANDED"` (or `"CHOMP, CHOMP."`).
    - On the ground, banking turns the mount in place up to `±7.03°`, and Throttle Up (`+8/tick`) resumes takeoff.
  - **Ground / Water Crash** if too fast (`speed > max_speed / 2` or `speed > 768`):
    - Ends mission with crash state (`DS:0x21D2 = 4` on land, `7` on water).

### 3D Structure AABB Collisions (`MAIN.EXE:0x4C31`, table `CS:0x4D0B`)
Checked every `36.413 Hz` tick before kinematics integration against all active intact 3D structures (`type_id 60..79`; destructible camps `63` and ships `74..77` with `HP == 0` are skipped):
- **Broadphase**: `|ΔX| < 2048`, `|ΔY| < 1024`, `|ΔZ| < 2048` (world units).
- **Narrowphase**: Converts `(ΔX * 2, ΔY, ΔZ * 2)` to render units and tests against 0–8 **unrotated axis-aligned bounding boxes** `(x_min, x_max, y_min, y_max, z_min, z_max)` per structure type from `CS:0x4D0B` (12 bytes/box, terminated by `0x8000`). Any intersection triggers an immediate crash (`DS:0x21D2 = 4`, crash SFX `0x0C`).
  - Types `67`, `68`, and `72` (Abyss/Pit) have **0 collision boxes** (fly-through).
  - Fortress (`65, 71`) has **8 boxes** (4 outer curtain walls `Y ∈ [0, 400]` + 4 corner turrets `Y ∈ [400, 800]` — you can safely fly *inside* the open courtyard!).
  - Fortified Gatehouse (`66`) has **4 boxes** framing the archway (left tower, lintel `Y ∈ [80, 120]`, right tower, upper spire — you can literally fly *under* the `0..80` arch!).
  - Flying Citadel (`69`) has 1 box `[-320..300] × [-290..560] × [-250..330]`.
  - Tower of High Sorcery (`70`) and Temple of Takhisis (`73`) each have 2 stacked boxes (wide base + narrower upper spire up to `Y = 1200`).
