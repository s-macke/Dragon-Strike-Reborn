# DragonStrike Reborn — Documentation

Documentation for the reverse-engineering and reimplementation of **DragonStrike v1.1** (1990, Westwood Associates / Strategic Simulations, Inc., MS-DOS).

## Contents

- [Assets Inventory & Formats](assets-inventory.md) — Categorized listing of all 89 files in `data/`.
- [Original DOS Architecture](architecture.md) — Breakdown of the modular MS-DOS executables (`DSTRIKE.EXE`, `MAIN.EXE`, `MATH.EXE`, `VGA.EXE`, `SOUND.EXE`) and tooling.
- [3D Coordinate Systems, Scales & Boundaries](coordinate-systems.md) — All 6 coordinate spaces (`KRYNN.CMP` 64×64 crop, World/Simulation 2:1 scale, Model/Render, Radar, Camera, Screen), Euler rotation order, FOV, and verified world/altitude limits.
- [3D Terrain Quadtree Renderer & Shading](terrain-renderer.md) — Full specification of `MATH.EXE`'s 4-corner affine quadtree, 4-ring LOD, `VGA.EXE` `TERRAIN.COL` slope shading (including the authentic byte-index quirk), and AGL ground height interpolation.
- [Flight Physics, Controls & Collisions](flight-physics.md) — Fixed `36.413 Hz` simulation loop, per-creature speed/turn tables, bank slip, dive/climb energy, climb stamina/stalls, landing vs crash rules, and 3D structure AABB hitboxes.
- [AD&D Combat, Weapons & Magic Items](combat-and-weapons.md) — Exact AD&D 2e dice roller (`MATH.EXE:0x6536`), Dragonlance (`mount_HP + rider_HP + 4`), Broadsword, melee claw/bite/sting tables, breath weapons & saving throws, elemental immunities, dismounting/falling, and all 9 magic items.
- [AI Scripting VM & Mission Scripts](ai-scripting.md) — Complete 55-opcode bytecode VM (`MAIN.EXE:0x503B`), steering/maneuver stack, and full disassembly of all 77 mission scripts (`tools/extract_ai_scripts.py`).
- [Campaign Mission Flow](campaign-flow.md) — Full verified campaign state machine (Crown/Sword/Rose routes, order quests, 32 ranks, awards, 3 endings) + interactive HTML graph (`extracted/missions/mission_flow.html`).
- [Copy-Protection & Password Picker](formats/copy-protection.md) — Complete analysis of the `MAIN.EXE` manual check (`0x961D` / `0xCBDA`), cipher, 40 answers, and `BRIEFT.CMP` composite crests + single-file HTML visual picker (`extracted/password_picker.html`).
- [Phase 3 Design Specification](design-spec.md) — Agreed modern web reimplementation architecture (Vite + TypeScript + Three.js, HD/Retro modes, SoundFont MIDI, controls, saves, and milestones).
- [Project Roadmap](roadmap.md) — Phase 1–3 progress overview and milestone status.

---

## Reverse-Engineering & Extraction Protocol

### Asset Extraction Targets

| Target | Source File(s) | Status | Spec | Extractor | Output |
| --- | --- | :---: | --- | --- | --- |
| Bitmap Font | `data/DF.FNT` | Done | [font.md](formats/font.md) | `tools/extract_fonts.py` | `extracted/fonts/` |
| VGA Palettes & Terrain Themes | `data/PAL.CMP`, `data/TERRAIN.COL` | Done | [palettes.md](formats/palettes.md) | `tools/extract_palettes.py` | `extracted/palettes/` |
| Compressed Graphics (64 images) | `data/*.CMP` (excl. `PAL.CMP`) | Done | [cmp-compression.md](formats/cmp-compression.md) | `tools/extract_cmp.py` | `extracted/graphics/` |
| Digram-Compressed Text | `data/DF.TXT`, `data/GAME.TXT`, `MAIN.EXE` | Done | [text-encoding.md](formats/text-encoding.md) | `tools/extract_text.py` | `extracted/text/` |
| Missions & 3D Terrain Heightfields | `data/MISSION.DAT`, `data/KRYNN.CMP` | Done | [missions.md](formats/missions.md) | `tools/extract_missions.py` | `extracted/missions/`, `extracted/terrain/` |
| 3D Polygon Models (`.obj`/`.mtl`) | `data/MATH.EXE` (26 unique + 12 species) | Done | [models3d.md](formats/models3d.md) | `tools/extract_models.py` | `extracted/models/` |
| Sprite Recolors (White/Black/Green/Blue Dragons) | `data/DRAKE7*.CMP` + `MAIN.EXE:0x60a4` | Done | [sprite-recolors.md](formats/sprite-recolors.md) | `tools/extract_recolors.py` | `extracted/graphics/drakes/` |
| User Preferences & Controls | `data/PREF.DAT` | Done | [pref.md](formats/pref.md) | `tools/extract_pref.py` | `extracted/config/` |
| Music & Sound Bank | `data/DSTUNE1..8.MUS`, `data/WESTWOOD.SND`, `SOUND.EXE` | Done | [audio.md](formats/audio.md) | `tools/extract_audio.py` | `extracted/audio/` |

### Engine & Gameplay Reverse-Engineering Targets

| Target | Primary Binary | Status | Notes |
| --- | --- | :---: | --- |
| Ghidra Disassembly & Driver ABI | `DSTRIKE`, `MAIN`, `MATH`, `VGA`, `SOUND` | Done | Persistent project in `re/ghidra/dstrike.gpr`, 472 functions exported to `re/dumps/` |
| Copy-Protection & Crest Compositor | `MAIN.EXE`, `BRIEFT.CMP`, `PAL.CMP` | Done | [copy-protection.md](formats/copy-protection.md), `tools/build_password_picker.py` → `extracted/password_picker.html` |
| 3D Terrain Renderer & Quadtree LOD | `MATH.EXE` (`math_dscc_slot11`, `0x1983`, `0x4CB3`) & `VGA.EXE` (`0x1AD2`) | Done | [terrain-renderer.md](terrain-renderer.md), `tools/render_terrain_demo.py` → `extracted/terrain/demo_3d_views.png` |
| Flight Physics & Controls | `MAIN.EXE` (`0x434D..0x4F53`), `MATH.EXE` (`0x57A8`) | Done | [flight-physics.md](flight-physics.md) — `36.413 Hz` fixed tick, 13 creature stat tables, energy/stamina/landing/AABB hitboxes |
| Entity AI & Mission Scripts | `MAIN.EXE` (`0x503B`, `CS:0x0440..0x1F63`) | Done | [ai-scripting.md](ai-scripting.md), `tools/extract_ai_scripts.py` → `extracted/missions/ai_scripts.{txt,json}` |
| AD&D Combat, Weapons & Magic Items | `MAIN.EXE`, `MATH.EXE` (`0x15E8`, `0x6536`) | Done | [combat-and-weapons.md](combat-and-weapons.md) — Dragonlance, Sword, 13 creature attack/breath/immunity tables, 6 mount tiers, 9 magic items |
