import type * as THREE from "three";
import type { CampaignData, GameData, ModelsBundle } from "./types";

/**
 * Clean abstraction for loading DragonStrike game assets.
 *  - StaticAssetSource: serves Python-exported ./assets/ (local dev & self-hosted bundles)
 *  - LocalDataAssetSource: decodes original MS-DOS v1.1 files directly in the browser (GitHub Pages!)
 */
export interface AssetSource {
  readonly isLocalDosBundle?: boolean;
  loadGameData(): Promise<GameData>;
  loadModels(): Promise<ModelsBundle>;
  loadCampaignData(): Promise<CampaignData>;
  loadTexture(relPath: string): Promise<THREE.Texture>;
  loadImage(relPath: string): Promise<HTMLImageElement>;
  getImageUrl(relPath: string): string;
  loadMidi(tuneIndex: number): Promise<ArrayBuffer>;
}
