# Original DOS Executable Architecture

*DragonStrike v1.1* is split into a small launcher, a main game executable, a dedicated 3D math module, and pluggable hardware drivers for graphics and audio.

## Executables in `data/`

| Executable | Size | Role |
| --- | ---: | --- |
| `DSTRIKE.EXE` | 9,407 B | Front-end launcher compiled with Borland Turbo-C (1988). Detects available graphics hardware, prompts for mode (CGA / Tandy 16-color / EGA / VGA), displays the built-in Read Me, and launches `MAIN.EXE`. |
| `MAIN.EXE` | 60,971 B | Core game binary: main loop, mission sequencing, Knighthood progression/orders, inventory, Krynn map, UI, and digram text dictionary. |
| `MATH.EXE` | 26,527 B | 3D projection, rotation, geometry, and fixed-point math routines loaded/called by `MAIN.EXE`. |
| `VGA.EXE` | 8,315 B | VGA graphics driver module. |
| `EGA.EXE` | 6,526 B | EGA graphics driver module. |
| `CGA.EXE` | 10,381 B | CGA graphics driver module. |
| `TGA.EXE` | 8,945 B | Tandy 16-color graphics driver module. |
| `SOUND.EXE` | 6,607 B | Audio/music playback driver module. |
| `INSTALL.EXE` | 15,590 B | Original MS-DOS installer (packed with SEA-AXE); not needed at runtime. |

## Observed Features from `DSTRIKE.EXE` / `MAIN.EXE` Strings

- Supports both **bitmap** and **polygon** enemy rendering modes, plus configurable **Terrain Detail Level** and **Terrain Display** options.
- Includes **Preview Landscape** (scouting/flyover mode without enemies) and **Free-For-All** custom mission builder (up to 99 opponents, selectable dragon mount).
- Progression tracks **Orders of Knighthood** and rank promotions across campaign missions.

## Reverse-Engineering Tooling

- **Ghidra** is installed locally at `~/projects/others/ghidra/` and can be used (GUI or `support/analyzeHeadless`) to analyze the 16-bit x86 MS-DOS MZ binaries (`DSTRIKE.EXE`, `MAIN.EXE`, `MATH.EXE`, `VGA.EXE`, `SOUND.EXE`, etc.). Persistent project files and exported dumps live under `re/` (never inside `data/`).
- **DOSBox-X** is available via `flatpak run com.dosbox_x.DOSBox-X` for running the original `data/DSTRIKE.EXE` as ground-truth reference and live debugging.
- **`nasm` / `ndisasm` / `objdump`** are installed for quick 16-bit disassembly checks.

## Reverse-Engineering Roadmap

1. **Text decoding**: Extract the exact digram table from `MAIN.EXE` and verify lossless decoding of `DF.TXT` and `GAME.TXT`.
2. **Graphics & palettes**: Reverse-engineer `.CMP` decompression (`0x03`, `0x04`, `0x06`) from `MAIN.EXE` / `VGA.EXE` and render all screens, sprites, and `DF.FNT` using `PAL.CMP` and `TERRAIN.COL`.
3. **Mission & preference formats**: Document `MISSION.DAT` and `PREF.DAT` binary layouts.
4. **Audio**: Document `WESTWOOD.SND` and `DSTUNE*.MUS` formats from `SOUND.EXE`.
5. **3D engine & gameplay**: Disassemble `MATH.EXE` and `MAIN.EXE` to specify terrain heightmaps/polygons, flight physics, combat, AI, and mission scripting.
