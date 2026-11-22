import type { GameData } from "../assets/types";
import { stepAiScript } from "./aiVm";
import {
  applyPlayerControls,
  checkPlayerHazardsAndLanding,
  integrateEntityKinematics,
  updatePlayerAerodynamics,
  updateStaminaAndTimers,
} from "./flight";
import { TICK_DT } from "./math";
import {
  createWorld,
  emptyControlInput,
  snapshotPoses,
  type ControlInput,
  type EntityPoseSnapshot,
  type PlayerProfile,
  type SfxKind,
  type SimSettings,
  type WorldState,
} from "./world";

export class DragonStrikeEngine {
  world: WorldState;
  prevPoses: EntityPoseSnapshot[];
  currPoses: EntityPoseSnapshot[];
  paused = false;

  private accumulator = 0;

  constructor(gameData: GameData, missionId = 1, profile?: PlayerProfile, settings?: SimSettings) {
    this.world = createWorld(gameData, missionId, profile, settings);
    this.prevPoses = snapshotPoses(this.world);
    this.currPoses = snapshotPoses(this.world);
  }

  loadMission(missionId: number, profile?: PlayerProfile, settings?: SimSettings): void {
    this.world = createWorld(this.world.gameData, missionId, profile, settings ?? this.world.settings);
    this.prevPoses = snapshotPoses(this.world);
    this.currPoses = snapshotPoses(this.world);
    this.accumulator = 0;
  }

  /** Advance fixed-timestep simulation by real elapsed seconds; returns interpolation alpha in [0, 1]. */
  update(dtSeconds: number, input: ControlInput = emptyControlInput()): number {
    if (this.paused || this.world.outcome !== "playing") {
      return 1;
    }
    // Cap huge frame stalls (e.g. tab switch) to 100ms
    const clampedDt = Math.min(dtSeconds, 0.1);
    this.accumulator += clampedDt;

    while (this.accumulator >= TICK_DT) {
      this.prevPoses = this.currPoses;
      this.stepOneTick(input);
      this.currPoses = snapshotPoses(this.world);
      this.accumulator -= TICK_DT;
      if (this.world.outcome !== "playing") {
        this.accumulator = 0;
        break;
      }
    }
    return this.accumulator / TICK_DT;
  }

  /** Execute exactly one deterministic 36.413 Hz simulation tick (matches MAIN.EXE:0x434D). */
  stepOneTick(input: ControlInput = emptyControlInput()): void {
    const w = this.world;
    w.tickCount++;
    w.spawnedThisTick = false;

    // 1. Controls & player aerodynamics
    applyPlayerControls(w, input);
    updatePlayerAerodynamics(w);

    // 2. Player hazards (structure AABBs) & kinematics + AI script
    w.mapEdgeFlag = false;
    integrateEntityKinematics(w, w.entities[0]);
    stepAiScript(w, w.entities[0]);

    // 3. All other entities (kinematics + AI scripts)
    for (let i = 1; i < w.entities.length; i++) {
      const ent = w.entities[i];
      if (ent.active === 0) continue;
      integrateEntityKinematics(w, ent);
      stepAiScript(w, ent);
    }

    // 4. Stamina, timers & ground contact/landing/warnings
    updateStaminaAndTimers(w);
    checkPlayerHazardsAndLanding(w);

    // 5. Wing-flap animation step (~9 Hz, every 4 ticks)
    if ((w.tickCount & 3) === 0) {
      for (const ent of w.entities) {
        if (ent.active !== 0 && ent.typeId < 30 && ent.animFrame < 8) {
          ent.animFrame = (ent.animFrame + 1) % 4;
        }
      }
    }
  }

  drainSfxEvents(): SfxKind[] {
    if (this.world.sfxQueue.length === 0) return [];
    const out = this.world.sfxQueue.slice();
    this.world.sfxQueue.length = 0;
    return out;
  }
}
