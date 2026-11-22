import * as THREE from "three";
import type { GameData } from "../assets/types";
import { CELL_RENDER_SIZE, MAP_CELLS, type MissionTerrain } from "../sim/terrain";

/**
 * Full 64x64 DragonStrike faceted terrain mesh (4 center-fanned triangles per cell = 15,876 triangles)
 * reproducing exact MATH.EXE:0x4E92 + VGA.EXE:0x1AD2 + TERRAIN.COL 3-band altitude & slope shading:
 *   - Band 0 (maxH <= 0x0800): lowlands   (TERRAIN.COL indices 0..15, center 8)
 *   - Band 1 (maxH <= 0x0C00): highlands  (TERRAIN.COL indices 16..31, center 24)
 *   - Band 2 (maxH >  0x0C00): peaks      (TERRAIN.COL indices 32..47, center 40)
 *   - HD Mode:    smooth word-indexed Lambertian shading (vga_shade_words[-64..+64]) + subtle N/S facet relief
 *   - Retro Mode: exact DOS VGA.EXE byte-offset shading (vga_shade_bytes[-64..+64])
 *
 * All VGA sRGB palette colors are converted into Three.js linear space via THREE.Color.setRGB(..., SRGBColorSpace)
 * so renderer.outputColorSpace = SRGBColorSpace produces authentic deep VGA contrast without double-gamma washout.
 */
export class TerrainMesh {
  readonly group = new THREE.Group();
  readonly landMesh: THREE.Mesh;
  readonly waterPlane: THREE.Mesh;

  private readonly colorAttrHd: THREE.BufferAttribute;
  private readonly colorAttrRetro: THREE.BufferAttribute;
  private readonly geometry: THREE.BufferGeometry;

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

    const shadeWords = gameData.vga_shade_words; // 129 entries for d in [-64..+64] -> values [-7..+7]
    const shadeBytes = gameData.vga_shade_bytes; // 129 entries for d in [-64..+64]

    const cells = MAP_CELLS - 1; // 63 x 63 cells
    const triCount = cells * cells * 4;
    const positions = new Float32Array(triCount * 9);
    const colorsHd = new Float32Array(triCount * 9);
    const colorsRetro = new Float32Array(triCount * 9);

    let pOff = 0;
    let cOff = 0;

    // Exact MATH.EXE:0x4E92 + VGA.EXE:0x1AD2 triangle shading
    const lookupBandColor = (
      maxH: number,
      slopeDx: number,
      slopeDz: number,
      table: number[],
      addFacetRelief: boolean
    ): [number, number, number] => {
      if (maxH <= 0) return waterLin;

      // Symmetric right-shift (>> 3 matches close-range DOS quadtree leaf crispness so hills & facets stand out clearly)
      let d = slopeDx >= 0 ? slopeDx >> 3 : -((-slopeDx) >> 3);
      if (addFacetRelief) {
        // Blend subtle N-S slope contribution so north/south-facing slopes also show distinct triangle shading
        const dzTerm = slopeDz >= 0 ? slopeDz >> 4 : -((-slopeDz) >> 4);
        d += dzTerm;
      }
      d = Math.max(-64, Math.min(64, d));

      let shade = table[d + 64] ?? 0;
      if (addFacetRelief) {
        // Widen slightly within the authentic [-7..+7] VGA ramp so dark facets stay deep brown
        // and NEVER underflow into TERRAIN.COL band-0 slot 0 (which is pure red [207,24,0] in Theme 0!)
        shade = Math.max(-7, Math.min(7, Math.round(shade * 1.15)));
      } else {
        shade = Math.max(-7, Math.min(7, shade));
      }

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
      slopeDz: number,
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

      const rgbH = isWater ? waterLin : lookupBandColor(maxH, slopeDx, slopeDz, shadeWords, true);
      const rgbR = isWater ? waterLin : lookupBandColor(maxH, slopeDx, 0, shadeBytes, false);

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

        // 1. North triangle (NW -> C -> NE) — exact MATH.EXE slope_dx = sNW - sNE
        const maxN = Math.max(sNW, sNE, sC);
        const wN = maxN <= 0;
        pushTri(
          xW, yNW, zN,
          xC, yC, zC,
          xE, yNE, zN,
          maxN,
          sNW - sNE,
          (((sNW + sNE) >> 1) - sC) << 1,
          wN
        );

        // 2. East triangle (NE -> C -> SE) — exact MATH.EXE slope_dx = (sC - avg(sNE, sSE)) * 2
        const maxE = Math.max(sNE, sSE, sC);
        const wE = maxE <= 0;
        pushTri(
          xE, yNE, zN,
          xC, yC, zC,
          xE, ySE, zS,
          maxE,
          (sC - ((sNE + sSE) >> 1)) << 1,
          sNE - sSE,
          wE
        );

        // 3. South triangle (SE -> C -> SW) — exact MATH.EXE slope_dx = sSW - sSE
        const maxS = Math.max(sSW, sSE, sC);
        const wS = maxS <= 0;
        pushTri(
          xE, ySE, zS,
          xC, yC, zC,
          xW, ySW, zS,
          maxS,
          sSW - sSE,
          (sC - ((sSW + sSE) >> 1)) << 1,
          wS
        );

        // 4. West triangle (SW -> C -> NW) — exact MATH.EXE slope_dx = (avg(sNW, sSW) - sC) * 2
        const maxW = Math.max(sNW, sSW, sC);
        const wW = maxW <= 0;
        pushTri(
          xW, ySW, zS,
          xC, yC, zC,
          xW, yNW, zN,
          maxW,
          (((sNW + sSW) >> 1) - sC) << 1,
          sNW - sSW,
          wW
        );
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
  }

  dispose(): void {
    this.geometry.dispose();
    (this.landMesh.material as THREE.Material).dispose();
    this.waterPlane.geometry.dispose();
    (this.waterPlane.material as THREE.Material).dispose();
  }
}
