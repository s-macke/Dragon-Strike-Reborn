import type * as THREE from "three";
import type { CampaignData, GameData, ModelsBundle } from "./types";

/**
 * Clean abstraction for loading DragonStrike game assets.
 * Milestone 1 uses StaticAssetSource (serving Python-exported /assets/);
 * Milestone 4 will add a browser runtime DOS data/ folder/ZIP loader behind this same interface.
 */
export interface AssetSource {
  loadGameData(): Promise<GameData>;
  loadModels(): Promise<ModelsBundle>;
  loadCampaignData(): Promise<CampaignData>;
  loadTexture(relPath: string): Promise<THREE.Texture>;
  loadImage(relPath: string): Promise<HTMLImageElement>;
  loadMidi(tuneIndex: number): Promise<ArrayBuffer>;
}
