import type {
  CampaignData,
  CreatureDef,
  GameData,
  MissionDef,
  MissionEntityDef,
  ModelsBundle,
  MountTierDef,
  ProjectileDef,
  RawModelData,
  StatusMessageDef,
} from "./types";

/**
 * Pure TypeScript clean-room decoders for original MS-DOS DragonStrike v1.1 files.
 * Byte-for-byte port of tools/export_web_assets.py and sibling extractors.
 * Runs in both browser (Milestone 4 zero-install loader) and Node/Vitest.
 */

export const REQUIRED_DOS_FILES = [
  "MAIN.EXE",
  "MATH.EXE",
  "VGA.EXE",
  "MISSION.DAT",
  "KRYNN.CMP",
  "PAL.CMP",
  "TERRAIN.COL",
  "DF.TXT",
  "GAME.TXT",
  "SCREEN.CMP",
  "SHAPES.CMP",
  "BREATH.CMP",
  "MOUNT0.CMP",
  "MOUNT1.CMP",
  "MOUNT2.CMP",
  "DRAKE188.CMP",
  "DRAKE288.CMP",
  "DRAKE788.CMP",
  "DRAKE888.CMP",
  "DRAKE988.CMP",
  "DRAKEA88.CMP",
  "DRAKEB88.CMP",
  "DRAKEC88.CMP",
  "TITLESN.CMP",
  "DIEOTTK.CMP",
  "WESTWOOD.SND",
] as const;

export function validateDosFiles(files: Map<string, Uint8Array>): string[] {
  const missing: string[] = [];
  for (const name of REQUIRED_DOS_FILES) {
    if (!files.has(name)) missing.push(name);
  }
  return missing;
}

const OFFICIAL_TITLES_BY_MISSION: string[] = [
  "Demo / Attract Mode",
  "Snow Blind",
  "Occupational Hazard",
  "Black Plague",
  "Sudden Death",
  "Sword Quest",
  "Red Sky at Morning",
  "Pincushion",
  "Rose Quest",
  "The Fray",
  "Rout",
  "Blood of the Mountain",
  "Homecoming",
  "Cavalry",
  "Maelstrom",
  "Vingaard Run",
  "Dargaard Deception",
  "Siege of Kalaman",
  "Black Death",
  "Sulfur Straights",
  "Wild Estwilde",
  "Battle of Godshome",
  "Neraka Falls",
  "Free for All",
];

const MISSION_TERRAIN_THEMES = [2, 2, 0, 4, 0, 3, 2, 2, 1, 2, 2, 0, 2, 2, 2, 2, 0, 2, 4, 1, 2, 0, 0, 2];

const TERRAIN_THEME_LABELS = [
  "Theme 0 (Earth / Desert / Rock)",
  "Theme 1 (Ochre / Dry Plains)",
  "Theme 2 (Grassland / Forest)",
  "Theme 3 (Ocean / Water / Ice)",
  "Theme 4 (Swamp / Dark Forest)",
];

const MISSION_SKY_COLORS = [
  227, 11, 11, 11, 11, 105, 11, 11, 229, 11, 11, 227,
  227, 227, 227, 227, 227, 11, 11, 229, 227, 227, 227, 11,
];

const ENTITY_TYPES: Record<number, [string, string]> = {
  0: ["Bronze Dragon", "MOUNT0.CMP / DRAKE0*"],
  1: ["Silver Dragon", "MOUNT1.CMP / DRAKE1*"],
  2: ["Gold Dragon", "MOUNT2.CMP / DRAKE2*"],
  3: ["White Dragon", "DRAKE7* (recolor=19)"],
  4: ["Black Dragon", "DRAKE7* (recolor=38)"],
  5: ["Green Dragon", "DRAKE7* (recolor=57)"],
  6: ["Blue Dragon", "DRAKE7* (recolor=76)"],
  7: ["Red Dragon", "DRAKE7* (recolor=0)"],
  8: ["Wyvern", "DRAKE8*"],
  9: ["Draconian", "DRAKE9*"],
  10: ["Manticore", "DRAKEA*"],
  11: ["Death Dragon", "DRAKEB*"],
  12: ["Beholder", "DRAKEC*"],
  60: ["Structure #60 (Tower/Outpost)", "3D polygon"],
  61: ["Structure #61 (Swamp/Outpost)", "3D polygon"],
  62: ["Structure #62", "3D polygon"],
  63: ["Structure #63 (Fortification/Tower)", "3D polygon"],
  64: ["Structure #64", "3D polygon"],
  65: ["Structure #65", "3D polygon"],
  66: ["Structure #66", "3D polygon"],
  69: ["Flying Citadel / Fortress (#69)", "3D polygon"],
  70: ["Structure #70", "3D polygon"],
  71: ["Structure #71", "3D polygon"],
  72: ["Structure #72", "3D polygon"],
  73: ["Structure #73 (Citadel/Keep)", "3D polygon"],
  74: ["Ship #74", "3D polygon"],
  75: ["Ship #75", "3D polygon"],
  76: ["Structure #76 (Fortress/Target)", "3D polygon"],
  77: ["Structure #77 (Ship/Target)", "3D polygon"],
  78: ["Structure #78", "3D polygon"],
  79: ["Structure #79", "3D polygon"],
};

const GM_PROGRAM_MAP: Record<string, number> = {
  piano1: 0, piano1b: 1, psmbass: 33, psmqbass: 34, psmqbas2: 36, psmbasse: 38,
  belshort: 14, bellong: 14, guitar1: 24, jazzguit: 26, elguit2: 29, syn3: 81,
  syn9: 89, horn1: 60, horn2: 60, horn2a: 61, horn3: 56, frhorn1: 60, fstrp1: 48,
  oboe1: 68, oboe1b: 68, oboe2a: 69, organ1: 19, organ3: 19, organ3a: 20, flute: 73,
  xylo1: 13, xylo2: 13, sfxecho2: 98, sfxecho3: 99, synsnr1: 118, synsnr2: 118,
  bdrum1: 116, bdrum3: 116, bdrum4: 116, snare1: 118, tom1: 117, tom3: 117,
  cymbal1: 119, hihat1: 118, hihat2: 118,
};

const ADLIB_PERC_GM_NOTE: Record<number, number> = {
  6: 36, 7: 38, 8: 45, 9: 49, 10: 42,
};

function u16(b: Uint8Array, off: number): number {
  return b[off] | (b[off + 1] << 8);
}

function i16(b: Uint8Array, off: number): number {
  const v = u16(b, off);
  return v >= 0x8000 ? v - 0x10000 : v;
}

function i8(b: Uint8Array, off: number): number {
  const v = b[off];
  return v >= 0x80 ? v - 0x100 : v;
}

function u32(b: Uint8Array, off: number): number {
  return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  }
  return btoa(bin);
}

function asciiStr(b: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end; i++) out += String.fromCharCode(b[i]);
  return out;
}

export function loadExeImage(raw: Uint8Array): Uint8Array {
  const hdrParas = u16(raw, 8);
  return raw.subarray(hdrParas * 16);
}

function vga6ToRgb8(v: number): number {
  return ((v & 0x3f) << 2) | ((v & 0x3f) >> 4);
}

export function loadPalettes(palCmp: Uint8Array): Uint8Array[] {
  if (palCmp.length !== 23 * 768) {
    throw new Error(`Unexpected PAL.CMP size: ${palCmp.length}`);
  }
  const pals: Uint8Array[] = [];
  for (let i = 0; i < 23; i++) {
    const out = new Uint8Array(768);
    const base = i * 768;
    for (let j = 0; j < 768; j++) {
      out[j] = vga6ToRgb8(palCmp[base + j]);
    }
    pals.push(out);
  }
  return pals;
}

export function loadTerrainThemes(terrainCol: Uint8Array): [number, number, number][][] {
  const themes: [number, number, number][][] = [];
  for (let t = 0; t < 5; t++) {
    const pal: [number, number, number][] = [];
    for (let c = 0; c < 48; c++) {
      const off = (t * 48 + c) * 3;
      pal.push([vga6ToRgb8(terrainCol[off]), vga6ToRgb8(terrainCol[off + 1]), vga6ToRgb8(terrainCol[off + 2])]);
    }
    themes.push(pal);
  }
  return themes;
}

function decompressLzw(payload: Uint8Array, bits: number): Uint8Array {
  const targetSize = u16(payload, 0);
  const stream = payload.subarray(2);
  const maxDict = 1 << bits;
  const mask = maxDict - 1;

  let bitBuf = 0;
  let bitCnt = 0;
  let pos = 0;

  const nextCode = (): number => {
    while (bitCnt < bits) {
      if (pos >= stream.length) return -1;
      bitBuf = (bitBuf << 8) | stream[pos++];
      bitCnt += 8;
    }
    bitCnt -= bits;
    return (bitBuf >>> bitCnt) & mask;
  };

  const prefix = new Uint16Array(maxDict);
  const suffix = new Uint8Array(maxDict);
  const stack = new Uint8Array(maxDict);
  let nextId = 256;

  const out = new Uint8Array(targetSize);
  let outPos = 0;

  let oldCode = nextCode();
  if (oldCode < 0) throw new Error("Empty LZW stream");
  let firstChar = oldCode & 0xff;
  if (outPos < targetSize) out[outPos++] = firstChar;

  while (outPos < targetSize) {
    const code = nextCode();
    if (code < 0) break;
    let cur = code;
    let sp = 0;
    if (cur >= nextId) {
      stack[sp++] = firstChar;
      cur = oldCode;
    }
    while (cur >= 256) {
      stack[sp++] = suffix[cur];
      cur = prefix[cur];
    }
    firstChar = cur & 0xff;
    stack[sp++] = firstChar;
    while (sp > 0 && outPos < targetSize) {
      out[outPos++] = stack[--sp];
    }
    if (nextId < maxDict) {
      prefix[nextId] = oldCode;
      suffix[nextId] = firstChar;
      nextId++;
    }
    oldCode = code;
  }
  return out;
}

function decompressRle(payload: Uint8Array): Uint8Array {
  const FRAME_SIZE = 64000;
  const out = new Uint8Array(FRAME_SIZE);
  let outPos = 0;
  let pos = 0;
  while (outPos < FRAME_SIZE && pos < payload.length) {
    const b = payload[pos++];
    if (b === 0) {
      const cnt = (payload[pos] << 8) | payload[pos + 1];
      const val = payload[pos + 2];
      pos += 3;
      const end = Math.min(FRAME_SIZE, outPos + cnt);
      out.fill(val, outPos, end);
      outPos = end;
    } else if (b <= 0x7f) {
      const n = Math.min(b, FRAME_SIZE - outPos, payload.length - pos);
      out.set(payload.subarray(pos, pos + n), outPos);
      outPos += n;
      pos += b;
    } else {
      const cnt = 256 - b;
      const val = payload[pos++];
      const end = Math.min(FRAME_SIZE, outPos + cnt);
      out.fill(val, outPos, end);
      outPos = end;
    }
  }
  return out;
}

export function decompressCmp(raw: Uint8Array): Uint8Array {
  if (raw.length < 4) throw new Error("CMP file too small");
  const tag = raw[2];
  const payload = raw.subarray(3);
  if (tag === 0x03) return decompressLzw(payload, 12);
  if (tag === 0x04) return decompressRle(payload);
  if (tag === 0x06) return decompressLzw(payload, 14);
  throw new Error(`Unsupported CMP compression tag: 0x${tag.toString(16)}`);
}

export function decodeTextRecords(raw: Uint8Array, mainImg: Uint8Array): string[] {
  const primary = mainImg.subarray(0, 16);
  const secondary = mainImg.subarray(16, 144);
  let decoded = "";
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    if (b & 0x80) {
      const k = b & 0x7f;
      decoded += String.fromCharCode(primary[k >> 3], secondary[k]);
    } else {
      decoded += String.fromCharCode(b);
    }
  }
  const parts = decoded.split("~");
  const records: string[] = [];
  for (let r = 0; r < parts.length - 1; r++) {
    const rec = parts[r];
    const lines: string[] = [];
    let cur = "";
    for (let i = 0; i < rec.length; i++) {
      const ch = rec[i];
      if (ch === "\r" || ch === "\n" || ch === "\x1a") continue;
      if (ch === "@") {
        lines.push(cur.replace(/\s+$/, ""));
        cur = "";
        continue;
      }
      cur += ch === "\t" || ch === "*" ? " " : ch;
      if (cur.length >= 40) {
        lines.push(cur.replace(/\s+$/, ""));
        cur = "";
      }
    }
    if (cur.length > 0) lines.push(cur.replace(/\s+$/, ""));
    records.push(lines.join("\n"));
  }
  return records;
}

function parseMissions(missionDat: Uint8Array): MissionDef[] {
  const missions: MissionDef[] = [];
  let off = 0;
  let idx = 0;
  while (off + 8 <= missionDat.length) {
    const sz = u16(missionDat, off);
    const mx = u16(missionDat, off + 2);
    const my = u16(missionDat, off + 4);
    const count = u16(missionDat, off + 6);
    if (sz === 0 || off + sz > missionDat.length) break;
    const entities: MissionEntityDef[] = [];
    for (let ei = 0; ei < count; ei++) {
      const eo = off + 8 + ei * 24;
      const etype = missionDat[eo + 23];
      const [ename, esprite] = ENTITY_TYPES[etype] ?? [`Unknown #${etype}`, "unknown"];
      entities.push({
        slot: ei,
        is_player: ei === 0,
        pos: { x: i16(missionDat, eo), y: i16(missionDat, eo + 2), z: i16(missionDat, eo + 4) },
        rot: { yaw: u16(missionDat, eo + 6), pitch: i16(missionDat, eo + 8), roll: i16(missionDat, eo + 10) },
        speed: u16(missionDat, eo + 12),
        ai_script_id: u16(missionDat, eo + 14),
        team: missionDat[eo + 16],
        ac: i8(missionDat, eo + 17),
        thac0: missionDat[eo + 18],
        hp: missionDat[eo + 19],
        stat_b20: i8(missionDat, eo + 20),
        breath_dmg: missionDat[eo + 21],
        melee_dmg: missionDat[eo + 22],
        type_id: etype,
        type_name: ename,
        visual_source: esprite,
        is_structure: etype >= 60,
      });
    }
    const theme = MISSION_TERRAIN_THEMES[idx] ?? 0;
    missions.push({
      mission_id: idx,
      name: OFFICIAL_TITLES_BY_MISSION[idx] ?? `Mission ${String(idx).padStart(2, "0")}`,
      map_center: { x: mx, y: my },
      terrain_theme: theme,
      terrain_theme_label: TERRAIN_THEME_LABELS[theme] ?? "",
      sky_color_index: MISSION_SKY_COLORS[idx] ?? 0,
      entity_count: count,
      entities,
    });
    off += sz;
    idx++;
  }
  return missions;
}

export function buildGameData(files: Map<string, Uint8Array>): GameData {
  const mainImg = loadExeImage(files.get("MAIN.EXE")!);
  const mathImg = loadExeImage(files.get("MATH.EXE")!);
  const vgaImg = loadExeImage(files.get("VGA.EXE")!);

  const pal0Flat = loadPalettes(files.get("PAL.CMP")!)[0];
  const pal0: [number, number, number][] = [];
  for (let i = 0; i < 256; i++) {
    pal0.push([pal0Flat[i * 3], pal0Flat[i * 3 + 1], pal0Flat[i * 3 + 2]]);
  }

  const terrainThemes = loadTerrainThemes(files.get("TERRAIN.COL")!);
  const krynnPixels = decompressCmp(files.get("KRYNN.CMP")!);
  const krynnH = new Uint8Array(krynnPixels.length);
  for (let i = 0; i < krynnPixels.length; i++) krynnH[i] = krynnPixels[i] & 0x3f;

  const missions = parseMissions(files.get("MISSION.DAT")!);

  const vgaShadeWords: number[] = [];
  const vgaShadeBytes: number[] = [];
  for (let d = -64; d <= 64; d++) {
    vgaShadeWords.push(i16(vgaImg, 0x1dde + d * 2));
    vgaShadeBytes.push(i8(vgaImg, 0x1dde + d));
  }

  const sinQ15: number[] = [];
  const cosQ15: number[] = [];
  for (let i = 0; i < 256; i++) {
    sinQ15.push(i16(mathImg, 0x038b + i * 2));
    cosQ15.push(i16(mathImg, 0x040b + i * 2));
  }
  const rngTable = Array.from(mathImg.subarray(0x0287, 0x0287 + 256));

  const missionWaterColors = Array.from(mainImg.subarray(0x6664, 0x6664 + 24));
  const missionSkyColors = Array.from(mainImg.subarray(0x667c, 0x667c + 24));

  const creatures: CreatureDef[] = [];
  for (let cid = 0; cid < 13; cid++) {
    const imms = [0x2549, 0x2568, 0x2586, 0x25a9].map((b) => mainImg[b + cid]).filter((x) => x !== 0);
    creatures.push({
      type_id: cid,
      pitch_rate: i16(mainImg, 0x027a + cid * 2),
      roll_rate: i16(mainImg, 0x02a6 + cid * 2),
      max_speed: i16(mainImg, 0x02d0 + cid * 2),
      bite_dice: [mainImg[0x0098 + cid * 2 + 1], mainImg[0x0098 + cid * 2]],
      claw_dice: [mainImg[0x00c0 + cid * 2 + 1], mainImg[0x00c0 + cid * 2]],
      gore_dice: [mainImg[0x00e8 + cid * 2 + 1], mainImg[0x00e8 + cid * 2]],
      primary_proj: mainImg[0x0135 + cid],
      secondary_proj: cid < 3 ? mainImg[0x0110 + cid] : 0,
      breath_immunities: imms,
    });
  }

  const mountTiers: MountTierDef[] = [];
  for (let t = 0; t < 6; t++) {
    mountTiers.push({
      tier: t,
      ac: i8(mainImg, 0x0250 + t),
      save_vs_breath: mainImg[0x0256 + t],
      max_hp: mainImg[0x025c + t],
      thac0: i8(mainImg, 0x0262 + t),
      breath_dice: mainImg[0x0268 + t],
      damage_bonus: mainImg[0x026e + t],
      type_id: mainImg[0x0274 + t],
    });
  }

  const projectiles: Record<string, ProjectileDef> = {};
  for (let pt = 30; pt < 45; pt++) {
    projectiles[String(pt)] = {
      type_id: pt,
      die_sides: mainImg[0x00f5 + pt],
      init_size: mainImg[0x0156 + pt],
      max_size: mainImg[0x0135 + pt],
      speed_add: mainImg[0x0166 + pt] << 8,
    };
  }

  const structureAabbs: Record<string, [number, number, number, number, number, number][]> = {};
  for (let idx = 0; idx < 20; idx++) {
    let p = u16(mainImg, 0x4d0b + idx * 2);
    const boxes: [number, number, number, number, number, number][] = [];
    while (true) {
      const x0 = i16(mainImg, p);
      if (x0 === -32768) break;
      const y1 = i16(mainImg, p + 2);
      const z1 = i16(mainImg, p + 4);
      const x1 = i16(mainImg, p + 6);
      const y0 = i16(mainImg, p + 8);
      const z0 = i16(mainImg, p + 10);
      boxes.push([Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1), Math.min(z0, z1), Math.max(z0, z1)]);
      p += 12;
    }
    structureAabbs[String(60 + idx)] = boxes;
  }

  const riderSaveTable = Array.from(mainImg.subarray(0x31f2, 0x31f2 + 20));

  const statusMessages: StatusMessageDef[] = [];
  for (let i = 0; i < 67; i++) {
    const off = 0x7720 + i * 0x15;
    statusMessages.push({
      id: i,
      color: mainImg[off],
      text: asciiStr(mainImg, off + 1, off + 21).trim(),
    });
  }

  const aiPool = mainImg.subarray(0x0440, 0x1e8a);
  const scriptOffsets: number[] = [];
  for (let i = 0; i < 77; i++) scriptOffsets.push(u16(mainImg, 0x1e8a + i * 2));
  const attackManeuvers: number[] = [];
  const evadeManeuvers: number[] = [];
  for (let i = 0; i < 16; i++) {
    attackManeuvers.push(u16(mainImg, 0x1f24 + i * 2) - 0x0440);
    evadeManeuvers.push(u16(mainImg, 0x1f44 + i * 2) - 0x0440);
  }

  const bobbingY: number[] = [];
  for (let i = 0; i < 8; i++) bobbingY.push(i16(mainImg, 0x041e + i * 2));

  return {
    pal0,
    terrain_themes: terrainThemes,
    mission_terrain_themes: MISSION_TERRAIN_THEMES,
    mission_water_colors: missionWaterColors,
    mission_sky_colors: missionSkyColors,
    krynn_width: 320,
    krynn_height: 200,
    krynn_heightmap_b64: bytesToBase64(krynnH),
    vga_shade_words: vgaShadeWords,
    vga_shade_bytes: vgaShadeBytes,
    sin_q15: sinQ15,
    cos_q15: cosQ15,
    rng_table: rngTable,
    bobbing_y: bobbingY,
    creatures,
    mount_tiers: mountTiers,
    projectiles,
    structure_aabbs: structureAabbs,
    rider_save_table: riderSaveTable,
    status_messages: statusMessages,
    missions,
    ai: {
      pool_b64: bytesToBase64(aiPool),
      script_offsets: scriptOffsets,
      attack_maneuvers: attackManeuvers,
      evade_maneuvers: evadeManeuvers,
    },
  };
}

function parseMathModel(mimg: Uint8Array, off: number, maxOffset?: number): RawModelData {
  const numParts = u16(mimg, off);
  const partOffs: number[] = [];
  for (let i = 0; i < numParts; i++) partOffs.push(u16(mimg, off + 2 + i * 2));
  const vhdrOff = off + 2 + numParts * 2;
  const numVerts = u16(mimg, vhdrOff + 2);
  const vertices: [number, number, number][] = [];
  for (let i = 0; i < numVerts; i++) {
    const vo = vhdrOff + 4 + i * 6;
    vertices.push([i16(mimg, vo), i16(mimg, vo + 2), i16(mimg, vo + 4)]);
  }
  const facesBase = vhdrOff + 4 + numVerts * 6;
  const faces: { color: number; verts: number[] }[] = [];
  const lines: { color: number; verts: number[] }[] = [];

  for (const po of partOffs) {
    let pos = facesBase + po;
    while (true) {
      if (maxOffset !== undefined && pos + 1 >= maxOffset) break;
      const col = mimg[pos];
      const nedges = mimg[pos + 1];
      pos += 2;
      if (nedges === 0) break;
      const vidxs: number[] = [];
      for (let k = 0; k < nedges + 1; k++) vidxs.push(mimg[pos + k]);
      pos += nedges + 1;
      if (nedges >= 3) {
        const poly = vidxs[vidxs.length - 1] === vidxs[0] ? vidxs.slice(0, nedges) : vidxs;
        faces.push({ color: col, verts: poly });
      } else {
        lines.push({ color: col, verts: vidxs });
      }
    }
  }
  return { vertices, faces, lines };
}

export function buildModelsBundle(files: Map<string, Uint8Array>): ModelsBundle {
  const mathImg = loadExeImage(files.get("MATH.EXE")!);
  const dragonFrames = [0x0d6f, 0x0eb1, 0x0ff3, 0x1135, 0x1277];
  const beholderOff = 0x13b9;
  const uniqueOffs = new Set<number>([...dragonFrames, beholderOff]);
  const structures: Record<string, { intact: string; destroyed: string }> = {};

  const hexKey = (v: number) => `0x${v.toString(16).padStart(4, "0")}`;
  for (let tid = 60; tid < 80; tid++) {
    const rowOff = 0x2459 + (tid - 60) * 20;
    const intact = u16(mathImg, rowOff);
    const destroyed = u16(mathImg, rowOff + 16);
    structures[String(tid)] = { intact: hexKey(intact), destroyed: hexKey(destroyed) };
    uniqueOffs.add(intact);
    uniqueOffs.add(destroyed);
  }

  const models: Record<string, RawModelData> = {};
  for (const off of Array.from(uniqueOffs).sort((a, b) => a - b)) {
    models[hexKey(off)] = parseMathModel(mathImg, off, off === 0x25fd ? 0x27cc : undefined);
  }

  const speciesRecolors: number[][] = [];
  for (let tid = 0; tid < 12; tid++) {
    const tblOff = u16(mathImg, 0x0bdf + tid * 2);
    speciesRecolors.push(Array.from(mathImg.subarray(tblOff, tblOff + 25)));
  }

  return {
    dragon_frames: dragonFrames.map(hexKey),
    beholder: hexKey(beholderOff),
    structures,
    species_recolors: speciesRecolors,
    models,
  };
}

export function buildCampaignData(files: Map<string, Uint8Array>): CampaignData {
  const mainImg = loadExeImage(files.get("MAIN.EXE")!);
  const dfRecords = decodeTextRecords(files.get("DF.TXT")!, mainImg);
  const gameRecords = decodeTextRecords(files.get("GAME.TXT")!, mainImg);

  const briefLetters: string[] = [];
  for (let i = 0; i < 24; i++) briefLetters.push(String.fromCharCode(mainImg[0x0194 + i]));

  const ranks: string[] = [];
  let p = 0x8cdc;
  for (let i = 0; i < 32; i++) {
    let end = p;
    while (end < mainImg.length && mainImg[end] !== 0) end++;
    ranks.push(asciiStr(mainImg, p, end));
    p = end + 1;
  }

  const rankIdxTable = Array.from(mainImg.subarray(0x8ca3, 0x8ca3 + 64));
  const awardMasks: number[] = [];
  for (let i = 0; i < 10; i++) awardMasks.push(u16(mainImg, 0x8a09 + i * 2));

  return {
    official_titles: [...OFFICIAL_TITLES_BY_MISSION],
    brief_letters: briefLetters,
    df_records: dfRecords,
    game_records: gameRecords,
    ranks,
    rank_idx_table: rankIdxTable,
    promo: {
      crown: Array.from(mainImg.subarray(0x897f, 0x897f + 23)),
      sword: Array.from(mainImg.subarray(0x8996, 0x8996 + 23)),
      rose: Array.from(mainImg.subarray(0x89ad, 0x89ad + 23)),
    },
    awards: {
      crown: Array.from(mainImg.subarray(0x89c3, 0x89c3 + 23)),
      sword: Array.from(mainImg.subarray(0x89da, 0x89da + 23)),
      rose: Array.from(mainImg.subarray(0x89f1, 0x89f1 + 23)),
    },
    award_masks: awardMasks,
  };
}

export function parseWestwoodSndNames(sndRaw: Uint8Array): string[] {
  const count = u16(sndRaw, 2);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    let s = "";
    for (let j = 0; j < 9; j++) {
      const ch = sndRaw[6 + i * 9 + j];
      if (ch === 0) break;
      s += String.fromCharCode(ch);
    }
    names.push(s);
  }
  return names;
}

export function convertMusToMidi(d: Uint8Array, stem: string, instNames: string[]): ArrayBuffer {
  const tickBeat = d[36];
  const dataSize = u32(d, 42);
  const soundMode = d[58];
  const basicTempo = u16(d, 60);

  let pos = 70;
  const end = Math.min(d.length, 70 + dataSize);
  let running = 0;
  let pendingDt = 0;

  const trk: number[] = [];
  const pushVlq = (val: number) => {
    const buf: number[] = [val & 0x7f];
    val >>>= 7;
    while (val > 0) {
      buf.push((val & 0x7f) | 0x80);
      val >>>= 7;
    }
    for (let i = buf.length - 1; i >= 0; i--) trk.push(buf[i]);
  };
  const emit = (msg: number[]) => {
    pushVlq(pendingDt);
    for (const b of msg) trk.push(b);
    pendingDt = 0;
  };
  const readDelay = (): number => {
    let dt = 0;
    while (pos < end) {
      const b = d[pos++];
      if (b === 0xf8) dt += 240;
      else {
        dt += b;
        break;
      }
    }
    return dt;
  };

  // Initial tempo + track name
  const initUs = Math.max(1, Math.round(60_000_000 / Math.max(1, basicTempo)));
  trk.push(0x00, 0xff, 0x51, 0x03, (initUs >> 16) & 0xff, (initUs >> 8) & 0xff, initUs & 0xff);
  trk.push(0x00, 0xff, 0x03);
  pushVlq(stem.length);
  for (let i = 0; i < stem.length; i++) trk.push(stem.charCodeAt(i) & 0x7f);

  pendingDt += readDelay();
  while (pos < end) {
    const b = d[pos];
    if (b === 0xfc) {
      pos++;
      break;
    } else if (b === 0xf8) {
      pos++;
      pendingDt += 240;
      continue;
    } else if (b === 0xf0) {
      if (d[pos + 1] === 0x7f && d[pos + 2] === 0x00) {
        const bpm = basicTempo * d[pos + 3] + (basicTempo * d[pos + 4]) / 128;
        if (bpm > 0) {
          const us = Math.max(1, Math.round(60_000_000 / bpm));
          emit([0xff, 0x51, 0x03, (us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff]);
        }
        pos += 6;
      } else {
        pos++;
        while (pos < end && d[pos] !== 0xf7) pos++;
        pos++;
      }
    } else {
      if (b >= 0x80) {
        running = b;
        pos++;
      }
      const cmd = running & 0xf0;
      const ch = running & 0x0f;
      const isPerc = soundMode === 1 && ch >= 6 && ch <= 10;
      const midiCh = isPerc ? 9 : ch;

      if (cmd === 0x90) {
        const note = d[pos++];
        const vel = d[pos++];
        const mNote = isPerc ? (ADLIB_PERC_GM_NOTE[ch] ?? 36) : (note & 0x7f);
        emit([vel === 0 ? (0x80 | midiCh) : (0x90 | midiCh), mNote, vel & 0x7f]);
      } else if (cmd === 0x80) {
        const note = d[pos++];
        const vel = d[pos++];
        const mNote = isPerc ? (ADLIB_PERC_GM_NOTE[ch] ?? 36) : (note & 0x7f);
        emit([0x80 | midiCh, mNote, vel & 0x7f]);
      } else if (cmd === 0xa0) {
        const vol = d[pos++] & 0x7f;
        if (!isPerc) emit([0xb0 | midiCh, 7, vol]);
      } else if (cmd === 0xb0) {
        const cc = d[pos++] & 0x7f;
        const val = d[pos++] & 0x7f;
        emit([0xb0 | midiCh, cc, val]);
      } else if (cmd === 0xc0) {
        const prog = d[pos++];
        if (!isPerc) {
          const iname = instNames[prog] ?? "";
          const gmProg = GM_PROGRAM_MAP[iname] ?? 0;
          emit([0xc0 | midiCh, gmProg & 0x7f]);
        }
      } else if (cmd === 0xd0) {
        const val = d[pos++] & 0x7f;
        emit([0xd0 | midiCh, val]);
      } else if (cmd === 0xe0) {
        const lsb = d[pos++] & 0x7f;
        const msb = d[pos++] & 0x7f;
        if (!isPerc) emit([0xe0 | midiCh, lsb, msb]);
      } else {
        break;
      }
    }
    if (pos < end) pendingDt += readDelay();
  }

  emit([0xff, 0x2f, 0x00]);

  const out = new Uint8Array(14 + 8 + trk.length);
  const view = new DataView(out.buffer);
  out.set([0x4d, 0x54, 0x68, 0x64], 0); // "MThd"
  view.setUint32(4, 6, false);
  view.setUint16(8, 0, false);
  view.setUint16(10, 1, false);
  view.setUint16(12, tickBeat, false);
  out.set([0x4d, 0x54, 0x72, 0x6b], 14); // "MTrk"
  view.setUint32(18, trk.length, false);
  out.set(trk, 22);
  return out.buffer;
}

export interface RgbaBitmap {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export function indexedToRgba(
  pixels: Uint8Array,
  w: number,
  h: number,
  palRgb: Uint8Array,
  transparentIdx: number | null = 0
): RgbaBitmap {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const ci = pixels[i];
    if (transparentIdx !== null && ci === transparentIdx) continue;
    const o = i * 4;
    data[o] = palRgb[ci * 3];
    data[o + 1] = palRgb[ci * 3 + 1];
    data[o + 2] = palRgb[ci * 3 + 2];
    data[o + 3] = 255;
  }
  return { width: w, height: h, data };
}

export function cropRgba(src: RgbaBitmap, x0: number, y0: number, x1: number, y1: number): RgbaBitmap {
  const w = x1 - x0;
  const h = y1 - y0;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const srcOff = ((y0 + y) * src.width + x0) * 4;
    data.set(src.data.subarray(srcOff, srcOff + w * 4), y * w * 4);
  }
  return { width: w, height: h, data };
}

export function applyDragonRecolor(pixels: Uint8Array, mainImg: Uint8Array, recolorOffset: number): Uint8Array {
  if (recolorOffset === 0) return pixels;
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) lut[i] = i;
  for (let i = 0; i < 19; i++) {
    const src = mainImg[0x618d + i];
    const dst = mainImg[0x618d + recolorOffset + i];
    lut[src] = dst;
  }
  const out = new Uint8Array(pixels.length);
  for (let i = 0; i < pixels.length; i++) out[i] = lut[pixels[i]];
  return out;
}

export function buildRepackedCreatureAtlas(
  pixels: Uint8Array,
  mainImg: Uint8Array,
  recolorOffset: number,
  pal0: Uint8Array
): RgbaBitmap {
  const recolored = applyDragonRecolor(pixels, mainImg, recolorOffset);
  const rgba = indexedToRgba(recolored, 320, 200, pal0, 0);
  const rowBounds: [number, number][] = [
    [0, 38],
    [38, 67],
    [67, 95],
    [95, 124],
    [124, 154],
    [154, 194],
  ];
  const cellW = 68;
  const cellH = 44;
  const outW = cellW * 5;
  const outH = cellH * 6;
  const data = new Uint8ClampedArray(outW * outH * 4);

  const hasOpaque = (x0: number, y0: number, w: number, h: number): boolean => {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        if (rgba.data[(y * 320 + x) * 4 + 3] !== 0) return true;
      }
    }
    return false;
  };

  for (let r = 0; r < 6; r++) {
    const [y0, y1] = rowBounds[r];
    for (let c = 0; c < 5; c++) {
      let sy0 = y0;
      let sy1 = y1;
      if (r > 0 && !hasOpaque(c * 64, sy0, 64, sy1 - sy0)) {
        sy0 = rowBounds[0][0];
        sy1 = rowBounds[0][1];
      }
      const srcH = sy1 - sy0;
      const dx = c * cellW + ((cellW - 64) >> 1);
      const dy = r * cellH + ((cellH - srcH) >> 1);
      for (let y = 0; y < srcH; y++) {
        const sOff = ((sy0 + y) * 320 + c * 64) * 4;
        const dOff = ((dy + y) * outW + dx) * 4;
        data.set(rgba.data.subarray(sOff, sOff + 64 * 4), dOff);
      }
    }
  }
  return { width: outW, height: outH, data };
}
