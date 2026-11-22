import * as THREE from "three";
import type { AssetSource } from "../assets/AssetSource";
import { BAM16_TO_RAD } from "../sim/math";
import { MAX_BREATH_METER, MAX_STAMINA, type WorldState } from "../sim/world";

const DOS_W = 320;
const DOS_H = 200;
const VP_X = 48;
const VP_Y = 28;
const VP_W = 224;
const VP_H = 96;

/**
 * Authentic 320x200 4:3 DOS Retro Mode compositor (toggled with R).
 * Renders the 3D scene into a crisp 224x96 offscreen buffer, then composites:
 *   1. 224x96 3D viewport pixels
 *   2. Dragonlance aim graphic & reticle
 *   3. Forward dragon head/neck (MOUNT0..2)
 *   4. Classic SCREEN.CMP cockpit frame (transparent viewport cutout)
 *   5. Live pixel gauges (Crystal Ball radar, compass, speed, stamina, breath, Rider/Mount HP, status text)
 */
export class RetroCompositor {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly vpCanvas: HTMLCanvasElement;
  private readonly vpCtx: CanvasRenderingContext2D;
  private readonly vpImgData: ImageData;
  private readonly readBuf = new Uint8Array(VP_W * VP_H * 4);
  readonly renderTarget: THREE.WebGLRenderTarget;

  private cockpitImg: HTMLImageElement | null = null;
  private readonly mountHeads: (HTMLImageElement | null)[][] = [
    [null, null, null, null],
    [null, null, null, null],
    [null, null, null, null],
  ];
  private readonly mountWingFront: (HTMLImageElement | null)[] = [null, null, null];
  private readonly mountWingSide: (HTMLImageElement | null)[] = [null, null, null];
  private readonly mountTail: (HTMLImageElement | null)[] = [null, null, null];

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = DOS_W;
    this.canvas.height = DOS_H;
    this.canvas.className = "retro-canvas";
    this.canvas.style.display = "none";

    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable for RetroCompositor");
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;

    this.vpCanvas = document.createElement("canvas");
    this.vpCanvas.width = VP_W;
    this.vpCanvas.height = VP_H;
    const vpCtx = this.vpCanvas.getContext("2d");
    if (!vpCtx) throw new Error("2D viewport canvas unavailable");
    this.vpCtx = vpCtx;
    this.vpImgData = vpCtx.createImageData(VP_W, VP_H);

    this.renderTarget = new THREE.WebGLRenderTarget(VP_W, VP_H, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
    });
  }

  async preload(assets: AssetSource): Promise<void> {
    this.cockpitImg = await assets.loadImage("sprites/hud/screen_cockpit.png");

    const mountPromises: Promise<void>[] = [];
    for (let m = 0; m < 3; m++) {
      for (let h = 0; h < 4; h++) {
        mountPromises.push(
          assets.loadImage(`sprites/hud/mount_${m}_head_${h}.png`).then((img) => {
            this.mountHeads[m][h] = img;
          })
        );
      }
      mountPromises.push(
        assets.loadImage(`sprites/hud/mount_${m}_wing_front.png`).then((img) => {
          this.mountWingFront[m] = img;
        }),
        assets.loadImage(`sprites/hud/mount_${m}_wing_side.png`).then((img) => {
          this.mountWingSide[m] = img;
        }),
        assets.loadImage(`sprites/hud/mount_${m}_tail.png`).then((img) => {
          this.mountTail[m] = img;
        })
      );
    }
    await Promise.all(mountPromises);
  }

  setVisible(visible: boolean): void {
    this.canvas.style.display = visible ? "block" : "none";
  }

  composite(renderer: THREE.WebGLRenderer, world: WorldState): void {
    // 1. Read back 224x96 pixels from WebGLRenderTarget (WebGL Y is bottom-up -> flip vertically)
    renderer.readRenderTargetPixels(this.renderTarget, 0, 0, VP_W, VP_H, this.readBuf);
    const dst = this.vpImgData.data;
    const rowBytes = VP_W * 4;
    for (let y = 0; y < VP_H; y++) {
      const srcOff = (VP_H - 1 - y) * rowBytes;
      const dstOff = y * rowBytes;
      dst.set(this.readBuf.subarray(srcOff, srcOff + rowBytes), dstOff);
    }
    this.vpCtx.putImageData(this.vpImgData, 0, 0);

    const ctx = this.ctx;
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, DOS_W, DOS_H);
    ctx.drawImage(this.vpCanvas, VP_X, VP_Y);

    const player = world.entities[0];

    // 2. Mount overlay inside 224x96 viewport (exact MAIN.EXE:0x7CF0..0x7E60 wings, head, side-wing & tail!)
    const mIdx = Math.min(2, Math.max(0, player.typeId));
    const bobArr = world.gameData.bobbing_y;
    const bob = player.speed > 0 ? (bobArr[player.animFrame & 7] ?? 0) : 0;

    ctx.save();
    ctx.beginPath();
    ctx.rect(VP_X, VP_Y, VP_W, VP_H);
    ctx.clip();

    if (world.lookDir === 0) {
      // Exact VGA.EXE:0x0EC4 perspective couched Dragonlance (two tapered triangles from bottom-left saddle to tip!)
      if (!world.lockControls && !world.playerFallingUi) {
        const tipX = VP_X + Math.max(52, Math.min(148, 112 + world.lanceCursorX));
        const tipY = VP_Y + Math.max(30, Math.min(63, 48 + world.lanceCursorY + bob));
        const baseY = VP_Y + 95;
        // Outer steel triangle (PAL.CMP[0][0x2E])
        const cOuter = world.gameData.pal0[0x2e] ?? [100, 140, 200];
        ctx.fillStyle = `rgb(${cOuter[0]},${cOuter[1]},${cOuter[2]})`;
        ctx.beginPath();
        ctx.moveTo(VP_X + 72, baseY);
        ctx.lineTo(VP_X + 79, baseY);
        ctx.lineTo(tipX, tipY);
        ctx.closePath();
        ctx.fill();
        // Inner bright highlight triangle (PAL.CMP[0][0x0F])
        const cHi = world.gameData.pal0[0x0f] ?? [255, 255, 255];
        ctx.fillStyle = `rgb(${cHi[0]},${cHi[1]},${cHi[2]})`;
        ctx.beginPath();
        ctx.moveTo(VP_X + 74, baseY);
        ctx.lineTo(VP_X + 77, baseY);
        ctx.lineTo(tipX, tipY);
        ctx.closePath();
        ctx.fill();
      }

      // Left & Right front-view flapping wings (MAIN.EXE:0x7D57..0x7D95: x=48 mirrored, x=248 normal, y=108+drop)
      const wf = this.mountWingFront[mIdx];
      if (wf) {
        const flap = bob * 4;
        const rollShift = (player.roll >> 8) >> 2;
        const leftY = 0x6c + Math.max(0, flap - rollShift);
        const rightY = 0x6c + Math.max(0, flap + rollShift);

        // Left wing mirrored at x=48
        ctx.save();
        ctx.translate(0x30 + wf.width, leftY);
        ctx.scale(-1, 1);
        ctx.drawImage(wf, 0, 0);
        ctx.restore();

        // Right wing at x=248
        ctx.drawImage(wf, 0xf8, rightY);
      }

      // Dragon head turning with bank / roaring on breath (x=136, y=92+bob)
      let headIdx = 0;
      let mirrorHead = false;
      if (player.animFrame === 4 || player.breathMeter < 8) {
        headIdx = 3;
      } else if (player.roll >= 0x0e00) {
        headIdx = 2;
        mirrorHead = true;
      } else if (player.roll >= 0x0700) {
        headIdx = 1;
        mirrorHead = true;
      } else if (player.roll <= -0x0e00) {
        headIdx = 2;
      } else if (player.roll <= -0x0700) {
        headIdx = 1;
      }
      const hImg = this.mountHeads[mIdx][headIdx];
      if (hImg) {
        const hy = 0x5c + bob;
        if (mirrorHead) {
          ctx.save();
          ctx.translate(0x88 + hImg.width, hy);
          ctx.scale(-1, 1);
          ctx.drawImage(hImg, 0, 0);
          ctx.restore();
        } else {
          ctx.drawImage(hImg, 0x88, hy);
        }
      }
    } else if (world.lookDir === 0x4000 || world.lookDir === 0xc000) {
      const ws = this.mountWingSide[mIdx];
      if (ws) {
        const wy = 0x5c + bob * 4;
        if (world.lookDir === 0xc000) {
          ctx.save();
          ctx.translate(0x88 + ws.width, wy);
          ctx.scale(-1, 1);
          ctx.drawImage(ws, 0, 0);
          ctx.restore();
        } else {
          ctx.drawImage(ws, 0x88, wy);
        }
      }
    } else {
      const tail = this.mountTail[mIdx];
      if (tail) {
        ctx.drawImage(tail, 0x88, 0x5c + bob);
      }
    }
    ctx.restore();

    // 3. Draw authentic SCREEN.CMP cockpit frame over viewport borders
    if (this.cockpitImg) {
      ctx.drawImage(this.cockpitImg, 0, 0, DOS_W, DOS_H);
    }

    // 4. Classic DOS cockpit telemetry bars & Crystal Ball radar
    this.drawTelemetry(ctx, world);
  }

  private drawTelemetry(ctx: CanvasRenderingContext2D, world: WorldState): void {
    const player = world.entities[0];

    // Top status message strip (classic DOS message bar)
    if (world.statusMsgText) {
      ctx.fillStyle = "rgba(0,0,0,0.75)";
      ctx.fillRect(54, 7, 212, 13);
      ctx.fillStyle = "#ffe066";
      ctx.font = "bold 9px monospace";
      ctx.textAlign = "center";
      ctx.fillText(world.statusMsgText.slice(0, 32), 160, 17);
    }

    // Crystal Ball Radar (bottom center, centered at 160, 162, radius 23)
    const cx = 160;
    const cy = 162;
    const rad = 22;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fillStyle = "#081424";
    ctx.fill();
    ctx.strokeStyle = "#4888c8";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.clip();

    // Player dot at center
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(cx - 1, cy - 1, 2, 2);

    // Other entities rotated relative to player heading
    const yawRad = player.yaw * BAM16_TO_RAD;
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const range = 16000;

    for (let slot = 2; slot < world.entities.length; slot += 2) {
      const e = world.entities[slot];
      if (e.active === 0) continue;
      const dx = e.x - player.x;
      const dz = e.z - player.z;
      // Rotate into player's forward-up radar frame (+X right, +Z up)
      const rx = (dx * cosY - dz * sinY) / range;
      const ry = (dx * sinY + dz * cosY) / range;
      const px = cx + Math.max(-1, Math.min(1, rx)) * (rad - 3);
      const py = cy - Math.max(-1, Math.min(1, ry)) * (rad - 3);
      ctx.fillStyle = e.typeId >= 60 ? "#c8b478" : e.typeId < 3 ? "#55ff66" : "#ff4444";
      ctx.fillRect(Math.round(px) - 1, Math.round(py) - 1, 2, 2);
    }
    ctx.restore();

    // Left gauges: Rider HP, Mount HP, Ointments
    const drawBar = (x: number, y: number, w: number, h: number, ratio: number, col: string) => {
      ctx.fillStyle = "#161616";
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = col;
      ctx.fillRect(x, y, Math.round(w * Math.max(0, Math.min(1, ratio))), h);
    };

    ctx.font = "8px monospace";
    ctx.textAlign = "left";
    ctx.fillStyle = "#e6d8a8";
    ctx.fillText(`RDR ${world.riderHp}`, 14, 146);
    drawBar(14, 149, 52, 5, world.riderHp / Math.max(1, world.riderMaxHp), "#e65050");

    ctx.fillText(`MNT ${player.hp}`, 14, 166);
    drawBar(14, 169, 52, 5, player.hp / Math.max(1, player.maxHp), "#44cc66");

    ctx.fillText(`OINT ${world.ointments}`, 14, 186);

    // Right gauges: Speed, Stamina, Breath, Heading
    ctx.fillText(`SPD ${Math.round((player.speed / Math.max(1, player.maxSpeed)) * 100)}%`, 250, 146);
    drawBar(250, 149, 56, 5, player.speed / Math.max(1, player.maxSpeed), "#44aaff");

    ctx.fillText("STAM", 250, 166);
    drawBar(250, 169, 56, 5, world.stamina / MAX_STAMINA, world.fatigueFlag ? "#ff4444" : "#f0c040");

    ctx.fillText("BRTH", 250, 186);
    drawBar(250, 189, 56, 5, player.breathMeter / MAX_BREATH_METER, "#aa66ff");

    // Compass heading label
    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const dirIdx = Math.round((player.yaw / 65536) * 8) & 7;
    ctx.textAlign = "center";
    ctx.fillStyle = "#f0d070";
    ctx.fillText(`${dirs[dirIdx]}  AGL ${player.agl}`, 160, 134);
  }

  dispose(): void {
    this.renderTarget.dispose();
  }
}
