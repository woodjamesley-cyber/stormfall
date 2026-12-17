/* Game data for STORMFALL — an original battle-royale island game. */

export type AmmoType = 'light' | 'medium' | 'shells' | 'heavy';
export type WeaponId = 'pistol' | 'smg' | 'ar' | 'shotgun' | 'sniper';
export type MaterialType = 'wood' | 'brick' | 'metal';
export type BuildPieceType = 'wall' | 'floor' | 'ramp' | 'roof';

export interface RarityDef {
  id: string;
  name: string;
  color: string;
  mult: number;
  weightFloor: number;
  weightChest: number;
}

export const RARITIES: RarityDef[] = [
  { id: 'common', name: 'Common', color: '#b7c1cf', mult: 1.0, weightFloor: 34, weightChest: 0 },
  { id: 'uncommon', name: 'Uncommon', color: '#58d46b', mult: 1.08, weightFloor: 30, weightChest: 28 },
  { id: 'rare', name: 'Rare', color: '#3ea8ff', mult: 1.16, weightFloor: 22, weightChest: 38 },
  { id: 'epic', name: 'Epic', color: '#c36bff', mult: 1.25, weightFloor: 10, weightChest: 24 },
  { id: 'legendary', name: 'Legendary', color: '#ffb52e', mult: 1.36, weightFloor: 4, weightChest: 10 },
];

export function rarityOf(id: string): RarityDef {
  return RARITIES.find((r) => r.id === id) ?? RARITIES[0];
}

export interface WeaponDef {
  id: WeaponId;
  name: string;
  short: string;
  desc: string;
  model: string;
  holdScale: number;
  ammo: AmmoType;
  damage: number;
  pellets: number;
  fireRate: number;
  mag: number;
  reload: number;
  spread: number;
  adsSpread: number;
  bloom: number;
  range: number;
  headMult: number;
  auto: boolean;
  recoil: number;
  kick: number;
  adsFov: number;
  scope?: boolean;
  weight: number;
  tracerColor: string;
  sound: 'pistol' | 'smg' | 'ar' | 'shotgun' | 'sniper';
  slotColor: string;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pistol: {
    id: 'pistol', name: 'Sidekick', short: 'SIDEKICK', desc: 'Reliable semi-auto hand cannon.',
    model: 'blaster-b', holdScale: 0.72, ammo: 'light',
    damage: 25, pellets: 1, fireRate: 3.8, mag: 12, reload: 1.2,
    spread: 0.014, adsSpread: 0.006, bloom: 0.012, range: 115, headMult: 1.75,
    auto: false, recoil: 0.022, kick: 0.012, adsFov: 60, weight: 20,
    tracerColor: '#ffe38c', sound: 'pistol', slotColor: '#ffd166',
  },
  smg: {
    id: 'smg', name: 'Riptide SMG', short: 'RIPTIDE', desc: 'Fast fire rate. Best up close.',
    model: 'blaster-h', holdScale: 0.62, ammo: 'light',
    damage: 16, pellets: 1, fireRate: 11.5, mag: 30, reload: 1.9,
    spread: 0.032, adsSpread: 0.02, bloom: 0.006, range: 72, headMult: 1.5,
    auto: true, recoil: 0.007, kick: 0.006, adsFov: 58, weight: 24,
    tracerColor: '#ffe38c', sound: 'smg', slotColor: '#6fe6ff',
  },
  ar: {
    id: 'ar', name: 'Sentinel AR', short: 'SENTINEL', desc: 'Steady all-round assault rifle.',
    model: 'blaster-d', holdScale: 0.55, ammo: 'medium',
    damage: 31, pellets: 1, fireRate: 5.6, mag: 30, reload: 2.2,
    spread: 0.015, adsSpread: 0.0045, bloom: 0.008, range: 175, headMult: 1.6,
    auto: true, recoil: 0.013, kick: 0.009, adsFov: 50, weight: 24,
    tracerColor: '#b9ff8a', sound: 'ar', slotColor: '#8fe36b',
  },
  shotgun: {
    id: 'shotgun', name: 'Thunder Pump', short: 'THUNDER', desc: 'Nine pellets. Devastating at close range.',
    model: 'blaster-l', holdScale: 0.75, ammo: 'shells',
    damage: 10, pellets: 9, fireRate: 1.05, mag: 5, reload: 1.8,
    spread: 0.075, adsSpread: 0.06, bloom: 0, range: 25, headMult: 1.35,
    auto: false, recoil: 0.055, kick: 0.03, adsFov: 64, weight: 20,
    tracerColor: '#ffb36b', sound: 'shotgun', slotColor: '#ff9d5c',
  },
  sniper: {
    id: 'sniper', name: 'Longshot', short: 'LONGSHOT', desc: 'One shot, huge damage. Right click to scope.',
    model: 'blaster-e', holdScale: 0.5, ammo: 'heavy',
    damage: 108, pellets: 1, fireRate: 0.65, mag: 1, reload: 2.0,
    spread: 0.05, adsSpread: 0.0006, bloom: 0, range: 340, headMult: 2.0,
    auto: false, recoil: 0.07, kick: 0.035, adsFov: 24, scope: true, weight: 12,
    tracerColor: '#c7a4ff', sound: 'sniper', slotColor: '#c08cff',
  },
};

export const WEAPON_LIST: WeaponDef[] = Object.values(WEAPONS);
export const WEAPON_IDS: WeaponId[] = ['pistol', 'smg', 'ar', 'shotgun', 'sniper'];

export const AMMO_INFO: Record<AmmoType, { name: string; color: string; pickup: number; cap: number }> = {
  light: { name: 'Light Ammo', color: '#f7d55a', pickup: 24, cap: 300 },
  medium: { name: 'Medium Ammo', color: '#8fe36b', pickup: 20, cap: 300 },
  shells: { name: 'Shells', color: '#ff9d5c', pickup: 8, cap: 60 },
  heavy: { name: 'Heavy Ammo', color: '#b998ff', pickup: 4, cap: 30 },
};

export const MATERIAL_INFO: Record<MaterialType, { name: string; color: string; hp: number; buildSound: string }> = {
  wood: { name: 'Wood', color: '#d69a5f', hp: 150, buildSound: 'buildWood' },
  brick: { name: 'Brick', color: '#e07a62', hp: 220, buildSound: 'buildBrick' },
  metal: { name: 'Metal', color: '#9db4c8', hp: 300, buildSound: 'buildMetal' },
};

export const BUILD_INFO: Record<BuildPieceType, { name: string; key: string; desc: string }> = {
  wall: { name: 'Wall', key: '1', desc: 'Cover in front of you' },
  floor: { name: 'Floor', key: '2', desc: 'Platform ahead' },
  ramp: { name: 'Ramp', key: '3', desc: 'Climb up fast' },
  roof: { name: 'Roof', key: '4', desc: 'Overhead cover' },
};

export const BUILD_ORDER: BuildPieceType[] = ['wall', 'floor', 'ramp', 'roof'];
export const BUILD_COST = 10;
export const BUILD_CELL = 4;
export const BUILD_HEIGHT = 4;

export const TOTAL_COMBATANTS = 24;
export const GRAVITY = 27;
export const PLAYER_HEIGHT = 1.82;
export const PLAYER_RADIUS = 0.42;
export const PLAYER_SPEED = 6.4;
export const PLAYER_SPRINT = 8.6;
export const JUMP_SPEED = 9.4;
export const MAP_HALF = 270;
export const MINIMAP_HALF = 240;
export const MAX_PLACEMENT_DIST = 92;

export interface PoiDef {
  id: string;
  name: string;
  x: number;
  z: number;
  radius: number;
  height: number;
  color: string;
  botWeight: number;
  blurb: string;
}

export const POIS: PoiDef[] = [
  { id: 'harbor', name: 'Harbor Heights', x: 0, z: -35, radius: 47, height: 5.2, color: '#ffd166', botWeight: 22, blurb: 'Bustling hilltop town' },
  { id: 'maple', name: 'Maple Meadows', x: -122, z: 12, radius: 40, height: 3.2, color: '#ff9b54', botWeight: 14, blurb: 'Windmill farmlands' },
  { id: 'rustworks', name: 'Rustworks', x: 122, z: 18, radius: 41, height: 3.6, color: '#ff7a59', botWeight: 14, blurb: 'Warehouses and containers' },
  { id: 'cove', name: 'Coral Cove', x: 28, z: 126, radius: 44, height: 1.7, color: '#37d5d0', botWeight: 16, blurb: 'Beach huts and a long pier' },
  { id: 'cedar', name: 'Cedar Ridge', x: -88, z: -118, radius: 40, height: 4.4, color: '#6fcf6a', botWeight: 17, blurb: 'Forest camp by a pond' },
  { id: 'sunset', name: 'Sunset Stop', x: 72, z: -122, radius: 35, height: 3.8, color: '#ff6ea9', botWeight: 17, blurb: 'Roadside motel and diner' },
];

/** Pond carved into Cedar Ridge. */
export const POND = { x: -70, z: -100, radius: 21, depth: -2.8 };

export interface StormPhase {
  wait: number;
  shrink: number;
  radius: number;
  dps: number;
}

export const STORM_PHASES: StormPhase[] = [
  { wait: 30, shrink: 24, radius: 140, dps: 2 },
  { wait: 22, shrink: 22, radius: 96, dps: 4 },
  { wait: 18, shrink: 18, radius: 60, dps: 6 },
  { wait: 14, shrink: 15, radius: 34, dps: 9 },
  { wait: 10, shrink: 12, radius: 15, dps: 13 },
  { wait: 8, shrink: 10, radius: 5, dps: 20 },
];

export const STORM_START_RADIUS = 236;

export interface HeroDef {
  char: string;
  name: string;
  role: string;
  color: string;
  color2: string;
  blurb: string;
}

export const HEROES: HeroDef[] = [
  { char: 'character-a', name: 'Blaze', role: 'Trailblazer', color: '#ff8a3d', color2: '#ffd166', blurb: 'First to drop, last to leave.' },
  { char: 'character-b', name: 'Moss', role: 'Wildcard', color: '#54cf7c', color2: '#c9f06b', blurb: 'At home in the tall grass.' },
  { char: 'character-c', name: 'Nova', role: 'Star Runner', color: '#3aa7ff', color2: '#8be9ff', blurb: 'Always one step ahead.' },
  { char: 'character-d', name: 'Rook', role: 'Architect', color: '#b06bff', color2: '#ff9de2', blurb: 'Builds first. Asks later.' },
  { char: 'character-e', name: 'Pixel', role: 'Trickster', color: '#ff5f8f', color2: '#ffb86b', blurb: 'Loud colors, quiet footsteps.' },
  { char: 'character-f', name: 'Tango', role: 'Heavy Hitter', color: '#ffb52e', color2: '#ff7e4d', blurb: 'Big swings, bigger landings.' },
  { char: 'character-g', name: 'Sage', role: 'Strategist', color: '#33d6c0', color2: '#8ff0b4', blurb: 'Sees the whole board.' },
  { char: 'character-h', name: 'Echo', role: 'Scout', color: '#7c8cff', color2: '#c3b5ff', blurb: 'Hears trouble before it arrives.' },
];

/** Bot handles. All original. */
export const BOT_NAMES = [
  'NovaKite', 'BrambleFox', 'EchoRanger', 'MossyComet', 'TurboWren', 'PixelPike',
  'CedarWolf', 'RumbleBee', 'FrostQuill', 'SunnyDart', 'OrbitJack', 'CinderPaw',
  'GlitchHawk', 'MapleMoth', 'RivetCrow', 'DuneSparks', 'EchoLynx', 'JoltBadger',
  'FableRook', 'KiteMantis', 'LumenOx', 'MintPilot', 'NimbusRex', 'OtterVolt',
  'PepperJet', 'QuillWisp', 'RapidTide', 'SableYak', 'TangoFinch', 'UmbraPug',
  'VividMole', 'WiredLark', 'XenoBun', 'YonderKoi', 'ZestyNewt', 'AeroBison',
  'BoltHeron', 'CloudFerret', 'DriftMoose', 'EmberCrab',
];

export const BUS_SPEED = 27;
export const BUS_ALTITUDE = 76;

export const INITIAL_MATERIALS: Record<MaterialType, number> = { wood: 40, brick: 20, metal: 20 };

export const STORAGE_KEY = 'stormfall-settings-v1';
export const STORAGE_HERO_KEY = 'stormfall-hero-v1';
