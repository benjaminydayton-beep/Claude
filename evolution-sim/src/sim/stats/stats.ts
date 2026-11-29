import { BIOMES } from '../world/biomes';
import type { World } from '../world/World';
import type { Plants } from '../ecology/plants';
import type { Population } from '../creatures/population';

/** One stats sample, taken every SAMPLE_INTERVAL ticks. */
export interface StatsSample {
  tick: number;
  /** Global long-term temperature shift (drift + player), °C. */
  tempShift: number;
  rainShift: number;
  totalPlant: number;
  /** Plant energy per biome id. */
  plantByBiome: number[];
  /** Cell count per biome id. */
  cellsByBiome: number[];
  population: number;
  /** Creatures living in each biome. */
  popByBiome: number[];
  births: number;
  /** Cumulative deaths per cause (see DEATH_LABELS). */
  deaths: number[];
  maxGeneration: number;
  /** Species alive at this moment. */
  speciesAlive: number;
  /** Mean and SD of every trait (indexed like TRAITS). */
  traitMean: number[];
  traitSd: number[];
}

export const SAMPLE_INTERVAL = 100;
const MAX_SAMPLES = 2000;

/**
 * Keeps a bounded history of world statistics. When full, every other old sample is
 * dropped, so long runs keep coarse history without growing memory.
 */
export class StatsHistory {
  samples: StatsSample[] = [];
  /** Trait means of the founding population (for "start → now" comparisons). */
  founderMean: number[] = [];

  record(tick: number, world: World, plants: Plants, pop: Population, tempShift: number, rainShift: number, speciesAlive: number): void {
    const plantByBiome = new Array(BIOMES.length).fill(0);
    const cellsByBiome = new Array(BIOMES.length).fill(0);
    const popByBiome = new Array(BIOMES.length).fill(0);
    let total = 0;
    for (let c = 0; c < world.cells; c++) {
      const b = world.biome[c];
      plantByBiome[b] += plants.biomass[c];
      cellsByBiome[b]++;
      total += plants.biomass[c];
    }
    const s = pop.store;
    for (let i = 0; i < s.end; i++) if (s.alive[i]) popByBiome[world.biome[world.cellIndex(s.x[i], s.y[i])]]++;
    const ts = pop.traitStats();
    const sample: StatsSample = {
      tick,
      tempShift,
      rainShift,
      totalPlant: total,
      plantByBiome,
      cellsByBiome,
      population: s.count,
      popByBiome,
      births: pop.counters.births,
      deaths: pop.counters.deaths.slice(),
      maxGeneration: pop.maxGeneration(),
      speciesAlive,
      traitMean: Array.from(ts.mean),
      traitSd: Array.from(ts.sd),
    };
    if (this.samples.length === 0 && ts.n > 0) this.founderMean = sample.traitMean.slice();
    this.samples.push(sample);
    if (this.samples.length > MAX_SAMPLES) {
      const half = this.samples.length / 2;
      const thinned: StatsSample[] = [];
      for (let i = 0; i < this.samples.length; i++) if (i >= half || i % 2 === 0) thinned.push(this.samples[i]);
      this.samples = thinned;
    }
  }

  latest(): StatsSample | undefined {
    return this.samples[this.samples.length - 1];
  }
}
