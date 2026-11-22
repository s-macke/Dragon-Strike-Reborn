# Audio Formats (`WESTWOOD.SND`, `DSTUNE1..8.MUS`, `SOUND.EXE`)

*DragonStrike v1.1* uses the **standard AdLib Sound Driver (`.SND` + `.MUS`)** formats for OPL2 (YM3812) FM synthesis, driven by `data/SOUND.EXE` (I/O base port `0x388`, 8 exported functions installed into `MAIN.EXE DS:0xEC..0x108`).

All header fields and event opcodes below were verified directly from `SOUND.EXE` (`snd_dsf0_slot01 @ 0x1410`, `FUN_1000_14ed`, `FUN_1000_158f`) and validated with 100% byte-exact and tick-exact parsing across all 8 `.MUS` files.

---

## `WESTWOOD.SND` (`2,671` bytes) — AdLib Instrument Bank

| Offset | Type | Field | Value in `WESTWOOD.SND` |
| ---: | --- | --- | --- |
| `0x00` | `uint16_le` | `version` | `1` |
| `0x02` | `uint16_le` | `instrument_count` | `41` (`0x29`) |
| `0x04` | `uint16_le` | `data_offset` | `375` (`0x0177` = `6 + 41 * 9`) |
| `0x06` | `char[41][9]` | `names` | 41 null-padded 9-byte ASCII patch names (`piano1`, `psmbass`, `horn1`, `bdrum3`, `snare1`, `organ3`, etc.) |
| `0x177` | `int16_le[41][28]` | `timbres` | 41 × `56`-byte AdLib OPL2 timbre structs (`41 × 56 = 2,296` B; `375 + 2,296 = 2,671` B exact) |

### Timbre Word Layout (`28 × int16_le`)
- Words `0..12`: **Modulator** (`ksl, multi, fb, ar, sl, eg, dr, rr, tl, am, vib, ksr, fm`)
- Words `13..25`: **Carrier** (`ksl, multi, fb, ar, sl, eg, dr, rr, tl, am, vib, ksr, fm`)
- Word `26`: Modulator OPL2 waveform select (`0..3`, reg `0xE0`)
- Word `27`: Carrier OPL2 waveform select (`0..3`, reg `0xE0`)

---

## `DSTUNE1.MUS` – `DSTUNE8.MUS` — AdLib Music Sequences

### Header (`70` bytes = `0x46`)

| Offset | Type | Field | Notes |
| ---: | --- | --- | --- |
| `0x00` | `uint16_le` | `version` | `1` |
| `0x02` | `uint16_le` | `tune_id` | `0` |
| `0x04` | `char[30]` | `tune_name` | Zero-filled in all 8 files |
| `0x24` | `uint8` | `tick_beat` | `240` (`0xF0` ticks per quarter-note / PPQN) |
| `0x25` | `uint8` | `beat_measure` | `4` (4/4 time) |
| `0x26` | `uint32_le` | `total_ticks` | Exact total tick length (verified 8/8 exact match) |
| `0x2A` | `uint32_le` | `data_size` | Exact event stream length (`filesize - 70` in all 8 files) |
| `0x2E` | `uint32_le` | `nr_command` | Event count metadata |
| `0x3A` | `uint8` | `sound_mode` | `1` = AdLib percussion mode (ch `0..5` melodic, ch `6`=BD, `7`=SD, `8`=TT, `9`=CY, `10`=HH) |
| `0x3B` | `uint8` | `pitch_range` | `1` semitone |
| `0x3C` | `uint16_le` | `basic_tempo` | `120` BPM base tempo |

### Event Stream (`0x46 .. EOF`, verified in `SOUND.EXE:0x158f`)

Starts with an initial delta-time byte, followed by `(event, delay)` pairs supporting MIDI running status:

- **Delays**: `0x00..0xF7` = literal ticks; `0xF8` = `+240` (`0xF0`) overflow ticks (chained if multiple `0xF8` appear, plus following byte).
- **`0x8n note vel`**: Note Off on channel `n`.
- **`0x9n note vel`**: Note On (`vel == 0` acts as Note Off; `vel > 0` updates channel volume if changed and keys on).
- **`0xAn vol`**: **1-byte** AdLib channel volume (`0..127` — *unlike* 2-byte Standard MIDI Poly Aftertouch!). Mapped to MIDI CC#7 in `.mid` export.
- **`0xBn cc val`**: 2-byte Control Change (ignored by `SOUND.EXE`).
- **`0xCn inst`**: 1-byte Timbre/Program Change (index `0..40` into `WESTWOOD.SND`).
- **`0xDn val`**: 1-byte Channel Pressure (ignored).
- **`0xEn lsb msb`**: 2-byte 14-bit Pitch Wheel.
- **`0xF0 0x7F 0x00 <mul_i> <mul_f> 0xF7`**: AdLib tempo change — `BPM = basic_tempo * (mul_i + mul_f / 128)`.
- **`0xFC`**: End of track.

---

## Track Summary (All 8 Tunes Verified)

| File | Size | Ticks (Exact) | Notes | Base / Active BPM | Channels | Character |
| --- | ---: | ---: | ---: | --- | --- | --- |
| `DSTUNE1.MUS` | 11,086 B | 34,320 | 1,135 | 120 → 240 / 137.8 | 0..6, 8..10 | Main / title theme |
| `DSTUNE2.MUS` | 5,563 B | 25,440 | 678 | 120 → 275.6 | 0..10 | Fast action / bass + guitar + piano |
| `DSTUNE3.MUS` | 832 B | 12,720 | 80 | 120 → 240.0 | 0..5, 8 | Brass/horn fanfare |
| `DSTUNE4.MUS` | 4,189 B | 15,920 | 508 | 120 → 270 / 143.4 | 0..2, 7..9 | Piano + percussion |
| `DSTUNE5.MUS` | 7,395 B | 39,840 | 873 | 120 → 275.6 / 227.8 | 0..10 | Orchestral horns/oboe/flute/organ |
| `DSTUNE6.MUS` | 5,965 B | 34,380 | 728 | 120 → 240 / 155.6 | 0..1, 3..5, 7..8, 10 | Bass + oboe/piano |
| `DSTUNE7.MUS` | 4,970 B | 49,740 | 566 | 120 → 131.3 / 129.4 | 0..8 | Bass + piano + echo FX |
| `DSTUNE8.MUS` | 242 B | 2,640 | 12 | 120 → 95.6 | 0..4 | Solemn organ + bell funeral chord |

---

## Extraction & Verification

```bash
python3 tools/extract_audio.py
```

Outputs in `extracted/audio/`:
- `midi/DSTUNE1..8.mid` — Playable Standard MIDI (Format 0, 240 PPQN) with General MIDI patches and GM channel-9 percussion.
- `westwood_snd.json` — All 41 AdLib OPL2 patches with decoded modulator/carrier parameters and raw YM3812 register bytes.
- `tracks/DSTUNE1..8.json` & `manifest.json` — Full sequence headers, tempo maps, durations, and instrument usage.
