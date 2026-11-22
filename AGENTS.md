# AGENTS.md

Instructions and references for AI agents working on **dstrike-reborn** — a clean-room reverse-engineering and modern reimplementation project for *DragonStrike* (1990, Westwood Associates / SSI, MS-DOS v1.1).

## Repository Layout

- `data/` — Original MS-DOS *DragonStrike* v1.1 game files (**read-only**; never modify or delete files here).
- `docs/` — Reverse-engineering notes, file format specifications, and architecture documentation.

## Key Documentation

- [docs/README.md](docs/README.md) — Documentation index and project overview.
- [docs/assets-inventory.md](docs/assets-inventory.md) — Complete inventory of `data/` files and initial format observations (`.CMP`, `.COL`, `.FNT`, `.TXT`, `.DAT`, `.MUS`, `.SND`).
- [docs/architecture.md](docs/architecture.md) — Original DOS executable architecture (`DSTRIKE.EXE`, `MAIN.EXE`, `MATH.EXE`, video/sound drivers) and reverse-engineering roadmap.

## Local Tooling

- **Ghidra**: Available at `~/projects/others/ghidra/ghidra_12.2_PUBLIC/` for disassembling and analyzing the 16-bit MS-DOS executables in `data/` (headless CLI: `support/analyzeHeadless`). Project & analysis dumps live under `re/`.
- **DOSBox-X**: Available via `flatpak run com.dosbox_x.DOSBox-X` for running the original game in `data/` and verifying extracted assets/behavior.
- **Assemblers / Disassemblers**: `nasm`, `ndisasm`, and `objdump` are installed in `/usr/bin/`.

## Working Guidelines

1. **Preserve `data/`**: Treat everything under `data/` as immutable source assets. Any extracted assets, dumps, or prototypes should go into dedicated build/output directories (not inside `data/`).
2. **Document verified findings**: When reverse-engineering a binary format, compression algorithm, or executable routine, update the relevant spec in `docs/formats/` with exact offsets, structures, and verification steps, and update the status table in [docs/README.md](docs/README.md).
3. **Distinguish fact from hypothesis**: Clearly label confirmed format details versus open questions (`TBD`) in documentation.
4. **Keep scripts reproducible**: Prefer small, self-contained verification/extraction tools under `tools/` that validate against all matching files in `data/`.
