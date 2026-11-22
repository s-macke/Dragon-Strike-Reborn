# AI Scripting VM & Mission Scripts (`MAIN.EXE:0x503B`)

Complete specification of *DragonStrike v1.1*'s bytecode-driven AI and mission-scripting virtual machine, verified directly from `data/MAIN.EXE` (`CS:0x0440..0x1F63`, `0x503B..0x5FA0`).

- **Disassembler**: [`tools/extract_ai_scripts.py`](../tools/extract_ai_scripts.py)
- **Full Annotated Disassembly (All 77 Scripts + 32 Maneuvers)**: `extracted/missions/ai_scripts.txt` & `extracted/missions/ai_scripts.json`

---

## 1. VM Architecture & Execution Loop (`MAIN.EXE:0x503B`)

Every `36.413 Hz` simulation tick (`MAIN.EXE:0x44AC` / `0x44B6`), after `math_dsc4_slot09` integrates kinematics for entity slot `si` (`0..19`), `MAIN.EXE` invokes the bytecode interpreter at `CS:0x503B`:

1. **Per-Tick Timers (`0x5047..0x506B`)**:
   - Decrements byte `[slot + 0x1EB6]` (melee/sword attack cooldown) if non-zero.
   - Decrements word `[si + 0x2151]` (`wait_timer`, used by timed maneuvers/patrols) if non-zero.
   - Decrements word `[si + 0x2179]` (`aux_timer`) if non-zero.
2. **Fetch & Dispatch (`0x506C..0x509F`)**:
   - Loads `PC = [si + 0x20D9]` (byte offset relative to bytecode pool start `CS:0x0440`).
   - Sets yield flag `[CS:0x50A2] = 1`.
   - Reads 16-bit opcode `op = word[CS:0x0440 + PC]` (`0..54`) and calls `word[CS:0x5C1F + op * 2]`.
   - **Cooperative Single-Tick Yielding**:
     - **Branch / control-flow / instant opcodes** clear `[CS:0x50A2] = 0`, causing the VM to **keep executing instructions immediately within the same tick**.
     - **Action / steering / combat opcodes** leave `[CS:0x50A2] = 1`, save updated `PC` to `[si + 0x20D9]`, and yield until the next tick (`27.46 ms` later).
3. **Single-Level Maneuver / Interrupt Call Stack (`[si + 0x2101]`, `[si + 0x21A1]`)**:
   - When an entity enters an attack maneuver (`op 12` / `op 43`, state `1`), evasive maneuver (`op 25`, state `2`), repulsion flee (`0x0046`, state `3`), paralysis (`0x0020`, state `4`), map-edge turn-back (`0x0054`, state `5`), or dismounted fall (`0x000E`, state `6`), its current `PC` is saved into `[si + 0x2101]`.
   - Executing **`op 24` (`RETURN`)** restores `PC = [si + 0x2101]` and clears `[si + 0x21A1] = 0`.

---

## 2. Bytecode Pool Layout (`MAIN.EXE CS:0x0440..0x1F63`)

- **Script Pool**: `CS:0x0440..0x1E89` (`6,730` bytes, 100% valid 16-bit word-aligned instructions):
  - **System Scripts (`0x0000..0x009F`)**:
    - `0x0000`: `HALT`
    - `0x0002`: `SYS_PROJECTILE_FLIGHT` (breath/projectile collision loop + ground-hit despawn)
    - `0x000E`: `SYS_FALLING_OR_DYING` (dying dragon / dismounted rider spiral dive + ground despawn)
    - `0x001A`: `SYS_DEATH_EXPLOSION` (Draconian / Beholder death cloud spawn + despawn)
    - `0x0020`: `SYS_PARALYZED_GAS` (Silver Dragon paralyzing gas: freeze speed/roll/pitch for timer, then `RETURN`)
    - `0x0046`: `SYS_REPULSION_FLEE` (Bronze Dragon repulsion gas: flee player for timer, then `RETURN`)
    - `0x0054`: `SYS_MAP_EDGE_TURNBACK` (`"WE'VE FLOWN TOO FAR!"` autopilot steering player back toward `(0, 0)`, then `RETURN`)
  - **16 Attack Maneuvers (`CS:0x1F24` → `0x00A0..0x00F1`)**: Selected randomly from a 16-bit mask by `op 12` / `op 43` via `0x5F2F` (`1d16` bit scan).
  - **16 Evade Maneuvers (`CS:0x1F44` → `0x00F2..0x0121`)**: Selected randomly from a 16-bit mask by `op 25` when an enemy is on the entity's tail (`0x5C91`).
  - **77 Mission Scripts (`CS:0x1E8A..0x1F23` → `0x0122..0x1A49`)**: Indexed by `MISSION.DAT` entity field `ai_script_id` (`0..76`), covering every campaign mission's patrol routes, ambushes, boss triggers, convoy escorts, wingmen, structures, and victory/defeat conditions (`script 0x2E` = idle for Preview/Scout mode).

---

## 3. AI Target Selection & Flight Steering Helpers

- **Nearest Opposing Target (`MAIN.EXE:0x5F54`)**:
  - Good creatures (`type_id < 3`, Bronze/Silver/Gold) target the nearest active enemy creature (`3 <= type_id < 30`) by approximate 3D distance (`math_dsd4_slot13`).
  - Evil creatures (`type_id >= 3`) target the nearest active good creature (`type_id < 3`, including Player `slot 0`).
- **Yaw / Bank Steering (`0x5E08`)**:
  - Computes desired heading via `atan2(dx, dz)` (`FUN_1000_3207`), sets target bank `roll = clamp((desired_yaw - yaw) / 2, -0x1000, +0x1000)` (or `±0x4000` in demo mode), and slews `roll` toward it at `8 × roll_rate` per tick.
- **Pitch Steering (`0x5DBA` direct / `0x5E6E` gentle + terrain avoidance `0x5EAF`)**:
  - `0x5DBA` computes `atan2(-dy, horiz_dist)`, clamps to `±0x2800` (`±56.25°`), and slews `pitch` at `8 × pitch_rate` per tick.
  - `0x5E6E` (used by `STEER_TO_POS`) gently nudges `pitch` toward `±0x0400` (`±5.6°`) while **`0x5EAF`** scans the `4 × 4` terrain heightmap neighborhood around the entity and forces a climb if within `500` units of the local peak!
- **Attack Cone (`op 12`, `0x523E`) & Tail-Danger Cone (`op 25`, `0x5C91`)**:
  - **Attack cone**: Nearest enemy within `±22.5°` yaw (`0x1000`), `±45°` pitch (`0x2000`), and `|ΔX|, |ΔY|, |ΔZ| < 2,048` (`0x0800`).
  - **Evade/danger cone**: Nearest enemy pointing within `±16.9°` yaw (`0x0C00`) and `±22.5°` pitch (`0x1000`) of us, within `|ΔX|, |ΔY|, |ΔZ| < 512` (`0x0200`).

---

## 4. Complete 55-Opcode Instruction Set (`CS:0x5C1F`)

All instruction operands are 16-bit words; relative jumps (`rel`) are signed byte offsets added to the instruction's start `PC`.

| Op | Handler | Mnemonic | Bytes | Yields | Operands & Behavior |
| :-: | :---: | --- | :-: | :-: | --- |
| `0` | `0x50A4` | `HALT` | 2 | Yes | Does not advance `PC` (stays halted forever) |
| `1` | `0x50A5` | `STEER_TO_POS` | 8 | Yes | `x, y, z` — Bank toward `(x, z)` (`0x5E08`), gentle pitch + terrain avoidance toward `y` (`0x5E6E`) |
| `2` | `0x50C6` | `JLT_ALT` | 6 | No | `alt, rel` — Jump if `pos_y < alt` |
| `3` | `0x50E6` | `END_MISSION_FAIL` | 2 | Yes | Sets `DS[0x21D2] = 3` (mission failed) |
| `4` | `0x50EC` | `PURSUE_TARGET` | 2 | Yes | Bank & direct-pitch toward nearest enemy `(x, y+12, z)`; clamp above ground (`agl >= 0`) |
| `5` | `0x512E` | `END_MISSION_WIN` | 2 | Yes | Sets `DS[0x21D2] = 2` (mission succeeded) |
| `6` | `0x5134` | `JLT_KILLS` | 6 | No | `n, rel` — Jump if `mission_kill_counter (0x1ECD) < n` |
| `7` | `0x5154` | `NOP` | 2 | Yes | Advance `PC` by 2 and yield 1 tick |
| `8` | `0x5158` | `SET_LOCK_CONTROLS` | 4 | Yes | `val` — Sets `DS[0x1DD8] = val` (locks/unlocks player flight controls) |
| `9` | `0x5165` | `FALL_SPIN` | 2 | Yes | `speed += 9`, `roll += 40`, `pitch = min(0x3000, pitch + 200)`; handles rider falling countdown (`0x0127`) & Ring of Featherfall (`speed = 0x100`) |
| `10` | `0x51F3` | `JGE_AGL` | 6 | No | `h, rel` — Jump if `agl (0x1386) >= h` |
| `11` | `0x5213` | `DESPAWN` | 2 | Yes | Sets `active = 0`; if enemy creature (`3..29`) and `DS[0x14A4] > 0`, transfers kill credit to `DS[0x1ECD]` |
| `12` | `0x523E` | `TRY_ATTACK_MANEUV` | 4 | Yes | `mask16` — If enemy in front attack cone & range `< 0x800`, push `PC` and jump to random attack maneuver from `CS:0x1F24` |
| `13` | `0x52AB` | `CHECK_PROJ_HIT` | 2 | Yes | Checks projectile collision against structures (`0x4C31`) & entities (`0x5D73`); resolves breath damage (`0x235D`) |
| `14` | `0x5305` | `TRY_CLAW` | 2 | Yes | AD&D claw attack against nearest enemy within `0x18` (requires `self.y >= target.y`) |
| `15` | `0x53AD` | `TRY_BITE` | 2 | Yes | AD&D bite attack against nearest enemy within `0x18` |
| `16` | `0x545A` | `TRY_GORE` | 2 | Yes | AD&D gore attack against nearest enemy within `0x18` (`self.y >= target.y`) |
| `17` | `0x54C1` | `TRY_WYVERN_STING` | 2 | Yes | Wyvern tail sting (`1d6` + poison check) within `0x18` |
| `18` | `0x5547` | `TRY_SWORD` | 2 | Yes | Knight's broadsword attack (`1d12+3`, `100`-tick cooldown) when passing below enemy (`self.y < target.y`) |
| `19` | `0x55AF` | `FIRE_ARCHERS` | 2 | Yes | Ground archers attack player every 30 ticks (`1d6` mount 75% / rider 25%, `"ARCHERS!"`) |
| `20` | `0x563A` | `JGE_CAM_DIST` | 6 | No | `dist, rel` — Jump if `cam_dist (0x12E6) >= dist` |
| `21` | `0x565A` | `APPLY_LANCE_HIT` | 2 | Yes | Applies queued Dragonlance hit (`DS[0x0145]` damage to target `DS[0x0147]`) |
| `22` | `0x567C` | `APPROACH_SPEED` | 4 | Yes | `target_spd` — Steps `speed` toward `min(target_spd, max_speed)` by `±40/tick` |
| `23` | `0x56AD` | `FIRE_BREATH` | 2 | Yes | If breath ready (`0x1E7A >= 180`), fires creature's primary breath weapon into slot `si + 1` |
| `24` | `0x578F` | `RETURN` | 2 | Yes | Pops `PC = [si + 0x2101]` and clears `maneuver_state [si + 0x21A1] = 0` |
| `25` | `0x579A` | `TRY_EVADE_MANEUV` | 4 | Yes | `mask16` — If enemy in tail danger cone (`0x5C91`), push `PC` and jump to random evade maneuver from `CS:0x1F44` |
| `26` | `0x57BE` | `JNE_SPEED` | 6 | No | `spd, rel` — Jump if `speed != spd` |
| `27` | `0x57DE` | `STEER_TO_POS_DIR` | 8 | Yes | `x, y, z` — Bank toward `(x, z)` and direct-pitch (`0x5DBA`) toward `y` |
| `28` | `0x580A` | `TELEPORT_POSE` | 14 | Yes | `x, y, z, yaw, pitch, roll` — Immediately sets full 6-DOF pose |
| `29` | `0x5844` | `SET_SPEED` | 4 | Yes | `spd` — Immediately sets `speed = spd` |
| `30` | `0x5851` | `SET_GLOBAL` | 6 | Yes | `ds_addr, val` — Sets `DS[ds_addr] = val` |
| `31` | `0x5863` | `JMP` | 4 | No | `rel` — Unconditional relative jump |
| `32` | `0x5870` | `APPROACH_ROLL` | 4 | Yes | `target_roll` — Steps `roll` toward `target_roll` by `±roll_rate/tick` |
| `33` | `0x58A4` | `JGE_DIST_POS` | 12 | No | `x, y, z, radius, rel` — Jump if `dist(self, (x,y,z)) >= radius` |
| `34` | `0x58E1` | `JLE_DIST_POS` | 12 | No | `x, y, z, radius, rel` — Jump if `dist(self, (x,y,z)) <= radius` |
| `35` | `0x591E` | `SHOW_MSG` | 6 | Yes | `msg_id, ticks` — Displays HUD status message `msg_id` for `ticks` |
| `36` | `0x5933` | `JNZ_HP` | 4 | No | `rel` — Jump if `self.hp (0x1E16) != 0` |
| `37` | `0x5953` | `STEER_TO_XZ` | 6 | Yes | `x, z` — Bank/yaw steer toward `(x, z)` only (leaves pitch unchanged) |
| `38` | `0x596C` | `DEACTIVATE_SLOT` | 4 | No | `slot` — Sets `active[slot * 2] = 0` |
| `39` | `0x5986` | `ACTIVATE_SLOT` | 4 | Yes | `slot` — If `hp[slot * 2] != 0`, sets `active[slot * 2] = 2` |
| `40` | `0x59A2` | `SPAWN_ENTITY` | 8 | No | `slot, script_id, spd` — Spawns/respawns `slot` with `script_id` (if `spd != 0`, places at `self.pos + (0, 50, 0)`) |
| `41` | `0x5A5A` | `JLT_STRUCT_DESTR` | 6 | No | `n, rel` — Jump if `structures_destroyed (0x21D8) < n` |
| `42` | `0x5A7A` | `J_RAND_GT` | 6 | No | `thresh, rel` — 10-tick global cooldown (`0x011B`); jump if `rand8 > thresh` |
| `43` | `0x5AAB` | `CALL_ATTACK_MANEUV` | 4 | Yes | `mask16` — Unconditionally push `PC` and jump to random attack maneuver from `CS:0x1F24` |
| `44` | `0x5AB1` | `APPROACH_PITCH` | 4 | Yes | `target_pitch` — Steps `pitch` toward `target_pitch` by `±pitch_rate/tick` |
| `45` | `0x5AE5` | `SET_FIELD` | 6 | Yes | `field_base, val` — Sets `DS[field_base + si] = val` |
| `46` | `0x5AF9` | `JNZ_WAIT_TIMER` | 4 | No | `rel` — Jump if `wait_timer (0x2151) != 0` |
| `47` | `0x5B15` | `FLEE_PLAYER` | 2 | Yes | Steer directly away from player `(slot 0)` in XZ, match altitude, keep `agl >= 0` |
| `48` | `0x5B57` | `PITCH_DOWN_STEP` | 2 | Yes | `pitch = min(0x1000, pitch + 0xC8)` |
| `49` | `0x5B6F` | `INC_KILLS` | 2 | Yes | Increments `mission_kill_counter (0x1ECD)` |
| `50` | `0x5B77` | `ADD_FIELD` | 6 | Yes | `field_base, delta` — Adds `delta` to `DS[field_base + si]` |
| `51` | `0x5B8B` | `SCOUT_MODE_HOOK` | 2 | Yes | If `scout_mode (CS:0x0320) != 0`, jumps to `0x190E` (Mission 1) or `0x18E8` |
| `52` | `0x5BA7` | `JNZ_EVENT_125` | 4 | No | `rel` — Jump if `DS[0x0125] != 0` |
| `53` | `0x5BBF` | `JGE_DIST_WAIT` | 12 | No | `x, y, z, radius, rel` — Jump if `dist(self, (x,y,z)) >= radius` AND `wait_timer != 0` |
| `54` | `0x5C03` | `JNZ_ORDER` | 4 | No | `rel` — Jump if `DS[0x21CF + si] != 0` (player Order check: Crown `0` vs Sword/Rose) |

---

## 5. Verification

```bash
python3 tools/extract_ai_scripts.py
```

- Linearly decodes all `6,730` bytes of `MAIN.EXE CS:0x0440..0x1E89` with **0 unknown opcodes**.
- Verifies that all **77 mission scripts**, **16 attack maneuvers**, **16 evade maneuvers**, **9 system scripts**, and **every single relative jump target** align cleanly to decoded instruction boundaries.
