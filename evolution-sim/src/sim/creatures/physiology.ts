import { B, BIOMES as BIOMES_ } from '../world/biomes';
import { TRAITS, TRAIT_COUNT as TC, T } from '../traits/traits';
import { hslToOklab } from '../ecology/camouflage';
import type { CreatureStore } from './store';

// trait indices copied into local constants: these functions run thousands of times per tick
const SIZE = T.size;
const SPEED = T.speed;
const METAB = T.metabolism;
const T_OPT = T.thermalOpt;
const DIET = T.diet;
const AGGRESSION = T.aggression;
const DEFENSE = T.defense;
const HUE = T.hue;
const SATURATION = T.saturation;
const T_BREADTH = T.thermalBreadth;
const INSULATION = T.insulation;
const LIGHTNESS = T.lightness;
const TRAIT_COUNT = TC;
const UPKEEP_FNS = TRAITS.map((t) => t.upkeep ?? null);
const DEEP = B.DEEP_OCEAN;
const WATER_BIOME = BIOMES_.map((b) => b.water);
const MOVE_COSTS = BIOMES_.map((b) => b.moveCost);

/**
 * Body rules shared by behaviour, reproduction and the inspector. All rates are per sim-second.
 * These constants set how harsh the world is; they never favour a particular trait value.
 */
/** Energy stored in one kg of body tissue, eu. */
export const ENERGY_PER_KG = 100;
/** Maximum energy reserve per kg of adult body, eu. */
export const RESERVE_PER_KG = 60;
/** Plant food a 1 kg, metabolism-1 creature can bite per second, eu. */
export const BITE_RATE = 4;
/** Meat is denser than leaves and grass (roughly 3–5× the energy per mouthful in real animals): bites of meat deliver this many times more energy per second. */
export const MEAT_BITE = 4;
/**
 * Digestion. A pure plant-eater (diet 0) absorbs 62 % of plant energy; a pure meat-eater (diet 1)
 * absorbs 85 % of meat energy. Meat digestion rises early (even mostly-plant-eaters get something
 * from a carcass, like real opportunists), while plant digestion collapses for committed
 * meat-eaters. Specialists still beat generalists at their own food.
 */
export const PLANT_EFF_MAX = 0.62;
export const MEAT_EFF_MAX = 0.85;
export function plantEfficiency(diet: number): number {
  return PLANT_EFF_MAX * Math.pow(1 - diet, 1.6);
}
export function meatEfficiency(diet: number): number {
  return MEAT_EFF_MAX * Math.pow(diet, 0.8);
}
/** Base top speed, m/s, at speed trait 1. */
export const BASE_SPEED = 2.5;
/** Movement energy: eu per second per kg per (m/s)². */
export const MOVE_COST = 0.06;
/** Hydration lost per second (1 = full) at metabolism 1: about 150 s (2.5 min) without water. */
export const THIRST_RATE = 1 / 150;
/** Hydration gained per eu of plant eaten, at moisture 1 (juicy plants in wet places quench thirst). */
export const PLANT_WATER = 0.009;
/** Health lost per second while dehydrated, while drowning. */
export const DEHYDRATION_DAMAGE = 1 / 20;
export const DROWNING_DAMAGE = 1 / 6;
/** Below this swimming ability a creature cannot enter deep water at all. */
export const DEEP_WATER_SWIM = 0.6;
/** Swimmers above this can drink salt water. */
export const SALT_DRINK_SWIM = 0.5;

export function adultMass(s: CreatureStore, slot: number): number {
  return s.traits[slot * TRAIT_COUNT + SIZE];
}

/** Current body mass, kg (juveniles grow into their adult mass). */
export function currentMass(s: CreatureStore, slot: number): number {
  return s.body[slot] * 0.01; // ÷ ENERGY_PER_KG (100)
}

export function maxReserve(s: CreatureStore, slot: number): number {
  return RESERVE_PER_KG * Math.max(0.2, currentMass(s, slot));
}

/** Grown up (able to breed) at this fraction of adult body mass. */
export const MATURE_FRACTION = 0.6;

export function isMature(s: CreatureStore, slot: number): boolean {
  return s.body[slot] >= MATURE_FRACTION * adultMass(s, slot) * ENERGY_PER_KG;
}

/** Movement energy multiplier for a creature with swimming ability `swim` in cell biome b. */
export function terrainCost(b: number, swim: number): number {
  if (WATER_BIOME[b]) {
    if (b === DEEP && swim < DEEP_WATER_SWIM) return Infinity;
    return 1 + 4 * (1 - swim) * (1 - swim);
  }
  return MOVE_COSTS[b] * (1 + 1.5 * swim * swim);
}

/** Top speed in m/s on terrain with the given cost multiplier. */
export function topSpeed(s: CreatureStore, slot: number, cost: number): number {
  const tb = slot * TRAIT_COUNT;
  const met = s.traits[tb + METAB];
  // armour slows you down
  const armour = 1 - 0.25 * s.traits[tb + DEFENSE];
  return (BASE_SPEED * s.traits[tb + SPEED] * (0.85 + 0.15 * Math.sqrt(met)) * armour) / Math.sqrt(cost);
}

/** Per-trait upkeep in eu/s for a creature, written into out (indexed like TRAITS). Returns the total. */
export function upkeep(s: CreatureStore, slot: number, out?: Float32Array): number {
  const ctx = { mass: Math.max(0.05, currentMass(s, slot)) };
  let total = 0;
  const base = slot * TRAIT_COUNT;
  for (let t = 0; t < TRAIT_COUNT; t++) {
    const f = UPKEEP_FNS[t];
    const v = f ? f(s.traits[base + t], ctx) : 0;
    if (out) out[t] = v;
    total += v;
  }
  return total;
}

/** Bite size per second (raw plant energy). */
export function biteRate(s: CreatureStore, slot: number): number {
  // small (young) animals eat relatively more for their size
  return BITE_RATE * Math.pow(Math.max(0.05, currentMass(s, slot)), 0.6) * Math.sqrt(s.traits[slot * TRAIT_COUNT + METAB]);
}

/** Refresh the cached upkeep and bite rate if body mass changed by more than 2 % (or forced). */
export function refreshBody(s: CreatureStore, slot: number, force = false): void {
  const m = currentMass(s, slot);
  const old = s.cachedMass[slot];
  if (!force && old > 0 && Math.abs(m - old) < 0.02 * old) return;
  s.cachedMass[slot] = m;
  s.upkeepRate[slot] = upkeep(s, slot);
  s.biteRate[slot] = biteRate(s, slot);
  const tb = slot * TRAIT_COUNT;
  const mm = Math.pow(Math.max(0.05, m), 0.7);
  s.attack[slot] = mm * (0.3 + s.traits[tb + AGGRESSION]) * (0.4 + s.traits[tb + DIET]);
  s.resist[slot] = mm * (0.3 + 1.5 * s.traits[tb + DEFENSE]);
  if (force) {
    // fixed for life: digestion and colour
    const d = s.traits[tb + DIET];
    s.effPlant[slot] = plantEfficiency(d);
    s.effMeat[slot] = meatEfficiency(d);
    const lab = hslToOklab(s.traits[tb + HUE], s.traits[tb + SATURATION], s.traits[tb + LIGHTNESS]);
    s.lab[slot * 3] = lab[0];
    s.lab[slot * 3 + 1] = lab[1];
    s.lab[slot * 3 + 2] = lab[2];
  }
}

// ---------------------------------------------------------------------------------------------
// Temperature. A creature feels the air temperature plus its own warmth:
//   insulation keeps in up to INSULATION_WARMTH °C; big bodies hold heat (+3 °C per doubling of
//   mass); a fast metabolism makes heat; dark colours soak up sunshine by day.
// Stress = how far the felt temperature is outside [optimum − breadth, optimum + breadth].
// Stress costs energy every second; severe stress also damages health.
// ---------------------------------------------------------------------------------------------
export const INSULATION_WARMTH = 14;
/** Energy cost per °C of stress per second, for a 1 kg creature (scales with mass^0.75). */
export const STRESS_COST = 0.02;
/** Stress above this many °C starts to damage health. */
export const STRESS_DAMAGE_START = 10;
/** Health lost per second per °C of stress beyond STRESS_DAMAGE_START. */
export const STRESS_DAMAGE_RATE = 0.006;

/** Temperature the creature actually feels, °C. `sun` is 0 (night) to 1 (full sun). */
export function feltTemperature(s: CreatureStore, slot: number, air: number, sun: number): number {
  const tb = slot * TRAIT_COUNT;
  const m = Math.max(0.05, currentMass(s, slot));
  const warmth =
    s.traits[tb + INSULATION] * INSULATION_WARMTH +
    3 * Math.log2(m) +
    4 * (s.traits[tb + METAB] - 1) +
    (0.5 - s.traits[tb + LIGHTNESS]) * 6 * sun;
  return air + warmth;
}

/** °C outside the comfortable range (0 = comfortable). */
export function thermalStress(s: CreatureStore, slot: number, felt: number): number {
  const tb = slot * TRAIT_COUNT;
  const off = Math.abs(felt - s.traits[tb + T_OPT]) - s.traits[tb + T_BREADTH];
  return off > 0 ? off : 0;
}
