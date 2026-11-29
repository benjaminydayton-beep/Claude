import { Rng } from './core/rng';
import { StateHasher } from './core/hash';
import { EnergyLedger } from './core/ledger';
import { DAY_TICKS, DEFAULT_YEAR_DAYS, calendar, type Calendar } from './core/clock';
import { World } from './world/World';
import { Climate } from './world/climate';
import { WaterMap } from './world/water';
import { BIOMES } from './world/biomes';
import { Plants } from './ecology/plants';
import { Population } from './creatures/population';
import { ACTION_COUNT, ACTION_LABELS } from './creatures/store';
import { currentMass, maxReserve, upkeep, adultMass, isMature } from './creatures/physiology';
import { TRAITS, TRAIT_COUNT, GENE_NAMES, GENE_COUNT, T } from './traits/traits';
import { StatsHistory, SAMPLE_INTERVAL } from './stats/stats';
import { RENDER_STRIDE, type CreatureReport } from './protocol';
export { RENDER_STRIDE };

export interface SimConfig {
  seed: number;
  /** World size in cells per side (default 128 → 256 m). */
  size?: number;
  yearDays?: number;
  /** Founding plant-eaters placed at world creation (default 400, in groups of 40). */
  founders?: number;
}

/** Ticks between recomputing cell temperature/moisture and plant capacity. */
export const FIELD_INTERVAL = 20;
/** Ticks between biome reclassification. */
export const BIOME_INTERVAL = 200;
const FOUNDER_GROUP = 40;

/**
 * The simulation. Pure TypeScript: no DOM, no Three.js, no wall-clock time, no Math.random.
 * Same config + same sequence of step() calls = identical state (checked by hash()).
 */
export class Simulation {
  readonly cfg: Required<SimConfig>;
  tick = 0;
  readonly world: World;
  readonly climate: Climate;
  readonly water: WaterMap;
  readonly plants: Plants;
  readonly population: Population;
  readonly ledger = new EnergyLedger();
  readonly stats = new StatsHistory();
  private rng: Rng;
  private climateRng: Rng;
  private behaviorRng: Rng;
  private geneticsRng: Rng;
  private spawnRng: Rng;
  /** Increments whenever any cell changes biome, so the renderer knows to refresh. */
  biomeVersion = 0;

  constructor(cfg: SimConfig) {
    this.cfg = { seed: cfg.seed >>> 0, size: cfg.size ?? 128, yearDays: cfg.yearDays ?? DEFAULT_YEAR_DAYS, founders: cfg.founders ?? 400 };
    this.rng = new Rng(this.cfg.seed);
    this.climateRng = this.rng.fork('climate');
    this.behaviorRng = this.rng.fork('behavior');
    this.geneticsRng = this.rng.fork('genetics');
    this.spawnRng = this.rng.fork('spawn');
    this.world = new World(this.rng.fork('world'), this.cfg.size);
    this.climate = new Climate(this.climateRng, this.cfg.yearDays);
    this.world.updateFields(0, this.climate);
    this.world.reclassify(this.climate);
    this.water = new WaterMap(this.world);
    this.plants = new Plants(this.world);
    this.population = new Population(this.world, this.water, this.plants, this.behaviorRng, this.geneticsRng);
    this.ledger.initial = this.plants.initialise(0.7);
    this.ledger.initial += this.placeFounders(this.cfg.founders);
    this.recordStats();
  }

  /** Scatter founder groups over good land (plenty of plant food). Returns the energy created. */
  private placeFounders(total: number): number {
    const w = this.world;
    const good: number[] = [];
    for (let c = 0; c < w.cells; c++) {
      const b = BIOMES[w.biome[c]];
      if (!b.water && !b.barrier && this.plants.capacity[c] > 15) good.push(c);
    }
    let energy = 0;
    let left = total;
    while (left > 0 && good.length > 0) {
      const c = good[this.spawnRng.int(good.length)];
      const n = Math.min(FOUNDER_GROUP, left);
      energy += this.population.spawnFounders(((c % w.size) + 0.5) * w.cellSize, (Math.floor(c / w.size) + 0.5) * w.cellSize, n, this.spawnRng, this.tick);
      left -= n;
    }
    return energy;
  }

  /** Spawn a founder group (base template) at a point. Booked as player-added energy. */
  spawn(x: number, y: number, count: number): void {
    this.ledger.playerAdded += this.population.spawnFounders(x, y, count, this.spawnRng, this.tick);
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
        this.water.update();
      }
    }
    this.plants.step(t, this.ledger);
    this.population.step(t, this.ledger);
    if (t % SAMPLE_INTERVAL === 0) this.recordStats();
  }

  private recordStats(): void {
    this.stats.record(this.tick, this.world, this.plants, this.population, this.climate.longTermTempShift(), this.climate.longTermRainShift());
  }

  calendar(): Calendar {
    return calendar(this.tick, this.cfg.yearDays);
  }

  /** Total energy currently held in the world: plants + living creatures. */
  energyStock(): number {
    return this.plants.total() + this.population.energyStock();
  }

  /** Difference between the actual stock and what the ledger says it should be. Should be ~0. */
  ledgerError(): number {
    return this.energyStock() - this.ledger.expectedStock();
  }

  /**
   * Fill the render buffer: per creature [id, x, y, heading, mass, speedTrait, colourRGB, flags].
   * flags = action + 8 × (moving ? 1 : 0) + 16 × swimming (0..15 scaled).
   * Returns the number of creatures written.
   */
  renderBuffer(out: Float32Array): number {
    const s = this.population.store;
    let n = 0;
    for (let i = 0; i < s.end && (n + 1) * RENDER_STRIDE <= out.length; i++) {
      if (!s.alive[i]) continue;
      const o = n * RENDER_STRIDE;
      out[o] = s.id[i];
      out[o + 1] = s.x[i];
      out[o + 2] = s.y[i];
      out[o + 3] = s.heading[i];
      out[o + 4] = currentMass(s, i);
      out[o + 5] = s.trait(i, T.speed);
      out[o + 6] = hslToPacked(s.trait(i, T.hue), s.trait(i, T.saturation), s.trait(i, T.lightness));
      out[o + 7] = s.action[i] + (s.moving[i] > 0.05 ? 8 : 0) + 16 * Math.round(s.trait(i, T.swimming) * 15);
      n++;
    }
    return n;
  }

  /** Everything the inspector shows about one creature, or null if it is no longer alive. */
  inspect(id: number): CreatureReport | null {
    const s = this.population.store;
    const i = s.slotOf(id);
    if (i < 0) return null;
    const up = new Float32Array(TRAIT_COUNT);
    upkeep(s, i, up);
    const traits = TRAITS.map((t, k) => ({ key: t.key, label: t.label, unit: t.unit, value: s.traits[i * TRAIT_COUNT + k], digits: t.digits, upkeep: up[k], tradeoff: t.tradeoff, min: t.min, max: t.max }));
    const genes = GENE_NAMES.map((name, g) => ({ name, a: s.genome[(i * GENE_COUNT + g) * 2], b: s.genome[(i * GENE_COUNT + g) * 2 + 1] }));
    const scores = Array.from({ length: ACTION_COUNT }, (_, a) => ({ label: ACTION_LABELS[a], score: s.scores[i * ACTION_COUNT + a] }));
    const w = this.world;
    const cell = w.cellIndex(s.x[i], s.y[i]);
    return {
      id,
      generation: s.generation[i],
      parents: [s.parentA[i], s.parentB[i]],
      children: s.children[i],
      ageDays: s.age[i] / DAY_TICKS,
      lifespanDays: s.trait(i, T.lifespan),
      action: ACTION_LABELS[s.action[i]],
      scores,
      energy: s.energy[i],
      maxEnergy: maxReserve(s, i),
      bodyMass: currentMass(s, i),
      adultMass: adultMass(s, i),
      grownUp: isMature(s, i),
      hydration: s.hydration[i],
      health: s.health[i],
      matingCooldownDays: s.matingCooldown[i] / DAY_TICKS,
      movementCost: s.moveCost[i],
      traits,
      genes,
      x: s.x[i],
      y: s.y[i],
      biome: BIOMES[w.biome[cell]].name,
      temperature: w.temperature(cell),
    };
  }

  hash(): string {
    const h = new StateHasher();
    h.number(this.tick);
    h.array(this.rng.getState()).array(this.climateRng.getState()).array(this.behaviorRng.getState()).array(this.geneticsRng.getState()).array(this.spawnRng.getState());
    h.array(this.climate.serializeState());
    h.array(this.world.elevation).array(this.world.seasonTemp).array(this.world.moisture).array(this.world.biome);
    h.array(this.plants.biomass).array(this.plants.capacity);
    for (const a of this.population.store.arrays()) h.array(a);
    h.array(this.ledger.values());
    return h.hex();
  }
}

/** HSL (hue degrees, saturation 0..1, lightness 0..1) → 0xRRGGBB as a number. */
export function hslToPacked(h: number, sat: number, l: number): number {
  const c = (1 - Math.abs(2 * l - 1)) * sat;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  const to255 = (v: number): number => Math.max(0, Math.min(255, Math.round((v + m) * 255)));
  return (to255(r) << 16) | (to255(g) << 8) | to255(b);
}
