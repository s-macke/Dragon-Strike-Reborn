import { withinCubeRadius } from "./collision";
import {
  applyQueuedLanceHit,
  checkProjectileHits,
  findNearestEnemy,
  performArchers,
  performCreatureMelee,
  performKnightSword,
  spawnBreathProjectile,
} from "./combat";
import { atan2Bam16, clamp, octantDist3d, toI16, toU16 } from "./math";
import { setStatusMsg, type EntityState, type WorldState } from "./world";

function readU16(pool: Uint8Array, pc: number): number {
  return pool[pc] | (pool[pc + 1] << 8);
}

function readI16(pool: Uint8Array, pc: number): number {
  return toI16(readU16(pool, pc));
}

/** Bank/yaw steering toward (dx, dz) matching MAIN.EXE:0x5E08. */
function steerYaw(world: WorldState, ent: EntityState, dx: number, dz: number): void {
  const desired = atan2Bam16(dx, dz);
  const diff = toI16(desired - ent.yaw);
  if (diff === 0) {
    ent.roll = 0;
    return;
  }
  const maxBank = world.demoAutopilot ? 0x4000 : 0x1000;
  const targetRoll = clamp(diff >> 1, -maxBank, maxBank);
  const step = ent.rollRate * 8;
  if (targetRoll < ent.roll) {
    ent.roll = Math.max(targetRoll, ent.roll - step);
  } else {
    ent.roll = Math.min(targetRoll, ent.roll + step);
  }
}

/** Direct pitch steering matching MAIN.EXE:0x5DBA. */
function steerPitchDirect(world: WorldState, ent: EntityState, dy: number, horizDist: number): void {
  const desired = clamp(toI16(atan2Bam16(-dy, Math.max(1, horizDist))), -0x2800, 0x2800);
  if (world.lockControls && ent.slot === 0) {
    ent.pitch = desired;
    return;
  }
  const step = ent.pitchRate * 8;
  if (desired < ent.pitch) {
    ent.pitch = Math.max(desired, ent.pitch - step);
  } else {
    ent.pitch = Math.min(desired, ent.pitch + step);
  }
}

/** Gentle pitch + 4x4 terrain peak avoidance matching MAIN.EXE:0x5E6E + 0x5EAF. */
function steerPitchGentle(world: WorldState, ent: EntityState, targetY: number): void {
  let desired = 0;
  if (targetY < ent.y) desired = 0x0400; // nose down gently
  else if (targetY > ent.y) desired = -0x0400; // nose up gently

  // Terrain peak avoidance (0x5EAF): climb if within 500 units of 4x4 peak
  const peakY = world.terrain.sampleLocalPeak4x4(ent.x, ent.z) + 500;
  if (ent.y < peakY) {
    const gap = peakY - ent.y;
    const climbPitch = -clamp((gap >> 4) * 0x40, 0x0400, 0x2800);
    if (climbPitch < desired) desired = climbPitch;
  }

  if (desired < ent.pitch) {
    ent.pitch = Math.max(desired, ent.pitch - ent.pitchRate);
  } else if (desired > ent.pitch) {
    ent.pitch = Math.min(desired, ent.pitch + ent.pitchRate);
  }
}

/** Pick random set bit index (0..15) from 16-bit maneuver mask (MAIN.EXE:0x5F2F). */
function pickMaskBit(world: WorldState, mask: number): number {
  if ((mask & 0xffff) === 0) return 0;
  let bit = world.rng.rollDice(1, 16) - 1;
  for (let i = 0; i < 16; i++) {
    bit = (bit + 1) & 15;
    if ((mask & (1 << bit)) !== 0) return bit;
  }
  return 0;
}

/** Tail danger cone check (MAIN.EXE:0x5C91). */
function isEnemyOnTail(world: WorldState, self: EntityState): boolean {
  const enemySlot = findNearestEnemy(world, self);
  if (enemySlot < 0) return false;
  const enemy = world.entities[enemySlot];
  if (!withinCubeRadius(self, enemy, 0x0200)) return false;

  const dx = self.x - enemy.x;
  const dz = self.z - enemy.z;
  const dy = self.y - enemy.y;
  const yawDiff = toU16(atan2Bam16(dx, dz) - enemy.yaw + 0x0c00);
  if (yawDiff > 0x1800) return false;
  const hDist = Math.hypot(dx, dz);
  const pitchDiff = toU16(atan2Bam16(-dy, Math.max(1, hDist)) - enemy.pitch + 0x1000);
  return pitchDiff <= 0x2000;
}

/** Front attack cone check (MAIN.EXE:0x523E). */
function isEnemyInAttackCone(world: WorldState, self: EntityState): boolean {
  const enemySlot = findNearestEnemy(world, self);
  if (enemySlot < 0) return false;
  const enemy = world.entities[enemySlot];
  if (!withinCubeRadius(self, enemy, 0x0800)) return false;

  const dx = enemy.x - self.x;
  const dz = enemy.z - self.z;
  const dy = enemy.y - self.y;
  const yawDiff = toU16(atan2Bam16(dx, dz) - self.yaw + 0x1000);
  if (yawDiff > 0x2000) return false;
  const hDist = Math.hypot(dx, dz);
  const pitchDiff = toU16(atan2Bam16(-dy, Math.max(1, hDist)) - self.pitch + 0x2000);
  return pitchDiff <= 0x4000;
}

function writeGlobal(world: WorldState, addr: number, val: number): void {
  switch (addr) {
    case 0x011d: world.playerFallingUi = val !== 0; break;
    case 0x0123: world.mapEdgeFlag = val !== 0; break;
    case 0x0125: world.eventFlag125 = val !== 0; break;
    case 0x014c: world.statusMsgTimer = val; break;
    case 0x014e: setStatusMsg(world, val, world.statusMsgTimer || 120); break;
    case 0x12e4: world.demoAutopilot = val !== 0; break;
    case 0x1dd4: world.lookDir = val & 0xc000; break;
    case 0x1dd8: world.lockControls = val !== 0; break;
    case 0x1ecd: world.missionKills = val; break;
    case 0x1ecf: world.stamina = val; break;
    case 0x1fc1: world.entities[0].roll = toI16(val); break;
    case 0x2011: world.entities[0].pitch = toI16(val); break;
    case 0x2039: world.entities[0].speed = val & 0xffff; break;
    default: break;
  }
}

function writeEntityField(ent: EntityState, fieldBase: number, val: number, isAdd: boolean): void {
  const apply = (cur: number) => (isAdd ? cur + val : val);
  switch (fieldBase) {
    case 0x1386: ent.agl = apply(ent.agl); break;
    case 0x1ed1: ent.active = apply(ent.active); break;
    case 0x1fc1: ent.roll = toI16(apply(ent.roll)); break;
    case 0x1fe9: ent.yaw = toU16(apply(ent.yaw)); break;
    case 0x2011: ent.pitch = toI16(apply(ent.pitch)); break;
    case 0x2039: ent.speed = Math.max(0, apply(ent.speed)); break;
    case 0x2061: ent.x = apply(ent.x); break;
    case 0x2089: ent.y = apply(ent.y); break;
    case 0x20b1: ent.z = apply(ent.z); break;
    case 0x2151: ent.waitTimer = Math.max(0, apply(ent.waitTimer)); break;
    case 0x2179: ent.auxTimer = Math.max(0, apply(ent.auxTimer)); break;
    case 0x21a1: ent.maneuverState = apply(ent.maneuverState); break;
    default: break;
  }
}

/**
 * Execute 1 tick of the 55-opcode AI Scripting VM for entity `ent` (MAIN.EXE:0x503B).
 */
export function stepAiScript(world: WorldState, ent: EntityState): void {
  if (ent.active === 0) return;

  // Per-tick timers (0x5047..0x506B)
  if (ent.meleeCooldown > 0) ent.meleeCooldown--;
  if (ent.waitTimer > 0) ent.waitTimer--;
  if (ent.auxTimer > 0) ent.auxTimer--;

  const pool = world.aiPool;
  let pc = ent.scriptPc;
  let guard = 0;

  while (guard++ < 128) {
    if (pc < 0 || pc + 2 > pool.length) break;
    const op = readU16(pool, pc);
    if (op >= 55) break;

    let yields = true;

    switch (op) {
      case 0: // HALT
        break;

      case 1: { // STEER_TO_POS x, y, z (gentle pitch + terrain avoidance)
        const tx = readI16(pool, pc + 2);
        const ty = readI16(pool, pc + 4);
        const tz = readI16(pool, pc + 6);
        steerYaw(world, ent, tx - ent.x, tz - ent.z);
        steerPitchGentle(world, ent, ty);
        pc += 8;
        break;
      }

      case 2: { // JLT_ALT alt, rel
        const alt = readI16(pool, pc + 2);
        const rel = readI16(pool, pc + 4);
        pc = ent.y < alt ? pc + rel : pc + 6;
        yields = false;
        break;
      }

      case 3: // END_MISSION_FAIL
        if (world.outcome === "playing") world.outcome = "failed";
        break;

      case 4: { // PURSUE_TARGET
        const tSlot = findNearestEnemy(world, ent);
        if (tSlot >= 0) {
          const tgt = world.entities[tSlot];
          const dx = tgt.x - ent.x;
          const dz = tgt.z - ent.z;
          steerYaw(world, ent, dx, dz);
          steerPitchDirect(world, ent, tgt.y + 12 - ent.y, Math.hypot(dx, dz));
        }
        if (ent.agl < 0) {
          ent.y -= ent.agl;
          ent.agl = 0;
        }
        pc += 2;
        break;
      }

      case 5: // END_MISSION_WIN
        if (world.outcome === "playing") world.outcome = "victory";
        break;

      case 6: { // JLT_KILLS n, rel
        const n = readI16(pool, pc + 2);
        const rel = readI16(pool, pc + 4);
        pc = world.missionKills < n ? pc + rel : pc + 6;
        yields = false;
        break;
      }

      case 7: // NOP
        pc += 2;
        break;

      case 8: // SET_LOCK_CONTROLS val
        world.lockControls = readI16(pool, pc + 2) !== 0;
        pc += 4;
        break;

      case 9: { // FALL_SPIN
        ent.speed += 9;
        ent.roll = toI16(ent.roll + 40);
        ent.pitch = Math.min(0x3000, ent.pitch + 200);
        if (ent.slot === 0 && world.fallCountdown > 0) {
          setStatusMsg(world, 2, 120); // "YOU ARE FALLING!"
          if ((world.itemsMask & 0x0008) !== 0) {
            ent.speed = 0x100; // Ring of Featherfall!
          }
          world.fallCountdown--;
          if (world.fallCountdown === 0) {
            setStatusMsg(world, 42, 120); // "WOW, THAT WAS CLOSE!"
            world.playerFallingUi = false;
            world.lockControls = false;
            ent.maneuverState = 0;
            pc = ent.savedPc;
            ent.speed = 0x300;
            ent.pitch = 0;
            ent.roll = 0;
            break;
          }
        }
        pc += 2;
        break;
      }

      case 10: { // JGE_AGL h, rel
        const h = readI16(pool, pc + 2);
        const rel = readI16(pool, pc + 4);
        pc = ent.agl >= h ? pc + rel : pc + 6;
        yields = false;
        break;
      }

      case 11: // DESPAWN
        ent.active = 0;
        if (ent.typeId < 30 && ent.typeId > 2 && world.pendingKills > 0) {
          world.pendingKills--;
          world.missionKills++;
        }
        pc += 2;
        break;

      case 12: { // TRY_ATTACK_MANEUV mask16
        const mask = readU16(pool, pc + 2);
        pc += 4;
        if (isEnemyInAttackCone(world, ent)) {
          ent.savedPc = pc;
          ent.maneuverState = 1;
          const bit = pickMaskBit(world, mask);
          pc = world.gameData.ai.attack_maneuvers[bit] ?? pc;
        }
        break;
      }

      case 13: // CHECK_PROJ_HIT
        checkProjectileHits(world, ent);
        pc += 2;
        break;

      case 14: // TRY_CLAW
        performCreatureMelee(world, ent, "claw");
        pc += 2;
        break;

      case 15: // TRY_BITE
        performCreatureMelee(world, ent, "bite");
        pc += 2;
        break;

      case 16: // TRY_GORE
        performCreatureMelee(world, ent, "gore");
        pc += 2;
        break;

      case 17: // TRY_WYVERN_STING
        performCreatureMelee(world, ent, "sting");
        pc += 2;
        break;

      case 18: // TRY_SWORD
        performKnightSword(world, ent);
        pc += 2;
        break;

      case 19: // FIRE_ARCHERS
        performArchers(world, ent);
        pc += 2;
        break;

      case 20: { // JGE_CAM_DIST dist, rel
        const dist = readU16(pool, pc + 2);
        const rel = readI16(pool, pc + 4);
        pc = ent.camDist >= dist ? pc + rel : pc + 6;
        yields = false;
        break;
      }

      case 21: // APPLY_LANCE_HIT
        applyQueuedLanceHit(world);
        pc += 2;
        break;

      case 22: { // APPROACH_SPEED target
        const target = Math.min(readI16(pool, pc + 2), ent.maxSpeed);
        if (Math.abs(target - ent.speed) <= 40) ent.speed = target;
        else ent.speed += target > ent.speed ? 40 : -40;
        pc += 4;
        break;
      }

      case 23: // FIRE_BREATH
        spawnBreathProjectile(world, ent, false);
        pc += 2;
        break;

      case 24: // RETURN
        pc = ent.savedPc;
        ent.maneuverState = 0;
        break;

      case 25: { // TRY_EVADE_MANEUV mask16
        const mask = readU16(pool, pc + 2);
        pc += 4;
        if (isEnemyOnTail(world, ent)) {
          ent.savedPc = pc;
          ent.maneuverState = 2;
          const bit = pickMaskBit(world, mask);
          pc = world.gameData.ai.evade_maneuvers[bit] ?? pc;
        }
        break;
      }

      case 26: { // JNE_SPEED spd, rel
        const spd = readI16(pool, pc + 2);
        const rel = readI16(pool, pc + 4);
        pc = ent.speed !== spd ? pc + rel : pc + 6;
        yields = false;
        break;
      }

      case 27: { // STEER_TO_POS_DIR x, y, z
        const tx = readI16(pool, pc + 2);
        const ty = readI16(pool, pc + 4);
        const tz = readI16(pool, pc + 6);
        const dx = tx - ent.x;
        const dz = tz - ent.z;
        steerYaw(world, ent, dx, dz);
        steerPitchDirect(world, ent, ty - ent.y, Math.hypot(dx, dz));
        pc += 8;
        break;
      }

      case 28: // TELEPORT_POSE x, y, z, yaw, pitch, roll
        ent.x = readI16(pool, pc + 2);
        ent.y = readI16(pool, pc + 4);
        ent.z = readI16(pool, pc + 6);
        ent.yaw = readU16(pool, pc + 8);
        ent.pitch = readI16(pool, pc + 10);
        ent.roll = readI16(pool, pc + 12);
        pc += 14;
        break;

      case 29: // SET_SPEED
        ent.speed = readU16(pool, pc + 2);
        pc += 4;
        break;

      case 30: // SET_GLOBAL addr, val
        writeGlobal(world, readU16(pool, pc + 2), readI16(pool, pc + 4));
        pc += 6;
        break;

      case 31: // JMP rel
        pc += readI16(pool, pc + 2);
        yields = false;
        break;

      case 32: { // APPROACH_ROLL target
        const target = readI16(pool, pc + 2);
        if (Math.abs(target - ent.roll) <= ent.rollRate) {
          ent.roll = target;
          pc += 4;
        } else {
          ent.roll += target > ent.roll ? ent.rollRate : -ent.rollRate;
        }
        break;
      }

      case 33: { // JGE_DIST_POS x, y, z, radius, rel
        const tx = readI16(pool, pc + 2);
        const ty = readI16(pool, pc + 4);
        const tz = readI16(pool, pc + 6);
        const rad = readI16(pool, pc + 8);
        const rel = readI16(pool, pc + 10);
        const d = octantDist3d(tx - ent.x, ty - ent.y, tz - ent.z);
        pc = d >= rad ? pc + rel : pc + 12;
        yields = false;
        break;
      }

      case 34: { // JLE_DIST_POS x, y, z, radius, rel
        const tx = readI16(pool, pc + 2);
        const ty = readI16(pool, pc + 4);
        const tz = readI16(pool, pc + 6);
        const rad = readI16(pool, pc + 8);
        const rel = readI16(pool, pc + 10);
        const d = octantDist3d(tx - ent.x, ty - ent.y, tz - ent.z);
        pc = d <= rad ? pc + rel : pc + 12;
        yields = false;
        break;
      }

      case 35: // SHOW_MSG msg, ticks
        setStatusMsg(world, readI16(pool, pc + 2), readI16(pool, pc + 4));
        pc += 6;
        break;

      case 36: { // JNZ_HP rel
        const rel = readI16(pool, pc + 2);
        pc = ent.hp !== 0 ? pc + rel : pc + 4;
        yields = false;
        break;
      }

      case 37: { // STEER_TO_XZ x, z
        const tx = readI16(pool, pc + 2);
        const tz = readI16(pool, pc + 4);
        steerYaw(world, ent, tx - ent.x, tz - ent.z);
        pc += 6;
        break;
      }

      case 38: { // DEACTIVATE_SLOT slot
        const idx = readI16(pool, pc + 2) * 2;
        if (idx >= 0 && idx < world.entities.length) world.entities[idx].active = 0;
        pc += 4;
        yields = false;
        break;
      }

      case 39: { // ACTIVATE_SLOT slot
        const idx = readI16(pool, pc + 2) * 2;
        if (idx >= 0 && idx < world.entities.length && world.entities[idx].hp > 0) {
          world.entities[idx].active = 2;
        }
        pc += 4;
        break;
      }

      case 40: { // SPAWN_ENTITY slot, script_id, speed
        const idx = readI16(pool, pc + 2) * 2;
        const sid = readI16(pool, pc + 4);
        const spd = readI16(pool, pc + 6);
        if (idx >= 0 && idx < world.entities.length && world.entities[idx].active === 0 && !world.spawnedThisTick) {
          world.spawnedThisTick = true;
          const target = world.entities[idx];
          target.active = 2;
          target.scriptPc = world.gameData.ai.script_offsets[sid] ?? 0;
          target.savedPc = target.scriptPc;
          target.auxTimer = 0;
          target.maneuverState = 0;
          target.animFrame = 0;
          target.hp = target.maxHp;
          if (spd !== 0) {
            target.speed = spd;
            target.x = ent.x;
            target.y = ent.y + 50;
            target.z = ent.z;
            target.yaw = ent.yaw;
            target.pitch = ent.pitch;
            target.roll = ent.roll;
          }
        }
        pc += 8;
        yields = false;
        break;
      }

      case 41: { // JLT_STRUCT_DESTR n, rel
        const n = readI16(pool, pc + 2);
        const rel = readI16(pool, pc + 4);
        pc = world.structuresDestroyed < n ? pc + rel : pc + 6;
        yields = false;
        break;
      }

      case 42: { // J_RAND_GT thresh, rel
        const thresh = readU16(pool, pc + 2);
        const rel = readI16(pool, pc + 4);
        if (world.randGateCooldown === 0) {
          world.randGateCooldown = 10;
          const r = world.rng.nextByte();
          pc = r > thresh ? pc + rel : pc + 6;
        } else {
          pc += rel;
        }
        yields = false;
        break;
      }

      case 43: { // CALL_ATTACK_MANEUV mask16
        const mask = readU16(pool, pc + 2);
        pc += 4;
        ent.savedPc = pc;
        ent.maneuverState = 1;
        const bit = pickMaskBit(world, mask);
        pc = world.gameData.ai.attack_maneuvers[bit] ?? pc;
        break;
      }

      case 44: { // APPROACH_PITCH target
        const target = readI16(pool, pc + 2);
        if (Math.abs(target - ent.pitch) <= ent.pitchRate) {
          ent.pitch = target;
          pc += 4;
        } else {
          ent.pitch += target > ent.pitch ? ent.pitchRate : -ent.pitchRate;
        }
        break;
      }

      case 45: // SET_FIELD field, val
        writeEntityField(ent, readU16(pool, pc + 2), readI16(pool, pc + 4), false);
        pc += 6;
        break;

      case 46: { // JNZ_WAIT_TIMER rel
        const rel = readI16(pool, pc + 2);
        pc = ent.waitTimer !== 0 ? pc + rel : pc + 4;
        yields = false;
        break;
      }

      case 47: { // FLEE_PLAYER
        const p = world.entities[0];
        const dx = ent.x - p.x;
        const dz = ent.z - p.z;
        steerYaw(world, ent, dx, dz);
        steerPitchDirect(world, ent, p.y - ent.y, Math.hypot(dx, dz));
        if (ent.agl < 0) {
          ent.y -= ent.agl;
          ent.agl = 0;
        }
        pc += 2;
        break;
      }

      case 48: // PITCH_DOWN_STEP
        ent.pitch = Math.min(0x1000, ent.pitch + 0xc8);
        pc += 2;
        break;

      case 49: // INC_KILLS
        world.missionKills++;
        pc += 2;
        break;

      case 50: // ADD_FIELD field, delta
        writeEntityField(ent, readU16(pool, pc + 2), readI16(pool, pc + 4), true);
        pc += 6;
        break;

      case 51: // SCOUT_MODE_HOOK
        pc += 2;
        if (world.settings.scoutMode) {
          pc = world.missionId === 1 ? 0x190e : 0x18e8;
        }
        break;

      case 52: { // JNZ_EVENT_125 rel
        const rel = readI16(pool, pc + 2);
        pc = world.eventFlag125 ? pc + rel : pc + 4;
        yields = false;
        break;
      }

      case 53: { // JGE_DIST_WAIT x, y, z, radius, rel
        const tx = readI16(pool, pc + 2);
        const ty = readI16(pool, pc + 4);
        const tz = readI16(pool, pc + 6);
        const rad = readI16(pool, pc + 8);
        const rel = readI16(pool, pc + 10);
        const d = octantDist3d(tx - ent.x, ty - ent.y, tz - ent.z);
        pc = d >= rad && ent.waitTimer !== 0 ? pc + rel : pc + 12;
        yields = false;
        break;
      }

      case 54: { // JNZ_ORDER rel
        const rel = readI16(pool, pc + 2);
        pc = world.order !== 0 ? pc + rel : pc + 4;
        yields = false;
        break;
      }
    }

    if (yields) break;
  }

  ent.scriptPc = pc;
}
