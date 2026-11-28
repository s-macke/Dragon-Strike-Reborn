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
  private archerArrowFront: HTMLImageElement | null = null;
  private archerArrowAngle: HTMLImageElement | null = null;
  private arrowFrameDiv = 0;
  private cachedArrows: { x: number; y: number }[] = [];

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
    mountPromises.push(
      assets.loadImage("sprites/hud/archer_arrow_front.png").then((img) => {
        this.archerArrowFront = img;
      }),
      assets.loadImage("sprites/hud/archer_arrow_angle.png").then((img) => {
        this.archerArrowAngle = img;
      })
    );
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

    // Incoming ground/citadel archer arrows (exact MAIN.EXE:0x3C94..0x3CE8 SHAPES.CMP 0x0D / 0x0E / 0x8E)
    if (world.archerArrowTimer > 0 && world.archerArrowSprite !== 0) {
      const spriteId = world.archerArrowSprite & 0x7f;
      const mirror = (world.archerArrowSprite & 0x80) !== 0;
      const aImg = spriteId === 0x0e ? this.archerArrowAngle : this.archerArrowFront;
      if (aImg) {
        if ((this.arrowFrameDiv++ & 1) === 0 || this.cachedArrows.length === 0) {
          const count = Math.random() < 0.5 ? 1 : 2;
          this.cachedArrows = [];
          for (let k = 0; k < count; k++) {
            this.cachedArrows.push({
              x: VP_X + Math.floor(Math.random() * (VP_W - 16)),
              y: VP_Y + Math.floor(Math.random() * (VP_H - 16)),
            });
          }
        }
        for (const a of this.cachedArrows) {
          if (mirror) {
            ctx.save();
            ctx.translate(a.x + aImg.width, a.y);
            ctx.scale(-1, 1);
            ctx.drawImage(aImg, 0, 0);
            ctx.restore();
          } else {
            ctx.drawImage(aImg, a.x, a.y);
          }
        }
      }
    } else {
      this.cachedArrows = [];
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

    // 1. Classic status message bar in SCREEN.CMP's carved center slot (x=78..242, y=126..135)
    if (world.statusMsgText) {
      ctx.fillStyle = "#ffe066";
      ctx.font = "bold 8px monospace";
      ctx.textAlign = "center";
      ctx.fillText(world.statusMsgText.slice(0, 24), 160, 134);
    }

    // 2. Sculpted N/E/S/W Compass Light-Up (exact MAIN.EXE:0x3D1E coordinates on SCREEN.CMP top-right!)
    const cardIdx = (((player.yaw + 0x2000) & 0xffff) >>> 14) & 3;
    const cardPos: [number, number, string][] = [
      [299, 10, "N"],
      [311, 18, "E"],
      [299, 27, "S"],
      [287, 18, "W"],
    ];
    const [cxCard, cyCard, chCard] = cardPos[cardIdx];
    ctx.font = "bold 9px serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffe880";
    ctx.fillText(chCard, cxCard, cyCard);

    // 3. Right-hand vertical Altitude Column (x=284..312, y=34..122 on SCREEN.CMP)
    const altRatio = Math.max(0, Math.min(1, player.y / 6500));
    const altY = Math.round(120 - altRatio * 84);
    ctx.fillStyle = "#e89830";
    ctx.fillRect(291, altY - 2, 14, 3);
    ctx.fillStyle = "#ffe080";
    ctx.fillRect(295, altY - 4, 6, 2);

    // 4. Bottom-left Crystal Ball Radar (aligned to SCREEN.CMP's carved sphere at cx=45, cy=167, r=36!)
    const cx = 45;
    const cy = 167;
    const rad = 34;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.clip();

    // Player dot at center
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(cx - 1, cy - 1, 2, 2);

    const yawRad = player.yaw * BAM16_TO_RAD;
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const range = 16000;

    for (let slot = 2; slot < world.entities.length; slot += 2) {
      const e = world.entities[slot];
      if (e.active === 0) continue;
      const dx = e.x - player.x;
      const dz = e.z - player.z;
      const rx = (dx * cosY - dz * sinY) / range;
      const ry = (dx * sinY + dz * cosY) / range;
      const mag = Math.hypot(rx, ry);
      const sc = mag > 0.9 ? 0.9 / mag : 1;
      const px = cx + rx * sc * (rad - 3);
      const py = cy - ry * sc * (rad - 3);
      ctx.fillStyle = e.typeId >= 60 ? "#e0c070" : e.typeId < 3 ? "#55ff66" : "#ff4444";
      ctx.fillRect(Math.round(px) - 1, Math.round(py) - 1, 3, 3);
    }
    ctx.restore();

    // 5. Exact SCREEN.CMP marble gauge bars (BREATH / POWER / SPEED / DRAGON / RIDER)
    const fillBar = (x: number, y: number, w: number, h: number, ratio: number, col: string) => {
      const fw = Math.round(w * Math.max(0, Math.min(1, ratio)));
      if (fw <= 0) return;
      ctx.fillStyle = col;
      ctx.fillRect(x, y, fw, h);
    };

    fillBar(153, 144, 46, 7, player.breathMeter / MAX_BREATH_METER, "#b068ff"); // BREATH
    fillBar(153, 160, 46, 7, world.stamina / MAX_STAMINA, world.fatigueFlag ? "#e03030" : "#e8b030"); // POWER
    fillBar(153, 176, 46, 7, player.speed / Math.max(1, player.maxSpeed), "#4499ee"); // SPEED
    fillBar(288, 144, 24, 7, player.hp / Math.max(1, player.maxHp), "#44cc55"); // DRAGON
    fillBar(288, 160, 24, 7, world.riderHp / Math.max(1, world.riderMaxHp), "#e04848"); // RIDER
  }

  dispose(): void {
    this.renderTarget.dispose();
  }
}
