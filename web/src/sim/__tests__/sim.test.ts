import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import campaignJson from "../../../public/assets/campaign.json";
import gameDataJson from "../../../public/assets/game_data.json";
import modelsJson from "../../../public/assets/models.json";
import {
  buildCampaignData,
  buildGameData,
  buildModelsBundle,
  convertMusToMidi,
  parseWestwoodSndNames,
  validateDosFiles,
} from "../../assets/dosDecoders";
import type { CampaignData, GameData, ModelsBundle } from "../../assets/types";
import {
  acceptOrderInvitation,
  createNewKnight,
  getPendingOrderInvitation,
  resolveMissionFailure,
  resolveMissionVictory,
} from "../../campaign/CampaignState";
import { checkStructureCollision } from "../collision";
import {
  applyQueuedLanceHit,
  checkProjectileHits,
  damageEntity,
  isImmuneToBreath,
  performArchers,
  registerLanceStrike,
  spawnBreathProjectile,
} from "../combat";
import { DragonStrikeEngine } from "../engine";
import { octantDist3d, toU16 } from "../math";
import {
  createWorld,
  defaultNewGameProfile,
  emptyControlInput,
  MAX_STAMINA,
} from "../world";

function loadExportedGameData(): GameData {
  return gameDataJson as unknown as GameData;
}

describe("DragonStrike Exact DOS 36.413 Hz Simulation", () => {
  const gameData = loadExportedGameData();

  it("loads all 24 missions and clamps KRYNN sea level correctly", () => {
    expect(gameData.missions.length).toBe(24);
    const w = createWorld(gameData, 1);
    // Sea cells clamp to 0; land cells are >= 0 and multiples of 256 at grid corners
    for (let r = 0; r < 64; r += 8) {
      for (let c = 0; c < 64; c += 8) {
        const y = w.terrain.elevAt(c, r);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y % 256).toBe(0);
      }
    }
    // Mission 01 Watchtower is slot 4 (index 2 in MISSION.DAT) on elevated land near (-19456, 768, 1023)
    const wt = w.entities[4];
    expect(wt.typeId).toBe(60);
    const groundAtTower = w.terrain.sampleGroundY(wt.x, wt.z);
    expect(groundAtTower).toBeGreaterThan(0);
  });

  it("implements bank-to-turn yaw, steep-bank slip, dive overspeed, and climb stamina stall", () => {
    const engine = new DragonStrikeEngine(gameData, 1);
    const w = engine.world;
    const p = w.entities[0];
    // Place player in open air with unlocked controls
    w.lockControls = false;
    p.scriptPc = gameData.ai.script_offsets[0x2e]; // idle
    p.x = 0;
    p.y = 4000;
    p.z = 0;
    p.yaw = 0;
    p.pitch = 0;
    p.roll = 0x1000; // Steep right bank (> 0x0700)
    p.speed = p.maxSpeed;

    const yBefore = p.y;
    const yawBefore = p.yaw;
    engine.stepOneTick(emptyControlInput());
    expect(p.yaw).toBe(toU16(yawBefore + (0x1000 >> 4)));
    expect(p.y).toBeLessThan(yBefore); // steep-bank altitude slip

    // Dive overspeed up to 125% maxSpeed
    p.roll = 0;
    p.pitch = 0x2000; // nose down
    for (let i = 0; i < 40; i++) engine.stepOneTick(emptyControlInput());
    expect(p.speed).toBeGreaterThan(p.maxSpeed);
    expect(p.speed).toBeLessThanOrEqual(p.maxSpeed + (p.maxSpeed >> 2));

    // Climb stamina drain -> fatigue stall -> recovery at >= 0x0400
    p.pitch = -0x2400; // steep climb
    w.stamina = 60;
    for (let i = 0; i < 20; i++) engine.stepOneTick(emptyControlInput());
    expect(w.fatigueFlag).toBe(true);
    expect(w.statusMsgId).toBe(62); // "I MUST REST NOW."
    expect(w.statusMsgText).toBe("I MUST REST NOW.");

    // Level out -> stamina recovers until >= 0x0400 clears fatigueFlag
    p.pitch = 0;
    for (let i = 0; i < 160; i++) engine.stepOneTick(emptyControlInput());
    expect(w.stamina).toBeGreaterThanOrEqual(0x0400);
    expect(w.fatigueFlag).toBe(false);
    expect(w.stamina).toBeLessThanOrEqual(MAX_STAMINA);
  });

  it("distinguishes safe slow landing from high-speed terrain crash & triggers map-edge autopilot", () => {
    const engine = new DragonStrikeEngine(gameData, 1);
    const w = engine.world;
    const p = w.entities[0];
    w.lockControls = false;
    p.scriptPc = gameData.ai.script_offsets[0x2e];

    // Safe landing: slow speed (<= maxSpeed/2 and <= 0x300) near ground
    const gY = w.terrain.sampleGroundY(p.x, p.z);
    p.y = gY + 5;
    p.speed = 0x200;
    p.pitch = 0;
    p.roll = 0;
    engine.stepOneTick(emptyControlInput());
    expect(w.outcome).toBe("playing");
    expect(p.speed).toBe(0);
    expect(w.statusMsgId).toBe(8); // "YOU HAVE LANDED"

    // High-speed crash
    p.y = gY + 5;
    p.speed = 0x500;
    engine.stepOneTick(emptyControlInput());
    expect(w.outcome === "crashed_land" || w.outcome === "crashed_water").toBe(true);

    // Map edge clamp (+-31743) & autopilot turnback
    const e2 = new DragonStrikeEngine(gameData, 1);
    const w2 = e2.world;
    const p2 = w2.entities[0];
    w2.lockControls = false;
    p2.scriptPc = gameData.ai.script_offsets[0x2e];
    p2.x = 31740;
    p2.y = 4000;
    p2.z = 0;
    p2.yaw = 0x4000; // East (+X)
    p2.speed = 0x800;
    e2.stepOneTick(emptyControlInput());
    expect(p2.x).toBe(0x7bff);
    expect(p2.maneuverState).toBe(5);
    // SYS_MAP_EDGE_TURNBACK (0x0054) executes its first 6-byte op on the same tick -> 0x005A
    expect(p2.scriptPc).toBe(0x005a);
  });

  it("enforces exact 3D structure AABBs (Watchtower 60, Fortress 65 courtyard, Gatehouse 66 arch)", () => {
    const w = createWorld(gameData, 1);
    const p = w.entities[0];
    const st = w.entities[4]; // Watchtower (type 60)

    // Inside Watchtower [-60..60, 0..200, -60..60] in render units (dx*2, dy, dz*2)
    p.x = st.x;
    p.y = st.y + 100;
    p.z = st.z;
    expect(checkStructureCollision(w, p)).toBe(4);

    // Above Watchtower (y > 200) -> clear
    p.y = st.y + 250;
    expect(checkStructureCollision(w, p)).toBe(-1);

    // Fortress (type 65): open courtyard at center (0, 100, 0) is flyable, wall at rx=-850 collides
    st.typeId = 65;
    p.x = st.x;
    p.y = st.y + 100;
    p.z = st.z;
    expect(checkStructureCollision(w, p)).toBe(-1);

    p.x = st.x - 425; // rx = -850 inside West wall [-900..-800]
    p.y = st.y + 100;
    p.z = st.z;
    expect(checkStructureCollision(w, p)).toBe(4);

    // Gatehouse (type 66): fly-under arch gap at (rx=40, ry=40, rz=0) is clear!
    st.typeId = 66;
    p.x = st.x + 20; // rx = +40 (inside 0..80 arch gap)
    p.y = st.y + 40; // below lintel (y < 80)
    p.z = st.z;
    expect(checkStructureCollision(w, p)).toBe(-1);

    // Above the arch gap (ry=100, hitting lintel 80..120) -> collides
    p.y = st.y + 100;
    expect(checkStructureCollision(w, p)).toBe(4);
  });

  it("enforces AD&D combat rules: Dragonlance damage, Death Dragon immunities, Bronze/Silver gases, Featherfall", () => {
    const w = createWorld(gameData, 1);
    const p = w.entities[0];
    const enemy = w.entities[2]; // White Dragon (type 3)
    enemy.active = 1;
    enemy.hp = 500;
    enemy.maxHp = 500;

    // 1. Dragonlance damage = mount_current_HP + rider_current_HP + 4
    w.lookDir = 0;
    const expectedLance = p.hp + w.riderHp + 4;
    registerLanceStrike(w, 2);
    expect(w.queuedLanceDamage).toBe(expectedLance);
    applyQueuedLanceHit(w);
    expect(enemy.hp).toBe(500 - expectedLance);

    // 2. Death Dragon (type 11) is immune to ALL breath weapons and takes half physical damage
    enemy.typeId = 11;
    enemy.hp = 200;
    expect(isImmuneToBreath(w, enemy, 30)).toBe(true); // Bronze lightning
    expect(isImmuneToBreath(w, enemy, 34)).toBe(true); // Gold fire
    damageEntity(w, 0, 2, 50);
    expect(enemy.hp).toBe(175); // halved!

    // 3. White Dragon (type 3) is immune to frost (32/36) but NOT fire (34)
    enemy.typeId = 3;
    expect(isImmuneToBreath(w, enemy, 36)).toBe(true);
    expect(isImmuneToBreath(w, enemy, 32)).toBe(true);
    expect(isImmuneToBreath(w, enemy, 34)).toBe(false);

    // 4. Bronze Repulsion Gas (proj 31) switches enemy to SYS_REPULSION_FLEE (0x0046)
    p.typeId = 0; // Bronze
    p.breathMeter = 180;
    enemy.x = p.x;
    enemy.y = p.y;
    enemy.z = p.z;
    enemy.maneuverState = 0;
    expect(spawnBreathProjectile(w, p, true)).toBe(true);
    const proj = w.entities[1];
    expect(proj.typeId).toBe(31);
    checkProjectileHits(w, proj);
    expect(enemy.scriptPc).toBe(0x0046);
    expect(enemy.maneuverState).toBe(3);

    // 5. Silver Paralyzing Gas (proj 33) switches enemy to SYS_PARALYZED_GAS (0x0020)
    p.typeId = 1; // Silver
    p.breathMeter = 180;
    enemy.maneuverState = 0;
    expect(spawnBreathProjectile(w, p, true)).toBe(true);
    expect(w.entities[1].typeId).toBe(33);
    checkProjectileHits(w, w.entities[1]);
    expect(enemy.scriptPc).toBe(0x0020);
    expect(enemy.maneuverState).toBe(4);

    // 6. Ring of Featherfall (itemsMask bit 0x0008) slows fall speed to 256 (opcode 9)
    const prof = defaultNewGameProfile();
    prof.itemsMask |= 0x0008;
    const engine = new DragonStrikeEngine(gameData, 1, prof);
    engine.world.entities[0].scriptPc = 0x000e; // SYS_FALLING_OR_DYING
    engine.world.entities[0].y = 5000;
    engine.world.fallCountdown = 100;
    engine.stepOneTick(emptyControlInput());
    expect(engine.world.entities[0].speed).toBe(256);
  });

  it("soak-tests Mission 01 (2,000 ticks) and reaches BEGIN MISSION at the Watchtower with zero NaNs", () => {
    const engine = new DragonStrikeEngine(gameData, 1);
    const seenMsgs = new Set<string>();
    seenMsgs.add(engine.world.statusMsgText);

    for (let t = 0; t < 2000; t++) {
      engine.stepOneTick(emptyControlInput());
      if (engine.world.statusMsgText) seenMsgs.add(engine.world.statusMsgText);
      const p = engine.world.entities[0];
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(Number.isFinite(p.z)).toBe(true);
    }

    // Mission 01 starts with PREPARE YOURSELF, flies to Watchtower, lands, and unlocks controls with BEGIN MISSION!
    expect(seenMsgs.has("PREPARE YOURSELF")).toBe(true);
    expect(seenMsgs.has("BEGIN MISSION")).toBe(true);
    expect(engine.world.lockControls).toBe(false);
    expect(engine.world.outcome).toBe("playing");
  });

  it("soak-tests Mission 00 (Flying Citadel Demo) for 1,500 ticks cleanly", () => {
    const engine = new DragonStrikeEngine(gameData, 0);
    expect(engine.world.demoAutopilot).toBe(true);
    const seenMsgs = new Set<string>();
    for (let t = 0; t < 1500; t++) {
      engine.stepOneTick(emptyControlInput());
      if (engine.world.statusMsgText) seenMsgs.add(engine.world.statusMsgText);
      for (const e of engine.world.entities) {
        if (e.active) {
          expect(Number.isFinite(e.x)).toBe(true);
          expect(Number.isFinite(e.y)).toBe(true);
          expect(Number.isFinite(e.z)).toBe(true);
        }
      }
    }
    expect(seenMsgs.has("PREPARE YOURSELF")).toBe(true);
    expect(seenMsgs.has("BEGIN MISSION")).toBe(true);
    expect(octantDist3d(100, 0, 0)).toBe(100);
  });

  it("drives the full MAIN.EXE Story Campaign state machine (Crown, Sword & Rose branches, promotions, awards, endings)", () => {
    const campaign = campaignJson as unknown as CampaignData;
    expect(campaign.official_titles[1]).toBe("Snow Blind");
    expect(campaign.official_titles[22]).toBe("Neraka Falls");
    expect(campaign.ranks.length).toBe(32);

    // 1. Crown Path: M01..M03 -> decline Sword -> M04 -> M06 (skips M05!) -> M07 -> M09 (skips M08!) -> M10 Adult Bronze -> M14 Crown Ending!
    let crown = createNewKnight("Sir Sturm", "Sirdar");
    expect(crown.missionId).toBe(1);
    expect(crown.order).toBe(0);
    for (const expectedMid of [1, 2, 3, 4, 6, 7, 9, 10, 11, 12, 13, 14]) {
      expect(crown.missionId).toBe(expectedMid);
      if (expectedMid === 4) {
        const inv = getPendingOrderInvitation(crown, campaign);
        expect(inv?.targetOrder).toBe(1); // Sword invitation before M04!
      }
      const res = resolveMissionVictory(crown, gameData, campaign, 2, crown.ointments);
      crown = res.nextSave;
      if (expectedMid === 9) {
        expect(res.mountUpgrade?.newTier).toBe(1); // Adult Bronze before M10!
      }
      if (expectedMid === 14) {
        expect(res.campaignEnding?.order).toBe("crown");
      }
    }
    expect(crown.completedEnding).toBe("crown");
    expect(crown.rankIdx).toBeGreaterThan(0);

    // 2. Rose Path: M01..M03 -> accept Sword (M05 + Young Silver) -> M06 -> accept Rose (M08 + Young Gold) -> M17 Adult Gold -> M22 Rose Ending!
    let rose = createNewKnight("Sir Huma", "Sirdar");
    for (const mid of [1, 2, 3]) {
      rose = resolveMissionVictory(rose, gameData, campaign, 2, rose.ointments).nextSave;
      expect(rose.missionId).toBe(mid + 1);
    }
    const swordInv = getPendingOrderInvitation(rose, campaign)!;
    expect(swordInv.targetOrder).toBe(1);
    rose = acceptOrderInvitation(rose, swordInv, gameData, "Silvara");
    expect(rose.missionId).toBe(5); // Sword Quest
    expect(rose.mountTier).toBe(2); // Young Silver

    rose = resolveMissionVictory(rose, gameData, campaign, 4, rose.ointments).nextSave;
    expect(rose.missionId).toBe(6);
    rose = resolveMissionVictory(rose, gameData, campaign, 5, rose.ointments).nextSave;
    expect(rose.missionId).toBe(7);

    const roseInv = getPendingOrderInvitation(rose, campaign)!;
    expect(roseInv.targetOrder).toBe(2);
    rose = acceptOrderInvitation(rose, roseInv, gameData, "Dolce");
    expect(rose.missionId).toBe(8); // Rose Quest
    expect(rose.mountTier).toBe(4); // Young Gold

    for (const expectedMid of [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]) {
      expect(rose.missionId).toBe(expectedMid);
      const res = resolveMissionVictory(rose, gameData, campaign, 3, rose.ointments);
      rose = res.nextSave;
      if (expectedMid === 16) {
        expect(res.mountUpgrade?.newTier).toBe(5); // Adult Gold before M17!
      }
      if (expectedMid === 22) {
        expect(res.campaignEnding?.order).toBe("rose");
      }
    }
    expect(rose.completedEnding).toBe("rose");

    // 3. Failure debriefing text resolves cleanly
    const fail = resolveMissionFailure(1, campaign, "crashed_land");
    expect(fail.failureText.length).toBeGreaterThan(10);
  });

  it("keeps living AI creatures above terrain while allowing dying and paralyzed enemies to crash", () => {
    // 1. All active AI creatures across all 24 missions spawn cleanly above terrain (including M15 Vingaard Run)
    for (let mid = 0; mid < gameData.missions.length; mid++) {
      const w = createWorld(gameData, mid);
      for (const e of w.entities) {
        if (e.active && e.slot >= 2 && e.typeId < 30) {
          expect(e.agl).toBeGreaterThanOrEqual(e.speed > 0 ? 60 : 40);
        }
      }
    }

    // 2. Living AI creature in a steep dive (attack maneuver) clamps at MIN_AI_TERRAIN_AGL (60) and pulls nose up
    const engine = new DragonStrikeEngine(gameData, 15);
    const w = engine.world;
    const drake = w.entities[2];
    w.lockControls = false;
    w.entities[0].scriptPc = gameData.ai.script_offsets[0x2e];
    w.entities[0].y = 8000;
    drake.active = 1;
    drake.hp = 100;
    drake.speed = 1200;
    drake.pitch = 0x2000; // steep nose-down dive
    drake.maneuverState = 1; // attack maneuver
    drake.scriptPc = gameData.ai.script_offsets[0x2e]; // idle so pitch change is purely from floor guard
    drake.y = w.terrain.sampleGroundY(drake.x, drake.z) + 65;

    for (let t = 0; t < 20; t++) {
      engine.stepOneTick(emptyControlInput());
      expect(drake.agl).toBeGreaterThanOrEqual(60);
    }
    expect(drake.pitch).toBeLessThan(0x2000);

    // 3. Dying creature (SYS_FALLING_OR_DYING 0x000E) falls below AGL 0 and despawns cleanly
    drake.hp = 0;
    drake.animFrame = 8;
    drake.maneuverState = 6;
    drake.scriptPc = 0x000e;
    drake.y = w.terrain.sampleGroundY(drake.x, drake.z) + 20;
    for (let t = 0; t < 80 && drake.active !== 0; t++) {
      engine.stepOneTick(emptyControlInput());
    }
    expect(drake.active).toBe(0);

    // 4. Silver-paralyzed creature (SYS_PARALYZED_GAS 0x0020) also falls below AGL 0 and despawns cleanly
    const drake2 = w.entities[4];
    drake2.active = 1;
    drake2.hp = 100;
    drake2.animFrame = 0;
    drake2.maneuverState = 4;
    drake2.scriptPc = 0x0020;
    drake2.pitch = 0;
    drake2.speed = 1000;
    drake2.y = w.terrain.sampleGroundY(drake2.x, drake2.z) + 20;
    for (let t = 0; t < 160 && drake2.active !== 0; t++) {
      engine.stepOneTick(emptyControlInput());
    }
    expect(drake2.active).toBe(0);
    expect(w.statusMsgId).toBe(41); // "ENEMY HAS CRASHED!"

    // 5. Ground/Citadel Archers (MAIN.EXE:0x55AF) pick directional SHAPES.CMP arrow sprites (0x0D/0x0E/0x8E)
    const archW = createWorld(gameData, 7); // M07 Pincushion (5 Dragonarmy Camps)
    const ap = archW.entities[0];
    const camp = archW.entities[2];
    ap.x = 0;
    ap.z = 0;
    ap.yaw = 0; // facing North (+Z)

    camp.x = 0;
    camp.z = 500; // straight ahead
    performArchers(archW, camp);
    expect(archW.archerArrowSprite).toBe(0x0d);
    expect(archW.archerArrowTimer).toBe(20);
    expect(archW.statusMsgText).toBe("ARCHERS!");

    camp.x = 500;
    camp.z = 0; // to the right (+X)
    performArchers(archW, camp);
    expect(archW.archerArrowSprite).toBe(0x0e);

    camp.x = -500;
    camp.z = 0; // to the left (-X)
    performArchers(archW, camp);
    expect(archW.archerArrowSprite).toBe(0x8e);
  });

  it("decodes original MS-DOS data/ files in pure TypeScript identically to Python export_web_assets.py", () => {
    const dataDir = path.resolve(__dirname, "../../../../data");
    const files = new Map<string, Uint8Array>();
    for (const name of fs.readdirSync(dataDir)) {
      const full = path.join(dataDir, name);
      if (fs.statSync(full).isFile()) {
        files.set(name.toUpperCase(), new Uint8Array(fs.readFileSync(full)));
      }
    }
    expect(validateDosFiles(files)).toEqual([]);

    const decodedGame = buildGameData(files);
    const decodedModels = buildModelsBundle(files);
    const decodedCampaign = buildCampaignData(files);

    expect(decodedGame.pal0).toEqual(gameData.pal0);
    expect(decodedGame.terrain_themes).toEqual(gameData.terrain_themes);
    expect(decodedGame.krynn_heightmap_b64).toBe(gameData.krynn_heightmap_b64);
    expect(decodedGame.vga_shade_words).toEqual(gameData.vga_shade_words);
    expect(decodedGame.vga_shade_bytes).toEqual(gameData.vga_shade_bytes);
    expect(decodedGame.sin_q15).toEqual(gameData.sin_q15);
    expect(decodedGame.cos_q15).toEqual(gameData.cos_q15);
    expect(decodedGame.creatures).toEqual(gameData.creatures);
    expect(decodedGame.mount_tiers).toEqual(gameData.mount_tiers);
    expect(decodedGame.structure_aabbs).toEqual(gameData.structure_aabbs);
    expect(decodedGame.status_messages).toEqual(gameData.status_messages);
    expect(decodedGame.ai).toEqual(gameData.ai);
    expect(decodedGame.missions.length).toBe(24);
    expect(decodedGame.missions[1].entities).toEqual(gameData.missions[1].entities);

    const expectedModels = modelsJson as unknown as ModelsBundle;
    expect(decodedModels).toEqual(expectedModels);

    const expectedCampaign = campaignJson as unknown as CampaignData;
    expect(decodedCampaign).toEqual(expectedCampaign);

    // Verify all 8 DSTUNE1..8.MUS convert to valid SMF Format 0 MIDI headers
    const instNames = parseWestwoodSndNames(files.get("WESTWOOD.SND")!);
    for (let t = 1; t <= 8; t++) {
      const mid = new Uint8Array(convertMusToMidi(files.get(`DSTUNE${t}.MUS`)!, `DSTUNE${t}`, instNames));
      expect(String.fromCharCode(mid[0], mid[1], mid[2], mid[3])).toBe("MThd");
      expect(mid.byteLength).toBeGreaterThan(64);
    }
  });
});
