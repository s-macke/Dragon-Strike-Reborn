import { checkStructureCollision } from "./collision";
import { spawnBreathProjectile } from "./combat";
import { clamp, octantDist3d, toI16, toU16 } from "./math";
import { MAX_BREATH_METER, MAX_STAMINA, setStatusMsg, type ControlInput, type EntityState, type WorldState } from "./world";

const SYS_MAP_EDGE_TURNBACK = 0x0054;
export const MIN_AI_TERRAIN_AGL = 60; // Half creature sprite height (~57) + clearance above Z-buffered terrain
const PITCH_CLAMP = 0x2800; // +-56.25 deg
const ROLL_CLAMP_AIR = 0x2800; // +-56.25 deg
const ROLL_CLAMP_GROUND = 0x0500; // +-7.03 deg
const LANCE_MIN_X = -60; // Central jousting arc (based on MAIN.EXE:0x3DCD..0x3DF3)
const LANCE_MAX_X = 36;
const LANCE_MIN_Y = -18; // Exact MAIN.EXE:0x3DE4 (-18..+15 around center)
const LANCE_MAX_Y = 15;

/** Step 1: Apply player flight/combat/utility controls (MAIN.EXE:0x4408..0x485B). */
export function applyPlayerControls(world: WorldState, input: ControlInput): void {
  const player = world.entities[0];
  if (world.lockControls || world.outcome !== "playing") return;

  // Fatigue/stall auto-nose-drop (MAIN.EXE:0x440F)
  if (world.fatigueFlag && player.pitch < 0x1000) {
    player.pitch = toI16(player.pitch + 0x60);
  }

  // Pitch (disabled while fatigued)
  if (!world.fatigueFlag) {
    let pitchDelta = 0;
    if (input.pitchUp) pitchDelta -= player.pitchRate;
    if (input.pitchDown) pitchDelta += player.pitchRate;
    if (input.analogPitch !== 0) {
      pitchDelta += Math.round(input.analogPitch * player.pitchRate);
    }
    if (pitchDelta !== 0) {
      player.pitch = clamp(player.pitch + pitchDelta, -PITCH_CLAMP, PITCH_CLAMP);
    }
  }

  // Bank / Roll
  const rollLimit = player.speed === 0 ? ROLL_CLAMP_GROUND : ROLL_CLAMP_AIR;
  let rollDelta = 0;
  if (input.bankLeft) rollDelta -= player.rollRate;
  if (input.bankRight) rollDelta += player.rollRate;
  if (input.analogRoll !== 0) {
    rollDelta += Math.round(input.analogRoll * player.rollRate);
  }
  if (rollDelta !== 0) {
    world.autoLevelWings = false;
    player.roll = clamp(player.roll + rollDelta, -rollLimit, rollLimit);
  } else if (input.levelWings || world.autoLevelWings) {
    world.autoLevelWings = true;
    if (player.roll > 0) {
      player.roll = Math.max(0, player.roll - player.rollRate);
    } else if (player.roll < 0) {
      player.roll = Math.min(0, player.roll + player.rollRate);
    }
    if (player.roll === 0) world.autoLevelWings = false;
  }

  // Throttle Up / Down (MAIN.EXE:0x46C7 / 0x46E7)
  if (input.throttleUp) {
    const step = world.settings.scoutMode ? 108 : 8;
    const next = player.speed + step;
    if (next < player.maxSpeed) player.speed = next;
  }
  if (input.throttleDown) {
    const step = world.settings.scoutMode ? 114 : 14;
    const minAir = world.settings.scoutMode ? 200 : player.maxSpeed >> 2;
    const next = player.speed - step;
    if (next > minAir) player.speed = next;
  }

  // Lance aiming reticle (MAIN.EXE:0x3DCD..0x3DF4 & 0x45DA..0x4632) — heavy couched lance in central arc
  if (input.directReticle) {
    const targetX = clamp(input.directReticle.x, LANCE_MIN_X, LANCE_MAX_X);
    const targetY = clamp(input.directReticle.y, LANCE_MIN_Y, LANCE_MAX_Y);
    const dx = targetX - world.lanceCursorX;
    const dy = targetY - world.lanceCursorY;
    const maxSlew = 0.85; // Heavy couched Dragonlance (~31 units/sec at 36.413 Hz)
    const stepX = clamp(dx * 0.08, -maxSlew, maxSlew);
    const stepY = clamp(dy * 0.08, -maxSlew, maxSlew);
    world.lanceCursorX = Math.abs(dx) < 0.1 ? targetX : clamp(world.lanceCursorX + stepX, LANCE_MIN_X, LANCE_MAX_X);
    world.lanceCursorY = Math.abs(dy) < 0.1 ? targetY : clamp(world.lanceCursorY + stepY, LANCE_MIN_Y, LANCE_MAX_Y);
  } else {
    const keySlew = 0.85;
    if (input.lanceLeft) world.lanceCursorX = clamp(world.lanceCursorX - keySlew, LANCE_MIN_X, LANCE_MAX_X);
    if (input.lanceRight) world.lanceCursorX = clamp(world.lanceCursorX + keySlew, LANCE_MIN_X, LANCE_MAX_X);
    if (input.lanceUp) world.lanceCursorY = clamp(world.lanceCursorY - keySlew, LANCE_MIN_Y, LANCE_MAX_Y);
    if (input.lanceDown) world.lanceCursorY = clamp(world.lanceCursorY + keySlew, LANCE_MIN_Y, LANCE_MAX_Y);
    if (input.lanceCenter) {
      world.lanceCursorX = -20;
      world.lanceCursorY = 10;
    }
  }

  // 4-Way Look Views (MAIN.EXE:0x4823..0x4838)
  if (input.lookDir !== null) {
    world.lookDir = input.lookDir & 0xc000;
  }

  // Healing Ointments (MAIN.EXE:0x4633 rider / 0x467D mount)
  if (input.healRider && world.healRiderDebounce === 0 && world.ointments > 0 && world.riderHp < world.riderMaxHp) {
    world.ointments--;
    const heal = (world.rng.nextByte() & 3) + 9;
    world.riderHp = Math.min(world.riderMaxHp, world.riderHp + heal);
    world.healRiderDebounce = 6;
    world.sfxQueue.push("heal");
  }
  if (input.healMount && world.healMountDebounce === 0 && world.ointments > 0 && player.hp < player.maxHp) {
    world.ointments--;
    const heal = (world.rng.nextByte() & 3) + 9;
    player.hp = Math.min(player.maxHp, player.hp + heal);
    world.healMountDebounce = 6;
    world.sfxQueue.push("heal");
  }

  // Breath Weapons (MAIN.EXE:0x4716 primary / 0x4753 secondary)
  if (world.lookDir === 0 && world.breathDebounce === 0) {
    if (input.firePrimary && spawnBreathProjectile(world, player, false)) {
      world.breathDebounce = 6;
    } else if (input.fireSecondary && spawnBreathProjectile(world, player, true)) {
      world.breathDebounce = 6;
    }
  }
}

/** Step 2: Steep-bank altitude slip, pitch-to-speed energy & level drag (MAIN.EXE:0x48F0). */
export function updatePlayerAerodynamics(world: WorldState): void {
  const player = world.entities[0];
  if (world.lockControls) return;

  // Rule A: Steep-bank altitude slip (|roll| > 0x0700)
  const absRoll = Math.abs(player.roll);
  if (absRoll > 0x0700) {
    const excess = absRoll - 0x0700;
    player.y -= (excess * 8) / 65536;
  }

  // Rule B & C: Pitch-to-speed energy coupling & level cruise relaxation
  let p = (player.pitch >> 8) >> 1;
  if (p < 0) p = p >> 2; // climbing decelerates 4x slower than diving accelerates

  if (p !== -1 && p !== 0 && p !== 1) {
    if (player.speed !== 0) {
      let spd = player.speed + p;
      if (spd < 1) spd = 1;
      const overspeedCap = player.maxSpeed + (player.maxSpeed >> 2);
      if (spd < overspeedCap) player.speed = spd;
    }
  } else {
    const minCruise = world.settings.scoutMode ? 200 : player.maxSpeed >> 2;
    if (player.speed > 0 && player.speed < minCruise) {
      player.speed += 6;
    }
    if (player.speed > player.maxSpeed) {
      player.speed -= 6;
    }
  }
}

/** Step 3: Climb stamina, stall check, and debounce timers (MAIN.EXE:0x485C & 0x4884). */
export function updateStaminaAndTimers(world: WorldState): void {
  if (world.healRiderDebounce > 0) world.healRiderDebounce--;
  if (world.healMountDebounce > 0) world.healMountDebounce--;
  if (world.breathDebounce > 0) world.breathDebounce--;
  if (world.randGateCooldown > 0) world.randGateCooldown--;
  if (world.archerArrowTimer > 0) {
    world.archerArrowTimer--;
    if (world.archerArrowTimer === 0) {
      world.archerArrowSprite = 0;
    }
  }

  const player = world.entities[0];
  if (world.stamina >= 0x0400) {
    world.fatigueFlag = false;
  }
  if (player.speed > 0 && player.speed < 8) {
    world.fatigueFlag = true;
  }

  const climb = player.pitch + 0x0400;
  if (climb < 0 && player.speed > 0) {
    const drain = (-climb) >> 9;
    world.stamina -= drain;
    if (world.stamina < 0) {
      world.stamina = 0;
      world.fatigueFlag = true;
      setStatusMsg(world, 62, 120); // "I MUST REST NOW."
      world.sfxQueue.push("warning");
    }
  } else if (world.stamina < MAX_STAMINA) {
    world.stamina = Math.min(MAX_STAMINA, world.stamina + 7);
  }
}

/** Step 4: Exact MATH.EXE math_dsc4_slot09 (0x57A8) kinematics & world bounds for one entity. */
export function integrateEntityKinematics(world: WorldState, ent: EntityState): void {
  if (ent.active === 0) return;

  if (ent.slot === 0) {
    world.subTick4 = (world.subTick4 + 1) & 3;
  }

  // Breath recharge (creatures) vs lifetime & growth (projectiles)
  if (ent.typeId < 30) {
    if (ent.breathMeter < MAX_BREATH_METER && world.subTick4 === 0) {
      ent.breathMeter++;
      if (ent.slot === 0 && ent.breathMeter >= MAX_BREATH_METER) {
        setStatusMsg(world, 1, 120); // "BREATH READY"
      }
    }
  } else if (ent.typeId < 60) {
    // Projectile deceleration (gas clouds), expansion, and lifetime
    if (ent.projDecelFlag && ent.speed > 0) {
      ent.speed = Math.max(0, ent.speed - 20);
    }
    if (ent.projSize < ent.projMaxSize) {
      ent.projSize = Math.min(ent.projMaxSize, ent.projSize + 3);
    }
    if (world.subTick4 === 0) {
      ent.projLifetime--;
      if (ent.projLifetime <= 0) {
        ent.active = 0;
        return;
      }
    }
  }

  // Bank-to-turn yaw coupling
  if (ent.roll !== 0) {
    let dyaw = ent.roll >> 4;
    if (dyaw === 0) dyaw = 1;
    ent.yaw = toU16(ent.yaw + dyaw);
  }

  // 16.16 fixed-point position integration (matches MATH.EXE:0x585E..0x5933)
  if (ent.speed !== 0) {
    const negPitch = toU16(-ent.pitch);
    const negYaw = toU16(-ent.yaw);
    const sinNegPitch = world.trig.sinBam(negPitch); // -sin(pitch)
    const cosNegPitch = world.trig.cosBam(negPitch); // cos(pitch)
    const sinNegYaw = world.trig.sinBam(negYaw); // -sin(yaw)
    const cosNegYaw = world.trig.cosBam(negYaw); // cos(yaw)

    // Exact MATH.EXE:0x5923..0x599A scaling:
    //   dY = sin(-pitch) * (speed / 256)
    //   dZ = cos(-pitch) * cos(-yaw) * (speed / 512)
    //   dX = -cos(-pitch) * sin(-yaw) * (speed / 512)
    const step = ent.speed / 512;
    ent.y += sinNegPitch * step * 2;
    ent.z += cosNegPitch * cosNegYaw * step;
    ent.x -= cosNegPitch * sinNegYaw * step; // -(-sin(yaw)) = +sin(yaw)
  }

  // Hard altitude clamps: [-8 .. 10000]
  if (ent.y > 10000) ent.y = 10000;
  if (ent.y < -8) ent.y = -8;

  // Hard horizontal map bounds: [-31743 .. +31743] (+-0x7BFF)
  let hitEdge = false;
  if (ent.x > 0x7bfe) {
    ent.x = 0x7bff;
    hitEdge = true;
  } else if (ent.x < -0x7bfe) {
    ent.x = -0x7bff;
    hitEdge = true;
  }
  if (ent.z > 0x7bfe) {
    ent.z = 0x7bff;
    hitEdge = true;
  } else if (ent.z < -0x7bfe) {
    ent.z = -0x7bff;
    hitEdge = true;
  }

  if (hitEdge && ent.slot === 0) {
    world.mapEdgeFlag = true;
    if (ent.maneuverState !== 5) {
      if (ent.maneuverState === 0) ent.savedPc = ent.scriptPc;
      ent.scriptPc = SYS_MAP_EDGE_TURNBACK;
      ent.maneuverState = 5;
    }
  }

  // Update exact AGL & camera distance
  const groundY = world.terrain.sampleGroundY(ent.x, ent.z);

  // AI terrain-floor clearance guard: original MAIN.EXE only clamped agl < 0 in PURSUE_TARGET / FLEE_PLAYER
  // (hiding dive/evade underground clipping via 2D painter's order). Keep living, non-paralyzed AI creatures
  // above the Z-buffered terrain while letting dying (animFrame >= 8 / state 6) & paralyzed (state 4) fall to crash.
  if (
    ent.slot >= 2 &&
    ent.typeId < 30 &&
    ent.hp > 0 &&
    ent.speed > 0 &&
    ent.animFrame < 8 &&
    ent.maneuverState !== 4 &&
    ent.maneuverState !== 6
  ) {
    const floorY = groundY + MIN_AI_TERRAIN_AGL;
    if (ent.y < floorY) {
      ent.y = floorY;
      // Pull nose smoothly out of any terrain-clipping dive so the creature climbs over ridges
      if (ent.pitch > -0x0400) {
        ent.pitch = Math.max(-0x0400, ent.pitch - Math.max(ent.pitchRate * 2, 0x0200));
      }
    }
  }

  ent.agl = Math.round(ent.y - groundY);
  if (ent.slot !== 0) {
    const p = world.entities[0];
    ent.camDist = octantDist3d(ent.x - p.x, ent.y - p.y, ent.z - p.z) << 1;
  }
}

/** Step 5: Player structure collision, ground landing/crash, and altitude warnings (MAIN.EXE:0x1F93, 0x4388, 0x445F). */
export function checkPlayerHazardsAndLanding(world: WorldState): void {
  if (world.outcome !== "playing") return;
  const player = world.entities[0];

  // 3D Structure AABB collision (MAIN.EXE:0x445F) — skipped during scripted fly-ins/autopilot
  if (!world.demoAutopilot && !(world.lockControls && world.fallCountdown === 0) && checkStructureCollision(world, player) >= 0) {
    world.outcome = "crashed_land";
    world.sfxQueue.push("crash");
    return;
  }

  // Demo autopilot or scripted fly-in terrain floor clamp (MAIN.EXE:0x8524)
  if (world.demoAutopilot || (world.lockControls && world.fallCountdown === 0)) {
    const peak = world.terrain.sampleGroundY(player.x, player.z);
    if (player.y < peak + 40 && player.speed > 0) {
      player.y = peak + 40;
      player.agl = 40;
    }
    return;
  }

  // Touchdown: Landing vs Crash (MAIN.EXE:0x1F93)
  if (player.agl < 10 && player.agl !== 1) {
    if (world.fallCountdown > 0) {
      // Hit ground while dismounted/falling!
      world.outcome = "crashed_water";
      world.sfxQueue.push("crash");
      return;
    }
    if (player.speed > player.maxSpeed >> 1 || player.speed > 0x300) {
      world.outcome = world.terrain.isWaterAt(player.x, player.z) ? "crashed_water" : "crashed_land";
      world.sfxQueue.push("crash");
      return;
    }
    // Safe landing!
    player.y = world.terrain.sampleGroundY(player.x, player.z) + 10;
    player.agl = 10;
    if (player.speed > 0) {
      player.speed = 0;
      player.roll = 0;
      player.pitch = 0;
      setStatusMsg(world, 8, 120); // "YOU HAVE LANDED"
      world.sfxQueue.push("landed");
    }
  }

  // Low altitude warnings (MAIN.EXE:0x4388)
  if (world.statusMsgTimer > 0) {
    world.statusMsgTimer--;
    if (world.statusMsgTimer === 0) {
      world.statusMsgId = 0;
      world.statusMsgText = "";
    }
  }
  if (world.statusMsgTimer === 0 && player.speed > 0 && player.agl !== 1) {
    if (player.agl < 90) {
      setStatusMsg(world, 40, 10); // "VERY LOW ALTITUDE!"
    } else if (player.agl < 200) {
      setStatusMsg(world, 9, 10); // "LOW ALTITUDE!"
    }
  }
}
