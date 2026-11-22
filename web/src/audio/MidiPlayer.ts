import { Midi } from "@tonejs/midi";
import type { AssetSource } from "../assets/AssetSource";

interface ScheduledNote {
  time: number;
  duration: number;
  midi: number;
  velocity: number;
  channel: number;
  program: number;
}

/**
 * 100% offline fantasy-orchestral WebAudio synthesizer for Westwood DSTUNE1..8.mid files.
 * Zero external SoundFont or CDN requests required.
 */
export class MidiPlayer {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private filterNode: BiquadFilterNode | null = null;

  private notes: ScheduledNote[] = [];
  private duration = 0;
  private playing = false;
  private currentTrack = 0;
  private startCtxTime = 0;
  private nextNoteIdx = 0;
  private loopOffset = 0;
  private schedulerId: number | null = null;

  private volume = 0.35;
  private muted = false;
  private pendingTrack: number | null = null;
  private lastAssets: AssetSource | null = null;
  private readonly midiCache = new Map<number, { notes: ScheduledNote[]; duration: number }>();

  getAudioContext(): AudioContext {
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctx();
      this.filterNode = this.ctx.createBiquadFilter();
      this.filterNode.type = "lowpass";
      this.filterNode.frequency.value = 3400;
      this.filterNode.Q.value = 0.7;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;

      this.filterNode.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  unlock(assets?: AssetSource): void {
    if (assets) this.lastAssets = assets;
    const ctx = this.getAudioContext();
    const startPending = () => {
      const src = assets ?? this.lastAssets;
      if (this.pendingTrack !== null && src && ctx.state === "running") {
        const t = this.pendingTrack;
        this.pendingTrack = null;
        void this.playTrack(src, t);
      }
    };
    if (ctx.state === "suspended") {
      void ctx.resume().then(startPending).catch(() => {});
    } else {
      startPending();
    }
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
    }
  }

  getVolume(): number {
    return this.volume;
  }

  isMuted(): boolean {
    return this.muted;
  }

  getCurrentTrack(): number {
    return this.currentTrack;
  }

  async playTrack(assets: AssetSource, tuneIndex: number): Promise<void> {
    this.lastAssets = assets;
    if (this.playing && this.currentTrack === tuneIndex) return;
    const ctx = this.getAudioContext();
    if (ctx.state === "suspended") {
      this.pendingTrack = tuneIndex;
      try {
        await ctx.resume();
      } catch {
        return;
      }
      if ((ctx.state as string) !== "running") return;
      // Another track may have superseded this one while resuming
      if (this.pendingTrack !== null && this.pendingTrack !== tuneIndex) return;
      this.pendingTrack = null;
    }

    let parsed = this.midiCache.get(tuneIndex);
    if (!parsed) {
      try {
        const buf = await assets.loadMidi(tuneIndex);
        const midi = new Midi(buf);
        const allNotes: ScheduledNote[] = [];
        for (const tr of midi.tracks) {
          const prog = tr.instrument.number ?? 0;
          const ch = tr.channel ?? 0;
          for (const n of tr.notes) {
            allNotes.push({
              time: n.time,
              duration: Math.max(0.05, Math.min(n.duration, 4.0)),
              midi: n.midi,
              velocity: Math.max(0.1, Math.min(1, n.velocity)),
              channel: ch,
              program: prog,
            });
          }
        }
        allNotes.sort((a, b) => a.time - b.time);
        const dur = Math.max(2, midi.duration + 0.5);
        parsed = { notes: allNotes, duration: dur };
        this.midiCache.set(tuneIndex, parsed);
      } catch {
        return;
      }
    }

    this.stop();
    this.currentTrack = tuneIndex;
    this.notes = parsed.notes;
    this.duration = parsed.duration;
    this.playing = true;
    this.startCtxTime = ctx.currentTime + 0.08;
    this.nextNoteIdx = 0;
    this.loopOffset = 0;

    this.schedulerId = window.setInterval(() => this.scheduleAhead(), 60);
    this.scheduleAhead();
  }

  stop(): void {
    this.playing = false;
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
  }

  private scheduleAhead(): void {
    if (!this.playing || !this.ctx || !this.filterNode || this.notes.length === 0) return;
    if (this.ctx.state !== "running") return;

    const now = this.ctx.currentTime;
    const horizon = now + 0.22;

    while (true) {
      if (this.nextNoteIdx >= this.notes.length) {
        this.nextNoteIdx = 0;
        this.loopOffset += this.duration;
      }
      const note = this.notes[this.nextNoteIdx];
      const when = this.startCtxTime + this.loopOffset + note.time;
      if (when > horizon) break;
      if (when >= now - 0.04) {
        this.triggerNote(note, Math.max(now, when));
      }
      this.nextNoteIdx++;
    }
  }

  private triggerNote(note: ScheduledNote, when: number): void {
    if (!this.ctx || !this.filterNode) return;
    const ctx = this.ctx;

    // Channel 9 = percussion (timpani / snare)
    if (note.channel === 9) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(110, when);
      osc.frequency.exponentialRampToValueAtTime(42, when + 0.14);
      const amp = note.velocity * 0.14;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(amp, when + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.18);
      osc.connect(gain);
      gain.connect(this.filterNode);
      osc.start(when);
      osc.stop(when + 0.2);
      return;
    }

    const freq = 440 * Math.pow(2, (note.midi - 69) / 12);
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const env = ctx.createGain();

    // Map GM program / register to warm fantasy-orchestral timbres
    const prog = note.program;
    let attack = 0.025;
    let release = 0.16;
    let gainScale = 0.095;

    if (prog >= 56 && prog <= 63) {
      // Brass / Solamnic horns
      osc.type = "sawtooth";
      osc2.type = "triangle";
      osc2.detune.value = 5;
      attack = 0.04;
      gainScale = 0.075;
    } else if (prog >= 40 && prog <= 55) {
      // Orchestral strings / choir
      osc.type = "sawtooth";
      osc2.type = "sawtooth";
      osc2.detune.value = 7;
      attack = 0.07;
      release = 0.25;
      gainScale = 0.065;
    } else if (prog >= 64 && prog <= 79) {
      // Woodwinds / Flute
      osc.type = "triangle";
      osc2.type = "sine";
      osc2.detune.value = 3;
      attack = 0.03;
      gainScale = 0.09;
    } else if (note.midi < 52) {
      // Deep bass / cello
      osc.type = "triangle";
      osc2.type = "sawtooth";
      osc2.detune.value = -4;
      attack = 0.03;
      gainScale = 0.09;
    } else {
      // Harp / Lute / Lead
      osc.type = "triangle";
      osc2.type = "square";
      osc2.detune.value = 4;
      attack = 0.012;
      release = 0.18;
      gainScale = 0.065;
    }

    osc.frequency.setValueAtTime(freq, when);
    osc2.frequency.setValueAtTime(freq, when);

    const peak = note.velocity * gainScale;
    const sustain = peak * 0.55;
    const end = when + note.duration;

    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + attack);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, sustain), Math.min(end, when + attack + 0.14));
    env.gain.setValueAtTime(Math.max(0.0002, sustain), end);
    env.gain.exponentialRampToValueAtTime(0.0001, end + release);

    const subMix = ctx.createGain();
    subMix.gain.value = 0.35;

    osc.connect(env);
    osc2.connect(subMix);
    subMix.connect(env);
    env.connect(this.filterNode);

    osc.start(when);
    osc2.start(when);
    osc.stop(end + release + 0.02);
    osc2.stop(end + release + 0.02);
  }
}
