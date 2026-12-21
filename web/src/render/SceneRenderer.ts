import * as THREE from "three";
import type { AssetSource } from "../assets/AssetSource";
import type { GameData, ModelsBundle } from "../assets/types";
import { BAM16_TO_RAD } from "../sim/math";
import type { EntityPoseSnapshot, WorldState } from "../sim/world";
import { dosAnglesToThreeQuat, dosWorldToThreePos, lerpBam16S, lerpBam16U, lerpNum } from "./coords";
import { HdLandscape } from "./HdLandscape";
import { ModelBuilder } from "./ModelBuilder";
import { RetroCompositor } from "./RetroCompositor";
import { SpriteEntities } from "./SpriteEntities";
import { TerrainMesh } from "./TerrainMesh";

/**
 * Owns the Three.js WebGL2 renderer, scene, sky/fog, lighting, cameras (4-way cockpit & 3rd-person chase),
 * HD widescreen viewport, and 1-key Retro 320x200 4:3 cockpit mode.
 */
export class SceneRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly retroCompositor: RetroCompositor;
  readonly entities: SpriteEntities;

  private readonly container: HTMLElement;
  private readonly gameData: GameData;
  private readonly modelBuilder: ModelBuilder;
  private readonly landscape = new HdLandscape();
  private readonly retroFog = new THREE.Fog(0, 10000, 105000);
  private terrainMesh: TerrainMesh | null = null;

  retroMode = false;
  chaseCam = false;
  private readonly chaseOffset = new THREE.Vector3(0, 62, 235);
  private readonly smoothedChasePos = new THREE.Vector3();
  private chaseInit = false;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpLookQuat = new THREE.Quaternion();
  private readonly tmpOffset = new THREE.Vector3();

  constructor(container: HTMLElement, assets: AssetSource, gameData: GameData, models: ModelsBundle) {
    this.container = container;
    this.gameData = gameData;
    this.modelBuilder = new ModelBuilder(gameData, models);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = "hd-canvas";
    container.appendChild(this.renderer.domElement);

    this.retroCompositor = new RetroCompositor();
    container.appendChild(this.retroCompositor.canvas);

    this.scene = new THREE.Scene();
    this.scene.add(this.landscape.sky);

    // Directional sun + balanced ambient lighting for crisp 3D structures & dragons without overexposure
    const ambient = new THREE.AmbientLight(0xdce6f5, 0.48);
    this.scene.add(ambient);

    const sun = new THREE.DirectionalLight(0xfff2d8, 0.95);
    sun.position.set(-1.1, 1.3, -0.7).normalize();
    this.scene.add(sun);

    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(58, aspect, 8, 220000);

    this.entities = new SpriteEntities(assets, this.modelBuilder);
    this.scene.add(this.entities.group);

    window.addEventListener("resize", this.onResize);
  }

  async preloadAssets(assets: AssetSource): Promise<void> {
    await Promise.all([this.entities.preloadAll(), this.retroCompositor.preload(assets)]);
  }

  /** Rebuild terrain mesh & sky/fog colors when loading a new mission. */
  loadMissionScene(world: WorldState): void {
    if (this.terrainMesh) {
      this.scene.remove(this.terrainMesh.group);
      this.terrainMesh.dispose();
      this.terrainMesh = null;
    }

    this.terrainMesh = new TerrainMesh(world.terrain, this.gameData, world.missionId);
    this.scene.add(this.terrainMesh.group);

    this.landscape.setMission(this.gameData, world.missionId);
    const skyIdx = this.gameData.mission_sky_colors[world.missionId] ?? 11;
    const skyRgb = this.gameData.pal0[skyIdx] ?? [96, 160, 224];
    this.retroFog.color.setRGB(skyRgb[0] / 255, skyRgb[1] / 255, skyRgb[2] / 255, THREE.SRGBColorSpace);
    this.applyLandscape();
    this.chaseInit = false;
  }

  private applyLandscape(): void {
    this.landscape.sky.visible = !this.retroMode;
    this.terrainMesh?.setHdMaterial(this.retroMode ? null : this.landscape.ground);
    this.scene.fog = this.retroMode ? this.retroFog : this.landscape.fog;
    this.scene.background = this.scene.fog.color;
  }

  setRetroMode(enabled: boolean): void {
    this.retroMode = enabled;
    this.renderer.domElement.style.display = enabled ? "none" : "block";
    this.retroCompositor.setVisible(enabled);
    this.applyLandscape();
    this.onResize();
  }

  setChaseCam(enabled: boolean): void {
    this.chaseCam = enabled;
    this.entities.setShowPlayerMount(enabled);
    this.chaseInit = false;
  }

  setUse3dDragons(enabled: boolean): void {
    this.entities.setUse3dDragons(enabled);
  }

  getInputElement(): HTMLElement {
    return this.container;
  }

  private onResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h);
    if (!this.retroMode) {
      this.camera.aspect = w / h;
      this.camera.fov = 58;
      this.camera.updateProjectionMatrix();
    }
  };

  render(world: WorldState, prevPoses: EntityPoseSnapshot[], currPoses: EntityPoseSnapshot[], alpha: number): void {
    const pPrev = prevPoses[0];
    const pCurr = currPoses[0];
    if (!pPrev || !pCurr) return;

    // Interpolate player position & attitude
    const px = lerpNum(pPrev.x, pCurr.x, alpha);
    const py = lerpNum(pPrev.y, pCurr.y, alpha);
    const pz = lerpNum(pPrev.z, pCurr.z, alpha);
    const pyaw = lerpBam16U(pPrev.yaw, pCurr.yaw, alpha);
    const ppitch = lerpBam16S(pPrev.pitch, pCurr.pitch, alpha);
    const proll = lerpBam16S(pPrev.roll, pCurr.roll, alpha);

    dosWorldToThreePos(px, py, pz, this.tmpPos);
    dosAnglesToThreeQuat(pyaw, ppitch, proll, this.tmpQuat);

    if (this.chaseCam && !this.retroMode) {
      // Smooth 3rd-person chase camera trailing behind & slightly above the player's dragon
      this.tmpOffset.copy(this.chaseOffset).applyQuaternion(this.tmpQuat);
      const desired = this.tmpPos.clone().add(this.tmpOffset);
      // Keep chase cam safely above terrain
      const camGround = world.terrain.sampleGroundY(desired.x * 0.5, -desired.z * 0.5);
      if (desired.y < camGround + 18) desired.y = camGround + 18;

      if (!this.chaseInit) {
        this.smoothedChasePos.copy(desired);
        this.chaseInit = true;
      } else {
        this.smoothedChasePos.lerp(desired, 0.22);
      }

      this.camera.position.copy(this.smoothedChasePos);
      // Look slightly ahead of the player dragon
      const lookTarget = new THREE.Vector3(0, 12, -160).applyQuaternion(this.tmpQuat).add(this.tmpPos);
      this.camera.lookAt(lookTarget);
    } else {
      // 1st-person cockpit camera (with 4-way F1-F4 lookDir rotation)
      this.camera.position.copy(this.tmpPos);
      this.camera.position.y += 14;
      this.camera.quaternion.copy(this.tmpQuat);
      if (world.lookDir !== 0) {
        this.tmpLookQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -(world.lookDir * BAM16_TO_RAD));
        this.camera.quaternion.multiply(this.tmpLookQuat);
      }
    }

    this.camera.updateMatrixWorld();

    // Update entities & check Dragonlance reticle hitbox
    this.entities.update(world, prevPoses, currPoses, alpha, this.camera);

    if (this.retroMode) {
      // Render into 224x96 offscreen buffer with authentic 224:96 aspect ratio
      this.camera.aspect = 224 / 96;
      this.camera.fov = 52;
      this.camera.updateProjectionMatrix();

      this.renderer.setRenderTarget(this.retroCompositor.renderTarget);
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);

      this.retroCompositor.composite(this.renderer, world);
    } else {
      this.landscape.setTime(world.tickCount, alpha);
      const w = this.container.clientWidth || window.innerWidth;
      const h = Math.max(1, this.container.clientHeight || window.innerHeight);
      if (Math.abs(this.camera.aspect - w / h) > 0.001) {
        this.camera.aspect = w / h;
        this.camera.fov = 58;
        this.camera.updateProjectionMatrix();
      }
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose(): void {
    window.removeEventListener("resize", this.onResize);
    this.terrainMesh?.dispose();
    this.landscape.dispose();
    this.retroCompositor.dispose();
    this.renderer.dispose();
  }
}
