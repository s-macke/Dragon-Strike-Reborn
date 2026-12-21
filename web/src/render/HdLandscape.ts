import * as THREE from "three";
import type { GameData } from "../assets/types";
import { TICK_DT } from "../sim/math";
import { groundFragment, groundVertex, NOISE_PERIOD, skyFragment, skyVertex } from "./landscapeShaders";

// Art direction for each TERRAIN.COL theme, in the order used by the mission data.
// Sky colors are sRGB. Three converts them to linear light for the shaders.
const THEMES = [
  { horizon: 0xf8dcc0, middle: 0xb18ba4, zenith: 0x4c598b, mist: 0xb298aa, density: 0.000014 }, // sandstone
  { horizon: 0xf8e3b9, middle: 0x92b5cb, zenith: 0x385b88, mist: 0xc3b7ab, density: 0.000016 }, // dry plains
  { horizon: 0xd9e3dd, middle: 0x78afd6, zenith: 0x305da3, mist: 0x94bedb, density: 0.000016 }, // grass
  { horizon: 0xdaf2ff, middle: 0x76b2dd, zenith: 0x305c8c, mist: 0xa3cfee, density: 0.000020 }, // ice
  { horizon: 0xc3d6c6, middle: 0x7b9fa4, zenith: 0x334a6a, mist: 0x84aca4, density: 0.000024 }, // marsh
];

// A single repeatable noise field for the whole renderer. Mipmaps filter out
// fine grain at grazing angles, where it would otherwise shimmer during flight.
function createNoise(): THREE.DataTexture {
  const cells = new Uint8Array(NOISE_PERIOD * NOISE_PERIOD);
  let seed = 0x64726b65;
  for (let i = 0; i < cells.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    cells[i] = seed >>> 24;
  }
  const mask = NOISE_PERIOD - 1;
  const at = (x: number, y: number) => cells[(x & mask) + (y & mask) * NOISE_PERIOD];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  function noise(x: number, y: number): number {
    const a = Math.floor(x);
    const b = Math.floor(y);
    const u = smooth(x - a);
    const v = smooth(y - b);
    const top = at(a, b) * (1 - u) + at(a + 1, b) * u;
    const bottom = at(a, b + 1) * (1 - u) + at(a + 1, b + 1) * u;
    return top * (1 - v) + bottom * v;
  }

  // Bake both scales once. Rotating by an integer matrix keeps each octave
  // seamless across the tile boundary and avoids axis-aligned streaks.
  const resolution = 16;
  const size = NOISE_PERIOD * resolution;
  const bytes = new Uint8Array(size * size * 2);
  for (let i = 0; i < size * size; i++) {
    const x = ((i % size) + 0.5) / resolution;
    const y = (Math.floor(i / size) + 0.5) / resolution;
    const base = noise(x, y);
    const layered = 0.55 * base
      + 0.255 * noise(x - 2 * y, 2 * x + y)
      + 0.13 * noise(-3 * x - 4 * y, 4 * x - 3 * y)
      + 0.065 * noise(-11 * x + 2 * y, -2 * x - 11 * y);
    bytes[i * 2] = Math.round(base);
    bytes[i * 2 + 1] = Math.round(layered);
  }
  const texture = new THREE.DataTexture(bytes, size, size, THREE.RGFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Shared HD resources. Changing missions updates uniforms without rebuilding shaders. */
export class HdLandscape {
  readonly fog = new THREE.Fog(0, 5000, 97000);
  private readonly uniforms = {
    field: { value: createNoise() },
    time: { value: 0 },
    theme: { value: 0 },
    horizon: { value: this.fog.color },
    skyMid: { value: new THREE.Color() },
    skyTop: { value: new THREE.Color() },
    mistColor: { value: new THREE.Color() },
    mistDensity: { value: 0 },
    altitudeBands: { value: new THREE.Vector4() },
    waterTint: { value: new THREE.Color() },
  };

  readonly ground = new THREE.ShaderMaterial({
    name: "HD terrain",
    uniforms: this.uniforms,
    vertexShader: groundVertex,
    fragmentShader: groundFragment,
  });

  readonly sky = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.ShaderMaterial({
      name: "HD sky",
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
    })
  );

  constructor() {
    // Draw at far depth after the opaque landscape and before transparent sprites.
    this.sky.frustumCulled = false;
    this.sky.renderOrder = 1;
  }

  setMission(data: GameData, missionId: number): void {
    const index = data.mission_terrain_themes[missionId];
    const theme = THEMES[index] ?? THEMES[0];
    const u = this.uniforms;
    u.theme.value = THEMES[index] ? index : 0;
    this.fog.color.setHex(theme.horizon);
    u.skyMid.value.setHex(theme.middle);
    u.skyTop.value.setHex(theme.zenith);
    u.mistColor.value.setHex(theme.mist);
    u.mistDensity.value = theme.density;
    const [r, g, b] = data.pal0[data.mission_water_colors[missionId]] ?? [0, 0, 170];
    u.waterTint.value.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
    // M00 and M23 share a high plateau. Raise the rock and snow transitions
    // there so the valley below the Flying Citadel still reads as grassland.
    if (missionId === 0 || missionId === 23) u.altitudeBands.value.set(3750, 7450, 7000, 8600);
    else u.altitudeBands.value.set(1970, 4210, 4600, 7900);
    u.time.value = 0;
  }

  setTime(tick: number, alpha: number): void {
    // Like the camera, interpolate from the previous tick up to the current one.
    this.uniforms.time.value = Math.max(0, tick - 1 + alpha) * TICK_DT;
  }

  dispose(): void {
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.ground.dispose();
    this.uniforms.field.value.dispose();
  }
}
