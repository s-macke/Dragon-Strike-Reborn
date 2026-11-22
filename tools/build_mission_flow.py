#!/usr/bin/env python3
"""Build interactive offline HTML mission-flow graph + campaign_flow.json for DragonStrike v1.1.

Reads verified campaign tables directly from data/MAIN.EXE plus extracted mission, text,
briefing artwork, Krynn map, and shaded terrain heightmap assets.

Outputs:
  - extracted/missions/campaign_flow.json  : Complete machine-readable campaign graph
  - extracted/missions/mission_flow.html   : Self-contained offline interactive HTML/SVG explorer
"""

from __future__ import annotations

import argparse
import base64
import json
import struct
from pathlib import Path

OFFICIAL_TITLES_BY_MISSION: dict[int, str] = {
    0: "Demo / Attract Mode",
    1: "Snow Blind",
    2: "Occupational Hazard",
    3: "Black Plague",
    4: "Sudden Death",
    5: "Sword Quest",
    6: "Red Sky at Morning",
    7: "Pincushion",
    8: "Rose Quest",
    9: "The Fray",
    10: "Rout",
    11: "Blood of the Mountain",
    12: "Homecoming",
    13: "Cavalry",
    14: "Maelstrom",
    15: "Vingaard Run",
    16: "Dargaard Deception",
    17: "Siege of Kalaman",
    18: "Black Death",
    19: "Sulfur Straights",
    20: "Wild Estwilde",
    21: "Battle of Godshome",
    22: "Neraka Falls",
    23: "Free for All",
}

AWARD_NAMES: dict[int, str] = {
    1: "Ring of Protection",
    2: "Ring of Featherfall",
    3: "Magic Item Reward (Black Dragon)",
    4: "Knighthood Valor Reward",
    5: "Kalaman Liberation Reward",
    6: "Plate of Solamnus",
    7: "Lord's Gift",
    8: "Shield of Invulnerability",
    9: "Fizban: Keoghtom's Ointment (+1)",
    10: "Fizban: Keoghtom's Ointment (+2)",
}

# Verified 3D structure identifications from MATH.EXE visual inspection
STRUCTURE_LABELS: dict[int, str] = {
    60: "Watchtower",
    61: "Ruined Keep (Southern Ergoth)",
    62: "Mountain Keep",
    63: "Siege Camp",
    64: "Icewall Castle",
    65: "Walled Fortress",
    66: "Fortified Gatehouse",
    69: "Flying Citadel",
    70: "Tower of High Sorcery",
    71: "Walled Fortress (Kalaman)",
    72: "Dark Abyss / Crater",
    73: "Temple of Takhisis (Neraka)",
    74: "Supply Sloop (Ship)",
    75: "Dragon-Prow Galley (Ship)",
    76: "Three-Mast Galleon",
    77: "Ice Boat / Skiff",
    78: "City Wall / Rampart",
    79: "Wall Keep & Spire",
}


def img_to_data_uri(path: Path) -> str:
    data = path.read_bytes()
    return "data:image/png;base64," + base64.b64encode(data).decode("ascii")


def load_main_tables(main_exe: Path) -> dict:
    raw = main_exe.read_bytes()
    hdr = struct.unpack_from("<H", raw, 8)[0] * 16
    img = raw[hdr:]

    # 32 Knighthood Rank names at CS:0x8CDC
    p = 0x8CDC
    ranks = []
    for _ in range(32):
        end = img.find(b"\x00", p)
        ranks.append(img[p:end].decode("ascii", errors="replace"))
        p = end + 1

    # Rank index table at CS:0x8CA3 (used by FUN_1000_2138)
    rank_idx_table = list(img[0x8CA3 : 0x8CA3 + 64])

    # Per-Order promotion flags (23 bytes each for missions 0..22)
    promo_crown = list(img[0x897F : 0x897F + 23])
    promo_sword = list(img[0x8996 : 0x8996 + 23])
    promo_rose = list(img[0x89AD : 0x89AD + 23])

    # Per-Order award codes (indexed by NEXT mission in FUN_1000_86a6: 0x89C4 + order*23 + next_mission)
    # Specifically: `mov al, [di - 0x763c]` = `CS:0x89C4`? Let's keep exact table at 0x89C3..0x8A08
    award_crown = list(img[0x89C3 : 0x89C3 + 23])
    award_sword = list(img[0x89DA : 0x89DA + 23])
    award_rose = list(img[0x89F1 : 0x89F1 + 23])
    award_masks = list(struct.unpack_from("<10H", img, 0x8A09))

    return {
        "ranks": ranks,
        "rank_idx_table": rank_idx_table,
        "promo": {"crown": promo_crown, "sword": promo_sword, "rose": promo_rose},
        "awards": {"crown": award_crown, "sword": award_sword, "rose": award_rose},
        "award_masks": award_masks,
    }


def orders_for_mission(mid: int) -> list[str]:
    if mid == 0:
        return ["demo"]
    if mid == 23:
        return ["ffa"]
    if mid in (1, 2, 3, 6, 9, 10, 11, 12, 13, 14):
        return ["crown", "sword", "rose"]
    if mid == 4:
        return ["crown"]
    if mid == 5:
        return ["sword", "rose"]  # Rose knights passed through Sword Quest M05 first!
    if mid == 7:
        return ["crown", "sword"]
    if mid == 8:
        return ["rose"]
    if mid in (15, 16, 17, 18):
        return ["sword", "rose"]
    if mid in (19, 20, 21, 22):
        return ["rose"]
    return []


def compute_rank_after(mid: int, order: str, tables: dict) -> str | None:
    if not (1 <= mid <= 22):
        return None
    promo_val = tables["promo"][order][mid]
    if promo_val == 0:
        return None
    if order == "crown":
        idx = mid + 1
    elif order == "sword":
        idx = mid + 16
    else:
        idx = mid + 16 + 19
    if idx < len(tables["rank_idx_table"]):
        r = tables["rank_idx_table"][idx]
        if r < len(tables["ranks"]):
            return tables["ranks"][r]
    return None


def compute_award_after(mid: int, order: str, tables: dict) -> dict | None:
    if not (1 <= mid <= 22):
        return None
    # In FUN_1000_86a6: after mission++, skipping 5 and 8, table lookup is at order*23 + next_mission - 1 (0x89C4 + next - 1? Wait: 0x89C3 + next_mission)
    # Wait: let's match 0x876f: `mov al, cs:[di - 0x763c]` where di = order*23 + next_mission (0x89C4 + order*23 + next_mission - 1? No, 0x10000 - 0x763c = 0x89C4!).
    # Wait: `0x89C4 + next_mission` -> for M03 -> next=4 -> 0x89C4 + 4 = 0x89C8 = index 5 in 0x89C3 (wait: M03 defeats Black Dragon -> award 3 is at 0x89C3 + 4 = 0x89C7!).
    # Indeed! Look at `0x89C3`: index 4 = 3 (Black Dragon defeat after M03 -> next_mission=4!), index 5 = 1 (Ring of Protection after M04/M05?), index 6 = 1!
    next_m = mid + 1
    while next_m in (5, 8):
        next_m += 1
    if next_m >= 23:
        return None
    arr = tables["awards"][order]
    code = arr[next_m] if next_m < len(arr) else 0
    if code == 0:
        return None
    gt_idx = 89 if code >= 9 else (80 + code)
    return {
        "code": code,
        "name": AWARD_NAMES.get(code, f"Award #{code}"),
        "game_txt_index": gt_idx,
        "mask_hex": f"0x{tables['award_masks'][min(code, 9)]:04x}",
    }


def build_graph_data(data_dir: Path, extracted_dir: Path) -> dict:
    tables = load_main_tables(data_dir / "MAIN.EXE")
    missions_raw = json.loads((extracted_dir / "missions/missions.json").read_text(encoding="utf-8"))["missions"]
    df_records = json.loads((extracted_dir / "text/df_txt.json").read_text(encoding="utf-8"))["records"]
    game_records = json.loads((extracted_dir / "text/game_txt.json").read_text(encoding="utf-8"))["records"]

    # Embed shared images once (Krynn map + special screens)
    shared_images = {
        "krynn": img_to_data_uri(extracted_dir / "graphics/screens/KRYNN.png"),
        "briefr": img_to_data_uri(extracted_dir / "graphics/briefings/BRIEFR.png"),
        "briefs": img_to_data_uri(extracted_dir / "graphics/briefings/BRIEFS.png"),
        "briefu": img_to_data_uri(extracted_dir / "graphics/briefings/BRIEFU.png"),
        "titlesn": img_to_data_uri(extracted_dir / "graphics/screens/TITLESN.png"),
        "dieottk": img_to_data_uri(extracted_dir / "graphics/screens/DIEOTTK.png"),
    }

    # Layout coordinates (x, y) in SVG canvas units (clean left-to-right campaign flow with 3 Order lanes)
    # Lanes: y=120 (Crown / Top), y=290 (Shared / Sword Middle), y=460 (Rose / Bottom), y=625 (Demo & FFA Utility)
    node_positions: dict[str, tuple[int, int]] = {
        "TITLE": (90, 290),
        "M00": (90, 500),
        "M23": (270, 500),
        "M01": (300, 290),
        "M02": (490, 290),
        "M03": (680, 290),
        "B1": (870, 290),
        "M04": (1060, 140),
        "M05": (1060, 420),
        "M06": (1260, 290),
        "B2": (1450, 290),
        "M07": (1640, 180),
        "M08": (1640, 430),
        "M09": (1850, 290),
        "M10": (2040, 290),
        "M11": (2230, 290),
        "M12": (2420, 290),
        "M13": (2610, 290),
        "M14": (2800, 290),
        "END_CROWN": (3020, 110),
        "M15": (3020, 310),
        "M16": (3210, 310),
        "M17": (3400, 310),
        "M18": (3590, 310),
        "END_SWORD": (3810, 150),
        "M19": (3810, 430),
        "M20": (4000, 430),
        "M21": (4190, 430),
        "M22": (4380, 430),
        "END_ROSE": (4600, 430),
    }

    nodes: list[dict] = []

    # Title / Entry node
    nodes.append(
        {
            "id": "TITLE",
            "kind": "entry",
            "title": "Title & Main Menu",
            "subtitle": "Intro Logos -> BRIEFU + TITLESN",
            "orders": ["crown", "sword", "rose", "demo", "ffa"],
            "x": node_positions["TITLE"][0],
            "y": node_positions["TITLE"][1],
            "brief_img": shared_images["briefu"],
            "overlay_img": shared_images["titlesn"],
            "description": (
                "Intro sequence (WEST1 -> AND1 -> SSI1 -> PRESENT1 -> DANDD1) followed by the DragonStrike "
                "title screen (BRIEFU.CMP + TITLESN.CMP). Leaving idle starts Demo Mission 00; New Game "
                "begins Mission 01 as a Squire of Crown on a Bronze Dragon; Load Mission opens PREF.DAT's "
                "140 save slots or Free for All (Mission 23)."
            ),
            "texts": {
                "Intro Blurb (DF.TXT[0])": df_records[0]["text"],
            },
        }
    )

    # Branch 1 & Branch 2 decision nodes
    nodes.append(
        {
            "id": "B1",
            "kind": "branch",
            "title": "Order of the Sword?",
            "subtitle": "MAIN.EXE:0x25cc (before M04)",
            "orders": ["crown", "sword", "rose"],
            "x": node_positions["B1"][0],
            "y": node_positions["B1"][1],
            "brief_img": shared_images["briefr"],
            "description": (
                "After Mission 03 (Black Plague), Lord Gunthar offers admission to the Order of the Sword. "
                "Declining keeps you in the Order of the Crown on Mission 04 (Sudden Death, skipping M05). "
                "Accepting promotes you to Order of the Sword, grants a Silver Dragon mount (mount=2), and "
                "sends you to Mission 05 (Sword Quest at Icewall Glacier)."
            ),
            "texts": {
                "Sword Invitation (GAME.TXT[78])": game_records[78]["text"],
            },
        }
    )
    nodes.append(
        {
            "id": "B2",
            "kind": "branch",
            "title": "Order of the Rose?",
            "subtitle": "MAIN.EXE:0x25cc (before M07, Sword only)",
            "orders": ["crown", "sword", "rose"],
            "x": node_positions["B2"][0],
            "y": node_positions["B2"][1],
            "brief_img": shared_images["briefr"],
            "description": (
                "After Mission 06 (Red Sky at Morning), Knights of the Sword are offered admission to the "
                "Order of the Rose. Knights still in the Order of the Crown cannot enter and automatically "
                "proceed to Mission 07 (Pincushion). Accepting upgrades your mount to a Gold Dragon (mount=4) "
                "and sends you to Mission 08 (Rose Quest in the Plains of Dust)."
            ),
            "texts": {
                "Rose Invitation (GAME.TXT[79])": game_records[79]["text"],
            },
        }
    )

    # 3 Campaign Endings
    nodes.append(
        {
            "id": "END_CROWN",
            "kind": "ending",
            "title": "Crown Victory Ending",
            "subtitle": "After M14 • BRIEFS.CMP • DSTUNE5",
            "orders": ["crown"],
            "x": node_positions["END_CROWN"][0],
            "y": node_positions["END_CROWN"][1],
            "brief_img": shared_images["briefs"],
            "description": (
                "If you remained in the Order of the Crown, your campaign concludes victoriously after "
                "Mission 14 (Maelstrom). Plays DSTUNE5.MUS and shows GAME.TXT[51] + [53] over BRIEFS.CMP."
            ),
            "texts": {
                "Crown Ending (GAME.TXT[51])": game_records[51]["text"],
                "War Epilogue (GAME.TXT[53])": game_records[53]["text"],
            },
        }
    )
    nodes.append(
        {
            "id": "END_SWORD",
            "kind": "ending",
            "title": "Sword Victory Ending",
            "subtitle": "After M18 • BRIEFS.CMP • DSTUNE5",
            "orders": ["sword"],
            "x": node_positions["END_SWORD"][0],
            "y": node_positions["END_SWORD"][1],
            "brief_img": shared_images["briefs"],
            "description": (
                "If you joined the Order of the Sword (and did not advance to the Rose), your campaign "
                "concludes victoriously after defeating Krogarg in Mission 18 (Black Death). Plays DSTUNE5.MUS "
                "and shows GAME.TXT[52] + [53] over BRIEFS.CMP."
            ),
            "texts": {
                "Sword Ending (GAME.TXT[52])": game_records[52]["text"],
                "War Epilogue (GAME.TXT[53])": game_records[53]["text"],
            },
        }
    )
    nodes.append(
        {
            "id": "END_ROSE",
            "kind": "ending",
            "title": "Rose Victory Ending",
            "subtitle": "After M22 • BRIEFS.CMP • DSTUNE5",
            "orders": ["rose"],
            "x": node_positions["END_ROSE"][0],
            "y": node_positions["END_ROSE"][1],
            "brief_img": shared_images["briefs"],
            "description": (
                "The full War of the Lance finale! Completing Mission 22 (Neraka Falls) as a Knight of the "
                "Rose destroys Takhisis' dark temple and wins the war. Plays DSTUNE5.MUS and shows "
                "GAME.TXT[53] over BRIEFS.CMP."
            ),
            "texts": {
                "Ultimate Victory (GAME.TXT[53])": game_records[53]["text"],
            },
        }
    )

    # All 24 Mission Nodes (M00 .. M23)
    dragon_upgrades = {
        9: ("crown", "Veteran Bronze Dragon (Adamant)", df_records[24]["text"]),
        13: ("sword", "Veteran Silver Dragon Upgrade", df_records[25]["text"]),
        16: ("rose", "Veteran Gold Dragon Upgrade", df_records[26]["text"]),
    }

    for m in missions_raw:
        mid = m["mission_id"]
        nid = f"M{mid:02d}"
        bletter = m["briefing_letter"]
        brief_path = extracted_dir / f"graphics/briefings/BRIEF{bletter}.png"
        terrain_path = extracted_dir / f"terrain/missions/mission_{mid:02d}_shaded.png"

        orders = orders_for_mission(mid)
        promotions = {}
        awards = {}
        for o in ("crown", "sword", "rose"):
            if o in orders:
                r = compute_rank_after(mid, o, tables)
                if r:
                    promotions[o] = r
                aw = compute_award_after(mid, o, tables)
                if aw:
                    aw["text"] = game_records[aw["game_txt_index"]]["text"]
                    awards[o] = aw

        # Enrich entity structure labels
        entities_clean = []
        for e in m["entities"]:
            ec = dict(e)
            if ec["type_id"] in STRUCTURE_LABELS:
                ec["type_name"] = STRUCTURE_LABELS[ec["type_id"]]
            entities_clean.append(ec)

        # Build concise enemy summary badge
        enemy_counts: dict[str, int] = {}
        for e in entities_clean:
            if e["is_player"]:
                continue
            enemy_counts[e["type_name"]] = enemy_counts.get(e["type_name"], 0) + 1
        forces_short = ", ".join(f"{cnt}× {name}" if cnt > 1 else name for name, cnt in enemy_counts.items())

        texts: dict[str, str] = {}
        if mid < len(df_records):
            texts[f"Briefing (DF.TXT[{mid}])"] = df_records[mid]["text"]
        if 0 <= mid <= 22:
            texts[f"Victory Debrief (GAME.TXT[{28 + mid}])"] = game_records[28 + mid]["text"]
            texts[f"Failure Debrief (GAME.TXT[{5 + mid}])"] = game_records[5 + mid]["text"]

        upgrade_info = None
        if mid in dragon_upgrades:
            uo, ulabel, utxt = dragon_upgrades[mid]
            upgrade_info = {"order": uo, "label": ulabel, "text": utxt}
            texts[f"Mount Upgrade ({uo.title()})"] = utxt

        nodes.append(
            {
                "id": nid,
                "kind": "mission",
                "mission_id": mid,
                "title": OFFICIAL_TITLES_BY_MISSION[mid],
                "subtitle": f"BRIEF{bletter} • ({m['map_center']['x']},{m['map_center']['y']})",
                "orders": orders,
                "x": node_positions[nid][0],
                "y": node_positions[nid][1],
                "brief_letter": bletter,
                "brief_img": img_to_data_uri(brief_path),
                "terrain_img": img_to_data_uri(terrain_path),
                "map_center": m["map_center"],
                "crop_box": m["crop_box"],
                "terrain_theme": m["terrain_theme"],
                "terrain_theme_label": m["terrain_theme_label"],
                "height_stats": m["height_stats"],
                "forces_short": forces_short,
                "entities": entities_clean,
                "promotions": promotions,
                "awards": awards,
                "dragon_upgrade": upgrade_info,
                "texts": texts,
            }
        )

    # Directed edges with exact order tags and labels
    edges = [
        {"from": "TITLE", "to": "M00", "label": "Idle", "orders": ["demo"], "style": "dashed"},
        {"from": "M00", "to": "TITLE", "label": "Loop", "orders": ["demo"], "style": "dashed"},
        {"from": "TITLE", "to": "M23", "label": "Load -> FFA", "orders": ["ffa"], "style": "dashed"},
        {"from": "TITLE", "to": "M01", "label": "New Game (Crown)", "orders": ["crown", "sword", "rose"]},
        {"from": "M01", "to": "M02", "label": "Victory", "orders": ["crown", "sword", "rose"]},
        {"from": "M02", "to": "M03", "label": "Victory", "orders": ["crown", "sword", "rose"]},
        {"from": "M03", "to": "B1", "label": "Victory", "orders": ["crown", "sword", "rose"]},
        {"from": "B1", "to": "M04", "label": "Stay Crown", "orders": ["crown"]},
        {"from": "B1", "to": "M05", "label": "Join Sword (+Silver)", "orders": ["sword", "rose"]},
        {"from": "M04", "to": "M06", "label": "Skip M05", "orders": ["crown"]},
        {"from": "M05", "to": "M06", "label": "Victory", "orders": ["sword", "rose"]},
        {"from": "M06", "to": "B2", "label": "Victory", "orders": ["crown", "sword", "rose"]},
        {"from": "B2", "to": "M07", "label": "Crown / Stay Sword", "orders": ["crown", "sword"]},
        {"from": "B2", "to": "M08", "label": "Join Rose (+Gold)", "orders": ["rose"]},
        {"from": "M07", "to": "M09", "label": "Skip M08", "orders": ["crown", "sword"]},
        {"from": "M08", "to": "M09", "label": "Victory", "orders": ["rose"]},
        {"from": "M09", "to": "M10", "label": "Crown: Bronze+", "orders": ["crown", "sword", "rose"]},
        {"from": "M10", "to": "M11", "label": "Victory", "orders": ["crown", "sword", "rose"]},
        {"from": "M11", "to": "M12", "label": "Victory", "orders": ["crown", "sword", "rose"]},
        {"from": "M12", "to": "M13", "label": "Victory", "orders": ["crown", "sword", "rose"]},
        {"from": "M13", "to": "M14", "label": "Sword: Silver+", "orders": ["crown", "sword", "rose"]},
        {"from": "M14", "to": "END_CROWN", "label": "Crown Finale", "orders": ["crown"]},
        {"from": "M14", "to": "M15", "label": "Sword / Rose", "orders": ["sword", "rose"]},
        {"from": "M15", "to": "M16", "label": "Victory", "orders": ["sword", "rose"]},
        {"from": "M16", "to": "M17", "label": "Rose: Gold+", "orders": ["sword", "rose"]},
        {"from": "M17", "to": "M18", "label": "Victory", "orders": ["sword", "rose"]},
        {"from": "M18", "to": "END_SWORD", "label": "Sword Finale", "orders": ["sword"]},
        {"from": "M18", "to": "M19", "label": "Rose Only", "orders": ["rose"]},
        {"from": "M19", "to": "M20", "label": "Victory", "orders": ["rose"]},
        {"from": "M20", "to": "M21", "label": "Victory", "orders": ["rose"]},
        {"from": "M21", "to": "M22", "label": "Victory", "orders": ["rose"]},
        {"from": "M22", "to": "END_ROSE", "label": "Rose Finale", "orders": ["rose"]},
    ]

    return {
        "game": "DragonStrike v1.1 (1990, Westwood Associates / SSI)",
        "orders": {
            "crown": {"label": "Order of the Crown", "color": "#d99b38", "ending": "END_CROWN", "missions": 14},
            "sword": {"label": "Order of the Sword", "color": "#6cb6ff", "ending": "END_SWORD", "missions": 18},
            "rose": {"label": "Order of the Rose", "color": "#f45d6d", "ending": "END_ROSE", "missions": 22},
            "demo": {"label": "Demo / Attract", "color": "#9b87f5", "ending": "TITLE", "missions": 1},
            "ffa": {"label": "Free for All", "color": "#4fd1a5", "ending": "M23", "missions": 1},
        },
        "ranks": tables["ranks"],
        "death_causes": [game_records[i]["text"] for i in range(1, 5)],
        "shared_images": shared_images,
        "nodes": nodes,
        "edges": edges,
    }


HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>DragonStrike v1.1 — Campaign Mission Flow Explorer</title>
<style>
  :root {
    --bg: #0f1219;
    --panel: #161b26;
    --panel2: #1d2433;
    --border: #2c364c;
    --text: #e6ecf5;
    --muted: #93a1ba;
    --crown: #d99b38;
    --sword: #6cb6ff;
    --rose: #f45d6d;
    --demo: #9b87f5;
    --ffa: #4fd1a5;
    --accent: #f2c96b;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: var(--bg); color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    overflow: hidden;
  }
  #app { display: flex; flex-direction: column; width: 100%; height: 100%; }

  /* Top Toolbar */
  header {
    display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
    padding: 10px 16px; background: var(--panel); border-bottom: 1px solid var(--border);
    z-index: 10;
  }
  header h1 {
    margin: 0; font-size: 16px; font-weight: 700; color: var(--accent);
    letter-spacing: 0.3px; white-space: nowrap;
  }
  .pill-group { display: flex; gap: 6px; flex-wrap: wrap; }
  button.filter-btn, button.ctrl-btn {
    border: 1px solid var(--border); background: var(--panel2); color: var(--text);
    padding: 5px 10px; border-radius: 6px; font-size: 12px; cursor: pointer;
    transition: all 0.15s ease; font-weight: 500;
  }
  button.filter-btn:hover, button.ctrl-btn:hover { border-color: #5b6d91; background: #263046; }
  button.filter-btn.active { background: #2c3a57; border-color: var(--accent); color: #fff; box-shadow: 0 0 0 1px rgba(242,201,107,0.3); }
  button.filter-btn[data-order="crown"].active { border-color: var(--crown); color: #ffdfa3; }
  button.filter-btn[data-order="sword"].active { border-color: var(--sword); color: #c4e2ff; }
  button.filter-btn[data-order="rose"].active { border-color: var(--rose); color: #ffc7cd; }
  .search-box {
    margin-left: auto; display: flex; align-items: center; gap: 6px;
  }
  .search-box input {
    background: var(--bg); border: 1px solid var(--border); color: var(--text);
    padding: 5px 10px; border-radius: 6px; font-size: 12px; width: 190px; outline: none;
  }
  .search-box input:focus { border-color: var(--accent); }

  /* Main Split */
  #workspace { display: flex; flex: 1; min-height: 0; position: relative; }
  #canvas-wrap {
    flex: 1; position: relative; overflow: hidden; cursor: grab;
    background: radial-gradient(circle at 20% 20%, #171d2c 0%, #0d1017 70%);
  }
  #canvas-wrap.dragging { cursor: grabbing; }
  svg#graph { width: 100%; height: 100%; display: block; user-select: none; }

  .legend-bar {
    position: absolute; left: 14px; bottom: 14px;
    background: rgba(22, 27, 38, 0.9); border: 1px solid var(--border);
    border-radius: 8px; padding: 8px 12px; font-size: 11px; color: var(--muted);
    display: flex; gap: 14px; align-items: center; pointer-events: none;
    backdrop-filter: blur(4px);
  }
  .legend-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; vertical-align: -1px; }

  /* SVG Graph Elements */
  .edge-path { fill: none; stroke-width: 2.2; transition: opacity 0.2s, stroke-width 0.2s; }
  .edge-label { font-size: 10px; fill: #b4c2db; font-weight: 600; paint-order: stroke; stroke: #0f1219; stroke-width: 3px; }
  .node-g { cursor: pointer; transition: opacity 0.2s; }
  .node-g .node-box { transition: stroke 0.15s, filter 0.15s; }
  .node-g:hover .node-box { filter: brightness(1.18); stroke-width: 2.5; }
  .node-g.selected .node-box { stroke: #ffffff !important; stroke-width: 3px !important; filter: drop-shadow(0 0 10px rgba(242,201,107,0.55)); }
  .dimmed { opacity: 0.14 !important; }

  /* Side Inspector */
  #inspector {
    width: 460px; max-width: 45vw; background: var(--panel);
    border-left: 1px solid var(--border); display: flex; flex-direction: column;
    overflow-y: auto; padding: 16px; gap: 14px;
  }
  .ins-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
  .ins-title { font-size: 19px; font-weight: 700; margin: 0; color: #fff; }
  .ins-sub { font-size: 12px; color: var(--muted); margin-top: 3px; }
  .badge-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .badge {
    font-size: 11px; padding: 2px 8px; border-radius: 999px; font-weight: 600;
    border: 1px solid transparent;
  }
  .badge.crown { background: rgba(217,155,56,0.16); color: #f6c76d; border-color: rgba(217,155,56,0.45); }
  .badge.sword { background: rgba(108,182,255,0.16); color: #9fd0ff; border-color: rgba(108,182,255,0.45); }
  .badge.rose  { background: rgba(244,93,109,0.16); color: #ff9ba6; border-color: rgba(244,93,109,0.45); }
  .badge.demo  { background: rgba(155,135,245,0.16); color: #c7bbff; border-color: rgba(155,135,245,0.45); }
  .badge.ffa   { background: rgba(79,209,165,0.16); color: #96ecd0; border-color: rgba(79,209,165,0.45); }
  .badge.award { background: rgba(242,201,107,0.16); color: #f7da8a; border-color: rgba(242,201,107,0.45); }
  .badge.upg   { background: rgba(79,209,165,0.2); color: #a3f7db; border-color: rgba(79,209,165,0.5); }

  .art-card {
    background: #0b0e14; border: 1px solid var(--border); border-radius: 8px; overflow: hidden;
    position: relative;
  }
  .art-card img.main-art { width: 100%; height: auto; display: block; image-rendering: pixelated; }
  .art-card img.overlay-art {
    position: absolute; inset: 0; width: 100%; height: 100%;
    image-rendering: pixelated; mix-blend-mode: lighten;
  }

  .map-grid { display: grid; grid-template-columns: 128px 1fr; gap: 10px; align-items: stretch; }
  .terrain-box, .krynn-box {
    background: #0b0e14; border: 1px solid var(--border); border-radius: 8px; padding: 8px;
    display: flex; flex-direction: column; gap: 5px;
  }
  .box-label { font-size: 11px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.4px; }
  .terrain-box img { width: 110px; height: 110px; image-rendering: pixelated; border-radius: 4px; border: 1px solid #2b354b; align-self: center; }
  .krynn-wrap { position: relative; width: 100%; }
  .krynn-wrap img { width: 100%; height: auto; display: block; image-rendering: pixelated; border-radius: 4px; }
  .krynn-wrap svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .stat-line { font-size: 11px; color: var(--muted); }

  /* Tabs for Decoded Texts */
  .section-box {
    background: var(--panel2); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px;
  }
  .tabs { display: flex; gap: 5px; flex-wrap: wrap; margin-bottom: 8px; }
  .tab-btn {
    background: var(--bg); border: 1px solid var(--border); color: var(--muted);
    padding: 4px 8px; border-radius: 5px; font-size: 11px; cursor: pointer;
  }
  .tab-btn.active { background: #2a3650; border-color: var(--accent); color: #fff; }
  .text-pane {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px; line-height: 1.48; white-space: pre-wrap; color: #dbe4f3;
    background: #0d1118; border: 1px solid #232c3f; border-radius: 6px; padding: 10px;
    max-height: 230px; overflow-y: auto;
  }

  /* Entity Table */
  table.ent-tbl { width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 6px; }
  table.ent-tbl th { text-align: left; color: var(--muted); font-weight: 600; padding: 4px 5px; border-bottom: 1px solid var(--border); }
  table.ent-tbl td { padding: 4px 5px; border-bottom: 1px solid rgba(44,54,76,0.45); }
  table.ent-tbl tr.player-row td { color: #a7f3d0; font-weight: 600; }
  table.ent-tbl tr.struct-row td { color: #cbd5e1; }
  .promo-list { display: flex; flex-direction: column; gap: 5px; font-size: 12px; margin-top: 6px; }
  .promo-item { background: #111622; border: 1px solid #263147; border-radius: 6px; padding: 6px 8px; }
  .nav-btns { display: flex; gap: 6px; }
</style>
</head>
<body>
<div id="app">
  <header>
    <h1>DragonStrike v1.1 — Campaign Flow</h1>
    <div class="pill-group" id="order-filters">
      <button class="filter-btn active" data-order="all">All Paths (24 Missions)</button>
      <button class="filter-btn" data-order="crown">Order of the Crown (M01–M14)</button>
      <button class="filter-btn" data-order="sword">Order of the Sword (M01–M18)</button>
      <button class="filter-btn" data-order="rose">Order of the Rose (M01–M22)</button>
    </div>
    <div class="pill-group">
      <button class="ctrl-btn" id="btn-fit" title="Fit graph to view">Fit View</button>
      <button class="ctrl-btn" id="btn-zin" title="Zoom in">+</button>
      <button class="ctrl-btn" id="btn-zout" title="Zoom out">−</button>
    </div>
    <div class="search-box">
      <input id="search-input" type="search" placeholder="Search mission, enemy, reward..." />
    </div>
  </header>

  <div id="workspace">
    <div id="canvas-wrap">
      <svg id="graph" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <marker id="arr-shared" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#7c8fb3" />
          </marker>
          <marker id="arr-crown" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#d99b38" />
          </marker>
          <marker id="arr-sword" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#6cb6ff" />
          </marker>
          <marker id="arr-rose" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#f45d6d" />
          </marker>
          <marker id="arr-util" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#9b87f5" />
          </marker>
        </defs>
        <g id="viewport"></g>
      </svg>
      <div class="legend-bar">
        <span><i class="legend-dot" style="background:var(--crown)"></i>Crown</span>
        <span><i class="legend-dot" style="background:var(--sword)"></i>Sword</span>
        <span><i class="legend-dot" style="background:var(--rose)"></i>Rose</span>
        <span><i class="legend-dot" style="background:var(--demo)"></i>Demo</span>
        <span><i class="legend-dot" style="background:var(--ffa)"></i>Free for All</span>
        <span>Scroll: Zoom • Drag: Pan • Click Node: Inspect • ←/→: Step</span>
      </div>
    </div>

    <aside id="inspector"></aside>
  </div>
</div>

<script>
const DATA = __CAMPAIGN_JSON__;

const ORDER_COLORS = {
  crown: "#d99b38",
  sword: "#6cb6ff",
  rose:  "#f45d6d",
  demo:  "#9b87f5",
  ffa:   "#4fd1a5",
};

const nodeById = Object.fromEntries(DATA.nodes.map(n => [n.id, n]));
const svg = document.getElementById("graph");
const vp = document.getElementById("viewport");
const wrap = document.getElementById("canvas-wrap");
const inspector = document.getElementById("inspector");

let activeOrder = "all";
let selectedId = "M01";
let searchTerm = "";
let view = { x: 40, y: 60, scale: 0.72 };

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

function edgeColor(e) {
  if (e.orders.length === 1) return ORDER_COLORS[e.orders[0]] || "#7c8fb3";
  if (e.orders.includes("rose") && !e.orders.includes("crown") && !e.orders.includes("sword")) return ORDER_COLORS.rose;
  if (e.orders.includes("sword") && !e.orders.includes("crown")) return ORDER_COLORS.sword;
  return "#7c8fb3";
}
function edgeMarker(e) {
  if (e.orders.length === 1) {
    if (e.orders[0] === "crown") return "url(#arr-crown)";
    if (e.orders[0] === "sword") return "url(#arr-sword)";
    if (e.orders[0] === "rose")  return "url(#arr-rose)";
    return "url(#arr-util)";
  }
  if (e.orders.includes("sword") && !e.orders.includes("crown")) return "url(#arr-sword)";
  return "url(#arr-shared)";
}

function nodeStroke(n) {
  if (n.kind === "branch") return "#f2c96b";
  if (n.orders.length === 1) return ORDER_COLORS[n.orders[0]] || "#5f7091";
  if (n.orders.includes("sword") && !n.orders.includes("crown")) return ORDER_COLORS.sword;
  return "#697b9e";
}

function nodeBoxDims(n) {
  if (n.kind === "branch") return { w: 130, h: 86 };
  if (n.kind === "ending" || n.kind === "entry") return { w: 158, h: 112 };
  return { w: 154, h: 132 };
}

function buildGraphSVG() {
  vp.innerHTML = "";

  // Subtle Order Swimlane guide bands
  const lanes = [
    { y: 62,  h: 138, label: "ORDER OF THE CROWN (Bronze Dragon -> Ends at M14)", color: "rgba(217,155,56,0.05)", text: "#d99b38" },
    { y: 218, h: 162, label: "SHARED CAMPAIGN & ORDER OF THE SWORD (Silver Dragon -> Ends at M18)", color: "rgba(108,182,255,0.045)", text: "#6cb6ff" },
    { y: 392, h: 175, label: "ORDER OF THE ROSE (Gold Dragon -> Full Campaign through M22 Neraka Falls)", color: "rgba(244,93,109,0.05)", text: "#f45d6d" },
  ];
  for (const l of lanes) {
    vp.appendChild(svgEl("rect", { x: -20, y: l.y, width: 4780, height: l.h, rx: 12, fill: l.color, stroke: "rgba(255,255,255,0.03)" }));
    const t = svgEl("text", { x: 18, y: l.y + 18, fill: l.text, "font-size": "11", "font-weight": "700", opacity: "0.65", "letter-spacing": "0.6" });
    t.textContent = l.label;
    vp.appendChild(t);
  }

  // Edges layer
  const edgeGroup = svgEl("g", { id: "edges-layer" });
  vp.appendChild(edgeGroup);

  for (const e of DATA.edges) {
    const a = nodeById[e.from];
    const b = nodeById[e.to];
    if (!a || !b) continue;
    const da = nodeBoxDims(a);
    const db = nodeBoxDims(b);

    let x1 = a.x + da.w / 2, y1 = a.y;
    let x2 = b.x - db.w / 2, y2 = b.y;
    let dStr;

    if (e.from === "TITLE" && e.to === "M00") {
      x1 = a.x - 18; y1 = a.y + da.h / 2;
      x2 = b.x - 18; y2 = b.y - db.h / 2;
      dStr = `M ${x1} ${y1} L ${x2} ${y2}`;
    } else if (e.from === "M00" && e.to === "TITLE") {
      x1 = a.x + 18; y1 = a.y - db.h / 2;
      x2 = b.x + 18; y2 = b.y + da.h / 2;
      dStr = `M ${x1} ${y1} L ${x2} ${y2}`;
    } else if (e.from === "TITLE" && e.to === "M23") {
      x1 = a.x + 40; y1 = a.y + da.h / 2;
      x2 = b.x - db.w / 2; y2 = b.y;
      dStr = `M ${x1} ${y1} C ${x1} ${y2}, ${x2 - 40} ${y2}, ${x2} ${y2}`;
    } else {
      const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
      dStr = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
    }

    const g = svgEl("g", { class: "edge-g", "data-orders": e.orders.join(","), "data-from": e.from, "data-to": e.to });
    const path = svgEl("path", {
      d: dStr,
      class: "edge-path",
      stroke: edgeColor(e),
      "marker-end": edgeMarker(e),
      ...(e.style === "dashed" ? { "stroke-dasharray": "5 4" } : {}),
    });
    g.appendChild(path);

    if (e.label && e.label !== "Victory") {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2 - 6;
      const lbl = svgEl("text", { x: mx, y: my, "text-anchor": "middle", class: "edge-label" });
      lbl.textContent = e.label;
      g.appendChild(lbl);
    }
    edgeGroup.appendChild(g);
  }

  // Nodes layer
  const nodeGroup = svgEl("g", { id: "nodes-layer" });
  vp.appendChild(nodeGroup);

  for (const n of DATA.nodes) {
    const { w, h } = nodeBoxDims(n);
    const g = svgEl("g", {
      class: "node-g",
      "data-id": n.id,
      "data-orders": n.orders.join(","),
      transform: `translate(${n.x - w / 2}, ${n.y - h / 2})`,
    });

    const stroke = nodeStroke(n);

    if (n.kind === "branch") {
      const poly = svgEl("polygon", {
        class: "node-box",
        points: `${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`,
        fill: "#262015",
        stroke: "#f2c96b",
        "stroke-width": "2",
      });
      g.appendChild(poly);
      const t1 = svgEl("text", { x: w / 2, y: h / 2 - 4, "text-anchor": "middle", fill: "#ffe49e", "font-size": "11", "font-weight": "700" });
      t1.textContent = n.title;
      const t2 = svgEl("text", { x: w / 2, y: h / 2 + 11, "text-anchor": "middle", fill: "#b8a98a", "font-size": "9" });
      t2.textContent = n.id === "B1" ? "M04 vs M05" : "M07 vs M08";
      g.appendChild(t1);
      g.appendChild(t2);
    } else {
      const fill = n.kind === "ending" ? "#211929" : (n.kind === "entry" ? "#172336" : "#181e2c");
      const rect = svgEl("rect", {
        class: "node-box",
        x: 0, y: 0, width: w, height: h, rx: 9,
        fill, stroke, "stroke-width": "1.8",
      });
      g.appendChild(rect);

      // Briefing artwork thumbnail
      const imgH = n.kind === "mission" ? 66 : 62;
      const clipId = `clip-${n.id}`;
      const cp = svgEl("clipPath", { id: clipId });
      cp.appendChild(svgEl("rect", { x: 4, y: 4, width: w - 8, height: imgH, rx: 6 }));
      g.appendChild(cp);

      const im = svgEl("image", {
        href: n.brief_img,
        x: 4, y: 4, width: w - 8, height: imgH,
        preserveAspectRatio: "xMidYMid slice",
        "clip-path": `url(#${clipId})`,
        style: "image-rendering: pixelated;",
      });
      g.appendChild(im);

      // Top-left ID pill
      const pill = svgEl("rect", { x: 8, y: 8, width: n.kind === "mission" ? 36 : 52, height: 16, rx: 4, fill: "rgba(11,14,20,0.82)", stroke: stroke, "stroke-width": "1" });
      g.appendChild(pill);
      const pillT = svgEl("text", { x: n.kind === "mission" ? 26 : 34, y: 19, "text-anchor": "middle", fill: "#fff", "font-size": "9.5", "font-weight": "700" });
      pillT.textContent = n.kind === "mission" ? n.id : (n.kind === "ending" ? "ENDING" : "START");
      g.appendChild(pillT);

      // Award / Upgrade icons top-right
      if (n.kind === "mission") {
        let bx = w - 12;
        if (n.dragon_upgrade) {
          const c = svgEl("circle", { cx: bx, cy: 16, r: 6.5, fill: "#134e4a", stroke: "#4fd1a5", "stroke-width": "1.2" });
          const ct = svgEl("text", { x: bx, y: 19.5, "text-anchor": "middle", fill: "#a7f3d0", "font-size": "9", "font-weight": "700" });
          ct.textContent = "D";
          g.appendChild(c); g.appendChild(ct);
          bx -= 16;
        }
        if (Object.keys(n.awards || {}).length > 0) {
          const c = svgEl("circle", { cx: bx, cy: 16, r: 6.5, fill: "#423310", stroke: "#f2c96b", "stroke-width": "1.2" });
          const ct = svgEl("text", { x: bx, y: 19.5, "text-anchor": "middle", fill: "#fde68a", "font-size": "9", "font-weight": "700" });
          ct.textContent = "★";
          g.appendChild(c); g.appendChild(ct);
          bx -= 16;
        }
        if (Object.keys(n.promotions || {}).length > 0) {
          const c = svgEl("circle", { cx: bx, cy: 16, r: 6.5, fill: "#1e2e4d", stroke: "#93c5fd", "stroke-width": "1.2" });
          const ct = svgEl("text", { x: bx, y: 19.5, "text-anchor": "middle", fill: "#dbeafe", "font-size": "9", "font-weight": "700" });
          ct.textContent = "↑";
          g.appendChild(c); g.appendChild(ct);
        }
      }

      // Title + subtitle
      const title = svgEl("text", { x: 8, y: imgH + 20, fill: "#f1f5f9", "font-size": "11.5", "font-weight": "700" });
      title.textContent = n.title.length > 21 ? n.title.slice(0, 20) + "…" : n.title;
      g.appendChild(title);

      const sub = svgEl("text", { x: 8, y: imgH + 34, fill: "#94a3b8", "font-size": "9.5" });
      sub.textContent = n.kind === "mission" ? `${n.terrain_theme_label.split("(")[0].trim()} • ${n.entities.length - 1} units` : n.subtitle.slice(0, 26);
      g.appendChild(sub);

      // Order color dots at bottom
      if (n.kind === "mission") {
        let dx = 12;
        for (const o of n.orders) {
          g.appendChild(svgEl("circle", { cx: dx, cy: h - 11, r: 4, fill: ORDER_COLORS[o] || "#999" }));
          dx += 11;
        }
        const coord = svgEl("text", { x: w - 8, y: h - 8, "text-anchor": "end", fill: "#7d8da8", "font-size": "9" });
        coord.textContent = `(${n.map_center.x},${n.map_center.y})`;
        g.appendChild(coord);
      }
    }

    g.addEventListener("click", (ev) => {
      ev.stopPropagation();
      selectNode(n.id);
    });
    nodeGroup.appendChild(g);
  }
}

function applyFilterAndSelection() {
  const q = searchTerm.trim().toLowerCase();
  for (const el of vp.querySelectorAll(".node-g")) {
    const id = el.getAttribute("data-id");
    const n = nodeById[id];
    const orderMatch = activeOrder === "all" || n.orders.includes(activeOrder);
    let searchMatch = true;
    if (q) {
      const hay = [
        n.id, n.title, n.subtitle || "", n.forces_short || "",
        ...Object.values(n.promotions || {}),
        ...Object.values(n.awards || {}).map(a => a.name),
        ...Object.values(n.texts || {}),
      ].join(" ").toLowerCase();
      searchMatch = hay.includes(q);
    }
    el.classList.toggle("dimmed", !(orderMatch && searchMatch));
    el.classList.toggle("selected", id === selectedId);
  }
  for (const el of vp.querySelectorAll(".edge-g")) {
    const orders = el.getAttribute("data-orders").split(",");
    const orderMatch = activeOrder === "all" || orders.includes(activeOrder);
    el.classList.toggle("dimmed", !orderMatch || Boolean(q));
  }
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function selectNode(id) {
  selectedId = id;
  applyFilterAndSelection();
  renderInspector(nodeById[id]);
}

function renderInspector(n) {
  if (!n) return;
  const orderBadges = n.orders.map(o => `<span class="badge ${o}">${DATA.orders[o]?.label || o}</span>`).join("");

  let html = `
    <div class="ins-head">
      <div>
        <h2 class="ins-title">${esc(n.id)}: ${esc(n.title)}</h2>
        <div class="ins-sub">${esc(n.subtitle || "")}</div>
        <div class="badge-row">${orderBadges}</div>
      </div>
      <div class="nav-btns">
        <button class="ctrl-btn" id="nav-prev" title="Previous mission">←</button>
        <button class="ctrl-btn" id="nav-next" title="Next mission">→</button>
      </div>
    </div>
  `;

  // Briefing Artwork
  if (n.brief_img) {
    html += `
      <div class="art-card">
        <img class="main-art" src="${n.brief_img}" alt="${esc(n.title)}" />
        ${n.overlay_img ? `<img class="overlay-art" src="${n.overlay_img}" alt="Overlay" />` : ""}
      </div>
    `;
  }

  // Mission Terrain + Krynn Minimap
  if (n.kind === "mission") {
    const b = n.crop_box;
    const mc = n.map_center;
    const hs = n.height_stats;
    html += `
      <div class="map-grid">
        <div class="terrain-box">
          <div class="box-label">64×64 Heightmap</div>
          <img src="${n.terrain_img}" alt="Terrain heightmap" />
          <div class="stat-line">Elev: ${hs.min}..${hs.max} • Water ${hs.water_pct}%</div>
          <div class="stat-line">${esc(n.terrain_theme_label)}</div>
        </div>
        <div class="krynn-box">
          <div class="box-label">Krynn Location (${mc.x}, ${mc.y})</div>
          <div class="krynn-wrap">
            <img src="${DATA.shared_images.krynn}" alt="Map of Krynn" />
            <svg viewBox="0 0 320 200">
              <rect x="${Math.max(0, b.x0)}" y="${Math.max(0, b.y0)}"
                    width="${Math.min(319, b.x1) - Math.max(0, b.x0)}"
                    height="${Math.min(199, b.y1) - Math.max(0, b.y0)}"
                    fill="rgba(242,201,107,0.18)" stroke="#f2c96b" stroke-width="2" />
              <circle cx="${mc.x}" cy="${mc.y}" r="3.5" fill="#ff4d5a" stroke="#fff" stroke-width="1.2" />
            </svg>
          </div>
          <div class="stat-line">Crop: [${b.x0}..${b.x1}] × [${b.y0}..${b.y1}]${hs.out_of_bounds_cells ? ` (${hs.out_of_bounds_cells} OOB)` : ""}</div>
        </div>
      </div>
    `;

    // Promotions, Awards & Dragon Upgrades
    const promos = Object.entries(n.promotions || {});
    const awards = Object.entries(n.awards || {});
    if (promos.length || awards.length || n.dragon_upgrade) {
      html += `<div class="section-box"><div class="box-label">Post-Mission Progression</div><div class="promo-list">`;
      if (n.dragon_upgrade) {
        html += `<div class="promo-item"><span class="badge upg">Mount Upgrade (${esc(n.dragon_upgrade.order)})</span> ${esc(n.dragon_upgrade.label)}</div>`;
      }
      for (const [ord, rankName] of promos) {
        html += `<div class="promo-item"><span class="badge ${ord}">${ord.toUpperCase()}</span> Rank Promotion → <b>${esc(rankName)}</b></div>`;
      }
      for (const [ord, aw] of awards) {
        html += `<div class="promo-item"><span class="badge award">★ ${ord.toUpperCase()}</span> <b>${esc(aw.name)}</b> <span style="color:var(--muted)">(GAME.TXT[${aw.game_txt_index}], mask ${aw.mask_hex})</span></div>`;
      }
      html += `</div></div>`;
    }
  } else if (n.description) {
    html += `<div class="section-box"><div class="box-label">Flow Details</div><div style="font-size:12.5px;line-height:1.5;margin-top:6px;color:#d6e0f0">${esc(n.description)}</div></div>`;
  }

  // Decoded Texts (Tabbed)
  const textEntries = Object.entries(n.texts || {});
  if (n.kind === "mission") {
    for (const [ord, aw] of Object.entries(n.awards || {})) {
      const key = `Award (${ord.toUpperCase()}: ${aw.name})`;
      if (!n.texts[key]) textEntries.push([key, aw.text]);
    }
  }
  if (textEntries.length > 0) {
    const tabs = textEntries.map(([k], i) => `<button class="tab-btn ${i === 0 ? "active" : ""}" data-tab="${i}">${esc(k)}</button>`).join("");
    html += `
      <div class="section-box">
        <div class="box-label" style="margin-bottom:6px">Decoded Game Text</div>
        <div class="tabs" id="text-tabs">${tabs}</div>
        <div class="text-pane" id="text-pane">${esc(textEntries[0][1] || "(empty)")}</div>
      </div>
    `;
  }

  // Entity Roster Table
  if (n.kind === "mission" && n.entities) {
    const rows = n.entities.map(e => {
      const cls = e.is_player ? "player-row" : (e.is_structure ? "struct-row" : "");
      const role = e.is_player ? "PLY" : (e.is_structure ? "3D" : "AI");
      return `<tr class="${cls}">
        <td>${role}</td>
        <td>${esc(e.type_name)}</td>
        <td>${e.ac}</td>
        <td>${e.thac0}</td>
        <td>${e.hp}</td>
        <td>${e.breath_dmg}/${e.melee_dmg}</td>
        <td>${e.ai_script_id}</td>
      </tr>`;
    }).join("");
    html += `
      <div class="section-box">
        <div class="box-label">Mission Forces (${n.entities.length} entities in MISSION.DAT)</div>
        <table class="ent-tbl">
          <thead><tr><th>Role</th><th>Unit / Structure</th><th>AC</th><th>TH</th><th>HP</th><th>Br/Ml</th><th>AI</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  inspector.innerHTML = html;

  // Bind text tabs
  const tabBtns = inspector.querySelectorAll("#text-tabs .tab-btn");
  const pane = inspector.querySelector("#text-pane");
  tabBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      tabBtns.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      pane.textContent = textEntries[Number(btn.dataset.tab)][1] || "(empty)";
    });
  });

  // Step prev/next buttons
  const orderSeq = DATA.nodes.map(x => x.id);
  const idx = orderSeq.indexOf(n.id);
  inspector.querySelector("#nav-prev")?.addEventListener("click", () => {
    const prev = orderSeq[(idx - 1 + orderSeq.length) % orderSeq.length];
    selectNode(prev); centerOnNode(prev);
  });
  inspector.querySelector("#nav-next")?.addEventListener("click", () => {
    const next = orderSeq[(idx + 1) % orderSeq.length];
    selectNode(next); centerOnNode(next);
  });
}

function updateTransform() {
  vp.setAttribute("transform", `translate(${view.x}, ${view.y}) scale(${view.scale})`);
}

function fitToView() {
  const rect = wrap.getBoundingClientRect();
  const minX = -30, maxX = 4720, minY = 20, maxY = 590;
  const sx = (rect.width - 40) / (maxX - minX);
  const sy = (rect.height - 60) / (maxY - minY);
  view.scale = Math.max(0.22, Math.min(1.0, Math.min(sx, sy)));
  view.x = (rect.width - (maxX - minX) * view.scale) / 2 - minX * view.scale;
  view.y = (rect.height - (maxY - minY) * view.scale) / 2 - minY * view.scale;
  updateTransform();
}

function centerOnNode(id) {
  const n = nodeById[id];
  if (!n) return;
  const rect = wrap.getBoundingClientRect();
  view.scale = Math.max(view.scale, 0.72);
  view.x = rect.width / 2 - n.x * view.scale;
  view.y = rect.height / 2 - n.y * view.scale;
  updateTransform();
}

// Pan & Zoom interactions
let dragging = false, dragStart = { x: 0, y: 0 }, viewStart = { x: 0, y: 0 };
wrap.addEventListener("mousedown", (e) => {
  if (e.target.closest(".node-g")) return;
  dragging = true;
  wrap.classList.add("dragging");
  dragStart = { x: e.clientX, y: e.clientY };
  viewStart = { x: view.x, y: view.y };
});
window.addEventListener("mousemove", (e) => {
  if (!dragging) return;
  view.x = viewStart.x + (e.clientX - dragStart.x);
  view.y = viewStart.y + (e.clientY - dragStart.y);
  updateTransform();
});
window.addEventListener("mouseup", () => { dragging = false; wrap.classList.remove("dragging"); });

wrap.addEventListener("wheel", (e) => {
  e.preventDefault();
  const rect = wrap.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
  const nextScale = Math.max(0.18, Math.min(2.2, view.scale * factor));
  view.x = mx - (mx - view.x) * (nextScale / view.scale);
  view.y = my - (my - view.y) * (nextScale / view.scale);
  view.scale = nextScale;
  updateTransform();
}, { passive: false });

document.querySelectorAll("#order-filters .filter-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#order-filters .filter-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    activeOrder = btn.dataset.order;
    applyFilterAndSelection();
  });
});

document.getElementById("search-input").addEventListener("input", (e) => {
  searchTerm = e.target.value;
  applyFilterAndSelection();
});
document.getElementById("btn-fit").addEventListener("click", fitToView);
document.getElementById("btn-zin").addEventListener("click", () => { view.scale = Math.min(2.2, view.scale * 1.2); updateTransform(); });
document.getElementById("btn-zout").addEventListener("click", () => { view.scale = Math.max(0.18, view.scale / 1.2); updateTransform(); });

window.addEventListener("keydown", (e) => {
  if (document.activeElement.tagName === "INPUT") return;
  if (e.key === "ArrowRight") inspector.querySelector("#nav-next")?.click();
  if (e.key === "ArrowLeft") inspector.querySelector("#nav-prev")?.click();
});

buildGraphSVG();
selectNode("M01");
centerOnNode("M01");
</script>
</body>
</html>
"""


def main() -> None:
    parser = argparse.ArgumentParser(description="Build interactive DragonStrike campaign mission flow HTML.")
    parser.add_argument("--data-dir", type=Path, default=Path("data"), help="Original data/ directory")
    parser.add_argument("--extracted-dir", type=Path, default=Path("extracted"), help="Extracted assets directory")
    parser.add_argument("--output", type=Path, default=Path("extracted/missions"), help="Output directory")
    args = parser.parse_args()

    graph = build_graph_data(args.data_dir, args.extracted_dir)
    args.output.mkdir(parents=True, exist_ok=True)

    # Save clean JSON (without huge base64 data URIs so campaign_flow.json stays human-readable!)
    json_clean = dict(graph)
    json_clean.pop("shared_images", None)
    json_clean["nodes"] = [
        {k: v for k, v in n.items() if not k.endswith("_img")}
        for n in graph["nodes"]
    ]
    (args.output / "campaign_flow.json").write_text(json.dumps(json_clean, indent=2) + "\n", encoding="utf-8")

    # Embed full JSON (including base64 images) into self-contained offline HTML
    embedded_json = json.dumps(graph, separators=(",", ":")).replace("</", "<\\/")
    html = HTML_TEMPLATE.replace("__CAMPAIGN_JSON__", embedded_json)
    out_html = args.output / "mission_flow.html"
    out_html.write_text(html, encoding="utf-8")

    print(
        f"Built campaign flow: {len(graph['nodes'])} nodes, {len(graph['edges'])} edges -> "
        f"{out_html} ({out_html.stat().st_size / 1024:.1f} KB)"
    )


if __name__ == "__main__":
    main()
