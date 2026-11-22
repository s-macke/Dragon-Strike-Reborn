import { clamp } from "../sim/math";
import { emptyControlInput, type ControlInput } from "../sim/world";

export type MouseMode = "lance" | "stick";

export interface InputCallbacks {
  onToggleRetro?: () => void;
  onToggleChaseCam?: () => void;
  onToggle3dDragons?: () => void;
  onTogglePause?: () => void;
  onUserGesture?: () => void;
}

export class InputManager {
  private readonly keys = new Set<string>();
  private readonly callbacks: InputCallbacks;
  private canvas: HTMLElement | null = null;

  mouseMode: MouseMode = "lance";
  invertPitch = true; // Classic flight-sim convention: S/Down = pull back (climb), W/Up = push forward (dive)
  paused = false;

  private mouseLeftDown = false;
  private mouseRightDown = false;
  private directReticle: { x: number; y: number } | null = null;
  private stickPitch = 0;
  private stickRoll = 0;
  private pendingLookDir: number | null = null;
  private pendingLevelWings = false;
  private pendingLanceCenter = false;
  private prevGamepadButtons: boolean[] = [];

  constructor(callbacks: InputCallbacks = {}) {
    this.callbacks = callbacks;
  }

  attach(canvas: HTMLElement): void {
    this.canvas = canvas;
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    canvas.addEventListener("mousemove", this.onMouseMove);
    canvas.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    canvas.addEventListener("contextmenu", this.onContextMenu);
  }

  detach(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    if (this.canvas) {
      this.canvas.removeEventListener("mousemove", this.onMouseMove);
      this.canvas.removeEventListener("mousedown", this.onMouseDown);
      this.canvas.removeEventListener("contextmenu", this.onContextMenu);
    }
    window.removeEventListener("mouseup", this.onMouseUp);
  }

  setMouseMode(mode: MouseMode): void {
    this.mouseMode = mode;
    this.stickPitch = 0;
    this.stickRoll = 0;
    if (mode === "lance" && document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
  }

  private onBlur = (): void => {
    this.keys.clear();
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
    this.stickPitch = 0;
    this.stickRoll = 0;
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    this.callbacks.onUserGesture?.();

    // Ignore typing inside form controls
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "SELECT" || tag === "INPUT" || tag === "TEXTAREA") return;

    const code = e.code;

    if (
      code === "ArrowUp" ||
      code === "ArrowDown" ||
      code === "ArrowLeft" ||
      code === "ArrowRight" ||
      code === "Space" ||
      code === "F1" ||
      code === "F2" ||
      code === "F3" ||
      code === "F4"
    ) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (code === "Escape") {
        this.callbacks.onTogglePause?.();
        return;
      }
      if (code === "KeyR") {
        this.callbacks.onToggleRetro?.();
        return;
      }
      if (code === "KeyV") {
        this.callbacks.onToggleChaseCam?.();
        return;
      }
      if (code === "KeyP") {
        this.callbacks.onToggle3dDragons?.();
        return;
      }
      if (code === "F1") this.pendingLookDir = 0x0000;
      else if (code === "F2") this.pendingLookDir = 0x4000;
      else if (code === "F3") this.pendingLookDir = 0x8000;
      else if (code === "F4") this.pendingLookDir = 0xc000;
      else if (code === "KeyC" || code === "Space") this.pendingLevelWings = true;
      else if (code === "KeyU") {
        this.pendingLanceCenter = true;
        this.directReticle = null;
      }
    }

    this.keys.add(code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onMouseDown = (e: MouseEvent): void => {
    this.callbacks.onUserGesture?.();
    if (this.paused) return;

    if (this.mouseMode === "stick" && this.canvas && document.pointerLockElement !== this.canvas) {
      this.canvas.requestPointerLock?.();
    }

    if (e.button === 0) this.mouseLeftDown = true;
    else if (e.button === 2) this.mouseRightDown = true;
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseLeftDown = false;
    else if (e.button === 2) this.mouseRightDown = false;
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.paused || !this.canvas) return;
    if (this.mouseMode === "lance") {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1; // [-1..+1]
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1; // [-1..+1]
      this.directReticle = {
        x: Math.round(clamp(nx * 107, -108, 107)),
        y: Math.round(clamp(ny * 43, -44, 43)),
      };
    } else if (document.pointerLockElement === this.canvas) {
      this.stickRoll = clamp(this.stickRoll + e.movementX * 0.008, -1, 1);
      const dy = this.invertPitch ? e.movementY : -e.movementY;
      this.stickPitch = clamp(this.stickPitch + dy * 0.008, -1, 1);
    }
  };

  /** Sample unified keyboard + mouse + gamepad state for the current simulation tick. */
  sample(): ControlInput {
    const inp = emptyControlInput();
    if (this.paused) return inp;

    const k = this.keys;

    // Flight pitch (W/Up vs S/Down, respecting invertPitch)
    const upKey = k.has("KeyW") || k.has("ArrowUp");
    const downKey = k.has("KeyS") || k.has("ArrowDown");
    if (this.invertPitch) {
      inp.pitchDown = upKey;
      inp.pitchUp = downKey;
    } else {
      inp.pitchUp = upKey;
      inp.pitchDown = downKey;
    }

    inp.bankLeft = k.has("KeyA") || k.has("ArrowLeft");
    inp.bankRight = k.has("KeyD") || k.has("ArrowRight");

    inp.throttleUp = k.has("Equal") || k.has("NumpadAdd") || k.has("ShiftLeft") || k.has("ShiftRight") || k.has("KeyE");
    inp.throttleDown =
      k.has("Minus") || k.has("NumpadSubtract") || k.has("ControlLeft") || k.has("ControlRight") || k.has("KeyQ");

    inp.firePrimary = k.has("Digit1") || k.has("KeyF") || this.mouseLeftDown;
    inp.fireSecondary = k.has("Digit2") || k.has("KeyG") || this.mouseRightDown;

    inp.healRider = k.has("KeyH");
    inp.healMount = k.has("KeyM");

    inp.lanceUp = k.has("KeyI");
    inp.lanceDown = k.has("KeyK");
    inp.lanceLeft = k.has("KeyJ");
    inp.lanceRight = k.has("KeyL");
    if (inp.lanceUp || inp.lanceDown || inp.lanceLeft || inp.lanceRight) {
      this.directReticle = null;
    }

    if (this.pendingLevelWings) {
      inp.levelWings = true;
      this.pendingLevelWings = false;
    }
    if (this.pendingLanceCenter) {
      inp.lanceCenter = true;
      this.pendingLanceCenter = false;
    }
    if (this.pendingLookDir !== null) {
      inp.lookDir = this.pendingLookDir;
      this.pendingLookDir = null;
    }

    if (this.mouseMode === "lance" && this.directReticle) {
      inp.directReticle = this.directReticle;
    } else if (this.mouseMode === "stick") {
      inp.analogPitch = this.stickPitch;
      inp.analogRoll = this.stickRoll;
      // Gentle self-centering decay in mouse-stick mode
      this.stickPitch *= 0.92;
      this.stickRoll *= 0.92;
      if (Math.abs(this.stickPitch) < 0.01) this.stickPitch = 0;
      if (Math.abs(this.stickRoll) < 0.01) this.stickRoll = 0;
    }

    // Poll Web Gamepad API
    this.pollGamepad(inp);

    return inp;
  }

  private pollGamepad(inp: ControlInput): void {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads.find((p) => p && p.connected);
    if (!pad) return;

    const deadzone = (v: number) => (Math.abs(v) < 0.16 ? 0 : v);
    const lx = deadzone(pad.axes[0] ?? 0);
    const ly = deadzone(pad.axes[1] ?? 0);
    const rx = deadzone(pad.axes[2] ?? 0);
    const ry = deadzone(pad.axes[3] ?? 0);

    if (lx !== 0) inp.analogRoll = clamp(inp.analogRoll + lx, -1, 1);
    if (ly !== 0) {
      const py = this.invertPitch ? ly : -ly;
      inp.analogPitch = clamp(inp.analogPitch + py, -1, 1);
    }
    if (rx < -0.25) inp.lanceLeft = true;
    if (rx > 0.25) inp.lanceRight = true;
    if (ry < -0.25) inp.lanceUp = true;
    if (ry > 0.25) inp.lanceDown = true;

    const pressed = (idx: number) => Boolean(pad.buttons[idx]?.pressed);
    const justPressed = (idx: number) => pressed(idx) && !this.prevGamepadButtons[idx];

    if (pressed(0) || pressed(7)) inp.firePrimary = true; // A / RT
    if (pressed(1) || pressed(6)) inp.fireSecondary = true; // B / LT
    if (justPressed(2)) inp.levelWings = true; // X
    if (justPressed(3)) this.callbacks.onToggleChaseCam?.(); // Y
    if (pressed(5)) inp.throttleUp = true; // RB
    if (pressed(4)) inp.throttleDown = true; // LB
    if (justPressed(9)) this.callbacks.onTogglePause?.(); // Start
    if (justPressed(12)) inp.lookDir = 0x0000; // D-pad Up
    if (justPressed(15)) inp.lookDir = 0x4000; // D-pad Right
    if (justPressed(13)) inp.lookDir = 0x8000; // D-pad Down
    if (justPressed(14)) inp.lookDir = 0xc000; // D-pad Left

    this.prevGamepadButtons = pad.buttons.map((b) => b.pressed);
  }
}
