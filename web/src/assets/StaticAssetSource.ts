import * as THREE from "three";
import type { AssetSource } from "./AssetSource";
import type { CampaignData, GameData, ModelsBundle } from "./types";

export class StaticAssetSource implements AssetSource {
  private readonly baseUrl: string;
  private readonly texLoader = new THREE.TextureLoader();
  private readonly texCache = new Map<string, Promise<THREE.Texture>>();
  private readonly imgCache = new Map<string, Promise<HTMLImageElement>>();

  constructor(baseUrl = "./assets") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async loadGameData(): Promise<GameData> {
    const res = await fetch(`${this.baseUrl}/game_data.json`);
    if (!res.ok) {
      throw new Error(
        `Failed to load ${this.baseUrl}/game_data.json (${res.status}). Run: python3 tools/export_web_assets.py`
      );
    }
    return (await res.json()) as GameData;
  }

  async loadModels(): Promise<ModelsBundle> {
    const res = await fetch(`${this.baseUrl}/models.json`);
    if (!res.ok) {
      throw new Error(`Failed to load ${this.baseUrl}/models.json (${res.status})`);
    }
    return (await res.json()) as ModelsBundle;
  }

  async loadCampaignData(): Promise<CampaignData> {
    const res = await fetch(`${this.baseUrl}/campaign.json`);
    if (!res.ok) {
      throw new Error(
        `Failed to load ${this.baseUrl}/campaign.json (${res.status}). Run: python3 tools/export_web_assets.py`
      );
    }
    return (await res.json()) as CampaignData;
  }

  loadTexture(relPath: string): Promise<THREE.Texture> {
    const key = relPath;
    let cached = this.texCache.get(key);
    if (!cached) {
      cached = new Promise<THREE.Texture>((resolve, reject) => {
        this.texLoader.load(
          `${this.baseUrl}/${relPath}`,
          (tex) => {
            tex.magFilter = THREE.NearestFilter;
            tex.minFilter = THREE.NearestFilter;
            tex.generateMipmaps = false;
            tex.colorSpace = THREE.SRGBColorSpace;
            resolve(tex);
          },
          undefined,
          reject
        );
      });
      this.texCache.set(key, cached);
    }
    return cached;
  }

  loadImage(relPath: string): Promise<HTMLImageElement> {
    let cached = this.imgCache.get(relPath);
    if (!cached) {
      cached = new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = (err) => reject(err);
        img.src = `${this.baseUrl}/${relPath}`;
      });
      this.imgCache.set(relPath, cached);
    }
    return cached;
  }

  getImageUrl(relPath: string): string {
    return `${this.baseUrl}/${relPath}`;
  }

  async loadMidi(tuneIndex: number): Promise<ArrayBuffer> {
    const res = await fetch(`${this.baseUrl}/audio/DSTUNE${tuneIndex}.mid`);
    if (!res.ok) {
      throw new Error(`Failed to load DSTUNE${tuneIndex}.mid (${res.status})`);
    }
    return await res.arrayBuffer();
  }
}
