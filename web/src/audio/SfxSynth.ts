import type { SfxKind } from "../sim/world";

/**
 * Procedural WebAudio SFX synthesizer for DragonStrike combat & flight cues.
 */
export class SfxSynth {
  private readonly getCtx: () => AudioContext;
  private noiseBuf: AudioBuffer | null = null;
  private volume = 0.55;
  private muted = false;

  constructor(getCtx: () => AudioContext) {
    this.getCtx = getCtx;
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  getVolume(): number {
    return this.volume;
  }

  isMuted(): boolean {
    return this.muted;
  }

  play(kind: SfxKind): void {
    if (this.muted || this.volume <= 0.001) return;
    const ctx = this.getCtx();
    if (ctx.state !== "running") return;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.value = this.volume;
    master.connect(ctx.destination);

    switch (kind) {
      case "breath_lightning":
        this.noiseBurst(ctx, master, now, 0.28, "bandpass", 1800, 2.2, 0.35);
        this.toneSweep(ctx, master, now, 0.24, "sawtooth", 920, 140, 0.22);
        break;
      case "breath_frost":
        this.noiseBurst(ctx, master, now, 0.36, "highpass", 2600, 1.4, 0.3);
        this.toneSweep(ctx, master, now, 0.3, "triangle", 1480, 740, 0.14);
        break;
      case "breath_fire":
        this.noiseBurst(ctx, master, now, 0.42, "lowpass", 650, 1.0, 0.48);
        this.toneSweep(ctx, master, now, 0.35, "sawtooth", 180, 58, 0.2);
        break;
      case "breath_gas":
        this.noiseBurst(ctx, master, now, 0.45, "bandpass", 1200, 3.0, 0.32);
        break;
      case "lance_hit":
        this.toneSweep(ctx, master, now, 0.16, "sawtooth", 240, 52, 0.4);
        this.toneSweep(ctx, master, now, 0.22, "triangle", 1100, 420, 0.22);
        this.noiseBurst(ctx, master, now, 0.14, "bandpass", 900, 1.2, 0.38);
        break;
      case "sword_hit":
        this.toneSweep(ctx, master, now, 0.18, "triangle", 1600, 640, 0.25);
        this.noiseBurst(ctx, master, now, 0.09, "highpass", 2200, 1.0, 0.22);
        break;
      case "claw_hit":
      case "bite_hit":
      case "sting_hit":
        this.noiseBurst(ctx, master, now, 0.12, "bandpass", 700, 1.5, 0.35);
        this.toneSweep(ctx, master, now, 0.14, "sawtooth", 190, 75, 0.25);
        break;
      case "archers":
        this.toneSweep(ctx, master, now, 0.12, "triangle", 1100, 520, 0.16);
        this.noiseBurst(ctx, master, now + 0.02, 0.08, "highpass", 3200, 1.0, 0.12);
        break;
      case "explosion":
        this.noiseBurst(ctx, master, now, 0.65, "lowpass", 420, 0.8, 0.55);
        this.toneSweep(ctx, master, now, 0.5, "sine", 130, 32, 0.45);
        break;
      case "enemy_slain":
        this.toneSweep(ctx, master, now, 0.35, "sawtooth", 440, 110, 0.24);
        this.toneSweep(ctx, master, now + 0.08, 0.28, "triangle", 523.25, 659.25, 0.18);
        break;
      case "crash":
        this.noiseBurst(ctx, master, now, 0.75, "lowpass", 520, 0.9, 0.6);
        this.toneSweep(ctx, master, now, 0.55, "sawtooth", 140, 28, 0.45);
        break;
      case "landed":
        this.toneSweep(ctx, master, now, 0.18, "sine", 140, 58, 0.32);
        this.noiseBurst(ctx, master, now, 0.15, "lowpass", 360, 1.0, 0.18);
        break;
      case "heal":
        this.toneSweep(ctx, master, now, 0.16, "triangle", 523.25, 523.25, 0.18);
        this.toneSweep(ctx, master, now + 0.08, 0.18, "triangle", 659.25, 659.25, 0.18);
        this.toneSweep(ctx, master, now + 0.16, 0.26, "triangle", 783.99, 1046.5, 0.2);
        break;
      case "warning":
        this.toneSweep(ctx, master, now, 0.1, "square", 420, 340, 0.12);
        this.toneSweep(ctx, master, now + 0.13, 0.1, "square", 340, 280, 0.12);
        break;
    }
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (!this.noiseBuf || this.noiseBuf.sampleRate !== ctx.sampleRate) {
      const len = ctx.sampleRate;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuf = buf;
    }
    return this.noiseBuf;
  }

  private noiseBurst(
    ctx: AudioContext,
    dest: AudioNode,
    when: number,
    dur: number,
    filterType: BiquadFilterType,
    freq: number,
    q: number,
    amp: number
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const flt = ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.setValueAtTime(freq, when);
    flt.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(amp, when);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    src.connect(flt);
    flt.connect(gain);
    gain.connect(dest);
    src.start(when);
    src.stop(when + dur + 0.02);
  }

  private toneSweep(
    ctx: AudioContext,
    dest: AudioNode,
    when: number,
    dur: number,
    type: OscillatorType,
    f0: number,
    f1: number,
    amp: number
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, when);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), when + dur);
    gain.gain.setValueAtTime(amp, when);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(when);
    osc.stop(when + dur + 0.02);
  }
}
