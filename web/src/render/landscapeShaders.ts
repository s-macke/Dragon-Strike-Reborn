// The noise texture repeats every 32 cells, with smooth noise in red
// and four octaves of the same field in green.
export const NOISE_PERIOD = 32;

// The sky and ground use the same light direction, wind and horizon color.
// All shading stays in linear light until the final Three.js output transform.
const common = /* glsl */ `
  uniform sampler2D field;
  uniform float time;
  uniform int theme;
  uniform vec3 horizon;

  const int ROCK = 0;
  const int PLAINS = 1;
  const int ICE = 3;
  const int MARSH = 4;
  const vec3 sun = normalize(vec3(-0.72, 0.44, -0.53));
  const vec2 wind = vec2(0.009, -0.004);

  float noiseAt(vec2 p) {
    return texture2D(field, p / ${NOISE_PERIOD}.0).r;
  }

  float patches(vec2 p) {
    return texture2D(field, p / ${NOISE_PERIOD}.0).g;
  }
`;

export const skyVertex = /* glsl */ `
  varying vec3 direction;
  void main() {
    direction = position;
    // Ignore camera translation. The sky turns and banks with the horizon.
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = clip.xyww;
  }
`;

export const skyFragment = /* glsl */ `
  ${common}
  varying vec3 direction;
  uniform vec3 skyMid;
  uniform vec3 skyTop;

  void main() {
    vec3 ray = normalize(direction);
    float h = max(0.0, ray.y);
    vec3 sky = mix(horizon, skyMid, 1.0 - exp(-8.6 * h));
    sky = mix(sky, skyTop, smoothstep(0.04, 0.65, h));

    float light = clamp(dot(ray, sun), 0.0, 1.0);
    vec3 glow = vec3(0.42, 0.26, 0.115) * pow(light, 9.0)
              + vec3(0.48, 0.33, 0.15) * pow(light, 48.0);
    sky += glow * smoothstep(0.0, 0.15, h);

    // Project on a horizontal cloud layer. The offset bounds detail near the horizon.
    vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * ray.xz / (h + 0.086);
    q = q * vec2(0.63, 1.06) + vec2(20.3, 1.11) + wind * time;
    q.y += 0.26 * noiseAt(q * 0.67);
    float cloud = patches(q) + 0.06 * noiseAt(q * 9.5);
    float cover = smoothstep(0.012, 0.097, h) * (1.0 - smoothstep(0.46, 0.79, h));
    float form = 0.57 * smoothstep(0.557, 0.613, cloud) + 0.26 * smoothstep(0.65, 0.683, cloud);
    vec3 highlight = mix(vec3(0.83, 0.88, 1.0), vec3(1.0, 0.96, 0.79), theme == ROCK ? 0.86 : 0.22);
    vec3 shadow = mix(skyMid, horizon, 0.56);
    float edge = smoothstep(0.55, 0.74, cloud - 0.11 * (noiseAt(q * 2.35) - 0.5));
    sky = mix(sky, mix(shadow, highlight, edge), form * cover * 0.85);
    gl_FragColor = vec4(sky, 1.0);
    #include <colorspace_fragment>
  }
`;

export const groundVertex = /* glsl */ `
  varying vec3 worldPos;
  varying vec3 slope;
  void main() {
    worldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    slope = mat3(modelMatrix) * normal;
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

export const groundFragment = /* glsl */ `
  ${common}
  varying vec3 worldPos;
  varying vec3 slope;
  uniform vec3 mistColor;
  uniform float mistDensity;
  uniform vec4 altitudeBands;
  uniform vec3 waterTint;

  vec3 sea(vec2 uv, float dist, float grain, float variation) {
    vec2 p = mat2(0.96, 0.24, -0.24, 0.96) * uv;
    float detail = 1.0 - smoothstep(2600.0, 9000.0, dist);
    if (theme == ICE) {
      // The ice field stays still. Fade cracks well before the ships at the horizon.
      vec3 color = mix(vec3(0.107, 0.318, 0.50), vec3(0.60, 0.88, 0.94), clamp(0.38 + variation * 1.6, 0.0, 1.0));
      float streak = noiseAt(p * vec2(0.0008, 0.009) + grain * 2.0);
      color += vec3(0.17, 0.18, 0.19) * smoothstep(0.68, 0.84, streak) * detail * 0.52;
      float crack = abs(noiseAt(uv * 0.00072 + vec2(9.0, 3.0) + variation * 0.04) - 0.36);
      float strength = 1.0 - smoothstep(1000.0, 3800.0, dist);
      color *= 1.0 - strength * 0.14 * (1.0 - smoothstep(0.001, 0.009, crack));
      return color + 0.12 * strength * (1.0 - smoothstep(0.002, 0.011, abs(crack - 0.012)));
    }

    // Long swells break into shorter, brighter ripples on low passes.
    float swell = noiseAt(p * vec2(0.003, 0.021) + grain * 1.4 + vec2(0.05, 0.23) * time);
    float ripple = noiseAt(p * vec2(0.024, 0.142) + 1.3 * swell + vec2(-0.2, 0.48) * time);
    float crest = smoothstep(0.69, 0.81, mix(swell, ripple, 0.68));
    vec3 color = mix(vec3(0.025, 0.107, 0.196), vec3(0.055, 0.242, 0.34), grain);
    color = mix(color, waterTint, 0.22);
    return color * (0.90 + 0.20 * swell) + vec3(0.11, 0.15, 0.17) * crest * detail;
  }

  vec3 sandstone(float light, float grain, float mottle) {
    float layer = worldPos.y / 1040.0 + (grain - 0.5) * 0.23 + (mottle - 0.5) * 0.07 + worldPos.x * 0.000031;
    float beds = smoothstep(0.46, 0.57, sin(layer * 6.28)) * 0.5
               + smoothstep(0.73, 0.82, sin(layer * 18.85 + 0.9)) * 0.32;
    vec3 rock = mix(vec3(0.106, 0.043, 0.066), vec3(0.93, 0.51, 0.22), pow(light, 1.32));
    vec3 seam = mix(vec3(0.095, 0.038, 0.06), vec3(0.76, 0.278, 0.135), light);
    vec3 sand = mix(vec3(0.16, 0.071, 0.091), vec3(0.98, 0.70, 0.38), light);
    vec3 color = mix(mix(rock, seam, beds * 0.52), sand, smoothstep(0.95, 0.998, slope.y) * 0.65);
    return color * (0.89 + 0.13 * smoothstep(0.20, 0.68, grain));
  }

  vec3 glacier(vec2 uv, float light, float grain, float mottle) {
    vec3 snow = mix(vec3(0.18, 0.37, 0.65), vec3(1.0, 0.988, 0.935), light);
    vec3 ice = mix(vec3(0.042, 0.13, 0.348), vec3(0.32, 0.748, 0.815), light);
    float capped = smoothstep(0.89, 0.97, slope.y + (grain - 0.5) * 0.12 + (mottle - 0.5) * 0.05);
    float lines = noiseAt(uv * 0.0012 + worldPos.y * 0.0007);
    return (mix(ice, snow, capped) + 0.11 * lines * lines) * (0.79 + 0.21 * smoothstep(0.0, 160.0, worldPos.y));
  }

  vec3 lowlands(float light, float grain, float mottle, float variation) {
    vec3 grass = mix(vec3(0.019, 0.087, 0.075), vec3(0.40, 0.556, 0.142), light * (0.75 * light + 0.25));
    grass = mix(grass, vec3(0.22, 0.37, 0.09), 0.33 * smoothstep(0.44, 0.62, grain) * light);
    vec3 canopy = mix(vec3(0.013, 0.052, 0.049), vec3(0.13, 0.25, 0.115), light);
    float trees = 1.0 - smoothstep(0.32, 0.41, grain + 0.10 * (mottle - 0.5));
    trees *= 1.0 - smoothstep(1800.0, 2500.0, worldPos.y);
    grass = mix(grass, canopy, trees * 0.77);
    vec3 rock = mix(vec3(0.06, 0.067, 0.107), vec3(0.444, 0.41, 0.301), light);
    if (theme == PLAINS) {
      grass = mix(vec3(0.153, 0.085, 0.034), vec3(0.91, 0.71, 0.24), light);
      grass = mix(grass, canopy, 0.31 * trees);
      rock = mix(rock, vec3(0.82, 0.59, 0.31), 0.38 * light);
    } else if (theme == MARSH) {
      grass = mix(vec3(0.012, 0.042, 0.042), vec3(0.18, 0.39, 0.22), light);
      grass = mix(grass, canopy, trees);
      rock = mix(rock, canopy, 0.58);
    }
    float cliff = smoothstep(0.10, 0.29, 1.0 - slope.y);
    float high = smoothstep(altitudeBands.x, altitudeBands.y, worldPos.y + variation * 3700.0);
    float snow = smoothstep(altitudeBands.z, altitudeBands.w, worldPos.y + variation * 2500.0 + (slope.y - 1.0) * 2200.0);
    vec3 peak = mix(vec3(0.16, 0.245, 0.37), vec3(0.98, 0.96, 0.8), light);
    return mix(mix(grass, rock, max(cliff, high)), peak, snow);
  }

  void main() {
    vec3 eye = cameraPosition - worldPos;
    float dist = length(eye);
    // World-space sampling keeps the patterns continuous across all terrain cells.
    vec2 uv = mat2(1.0, -0.19, 0.14, 1.0) * worldPos.xz;
    float grain = patches(uv * vec2(0.00033, 0.00058) + vec2(5.0, 19.0));
    float mottle = patches(uv * vec2(0.0013, 0.00265));
    float fleck = noiseAt(uv * vec2(0.016, 0.038));
    float closeFade = 1.0 - smoothstep(2200.0, 18000.0, dist);
    float variation = (grain - 0.5) * 0.49 + (mottle - 0.5) * 0.155 + (fleck - 0.5) * 0.085 * closeFade;
    float light = 0.47 + (dot(slope, sun) - 0.44) * 1.12;
    vec3 color;
    if (worldPos.y <= 0.0) {
      color = sea(uv, dist, grain, variation);
      float grazing = 1.0 - clamp(eye.y / dist, 0.0, 1.0);
      color = mix(color, horizon, 0.34 * pow(grazing, 10.0));
    } else if (theme == ROCK) {
      color = sandstone(clamp(light + variation * 0.74, 0.0, 1.0), grain, mottle);
    } else if (theme == ICE) {
      color = glacier(uv, clamp(light + variation * 0.45, 0.0, 1.0), grain, mottle);
    } else {
      color = lowlands(clamp(light + variation, 0.0, 1.0), grain, mottle, variation);
    }

    // A narrow wet edge makes the shoreline legible on low approaches.
    if (worldPos.y > 0.0 && theme != ICE) {
      float bank = worldPos.y / (0.50 + mottle);
      float beach = 1.0 - smoothstep(18.0, 60.0, bank);
      vec3 silt = theme == MARSH ? vec3(0.16, 0.22, 0.10) : vec3(0.64, 0.46, 0.24);
      color = mix(color, silt * (0.44 + 0.75 * clamp(light, 0.0, 1.0)), beach * 0.65);
      color *= 0.55 + 0.45 * smoothstep(0.0, 22.0, bank);
    }

    float cloud = patches(uv * 0.000113 + vec2(6.1, 1.9) + wind * time);
    color *= 0.795 + 0.235 * smoothstep(0.305, 0.61, cloud);
    color = mix(color, mistColor, 0.82 * (1.0 - exp(-dist * mistDensity)));
    color = mix(color, horizon, smoothstep(26000.0, 128000.0, dist));
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;
