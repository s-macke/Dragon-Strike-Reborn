import { Raycaster, Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";
import gameDataJson from "../../../public/assets/game_data.json";
import type { GameData } from "../../assets/types";
import { TICK_DT } from "../../sim/math";
import { CELL_RENDER_SIZE, MAP_CELLS } from "../../sim/terrain";
import { createWorld } from "../../sim/world";
import { HdLandscape } from "../HdLandscape";
import { TerrainMesh } from "../TerrainMesh";

const gameData = gameDataJson as unknown as GameData;

describe("Landscape rendering", () => {
  it("uses the mission theme and water palette and keeps the sky and fog aligned", () => {
    const hd = new HdLandscape();
    const u = hd.ground.uniforms;
    const horizons = new Map<number, number>();
    for (const { mission_id: id } of gameData.missions) {
      hd.setMission(gameData, id);
      const theme = gameData.mission_terrain_themes[id];
      expect(u.theme.value).toBe(theme);
      const [r, g, b] = gameData.pal0[gameData.mission_water_colors[id]];
      expect(u.waterTint.value.getHex()).toBe((r << 16) | (g << 8) | b);
      const horizon = hd.fog.color.getHex();
      expect(hd.sky.material.uniforms.horizon.value.getHex()).toBe(horizon);
      expect(u.horizon.value.getHex()).toBe(horizon);
      if (horizons.has(theme)) expect(horizon).toBe(horizons.get(theme));
      horizons.set(theme, horizon);
    }
    expect(new Set(horizons.values()).size).toBe(5);
    hd.dispose();
  });

  it("interpolates wind and water with the camera and resets them on mission change", () => {
    const hd = new HdLandscape();
    hd.setMission(gameData, 0);
    const plateau = hd.ground.uniforms.altitudeBands.value.clone();
    hd.setTime(0, 0);
    expect(hd.ground.uniforms.time.value).toBe(0);
    hd.setTime(10, 0.5);
    expect(hd.ground.uniforms.time.value).toBeCloseTo(9.5 * TICK_DT);
    hd.setTime(10, 1);
    const paused = hd.sky.material.uniforms.time.value;
    hd.setTime(10, 1);
    expect(hd.ground.uniforms.time.value).toBe(paused);
    hd.setMission(gameData, 1);
    expect(hd.sky.material.uniforms.time.value).toBe(0);
    expect(hd.ground.uniforms.altitudeBands.value.z).toBeLessThan(plateau.z);
    hd.setMission(gameData, 23);
    expect(hd.ground.uniforms.altitudeBands.value).toEqual(plateau);
    hd.dispose();
  });

  it("preserves the flight surface and DOS colors when switching modes", () => {
    const { terrain } = createWorld(gameData, 1);
    const mesh = new TerrainMesh(terrain, gameData, 1);
    const hd = new HdLandscape();
    const land = mesh.landMesh.material;
    const water = mesh.waterPlane.material;
    const geometry = mesh.landMesh.geometry;
    const colors = geometry.getAttribute("color");
    const positions = geometry.getAttribute("position");
    const verticesPerCell = 4 * 3;
    expect(positions.count).toBe((MAP_CELLS - 1) ** 2 * verticesPerCell);
    // Sample a corner and center in each row along the map diagonal.
    for (let i = 0; i < positions.count; i += verticesPerCell * MAP_CELLS) {
      for (const j of [i, i + 1]) {
        const height = terrain.sampleGroundY(positions.getX(j) / 2, -positions.getZ(j) / 2);
        expect(positions.getY(j)).toBe(height);
        expect(geometry.getAttribute("normal").getY(j)).toBeGreaterThan(0);
      }
    }
    mesh.setHdMaterial(hd.ground);
    expect(mesh.landMesh.material).toBe(hd.ground);
    expect(mesh.waterPlane.material).toBe(hd.ground);
    expect(mesh.landMesh.geometry).toBe(geometry);
    mesh.setHdMaterial(null);
    expect(mesh.landMesh.material).toBe(land);
    expect(mesh.waterPlane.material).toBe(water);
    expect(mesh.landMesh.geometry.getAttribute("color")).toBe(colors);

    const onDispose = vi.fn();
    hd.ground.addEventListener("dispose", onDispose);
    mesh.setHdMaterial(hd.ground);
    mesh.dispose();
    expect(onDispose).not.toHaveBeenCalled();
    hd.dispose();
    expect(onDispose).toHaveBeenCalledOnce();
  });

  it("keeps the HD ocean outside the heightfield and restores the full Retro plane", () => {
    const { terrain } = createWorld(gameData, 8);
    const mesh = new TerrainMesh(terrain, gameData, 8);
    const hd = new HdLandscape();
    const oceanAt = (x: number, z: number) => {
      mesh.waterPlane.updateMatrixWorld();
      const ray = new Raycaster(new Vector3(x, 100, z), new Vector3(0, -1, 0));
      return ray.intersectObject(mesh.waterPlane).length > 0;
    };
    mesh.setHdMaterial(hd.ground);
    expect(oceanAt(0, 0)).toBe(false);
    for (const edge of [-MAP_CELLS / 2, MAP_CELLS / 2 - 1]) {
      const boundary = edge * CELL_RENDER_SIZE;
      const step = Math.sign(edge);
      expect(oceanAt(boundary - step, 0)).toBe(false);
      expect(oceanAt(0, boundary - step)).toBe(false);
      expect(oceanAt(boundary + step, 0)).toBe(true);
      expect(oceanAt(0, boundary + step)).toBe(true);
    }
    mesh.setHdMaterial(null);
    expect(oceanAt(0, 0)).toBe(true);
    mesh.dispose();
    hd.dispose();
  });
});
