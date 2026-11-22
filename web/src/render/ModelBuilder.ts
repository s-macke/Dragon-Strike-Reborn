import * as THREE from "three";
import type { GameData, ModelsBundle, RawModelData } from "../assets/types";

/**
 * Converts MATH.EXE 3D polygon models (models.json) into cached Three.js Groups
 * with Z-reflection, reversed triangle winding, PAL.CMP[0] sRGB->linear colors, and 12 species recolors.
 */
export class ModelBuilder {
  private readonly pal0Linear: [number, number, number][];
  private readonly bundle: ModelsBundle;
  private readonly cache = new Map<string, THREE.Group>();

  constructor(gameData: GameData, bundle: ModelsBundle) {
    const tmp = new THREE.Color();
    this.pal0Linear = gameData.pal0.map(([r, g, b]) => {
      tmp.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
      return [tmp.r, tmp.g, tmp.b];
    });
    this.bundle = bundle;
  }

  /** Clone a 3D structure model (typeId 60..79, intact or destroyed). */
  createStructure(typeId: number, destroyed = false): THREE.Group {
    const info = this.bundle.structures[String(typeId)];
    const modelName = info ? (destroyed ? info.destroyed : info.intact) : "0x316a";
    const key = `struct:${modelName}`;
    let tpl = this.cache.get(key);
    if (!tpl) {
      const raw = this.bundle.models[modelName];
      tpl = raw ? this.buildGroup(raw, null, 1.0) : new THREE.Group();
      this.cache.set(key, tpl);
    }
    return tpl.clone(true);
  }

  /**
   * Clone a 3D creature polygon model for species typeId (0..12) and wing-flap frame (0..4).
   * Used both for the player's mount in 3rd-person chase cam AND for optional 3D enemy dragons (P toggle)!
   */
  createCreature(typeId: number, frameIdx: number): THREE.Group {
    if (typeId === 12) {
      const key = "beholder";
      let tpl = this.cache.get(key);
      if (!tpl) {
        const raw = this.bundle.models[this.bundle.beholder];
        tpl = raw ? this.buildGroup(raw, null, 1.0) : new THREE.Group();
        this.cache.set(key, tpl);
      }
      return tpl.clone(true);
    }

    const f = Math.max(0, Math.min(this.bundle.dragon_frames.length - 1, frameIdx));
    const species = Math.max(0, Math.min(this.bundle.species_recolors.length - 1, typeId));
    const key = `dragon:${species}:${f}`;
    let tpl = this.cache.get(key);
    if (!tpl) {
      const modelName = this.bundle.dragon_frames[f];
      const raw = this.bundle.models[modelName];
      const recolor = this.bundle.species_recolors[species] ?? null;
      tpl = raw ? this.buildGroup(raw, recolor, 1.0) : new THREE.Group();
      this.cache.set(key, tpl);
    }
    return tpl.clone(true);
  }

  private resolveColor(rawIdx: number, recolor: number[] | null): [number, number, number] {
    let idx = rawIdx & 0xff;
    if (recolor && idx < recolor.length) {
      idx = recolor[idx] & 0xff;
    }
    return this.pal0Linear[idx] ?? [0.45, 0.45, 0.45];
  }

  private buildGroup(raw: RawModelData, recolor: number[] | null, scale: number): THREE.Group {
    const group = new THREE.Group();
    const verts = raw.vertices;

    // 1. Filled convex N-gon faces (triangulated fan, Z negated, winding reversed)
    const triPositions: number[] = [];
    const triColors: number[] = [];

    for (const face of raw.faces) {
      const idxs = face.verts;
      if (idxs.length < 3) continue;
      const [r, g, b] = this.resolveColor(face.color, recolor);
      const v0 = verts[idxs[0]];
      if (!v0) continue;

      for (let i = 1; i < idxs.length - 1; i++) {
        const v1 = verts[idxs[i + 1]]; // reversed winding for Z reflection
        const v2 = verts[idxs[i]];
        if (!v1 || !v2) continue;

        triPositions.push(
          v0[0] * scale, v0[1] * scale, -v0[2] * scale,
          v1[0] * scale, v1[1] * scale, -v1[2] * scale,
          v2[0] * scale, v2[1] * scale, -v2[2] * scale
        );
        triColors.push(r, g, b, r, g, b, r, g, b);
      }
    }

    if (triPositions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(triPositions, 3));
      geo.setAttribute("color", new THREE.Float32BufferAttribute(triColors, 3));
      geo.computeVertexNormals();

      const mat = new THREE.MeshLambertMaterial({
        vertexColors: true,
        flatShading: true,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      group.add(mesh);
    }

    // 2. Wireframe lines (ship masts, rigging, towers, dragon horns/details)
    const linePositions: number[] = [];
    const lineColors: number[] = [];
    for (const ln of raw.lines) {
      if (ln.verts.length < 2) continue;
      const [r, g, b] = this.resolveColor(ln.color, recolor);
      for (let i = 0; i < ln.verts.length - 1; i++) {
        const a = verts[ln.verts[i]];
        const bVert = verts[ln.verts[i + 1]];
        if (!a || !bVert) continue;
        linePositions.push(
          a[0] * scale, a[1] * scale, -a[2] * scale,
          bVert[0] * scale, bVert[1] * scale, -bVert[2] * scale
        );
        lineColors.push(r, g, b, r, g, b);
      }
    }

    if (linePositions.length > 0) {
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(linePositions, 3));
      lineGeo.setAttribute("color", new THREE.Float32BufferAttribute(lineColors, 3));
      const lineMat = new THREE.LineBasicMaterial({ vertexColors: true });
      const lines = new THREE.LineSegments(lineGeo, lineMat);
      group.add(lines);
    }

    return group;
  }
}
