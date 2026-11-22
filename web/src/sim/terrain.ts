import { clamp } from "./math";

export const MAP_CELLS = 64;
export const CELL_WORLD_SIZE = 2048; // 0x0800 world X/Z units per terrain cell
export const CELL_RENDER_SIZE = 4096; // 0x1000 render X/Z units per terrain cell
export const SEA_LEVEL_RAW = 15; // 0x0F

/**
 * 64x64 mission heightfield cropped from KRYNN.CMP (MAIN.EXE:0x6892)
 * with exact 4-triangle-fan ground elevation interpolation (MATH.EXE:0x53F8..0x569C).
 */
export class MissionTerrain {
  readonly rawGrid = new Uint8Array(MAP_CELLS * MAP_CELLS);
  readonly mapCenterX: number;
  readonly mapCenterY: number;

  constructor(krynnBytes: Uint8Array, krynnW: number, krynnH: number, mapCenterX: number, mapCenterY: number) {
    this.mapCenterX = mapCenterX;
    this.mapCenterY = mapCenterY;
    const x0 = mapCenterX - 32;
    const y0 = mapCenterY - 32;
    for (let r = 0; r < MAP_CELLS; r++) {
      const sy = y0 + r;
      for (let c = 0; c < MAP_CELLS; c++) {
        const sx = x0 + c;
        if (sx >= 0 && sx < krynnW && sy >= 0 && sy < krynnH) {
          this.rawGrid[r * MAP_CELLS + c] = krynnBytes[sy * krynnW + sx] & 0x3f;
        } else {
          this.rawGrid[r * MAP_CELLS + c] = 0;
        }
      }
    }
  }

  rawAt(col: number, row: number): number {
    if (col < 0 || col >= MAP_CELLS || row < 0 || row >= MAP_CELLS) return 0;
    return this.rawGrid[row * MAP_CELLS + col];
  }

  signedElevAt(col: number, row: number): number {
    return (this.rawAt(col, row) - SEA_LEVEL_RAW) << 8;
  }

  elevAt(col: number, row: number): number {
    const e = this.signedElevAt(col, row);
    return e > 0 ? e : 0;
  }

  /**
   * Exact ground height at world (x, z) matching MATH.EXE's 4-triangle center-fanned cell geometry:
   *   col = 32 + x / 2048  (+X = East)
   *   row = 32 - z / 2048  (+Z = North = decreasing row)
   */
  sampleGroundY(worldX: number, worldZ: number): number {
    const fc = 32 + worldX / CELL_WORLD_SIZE;
    const fr = 32 - worldZ / CELL_WORLD_SIZE;
    const c0 = clamp(Math.floor(fc), 0, MAP_CELLS - 2);
    const r0 = clamp(Math.floor(fr), 0, MAP_CELLS - 2);
    const u = clamp(fc - c0, 0, 1); // 0=West, 1=East
    const v = clamp(fr - r0, 0, 1); // 0=North, 1=South

    const hNW = this.signedElevAt(c0, r0);
    const hNE = this.signedElevAt(c0 + 1, r0);
    const hSW = this.signedElevAt(c0, r0 + 1);
    const hSE = this.signedElevAt(c0 + 1, r0 + 1);
    const hC = (((hNW + hNE) >> 1) + ((hSW + hSE) >> 1)) >> 1;

    // 4 triangles fanned from cell center (0.5, 0.5)
    let h: number;
    if (v <= u && v <= 1 - u) {
      // North triangle (NW, NE, C)
      const hTop = hNW + (hNE - hNW) * u;
      const t = v * 2;
      const hEdge = hNW + (hNE - hNW) * 0.5;
      h = hTop + (hC - hEdge) * t;
    } else if (v >= u && v >= 1 - u) {
      // South triangle (SW, SE, C)
      const hBot = hSW + (hSE - hSW) * u;
      const t = (1 - v) * 2;
      const hEdge = hSW + (hSE - hSW) * 0.5;
      h = hBot + (hC - hEdge) * t;
    } else if (u >= v && u >= 1 - v) {
      // East triangle (NE, SE, C)
      const hRight = hNE + (hSE - hNE) * v;
      const t = (1 - u) * 2;
      const hEdge = hNE + (hSE - hNE) * 0.5;
      h = hRight + (hC - hEdge) * t;
    } else {
      // West triangle (NW, SW, C)
      const hLeft = hNW + (hSW - hNW) * v;
      const t = u * 2;
      const hEdge = hNW + (hSW - hNW) * 0.5;
      h = hLeft + (hC - hEdge) * t;
    }
    return h > 0 ? Math.round(h) : 0;
  }

  /** True if terrain directly beneath (worldX, worldZ) is water (sea level 0). */
  isWaterAt(worldX: number, worldZ: number): boolean {
    return this.sampleGroundY(worldX, worldZ) <= 0;
  }

  /**
   * 4x4 terrain neighborhood peak scan matching MAIN.EXE:0x5EAF (AI terrain avoidance).
   * Returns max ground elevation in world Y units across the 4x4 grid around (worldX, worldZ).
   */
  sampleLocalPeak4x4(worldX: number, worldZ: number): number {
    const col0 = clamp(Math.floor(worldX / CELL_WORLD_SIZE) + 31, 0, MAP_CELLS - 4);
    const row0 = clamp(Math.floor(-worldZ / CELL_WORLD_SIZE) + 31, 0, MAP_CELLS - 4);
    let maxRaw = SEA_LEVEL_RAW;
    for (let dr = 0; dr < 4; dr++) {
      for (let dc = 0; dc < 4; dc++) {
        const v = this.rawAt(col0 + dc, row0 + dr);
        if (v > maxRaw) maxRaw = v;
      }
    }
    return (maxRaw - SEA_LEVEL_RAW) << 8;
  }
}
