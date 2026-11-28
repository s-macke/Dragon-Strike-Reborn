import type { GameData, MissionDef } from "../assets/types";
import { decodeBase64Bytes, DosRng, toI16, toU16, TrigTables } from "./math";
import { MissionTerrain } from "./terrain";

export const MAX_ENTITIES = 20;
export const MAX_STAMINA = 0x2e00; // 11,776
export const MAX_BREATH_METER = 0xb4; // 180

export type MissionOutcome =
  | "playing"
  | "victory"
  | "failed"
  | "crashed_land"
  | "crashed_water"
  | "rider_killed"
  | "mount_killed";

export type SfxKind =
  | "breath_lightning"
  | "breath_frost"
  | "breath_fire"
  | "breath_gas"
  | "lance_hit"
  | "sword_hit"
  | "claw_hit"
  | "bite_hit"
  | "sting_hit"
  | "archers"
  | "explosion"
  | "enemy_slain"
  | "crash"
  | "landed"
  | "heal"
  | "warning";

export interface ControlInput {
  pitchUp: boolean;
  pitchDown: boolean;
  bankLeft: boolean;
  bankRight: boolean;
  /** Optional analog stick/mouse axes in [-1..+1] (0 = neutral). */
  analogPitch: number;
  analogRoll: number;
  levelWings: boolean;
  throttleUp: boolean;
  throttleDown: boolean;
  firePrimary: boolean;
  fireSecondary: boolean;
  healRider: boolean;
  healMount: boolean;
  lanceUp: boolean;
  lanceDown: boolean;
  lanceLeft: boolean;
  lanceRight: boolean;
  lanceCenter: boolean;
  /** Optional direct reticle target (from mouse in Lance Aim mode). */
  directReticle: { x: number; y: number } | null;
  lookDir: number | null; // 0x0000 Front, 0x4000 Right, 0x8000 Rear, 0xC000 Left
}

export function emptyControlInput(): ControlInput {
  return {
    pitchUp: false,
    pitchDown: false,
    bankLeft: false,
    bankRight: false,
    analogPitch: 0,
    analogRoll: 0,
    levelWings: false,
    throttleUp: false,
    throttleDown: false,
    firePrimary: false,
    fireSecondary: false,
    healRider: false,
    healMount: false,
    lanceUp: false,
    lanceDown: false,
    lanceLeft: false,
    lanceRight: false,
    lanceCenter: false,
    directReticle: null,
    lookDir: null,
  };
}

export interface PlayerProfile {
  level: number;
  order: number; // 0=Crown, 1=Sword, 2=Rose
  mountTier: number; // 0..5
  riderHp: number;
  riderMaxHp: number;
  mountHp: number;
  itemsMask: number; // DS:0x1ECA
  ointments: number; // DS:0x1ECC
}

export function defaultNewGameProfile(): PlayerProfile {
  // Matches MAIN.EXE FUN_1000_8073
  return {
    level: 0,
    order: 0,
    mountTier: 0, // Young Bronze (Sirdar)
    riderHp: 18,
    riderMaxHp: 18,
    mountHp: 144,
    itemsMask: 0x0003, // Crystal Ball + Target Arrow
    ointments: 3,
  };
}

export function defaultDemoProfile(): PlayerProfile {
  // Matches MAIN.EXE FUN_1000_80b5
  return {
    level: 8,
    order: 2,
    mountTier: 4, // Young Gold (Dolce)
    riderHp: 80,
    riderMaxHp: 80,
    mountHp: 168,
    itemsMask: 0x010b,
    ointments: 3,
  };
}

/** Build a campaign-appropriate profile for a given mission, with optional explicit mount tier override (0..5). */
export function profileForMission(
  gameData: GameData,
  missionId: number,
  mountTierOverride: number | null = null
): PlayerProfile {
  if (missionId === 0 && mountTierOverride === null) {
    return defaultDemoProfile();
  }
  // Campaign progression across Orders: Crown (M01-07 Bronze), Sword (M08-14 Silver), Rose (M15-23 Gold)
  const autoTier =
    missionId === 0
      ? 4
      : missionId <= 3
        ? 0
        : missionId <= 7
          ? 1
          : missionId <= 10
            ? 2
            : missionId <= 14
              ? 3
              : missionId <= 18
                ? 4
                : 5;

  const mountTier = mountTierOverride !== null ? Math.max(0, Math.min(5, mountTierOverride)) : autoTier;
  const order = mountTier < 2 ? 0 : mountTier < 4 ? 1 : 2;
  const level = Math.min(10, Math.max(0, mountTier * 2));
  const riderMaxHp = 18 + level * 8;
  const tierDef = gameData.mount_tiers[mountTier];
  const mountHp = tierDef ? tierDef.max_hp : 144;
  // Scale magic gear naturally with tier
  let itemsMask = 0x0003; // Crystal Ball + Target Arrow
  if (mountTier >= 1) itemsMask |= 0x000c; // Ring of Protection + Featherfall
  if (mountTier >= 2) itemsMask |= 0x0110; // Cloak of Protection + Wyrmsbane
  if (mountTier >= 4) itemsMask |= 0x0600; // Wyrmslayer + Plate of Solamnus
  if (mountTier >= 5) itemsMask |= 0x1000; // Shield of Invulnerability

  return {
    level,
    order,
    mountTier,
    riderHp: riderMaxHp,
    riderMaxHp,
    mountHp,
    itemsMask,
    ointments: 3 + Math.min(3, Math.floor(mountTier / 2)),
  };
}

export interface SimSettings {
  hardcoreWyvernPoison: boolean;
  scoutMode: boolean;
}

export interface EntityState {
  slot: number;
  active: number; // 0=inactive, 1=visible/active, 2=active
  typeId: number; // 0..12 creature, 30..44 projectile, 60..79 structure
  /** 16.16 fixed-point represented as floating world units for exact sub-unit accumulation. */
  x: number;
  y: number;
  z: number;
  yaw: number; // uint16 BAM16 (0=N, 0x4000=E, 0x8000=S, 0xC000=W)
  pitch: number; // int16 BAM16 (-=nose up, +=nose down)
  roll: number; // int16 BAM16 (+=bank right, -=bank left)
  speed: number; // uint16
  pitchRate: number;
  rollRate: number;
  maxSpeed: number;
  agl: number; // exact height above terrain (DS:0x1386)
  camDist: number; // approximate distance to camera (DS:0x12E6)
  // AD&D stats
  team: number;
  ac: number;
  saveVsBreath: number;
  hp: number;
  maxHp: number;
  thac0: number;
  breathDice: number;
  damageBonus: number;
  // Projectile & animation state
  projSize: number; // DS:0x1E2A for projectiles
  projMaxSize: number; // DS:0x1E3E for projectiles
  projDecelFlag: boolean;
  projLifetime: number; // DS:0x1E7A for projectiles
  breathMeter: number; // DS:0x1E7A (0..180) for creatures
  animFrame: number; // DS:0x1EA2 (0..8)
  destroyed: boolean; // structure destroyed variant 8
  // AI VM state
  scriptPc: number;
  savedPc: number;
  maneuverState: number; // 0=main, 1=atk, 2=evade, 3=repulse, 4=paralyze, 5=edge, 6=falling
  meleeCooldown: number; // DS:0x1EB6
  waitTimer: number; // DS:0x2151
  auxTimer: number; // DS:0x2179
  // Lance hit latch (MATH.EXE DS:0x168A)
  lanceLatched: boolean;
}

export interface EntityPoseSnapshot {
  slot: number;
  active: number;
  typeId: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  animFrame: number;
  projSize: number;
  destroyed: boolean;
  hp: number;
  maxHp: number;
}

export interface WorldState {
  gameData: GameData;
  mission: MissionDef;
  missionId: number;
  terrain: MissionTerrain;
  trig: TrigTables;
  rng: DosRng;
  aiPool: Uint8Array;
  settings: SimSettings;

  tickCount: number;
  subTick4: number; // DAT_1000_599d (0..3)
  wingAnimTimer: number;

  entities: EntityState[];
  // Player rider & global state
  level: number;
  order: number;
  mountTier: number;
  riderHp: number;
  riderMaxHp: number;
  riderAc: number;
  riderThac0: number;
  riderSave: number;
  riderSaveBonus: number;
  swordDice: [number, number];
  swordBonus: number;
  itemsMask: number;
  ointments: number;

  stamina: number; // DS:0x1ECF (0..0x2E00)
  fatigueFlag: boolean; // CS:0x4987
  autoLevelWings: boolean; // CS:0x01B4
  lockControls: boolean; // DS:0x1DD8
  demoAutopilot: boolean; // DS:0x12E4
  playerFallingUi: boolean; // DS:0x011D
  fallCountdown: number; // DS:0x0127
  mapEdgeFlag: boolean; // DS:0x0123
  eventFlag125: boolean; // DS:0x0125
  lookDir: number; // DS:0x1DD4 (0x0000/0x4000/0x8000/0xC000)

  lanceCursorX: number; // DS:0x2238 (-108..+107, default -20)
  lanceCursorY: number; // DS:0x223A (-44..+43, default +10)
  queuedLanceDamage: number; // DS:0x0145
  queuedLanceTarget: number; // DS:0x0147

  healRiderDebounce: number;
  healMountDebounce: number;
  breathDebounce: number;
  archerCooldown: number;
  archerArrowSprite: number; // MAIN.EXE CS:0x94 (0=none, 0x0D=front, 0x0E=right, 0x8E=left mirrored)
  archerArrowTimer: number; // MAIN.EXE CS:0x96 (20 ticks)
  randGateCooldown: number;
  spawnedThisTick: boolean;

  pendingKills: number; // DS:0x14A4
  missionKills: number; // DS:0x1ECD
  structuresDestroyed: number; // DS:0x21D8

  statusMsgId: number; // DS:0x014E
  statusMsgText: string;
  statusMsgTimer: number; // DS:0x014C
  outcome: MissionOutcome;

  sfxQueue: SfxKind[];
}

export function createEmptyEntity(slot: number): EntityState {
  return {
    slot,
    active: 0,
    typeId: 0,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    speed: 0,
    pitchRate: 128,
    rollRate: 128,
    maxSpeed: 1536,
    agl: 40,
    camDist: 0,
    team: 0,
    ac: 0,
    saveVsBreath: 12,
    hp: 0,
    maxHp: 0,
    thac0: 10,
    breathDice: 0,
    damageBonus: 0,
    projSize: 1,
    projMaxSize: 45,
    projDecelFlag: false,
    projLifetime: 0,
    breathMeter: MAX_BREATH_METER,
    animFrame: 0,
    destroyed: false,
    scriptPc: 0,
    savedPc: 0,
    maneuverState: 0,
    meleeCooldown: 0,
    waitTimer: 0,
    auxTimer: 0,
    lanceLatched: false,
  };
}

/** Compute Rider AC, THAC0, Save vs Breath, and Sword stats from itemsMask (MAIN.EXE:0x2DB5..0x2F12). */
export function computeRiderStats(
  gameData: GameData,
  level: number,
  itemsMask: number
): { ac: number; thac0: number; save: number; saveBonus: number; swordDice: [number, number]; swordBonus: number } {
  let ac = 8;
  let save = gameData.rider_save_table[Math.min(level, gameData.rider_save_table.length - 1)] ?? 20;
  let saveBonus = 0;
  let thac0 = 21 - ((Math.max(0, level - 1)) & ~1);

  const hasPlateSolamnus = (itemsMask & 0x0400) !== 0;
  const hasFinePlate = (itemsMask & 0x0800) !== 0;
  const hasShield = (itemsMask & 0x1000) !== 0;

  if ((itemsMask & 0x0004) !== 0) {
    // Ring of Protection
    save -= 2;
    saveBonus -= 2;
    if (!hasPlateSolamnus && !hasFinePlate) ac -= 2;
  }
  if ((itemsMask & 0x0010) !== 0) {
    // Cloak of Protection
    if (!hasPlateSolamnus && !hasFinePlate && !hasShield) {
      save -= 2;
      saveBonus -= 2;
      ac -= 2;
    }
  }
  if ((itemsMask & 0x0100) !== 0 && (itemsMask & 0x0200) === 0) {
    thac0 -= 3; // Wyrmsbane
  }
  if ((itemsMask & 0x0200) !== 0) {
    thac0 -= 5; // Wyrmslayer
    save -= 2;
  }
  if (hasPlateSolamnus) {
    ac -= 10;
  } else if (hasFinePlate) {
    ac -= 8;
  }
  if (hasShield) {
    ac -= 5;
    save -= 2;
  }

  return { ac, thac0, save, saveBonus, swordDice: [1, 12], swordBonus: 3 };
}

export function setStatusMsg(world: WorldState, msgId: number, duration = 120): void {
  world.statusMsgId = msgId;
  world.statusMsgTimer = duration;
  const entry = world.gameData.status_messages[msgId];
  world.statusMsgText = entry ? entry.text : "";
}

export function createWorld(
  gameData: GameData,
  missionId: number,
  profile?: PlayerProfile,
  settings: SimSettings = { hardcoreWyvernPoison: false, scoutMode: false }
): WorldState {
  const mission = gameData.missions[missionId] ?? gameData.missions[1];
  const prof = profile ?? profileForMission(gameData, missionId);
  const krynnBytes = decodeBase64Bytes(gameData.krynn_heightmap_b64);
  const terrain = new MissionTerrain(
    krynnBytes,
    gameData.krynn_width,
    gameData.krynn_height,
    mission.map_center.x,
    mission.map_center.y
  );
  const trig = new TrigTables(gameData.sin_q15, gameData.cos_q15);
  const rng = new DosRng(gameData.rng_table);
  const aiPool = decodeBase64Bytes(gameData.ai.pool_b64);
  const riderStats = computeRiderStats(gameData, prof.level, prof.itemsMask);

  const entities: EntityState[] = [];
  for (let i = 0; i < MAX_ENTITIES; i++) {
    entities.push(createEmptyEntity(i));
  }

  // Load mission entities into even slots (0, 2, 4, ... matching MAIN.EXE:0x63a0 `uVar8 = uVar8*2 + 4` -> odd slots are projectile slots!)
  for (let i = 0; i < mission.entities.length; i++) {
    const src = mission.entities[i];
    const slot = i * 2;
    if (slot >= MAX_ENTITIES) break;
    const ent = entities[slot];
    ent.active = 1;
    ent.x = src.pos.x;
    ent.y = src.pos.y;
    ent.z = src.pos.z;
    ent.yaw = toU16(src.rot.yaw);
    ent.pitch = toI16(src.rot.pitch);
    ent.roll = toI16(src.rot.roll);
    ent.speed = settings.scoutMode && slot !== 0 ? 0 : src.speed;
    const sid = settings.scoutMode && slot !== 0 ? 0x2e : src.ai_script_id;
    const pc = gameData.ai.script_offsets[sid] ?? 0;
    ent.scriptPc = pc;
    ent.savedPc = pc;
    ent.team = src.team;
    ent.ac = src.ac;
    // Verified mapping from docs/formats/missions.md:
    // JSON field 'thac0' (offset 0x12) = save_vs_breath; JSON field 'stat_b20' (offset 0x14) = thac0!
    ent.saveVsBreath = src.thac0;
    ent.hp = src.hp;
    ent.maxHp = src.hp;
    ent.thac0 = src.stat_b20;
    ent.breathDice = src.breath_dmg;
    ent.damageBonus = src.melee_dmg;
    ent.typeId = src.type_id;
    ent.breathMeter = MAX_BREATH_METER;
    ent.agl = 40;

    if (src.type_id < 60) {
      const cdef = gameData.creatures[src.type_id];
      if (cdef) {
        ent.pitchRate = cdef.pitch_rate;
        ent.rollRate = cdef.roll_rate;
        ent.maxSpeed = cdef.max_speed;
      }
      if (settings.scoutMode && slot !== 0) {
        ent.active = 0;
      }
    } else {
      ent.pitchRate = 0;
      ent.rollRate = 10;
      ent.maxSpeed = 0x300;
    }
  }

  // Apply player mount stats (MAIN.EXE FUN_1000_4b71)
  const player = entities[0];
  const tier = gameData.mount_tiers[Math.min(prof.mountTier, gameData.mount_tiers.length - 1)];
  if (tier) {
    player.ac = tier.ac;
    player.saveVsBreath = tier.save_vs_breath;
    player.maxHp = tier.max_hp;
    player.hp = Math.min(prof.mountHp, tier.max_hp);
    player.thac0 = tier.thac0;
    player.breathDice = tier.breath_dice;
    player.damageBonus = tier.damage_bonus;
    player.typeId = tier.type_id;
    const cdef = gameData.creatures[tier.type_id];
    if (cdef) {
      player.pitchRate = cdef.pitch_rate;
      player.rollRate = cdef.roll_rate;
      player.maxSpeed = settings.scoutMode ? 0x6000 : cdef.max_speed;
    }
  }

  // Compute initial AGL (and lift any underground/ground-clipping AI creature spawns such as M15 Vingaard Run)
  for (const ent of entities) {
    if (ent.active) {
      const groundY = terrain.sampleGroundY(ent.x, ent.z);
      if (ent.slot >= 2 && ent.typeId < 30) {
        const minSpawnY = groundY + (ent.speed > 0 ? 60 : 40);
        if (ent.y < minSpawnY) {
          ent.y = minSpawnY;
        }
      }
      ent.agl = Math.round(ent.y - groundY);
    }
  }

  return {
    gameData,
    mission,
    missionId,
    terrain,
    trig,
    rng,
    aiPool,
    settings,
    tickCount: 0,
    subTick4: 0,
    wingAnimTimer: 4,
    entities,
    level: prof.level,
    order: prof.order,
    mountTier: prof.mountTier,
    riderHp: prof.riderHp,
    riderMaxHp: prof.riderMaxHp,
    riderAc: riderStats.ac,
    riderThac0: riderStats.thac0,
    riderSave: riderStats.save,
    riderSaveBonus: riderStats.saveBonus,
    swordDice: riderStats.swordDice,
    swordBonus: riderStats.swordBonus,
    itemsMask: prof.itemsMask,
    ointments: prof.ointments,
    stamina: MAX_STAMINA,
    fatigueFlag: false,
    autoLevelWings: false,
    lockControls: false,
    demoAutopilot: missionId === 0,
    playerFallingUi: false,
    fallCountdown: 0,
    mapEdgeFlag: false,
    eventFlag125: false,
    lookDir: 0,
    lanceCursorX: -20,
    lanceCursorY: 10,
    queuedLanceDamage: 0,
    queuedLanceTarget: 0,
    healRiderDebounce: 0,
    healMountDebounce: 0,
    breathDebounce: 0,
    archerCooldown: 0,
    archerArrowSprite: 0,
    archerArrowTimer: 0,
    randGateCooldown: 0,
    spawnedThisTick: false,
    pendingKills: 0,
    missionKills: 0,
    structuresDestroyed: 0,
    statusMsgId: 15,
    statusMsgText: "PREPARE YOURSELF",
    statusMsgTimer: 15,
    outcome: "playing",
    sfxQueue: [],
  };
}

export function snapshotPoses(world: WorldState): EntityPoseSnapshot[] {
  return world.entities.map((e) => ({
    slot: e.slot,
    active: e.active,
    typeId: e.typeId,
    x: e.x,
    y: e.y,
    z: e.z,
    yaw: e.yaw,
    pitch: e.pitch,
    roll: e.roll,
    animFrame: e.animFrame,
    projSize: e.projSize,
    destroyed: e.destroyed,
    hp: e.hp,
    maxHp: e.maxHp,
  }));
}
