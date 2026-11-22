export interface MissionEntityDef {
  slot: number;
  is_player: boolean;
  pos: { x: number; y: number; z: number };
  rot: { yaw: number; pitch: number; roll: number };
  speed: number;
  ai_script_id: number;
  team: number;
  ac: number;
  thac0: number; // Note: in extract_missions.py JSON, offset 0x12 is save_vs_breath and stat_b20 (0x14) is thac0!
  hp: number;
  stat_b20: number;
  breath_dmg: number;
  melee_dmg: number;
  type_id: number;
  type_name: string;
  visual_source: string;
  is_structure: boolean;
}

export interface MissionDef {
  mission_id: number;
  name: string;
  map_center: { x: number; y: number };
  terrain_theme: number;
  terrain_theme_label: string;
  sky_color_index: number;
  entity_count: number;
  entities: MissionEntityDef[];
}

export interface CreatureDef {
  type_id: number;
  pitch_rate: number;
  roll_rate: number;
  max_speed: number;
  bite_dice: [number, number];
  claw_dice: [number, number];
  gore_dice: [number, number];
  primary_proj: number;
  secondary_proj: number;
  breath_immunities: number[];
}

export interface MountTierDef {
  tier: number;
  ac: number;
  save_vs_breath: number;
  max_hp: number;
  thac0: number;
  breath_dice: number;
  damage_bonus: number;
  type_id: number;
}

export interface ProjectileDef {
  type_id: number;
  die_sides: number;
  init_size: number;
  max_size: number;
  speed_add: number;
}

export interface StatusMessageDef {
  id: number;
  color: number;
  text: string;
}

export interface GameData {
  pal0: [number, number, number][];
  terrain_themes: [number, number, number][][];
  mission_terrain_themes: number[];
  mission_water_colors: number[];
  mission_sky_colors: number[];
  krynn_width: number;
  krynn_height: number;
  krynn_heightmap_b64: string;
  vga_shade_words: number[];
  vga_shade_bytes: number[];
  sin_q15: number[];
  cos_q15: number[];
  rng_table: number[];
  bobbing_y: number[];
  creatures: CreatureDef[];
  mount_tiers: MountTierDef[];
  projectiles: Record<string, ProjectileDef>;
  structure_aabbs: Record<string, [number, number, number, number, number, number][]>;
  rider_save_table: number[];
  status_messages: StatusMessageDef[];
  missions: MissionDef[];
  ai: {
    pool_b64: string;
    script_offsets: number[];
    attack_maneuvers: number[];
    evade_maneuvers: number[];
  };
}

export interface RawModelData {
  vertices: [number, number, number][];
  faces: { color: number; verts: number[] }[];
  lines: { color: number; verts: number[] }[];
}

export interface ModelsBundle {
  dragon_frames: string[];
  beholder: string;
  structures: Record<string, { intact: string; destroyed: string }>;
  species_recolors: number[][];
  models: Record<string, RawModelData>;
}

export interface CampaignData {
  official_titles: string[];
  brief_letters: string[];
  df_records: string[];
  game_records: string[];
  ranks: string[];
  rank_idx_table: number[];
  promo: {
    crown: number[];
    sword: number[];
    rose: number[];
  };
  awards: {
    crown: number[];
    sword: number[];
    rose: number[];
  };
  award_masks: number[];
}
