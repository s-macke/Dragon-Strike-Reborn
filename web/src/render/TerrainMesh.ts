import * as THREE from "three";
import type { GameData } from "../assets/types";
import { CELL_RENDER_SIZE, MAP_CELLS, type MissionTerrain } from "../sim/terrain";

/**
 * Full 64x64 DragonStrike faceted terrain mesh (4 center-fanned triangles per cell = 15,876 triangles):
 *   - HD Mode:
 *       True 3D cross-product surface normal Lambertian lighting smoothly interpolated across the full
 *       15-shade TERRAIN.COL altitude bands (lowlands 1..15, highlands 17..31, peaks 33..47) +
 *       subtle dark ridge/facet edge lines so mountain canyons (like M04 Sudden Death) are unmistakably readable!
 *   - Retro Mode (R):
 *       Exact DOS VGA.EXE:0x1AD2 byte-offset shading with >> 4 coarse cell shift (no edge lines).
 */
export class TerrainMesh {
  readonly group = new THREE.Group();
  readonly landMesh: THREE.Mesh;
  readonly edgeLines: THREE.LineSegments;
  readonly waterPlane: THREE.Mesh;

  private readonly colorAttrHd: THREE.BufferAttribute;
  private readonly colorAttrRetro: THREE.BufferAttribute;
  private readonly geometry: THREE.BufferGeometry;
  private readonly edgeGeo: THREE.BufferGeometry;

  constructor(terrain: MissionTerrain, gameData: GameData, missionId: number) {
    const themeIdx = gameData.mission_terrain_themes[missionId] ?? 0;
    const themePal = gameData.terrain_themes[themeIdx] ?? gameData.terrain_themes[0];
    const waterColorIdx = gameData.mission_water_colors[missionId] ?? 1;
    const waterRgb = gameData.pal0[waterColorIdx] ?? [0, 64, 168];

    // Pre-convert all 48 TERRAIN.COL sRGB entries + water color to Three.js linear RGB
    const tmpCol = new THREE.Color();
    const themeLinear: [number, number, number][] = themePal.map(([r, g, b]) => {
      tmpCol.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
      return [tmpCol.r, tmpCol.g, tmpCol.b];
    });
    tmpCol.setRGB(waterRgb[0] / 255, waterRgb[1] / 255, waterRgb[2] / 255, THREE.SRGBColorSpace);
    const waterLin: [number, number, number] = [tmpCol.r, tmpCol.g, tmpCol.b];

    const shadeBytes = gameData.vga_shade_bytes; // 129 entries for d in [-64..+64]

    // Oblique 3/4 sun direction (NW-high) so sunlit walls, flat ground, and shadowed cliffs are all clearly distinct!
    const sunLen = Math.hypot(-0.72, 0.44, -0.53);
    const sunX = -0.72 / sunLen;
    const sunY = 0.44 / sunLen;
    const sunZ = -0.53 / sunLen;

    const cells = MAP_CELLS - 1; // 63 x 63 cells
    const triCount = cells * cells * 4;
    const positions = new Float32Array(triCount * 9);
    const colorsHd = new Float32Array(triCount * 9);
    const colorsRetro = new Float32Array(triCount * 9);
    const ridgeEdgePos: number[] = [];

    let pOff = 0;
    let cOff = 0;

    // Smoothly sample continuous position f in [1..15], [17..31], or [33..47] within TERRAIN.COL
    const sampleBandSmooth = (bandBase: number, shadeFloat: number, elevBoost: number): [number, number, number] => {
      const lo = bandBase + 1;
      const hi = Math.min(themeLinear.length - 1, bandBase + 15);
      // Map shadeFloat in [-1..+1] across full [lo..hi] range
      const t = Math.max(0, Math.min(1, (shadeFloat + 1) * 0.5 + elevBoost));
      const fIdx = lo + t * (hi - lo);
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(hi, i0 + 1);
      const frac = fIdx - i0;
      const c0 = themeLinear[i0];
      const c1 = themeLinear[i1];
      return [
        c0[0] + (c1[0] - c0[0]) * frac,
        c0[1] + (c1[1] - c0[1]) * frac,
        c0[2] + (c1[2] - c0[2]) * frac,
      ];
    };

    const lookupRetroColor = (maxH: number, slopeDx: number): [number, number, number] => {
      if (maxH <= 0) return waterLin;
      // Exact DOS VGA.EXE:0x1AD2 coarse shift (>> 4) + byte-offset table
      let d = slopeDx >= 0 ? slopeDx >> 4 : -((-slopeDx) >> 4);
      d = Math.max(-64, Math.min(64, d));
      const shade = Math.max(-7, Math.min(7, shadeBytes[d + 64] ?? 0));
      const band = maxH <= 0x0800 ? 8 : maxH <= 0x0c00 ? 24 : 40;
      const idx = Math.max(1, Math.min(themeLinear.length - 1, band + shade));
      return themeLinear[idx];
    };

    const pushTri = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      x2: number,
      y2: number,
      z2: number,
      maxH: number,
      slopeDx: number,
      isWater: boolean
    ) => {
      positions[pOff++] = x0;
      positions[pOff++] = y0;
      positions[pOff++] = z0;
      positions[pOff++] = x1;
      positions[pOff++] = y1;
      positions[pOff++] = z1;
      positions[pOff++] = x2;
      positions[pOff++] = y2;
      positions[pOff++] = z2;

      let rgbH: [number, number, number];
      let rgbR: [number, number, number];

      if (isWater) {
        rgbH = waterLin;
        rgbR = waterLin;
      } else {
        // Compute true 3D triangle normal (B - A) x (C - A)
        const ax = x1 - x0;
        const ay = y1 - y0;
        const az = z1 - z0;
        const bx = x2 - x0;
        const by = y2 - y0;
        const bz = z2 - z0;
        let nx = ay * bz - az * by;
        let ny = az * bx - ax * bz;
        let nz = ax * by - ay * bx;
        // Ensure upward-facing normal (+Y)
        if (ny < 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;

        // Emphasize horizontal slope contrast so even moderate hills & deep canyons pop clearly
        // Flat ground (ny=1): ndl ~= 0.44 -> neutral mid-tone (~0.0)
        // Sunlit cliff (facing NW): ndl -> +0.95 -> bright highlight (+1.0)
        // Shadowed cliff (facing SE): ndl -> -0.55 -> deep dark shadow (-1.0)
        const ndl = nx * sunX + ny * sunY + nz * sunZ;
        const centered = (ndl - 0.44) * 2.35; // maps flat=0, steep sunlit=+1, steep shaded=-1
        // Gentle elevation tint so high peaks subtly separate from deep canyon floors
        const avgY = (y0 + y1 + y2) / 3;
        const elevBoost = Math.max(-0.1, Math.min(0.16, (avgY - 2500) / 36000));

        const bandBase = maxH <= 0x0800 ? 0 : maxH <= 0x0c00 ? 16 : 32;
        rgbH = sampleBandSmooth(bandBase, centered, elevBoost);
        rgbR = lookupRetroColor(maxH, slopeDx);

        // Add subtle dark crease lines on sloped/mountain triangles so every facet & ridge is unmistakable
        if (y0 !== y1 || y1 !== y2) {
          const lift = 2.0; // tiny Y lift prevents z-fighting with triangle fill
          ridgeEdgePos.push(
            x0, y0 + lift, z0, x1, y1 + lift, z1,
            x1, y1 + lift, z1, x2, y2 + lift, z2,
            x2, y2 + lift, z2, x0, y0 + lift, z0
          );
        }
      }

      for (let k = 0; k < 3; k++) {
        colorsHd[cOff] = rgbH[0];
        colorsRetro[cOff] = rgbR[0];
        cOff++;
        colorsHd[cOff] = rgbH[1];
        colorsRetro[cOff] = rgbR[1];
        cOff++;
        colorsHd[cOff] = rgbH[2];
        colorsRetro[cOff] = rgbR[2];
        cOff++;
      }
    };

    for (let r = 0; r < cells; r++) {
      const zN = (r - 32) * CELL_RENDER_SIZE;
      const zS = (r + 1 - 32) * CELL_RENDER_SIZE;
      const zC = (zN + zS) * 0.5;

      for (let c = 0; c < cells; c++) {
        const xW = (c - 32) * CELL_RENDER_SIZE;
        const xE = (c + 1 - 32) * CELL_RENDER_SIZE;
        const xC = (xW + xE) * 0.5;

        const sNW = terrain.signedElevAt(c, r);
        const sNE = terrain.signedElevAt(c + 1, r);
        const sSW = terrain.signedElevAt(c, r + 1);
        const sSE = terrain.signedElevAt(c + 1, r + 1);
        const sC = (((sNW + sNE) >> 1) + ((sSW + sSE) >> 1)) >> 1;

        const yNW = sNW > 0 ? sNW : 0;
        const yNE = sNE > 0 ? sNE : 0;
        const ySW = sSW > 0 ? sSW : 0;
        const ySE = sSE > 0 ? sSE : 0;
        const yC = sC > 0 ? sC : 0;

        // 1. North triangle (NW -> C -> NE)
        const maxN = Math.max(sNW, sNE, sC);
        pushTri(xW, yNW, zN, xC, yC, zC, xE, yNE, zN, maxN, sNW - sNE, maxN <= 0);

        // 2. East triangle (NE -> C -> SE)
        const maxE = Math.max(sNE, sSE, sC);
        pushTri(xE, yNE, zN, xC, yC, zC, xE, ySE, zS, maxE, (sC - ((sNE + sSE) >> 1)) << 1, maxE <= 0);

        // 3. South triangle (SE -> C -> SW)
        const maxS = Math.max(sSW, sSE, sC);
        pushTri(xE, ySE, zS, xC, yC, zC, xW, ySW, zS, maxS, sSW - sSE, maxS <= 0);

        // 4. West triangle (SW -> C -> NW)
        const maxW = Math.max(sNW, sSW, sC);
        pushTri(xW, ySW, zS, xC, yC, zC, xW, yNW, zN, maxW, (((sNW + sSW) >> 1) - sC) << 1, maxW <= 0);
      }
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.colorAttrHd = new THREE.BufferAttribute(colorsHd, 3);
    this.colorAttrRetro = new THREE.BufferAttribute(colorsRetro, 3);
    this.geometry.setAttribute("color", this.colorAttrHd);
    this.geometry.computeVertexNormals();

    const landMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.FrontSide,
    });
    this.landMesh = new THREE.Mesh(this.geometry, landMat);
    this.landMesh.frustumCulled = false;
    this.group.add(this.landMesh);

    // Subtle dark ridge/facet crease overlay for crystal-clear 3D terrain depth in HD mode
    this.edgeGeo = new THREE.BufferGeometry();
    this.edgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(ridgeEdgePos, 3));
    const edgeMat = new THREE.LineBasicMaterial({
      color: 0x100c08,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    this.edgeLines = new THREE.LineSegments(this.edgeGeo, edgeMat);
    this.edgeLines.frustumCulled = false;
    this.group.add(this.edgeLines);

    // Horizon sea plane colored in linear space matching mission water color
    const seaGeo = new THREE.PlaneGeometry(520000, 520000);
    seaGeo.rotateX(-Math.PI / 2);
    const seaMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(waterRgb[0] / 255, waterRgb[1] / 255, waterRgb[2] / 255, THREE.SRGBColorSpace),
    });
    this.waterPlane = new THREE.Mesh(seaGeo, seaMat);
    this.waterPlane.position.y = -6;
    this.group.add(this.waterPlane);
  }

  setRetroShading(retro: boolean): void {
    this.geometry.setAttribute("color", retro ? this.colorAttrRetro : this.colorAttrHd);
    this.edgeLines.visible = !retro;
  }

  dispose(): void {
    this.geometry.dispose();
    (this.landMesh.material as THREE.Material).dispose();
    this.edgeGeo.dispose();
    (this.edgeLines.material as THREE.Material).dispose();
    this.waterPlane.geometry.dispose();
    (this.waterPlane.material as THREE.Material).dispose();
  }
}
