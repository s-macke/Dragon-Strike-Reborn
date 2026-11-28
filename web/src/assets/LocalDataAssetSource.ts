import * as THREE from "three";
import type { AssetSource } from "./AssetSource";
import {
  buildCampaignData,
  buildGameData,
  buildModelsBundle,
  buildRepackedCreatureAtlas,
  convertMusToMidi,
  cropRgba,
  decompressCmp,
  indexedToRgba,
  loadExeImage,
  loadPalettes,
  parseWestwoodSndNames,
  validateDosFiles,
  type RgbaBitmap,
} from "./dosDecoders";
import type { CampaignData, GameData, ModelsBundle } from "./types";

const IDB_NAME = "dragonstrike-reborn-dos-cache";
const IDB_STORE = "files";
const IDB_KEY = "bundle_v1";

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadCachedDosFiles(): Promise<Map<string, Uint8Array> | null> {
  try {
    if (typeof indexedDB === "undefined") return null;
    const db = await openCacheDb();
    const record = await new Promise<Record<string, ArrayBuffer> | undefined>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result as Record<string, ArrayBuffer> | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!record) return null;
    const map = new Map<string, Uint8Array>();
    for (const [k, buf] of Object.entries(record)) {
      map.set(k, new Uint8Array(buf));
    }
    if (validateDosFiles(map).length > 0) return null;
    return map;
  } catch {
    return null;
  }
}

export async function saveCachedDosFiles(files: Map<string, Uint8Array>): Promise<void> {
  try {
    if (typeof indexedDB === "undefined") return;
    const db = await openCacheDb();
    const record: Record<string, ArrayBuffer> = {};
    for (const [k, bytes] of files.entries()) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      record[k] = copy.buffer;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(record, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage quota or private-mode IndexedDB errors
  }
}

export async function clearCachedDosFiles(): Promise<void> {
  try {
    if (typeof indexedDB === "undefined") return;
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

function bitmapToCanvas(bmp: RgbaBitmap): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d")!;
  const imgData = ctx.createImageData(bmp.width, bmp.height);
  imgData.data.set(bmp.data);
  ctx.putImageData(imgData, 0, 0);
  return c;
}

const CREATURE_SOURCES: Record<number, [string, number]> = {
  0: ["DRAKE188.CMP", 0],
  1: ["DRAKE188.CMP", 0],
  2: ["DRAKE288.CMP", 0],
  3: ["DRAKE788.CMP", 19],
  4: ["DRAKE788.CMP", 38],
  5: ["DRAKE788.CMP", 57],
  6: ["DRAKE788.CMP", 76],
  7: ["DRAKE788.CMP", 0],
  8: ["DRAKE888.CMP", 0],
  9: ["DRAKE988.CMP", 0],
  10: ["DRAKEA88.CMP", 0],
  11: ["DRAKEB88.CMP", 0],
  12: ["DRAKEC88.CMP", 0],
};

const PROJ_CROPS: Record<number, ["BREATH.CMP" | "MOUNT0.CMP", [number, number, number, number]]> = {
  30: ["BREATH.CMP", [0, 96, 32, 128]],
  31: ["MOUNT0.CMP", [0, 64, 32, 96]],
  32: ["BREATH.CMP", [0, 0, 32, 32]],
  33: ["BREATH.CMP", [0, 64, 32, 96]],
  34: ["BREATH.CMP", [0, 128, 32, 160]],
  35: ["BREATH.CMP", [0, 64, 32, 96]],
  36: ["BREATH.CMP", [0, 0, 32, 32]],
  37: ["BREATH.CMP", [0, 32, 32, 64]],
  38: ["BREATH.CMP", [0, 64, 32, 96]],
  39: ["BREATH.CMP", [0, 96, 32, 128]],
  40: ["BREATH.CMP", [0, 128, 32, 160]],
  41: ["BREATH.CMP", [0, 128, 32, 160]],
  42: ["BREATH.CMP", [104, 0, 136, 32]],
  43: ["BREATH.CMP", [104, 32, 136, 64]],
  44: ["BREATH.CMP", [0, 64, 32, 96]],
};

const MOUNT_CROPS: Record<string, [number, number, number, number]> = {
  front: [0, 0, 48, 32],
  head_0: [0, 0, 48, 32],
  head_1: [48, 0, 96, 32],
  head_2: [96, 0, 144, 32],
  head_3: [144, 0, 192, 32],
  tail: [0, 32, 48, 64],
  wing_side: [48, 32, 96, 64],
  wing_front: [96, 32, 120, 48],
};

/**
 * Browser-runtime AssetSource decoding original MS-DOS DragonStrike v1.1 files directly in memory.
 */
export class LocalDataAssetSource implements AssetSource {
  readonly isLocalDosBundle = true;

  private readonly files: Map<string, Uint8Array>;
  private readonly mainImg: Uint8Array;
  private readonly palettes: Uint8Array[];
  private readonly instNames: string[];
  private readonly cmpCache = new Map<string, Uint8Array>();
  private readonly rgbaCache = new Map<string, RgbaBitmap>();
  private readonly urlCache = new Map<string, string>();
  private readonly texCache = new Map<string, THREE.Texture>();
  private readonly imgCache = new Map<string, Promise<HTMLImageElement>>();
  private readonly midiCache = new Map<number, ArrayBuffer>();

  private gameDataCache: GameData | null = null;
  private modelsCache: ModelsBundle | null = null;
  private campaignCache: CampaignData | null = null;

  constructor(files: Map<string, Uint8Array>) {
    this.files = files;
    this.mainImg = loadExeImage(files.get("MAIN.EXE")!);
    this.palettes = loadPalettes(files.get("PAL.CMP")!);
    const snd = files.get("WESTWOOD.SND");
    this.instNames = snd ? parseWestwoodSndNames(snd) : [];
  }

  private getCmpPixels(fileName: string): Uint8Array {
    let pix = this.cmpCache.get(fileName);
    if (!pix) {
      const raw = this.files.get(fileName);
      if (!raw) throw new Error(`Missing DOS file: ${fileName}`);
      pix = decompressCmp(raw);
      this.cmpCache.set(fileName, pix);
    }
    return pix;
  }

  private getFullRgba(fileName: string, palIdx: number, transparentIdx: number | null): RgbaBitmap {
    const key = `${fileName}:${palIdx}:${transparentIdx ?? "opaque"}`;
    let bmp = this.rgbaCache.get(key);
    if (!bmp) {
      bmp = indexedToRgba(this.getCmpPixels(fileName), 320, 200, this.palettes[palIdx], transparentIdx);
      this.rgbaCache.set(key, bmp);
    }
    return bmp;
  }

  private decodeRelPathBitmap(relPath: string): RgbaBitmap {
    // 1. Creature 5x6 repacked atlases: sprites/drakes/creature_XX.png
    const mDrake = /^sprites\/drakes\/creature_(\d+)\.png$/.exec(relPath);
    if (mDrake) {
      const cid = Number(mDrake[1]);
      const [fname, recOff] = CREATURE_SOURCES[cid] ?? ["DRAKE788.CMP", 0];
      return buildRepackedCreatureAtlas(this.getCmpPixels(fname), this.mainImg, recOff, this.palettes[0]);
    }

    // 2. Breath / projectile sprites: sprites/breath/proj_XX.png
    const mProj = /^sprites\/breath\/proj_(\d+)\.png$/.exec(relPath);
    if (mProj) {
      const pt = Number(mProj[1]);
      const entry = PROJ_CROPS[pt] ?? ["BREATH.CMP", [0, 0, 32, 32]];
      const full = this.getFullRgba(entry[0], 0, 0);
      const [x0, y0, x1, y1] = entry[1];
      return cropRgba(full, x0, y0, x1, y1);
    }

    // 3. Classic SCREEN.CMP cockpit with transparent 224x96 viewport cutout
    if (relPath === "sprites/hud/screen_cockpit.png") {
      const full = this.getFullRgba("SCREEN.CMP", 0, null);
      const data = new Uint8ClampedArray(full.data);
      for (let y = 28; y < 124; y++) {
        for (let x = 48; x < 272; x++) {
          const o = (y * 320 + x) * 4;
          data[o] = 0;
          data[o + 1] = 0;
          data[o + 2] = 0;
          data[o + 3] = 0;
        }
      }
      return { width: 320, height: 200, data };
    }

    // 4. Mount cockpit parts: sprites/hud/mount_M_PART.png
    const mMount = /^sprites\/hud\/mount_(\d+)_(.+)\.png$/.exec(relPath);
    if (mMount) {
      const mIdx = Number(mMount[1]);
      const part = mMount[2];
      const box = MOUNT_CROPS[part] ?? [0, 0, 48, 32];
      const full = this.getFullRgba(`MOUNT${mIdx}.CMP`, 0, 0);
      return cropRgba(full, box[0], box[1], box[2], box[3]);
    }

    // 5. SHAPES.CMP incoming archer arrows (0x0D & 0x0E)
    if (relPath === "sprites/hud/archer_arrow_front.png") {
      return cropRgba(this.getFullRgba("SHAPES.CMP", 0, 0), 144, 0, 160, 16);
    }
    if (relPath === "sprites/hud/archer_arrow_angle.png") {
      return cropRgba(this.getFullRgba("SHAPES.CMP", 0, 0), 160, 0, 176, 16);
    }

    // 6. Full-screen paintings & maps: screens/NAME.png
    const mScr = /^screens\/([A-Z0-9]+)\.png$/.exec(relPath);
    if (mScr) {
      const stem = mScr[1];
      const fname = `${stem}.CMP`;
      let palIdx = 0;
      if (stem === "KRYNN") palIdx = 1;
      else if (stem === "TITLESN") palIdx = 22;
      else if (stem.startsWith("BRIEF") && stem.length === 6) {
        const code = stem.charCodeAt(5) - 65;
        if (code >= 0 && code <= 20) palIdx = 2 + code;
      }
      if (this.files.has(fname)) {
        return this.getFullRgba(fname, palIdx, null);
      }
    }

    // Fallback 1x1 transparent pixel
    return { width: 1, height: 1, data: new Uint8ClampedArray(4) };
  }

  async loadGameData(): Promise<GameData> {
    if (!this.gameDataCache) {
      this.gameDataCache = buildGameData(this.files);
    }
    return this.gameDataCache;
  }

  async loadModels(): Promise<ModelsBundle> {
    if (!this.modelsCache) {
      this.modelsCache = buildModelsBundle(this.files);
    }
    return this.modelsCache;
  }

  async loadCampaignData(): Promise<CampaignData> {
    if (!this.campaignCache) {
      this.campaignCache = buildCampaignData(this.files);
    }
    return this.campaignCache;
  }

  getImageUrl(relPath: string): string {
    let url = this.urlCache.get(relPath);
    if (!url) {
      const bmp = this.decodeRelPathBitmap(relPath);
      const canvas = bitmapToCanvas(bmp);
      url = canvas.toDataURL("image/png");
      this.urlCache.set(relPath, url);
    }
    return url;
  }

  async loadTexture(relPath: string): Promise<THREE.Texture> {
    let tex = this.texCache.get(relPath);
    if (!tex) {
      const bmp = this.decodeRelPathBitmap(relPath);
      const canvas = bitmapToCanvas(bmp);
      tex = new THREE.CanvasTexture(canvas);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      this.texCache.set(relPath, tex);
    }
    return tex;
  }

  loadImage(relPath: string): Promise<HTMLImageElement> {
    let cached = this.imgCache.get(relPath);
    if (!cached) {
      const src = this.getImageUrl(relPath);
      cached = new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = (err) => reject(err);
        img.src = src;
      });
      this.imgCache.set(relPath, cached);
    }
    return cached;
  }

  async loadMidi(tuneIndex: number): Promise<ArrayBuffer> {
    let buf = this.midiCache.get(tuneIndex);
    if (!buf) {
      const fname = `DSTUNE${tuneIndex}.MUS`;
      const raw = this.files.get(fname);
      if (!raw) throw new Error(`Missing DOS music file: ${fname}`);
      buf = convertMusToMidi(raw, `DSTUNE${tuneIndex}`, this.instNames);
      this.midiCache.set(tuneIndex, buf);
    }
    return buf;
  }
}
