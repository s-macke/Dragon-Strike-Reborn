# DragonStrike Reborn

<p align="center">
  <img src="docs/media/dragonstrike_reborn_promo.gif" alt="DragonStrike Reborn Gameplay Preview" width="760" />
  <br />
  <em><a href="docs/media/dragonstrike_reborn_promo.mp4">Download / Watch full 1280×720 HD MP4 (silent)</a></em>
</p>

A clean-room reverse-engineering and modern web reimplementation of ***DragonStrike*** (1990, Westwood Associates / SSI, MS-DOS v1.1) — the classic AD&D Dragonlance dragon-riding flight combat game.

> **Asset Notice**: This repository contains **zero** copyrighted game binaries or data files from *DragonStrike*. You must supply your own legal copy of the original MS-DOS *DragonStrike* v1.1 files in a local `data/` directory.

---

## Features (Milestones 1 & 2 — Full Story Campaign + Playable Flight Engine)

- **Title Screen with Story & Mission Select** (`web/src/ui/CampaignScreens.ts`, `web/src/campaign/CampaignState.ts`):
  - **Story Campaign**: Complete branching `MAIN.EXE` War of the Lance progression (`M01` → `M22`) across the **Order of the Crown**, **Order of the Sword**, and **Order of the Rose** — including Order invitation ceremonies, original `BRIEF*.CMP` paintings & `DF.TXT` briefings, pulsing **Map of Krynn**, optional **Preview Landscape (Scout)** flyover, 32 Knighthood rank promotions, Magic Item & Fizban Ointment awards, Veteran Mount upgrades, all 3 Order Victory Endings, Defeat screens (`DIEOTTK.CMP`), and `localStorage` saved Knights.
  - **Mission Select**: Jump directly into any of the **24 `MISSION.DAT` scenarios (`M00–M23`)** with automatic campaign gear or any Bronze, Silver, or Gold Dragon mount (Young & Adult).

- **Exact `36.413 Hz` DOS Simulation Core** (`web/src/sim/`):
  - Deterministic flight physics (bank-to-turn yaw, steep-bank slip, `125%` dive overspeed, climb stamina & fatigue stalls, safe landings vs. terrain/water crashes, `±31743` map-edge autopilot).
  - All 20 multi-box 3D structure AABBs (including Fortress courtyard fly-through and Gatehouse arch fly-under).
  - Full AD&D 2e combat rules: couched Dragonlance (`mount_HP + rider_HP + 4`), Knight's Broadsword, claw/bite/gore/wyvern sting, breath weapons with saving throws & elemental immunities, Death Dragon immunities, Bronze Repulsion Gas, Silver Paralyzing Gas, dismounting & Ring of Featherfall, and Keoghtom's Ointment.
  - Complete 55-opcode AI scripting VM executing all 77 mission & creature scripts directly from `MAIN.EXE`.
- **Dual HD & Classic Retro Rendering** (`web/src/render/`):
  - **HD Widescreen Saddle View**: Full `64×64` faceted terrain (`15,876` triangles) with authentic 3-band `TERRAIN.COL` shading, horizon fog, perspective couched Dragonlance (`VGA.EXE:0x0EC4`), bottom-flush flapping dragon wings & banking/roaring head (`MOUNT0..2.CMP`), and carved Solamnic saddle console with arcane Crystal Ball.
  - **1-Key Classic Retro Mode (`R`)**: Instant toggle to `320×200` 4:3 `SCREEN.CMP` DOS cockpit with authentic `VGA.EXE` byte-offset terrain shading.
  - **View Toggles**: 4-way saddle look (`F1–F4` with side wings & rear tail), 3rd-person Chase Cam (`V`), and 2D `DRAKE*88` sprites ↔ 3D `MATH.EXE` polygon dragons (`P`).
- **All 24 `MISSION.DAT` Scenarios & All 6 Mount Tiers**:
  - Starts in **Mission 01 (*First Patrol — Sancrist Isle*)** with an in-game Mission & Dragon Mount selector (`Esc`) covering `M00–M23` and Bronze, Silver, and Gold mounts (Young & Adult).
- **100% Offline WebAudio**:
  - Multi-voice fantasy synthesizer for `DSTUNE1..8.mid` (converted from Westwood `.MUS`) plus procedural combat & flight SFX.
- **Unified Controls**: Keyboard (`WASD` / Arrows + classic bindings), Mouse (weighted couched lance aim or flight reins), and Web Gamepad API.

---

## Quick Start

### Prerequisites
- Original MS-DOS *DragonStrike* v1.1 files placed in `./data/` (read-only; never modified)
- **Python 3** with `Pillow` (`pip install pillow`)
- **Node.js 20+** and **pnpm**

### 1. Export Web Assets from `data/`
```bash
python3 tools/export_web_assets.py
```
This reads `./data/` and generates the local (gitignored) bundle under `web/public/assets/`.

### 2. Install & Run the Web Client
```bash
cd web
pnpm install
pnpm dev
```
Open **`http://localhost:5173/`** in your browser.

### 3. Run Verification Checks
```bash
cd web
pnpm run typecheck
pnpm run test
pnpm run build
```

---

## Controls

| Action | Keys / Input |
| --- | --- |
| **Dive / Climb** | `W` / `S` or `↑` / `↓` *(invertible in Menu)* |
| **Bank & Turn** | `A` / `D` or `←` / `→` |
| **Level Wings** | `C` or `Space` |
| **Throttle Faster / Slower** | `Shift` / `Ctrl`, `E` / `Q`, or `=` / `-` |
| **Primary / Secondary Breath** | `LMB` / `1` / `F` · `RMB` / `2` / `G` |
| **Aim / Center Dragonlance** | `Mouse` or `I` / `J` / `K` / `L` (`U` to center) |
| **Heal Rider / Dragon (Salve)** | `H` / `M` |
| **Look Front / Right / Rear / Left** | `F1` / `F2` / `F3` / `F4` |
| **Retro `320×200` Cockpit** | `R` |
| **3rd-Person Dragon View** | `V` |
| **2D Sprites ↔ 3D Dragons** | `P` |
| **Menu / Missions / Settings** | `Esc` |

---

## Repository Layout

- [`docs/`](docs/README.md) — Verified reverse-engineering specifications for every file format, coordinate system, terrain renderer, flight physics, AD&D combat, 55-opcode AI VM, [design spec](docs/design-spec.md), and [roadmap](docs/roadmap.md).
- [`tools/`](tools/) — Self-contained Python extractors, verification tools, and `export_web_assets.py`.
- [`web/`](web/) — Clean-room TypeScript + Three.js WebGL2 client, deterministic `36.413 Hz` simulation engine, offline WebAudio, and Vitest test suite.
- [`re/scripts/`](re/scripts/) — Reproducible Ghidra headless analysis helper scripts (no binary dumps or databases committed).

---

## Roadmap

See [docs/roadmap.md](docs/roadmap.md) and [docs/design-spec.md](docs/design-spec.md):
- **Phase 1 & 2** — Complete asset format & core engine reverse-engineering *(Done)*
- **Milestone 1** — Playable HD + Retro vertical slice across all 24 missions *(Done)*
- **Milestone 2** — Full Story Campaign: Title Screen, Story & Mission Select, Briefings (`BRIEFA–U.CMP`), Map of Krynn, Awards, Knighthood Promotions, Endings & Saves *(Done)*
- **Milestone 3** — Visual & Audio polish (enhanced lighting/skies, combat VFX, SoundFont option, Retro marble gauge polish) *(Next)*
- **Milestone 4** — Zero-install browser runtime `data/` folder/ZIP loader (`AssetSource` backend)
