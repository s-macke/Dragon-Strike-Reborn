import type { EntityState, WorldState } from "./world";

/**
 * Exact MAIN.EXE:0x4C31 structure AABB collision check.
 * Checks entity `mover` against all active intact 3D structures (even slots 2..18, typeId 60..79).
 * Returns the colliding structure slot, or -1 if no hit.
 */
export function checkStructureCollision(world: WorldState, mover: EntityState): number {
  const aabbTable = world.gameData.structure_aabbs;
  for (let slot = 2; slot < world.entities.length; slot += 2) {
    const st = world.entities[slot];
    if (st.active === 0) continue;
    if (st.typeId < 60 || st.typeId > 79) continue;
    // Destroyed siege camp (63) or ships (74..77) with HP == 0 have no collision
    if ((st.typeId === 63 || (st.typeId >= 74 && st.typeId <= 77)) && st.hp <= 0) {
      continue;
    }
    const dx = mover.x - st.x;
    if (dx >= 2048 || dx <= -2048) continue;
    const dy = mover.y - st.y;
    if (dy >= 1024 || dy <= -1024) continue;
    const dz = mover.z - st.z;
    if (dz >= 2048 || dz <= -2048) continue;

    const boxes = aabbTable[String(st.typeId)];
    if (!boxes || boxes.length === 0) continue;

    // Convert to render units (dx*2, dy, dz*2)
    const rx = dx * 2;
    const ry = dy;
    const rz = dz * 2;

    for (const [xMin, xMax, yMin, yMax, zMin, zMax] of boxes) {
      if (rx >= xMin && rx <= xMax && ry >= yMin && ry <= yMax && rz >= zMin && rz <= zMax) {
        return slot;
      }
    }
  }
  return -1;
}

/** Exact MAIN.EXE:0x5D73 cubic proximity test: |dx| < radius && |dy| < radius && |dz| < radius. */
export function withinCubeRadius(a: EntityState, b: EntityState, radius: number): boolean {
  return (
    Math.abs(a.x - b.x) < radius &&
    Math.abs(a.y - b.y) < radius &&
    Math.abs(a.z - b.z) < radius
  );
}
