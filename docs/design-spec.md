# DragonStrike Reborn — Phase 3 Design Specification

Agreed design baseline from the `/grill-me` architecture alignment session, building on the completed Phase 1 asset extraction (`docs/formats/`) and Phase 2 engine reverse-engineering (`docs/coordinate-systems.md`, `docs/terrain-renderer.md`, `docs/flight-physics.md`, `docs/combat-and-weapons.md`, `docs/ai-scripting.md`, `docs/campaign-flow.md`).

---

## 1. Product Vision
- **Faithful-Simulation HD Remaster**: Exact *DragonStrike v1.1* DOS simulation (`36.413 Hz` flight physics, AD&D 2nd Edition combat & magic items, all 55 AI VM opcodes and 77 mission scripts) rendered through a crisp modern high-resolution 3D engine — with an instant **1-key toggle** to an authentic `320 × 200` 4:3 framed DOS cockpit mode.

## 2. Platform, Tech Stack & Repository Layout
- **Platform**: Cross-platform web application running in modern desktop browsers.
- **Stack**: **Vite + TypeScript + Three.js (WebGL2)** inside `web/`.
- **Clean Architecture Boundary**:
  - `web/src/sim/` — Pure, deterministic, renderer-agnostic TypeScript simulation core (`36.413 Hz` fixed timestep, coordinate transforms, terrain height/AGL queries, flight kinematics, AABB collisions, AD&D combat/dice, 55-opcode AI VM).
  - `web/src/assets/` — `AssetSource` abstraction supporting both pre-extracted local web assets and runtime browser DOS `data/` loading.
  - `web/src/render/` — Three.js 3D viewport (HD widescreen + `320×200` retro render target), terrain mesh builder, 3D polygon models, billboarded animated sprites, horizon/fog, cockpit/HUD, and chase camera.
  - `web/src/audio/` — WebAudio MIDI/SoundFont music player (`DSTUNE1..8.MUS`), combat SFX synthesizer, and future OPL2 FM toggle hook.
  - `web/src/ui/` — Title, briefings, Knighthood ranks/awards, pause/options, save/load (`localStorage` + `PREF.DAT` import/export), Free-For-All, and Scout mode.

## 3. Asset Loading & Legal Clean-Room Boundary
- Original DOS files under `data/` remain strictly read-only and outside versioned web bundles.
- **Primary Dev Pipeline**: Python exporter (`tools/export_web_assets.py`) compiles `data/` into a gitignored `web/public/assets/` bundle (PNGs, JSON tables, 3D model geometry, MIDI tracks, mission/AI bytecode).
- **Bring-Your-Own-DOS-Files Loader (Milestone 4)**: Runtime browser File/Folder/ZIP loader implementing the binary decoders directly in TypeScript behind the same `AssetSource` interface so any user with original *DragonStrike* DOS files can play without running Python.

## 4. Visual Rendering & Modes
- **HD Widescreen Mode (Default)**:
  - Full-screen widescreen 3D viewport with crisp floating/docked HUD (Crystal Ball radar, compass, speed/stamina/breath/HP gauges, lance aiming reticle, status messages, and dragon mount neck overlay).
  - **Terrain and sky** share a horizon color for each of the five `TERRAIN.COL` themes. Both modes use the full `64 × 64` mission heightmap (`KRYNN.CMP` `& 0x3F`, sea level `15`). HD shades each facet by slope and elevation, with surface patterns anchored in world coordinates. Cloud drift and water ripples follow the interpolated simulation clock.
  - **Entities**: Crisp 2D animated billboard sprites (`DRAKE*.CMP` + chromatic recolors) by default for creatures (`0..12`), with a live toggle to `MATH.EXE` 3D polygon dragon models; all structures (`60..79`) use `MATH.EXE` 3D polygon models (with intact/destroyed variants).
- **Classic Retro Mode (1-Key Toggle)**:
  - Renders into an authentic `320 × 200` (`4:3` aspect-corrected, nearest-neighbor) framebuffer using the original `SCREEN.CMP` cockpit border (`224 × 96` 3D window), `DF.FNT` bitmap font, and DOS `VGA.EXE` byte-offset terrain shading quirk.

## 5. Simulation Fidelity, Quirks & Toggles
- **Exact `36.413 Hz` Fixed Timestep** (`dt = 1 / 36.413 s`) decoupled from rendering framerate via smooth pose interpolation (`60/120+ FPS`).
- **Copy Protection**: Bypassed by default; optionally accessible as a nostalgic Easter egg in Settings (reusing the verified 40-entry cipher + 32 composite crests).
- **Wyvern Poison Bug (`MAIN.EXE:0x5534`)**: Kept **OFF** by default (matching shipping DOS behavior where Wyvern stings deal `1d6` without instant-kill poison), with an optional **"Hardcore AD&D Wyvern Poison"** settings toggle.

## 6. Controls & Cameras
- **Multi-Input Support**:
  - **Keyboard**: Classic flight controls + modern WASD/Arrow presets + level-wings, throttle, breath 1/2, ointments, 4-way look keys, retro/HD toggle, chase cam toggle.
  - **Mouse**: Optional mouse-steering mode OR direct mouse lance reticle aiming.
  - **Gamepad**: Web Gamepad API analog stick pitch/roll + triggers/buttons.
- **Camera Views**: Classic 4-way cockpit views (`Front`, `Right`, `Rear`, `Left`) **plus** an optional **3rd-person chase camera** rendering the player's Bronze/Silver/Gold 3D dragon mount.

## 7. Audio Pipeline
- **Default**: Modern fantasy **SoundFont / WebAudio MIDI** playback for all 8 Westwood music tracks (`DSTUNE1..8.MUS`) + crisp synthesized/sampled combat & flight SFX (breath weapons, Dragonlance, sword/claw/bite, landing/crash, alarms).
- **Future Toggle**: Optional authentic **OPL2 (YM3812)** FM synthesis playing `WESTWOOD.SND` patches directly.

## 8. Campaign Progression & Savegames
- Full campaign parity: all **23 campaign missions**, **3 Knighthood Orders** (Crown, Sword, Rose) with Order quests, **32 Ranks** with composite heraldic crests, all **9 Magic Items** + Ointments + item donations, **3 Endings**, **Free-For-All**, and **Preview Landscape / Scout mode**.
- **Persistence**: Browser `localStorage` JSON save slots **plus** binary **`PREF.DAT` import/export** for full save compatibility with original DOS / DOSBox-X.

## 9. Phased Milestones
1. **Milestone 1 — Playable Vertical Slice (`Mission 00` end-to-end in `web/`)**:
   - Python web asset exporter (`tools/export_web_assets.py`) + Vite/TypeScript/Three.js app scaffold.
   - Deterministic `36.413 Hz` simulation core (flight physics, stamina/stalls, landing/crash, structure AABBs, AD&D combat, 55-opcode AI VM).
   - HD full-`64×64` terrain with fog + `320×200` retro cockpit toggle, 3D structures + billboard/3D creatures, HUD (Crystal Ball, compass, gauges, lance reticle), 3rd-person chase cam, Keyboard/Mouse/Gamepad controls, and SoundFont MIDI + SFX.
2. **Milestone 2 — Full Campaign & Knighthood Progression**:
   - All 23 missions, mission briefings (`BRIEF*.CMP` + `DF.TXT`), Order selection/quests, 32-rank promotion ceremonies with composite crests, magic item awards & donations, 3 endings, Free-For-All, and Scout mode.
3. **Milestone 3 — Savegames, Polish & Settings**:
   - `localStorage` save slots + binary `PREF.DAT` import/export, key rebinding, nostalgic copy-protection Easter egg, Hardcore Wyvern poison toggle, and unit-test verification against DOS tables.
4. **Milestone 4 — Runtime DOS `data/` Loader & Optional OPL2 Audio**:
   - Browser drag-and-drop DOS `data/` folder/ZIP loader in TypeScript + optional authentic OPL2 FM audio backend.
