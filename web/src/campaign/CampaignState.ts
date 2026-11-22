import type { CampaignData, GameData } from "../assets/types";
import type { MissionOutcome, PlayerProfile } from "../sim/world";

export type OrderId = 0 | 1 | 2; // 0=Crown, 1=Sword, 2=Rose

export const ORDER_NAMES: Record<OrderId, string> = {
  0: "Order of the Crown",
  1: "Order of the Sword",
  2: "Order of the Rose",
};

export const MOUNT_TIER_LABELS: string[] = [
  "Young Bronze Dragon",
  "Adult Bronze Dragon",
  "Young Silver Dragon",
  "Adult Silver Dragon",
  "Young Gold Dragon",
  "Adult Gold Dragon",
];

export const ITEM_NAMES: { bit: number; name: string }[] = [
  { bit: 0x0001, name: "Crystal Ball" },
  { bit: 0x0002, name: "Target Arrow" },
  { bit: 0x0004, name: "Ring of Protection" },
  { bit: 0x0008, name: "Ring of Featherfall" },
  { bit: 0x0010, name: "Cloak of Protection" },
  { bit: 0x0100, name: "Wyrmsbane" },
  { bit: 0x0200, name: "Wyrmslayer" },
  { bit: 0x0400, name: "Plate of Solamnus" },
  { bit: 0x0800, name: "Finest Plate on Krynn" },
  { bit: 0x1000, name: "Shield of Invulnerability" },
];

export const AWARD_LABELS: Record<number, string> = {
  1: "Ring of Protection",
  2: "Ring of Featherfall",
  3: "Cloak of Protection",
  4: "Wyrmsbane",
  5: "Wyrmslayer",
  6: "Plate of Solamnus",
  7: "Finest Plate on Krynn",
  8: "Shield of Invulnerability",
  9: "Fizban's Gift: Keoghtom's Ointment (+1)",
  10: "Fizban's Gift: Keoghtom's Ointment (+2)",
};

export interface KnightSave {
  id: string;
  knightName: string;
  dragonName: string;
  missionId: number; // Current/next mission (1..22; >=15/19/23 = completed)
  order: OrderId;
  rankIdx: number; // 0..31 into campaign.ranks
  level: number;
  mountTier: number; // 0..5
  riderHp: number;
  riderMaxHp: number;
  mountHp: number;
  itemsMask: number;
  ointments: number;
  missionsCompleted: number;
  totalKills: number;
  completedEnding: "crown" | "sword" | "rose" | null;
  updatedAt: number;
}

export interface OrderInvitation {
  targetOrder: 1 | 2;
  targetOrderName: string;
  newMountTier: number;
  newMountLabel: string;
  questMissionId: 5 | 8;
  invitationText: string;
}

export interface VictoryResolution {
  completedMissionId: number;
  debriefText: string;
  promoted: { oldRank: string; newRank: string; hpGain: number } | null;
  award: { code: number; name: string; text: string; ointmentsAdded: number } | null;
  mountUpgrade: { newTier: number; newLabel: string; text: string } | null;
  campaignEnding: { order: "crown" | "sword" | "rose"; title: string; text: string } | null;
  nextSave: KnightSave;
}

export interface FailureResolution {
  missionId: number;
  causeTitle: string;
  causeText: string;
  failureText: string;
}

const STORAGE_KEY = "dstrike_reborn_saves_v1";

export function createNewKnight(knightName: string, dragonName: string): KnightSave {
  return {
    id: `k_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    knightName: knightName.trim() || "Sir Solamnus",
    dragonName: dragonName.trim() || "Sirdar",
    missionId: 1,
    order: 0,
    rankIdx: 0,
    level: 0,
    mountTier: 0,
    riderHp: 18,
    riderMaxHp: 18,
    mountHp: 144,
    itemsMask: 0x0003, // Crystal Ball + Target Arrow
    ointments: 3,
    missionsCompleted: 0,
    totalKills: 0,
    completedEnding: null,
    updatedAt: Date.now(),
  };
}

export function knightSaveToProfile(save: KnightSave): PlayerProfile {
  return {
    level: save.level,
    order: save.order,
    mountTier: save.mountTier,
    riderHp: save.riderHp,
    riderMaxHp: save.riderMaxHp,
    mountHp: save.mountHp,
    itemsMask: save.itemsMask,
    ointments: save.ointments,
  };
}

export function listOwnedItems(itemsMask: number): string[] {
  return ITEM_NAMES.filter((it) => (itemsMask & it.bit) !== 0).map((it) => it.name);
}

function orderKey(order: OrderId): "crown" | "sword" | "rose" {
  return order === 0 ? "crown" : order === 1 ? "sword" : "rose";
}

/**
 * Exact MAIN.EXE:0x25cc / 0x2662 Order Advancement Gate check before M04 (Crown -> Sword)
 * and before M07 (Sword -> Rose).
 */
export function getPendingOrderInvitation(save: KnightSave, campaign: CampaignData): OrderInvitation | null {
  if (save.missionId === 4 && save.order === 0) {
    return {
      targetOrder: 1,
      targetOrderName: ORDER_NAMES[1],
      newMountTier: 2,
      newMountLabel: MOUNT_TIER_LABELS[2],
      questMissionId: 5,
      invitationText: campaign.game_records[78] ?? "You have been invited to join the Order of the Sword.",
    };
  }
  if (save.missionId === 7 && save.order === 1) {
    return {
      targetOrder: 2,
      targetOrderName: ORDER_NAMES[2],
      newMountTier: 4,
      newMountLabel: MOUNT_TIER_LABELS[4],
      questMissionId: 8,
      invitationText: campaign.game_records[79] ?? "You have been invited to join the Order of the Rose.",
    };
  }
  return null;
}

/** Apply accepting an Order invitation (MAIN.EXE:0x2b3e): switch Order, upgrade Mount, switch to Quest mission. */
export function acceptOrderInvitation(
  save: KnightSave,
  inv: OrderInvitation,
  gameData: GameData,
  newDragonName?: string
): KnightSave {
  const tierDef = gameData.mount_tiers[inv.newMountTier];
  const newRankIdx = inv.targetOrder === 1 ? 10 : 20;
  return {
    ...save,
    order: inv.targetOrder,
    rankIdx: newRankIdx,
    mountTier: inv.newMountTier,
    mountHp: tierDef ? tierDef.max_hp : save.mountHp,
    dragonName: newDragonName?.trim() || (inv.targetOrder === 1 ? "Silvara" : "Dolce"),
    missionId: inv.questMissionId,
    updatedAt: Date.now(),
  };
}

/**
 * Exact MAIN.EXE FUN_1000_86a6 post-mission victory progression:
 *  - Debrief text: GAME.TXT[28 + completedMission]
 *  - Per-Order promotion table (CS:0x897F / 0x8996 / 0x89AD) + 32 rank names (CS:0x8CDC)
 *  - Mission increment skipping 5 & 8
 *  - Per-Order Magic Item / Fizban Ointment award table (CS:0x89C3..0x8A1C)
 *  - Veteran Dragon Mount upgrades (Crown M10, Sword M14, Rose M17)
 *  - 3 Order Campaign Victory Endings (Crown @15, Sword @19, Rose @23)
 */
export function resolveMissionVictory(
  save: KnightSave,
  gameData: GameData,
  campaign: CampaignData,
  killsThisMission: number,
  remainingOintments: number
): VictoryResolution {
  const mid = save.missionId;
  const oKey = orderKey(save.order);
  const next: KnightSave = {
    ...save,
    ointments: Math.max(0, remainingOintments),
    missionsCompleted: save.missionsCompleted + 1,
    totalKills: save.totalKills + Math.max(0, killsThisMission),
    updatedAt: Date.now(),
  };

  // 1. Victory debrief text
  const debriefText = campaign.game_records[28 + mid] ?? "Mission Accomplished!";

  // 2. Knighthood Promotion check
  let promoted: VictoryResolution["promoted"] = null;
  const promoFlag = campaign.promo[oKey][mid] ?? 0;
  if (promoFlag !== 0) {
    const oldRank = campaign.ranks[next.rankIdx] ?? "Knight";
    const tblIdx = next.order === 0 ? mid + 1 : next.order === 1 ? mid + 16 : mid + 35;
    const newIdx = campaign.rank_idx_table[tblIdx] ?? Math.min(31, next.rankIdx + 1);
    const newRank = campaign.ranks[newIdx] ?? oldRank;
    const hpGain = 8;
    next.rankIdx = newIdx;
    next.level = Math.min(18, next.level + 1);
    next.riderMaxHp += hpGain;
    next.riderHp = next.riderMaxHp;
    promoted = { oldRank, newRank, hpGain };
  } else {
    // Recover HP between sorties
    next.riderHp = next.riderMaxHp;
  }

  // Heal mount between sorties
  const curTierDef = gameData.mount_tiers[next.mountTier];
  if (curTierDef) next.mountHp = curTierDef.max_hp;

  // 3. Advance mission counter, automatically skipping Sword Quest (5) and Rose Quest (8)
  let nextMission = mid + 1;
  while (nextMission === 5 || nextMission === 8) {
    nextMission++;
  }
  next.missionId = nextMission;

  // 4. Per-Order Magic Item / Fizban Award check (indexed by nextMission)
  let award: VictoryResolution["award"] = null;
  if (nextMission < 23) {
    const code = campaign.awards[oKey][nextMission] ?? 0;
    if (code > 0) {
      if (code >= 9) {
        const doses = code >= 10 ? 2 : 1;
        next.ointments += doses;
        award = {
          code,
          name: AWARD_LABELS[code] ?? "Keoghtom's Ointment",
          text: campaign.game_records[89] ?? "Fizban presents you with Keoghtom's Ointment.",
          ointmentsAdded: doses,
        };
      } else {
        const mask = campaign.award_masks[code] ?? 0;
        next.itemsMask |= mask;
        award = {
          code,
          name: AWARD_LABELS[code] ?? `Magic Item #${code}`,
          text: campaign.game_records[80 + code] ?? "You are awarded a magical heirloom of Solamnia.",
          ointmentsAdded: 0,
        };
      }
    }
  }

  // 5. Veteran Dragon Mount Upgrades (MAIN.EXE: Crown @M10, Sword @M14, Rose @M17)
  let mountUpgrade: VictoryResolution["mountUpgrade"] = null;
  if (next.order === 0 && nextMission === 10 && next.mountTier === 0) {
    next.mountTier = 1;
    const t = gameData.mount_tiers[1];
    if (t) next.mountHp = t.max_hp;
    mountUpgrade = {
      newTier: 1,
      newLabel: MOUNT_TIER_LABELS[1],
      text: campaign.df_records[24] ?? "You are paired with a mature Adult Bronze Dragon!",
    };
  } else if (next.order === 1 && nextMission === 14 && next.mountTier === 2) {
    next.mountTier = 3;
    const t = gameData.mount_tiers[3];
    if (t) next.mountHp = t.max_hp;
    mountUpgrade = {
      newTier: 3,
      newLabel: MOUNT_TIER_LABELS[3],
      text: campaign.df_records[25] ?? "You are paired with a mature Adult Silver Dragon!",
    };
  } else if (next.order === 2 && nextMission === 17 && next.mountTier === 4) {
    next.mountTier = 5;
    const t = gameData.mount_tiers[5];
    if (t) next.mountHp = t.max_hp;
    mountUpgrade = {
      newTier: 5,
      newLabel: MOUNT_TIER_LABELS[5],
      text: campaign.df_records[26] ?? "You are paired with a mighty Adult Gold Dragon!",
    };
  }

  // 6. Check Campaign Victory Endings (Crown @15, Sword @19, Rose @23)
  let campaignEnding: VictoryResolution["campaignEnding"] = null;
  const epilogue = campaign.game_records[53] ?? "";
  if (next.order === 0 && nextMission >= 15) {
    next.completedEnding = "crown";
    campaignEnding = {
      order: "crown",
      title: "VICTORY — ORDER OF THE CROWN",
      text: `${campaign.game_records[51] ?? ""}\n\n${epilogue}`.trim(),
    };
  } else if (next.order === 1 && nextMission >= 19) {
    next.completedEnding = "sword";
    campaignEnding = {
      order: "sword",
      title: "VICTORY — ORDER OF THE SWORD",
      text: `${campaign.game_records[52] ?? ""}\n\n${epilogue}`.trim(),
    };
  } else if (next.order === 2 && nextMission >= 23) {
    next.completedEnding = "rose";
    campaignEnding = {
      order: "rose",
      title: "VICTORY — ORDER OF THE ROSE",
      text: epilogue || "Neraka has fallen! The War of the Lance is won!",
    };
  }

  return {
    completedMissionId: mid,
    debriefText,
    promoted,
    award,
    mountUpgrade,
    campaignEnding,
    nextSave: next,
  };
}

/** Exact MAIN.EXE FUN_1000_6936 defeat / death resolution (GAME.TXT[1..4] + GAME.TXT[5 + mission]). */
export function resolveMissionFailure(
  missionId: number,
  campaign: CampaignData,
  outcome: MissionOutcome
): FailureResolution {
  const causeMap: Record<MissionOutcome, [string, number]> = {
    playing: ["MISSION ABORTED", 1],
    victory: ["", 1],
    failed: ["MISSION FAILED", 1],
    crashed_land: ["STRUCK THE EARTH", 2],
    crashed_water: ["LOST TO THE DEEP", 2],
    rider_killed: ["KNIGHT FALLEN IN BATTLE", 3],
    mount_killed: ["DRAGON MOUNT SLAIN", 4],
  };
  const [causeTitle, causeIdx] = causeMap[outcome];
  return {
    missionId,
    causeTitle,
    causeText: campaign.game_records[causeIdx] ?? "",
    failureText: campaign.game_records[5 + missionId] ?? "Your mission has ended in defeat.",
  };
}

// --- LocalStorage Save Roster ---

export function loadSavedKnights(): KnightSave[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as KnightSave[]) : [];
  } catch {
    return [];
  }
}

export function upsertSavedKnight(save: KnightSave): KnightSave[] {
  const list = loadSavedKnights().filter((s) => s.id !== save.id);
  list.unshift({ ...save, updatedAt: Date.now() });
  const trimmed = list.slice(0, 12);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
  return trimmed;
}

export function deleteSavedKnight(id: string): KnightSave[] {
  const list = loadSavedKnights().filter((s) => s.id !== id);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
  return list;
}
