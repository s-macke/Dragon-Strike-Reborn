#!/usr/bin/env python3
"""Extract DragonStrike v1.1 AdLib audio assets (data/WESTWOOD.SND and data/DSTUNE1..8.MUS).

Formats verified from SOUND.EXE (snd_dsf0_slot01 @ 0x1410, FUN_1000_14ed, FUN_1000_158f):
  - WESTWOOD.SND (2,671 B): Standard AdLib .SND instrument bank:
      uint16 version (1), uint16 count (41), uint16 data_offset (375)
      count * 9-byte null-padded ASCII names
      count * 56-byte OPL2 timbre records (28 x int16_le: mod[13], car[13], mod_wave, car_wave)
  - DSTUNE1..8.MUS: Standard AdLib .MUS sequence format:
      70-byte header (tick_beat=240, beat_measure=4, total_ticks, data_size, nr_command,
                      sound_mode=1 percussion, pitch_range=1, basic_tempo=120)
      Event stream starting at byte 70 (initial delay byte, then (event, delay) pairs):
        0x8n note vel   : Note Off
        0x9n note vel   : Note On (vel=0 -> Note Off)
        0xAn vol        : AdLib channel volume (1 byte -> mapped to MIDI CC#7)
        0xBn cc val     : Control Change (2 bytes)
        0xCn inst       : Program Change (index into WESTWOOD.SND)
        0xDn val        : Channel Pressure (1 byte)
        0xEn lsb msb    : Pitch Bend (2 bytes)
        0xF0 7F 00 mi mf F7 : AdLib tempo change (BPM = basic_tempo * (mi + mf / 128))
        0xF8            : Delay overflow (+240 ticks)
        0xFC            : End of track

Outputs in extracted/audio/:
  - westwood_snd.json           : All 41 AdLib OPL2 patches (structured fields + OPL2 register values)
  - midi/DSTUNE1..8.mid         : Standard MIDI (Format 0, 240 PPQN) with GM patches & GM drums
  - tracks/DSTUNE1..8.json      : Full parsed headers, tempo maps, channel instruments & stats
  - manifest.json               : Audio overview across all 8 tunes and 41 instruments
"""

from __future__ import annotations

import argparse
import json
import struct
from pathlib import Path

OPL2_OP_FIELDS = [
    "ksl", "multi", "fb", "ar", "sl", "eg", "dr", "rr", "tl", "am", "vib", "ksr", "fm"
]

# Best-effort General MIDI program (0..127) mapping for WESTWOOD.SND instruments (melodic playback)
GM_PROGRAM_MAP: dict[str, int] = {
    "piano1": 0,      # Acoustic Grand Piano
    "piano1b": 1,     # Bright Acoustic Piano
    "psmbass": 33,    # Electric Bass (finger)
    "psmqbass": 34,   # Electric Bass (pick)
    "psmqbas2": 36,   # Slap Bass 1
    "psmbasse": 38,   # Synth Bass 1
    "belshort": 14,   # Tubular Bells
    "bellong": 14,    # Tubular Bells
    "guitar1": 24,    # Acoustic Guitar (nylon)
    "jazzguit": 26,   # Electric Guitar (jazz)
    "elguit2": 29,    # Overdriven Guitar
    "syn3": 81,       # Lead 2 (sawtooth)
    "syn9": 89,       # Pad 2 (warm)
    "horn1": 60,      # French Horn
    "horn2": 60,      # French Horn
    "horn2a": 61,     # Brass Section
    "horn3": 56,      # Trumpet
    "frhorn1": 60,    # French Horn
    "fstrp1": 48,     # String Ensemble 1
    "oboe1": 68,      # Oboe
    "oboe1b": 68,     # Oboe
    "oboe2a": 69,     # English Horn
    "organ1": 19,     # Church Organ
    "organ3": 19,     # Church Organ
    "organ3a": 20,    # Reed Organ
    "flute": 73,      # Flute
    "xylo1": 13,      # Xylophone
    "xylo2": 13,      # Xylophone
    "sfxecho2": 98,   # FX 3 (crystal)
    "sfxecho3": 99,   # FX 4 (atmosphere)
    "synsnr1": 118,   # Synth Drum
    "synsnr2": 118,   # Synth Drum
    "bdrum1": 116,    # Taiko Drum
    "bdrum3": 116,    # Taiko Drum
    "bdrum4": 116,    # Taiko Drum
    "snare1": 118,    # Synth Drum
    "tom1": 117,      # Melodic Tom
    "tom3": 117,      # Melodic Tom
    "cymbal1": 119,   # Reverse Cymbal
    "hihat1": 118,    # Synth Drum
    "hihat2": 118,    # Synth Drum
}

# AdLib percussion mode channels 6..10 -> General MIDI Drum Channel (ch 9) note numbers
ADLIB_PERC_GM_NOTE = {
    6: 36,  # Bass Drum 1
    7: 38,  # Acoustic Snare
    8: 45,  # Low Tom
    9: 49,  # Crash Cymbal 1
    10: 42, # Closed Hi-Hat
}


def encode_vlq(val: int) -> bytes:
    """Encode non-negative integer as MIDI Variable-Length Quantity."""
    buf = [val & 0x7F]
    val >>= 7
    while val:
        buf.append((val & 0x7F) | 0x80)
        val >>= 7
    return bytes(reversed(buf))


def op_to_opl2_regs(op: dict[str, int], is_mod: bool) -> dict[str, str]:
    """Compute OPL2 hardware register bytes (0x20, 0x40, 0x60, 0x80, 0xE0, plus 0xC0 for mod)."""
    r20 = ((op["am"] & 1) << 7) | ((op["vib"] & 1) << 6) | ((op["eg"] & 1) << 5) | ((op["ksr"] & 1) << 4) | (op["multi"] & 0x0F)
    r40 = ((op["ksl"] & 3) << 6) | (op["tl"] & 0x3F)
    r60 = ((op["ar"] & 0x0F) << 4) | (op["dr"] & 0x0F)
    r80 = ((op["sl"] & 0x0F) << 4) | (op["rr"] & 0x0F)
    regs = {
        "0x20_am_vib_eg_ksr_mult": f"0x{r20:02x}",
        "0x40_ksl_tl": f"0x{r40:02x}",
        "0x60_ar_dr": f"0x{r60:02x}",
        "0x80_sl_rr": f"0x{r80:02x}",
    }
    if is_mod:
        rc0 = ((op["fb"] & 7) << 1) | (0 if (op["fm"] & 1) else 1)  # AdLib fm=1 -> additive=0 (FM), fm=0 -> additive=1
        regs["0xC0_fb_cnt"] = f"0x{rc0:02x}"
    return regs


def parse_westwood_snd(snd_path: Path) -> dict:
    raw = snd_path.read_bytes()
    version, count, data_off = struct.unpack_from("<3H", raw, 0)
    expected_off = 6 + count * 9
    expected_size = data_off + count * 56
    if data_off != expected_off or len(raw) != expected_size:
        raise ValueError(f"Unexpected WESTWOOD.SND layout: data_off={data_off} (exp {expected_off}), size={len(raw)} (exp {expected_size})")

    instruments = []
    for i in range(count):
        name = raw[6 + i * 9 : 6 + (i + 1) * 9].split(b"\x00", 1)[0].decode("ascii")
        vals = struct.unpack_from("<28h", raw, data_off + i * 56)
        mod = {k: vals[j] for j, k in enumerate(OPL2_OP_FIELDS)}
        car = {k: vals[13 + j] for j, k in enumerate(OPL2_OP_FIELDS)}
        mod_wave, car_wave = vals[26], vals[27]
        instruments.append(
            {
                "index": i,
                "name": name,
                "gm_program_suggestion": GM_PROGRAM_MAP.get(name, 0),
                "modulator": mod,
                "carrier": car,
                "mod_waveform": mod_wave,
                "car_waveform": car_wave,
                "opl2_regs": {
                    "modulator": op_to_opl2_regs(mod, is_mod=True),
                    "carrier": op_to_opl2_regs(car, is_mod=False),
                    "0xE0_mod_wave": f"0x{mod_wave & 3:02x}",
                    "0xE0_car_wave": f"0x{car_wave & 3:02x}",
                },
                "raw_words": list(vals),
            }
        )

    return {
        "source": str(snd_path),
        "format": "AdLib .SND Sound Bank",
        "version": version,
        "instrument_count": count,
        "data_offset": data_off,
        "size_bytes": len(raw),
        "instruments": instruments,
    }


def parse_mus_and_export_midi(mus_path: Path, inst_names: list[str], out_mid: Path) -> dict:
    d = mus_path.read_bytes()
    version, tune_id = struct.unpack_from("<HH", d, 0)
    tune_name = d[4:34].split(b"\x00", 1)[0].decode("ascii", errors="replace")
    tick_beat = d[36]
    beat_meas = d[37]
    total_ticks = struct.unpack_from("<I", d, 38)[0]
    data_size = struct.unpack_from("<I", d, 42)[0]
    nr_command = struct.unpack_from("<I", d, 46)[0]
    sound_mode = d[58]
    pitch_range = d[59]
    basic_tempo = struct.unpack_from("<H", d, 60)[0]

    if 70 + data_size != len(d):
        raise ValueError(f"{mus_path.name}: 70 + data_size ({70 + data_size}) != file size ({len(d)})")

    pos = 70
    end = 70 + data_size
    running = 0
    abs_tick = 0
    ev_count = 0
    note_on_count = 0
    tempo_changes: list[dict] = []
    ch_instruments: dict[int, list[str]] = {}

    # MIDI Format 0 track bytes
    trk = bytearray()
    # Set initial tempo meta event (FF 51 03 tt tt tt)
    init_us = max(1, int(round(60_000_000 / basic_tempo)))
    trk.extend(b"\x00\xff\x51\x03" + init_us.to_bytes(3, "big"))
    # Set track name
    tname_b = mus_path.stem.encode("ascii")
    trk.extend(b"\x00\xff\x03" + encode_vlq(len(tname_b)) + tname_b)

    pending_dt = 0
    active_notes: dict[int, set[int]] = {}
    cur_bpm = float(basic_tempo)
    duration_sec = 0.0

    def emit_midi(msg: bytes) -> None:
        nonlocal pending_dt
        trk.extend(encode_vlq(pending_dt))
        trk.extend(msg)
        pending_dt = 0

    def read_delay() -> int:
        nonlocal pos
        dt = 0
        while pos < end:
            b = d[pos]
            pos += 1
            if b == 0xF8:
                dt += 240
            else:
                dt += b
                break
        return dt

    def advance(dt: int) -> None:
        nonlocal abs_tick, pending_dt, duration_sec
        abs_tick += dt
        pending_dt += dt
        duration_sec += (dt / tick_beat) * (60.0 / cur_bpm)

    advance(read_delay())
    while pos < end:
        b = d[pos]
        if b == 0xFC:
            pos += 1
            break
        elif b == 0xF8:
            pos += 1
            advance(240)
            continue
        elif b == 0xF0:
            if d[pos + 1] == 0x7F and d[pos + 2] == 0x00:
                mul_i, mul_f = d[pos + 3], d[pos + 4]
                bpm = basic_tempo * mul_i + (basic_tempo * mul_f) / 128.0
                if bpm > 0:
                    cur_bpm = bpm
                    us_per_q = max(1, int(round(60_000_000 / bpm)))
                    emit_midi(b"\xff\x51\x03" + us_per_q.to_bytes(3, "big"))
                    tempo_changes.append({"tick": abs_tick, "bpm": round(bpm, 3)})
                pos += 6
            else:
                pos += 1
                while pos < end and d[pos] != 0xF7:
                    pos += 1
                pos += 1
            ev_count += 1
        else:
            if b >= 0x80:
                running = b
                pos += 1
            cmd = running & 0xF0
            ch = running & 0x0F
            is_perc = (sound_mode == 1) and (6 <= ch <= 10)
            midi_ch = 9 if is_perc else ch

            if cmd == 0x90:
                note, vel = d[pos], d[pos + 1]
                pos += 2
                m_note = ADLIB_PERC_GM_NOTE[ch] if is_perc else (note & 0x7F)
                if vel == 0:
                    emit_midi(bytes([0x80 | midi_ch, m_note, 0]))
                    active_notes.setdefault(ch, set()).discard(m_note)
                else:
                    emit_midi(bytes([0x90 | midi_ch, m_note, vel & 0x7F]))
                    active_notes.setdefault(ch, set()).add(m_note)
                    note_on_count += 1
            elif cmd == 0x80:
                note, vel = d[pos], d[pos + 1]
                pos += 2
                m_note = ADLIB_PERC_GM_NOTE[ch] if is_perc else (note & 0x7F)
                emit_midi(bytes([0x80 | midi_ch, m_note, vel & 0x7F]))
                active_notes.setdefault(ch, set()).discard(m_note)
            elif cmd == 0xA0:
                vol = d[pos] & 0x7F
                pos += 1
                # AdLib .MUS 0xAn is 1-byte channel volume -> MIDI CC#7 (Channel Volume)
                if not is_perc:
                    emit_midi(bytes([0xB0 | midi_ch, 7, vol]))
            elif cmd == 0xB0:
                cc, val = d[pos] & 0x7F, d[pos + 1] & 0x7F
                pos += 2
                emit_midi(bytes([0xB0 | midi_ch, cc, val]))
            elif cmd == 0xC0:
                prog = d[pos]
                pos += 1
                iname = inst_names[prog] if prog < len(inst_names) else f"inst_{prog}"
                lst = ch_instruments.setdefault(ch, [])
                if iname not in lst:
                    lst.append(iname)
                if not is_perc:
                    gm_prog = GM_PROGRAM_MAP.get(iname, 0)
                    emit_midi(bytes([0xC0 | midi_ch, gm_prog & 0x7F]))
            elif cmd == 0xD0:
                val = d[pos] & 0x7F
                pos += 1
                emit_midi(bytes([0xD0 | midi_ch, val]))
            elif cmd == 0xE0:
                lsb, msb = d[pos] & 0x7F, d[pos + 1] & 0x7F
                pos += 2
                if not is_perc:
                    emit_midi(bytes([0xE0 | midi_ch, lsb, msb]))
            else:
                raise ValueError(f"{mus_path.name}: unexpected status 0x{running:02x} at offset {pos}")
            ev_count += 1

        if pos < end:
            advance(read_delay())

    # End of Track meta event
    emit_midi(b"\xff\x2f\x00")

    # Assemble SMF Format 0
    mthd = b"MThd" + struct.pack(">IHHH", 6, 0, 1, tick_beat)
    mtrk = b"MTrk" + struct.pack(">I", len(trk)) + bytes(trk)
    out_mid.write_bytes(mthd + mtrk)

    return {
        "file": mus_path.name,
        "output_midi": out_mid.name,
        "size_bytes": len(d),
        "bytes_consumed": pos,
        "version": version,
        "tune_id": tune_id,
        "tune_name": tune_name,
        "tick_beat": tick_beat,
        "beat_measure": beat_meas,
        "sound_mode": sound_mode,
        "sound_mode_label": "Percussion (6 melodic + 5 drums)" if sound_mode == 1 else "Melodic (9 voices)",
        "pitch_range": pitch_range,
        "basic_tempo_bpm": basic_tempo,
        "total_ticks_header": total_ticks,
        "total_ticks_parsed": abs_tick,
        "duration_seconds": round(duration_sec, 2),
        "events_header": nr_command,
        "events_parsed": ev_count,
        "note_on_count": note_on_count,
        "tempo_changes": tempo_changes,
        "channel_instruments": {str(k): v for k, v in sorted(ch_instruments.items())},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract DragonStrike v1.1 WESTWOOD.SND and DSTUNE*.MUS audio.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"), help="Original data/ directory")
    parser.add_argument("--output", type=Path, default=Path("extracted/audio"), help="Output directory")
    args = parser.parse_args()

    midi_dir = args.output / "midi"
    tracks_dir = args.output / "tracks"
    midi_dir.mkdir(parents=True, exist_ok=True)
    tracks_dir.mkdir(parents=True, exist_ok=True)

    snd_data = parse_westwood_snd(args.data_dir / "WESTWOOD.SND")
    (args.output / "westwood_snd.json").write_text(json.dumps(snd_data, indent=2) + "\n", encoding="utf-8")
    inst_names = [ins["name"] for ins in snd_data["instruments"]]

    tracks = []
    for mus_path in sorted(args.data_dir.glob("DSTUNE*.MUS")):
        meta = parse_mus_and_export_midi(mus_path, inst_names, midi_dir / f"{mus_path.stem}.mid")
        (tracks_dir / f"{mus_path.stem}.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
        tracks.append(meta)

    (args.output / "manifest.json").write_text(
        json.dumps(
            {
                "sound_bank": "WESTWOOD.SND",
                "instrument_count": snd_data["instrument_count"],
                "track_count": len(tracks),
                "tracks": tracks,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    print(
        f"Extracted {snd_data['instrument_count']} OPL2 instruments from WESTWOOD.SND and "
        f"{len(tracks)} MIDI tracks from DSTUNE1..8.MUS -> {args.output}"
    )


if __name__ == "__main__":
    main()
