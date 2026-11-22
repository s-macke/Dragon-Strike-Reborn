import * as THREE from "three";
import { BAM16_TO_RAD, toI16, toU16 } from "../sim/math";

/**
 * Coordinate space bridge between DragonStrike DOS engine and Three.js:
 *
 * DOS World Space (left-handed, +Y up):
 *   +X = East, +Y = Up, +Z = North
 * DOS Render Space (2:1 horizontal scale):
 *   rx = world_x * 2, ry = world_y, rz = world_z * 2
 * Three.js World Space (right-handed, +Y up, -Z forward):
 *   tx = rx = world_x * 2
 *   ty = ry = world_y
 *   tz = -rz = -world_z * 2
 *
 * DOS BAM16 Euler angles (Yaw -> Pitch -> Roll):
 *   yaw:   0 = North (+Z -> Three -Z), 0x4000 = East (+X)  => Three Y = -yawRad
 *   pitch: negative = nose UP, positive = nose DOWN         => Three X = -pitchRad
 *   roll:  positive = bank RIGHT (right wing down)          => Three Z = -rollRad
 */

export function dosWorldToThreePos(x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(x * 2, y, -z * 2);
}

export function dosAnglesToThreeEuler(yaw: number, pitch: number, roll: number, out = new THREE.Euler()): THREE.Euler {
  const yawRad = toU16(yaw) * BAM16_TO_RAD;
  const pitchRad = toI16(pitch) * BAM16_TO_RAD;
  const rollRad = toI16(roll) * BAM16_TO_RAD;
  return out.set(-pitchRad, -yawRad, -rollRad, "YXZ");
}

export function dosAnglesToThreeQuat(
  yaw: number,
  pitch: number,
  roll: number,
  out = new THREE.Quaternion()
): THREE.Quaternion {
  const e = dosAnglesToThreeEuler(yaw, pitch, roll);
  return out.setFromEuler(e);
}

/** Shortest-arc interpolation for uint16 BAM16 yaw angles. */
export function lerpBam16U(a: number, b: number, alpha: number): number {
  const diff = toI16(b - a);
  return toU16(Math.round(a + diff * alpha));
}

/** Shortest-arc interpolation for int16 BAM16 pitch/roll angles. */
export function lerpBam16S(a: number, b: number, alpha: number): number {
  const diff = toI16(b - a);
  return toI16(Math.round(a + diff * alpha));
}

export function lerpNum(a: number, b: number, alpha: number): number {
  return a + (b - a) * alpha;
}
