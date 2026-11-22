# Project Roadmap & Deferred Plans

This document tracks the remaining reverse-engineering phases and future modern engine reimplementation plans for **DragonStrike Reborn**.

> [!TIP]
> When ready to kick off Phase 3 (modern engine architecture & tech-stack selection), use **`/grill-me`** first to align on design choices (language, renderer, fidelity vs. QoL, audio synthesis), followed by **`/plan`** to build a concrete execution plan.

---

## Phase 1: Original Asset Reverse-Engineering & Extraction — **Complete**

All 9 original asset extraction targets in `data/` are verified, documented in `docs/formats/`, and reproducible via `tools/`:
- Bitmap Font (`DF.FNT`)
- VGA Palettes & 5×48 Terrain Themes (`PAL.CMP`, `TERRAIN.COL`)
- All 64 Compressed `.CMP` Graphics (`0x03` 12-bit LZW, `0x04` PackBits RLE, `0x06` 14-bit LZW)
- Chromatic Dragon Sprite Recolors (`DRAKE7*` + `MAIN.EXE:0x618D` → White/Black/Green/Blue)
- Digram-Compressed Text (`DF.TXT`, `GAME.TXT`, `MAIN.EXE:0x0200`)
- Missions & `KRYNN.CMP` 3D Terrain Heightfields (`MISSION.DAT`, `KRYNN.CMP`)
- 3D Polygon Models (`MATH.EXE` → 26 unique + 12 species Wavefront `.obj`/`.mtl`)
- Preferences & Savegame Slots (`PREF.DAT`)
- AdLib Music & Sound Bank (`DSTUNE1..8.MUS` → Standard MIDI, `WESTWOOD.SND` → OPL2 JSON)
- Campaign Mission Flow & Interactive HTML Graph (`docs/campaign-flow.md`, `extracted/missions/mission_flow.html`)

---

## Phase 2: Engine Mechanics & Gameplay Reverse-Engineering — **Complete**

All core engine mechanics have been reverse-engineered from `re/ghidra/dstrike.gpr` and documented:

1. **Coordinate Systems, Scales & Boundaries** ([docs/coordinate-systems.md](coordinate-systems.md)) — All 6 coordinate spaces, 2:1 horizontal scale, BAM16 angles, Euler rotation order, FOV, and exact world/altitude limits.
2. **3D Terrain Renderer & Quadtree LOD** ([docs/terrain-renderer.md](terrain-renderer.md), `tools/render_terrain_demo.py`) — 4-corner affine optimization, 4 concentric LOD rings, disabled fractal table (`CS:0x0187`), `VGA.EXE:0x1AD2` `TERRAIN.COL` slope shading (including byte-offset quirk), and AGL interpolation.
3. **Flight Physics, Controls & Collisions** ([docs/flight-physics.md](flight-physics.md)) — Fixed `36.413 Hz` `INT 08h` simulation loop, 13 creature stat tables, bank slip, dive/climb energy, climb stamina/stalls, landing vs. crash rules, and 20 structure AABB hitboxes.
4. **AD&D Combat, Weapons & Magic Items** ([docs/combat-and-weapons.md](combat-and-weapons.md)) — `NdX` dice roller, Dragonlance (`mount_HP + rider_HP + 4`), Broadsword, melee tables, 6 mount tiers, breath weapons/saving throws/immunities, dismounting/falling, and all 9 magic items.
5. **Entity AI & Mission Scripts** ([docs/ai-scripting.md](ai-scripting.md), `tools/extract_ai_scripts.py`) — Complete 55-opcode bytecode VM (`MAIN.EXE:0x503B`) and verified 100% disassembly of all 77 mission scripts, 32 attack/evade maneuvers, and 9 system scripts.

---

## Phase 3: Modern Clean-Room Reimplementation — **Design Aligned (Ready for `/plan`)**

Architecture decisions finalized via `/grill-me` and recorded in **[docs/design-spec.md](design-spec.md)**:
- **Stack**: Web app (`web/`) using **Vite + TypeScript + Three.js (WebGL2)**
- **Vision**: Faithful `36.413 Hz` DOS simulation under an HD widescreen 3D renderer (full `64×64` terrain + horizon fog, floating/docked HUD, 3rd-person chase cam) with 1-key toggle to `320×200` framed DOS cockpit mode
- **Assets**: Python build-time exporter (`tools/export_web_assets.py` → gitignored `web/public/assets/`) behind a clean `AssetSource` interface + runtime browser DOS `data/` loader in Milestone 4
- **Audio**: Modern fantasy SoundFont / WebAudio MIDI (`DSTUNE1..8.MUS`) + combat SFX (optional OPL2 toggle later)
- **Controls & Saves**: Keyboard + Mouse + Web Gamepad API; full 23-mission campaign with `localStorage` JSON saves + binary `PREF.DAT` import/export
- **First Target**: Milestone 1 vertical slice — `Mission 00` playable end-to-end
