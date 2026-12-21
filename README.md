# DragonStrike Reborn

<p align="center">
  <a href="https://s-macke.github.io/Dragon-Strike-Reborn/">
    <img src="https://img.shields.io/badge/▶%20PLAY%20IN%20BROWSER-GitHub%20Pages-c8963e?style=for-the-badge&labelColor=1e1610" alt="Play DragonStrike Reborn on GitHub Pages" />
  </a>
  <br />
  <strong><a href="https://s-macke.github.io/Dragon-Strike-Reborn/">https://s-macke.github.io/Dragon-Strike-Reborn/</a></strong>
</p>

<p align="center">
  <img src="docs/media/dragonstrike_reborn_promo.gif" alt="DragonStrike Reborn Gameplay Preview" width="760" />
  <br />
  <em><a href="docs/media/dragonstrike_reborn_promo.mp4">Download / Watch full 30s 1280×720 HD MP4 (silent)</a></em>
</p>

An open-source reverse-engineering and modern WebGL2 browser reimplementation of ***DragonStrike*** (1990, Westwood Associates / SSI, MS-DOS v1.1) — the classic AD&D Dragonlance dragon-riding flight combat game.

> **About this project:** Built as an ~6-hour reverse-engineering and reimplementation experiment to test **Gemini Neon** (from raw 16-bit MS-DOS binaries to a full playable WebGL2 port).

---

## Features (Milestones 1 & 2 — Full Story Campaign + Playable Flight Engine)

- **Title Screen with Story & Mission Select** (`web/src/ui/CampaignScreens.ts`, `web/src/campaign/CampaignState.ts`):
  - **Story Campaign**: Complete branching `MAIN.EXE` War of the Lance progression (`M01` → `M22`) across the **Order of the Crown**, **Order of the Sword**, and **Order of the Rose** — including Order invitation ceremonies, original `BRIEF*.CMP` paintings & `DF.TXT` briefings, pulsing **Map of Krynn**, optional **Preview Landscape (Scout)** flyover, 32 Knighthood rank promotions, Magic Item & Fizban Ointment awards, Veteran Mount upgrades, all 3 Order Victory Endings, Defeat screens (`DIEOTTK.CMP`), and `localStorage` saved Knights.
  - **Mission Select**: Jump directly into any of the **24 `MISSION.DAT` scenarios (`M00–M23`)** with automatic campaign gear or any Bronze, Silver, or Gold Dragon mount (Young & Adult).

- **Exact `36.413 Hz` DOS Simulation Core** (`web/src/sim/`):
  - Deterministic flight physics (bank-to-turn yaw, steep-bank slip, `125%` dive overspeed, climb stamina & fatigue stalls, safe landings vs. terrain/water crashes, `±31743` map-edge autopilot).
  - All 20 multi-box 3D structure AABBs (including Fortress courtyard fly-through and Gatehouse arch fly-under).
  - Full AD&D 2e combat rules: couched Dragonlance (`mount_HP + rider_HP + 4`), Knight's Broadsword, claw/bite/gore/wyvern sting, breath weapons with saving throws & elemental immunities, Death Dragon immunities, Bronze Repulsion Gas, Silver Paralyzing Gas, dismounting & Ring of Featherfall, and Keoghtom's Ointment.
  - Complete 55-opcode AI scripting VM executing all 77 mission & creature scripts directly from `MAIN.EXE`, with an AI terrain-floor clearance guard so living dragons climb over mountain ridges instead of clipping underground (while dying and Silver-paralyzed foes still crash as in DOS).
- **Dual HD & Classic Retro Rendering** (`web/src/render/`):
  - **HD landscapes** use the original `64×64` heightfield (`15,876` triangles). Slope and elevation shape the grasslands, sandstone, dry plains, ice and marsh. Each theme has its own sky and distance haze. Clouds and water move with the simulation and stop when you pause.
  - **HD widescreen saddle view** includes the perspective couched Dragonlance (`VGA.EXE:0x0EC4`), flapping wings and banking dragon head (`MOUNT0..2.CMP`), and a carved Solamnic saddle console with Crystal Ball and four-way compass.
  - **1-Key Classic Retro Mode (`R`)**: Instant toggle to `320×200` 4:3 `SCREEN.CMP` DOS cockpit with authentic `VGA.EXE` byte-offset terrain shading.
  - **View Toggles**: 4-way saddle look (`F1–F4` with side wings & rear tail), 3rd-person Chase Cam (`V`), and 2D `DRAKE*88` sprites ↔ 3D `MATH.EXE` polygon dragons (`P`).
- **100% Offline WebAudio**:
  - Multi-voice fantasy synthesizer for `DSTUNE1..8.mid` (converted from Westwood `.MUS`) plus procedural combat & flight SFX.
- **Unified Controls**: Keyboard (`WASD` / Arrows + classic bindings), Mouse (weighted couched lance aim or pointer-lock flight reins), and Web Gamepad API.

---

## Quick Start

### Prerequisites
- **Python 3** with `Pillow` (`pip install pillow`)
- **Node.js 20+** and **pnpm**

### 1. Start the game
From the repository root, run

```bash
./run.sh
```

Open [localhost:5173](http://localhost:5173/) on this computer. From another device, use the **Network** URL printed by Vite or the computer's hostname on port `5173`. Press `Ctrl+C` to stop the server.

The development server listens on all IPv4 interfaces and accepts every hostname. Use `./run.sh --host 127.0.0.1` to listen only on this computer. Allowing all hostnames can expose source files through [DNS rebinding](https://vite.dev/config/server-options#server-allowedhosts).

On first launch the script exports the read-only DOS files from `data/` into `web/public/assets/` and installs the web dependencies. To refresh existing assets manually, run `python3 tools/export_web_assets.py`.

### 2. Run Verification Checks
```bash
cd web
pnpm run typecheck
pnpm run test
pnpm run build
```

---

## Controls & Keyboard Commands

### Flight
| Action | Keyboard | Mouse / Gamepad |
| --- | --- | --- |
| **Pitch Down (Dive)** | `W` or `↑` *(invertible in `Esc` Menu)* | Left Stick Up / Mouse Forward *(Flight Reins mode)* |
| **Pitch Up (Climb)** | `S` or `↓` *(invertible in `Esc` Menu)* | Left Stick Down / Mouse Back *(Flight Reins mode)* |
| **Bank & Turn Left** | `A` or `←` | Left Stick Left / Mouse Left *(Flight Reins mode)* |
| **Bank & Turn Right** | `D` or `→` | Left Stick Right / Mouse Right *(Flight Reins mode)* |
| **Level Wings** | `C` or `Space` | `X` button |
| **Increase Speed** | `Shift`, `E`, `=`, or `Numpad +` | `RB` |
| **Decrease Speed (Slow to Land)** | `Ctrl`, `Q`, `-`, or `Numpad -` | `LB` |

### Combat & Healing
| Action | Keyboard | Mouse / Gamepad |
| --- | --- | --- |
| **Primary Breath Weapon** *(Lightning / Frost / Fire)* | `1` or `F` | Left Mouse Button / `A` or `RT` |
| **Secondary Breath Weapon** *(Repulsion / Paralyze / Chlorine Gas)* | `2` or `G` | Right Mouse Button / `B` or `LT` |
| **Aim Dragonlance** *(Up / Left / Down / Right)* | `I` / `J` / `K` / `L` | Move Mouse *(default Lance Aim mode)* / Right Stick |
| **Center Dragonlance** | `U` | — |
| **Heal Rider** *(Keoghtom's Ointment)* | `H` | — |
| **Heal Dragon Mount** *(Keoghtom's Ointment)* | `M` | — |

### Views, Display & Menu
| Action | Keyboard | Gamepad |
| --- | --- | --- |
| **Look Front / Right / Rear / Left** | `F1` / `F2` / `F3` / `F4` | D-Pad `Up` / `Right` / `Down` / `Left` |
| **Toggle Classic `320×200` DOS Retro Cockpit** | `R` | — |
| **Toggle 3rd-Person Chase Camera** | `V` | `Y` button |
| **Toggle 2D Sprites ↔ 3D Polygon Dragons** | `P` | — |
| **Pause / Options / Mission Switcher** *(Mission Select mode)* | `Esc` | `Start` |

---

## Repository Layout

- [`data/`](data/) — Original MS-DOS *DragonStrike* v1.1 game files (treated as immutable source assets).
- [`docs/`](docs/README.md) — Verified reverse-engineering specifications for every file format, coordinate system, terrain renderer, flight physics, AD&D combat, 55-opcode AI VM, [design spec](docs/design-spec.md), and [roadmap](docs/roadmap.md).
- [`tools/`](tools/) — Self-contained Python extractors, verification tools, and `export_web_assets.py`.
- [`web/`](web/) — TypeScript + Three.js WebGL2 client, deterministic `36.413 Hz` simulation engine, offline WebAudio, and Vitest test suite.
- [`re/scripts/`](re/scripts/) — Reproducible Ghidra headless analysis helper scripts (no binary dumps or databases committed).

---

## Roadmap

See [docs/roadmap.md](docs/roadmap.md) and [docs/design-spec.md](docs/design-spec.md):
- **Phase 1 & 2** — Complete asset format & core engine reverse-engineering *(Done)*
- **Milestone 1** — Playable HD + Retro vertical slice across all 24 missions *(Done)*
- **Milestone 2** — Full Story Campaign: Title Screen, Story & Mission Select, Briefings (`BRIEFA–U.CMP`), Map of Krynn, Awards, Knighthood Promotions, Endings & Saves *(Done)*
- **Milestone 3** — Visual & Audio polish (HD terrain, sky and fog, incoming `SHAPES.CMP` archer arrows, AI terrain-floor clearance guard, lighting/VFX & audio upgrades) *(In Progress)*
- **Milestone 4** — Zero-install browser runtime `data/` folder / `.zip` loader with IndexedDB caching (`LocalDataAssetSource`) for GitHub Pages *(Done)*
