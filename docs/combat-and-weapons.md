# AD&D 2nd Edition Combat, Weapons, Breath & Magic Items (`MAIN.EXE`, `MATH.EXE`)

Complete specification of *DragonStrike v1.1*'s AD&D combat rules, Dragonlance, Knight's Sword, dragon breath weapons, melee attacks, saving throws, elemental immunities, dismounting/falling, and all 9 magic items — verified directly from `data/MAIN.EXE` (`0x235D..0x25C0`, `0x2DB5..0x2F12`, `0x3ADF..0x3C25`, `0x4716..0x4822`, `0x4B71..0x4BDA`, `0x52AB..0x574F`, `0x5CDF..0x5D2C`, `0x7105..0x7185`) and `data/MATH.EXE` (`0x15E8`, `0x6536`).

---

## 1. AD&D Dice Roller (`MATH.EXE:math_dsd8_slot14` @ `0x6536`)

All combat rolls call `DS:0x00D8` (`math_dsd8_slot14`) with `AH = N` (number of dice) and `AL = X` (die sides, e.g., `AX = 0x0114` = `1d20`, `AX = 0x010C` = `1d12`):
- Uses rejection sampling over the 256-byte PRNG table at `MATH.EXE CS:0x0287` (`math_dsc8_slot10`) masked by `CS:0x6567[X]` to roll `N` independent uniform integers in `1..X` and return their sum in `AX`.

---

## 2. Player Character & Dragon Mount Stats

### Knight (Rider) Base Stats (`MAIN.EXE:0x2DB9..0x2DE9`, by Level `DS:0x21CE`)
- **Starting Level 0 (New Game, `0x8073`)**: Rider HP = `18` (`0x12`), Mount = Young Bronze (`144` HP), Items = `0x0003` (Crystal Ball + Target Locator), Ointments = `3`.
- **Base Rider AC (`DS:0x21CB`)**: `8` (lower is better; improved by armor/shield/rings/cloak).
- **Base Rider THAC0 (`DS:0x21D3`)**: `21 - ((level - 1) & ~1)` (steps down by 2 every two levels).
- **Base Knight's Sword (`DS:0x21D4` / `0x21D6`)**: `1d12 + 3` (fixed damage; Wyrmsbane / Wyrmslayer improve **THAC0** and saves!).
- **Base Rider Save vs Breath (`DS:0x21D0`, table `CS:0x31F2`)**:
  - Levels `0..19`: `[20, 17, 17, 16, 16, 13, 13, 12, 12, 9, 9, 8, 8, 5, 5, 4, 4, 4, 4, 4]`

### 6 Player Dragon Mount Tiers (`MAIN.EXE:0x4B71`, tables `CS:0x0250..0x0279`)

Indexed by `DS:0x1DDA` (`0..5`, promoted mid-campaign when joining higher Orders / maturity upgrades in `FUN_1000_86a6`):

| Tier | Mount | `type_id` | AC (`0x1DEE`) | Save (`0x1E02`) | Max HP (`0x1E2A`) | THAC0 (`0x1E3E`) | Breath Dice (`0x1E52`) | Bonus (`0x1E66`) | Primary Breath | Secondary Breath |
| :-: | --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | --- | --- |
| `0` | Young Bronze (Sirdar) | `0` | `-5` | `12` | `144` | `+1` | `14` | `+7` | `14d8 + 7` Lightning | Repulsion Gas |
| `1` | Mature Bronze (Adamant) | `0` | `-10` | `8` | `160` | `-4` | `24` | `+12` | `24d8 + 12` Lightning | Repulsion Gas |
| `2` | Young Silver (Argent) | `1` | `-8` | `9` | `152` | `-4` | `18` | `+9` | `18d10 + 9` Frost | Paralyzing Gas |
| `3` | Mature Silver (Ulaina) | `1` | `-11` | `8` | `184` | `-7` | `24` | `+12` | `24d10 + 12` Frost | Paralyzing Gas |
| `4` | Young Gold (Dolce) | `2` | `-7` | `12` | `168` | `-2` | `14` | `+7` | `14d12 + 7` Fire | `14d12 + 7` Chlorine |
| `5` | Mature Gold (Thew) | `2` | `-12` | `8` | `192` | `-7` | `24` | `+12` | `24d12 + 12` Fire | `24d12 + 12` Chlorine |

---

## 3. All Weapon & Attack Systems

### A. Mounted Dragonlance (`MATH.EXE:0x15E8` + `MAIN.EXE:0x565A`)
The signature weapon of *DragonStrike* requires **manual aiming** instead of a THAC0 dice roll:
- **Hit Detection (`MATH.EXE:FUN_1000_15e8`)**:
  - Must be in Front view (`DS:0x1C8B == 0`).
  - Target distance `< 129` (`0x81`).
  - Projected target screen position `(sx, sy)` must fall inside the lance hitbox relative to aiming reticle `(cursor_x, cursor_y)` (`DS:0x2238, 0x223A`):
    - `0 <= (cursor_x + 200) - sx < 81` (`0x51`)
    - `0 <= (cursor_y + 91) - sy < 31` (`0x1F`)
  - Per-entity latch `DS:0x168A[entity]` prevents hitting the same enemy twice on consecutive frames during one pass (resets once out of box).
- **Exact AD&D Dragonlance Damage**:
  ```c
  damage = mount_current_hp (DS:0x1E16) + rider_current_hp (DS:0x21CC) + 4;
  ```
  *(Matches the official AD&D Dragonlance artifact rule: damage equals current HP of rider + mount, plus `+4` enchantment bonus!)*

### B. Knight's Broadsword (`MAIN.EXE:0x5547`)
Automatic close-quarters slash when passing **beneath** an enemy's underbelly:
- **Trigger**: Enemy within close range (`0x18`), `player.y < target.y`, cooldown `DS:0x1EB6 == 0` (sets `100`-tick / `2.75 s` cooldown on attempt).
- **To-Hit**: Rolls `1d20 >= (rider_THAC0 [0x21D3] - target.AC [0x1DEE])`.
- **Damage**: `1d12 + 3` (`DS:0x21D4`, `0x21D6`), plays sword SFX `0x08`, prints `"HIT ENEMY WITH SWORD"`.

### C. Dragon & Monster Melee Attacks (`MAIN.EXE:0x5310..0x5546`, `0x5CDF..0x5D2C`)
- **Attack Roll (`0x5CDF` vs Mount AC, `0x5D06` vs Rider AC)**:
  - Rolls `1d20`. Natural **`1` always misses**; hits if `roll >= attacker.THAC0 (0x1E3E) - defender.AC`.
  - When attacking the player (`slot 0`), there is a **`1/8` chance (`rand & 7 == 0`)** the enemy strikes the **Rider directly** (`AC = DS:0x21CB`) instead of the Mount (`AC = DS:0x1DEE`).
- **Four Melee Routines**:
  - **Claw (`0x5310`, `CS:0x00C0`)**: Requires attacker **above or level with** target (`attacker.y >= target.y`). Damage = `claw_dice + attacker.damage_bonus (0x1E66)`.
  - **Bite (`0x53DF`, `CS:0x0098`)**: Close-range bite. Damage = `bite_dice + attacker.damage_bonus (0x1E66)`.
  - **Gore (`0x545A`, `CS:0x00E8`)**: Reserved gore table (`0d0` for all 13 shipped creatures; `"GORED!"`).
  - **Wyvern Tail Sting (`0x54C1`)**: Deals `1d6` (`+ bonus` if hitting rider), prints `"WYVERN STUNG YOU!"`. Includes a poison save check (`0x5530`: compares against `target.save` for `1,000` instant-kill damage), **but contains an original DOS bug**: `0x5534` loads `mov ax, 0x0114` (`1d20`) and immediately executes `cmp al, cl` **without calling `DS:0x00D8`**, so `al = 20` is compared directly and the instant-kill poison never triggers unless `save > 20`!

| `type_id` | Creature | Bite (`CS:0x0098`) | Claw (`CS:0x00C0`) | Primary Breath (`CS:0x0135`) | Secondary (`CS:0x0110`) |
| :-: | --- | :-: | :-: | --- | --- |
| `0` | Bronze Dragon | `4d8` | `1d8` | `30`: Lightning (`Nd8 + bonus`) | `31`: Repulsion Gas |
| `1` | Silver Dragon | `5d6` | `1d8` | `32`: Cone of Frost (`Nd10 + bonus`) | `33`: Paralyzing Gas |
| `2` | Gold Dragon | `6d6` | `1d10` | `34`: Cone of Fire (`Nd12 + bonus`) | `35`: Chlorine Gas (`Nd12 + bonus`) |
| `3` | White Dragon | `2d8` | `1d6` | `36`: Cone of Frost (`Nd6 + bonus`) | — |
| `4` | Black Dragon | `3d6` | `1d6` | `37`: Jet of Acid (`Nd4 + bonus`) | — |
| `5` | Green Dragon | `2d10` | `1d8` | `38`: Chlorine Gas (`Nd6 + bonus`) | — |
| `6` | Blue Dragon | `3d8` | `1d8` | `39`: Lightning Bolt (`Nd8 + bonus`) | — |
| `7` | Red Dragon | `3d10` | `1d10` | `40`: Cone of Fire (`Nd10 + bonus`) | — |
| `8` | Wyvern | `2d8` | `1d6` | *(none — uses Tail Sting)* | — |
| `9` | Draconian | `2d12` | `1d6` | `41`: Death Explosion (`Nd4`, speed `0`) | — |
| `10` | Manticore | `1d8` | `1d3` | `42`: Tail Spikes (`Nd6 + bonus`) | — |
| `11` | Death Dragon | `3d10` | `1d10` | `44`: Death Gas (`Nd6 + bonus`) | — |
| `12` | Beholder (Gas Spore) | `0d0` | `0d0` | `43`: Gas Spores (`Nd10`, speed `0`) | — |

### D. Breath Weapons, Saving Throws & Elemental Immunities (`0x4716`, `0x56AD`, `0x235D..0x25C0`)
- **Firing (`0x4716` / `0x4753` player, `0x56AD` AI)**:
  - Requires breath meter `DS:0x1E7A >= 180` (`~19.8 s` recharge). Resets `0x1E7A = 0`.
  - Pre-rolls total damage = `min(255, (breath_dice)d(proj_die_sides) + damage_bonus)` into projectile slot `si + 1` (`0x1E17`), sets lifetime `90` ticks (`0x5A` → `~2.47 s`, decremented every 4 ticks in `MATH.EXE:0x583E` → `~9.9 s`!), speed = `caster.speed + 0x0800` (`+2048`), and expanding radius `init_sz → max_sz` (`45..120`, growing `+3/tick`).
- **Special Non-Damaging Metallic Secondary Breaths (`0x23F1..0x24B9`)**:
  - **Bronze Repulsion Gas (`proj 31`)**: `0` HP damage; overrides target creature's AI script to **`0x46`** (`[0x21A1] = 3`) forcing it to **flee**!
  - **Silver Paralyzing Gas (`proj 33`)**: `0` HP damage; overrides target creature's AI script to **`0x20`** (`[0x21A1] = 4`) **paralyzing** it in mid-air!
- **Impact & Saving Throws (`MAIN.EXE:0x235D..0x2445`)**:
  - **If player is hit**: Both **Rider** AND **Mount** take the breath attack separately!
    - **Rider Save (`0x23AD`)**: Rolls `1d20` vs `DS:0x21D0` (natural `1` always fails). Success → **`1/4` damage** (`>> 2`); fail → **full damage**!
    - **Mount / Creature Save (`0x2406`)**: First checks elemental immunity (`0x2507`). If not immune, rolls `1d20` vs `DS:0x1E02`: Success → **`1/2` damage** (`>> 1`); fail → **full damage**!
- **Elemental Immunity Matrix (`MAIN.EXE:0x2507`, tables `CS:0x2549`, `0x2568`, `0x2586`, `0x25A9`)**:
  - **Bronze (`0`)**: immune to Lightning (`30, 39`) & Repulsion Gas (`31`).
  - **Silver (`1`)**: immune to Frost (`32, 36`) & Paralyzing Gas (`33`).
  - **Gold (`2`)**: immune to Fire (`34, 40`) & Chlorine Gas (`35, 38`).
  - **White (`3`)**: immune to Frost (`32, 36`).
  - **Black (`4`)**: immune to Acid (`37`).
  - **Green (`5`)**: immune to Chlorine Gas (`35, 38`).
  - **Blue (`6`)**: immune to Lightning (`30, 39`).
  - **Red (`7`)**: immune to Fire (`34, 40`).
  - **Death Dragon (`11`)**: hard-coded **immune to ALL breath weapons** (`0x251A`) AND takes **half damage** from all physical / Dragonlance / Sword attacks (`0x3AE9: shr ax, 1`)!
  - **Draconian (`9`)** & **Beholder (`12`)**: immune to their own death clouds (`41`, `43`).

### E. Ground & Citadel Archers (`MAIN.EXE:0x55AF` & `0x3C94`)
When flying within range of archer-defended structures (Dragonarmy Camps, Warships, Strongholds, or Flying Citadels):
- **Incoming Arrow Visual Overlay (`0x55AF..0x55EC`, `0x3C94..0x3CE8`)**: Sets timer `CS:0x96 = 20` ticks and computes `relYaw = atan2(shooter.x - player.x, shooter.z - player.z) - player.yaw` to pick a red-fletched arrow sprite from `SHAPES.CMP` into `CS:0x94`:
  - `0x0D` (`144..159, 0..15`): vertical arrow (straight ahead, `|relYaw| < 0x1000`)
  - `0x0E` (`160..175, 0..15`): angled arrow (from right, `relYaw >= +0x1000`)
  - `0x8E` (`0x0E | 0x80`): horizontally mirrored angled arrow (from left, `relYaw <= -0x1000`)
  - `0x3C94` flashes `1` or `2` of these sprites at randomized positions across the `224×96` viewport each frame while under fire.
- **Damage (`0x55ED..0x5632`)**: Fires every `30` ticks (`~0.82 s`): `3/4` chance deals **`1d6` to Mount**, `1/4` chance deals **`1d6` to Rider** (`"ARCHERS!"`, SFX `0x07`).

---

## 4. Damage Resolution, Dismounting & Destruction (`0x3ADF`, `0x7105`)

- **Dismounted / Falling off Dragon (`MAIN.EXE:0x712B..0x716A`, `0x5165..0x51F2`)**:
  - Whenever an enemy melee attack hits the **Rider directly** (`CF=1` into `0x7105`) while airborne (`speed != 0`), there is a **`1/4` chance (`rand & 3 == 0`)** of being knocked off the saddle!
  - Displays `"YOU ARE FALLING!"`, locks controls (`0x1DD8 = 1`), and starts a `255`-tick countdown (`0x127`). If `AGL < 10` before `0x127` reaches `0`, the rider dies on impact (`0x21D2 = 7`); if `0x127` expires in mid-air, your dragon swoops under you (`"WOW, THAT WAS CLOSE!"`, `speed = 768`, level flight restored).
  - Wearing the **Ring of Featherfall (`0x1ECA & 0x0008`)** caps your falling speed to **`256` (`0x100`)** so you float safely until caught!
- **Death Explosions (`0x3B3B..0x3BD4`)**:
  - Killing a **Draconian (`type 9`)** (`"DRACONIAN EXPLODES!"`) or **Beholder / Gas Spore (`type 12`)** (`"GAS SPORE EXPLODES!"`) triggers AI script `0x1A`, releasing a stationary `proj 41` / `proj 43` damage cloud.
- **Destructible vs Indestructible Structures (`0x3AF2..0x3C22`)**:
  - Only **Siege Camps (`type 63`)**, **Mountain Keep (`type 62`?)**, and **Ships (`types 74..77`)** are destructible (`"WE DESTROYED A CAMP!"` / `"WE DESTROYED A SHIP!"`, swapping to wreckage variant `8` and incrementing `DS:0x21D8` destroyed-targets counter).
  - Hitting other structures (fortresses, towers, citadels) with player breath displays **`"WE CAN'T DESTROY IT!"`**.
- **Friendly Fire (`0x3B6A`)**: Killing a good dragon (`type_id < 3`) displays **`"YOU KILLED A FRIEND!"`**.

---

## 5. Magic Items & Equipment (`DS:0x1ECA` Bitmask, `MAIN.EXE:0x2DB5..0x2F12`)

Computed before every mission in `FUN_1000_2d13` (`0x2DB5..0x2F12`):

| Bit | Mask (`0x1ECA`) | Item Name (`game_txt.json #81–89`) | Exact Mechanical Effect in `MAIN.EXE` |
| :-: | :---: | --- | --- |
| `0` | `0x0001` | **Crystal Ball (Radar)** | Enables the bottom-left radar HUD (`FUN_1000_3e27`) |
| `1` | `0x0002` | **Target Direction Indicator** | Enables directional arrow pointing to nearest enemy (`FUN_1000_2080`) |
| `2` | `0x0004` | **Ring of Protection** *(award #1)* | Rider Save `-2` (`0x21D0`), Save Bonus `-2` (`0x21D1`), and Rider AC **`-2`** *(AC bonus skipped if wearing Plate `0x0400` or `0x0800`)* |
| `3` | `0x0008` | **Ring of Featherfall** *(award #2)* | Caps dismounted fall speed at `256` (`0x100`, `MAIN.EXE:0x519B`) so dragon catches you before hitting ground |
| `4` | `0x0010` | **Cloak of Protection** *(award #3)* | Rider Save `-2`, Save Bonus `-2`, and Rider AC **`-2`** *(all skipped if wearing Plate `0x0400`/`0x0800` or Shield `0x1000`)* |
| `8` | `0x0100` | **Wyrmsbane** *(award #4, sword)* | Rider THAC0 **`-3`** *(superseded by Wyrmslayer `0x0200`)* |
| `9` | `0x0200` | **Wyrmslayer** *(award #5, sword)* | Rider THAC0 **`-5`** AND Rider Save vs Breath **`-2`** |
| `10` | `0x0400` | **Plate of Solamnus** *(award #6, armor)* | Rider AC **`-10`** (base `8` → **`-2`**; supersedes Fine Plate `0x0800`) |
| `11` | `0x0800` | **Finest Plate on Krynn** *(award #7, armor)* | Rider AC **`-8`** (base `8` → **`0`**; superseded by Plate of Solamnus `0x0400`) |
| `12` | `0x1000` | **Shield of Invulnerability** *(award #8)* | Rider AC **`-5`** AND Rider Save vs Breath **`-2`** (stacks with Plate of Solamnus → AC **`-7`**!) |
| — | `DS:0x1ECC` | **Keoghtom's Ointment** *(consumable)* | Heals `9..12` HP (`(rand & 3) + 9`) to either Rider (`0x4633`) or Mount (`0x467D`) on keypress |

*(Note: During Knighthood Order promotions, `FUN_1000_26d6` / `0x2875` asks you to donate one magic item or jar of ointment to the Knighthood, clearing its bit in `DS:0x1ECA` or decrementing `DS:0x1ECC`.)*
