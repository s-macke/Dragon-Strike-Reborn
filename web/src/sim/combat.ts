import { checkStructureCollision, withinCubeRadius } from "./collision";
import { atan2Bam16, octantDist3d, toI16 } from "./math";
import { MAX_BREATH_METER, setStatusMsg, type EntityState, type WorldState } from "./world";

const SYS_FALLING_OR_DYING = 0x000e;
const SYS_DEATH_EXPLOSION = 0x001a;
const SYS_PARALYZED_GAS = 0x0020;
const SYS_REPULSION_FLEE = 0x0046;
const SYS_PROJECTILE_FLIGHT = 0x0002;

/** Find nearest opposing creature (MAIN.EXE:0x5F54). Returns slot index or -1. */
export function findNearestEnemy(world: WorldState, self: EntityState): number {
  const isGood = self.typeId < 3;
  let bestSlot = -1;
  let bestDist = 0x7fff;

  for (let slot = 0; slot < world.entities.length; slot += 2) {
    if (slot === self.slot) continue;
    const other = world.entities[slot];
    if (other.active === 0) continue;
    if (other.typeId >= 30) continue; // ignore projectiles & structures
    if (isGood && other.typeId < 3) continue;
    if (!isGood && other.typeId >= 3) continue;

    const d = octantDist3d(other.x - self.x, other.y - self.y, other.z - self.z);
    if (d < bestDist) {
      bestDist = d;
      bestSlot = slot;
    }
  }
  return bestSlot;
}

/** Find first opposing creature within cube radius (MAIN.EXE:0x5D2D). */
export function findEnemyInRange(world: WorldState, self: EntityState, radius: number): number {
  const isGood = self.typeId < 3;
  for (let slot = 0; slot < world.entities.length; slot += 2) {
    if (slot === self.slot) continue;
    const other = world.entities[slot];
    if (other.active === 0 || other.typeId >= 30) continue;
    if (isGood && other.typeId < 3) continue;
    if (!isGood && other.typeId >= 3) continue;
    if (withinCubeRadius(self, other, radius)) return slot;
  }
  return -1;
}

/** Apply damage to Rider HP (MAIN.EXE:0x7CDD). */
export function damageRider(world: WorldState, amount: number): void {
  if (amount <= 0) return;
  world.riderHp = Math.max(0, world.riderHp - amount);
  if (world.riderHp <= 0 && world.outcome === "playing") {
    world.outcome = "rider_killed";
  }
}

/** Apply damage to Mount/Entity HP (MAIN.EXE:0x3ADF). */
export function damageEntity(world: WorldState, attackerSlot: number, targetSlot: number, rawDamage: number): void {
  if (world.lockControls && targetSlot === 0) return;
  const target = world.entities[targetSlot];
  if (target.active === 0) return;

  let dmg = rawDamage;
  // Death Dragon (type 11) takes half physical/general damage (0x3AE9)
  if (target.typeId === 11) {
    dmg = dmg >> 1;
  }

  // Indestructible structures check (0x3AF2)
  if (target.typeId >= 60) {
    const destructible =
      target.typeId === 62 ||
      target.typeId === 63 ||
      (target.typeId >= 74 && target.typeId <= 77);
    if (!destructible) {
      if (attackerSlot === 1) {
        setStatusMsg(world, 50, 120); // "WE CAN'T DESTROY IT!"
      }
      return;
    }
  }

  if (target.hp <= 0) return;
  const newHp = target.hp - dmg;
  if (newHp > 0) {
    target.hp = newHp;
    return;
  }

  // Target killed / destroyed!
  target.hp = 0;
  if (targetSlot === 0) {
    if (world.outcome === "playing") {
      world.outcome = "mount_killed";
    }
    return;
  }

  if (target.typeId === 12) {
    // Beholder / Gas Spore explosion (0x3BA4)
    setStatusMsg(world, 22, 120); // "GAS SPORE EXPLODES!"
    target.scriptPc = SYS_DEATH_EXPLOSION;
    target.animFrame = 8;
    if (attackerSlot < 2) {
      world.pendingKills++;
      world.sfxQueue.push("explosion");
    }
    return;
  }

  if (target.typeId === 9) {
    // Draconian death explosion (0x3B95)
    setStatusMsg(world, 49, 120); // "DRACONIAN EXPLODES!"
    target.scriptPc = SYS_DEATH_EXPLOSION;
    target.animFrame = 8;
    if (attackerSlot < 2) {
      world.pendingKills++;
      world.sfxQueue.push("explosion");
    }
    return;
  }

  if (target.typeId >= 60) {
    // Structure destroyed (0x3BD5)
    world.structuresDestroyed++;
    target.destroyed = true;
    target.animFrame = 8;
    target.speed = 0;
    if (attackerSlot <= 1) {
      if (target.typeId === 63) {
        setStatusMsg(world, 19, 120); // "WE DESTROYED A CAMP!"
      } else if (target.typeId >= 74 && target.typeId <= 77) {
        setStatusMsg(world, 18, 120); // "WE DESTROYED A SHIP!"
      }
      world.sfxQueue.push("explosion");
    }
    return;
  }

  // Creature slain -> enter dying fall spin (0x3B53)
  target.scriptPc = SYS_FALLING_OR_DYING;
  target.animFrame = 8;
  if (attackerSlot < 2) {
    if (target.typeId < 3) {
      setStatusMsg(world, 39, 120); // "YOU KILLED A FRIEND!"
    } else {
      setStatusMsg(world, 7, 120); // "ENEMY SLAIN!"
      world.pendingKills++;
    }
    world.sfxQueue.push("enemy_slain");
  }
}

/** Route melee damage to Rider (with 1/4 dismount chance!) or Mount (MAIN.EXE:0x7105). */
function deliverMeleeDamage(
  world: WorldState,
  attackerSlot: number,
  targetSlot: number,
  damage: number,
  hitRider: boolean
): void {
  if (hitRider && targetSlot === 0) {
    damageRider(world, damage);
    // 1/4 chance to be knocked off dragon if airborne (MAIN.EXE:0x712B)
    const player = world.entities[0];
    if ((world.rng.nextByte() & 3) === 0 && player.speed !== 0 && world.fallCountdown === 0) {
      world.lockControls = true;
      world.fallCountdown = 255;
      world.playerFallingUi = true;
      if (player.maneuverState === 0) {
        player.maneuverState = 6;
        player.savedPc = player.scriptPc;
      }
      player.scriptPc = SYS_FALLING_OR_DYING;
      world.lookDir = 0;
      setStatusMsg(world, 2, 120); // "YOU ARE FALLING!"
    }
  } else {
    damageEntity(world, attackerSlot, targetSlot, damage);
  }
}

function thac0Hits(world: WorldState, attackerThac0: number, targetAc: number): boolean {
  const roll = world.rng.rollDice(1, 20);
  if (roll === 1) return false;
  return roll >= attackerThac0 - targetAc;
}

/** AD&D Claw / Bite / Gore / Wyvern Sting (opcodes 14, 15, 16, 17). */
export function performCreatureMelee(
  world: WorldState,
  self: EntityState,
  kind: "claw" | "bite" | "gore" | "sting"
): void {
  if (self.meleeCooldown > 0) return;
  const targetSlot = findEnemyInRange(world, self, 0x18);
  if (targetSlot < 0) return;
  const target = world.entities[targetSlot];
  if (target.hp <= 0) return;
  if ((kind === "claw" || kind === "gore") && self.y < target.y) return;

  const cdef = world.gameData.creatures[self.typeId];
  if (!cdef) return;

  const hitRider =
    kind !== "gore" && targetSlot === 0 && (world.rng.nextByte() & 7) === 0;
  const targetAc = hitRider ? world.riderAc : target.ac;

  if (!thac0Hits(world, self.thac0, targetAc)) return;

  let dice: [number, number];
  if (kind === "claw") dice = cdef.claw_dice;
  else if (kind === "bite") dice = cdef.bite_dice;
  else if (kind === "gore") dice = cdef.gore_dice;
  else dice = [1, 6];

  if (dice[0] === 0 || dice[1] === 0) return;
  const bonus = kind === "sting" && !hitRider ? 0 : self.damageBonus;
  const dmg = world.rng.rollDice(dice[0], dice[1]) + bonus;
  deliverMeleeDamage(world, self.slot, targetSlot, dmg, hitRider);

  if (kind === "claw") {
    if (self.slot < 2) setStatusMsg(world, 3, 120); // "MOUNT CLAWS ENEMY"
    else if (targetSlot < 2) setStatusMsg(world, 4, 120); // "CLAWED BY ENEMY!"
    world.sfxQueue.push("claw_hit");
  } else if (kind === "bite") {
    if (self.slot < 2) setStatusMsg(world, 5, 120); // "MOUNT BITES ENEMY"
    else if (targetSlot < 2) setStatusMsg(world, 6, 120); // "BITTEN BY ENEMY!"
    world.sfxQueue.push("bite_hit");
  } else if (kind === "gore") {
    if (targetSlot < 2) setStatusMsg(world, 10, 120); // "GORED!"
    world.sfxQueue.push("claw_hit");
  } else if (kind === "sting") {
    if (targetSlot < 2) setStatusMsg(world, 11, 120); // "WYVERN STUNG YOU!"
    world.sfxQueue.push("sting_hit");
    // Optional Hardcore AD&D Wyvern Poison Save (disabled by default to match DOS bug at 0x5534!)
    if (world.settings.hardcoreWyvernPoison) {
      const saveRoll = world.rng.rollDice(1, 20);
      if (saveRoll < target.saveVsBreath) {
        deliverMeleeDamage(world, self.slot, targetSlot, 1000, hitRider);
      }
    }
  }
}

/** Knight's Broadsword (opcode 18, MAIN.EXE:0x5547): triggers when passing BELOW an enemy. */
export function performKnightSword(world: WorldState, self: EntityState): void {
  if (self.meleeCooldown > 0) return;
  const targetSlot = findEnemyInRange(world, self, 0x18);
  if (targetSlot < 0) return;
  const target = world.entities[targetSlot];
  if (self.y >= target.y) return;

  self.meleeCooldown = 100; // 2.75 s cooldown
  const roll = world.rng.rollDice(1, 20);
  if (roll >= world.riderThac0 - target.ac) {
    const dmg = world.rng.rollDice(world.swordDice[0], world.swordDice[1]) + world.swordBonus;
    damageEntity(world, self.slot, targetSlot, dmg);
    setStatusMsg(world, 12, 120); // "HIT ENEMY WITH SWORD"
    world.sfxQueue.push("sword_hit");
  }
}

/** Ground & Flying Citadel Archers (opcode 19, MAIN.EXE:0x55AF & 0x3C94). */
export function performArchers(world: WorldState, shooter?: EntityState): void {
  const player = world.entities[0];
  world.archerArrowTimer = 20; // CS:0x96 = 0x14
  if (shooter) {
    const bearing = atan2Bam16(shooter.x - player.x, shooter.z - player.z);
    const relYaw = toI16(bearing - player.yaw);
    if (relYaw >= 0x1000) {
      world.archerArrowSprite = 0x0e; // incoming from right
    } else if (relYaw <= -0x1000) {
      world.archerArrowSprite = 0x8e; // incoming from left (mirrored 0x0E)
    } else {
      world.archerArrowSprite = 0x0d; // incoming straight ahead
    }
  } else {
    world.archerArrowSprite = 0x0d;
  }

  setStatusMsg(world, 20, 20); // "ARCHERS!"
  if (world.archerCooldown > 0) {
    world.archerCooldown--;
    return;
  }
  const dmg = world.rng.rollDice(1, 6);
  if ((world.rng.nextByte() & 3) !== 0) {
    damageEntity(world, 2, 0, dmg); // 3/4 hits Mount
  } else {
    damageRider(world, dmg); // 1/4 hits Rider
  }
  world.sfxQueue.push("archers");
  world.archerCooldown = 30;
}

/** Apply queued Dragonlance hit (opcode 21, MAIN.EXE:0x565A). */
export function applyQueuedLanceHit(world: WorldState): void {
  if (world.queuedLanceDamage <= 0) return;
  damageEntity(world, 0, world.queuedLanceTarget, world.queuedLanceDamage);
  world.queuedLanceDamage = 0;
  world.sfxQueue.push("lance_hit");
}

/** Queue a Dragonlance strike when the renderer detects target inside the aiming reticle (MATH.EXE:0x15E8). */
export function registerLanceStrike(world: WorldState, targetSlot: number): void {
  const target = world.entities[targetSlot];
  if (!target || target.active === 0 || target.lanceLatched) return;
  if (world.lookDir !== 0) return;
  target.lanceLatched = true;
  // Exact AD&D Dragonlance damage: mount_current_HP + rider_current_HP + 4
  world.queuedLanceTarget = targetSlot;
  world.queuedLanceDamage = world.entities[0].hp + world.riderHp + 4;
  world.sfxQueue.push("lance_hit");
}

/** Spawn breath weapon projectile into slot `caster.slot + 1` (MAIN.EXE:0x4789 player, 0x56AD AI). */
export function spawnBreathProjectile(world: WorldState, caster: EntityState, secondary: boolean): boolean {
  if (caster.breathMeter < MAX_BREATH_METER) return false;
  const cdef = world.gameData.creatures[caster.typeId];
  if (!cdef) return false;

  const projType = secondary ? cdef.secondary_proj : cdef.primary_proj;
  if (!projType) return false;
  const pdef = world.gameData.projectiles[String(projType)];
  if (!pdef) return false;

  const pSlot = caster.slot + 1;
  if (pSlot >= world.entities.length) return false;
  const proj = world.entities[pSlot];

  caster.breathMeter = 0;
  caster.animFrame = 4;

  let dmg = 0;
  if (pdef.die_sides > 0 && caster.breathDice > 0) {
    dmg = Math.min(255, world.rng.rollDice(caster.breathDice, pdef.die_sides) + caster.damageBonus);
  }

  proj.active = 2;
  proj.typeId = projType;
  proj.hp = dmg;
  proj.maxHp = dmg;
  proj.projSize = pdef.init_size;
  proj.projMaxSize = pdef.max_size;
  proj.projLifetime = 0x5a; // 90 (decremented every 4 ticks -> ~9.9s)
  proj.projDecelFlag = projType === 31 || projType === 33 || projType === 35 || projType === 38 || projType === 44;
  proj.x = caster.x;
  proj.y = caster.y + (caster.slot === 0 ? 0 : 8);
  proj.z = caster.z;
  proj.yaw = caster.yaw;
  proj.pitch = caster.pitch;
  proj.roll = 0;
  proj.speed = pdef.speed_add > 0 ? caster.speed + pdef.speed_add : 0;
  proj.agl = Math.round(proj.y - world.terrain.sampleGroundY(proj.x, proj.z));
  proj.scriptPc = SYS_PROJECTILE_FLIGHT;
  proj.savedPc = SYS_PROJECTILE_FLIGHT;
  proj.maneuverState = 0;

  if (projType === 30 || projType === 39) world.sfxQueue.push("breath_lightning");
  else if (projType === 32 || projType === 36) world.sfxQueue.push("breath_frost");
  else if (projType === 34 || projType === 40 || projType === 41) world.sfxQueue.push("breath_fire");
  else world.sfxQueue.push("breath_gas");

  return true;
}

/** Check elemental breath immunity (MAIN.EXE:0x2507). */
export function isImmuneToBreath(world: WorldState, target: EntityState, projType: number): boolean {
  if (target.typeId >= 60) return false; // structures are not breath-immune
  if (target.typeId >= 30) return true; // projectiles ignore projectiles
  if (target.typeId === 11) return true; // Death Dragon is immune to ALL breath weapons!
  const cdef = world.gameData.creatures[target.typeId];
  if (!cdef) return false;
  return cdef.breath_immunities.includes(projType);
}

/** Resolve projectile impact against a target entity (MAIN.EXE:0x235D..0x24C2). */
function resolveBreathImpact(world: WorldState, proj: EntityState, target: EntityState): void {
  const casterSlot = proj.slot - 1;
  if (target.slot === proj.slot || target.slot === casterSlot) return;

  const baseDmg = proj.hp;
  const projType = proj.typeId;

  // Player Rider takes breath save separately (MAIN.EXE:0x2382..0x23DF)
  if (target.slot === 0) {
    const msgId = Math.max(22, Math.min(37, projType - 7));
    setStatusMsg(world, msgId, 120);
    const riderRoll = world.rng.rollDice(1, 20);
    const riderDmg = riderRoll !== 1 && riderRoll >= world.riderSave ? baseDmg >> 2 : baseDmg;
    proj.active = 0;
    damageRider(world, riderDmg);
  }

  // Mount / Target elemental immunity check (0x2507)
  if (isImmuneToBreath(world, target, projType)) {
    return;
  }

  proj.active = 0;

  // Special metallic secondary gases (0x23F1..0x24B9)
  if (projType === 31 && target.typeId < 60) {
    // Bronze Repulsion Gas -> force flee!
    if (target.maneuverState === 0) target.savedPc = target.scriptPc;
    target.scriptPc = SYS_REPULSION_FLEE;
    target.maneuverState = 3;
    return;
  }
  if (projType === 33 && target.typeId < 60) {
    // Silver Paralyzing Gas -> pitch down & crash!
    if (target.maneuverState === 0) target.savedPc = target.scriptPc;
    target.scriptPc = SYS_PARALYZED_GAS;
    target.maneuverState = 4;
    return;
  }

  // Mount / Target Saving Throw vs Breath (0x2406): save halves damage
  const saveRoll = world.rng.rollDice(1, 20);
  const finalDmg = saveRoll >= target.saveVsBreath ? baseDmg >> 1 : baseDmg;
  damageEntity(world, proj.slot, target.slot, finalDmg);
}

/** Opcode 13 (MAIN.EXE:0x52AB): check projectile collisions against structures & entities. */
export function checkProjectileHits(world: WorldState, proj: EntityState): void {
  const radius = Math.max(24, proj.projSize);

  // Check 3D structure AABB hit first
  const hitStruct = checkStructureCollision(world, proj);
  if (hitStruct >= 0) {
    resolveBreathImpact(world, proj, world.entities[hitStruct]);
    if (proj.active === 0) return;
  }

  // Check entity cube proximity
  for (let slot = 0; slot < world.entities.length; slot += 2) {
    const target = world.entities[slot];
    if (target.active === 0) continue;
    if (slot === proj.slot - 1) continue;
    if (withinCubeRadius(proj, target, radius)) {
      resolveBreathImpact(world, proj, target);
      if (proj.active === 0) return;
    }
  }
}
