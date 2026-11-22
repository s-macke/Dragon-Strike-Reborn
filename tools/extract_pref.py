#!/usr/bin/env python3
"""Extract DragonStrike v1.1 preferences, keybindings, and embedded save slots (data/PREF.DAT).

Layout verified from MAIN.EXE (entry@0x6cd6 loads 0x4C2 = 1,218 bytes into DS:0x21DA..0x269B;
saved via FUN_1000_aad4 -> FUN_1000_d310; save slots read/written by FUN_1000_b394):
  +0x000 (DS:0x21DA,  1 B) : flags_byte (0xFE)
  +0x001 (DS:0x21DB, 12 B) : 6 x uint16_le display/control preferences
  +0x00D (DS:0x21E7, 66 B) : 33 x uint16_le keyboard action bindings
  +0x04F (DS:0x2229, 19 B) : gap / runtime state (15 B uninitialized DOS RAM + 2 x int16 @ +0x5E)
  +0x062 (DS:0x223C, 1120 B): 20 mission groups x 7 save slots x 8 bytes per slot
"""

from __future__ import annotations

import argparse
import json
import struct
from pathlib import Path

EXPECTED_SIZE = 1218  # 0x04C2

# Verified from MAIN.EXE:0xA734..0xAAD2 (32 labeled actions + 1 extra slot)
KEY_ACTION_NAMES = [
    "Fly down & left (Keypad 7)",
    "Fly down (Keypad 8)",
    "Fly down & right (Keypad 9)",
    "Fly left (Keypad 4)",
    "Center Dragon (Keypad 5)",
    "Fly right (Keypad 6)",
    "Fly up & left (Keypad 1)",
    "Fly up (Keypad 2)",
    "Fly up & right (Keypad 3)",
    "Lance down & left (b)",
    "Lance down (n)",
    "Lance down & right (m)",
    "Lance left (g)",
    "Center Lance (h)",
    "Lance right (j)",
    "Lance up & left (t)",
    "Lance up (y)",
    "Lance up & right (u)",
    "Give Rider Ointment (1)",
    "Give Dragon Ointment (2)",
    "Accelerate Dragon (a)",
    "Decelerate Dragon (s)",
    "Fire weapon 1 (Keypad 0)",
    "Fire weapon 2 (Keypad .)",
    "Look forward (F1)",
    "Look left (F2)",
    "Look back (F3)",
    "Look right (F4)",
    "Hyperspeed (F5)",
    "Air brakes (F6)",
    "Preferences Screen (ESC)",
    "Ointment Status (?)",
    "Extra Key Slot #32",
]

INPUT_DEVICES = {0: "Mouse", 1: "Joystick", 2: "Keyboard"}
TERRAIN_DISPLAY_MODES = {0: "Wireframe", 1: "Solid", 2: "Solid + Outline"}
ENEMY_RENDER_MODES = {0: "Polygon (Low)", 1: "Polygon (Med)", 2: "Polygon (High)", 3: "Bitmap (Low)", 4: "Bitmap (High)"}
KNIGHT_ORDERS = {0: "Crown", 1: "Sword", 2: "Rose"}


def parse_pref(raw: bytes) -> dict:
    if len(raw) != EXPECTED_SIZE:
        raise ValueError(f"Expected {EXPECTED_SIZE} bytes, got {len(raw)}")

    flags_byte = raw[0]
    lance_gfx, enemy_mode, hp_bar_mode, terrain_display, input_device, terrain_detail = struct.unpack_from(
        "<6H", raw, 1
    )

    key_codes = list(struct.unpack_from("<33H", raw, 0x00D))
    keybindings = [
        {
            "index": i,
            "ds_offset": f"0x{0x21E7 + i * 2:04x}",
            "action": KEY_ACTION_NAMES[i],
            "code": code,
            "hex": f"0x{code:04x}",
        }
        for i, code in enumerate(key_codes)
    ]

    gap_raw = raw[0x04F:0x05E]
    cal_x, cal_y = struct.unpack_from("<hh", raw, 0x05E)

    save_groups = []
    populated_slots = 0
    for m_idx in range(20):
        base = 0x062 + m_idx * 56
        slots = []
        for s_idx in range(7):
            so = base + s_idx * 8
            slot_bytes = raw[so : so + 8]
            rank, rider_hp, dragon_hp, mount_id, order_id, inv0, inv1, inv2 = slot_bytes
            is_empty = all(b == 0 for b in slot_bytes)
            if not is_empty:
                populated_slots += 1
            slots.append(
                {
                    "slot": s_idx,
                    "file_offset": f"0x{so:03x}",
                    "empty": is_empty,
                    "knight_rank": rank,
                    "rider_hp": rider_hp,
                    "dragon_hp": dragon_hp,
                    "mount_id": mount_id,
                    "knight_order": order_id,
                    "knight_order_name": KNIGHT_ORDERS.get(order_id, f"Order #{order_id}"),
                    "inventory_bytes": [inv0, inv1, inv2],
                    "raw_hex": slot_bytes.hex(),
                }
            )
        save_groups.append(
            {
                "group_index": m_idx,
                "file_offset": f"0x{base:03x}",
                "ds_offset": f"0x{0x21DA + base:04x}",
                "populated_count": sum(1 for s in slots if not s["empty"]),
                "slots": slots,
            }
        )

    return {
        "source": "data/PREF.DAT",
        "size_bytes": len(raw),
        "ds_load_address": "0x21DA",
        "flags_byte": flags_byte,
        "preferences": {
            "lance_graphic": lance_gfx,
            "enemy_render_mode": enemy_mode,
            "enemy_render_label": ENEMY_RENDER_MODES.get(enemy_mode, f"Mode {enemy_mode}"),
            "status_bar_graphic": hp_bar_mode,
            "terrain_display_mode": terrain_display,
            "terrain_display_label": TERRAIN_DISPLAY_MODES.get(terrain_display, f"Mode {terrain_display}"),
            "input_device": input_device,
            "input_device_label": INPUT_DEVICES.get(input_device, f"Device {input_device}"),
            "terrain_detail_level": terrain_detail,
        },
        "keybindings": keybindings,
        "gap_bytes_0x4f_0x5d_hex": gap_raw.hex(),
        "runtime_words_0x5e_0x61": {"ds_2238": cal_x, "ds_223a": cal_y},
        "save_slot_groups_count": len(save_groups),
        "populated_save_slots": populated_slots,
        "save_groups": save_groups,
    }


def rebuild_pref(parsed: dict) -> bytes:
    """Round-trip serializer to verify 100% lossless parsing."""
    p = parsed["preferences"]
    out = bytearray()
    out.append(parsed["flags_byte"])
    out.extend(
        struct.pack(
            "<6H",
            p["lance_graphic"],
            p["enemy_render_mode"],
            p["status_bar_graphic"],
            p["terrain_display_mode"],
            p["input_device"],
            p["terrain_detail_level"],
        )
    )
    for kb in parsed["keybindings"]:
        out.extend(struct.pack("<H", kb["code"]))
    out.extend(bytes.fromhex(parsed["gap_bytes_0x4f_0x5d_hex"]))
    rw = parsed["runtime_words_0x5e_0x61"]
    out.extend(struct.pack("<hh", rw["ds_2238"], rw["ds_223a"]))
    for grp in parsed["save_groups"]:
        for slot in grp["slots"]:
            out.extend(
                bytes(
                    [
                        slot["knight_rank"],
                        slot["rider_hp"],
                        slot["dragon_hp"],
                        slot["mount_id"],
                        slot["knight_order"],
                        slot["inventory_bytes"][0],
                        slot["inventory_bytes"][1],
                        slot["inventory_bytes"][2],
                    ]
                )
            )
    return bytes(out)


def write_summary(parsed: dict, out_path: Path) -> None:
    p = parsed["preferences"]
    lines = [
        "# DragonStrike v1.1 — PREF.DAT Summary (1,218 bytes)\n",
        "## Graphics & Input Preferences",
        f"- Flags byte (DS:0x21DA) : 0x{parsed['flags_byte']:02X}",
        f"- Lance Graphic          : {p['lance_graphic']} (0=Lance, 1=Crosshair)",
        f"- Enemy Render Mode      : {p['enemy_render_mode']} ({p['enemy_render_label']})",
        f"- Status Display         : {p['status_bar_graphic']} (0=Numeric, 1=Graphic Bar)",
        f"- Terrain Display        : {p['terrain_display_mode']} ({p['terrain_display_label']})",
        f"- Input Device           : {p['input_device']} ({p['input_device_label']})",
        f"- Terrain Detail Level   : {p['terrain_detail_level']} (1..4)",
        "",
        "## Keybindings (33 entries, DS:0x21E7..0x2228)",
    ]
    for kb in parsed["keybindings"]:
        lines.append(f"  [{kb['index']:2d}] {kb['hex']}  {kb['action']}")
    lines.append("")
    lines.append(f"## Embedded Save Slots ({parsed['populated_save_slots']} populated across 20 mission groups x 7 slots)")
    for grp in parsed["save_groups"]:
        active = [s for s in grp["slots"] if not s["empty"]]
        if not active:
            continue
        lines.append(f"  Group {grp['group_index']:2d} (offset {grp['file_offset']}):")
        for s in active:
            inv = [f"0x{b:02x}" for b in s["inventory_bytes"]]
            lines.append(
                f"    slot[{s['slot']}]: rank={s['knight_rank']:2d} riderHP={s['rider_hp']:3d} "
                f"dragonHP={s['dragon_hp']:3d} mount={s['mount_id']} order={s['knight_order_name']:<6s} "
                f"inv={inv}"
            )
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract DragonStrike v1.1 PREF.DAT.")
    parser.add_argument("--input", type=Path, default=Path("data/PREF.DAT"), help="Path to PREF.DAT")
    parser.add_argument("--output", type=Path, default=Path("extracted/config"), help="Output directory")
    args = parser.parse_args()

    raw = args.input.read_bytes()
    parsed = parse_pref(raw)
    rebuilt = rebuild_pref(parsed)
    if rebuilt != raw:
        raise AssertionError(f"Round-trip mismatch: {len(rebuilt)} vs {len(raw)}")

    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "pref_dat.json").write_text(json.dumps(parsed, indent=2) + "\n", encoding="utf-8")
    write_summary(parsed, args.output / "pref_dat_summary.txt")

    print(
        f"Extracted PREF.DAT ({len(raw)} B, round-trip PASS, "
        f"{parsed['populated_save_slots']} populated save slots) -> {args.output}"
    )


if __name__ == "__main__":
    main()
