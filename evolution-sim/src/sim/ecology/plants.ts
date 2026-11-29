import { BIOMES } from '../world/biomes';
import type { World } from '../world/World';
import type { EnergyLedger } from '../core/ledger';
import { DT } from '../core/clock';

/**
 * Plants: one pool of edible biomass per cell (energy units, eu).
 *
 * Growth per sim-second (logistic):  dP/dt = r · f(T) · P · (1 − P/K) + s₀ · (1 − P/K)
 *  - K (capacity) = biome capacity × rainfall factor × season factor
 *  - f(T) slows growth in the cold and in extreme heat
 *  - s₀ is a small seed-rain term so bare ground recovers
 * If K falls below P (winter, drought, biome change), the excess dies back at 5 % per second.
 *
 * Growth is booked in the ledger as sunlight energy; die-back is booked as a loss.
 * Each tick updates one quarter of the rows (with 4× the time step), so every cell updates
 * every 4 ticks.
 */
export const PLANT_UPDATE_STRIDE = 4;
/**
 * Grazing refuge: the part of a cell's plants that grazers cannot reach (roots, tough stems).
 * Plants never get grazed below this fraction of the cell's current capacity, so a heavily
 * grazed area recovers instead of collapsing to bare ground.
 */
export const GRAZING_REFUGE = 0.15;
const SEED_RAIN = 0.002; // fraction of K per second
const DIEBACK = 0.05; // fraction of excess per second
const SOIL_RELAX = 0.003; // per second: rich soil fades back to normal over a few days

export function soilFactor(soil: number): number {
  return 0.85 + 0.15 * Math.min(4, Math.max(0, soil));
}

export class Plants {
  /** Biomass per cell, eu. Float64 so the energy ledger balances exactly. */
  readonly biomass: Float64Array;
  /** Current capacity per cell, eu (kept for display and for growth). */
  readonly capacity: Float32Array;
  /**
   * Soil fertility per cell (1 = normal). Rotting corpses raise it; it slowly returns to normal.
   * Growth is multiplied by soilFactor(): 0.85 at bare soil, 1 at normal, up to 1.45 when rich.
   */
  readonly soil: Float32Array;
  /** World-event multipliers (food boom, dust winter); 1 = normal. */
  capacityFactor = 1;
  growthFactor = 1;
  private world: World;

  constructor(world: World) {
    this.world = world;
    this.biomass = new Float64Array(world.cells);
    this.capacity = new Float32Array(world.cells);
    this.soil = new Float32Array(world.cells).fill(1);
  }

  /** Fill every cell to a fraction of its capacity at world creation. Returns energy added. */
  initialise(fraction: number): number {
    this.updateCapacity();
    let total = 0;
    for (let c = 0; c < this.world.cells; c++) {
      this.biomass[c] = this.capacity[c] * fraction;
      total += this.biomass[c];
    }
    return total;
  }

  /** Recompute capacity from biome, rainfall and season (call when climate fields update). */
  updateCapacity(): void {
    const w = this.world;
    for (let c = 0; c < w.cells; c++) {
      this.capacity[c] = this.capacityFactor * capacityOf(BIOMES[w.biome[c]].capacity, w.moisture[c], w.baseMoist[c] + w.moistOffset[c], w.seasonTemp[c], w.elevation[c] < 0);
    }
  }

  step(tick: number, ledger: EnergyLedger): void {
    const w = this.world;
    const s = w.size;
    const dt = DT * PLANT_UPDATE_STRIDE;
    const row0 = tick % PLANT_UPDATE_STRIDE;
    const boost = this.growthFactor;
    let grown = 0;
    let died = 0;
    for (let y = row0; y < s; y += PLANT_UPDATE_STRIDE) {
      for (let x = 0; x < s; x++) {
        const c = y * s + x;
        const K = this.capacity[c];
        const P = this.biomass[c];
        let next: number;
        if (P <= K) {
          if (K <= 0) continue;
          const r = BIOMES[w.biome[c]].regrowth * temperatureFactor(w.seasonTemp[c]) * soilFactor(this.soil[c]) * boost;
          const room = 1 - P / K;
          next = P + (r * P * room + SEED_RAIN * K * room * (r > 0 ? 1 : 0)) * dt;
          if (next > K) next = K;
        } else {
          next = P - DIEBACK * (P - K) * dt;
          if (next < K) next = K;
        }
        // fertility slowly returns to normal (nutrients leach away or get locked up)
        this.soil[c] += (1 - this.soil[c]) * SOIL_RELAX * dt;
        // book the exact stored change so the ledger balances to the last bit
        const delta = next - P;
        this.biomass[c] = next;
        if (delta > 0) grown += delta;
        else died -= delta;
      }
    }
    ledger.sunlightIn += grown;
    ledger.plantDieoff += died;
  }

  /** Plant energy in cell c that grazers can actually eat right now. */
  edible(c: number): number {
    const e = this.biomass[c] - GRAZING_REFUGE * this.capacity[c];
    return e > 0 ? e : 0;
  }

  total(): number {
    let t = 0;
    for (let c = 0; c < this.biomass.length; c++) t += this.biomass[c];
    return t;
  }
}

/** Growth multiplier from temperature: nothing below −8 °C, best 12–32 °C, falling above 38 °C. */
export function temperatureFactor(t: number): number {
  if (t <= -8) return 0;
  if (t < 12) return (t + 8) / 20;
  if (t <= 32) return 1;
  if (t < 48) return Math.max(0.15, 1 - (t - 32) / 16);
  return 0.15;
}

/** Capacity of a cell. Exported for unit tests. */
export function capacityOf(biomeCap: number, moisture: number, baseMoist: number, seasonTemp: number, isWater: boolean): number {
  if (biomeCap <= 0) return 0;
  // wetter or drier than normal for this cell changes capacity (droughts, rainy periods)
  const rain = Math.min(1.5, Math.max(0.3, 1 + 2 * (moisture - baseMoist)));
  // winter die-back on land; water is buffered
  const season = isWater ? 1 : Math.min(1, Math.max(0.25, (seasonTemp + 6) / 18));
  return biomeCap * rain * season;
}
