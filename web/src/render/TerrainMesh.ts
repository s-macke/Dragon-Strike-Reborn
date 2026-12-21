import * as THREE from "three";
import type { GameData } from "../assets/types";
import { CELL_RENDER_SIZE, MAP_CELLS, type MissionTerrain } from "../sim/terrain";

// Water inside the map already belongs to the terrain mesh. Cover only the
// four strips outside it so a large second plane cannot bleed through low land.
function oceanBorder(): THREE.BufferGeometry {
  const outer = 260000;
  const min = -(MAP_CELLS / 2) * CELL_RENDER_SIZE;
  const max = min + (MAP_CELLS - 1) * CELL_RENDER_SIZE;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([
    -outer, 0, -outer, outer, 0, -outer, outer, 0, outer, -outer, 0, outer,
    min, 0, min, max, 0, min, max, 0, max, min, 0, max,
  ], 3));
  const indices = [];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    indices.push(i, i + 4, j + 4, i, j + 4, j);
  }
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Both display modes use the same four triangles per heightfield cell.
 * The DOS colors are baked into the mesh. HD uses its face normals instead.
 */
export class TerrainMesh {
  readonly group = new THREE.Group();
  readonly landMesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  readonly waterPlane: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;

  private readonly retroLand = new THREE.MeshBasicMaterial({ vertexColors: true });
  private readonly retroWater: THREE.MeshBasicMaterial;
  private readonly retroPlane = new THREE.PlaneGeometry(520000, 520000).rotateX(-Math.PI / 2);
  private readonly hdBorder = oceanBorder();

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
    const seaColor = new THREE.Color().setRGB(waterRgb[0] / 255, waterRgb[1] / 255, waterRgb[2] / 255, THREE.SRGBColorSpace);
    const waterLin: [number, number, number] = [seaColor.r, seaColor.g, seaColor.b];

    const shadeBytes = gameData.vga_shade_bytes; // 129 entries for d in [-64..+64]

    const cells = MAP_CELLS - 1; // 63 x 63 cells
    const triCount = cells * cells * 4;
    const positions = new Float32Array(triCount * 9);
    const colorsRetro = new Float32Array(triCount * 9);
    let pOff = 0;
    let cOff = 0;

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
      slopeDx: number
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

      const color = lookupRetroColor(maxH, slopeDx);
      for (let k = 0; k < 3; k++) {
        colorsRetro[cOff++] = color[0];
        colorsRetro[cOff++] = color[1];
        colorsRetro[cOff++] = color[2];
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
        pushTri(xW, yNW, zN, xC, yC, zC, xE, yNE, zN, maxN, sNW - sNE);

        // 2. East triangle (NE -> C -> SE)
        const maxE = Math.max(sNE, sSE, sC);
        pushTri(xE, yNE, zN, xC, yC, zC, xE, ySE, zS, maxE, (sC - ((sNE + sSE) >> 1)) << 1);

        // 3. South triangle (SE -> C -> SW)
        const maxS = Math.max(sSW, sSE, sC);
        pushTri(xE, ySE, zS, xC, yC, zC, xW, ySW, zS, maxS, sSW - sSE);

        // 4. West triangle (SW -> C -> NW)
        const maxW = Math.max(sNW, sSW, sC);
        pushTri(xW, ySW, zS, xC, yC, zC, xW, yNW, zN, maxW, (((sNW + sSW) >> 1) - sC) << 1);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colorsRetro, 3));
    geometry.computeVertexNormals();
    this.landMesh = new THREE.Mesh(geometry, this.retroLand);
    this.landMesh.frustumCulled = false;

    this.retroWater = new THREE.MeshBasicMaterial({ color: seaColor });
    this.waterPlane = new THREE.Mesh(this.retroPlane, this.retroWater);
    this.waterPlane.position.y = -6;
    this.group.add(this.landMesh, this.waterPlane);
  }

  /** The HD material is owned by the renderer and survives mission changes. */
  setHdMaterial(material: THREE.ShaderMaterial | null): void {
    this.landMesh.material = material ?? this.retroLand;
    this.waterPlane.material = material ?? this.retroWater;
    this.waterPlane.geometry = material ? this.hdBorder : this.retroPlane;
    this.waterPlane.position.y = material ? 0 : -6;
  }

  dispose(): void {
    this.landMesh.geometry.dispose();
    this.retroPlane.dispose();
    this.hdBorder.dispose();
    this.retroLand.dispose();
    this.retroWater.dispose();
  }
}
