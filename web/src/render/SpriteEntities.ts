import * as THREE from "three";
import type { AssetSource } from "../assets/AssetSource";
import { registerLanceStrike } from "../sim/combat";
import { atan2Bam16, octantDist3d, toI16 } from "../sim/math";
import type { EntityPoseSnapshot, WorldState } from "../sim/world";
import { dosAnglesToThreeEuler, dosWorldToThreePos, lerpBam16S, lerpBam16U, lerpNum } from "./coords";
import type { ModelBuilder } from "./ModelBuilder";

const DRAKE_COLS = 5;
const DRAKE_ROWS = 6;
const DRAKE_CELL_U = 1 / DRAKE_COLS;
const DRAKE_CELL_V = 1 / DRAKE_ROWS;
// Small UV inset inside the 2px transparent gutter of our repacked 340x264 atlas prevents GPU edge bleed
const DRAKE_PAD_U = 1 / 340;
const DRAKE_PAD_V = 1 / 264;
const FLAP_ROW_CYCLE = [0, 1, 2, 1]; // Smooth Wings Up -> Mid -> Down -> Mid cycle!

interface SlotVisual {
  slot: number;
  kind: "none" | "player3d" | "creature" | "projectile" | "structure";
  typeId: number;
  destroyed: boolean;
  root: THREE.Group;
  sprite?: THREE.Sprite;
  spriteTex?: THREE.Texture;
  modelFrames?: THREE.Group[]; // 5 frames for animated 3D dragons, or 1 for static/beholder/structure
  activeFrame: number;
}

/**
 * Manages all 20 entity visuals in the Three.js scene:
 *  - Slot 0 (Player Mount): 5-frame animated 3D polygon dragon (shown in 3rd-person Chase Cam)
 *  - Slots 2..18 Creatures: 2D DRAKE*88 sprite billboards by default, live-toggleable (P) to 3D polygon dragons
 *  - Slots 1..19 Projectiles: expanding BREATH.CMP sprite billboards
 *  - Slots 2..18 Structures: intact / destroyed 3D MATH.EXE polygon models
 *
 * Also performs exact Dragonlance reticle-hitbox detection (MATH.EXE:0x15E8) in forward cockpit view.
 */
export class SpriteEntities {
  readonly group = new THREE.Group();

  private readonly assets: AssetSource;
  private readonly modelBuilder: ModelBuilder;
  private readonly slots: SlotVisual[] = [];
  private readonly creatureBaseTex = new Map<number, THREE.Texture>();
  private readonly projBaseTex = new Map<number, THREE.Texture>();

  use3dDragons = false;
  showPlayerMount = false;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpProj = new THREE.Vector3();

  constructor(assets: AssetSource, modelBuilder: ModelBuilder) {
    this.assets = assets;
    this.modelBuilder = modelBuilder;
    for (let i = 0; i < 20; i++) {
      const root = new THREE.Group();
      root.visible = false;
      this.group.add(root);
      this.slots.push({
        slot: i,
        kind: "none",
        typeId: -1,
        destroyed: false,
        root,
        activeFrame: 0,
      });
    }
  }

  /** Preload all 13 creature sheets & 15 breath projectile sprites. */
  async preloadAll(): Promise<void> {
    const promises: Promise<void>[] = [];
    for (let id = 0; id <= 12; id++) {
      const p = `sprites/drakes/creature_${String(id).padStart(2, "0")}.png`;
      promises.push(
        this.assets.loadTexture(p).then((tex) => {
          this.creatureBaseTex.set(id, tex);
        })
      );
    }
    for (let pid = 30; pid <= 44; pid++) {
      const p = `sprites/breath/proj_${pid}.png`;
      promises.push(
        this.assets.loadTexture(p).then((tex) => {
          this.projBaseTex.set(pid, tex);
        })
      );
    }
    await Promise.all(promises);
  }

  setUse3dDragons(enabled: boolean): void {
    this.use3dDragons = enabled;
    for (const sv of this.slots) {
      if (sv.kind === "creature") {
        if (sv.sprite) sv.sprite.visible = !enabled;
        if (sv.modelFrames) {
          sv.modelFrames.forEach((m, idx) => {
            m.visible = enabled && idx === sv.activeFrame;
          });
        }
      }
    }
  }

  setShowPlayerMount(show: boolean): void {
    this.showPlayerMount = show;
    const p = this.slots[0];
    if (p && p.kind === "player3d") {
      p.root.visible = show;
    }
  }

  /** Rebuild visual nodes if mission changed or entity slot changed type/destroyed state. */
  private ensureSlotVisual(sv: SlotVisual, snap: EntityPoseSnapshot): void {
    const isPlayer = sv.slot === 0;
    const wantKind: SlotVisual["kind"] =
      snap.active === 0
        ? "none"
        : isPlayer
          ? "player3d"
          : snap.typeId < 30
            ? "creature"
            : snap.typeId < 60
              ? "projectile"
              : "structure";

    if (sv.kind === wantKind && sv.typeId === snap.typeId && sv.destroyed === snap.destroyed) {
      return;
    }

    // Clear old children
    while (sv.root.children.length > 0) {
      sv.root.remove(sv.root.children[0]);
    }
    if (sv.spriteTex) {
      sv.spriteTex.dispose();
      sv.spriteTex = undefined;
    }
    sv.sprite = undefined;
    sv.modelFrames = undefined;
    sv.kind = wantKind;
    sv.typeId = snap.typeId;
    sv.destroyed = snap.destroyed;
    sv.activeFrame = 0;

    if (wantKind === "none") {
      sv.root.visible = false;
      return;
    }

    if (wantKind === "player3d") {
      const frames: THREE.Group[] = [];
      for (let f = 0; f < 5; f++) {
        const g = this.modelBuilder.createCreature(snap.typeId, f);
        g.visible = f === 0;
        sv.root.add(g);
        frames.push(g);
      }
      sv.modelFrames = frames;
      sv.root.visible = this.showPlayerMount;
      return;
    }

    if (wantKind === "structure") {
      const g = this.modelBuilder.createStructure(snap.typeId, snap.destroyed);
      sv.root.add(g);
      sv.modelFrames = [g];
      sv.root.visible = true;
      return;
    }

    if (wantKind === "projectile") {
      const base = this.projBaseTex.get(snap.typeId);
      const mat = new THREE.SpriteMaterial({
        map: base ?? null,
        transparent: true,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sv.sprite = sp;
      sv.root.add(sp);
      sv.root.visible = true;
      return;
    }

    // Creature (slots 2..18): prepare BOTH 2D sprite billboard AND 3D polygon frames for instant P-key toggle!
    const base = this.creatureBaseTex.get(snap.typeId);
    if (base) {
      const tex = base.clone();
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      sv.spriteTex = tex;

      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        alphaTest: 0.1,
      });
      const sp = new THREE.Sprite(mat);
      // 68x44 repacked atlas aspect ratio scaled to match dragon ~170 render units wide
      sp.scale.set(176, 114, 1);
      sp.visible = !this.use3dDragons;
      sv.sprite = sp;
      sv.root.add(sp);
    }

    const frameCount = snap.typeId === 12 ? 1 : 5;
    const frames: THREE.Group[] = [];
    for (let f = 0; f < frameCount; f++) {
      const g = this.modelBuilder.createCreature(snap.typeId, f);
      g.visible = this.use3dDragons && f === 0;
      sv.root.add(g);
      frames.push(g);
    }
    sv.modelFrames = frames;
    sv.root.visible = true;
  }

  /**
   * Interpolate all 20 entity transforms between prevPoses and currPoses, update sprite UV angles,
   * and check Dragonlance reticle hitboxes in forward view.
   */
  update(
    world: WorldState,
    prevPoses: EntityPoseSnapshot[],
    currPoses: EntityPoseSnapshot[],
    alpha: number,
    camera: THREE.PerspectiveCamera
  ): void {
    const camDosX = camera.position.x * 0.5;
    const camDosZ = -camera.position.z * 0.5;
    const player = world.entities[0];

    for (let i = 0; i < 20; i++) {
      const sv = this.slots[i];
      const curr = currPoses[i];
      const prev = prevPoses[i];
      if (!curr || !prev) continue;

      this.ensureSlotVisual(sv, curr);
      if (curr.active === 0 || sv.kind === "none") {
        sv.root.visible = false;
        continue;
      }

      const ix = prev.active ? lerpNum(prev.x, curr.x, alpha) : curr.x;
      const iy = prev.active ? lerpNum(prev.y, curr.y, alpha) : curr.y;
      const iz = prev.active ? lerpNum(prev.z, curr.z, alpha) : curr.z;
      const iyaw = prev.active ? lerpBam16U(prev.yaw, curr.yaw, alpha) : curr.yaw;
      const ipitch = prev.active ? lerpBam16S(prev.pitch, curr.pitch, alpha) : curr.pitch;
      const iroll = prev.active ? lerpBam16S(prev.roll, curr.roll, alpha) : curr.roll;

      dosWorldToThreePos(ix, iy, iz, this.tmpPos);
      sv.root.position.copy(this.tmpPos);

      if (sv.kind === "player3d") {
        sv.root.visible = this.showPlayerMount;
        dosAnglesToThreeEuler(iyaw, ipitch, iroll, this.tmpEuler);
        sv.root.rotation.copy(this.tmpEuler);
        if (sv.modelFrames) {
          const f = curr.animFrame % sv.modelFrames.length;
          if (f !== sv.activeFrame) {
            sv.modelFrames[sv.activeFrame].visible = false;
            sv.modelFrames[f].visible = true;
            sv.activeFrame = f;
          }
        }
        continue;
      }

      sv.root.visible = true;

      if (sv.kind === "structure") {
        dosAnglesToThreeEuler(iyaw, 0, 0, this.tmpEuler);
        sv.root.rotation.copy(this.tmpEuler);
        continue;
      }

      if (sv.kind === "projectile") {
        if (sv.sprite) {
          const sz = Math.max(20, curr.projSize * 4.8);
          sv.sprite.scale.set(sz, sz, 1);
        }
        continue;
      }

      // Creature (slots 2..18)
      if (this.use3dDragons) {
        dosAnglesToThreeEuler(iyaw, ipitch, iroll, this.tmpEuler);
        sv.root.rotation.copy(this.tmpEuler);
        if (sv.modelFrames && sv.modelFrames.length > 1) {
          const f = curr.animFrame % sv.modelFrames.length;
          if (f !== sv.activeFrame) {
            sv.modelFrames[sv.activeFrame].visible = false;
            sv.modelFrames[f].visible = true;
            sv.activeFrame = f;
          }
        }
      } else {
        sv.root.rotation.set(0, 0, 0);
        if (sv.spriteTex) {
          const angToCam = atan2Bam16(camDosX - ix, camDosZ - iz);
          const rel = toI16(angToCam - iyaw);
          const absRel = Math.abs(rel);
          const col = Math.min(DRAKE_COLS - 1, Math.floor((absRel / 32768) * DRAKE_COLS));
          const flipX = rel > 0;

          let row = 0;
          if (curr.animFrame >= 8) row = 4; // dying/tumbling
          else if (curr.animFrame === 4) row = 5; // breathing / attacking
          else if (Math.abs(iroll) > 0x1800) row = 3; // banking
          else row = FLAP_ROW_CYCLE[curr.animFrame & 3]; // smooth Up -> Mid -> Down -> Mid flap

          const uSpan = DRAKE_CELL_U - DRAKE_PAD_U * 2;
          const vSpan = DRAKE_CELL_V - DRAKE_PAD_V * 2;
          const u0 = col * DRAKE_CELL_U + DRAKE_PAD_U;
          const v0 = 1 - (row + 1) * DRAKE_CELL_V + DRAKE_PAD_V;
          sv.spriteTex.repeat.set(flipX ? -uSpan : uSpan, vSpan);
          sv.spriteTex.offset.set(flipX ? u0 + uSpan : u0, v0);
        }
      }

      // Exact MATH.EXE:0x15E8 Dragonlance reticle-hitbox check (forward view, dist < 129 world units)
      if (world.outcome === "playing" && world.lookDir === 0 && curr.typeId < 30 && curr.hp > 0) {
        const ent = world.entities[i];
        const distWorld = octantDist3d(ent.x - player.x, ent.y - player.y, ent.z - player.z);
        if (distWorld < 135) {
          this.tmpProj.copy(this.tmpPos).project(camera);
          // Only in front of camera (ndc.z in [-1..1])
          if (this.tmpProj.z >= -1 && this.tmpProj.z <= 1) {
            // Map reticle [-108..+107, -44..+43] to NDC [-1..+1]
            const retNdcX = world.lanceCursorX / 112;
            const retNdcY = -world.lanceCursorY / 48;
            const dxNdc = Math.abs(this.tmpProj.x - retNdcX);
            const dyNdc = Math.abs(this.tmpProj.y - retNdcY);
            if (dxNdc < 0.22 && dyNdc < 0.28) {
              registerLanceStrike(world, i);
            }
          }
        } else {
          // Clear latch once target separates beyond lance range
          ent.lanceLatched = false;
        }
      }
    }
  }
}
