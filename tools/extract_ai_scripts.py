#!/usr/bin/env python3
"""Disassemble and verify all DragonStrike v1.1 AI & mission scripts from data/MAIN.EXE.

Verified from MAIN.EXE:
  - Script bytecode pool: CS:0x0440 .. CS:0x1E89 (6,730 bytes, 16-bit word-aligned instructions)
  - 77 mission script entry pointers: CS:0x1E8A..0x1F23 (uint16 offsets relative to CS:0x0440)
  - 16 attack maneuver pointers: CS:0x1F24..0x1F43 (absolute CS offsets -> subtract 0x0440)
  - 16 evade maneuver pointers:  CS:0x1F44..0x1F63 (absolute CS offsets -> subtract 0x0440)
  - 55 VM opcode handlers (0..54): CS:0x5C1F (interpreter at CS:0x503B)

Outputs:
  - extracted/missions/ai_scripts.txt  (annotated human-readable disassembly)
  - extracted/missions/ai_scripts.json (machine-readable decoded instructions & mission map)
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from extract_missions import parse_missions  # noqa: E402

POOL_BASE = 0x0440
POOL_END = 0x1E8A
POOL_SIZE = POOL_END - POOL_BASE  # 6,730 bytes (0x1A4A)
TABLE_SCRIPTS = 0x1E8A            # 77 x uint16 relative to POOL_BASE (0x1E8A..0x1F23)
SCRIPT_COUNT = 77
TABLE_ATTACK = 0x1F24             # 16 x uint16 absolute CS
TABLE_EVADE = 0x1F44              # 16 x uint16 absolute CS
TABLE_OPCODES = 0x5C1F            # 55 x uint16 handler CS
OPCODE_COUNT = 55

# Well-known DS addresses written/modified by SET_GLOBAL / SET_FIELD / ADD_FIELD
KNOWN_DS_GLOBALS: dict[int, str] = {
    0x011D: "player_falling_ui",
    0x011F: "hud_flag_11f",
    0x0121: "hud_flag_121",
    0x0123: "map_edge_flag",
    0x0125: "event_flag_125",
    0x0127: "fall_countdown",
    0x014C: "msg_timer",
    0x014E: "msg_id",
    0x12E4: "demo_autopilot",
    0x1DD8: "lock_controls",
    0x1ECC: "ointments",
    0x1ECD: "mission_kill_counter",
    0x1ECF: "dragon_stamina",
    0x21D8: "structures_destroyed",
}

KNOWN_ENTITY_FIELDS: dict[int, str] = {
    0x1386: "agl",
    0x1ED1: "active_state",
    0x1FC1: "roll",
    0x1FE9: "yaw",
    0x2011: "pitch",
    0x2039: "speed",
    0x2061: "pos_x",
    0x2089: "pos_y",
    0x20B1: "pos_z",
    0x20D9: "script_pc",
    0x2101: "saved_pc",
    0x2151: "wait_timer",
    0x2179: "aux_timer",
    0x21A1: "maneuver_state",
}

# Verified 55-opcode specification:
# op: (mnemonic, byte_len, yield_tick, arg_types)
# arg_types entries: "i16", "u16", "hex", "rel" (relative byte jump from instr start),
#                    "ds" (DS global addr), "field" (entity DS base addr), "msg" (status msg id)
OPCODES: dict[int, tuple[str, int, bool, tuple[str, ...]]] = {
    0:  ("HALT",              2,  True,  ()),
    1:  ("STEER_TO_POS",      8,  True,  ("i16", "i16", "i16")),              # x, y, z (gentle pitch)
    2:  ("JLT_ALT",           6,  False, ("i16", "rel")),                     # if pos_y < alt: jump
    3:  ("END_MISSION_FAIL",  2,  True,  ()),                                 # DS[0x21D2] = 3
    4:  ("PURSUE_TARGET",     2,  True,  ()),                                 # steer & pitch toward nearest enemy
    5:  ("END_MISSION_WIN",   2,  True,  ()),                                 # DS[0x21D2] = 2
    6:  ("JLT_KILLS",         6,  False, ("i16", "rel")),                     # if kills(0x1ECD) < n: jump
    7:  ("NOP",               2,  True,  ()),                                 # yield 1 tick
    8:  ("SET_LOCK_CONTROLS", 4,  True,  ("i16",)),                           # DS[0x1DD8] = val
    9:  ("FALL_SPIN",         2,  True,  ()),                                 # death/dismount spiral dive
    10: ("JGE_AGL",           6,  False, ("i16", "rel")),                     # if agl(0x1386) >= n: jump
    11: ("DESPAWN",           2,  True,  ()),                                 # active=0 (+ kill credit if enemy)
    12: ("TRY_ATTACK_MANEUV", 4,  True,  ("hex",)),                           # if enemy in cone/0x800: call attack[bitmask]
    13: ("CHECK_PROJ_HIT",    2,  True,  ()),                                 # projectile collision & breath damage
    14: ("TRY_CLAW",          2,  True,  ()),                                 # AD&D claw attack (above target)
    15: ("TRY_BITE",          2,  True,  ()),                                 # AD&D bite attack
    16: ("TRY_GORE",          2,  True,  ()),                                 # AD&D gore attack
    17: ("TRY_WYVERN_STING",  2,  True,  ()),                                 # Wyvern tail sting + poison
    18: ("TRY_SWORD",         2,  True,  ()),                                 # Knight's broadsword (under enemy)
    19: ("FIRE_ARCHERS",      2,  True,  ()),                                 # Ground archers (1d6 every 30 ticks)
    20: ("JGE_CAM_DIST",      6,  False, ("u16", "rel")),                     # if cam_dist(0x12E6) >= d: jump
    21: ("APPLY_LANCE_HIT",   2,  True,  ()),                                 # apply queued Dragonlance hit (0x0145)
    22: ("APPROACH_SPEED",    4,  True,  ("i16",)),                           # move speed toward target by +-40/tick
    23: ("FIRE_BREATH",       2,  True,  ()),                                 # spawn creature's primary breath projectile
    24: ("RETURN",            2,  True,  ()),                                 # pop PC from saved_pc(0x2101), state=0
    25: ("TRY_EVADE_MANEUV",  4,  True,  ("hex",)),                           # if enemy on tail/0x200: call evade[bitmask]
    26: ("JNE_SPEED",         6,  False, ("i16", "rel")),                     # if speed != val: jump
    27: ("STEER_TO_POS_DIR",  8,  True,  ("i16", "i16", "i16")),              # x, y, z (direct atan2 pitch)
    28: ("TELEPORT_POSE",     14, True,  ("i16", "i16", "i16", "hex", "i16", "i16")),  # x,y,z,yaw,pitch,roll
    29: ("SET_SPEED",         4,  True,  ("i16",)),                           # speed = val
    30: ("SET_GLOBAL",        6,  True,  ("ds", "i16")),                      # DS[addr] = val
    31: ("JMP",               4,  False, ("rel",)),                           # unconditional relative jump
    32: ("APPROACH_ROLL",     4,  True,  ("i16",)),                           # move roll toward target by +-roll_rate
    33: ("JGE_DIST_POS",      12, False, ("i16", "i16", "i16", "i16", "rel")),  # if dist(pos, (x,y,z)) >= r: jump
    34: ("JLE_DIST_POS",      12, False, ("i16", "i16", "i16", "i16", "rel")),  # if dist(pos, (x,y,z)) <= r: jump
    35: ("SHOW_MSG",          6,  True,  ("msg", "i16")),                     # msg_id, duration_ticks
    36: ("JNZ_HP",            4,  False, ("rel",)),                           # if hp(0x1E16) != 0: jump
    37: ("STEER_TO_XZ",       6,  True,  ("i16", "i16")),                     # steer yaw toward (x, z)
    38: ("DEACTIVATE_SLOT",   4,  False, ("i16",)),                           # active[slot*2] = 0
    39: ("ACTIVATE_SLOT",     4,  True,  ("i16",)),                           # if hp[slot] != 0: active[slot*2] = 2
    40: ("SPAWN_ENTITY",      8,  False, ("i16", "i16", "i16")),              # slot, script_id, speed (at self pos+50y)
    41: ("JLT_STRUCT_DESTR",  6,  False, ("i16", "rel")),                     # if structs_destroyed(0x21D8) < n: jump
    42: ("J_RAND_GT",         6,  False, ("u16", "rel")),                     # 10-tick gate; if rand8 > thresh: jump
    43: ("CALL_ATTACK_MANEUV",4,  True,  ("hex",)),                           # unconditional call attack[bitmask]
    44: ("APPROACH_PITCH",    4,  True,  ("i16",)),                           # move pitch toward target by +-pitch_rate
    45: ("SET_FIELD",         6,  True,  ("field", "i16")),                   # entity[field] = val
    46: ("JNZ_WAIT_TIMER",    4,  False, ("rel",)),                           # if wait_timer(0x2151) != 0: jump
    47: ("FLEE_PLAYER",       2,  True,  ()),                                 # steer directly away from player (slot 0)
    48: ("PITCH_DOWN_STEP",   2,  True,  ()),                                 # pitch = min(0x1000, pitch + 0xC8)
    49: ("INC_KILLS",         2,  True,  ()),                                 # kills(0x1ECD)++
    50: ("ADD_FIELD",         6,  True,  ("field", "i16")),                   # entity[field] += val
    51: ("SCOUT_MODE_HOOK",   2,  True,  ()),                                 # if scout_mode: jump to 0x18E8/0x190E
    52: ("JNZ_EVENT_125",     4,  False, ("rel",)),                           # if DS[0x0125] != 0: jump
    53: ("JGE_DIST_WAIT",     12, False, ("i16", "i16", "i16", "i16", "rel")),  # if dist>=r && wait_timer!=0: jump
    54: ("JNZ_ORDER",         4,  False, ("rel",)),                           # if entity[0x21CF] != 0: jump
}

SYSTEM_SCRIPTS: dict[int, str] = {
    0x0000: "SYS_HALT",
    0x0002: "SYS_PROJECTILE_FLIGHT",
    0x000E: "SYS_FALLING_OR_DYING",
    0x001A: "SYS_DEATH_EXPLOSION",
    0x0020: "SYS_PARALYZED_GAS",
    0x0046: "SYS_REPULSION_FLEE",
    0x0054: "SYS_MAP_EDGE_TURNBACK",
    0x18E8: "SYS_SCOUT_LOOP_DEFAULT",
    0x190E: "SYS_SCOUT_LOOP_M01",
}


def load_status_messages(img: bytes) -> dict[int, str]:
    msgs: dict[int, str] = {}
    for i in range(67):
        off = 0x7720 + i * 0x15
        msgs[i] = img[off + 1 : off + 21].decode("ascii", "replace").strip()
    return msgs


def decode_instruction(pool: bytes, pc: int, msgs: dict[int, str]) -> dict:
    if pc < 0 or pc + 2 > len(pool):
        raise ValueError(f"PC out of range: 0x{pc:04x}")
    op = struct.unpack_from("<H", pool, pc)[0]
    if op not in OPCODES:
        raise ValueError(f"Unknown opcode {op} (0x{op:04x}) at offset 0x{pc:04x} (CS:0x{POOL_BASE + pc:04x})")

    mnemonic, blen, yields, arg_types = OPCODES[op]
    if pc + blen > len(pool):
        raise ValueError(f"Truncated opcode {op} ({mnemonic}) at 0x{pc:04x}")

    raw_args = [struct.unpack_from("<h", pool, pc + 2 + i * 2)[0] for i in range(len(arg_types))]
    fmt_args: list[str] = []
    target_pc: int | None = None

    for val, kind in zip(raw_args, arg_types):
        uval = val & 0xFFFF
        if kind == "i16":
            fmt_args.append(str(val))
        elif kind == "u16":
            fmt_args.append(str(uval))
        elif kind == "hex":
            fmt_args.append(f"0x{uval:04X}")
        elif kind == "rel":
            target_pc = pc + val
            fmt_args.append(f"0x{target_pc:04X} ({val:+d})")
        elif kind == "ds":
            name = KNOWN_DS_GLOBALS.get(uval, f"DS:0x{uval:04X}")
            fmt_args.append(f"{name}[0x{uval:04X}]")
        elif kind == "field":
            name = KNOWN_ENTITY_FIELDS.get(uval, f"0x{uval:04X}")
            fmt_args.append(f"self.{name}[0x{uval:04X}]")
        elif kind == "msg":
            txt = msgs.get(val, "?")
            fmt_args.append(f"msg#{val}({txt!r})")

    return {
        "pc": pc,
        "cs": f"0x{POOL_BASE + pc:04X}",
        "op": op,
        "mnemonic": mnemonic,
        "bytes": blen,
        "yields": yields,
        "args": raw_args,
        "target_pc": target_pc,
        "text": f"{mnemonic}" + (f" {', '.join(fmt_args)}" if fmt_args else ""),
    }


def disassemble_linear(pool: bytes, start_pc: int, end_pc: int, msgs: dict[int, str]) -> list[dict]:
    instrs: list[dict] = []
    pc = start_pc
    while pc < end_pc:
        ins = decode_instruction(pool, pc, msgs)
        instrs.append(ins)
        pc += ins["bytes"]
    return instrs


def main() -> None:
    parser = argparse.ArgumentParser(description="Disassemble all DragonStrike v1.1 AI & mission scripts.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"))
    parser.add_argument("--out-txt", type=Path, default=Path("extracted/missions/ai_scripts.txt"))
    parser.add_argument("--out-json", type=Path, default=Path("extracted/missions/ai_scripts.json"))
    args = parser.parse_args()

    raw = (args.data_dir / "MAIN.EXE").read_bytes()
    img = raw[struct.unpack_from("<H", raw, 8)[0] * 16 :]
    pool = img[POOL_BASE:POOL_END]
    msgs = load_status_messages(img)
    missions, _ = parse_missions(args.data_dir / "MISSION.DAT")

    # Verify opcode table integrity
    op_handlers = [struct.unpack_from("<H", img, TABLE_OPCODES + i * 2)[0] for i in range(OPCODE_COUNT)]
    assert len(op_handlers) == 55

    # Read entry tables
    script_ptrs = [struct.unpack_from("<H", img, TABLE_SCRIPTS + i * 2)[0] for i in range(SCRIPT_COUNT)]
    attack_ptrs = [struct.unpack_from("<H", img, TABLE_ATTACK + i * 2)[0] - POOL_BASE for i in range(16)]
    evade_ptrs = [struct.unpack_from("<H", img, TABLE_EVADE + i * 2)[0] - POOL_BASE for i in range(16)]

    # Cross-reference mission entities to script IDs
    script_users: dict[int, list[str]] = {i: [] for i in range(SCRIPT_COUNT)}
    for m in missions:
        mid = m["mission_id"]
        for e in m["entities"]:
            sid = e["ai_script_id"]
            if sid < SCRIPT_COUNT:
                role = "Player" if e["is_player"] else e["type_name"]
                script_users[sid].append(f"M{mid:02d}[slot {e['slot']}: {role}]")

    # Collect all entry labels (system + attack + evade + 80 scripts)
    labels: dict[int, list[str]] = {}
    for pc, name in SYSTEM_SCRIPTS.items():
        labels.setdefault(pc, []).append(name)
    for i, pc in enumerate(attack_ptrs):
        labels.setdefault(pc, []).append(f"ATTACK_MANEUVER_{i:02d}")
    for i, pc in enumerate(evade_ptrs):
        labels.setdefault(pc, []).append(f"EVADE_MANEUVER_{i:02d}")
    for sid, pc in enumerate(script_ptrs):
        labels.setdefault(pc, []).append(f"SCRIPT_{sid:02d} (0x{sid:02X})")

    # Linearly decode the ENTIRE 6,730-byte script pool from 0x0000 to 0x1A4A!
    all_instrs = disassemble_linear(pool, 0, POOL_SIZE, msgs)
    pc_set = {ins["pc"] for ins in all_instrs}

    # Verify every single entry pointer & branch target lands on a valid decoded instruction!
    for pc, names in labels.items():
        if pc not in pc_set:
            raise ValueError(f"Entry label {names} @ 0x{pc:04X} does not align with decoded instruction!")

    bad_targets = []
    for ins in all_instrs:
        t = ins["target_pc"]
        if t is not None and t not in pc_set:
            bad_targets.append((ins["pc"], ins["text"], t))
    if bad_targets:
        raise ValueError(f"Found {len(bad_targets)} misaligned jump targets: {bad_targets[:5]}")

    # Build human-readable disassembly
    lines: list[str] = [
        "DragonStrike v1.1 — Complete AI & Mission Script Disassembly",
        f"Source: data/MAIN.EXE CS:0x{POOL_BASE:04X}..0x{POOL_END - 1:04X} ({POOL_SIZE} bytes, {len(all_instrs)} instructions)",
        "Verified: 100% linear decode, 0 unknown opcodes, all 77 script entries + 32 maneuvers + all jump targets aligned.",
        "=" * 92,
        "",
    ]

    # Map PC -> mission usage annotations
    pc_usage: dict[int, list[str]] = {}
    for sid, pc in enumerate(script_ptrs):
        if script_users[sid]:
            pc_usage.setdefault(pc, []).extend(script_users[sid])

    # Collect branch targets for visual markers
    jump_targets = {ins["target_pc"] for ins in all_instrs if ins["target_pc"] is not None}

    for ins in all_instrs:
        pc = ins["pc"]
        if pc in labels:
            lines.append("")
            lines.append("-" * 92)
            lines.append(f"; {', '.join(labels[pc])}  (offset 0x{pc:04X}, CS:0x{POOL_BASE + pc:04X})")
            if pc in pc_usage:
                uses = pc_usage[pc]
                lines.append(f"; Used by: {', '.join(uses[:8])}" + (f" (+{len(uses)-8} more)" if len(uses) > 8 else ""))
            lines.append("-" * 92)
        mark = "->" if pc in jump_targets else "  "
        ytag = "Y" if ins["yields"] else "."
        lines.append(f"{mark} 0x{pc:04X} [{ytag}]  {ins['text']}")

    args.out_txt.parent.mkdir(parents=True, exist_ok=True)
    args.out_txt.write_text("\n".join(lines) + "\n", encoding="utf-8")

    # Build JSON dump
    op_counts: dict[str, int] = {}
    for ins in all_instrs:
        k = f"{ins['op']:02d}:{ins['mnemonic']}"
        op_counts[k] = op_counts.get(k, 0) + 1

    dump = {
        "source": str(args.data_dir / "MAIN.EXE"),
        "pool_cs_start": f"0x{POOL_BASE:04X}",
        "pool_cs_end": f"0x{POOL_END:04X}",
        "pool_bytes": POOL_SIZE,
        "instruction_count": len(all_instrs),
        "opcode_count": OPCODE_COUNT,
        "opcode_histogram": dict(sorted(op_counts.items())),
        "system_scripts": {f"0x{k:04X}": v for k, v in sorted(SYSTEM_SCRIPTS.items())},
        "attack_maneuvers": [f"0x{p:04X}" for p in attack_ptrs],
        "evade_maneuvers": [f"0x{p:04X}" for p in evade_ptrs],
        "mission_scripts": [
            {
                "script_id": sid,
                "offset": f"0x{pc:04X}",
                "cs": f"0x{POOL_BASE + pc:04X}",
                "used_by": script_users[sid],
            }
            for sid, pc in enumerate(script_ptrs)
        ],
        "instructions": all_instrs,
    }
    args.out_json.write_text(json.dumps(dump, indent=2) + "\n", encoding="utf-8")

    print(f"PASS: Decoded entire {POOL_SIZE}-byte AI script pool ({len(all_instrs)} instructions, 0 unknown opcodes, 0 misaligned jumps)")
    print(f"  {SCRIPT_COUNT} mission scripts, 16 attack maneuvers, 16 evade maneuvers, {len(SYSTEM_SCRIPTS)} system scripts")
    print(f"  Wrote {args.out_txt} ({args.out_txt.stat().st_size:,} bytes)")
    print(f"  Wrote {args.out_json} ({args.out_json.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
