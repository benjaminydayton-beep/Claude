/**
 * Biome table. Adding a biome = adding one entry here (and, if it should be chosen by the
 * climate classifier, one rule in `classifyLand`). Everything else (plants, rendering, legend,
 * hover info, camouflage palette) reads this table.
 */

export interface BiomeDef {
  id: number;
  key: string;
  name: string;
  /** Plant carrying capacity per cell, in energy units (eu). */
  capacity: number;
  /** Logistic regrowth rate, per sim-second, under ideal temperature. */
  regrowth: number;
  /** Movement cost multiplier for land creatures (1 = open grassland). */
  moveCost: number;
  /** Is this cell water? */
  water: boolean;
  /** Is this a barrier (mountain / deep ocean)? Not counted among the 8 living biomes. */
  barrier: boolean;
  /** Ground colour for rendering (sRGB hex). */
  color: number;
  /** Colours a creature could match for camouflage (sRGB hex). */
  palette: number[];
  /** Vegetation cover 0..1: hides animals, so predators spot prey from less far away. */
  cover: number;
  /** Short plain-English description for the UI. */
  blurb: string;
  /**
   * Long-term temperature (°C) and moisture the biome-painting tool gives a cell, chosen well inside
   * this biome's range on the classifier chart. Land biomes only.
   */
  paint?: { temp: number; moist: number };
}

export const B = {
  TUNDRA: 0,
  BOREAL: 1,
  TEMPERATE: 2,
  GRASSLAND: 3,
  DESERT: 4,
  RAINFOREST: 5,
  WETLAND: 6,
  COAST: 7,
  LAKE: 8,
  MOUNTAIN: 9,
  DEEP_OCEAN: 10,
} as const;

export const BIOMES: BiomeDef[] = [
  {
    id: B.TUNDRA, key: 'tundra', name: 'Tundra', capacity: 15, regrowth: 0.010, moveCost: 1.3, cover: 0.05,
    water: false, barrier: false, color: 0xc9d3cf, palette: [0xe8eeee, 0x9aa79a, 0x6f7d78],
    blurb: 'Frozen, windswept plains. Very little food grows here.',
    paint: { temp: -12, moist: 0.35 },
  },
  {
    id: B.BOREAL, key: 'boreal', name: 'Boreal forest', capacity: 40, regrowth: 0.012, moveCost: 1.4, cover: 0.4,
    water: false, barrier: false, color: 0x3f6148, palette: [0x2f4f3a, 0x4a6b4f, 0x6b5a43],
    blurb: 'Cold conifer forest. Long winters, modest food.',
    paint: { temp: 0, moist: 0.5 },
  },
  {
    id: B.TEMPERATE, key: 'temperate', name: 'Temperate forest', capacity: 70, regrowth: 0.018, moveCost: 1.3, cover: 0.35,
    water: false, barrier: false, color: 0x5b8a3c, palette: [0x4f7a3a, 0x6f9a4a, 0x5a4630],
    blurb: 'Mild broadleaf woodland with clear seasons.',
    paint: { temp: 11, moist: 0.55 },
  },
  {
    id: B.GRASSLAND, key: 'grassland', name: 'Grassland', capacity: 60, regrowth: 0.030, moveCost: 1.0, cover: 0.1,
    water: false, barrier: false, color: 0xa9b65a, palette: [0xa7b555, 0xc2c46b, 0x8a9a45],
    blurb: 'Open plains. Grass regrows quickly; easy to travel, nowhere to hide.',
    paint: { temp: 11, moist: 0.27 },
  },
  {
    id: B.DESERT, key: 'desert', name: 'Desert', capacity: 8, regrowth: 0.006, moveCost: 1.2, cover: 0,
    water: false, barrier: false, color: 0xdcc282, palette: [0xd9c07a, 0xc9a35f, 0xe6d3a0],
    blurb: 'Hot and dry. Scarce food and almost no water.',
    paint: { temp: 26, moist: 0.1 },
  },
  {
    id: B.RAINFOREST, key: 'rainforest', name: 'Rainforest', capacity: 100, regrowth: 0.028, moveCost: 1.6, cover: 0.55,
    water: false, barrier: false, color: 0x2d6b34, palette: [0x1f5a2a, 0x2e7a35, 0x3d4a22],
    blurb: 'Hot, wet and dense. The most food anywhere, but slow going.',
    paint: { temp: 26, moist: 0.75 },
  },
  {
    id: B.WETLAND, key: 'wetland', name: 'Wetland', capacity: 80, regrowth: 0.025, moveCost: 1.8, cover: 0.35,
    water: false, barrier: false, color: 0x5d7a62, palette: [0x4a6a4a, 0x5e7d5a, 0x3e4f3a],
    blurb: 'Marsh and reeds. Fresh water everywhere, heavy going on foot.',
    paint: { temp: 10, moist: 0.85 },
  },
  {
    id: B.COAST, key: 'coast', name: 'Shallow ocean / coast', capacity: 50, regrowth: 0.020, moveCost: 3.0, cover: 0.1,
    water: true, barrier: false, color: 0x3f8f98, palette: [0x3a7a8a, 0xd8cfa0, 0x2f6070],
    blurb: 'Shallow salt water with algae. Easy for swimmers, hard for walkers.',
  },
  {
    id: B.LAKE, key: 'lake', name: 'Lake', capacity: 35, regrowth: 0.020, moveCost: 3.0, cover: 0.1,
    water: true, barrier: false, color: 0x4a8fa8, palette: [0x3f7f95, 0x6a8f6a, 0x2f5f70],
    blurb: 'Fresh water. The main place land animals can drink.',
  },
  {
    id: B.MOUNTAIN, key: 'mountain', name: 'Mountain', capacity: 2, regrowth: 0.004, moveCost: 5.0, cover: 0.15,
    water: false, barrier: true, color: 0x8a8580, palette: [0x8a8580, 0xeeeeee, 0x5f5a55],
    blurb: 'High rock and snow. A barrier: cold, bare and exhausting to cross.',
  },
  {
    id: B.DEEP_OCEAN, key: 'deep', name: 'Deep ocean', capacity: 0, regrowth: 0, moveCost: 8.0, cover: 0,
    water: true, barrier: true, color: 0x1f4f73, palette: [0x1f4f73],
    blurb: 'Open sea. A barrier: no food, and land animals drown.',
  },
];

/** The 8 living biomes the spec requires (barriers and lakes excluded). */
export const CORE_BIOMES: readonly number[] = [B.TUNDRA, B.BOREAL, B.TEMPERATE, B.GRASSLAND, B.DESERT, B.RAINFOREST, B.WETLAND, B.COAST];

/** Elevation above which land is mountain. */
export const MOUNTAIN_ELEVATION = 0.58;
/** Water deeper than this (elevation below minus this) is deep ocean. */
export const DEEP_WATER = -0.16;

/**
 * Climate classifier for land (Whittaker-style chart).
 * @param t long-term temperature, °C (seasons and day/night excluded)
 * @param m moisture 0..1
 * @param e elevation (0..1 on land)
 */
export function classifyLand(t: number, m: number, e: number): number {
  if (e >= MOUNTAIN_ELEVATION) return B.MOUNTAIN;
  if (t < -4) return B.TUNDRA;
  if (m > 0.66 && e < WETLAND_MAX_ELEVATION && t > 0) return B.WETLAND;
  if (t < 4) return m > 0.3 ? B.BOREAL : B.TUNDRA;
  if (t < 18) {
    if (m < 0.17) return B.DESERT;
    if (m < 0.36) return B.GRASSLAND;
    return B.TEMPERATE;
  }
  if (m < 0.27) return B.DESERT;
  if (m < 0.52) return B.GRASSLAND;
  return B.RAINFOREST;
}

/** Full classifier including water. */
export function classifyCell(t: number, m: number, e: number, isLakeWater: boolean): number {
  if (e < 0) {
    if (isLakeWater) return B.LAKE;
    return e < DEEP_WATER ? B.DEEP_OCEAN : B.COAST;
  }
  return classifyLand(t, m, e);
}


/** Highest elevation at which wetland can form (see classifyLand); painting wetland lowers land to this. */
export const WETLAND_MAX_ELEVATION = 0.2;
