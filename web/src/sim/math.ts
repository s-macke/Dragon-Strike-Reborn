/**
 * Exact DragonStrike v1.1 fixed-point, BAM16 angle, octant-distance, and AD&D dice math.
 * Verified against MATH.EXE (0x038B sin, 0x040B cos, 0x496A dist, 0x651F RNG, 0x6536 dice).
 */

export const TICK_HZ = 1193182 / 4096 / 8; // 36.41302490234375 Hz
export const TICK_DT = 1 / TICK_HZ;
export const BAM16_TO_RAD = (2 * Math.PI) / 65536;
export const RAD_TO_BAM16 = 65536 / (2 * Math.PI);

export function toU16(v: number): number {
  return v & 0xffff;
}

export function toI16(v: number): number {
  const u = v & 0xffff;
  return u >= 0x8000 ? u - 0x10000 : u;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Exact MATH.EXE CS:0x038B / 0x040B lookup (Q15 signed [-32767..+32767]). */
export class TrigTables {
  readonly sinQ15: Int16Array;
  readonly cosQ15: Int16Array;

  constructor(sinQ15: number[], cosQ15: number[]) {
    this.sinQ15 = Int16Array.from(sinQ15);
    this.cosQ15 = Int16Array.from(cosQ15);
  }

  sinBam(bam16: number): number {
    return this.sinQ15[(bam16 >>> 8) & 0xff] / 32768;
  }

  cosBam(bam16: number): number {
    return this.cosQ15[(bam16 >>> 8) & 0xff] / 32768;
  }

  sinQ15At(bam16: number): number {
    return this.sinQ15[(bam16 >>> 8) & 0xff];
  }

  cosQ15At(bam16: number): number {
    return this.cosQ15[(bam16 >>> 8) & 0xff];
  }
}

/**
 * Heading/elevation atan2 matching MAIN.EXE FUN_1000_3207:
 * atan2Bam16(x, z) returns 0 for +Z (North), 0x4000 for +X (East), 0x8000 for -Z, 0xC000 for -X.
 */
export function atan2Bam16(dx: number, dz: number): number {
  if (dx === 0 && dz === 0) return 0;
  const rad = Math.atan2(dx, dz);
  return toU16(Math.round(rad * RAD_TO_BAM16));
}

/** Exact MATH.EXE math_dse0_slot16 / math_dsd4_slot13 octant distance approximation. */
export function octantDist3d(dx: number, dy: number, dz: number): number {
  let a = Math.abs(dx | 0);
  let b = Math.abs(dy | 0);
  let c = Math.abs(dz | 0);
  if (a < b) {
    const t = a;
    a = b;
    b = t;
  }
  if (a < c) {
    const t = a;
    a = c;
    c = t;
  }
  const d = a + (b >> 1) + (c >> 1);
  return d > 0x7ffe ? 0x7ffe : d;
}

/** Exact MATH.EXE math_dsc8_slot10 (0x651F) & math_dsd8_slot14 (0x6536) PRNG & AD&D dice roller. */
export class DosRng {
  private readonly table: Uint8Array;
  private idx = 0;

  constructor(rngTable: number[]) {
    this.table = Uint8Array.from(rngTable);
  }

  nextByte(): number {
    const v = this.table[this.idx];
    this.idx = (this.idx + 1) & 0xff;
    return v;
  }

  rollDice(numDice: number, sides: number): number {
    if (numDice <= 0 || sides <= 0) return 0;
    let mask = 1;
    while (mask < sides) mask = (mask << 1) | 1;
    let total = 0;
    for (let i = 0; i < numDice; i++) {
      let r = 0;
      let guard = 0;
      do {
        r = (this.nextByte() & mask) + 1;
        guard++;
      } while (r > sides && guard < 64);
      total += r > sides ? ((r - 1) % sides) + 1 : r;
    }
    return total;
  }
}

export function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}
