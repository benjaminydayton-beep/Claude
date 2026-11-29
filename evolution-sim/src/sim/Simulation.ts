import { Rng } from './core/rng';
import { StateHasher } from './core/hash';
import { EnergyLedger } from './core/ledger';
import { DEFAULT_YEAR_DAYS, calendar, type Calendar } from './core/clock';
import { World } from './world/World';
import { Climate } from './world/climate';
import { Plants } from './ecology/plants';
import { StatsHistory, SAMPLE_INTERVAL } from './stats/stats';

export interface SimConfig {
  seed: number;
  /** World size in cells per side (default 128 → 256 m). */
  size?: number;
  yearDays?: number;
}

/** Ticks between recomputing cell temperature/moisture and plant capacity. */
export const FIELD_INTERVAL = 20;
/** Ticks between biome reclassification. */
export const BIOME_INTERVAL = 200;

/**
 * The simulation. Pure TypeScript: no DOM, no Three.js, no wall-clock time, no Math.random.
 * Same config + same sequence of step() calls = identical state (checked by hash()).
 */
export class Simulation {
  readonly cfg: Required<SimConfig>;
  tick = 0;
  readonly world: World;
  readonly climate: Climate;
  readonly plants: Plants;
  readonly ledger = new EnergyLedger();
  readonly stats = new StatsHistory();
  private rng: Rng;
  private climateRng: Rng;
  /** Increments whenever any cell changes biome, so the renderer knows to refresh. */
  biomeVersion = 0;

  constructor(cfg: SimConfig) {
    this.cfg = { seed: cfg.seed >>> 0, size: cfg.size ?? 128, yearDays: cfg.yearDays ?? DEFAULT_YEAR_DAYS };
    this.rng = new Rng(this.cfg.seed);
    this.climateRng = this.rng.fork('climate');
    this.world = new World(this.rng.fork('world'), this.cfg.size);
    this.climate = new Climate(this.climateRng, this.cfg.yearDays);
    this.world.updateFields(0, this.climate);
    this.world.reclassify(this.climate);
    this.plants = new Plants(this.world);
    this.ledger.initial = this.plants.initialise(0.7);
    this.stats.record(0, this.world, this.plants, this.climate.longTermTempShift(), this.climate.longTermRainShift());
  }

  step(ticks = 1): void {
    for (let i = 0; i < ticks; i++) this.stepOnce();
  }

  private stepOnce(): void {
    this.tick++;
    const t = this.tick;
    const w = this.world;
    if (t % Climate.DRIFT_INTERVAL === 0) this.climate.stepDrift();
    if (t % FIELD_INTERVAL === 0) {
      w.updateFields(t, this.climate);
      this.plants.updateCapacity();
    } else {
      w.dayNight = this.climate.dayNightOffset(t);
    }
    if (t % BIOME_INTERVAL === 0) {
      if (w.reclassify(this.climate) > 0) {
        this.biomeVersion++;
        this.plants.updateCapacity();
      }
    }
    this.plants.step(t, this.ledger);
    if (t % SAMPLE_INTERVAL === 0) {
      this.stats.record(t, w, this.plants, this.climate.longTermTempShift(), this.climate.longTermRainShift());
    }
  }

  calendar(): Calendar {
    return calendar(this.tick, this.cfg.yearDays);
  }

  /** Total energy currently held in the world (plants only until milestone b). */
  energyStock(): number {
    return this.plants.total();
  }

  /** Difference between the actual stock and what the ledger says it should be. Should be ~0. */
  ledgerError(): number {
    return this.energyStock() - this.ledger.expectedStock();
  }

  hash(): string {
    const h = new StateHasher();
    h.number(this.tick);
    h.array(this.rng.getState()).array(this.climateRng.getState());
    h.array(this.climate.serializeState());
    h.array(this.world.elevation).array(this.world.seasonTemp).array(this.world.moisture).array(this.world.biome);
    h.array(this.plants.biomass).array(this.plants.capacity);
    h.array(this.ledger.values());
    return h.hex();
  }
}
