# Preferences & Savegame Slots (`PREF.DAT`)

`data/PREF.DAT` (`1,218` bytes = `0x04C2`) is a direct binary snapshot of `MAIN.EXE`'s `DS:0x21DA..0x269B` block, loaded at startup (`MAIN.EXE:0x6cd6` via `FUN_1000_d122`, file index `20`) and written back by `FUN_1000_aad4` → `FUN_1000_d310`.

It stores **both** user display/control preferences + keybindings **and** all **140 campaign savegame slots** (`20` mission groups × `7` slots × `8` bytes).

---

## Binary Layout (`1,218` bytes)

| File Offset | `DS` Offset | Size | Type | Field / Purpose |
| ---: | :---: | ---: | --- | --- |
| `0x000` | `0x21DA` | `1` B | `uint8` | Preference flags byte (`0xFE`) |
| `0x001` | `0x21DB` | `2` B | `uint16_le` | Lance graphic (`0` = Lance, `1` = Crosshair; checked in `FUN_1000_3db6`) |
| `0x003` | `0x21DD` | `2` B | `uint16_le` | Enemy render mode (`0..2` = Polygon, `3..4` = Bitmap; checked in `MATH.EXE:0x0962`) |
| `0x005` | `0x21DF` | `2` B | `uint16_le` | Status display (`0` = Numeric HP, `1` = Graphic Bar; checked in `FUN_1000_3c25`) |
| `0x007` | `0x21E1` | `2` B | `uint16_le` | Terrain display (`0` = Wireframe, `1` = Solid, `2` = Solid + Outline; checked in `MATH.EXE:0x16f7`) |
| `0x009` | `0x21E3` | `2` B | `uint16_le` | Input device (`0` = Mouse, `1` = Joystick, `2` = Keyboard; checked in `MAIN.EXE:0x4add`) |
| `0x00B` | `0x21E5` | `2` B | `uint16_le` | Terrain detail level (`1..4`; checked in `MATH.EXE:0x16f7`) |
| `0x00D` | `0x21E7` | `66` B | `uint16_le[33]` | 33 keyboard control bindings (matching labels at `MAIN.EXE:0xA734..0xAAD2`) |
| `0x04F` | `0x2229` | `15` B | `bytes[15]` | Unused gap (in the shipped `data/PREF.DAT`, contains uninitialized DOS RAM / Turbo-C code residue from `DSTRIKE.EXE`) |
| `0x05E` | `0x2238` | `4` B | `int16_le[2]` | Runtime calibration/control words (`DS:0x2238`, `DS:0x223A`, referenced in `FUN_1000_4f57`) |
| `0x062` | `0x223C` | `1,120` B | `SaveSlot[20][7]` | 20 mission groups × 7 savegame slots × 8 bytes/slot (`FUN_1000_b394`) |

---

## Savegame Slot Structure (`8` bytes, `MAIN.EXE:0xb394`)

Each of the `20 × 7 = 140` save slots has the following 8-byte layout (all zeroes = empty slot):

| Offset | `DS` Target | Type | Field |
| ---: | :---: | --- | --- |
| `0` | `0x21CD` | `uint8` | Knighthood rank / progression value |
| `1` | `0x21CC` | `uint8` | Rider Hit Points |
| `2` | `0x1E16` | `uint8` | Dragon Hit Points |
| `3` | `0x1DDA` | `uint8` | Dragon mount / tier ID |
| `4` | `0x21CF` | `uint8` | Knighthood Order (`0` = Crown, `1` = Sword, `2` = Rose) |
| `5..7` | `0x1ECA..0x1ECC` | `uint8[3]` | Inventory / magic item bitmasks & counts (ointments, Dragonlance, Shield, etc.) |

---

## Extraction & Verification

Run the extractor (includes automatic byte-exact `1,218/1,218` round-trip verification):

```bash
python3 tools/extract_pref.py
```

Outputs in `extracted/config/`:
- `pref_dat.json` — Complete structured preferences, 33 keybindings, and all 140 save slots.
- `pref_dat_summary.txt` — Human-readable summary of settings, keybindings, and populated save slots.
