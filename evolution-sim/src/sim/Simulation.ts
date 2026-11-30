import { Rng } from './core/rng';
import { StateHasher } from './core/hash';
import { EnergyLedger } from './core/ledger';
import { DAY_TICKS, DT, DEFAULT_YEAR_DAYS, type Calendar } from './core/clock';
import { World } from './world/World';
import { Climate } from './world/climate';
import { WorldEvents, EVENT_SHAPES, envelope, eventDurationTicks } from './world/events';
import { applyCommand } from './tools/tools';
import type { Command, CommandResult } from './tools/commands';
import { WaterMap } from './world/water';
import { BIOMES } from './world/biomes';
import { Plants } from './ecology/plants';
import { Corpses } from './ecology/corpses';
import { templateFor } from './genetics/genetics';
import { Population } from './creatures/population';
import { ACTION_COUNT, ACTION_LABELS } from './creatures/store';
import { currentMass, maxReserve, upkeep, adultMass, isMature } from './creatures/physiology';
import { TRAITS, TRAIT_COUNT, GENE_NAMES, GENE_COUNT, T } from './traits/traits';
import { StatsHistory, SAMPLE_INTERVAL } from './stats/stats';
import { SpeciesTracker, CHECK_INTERVAL } from './species/species';
import { feltTemperature, thermalStress } from './creatures/physiology';
import { sunFactor, hiddenness } from './behavior/behavior';
import { RENDER_STRIDE, RB, type CreatureReport, type SpeciesSummary, type LogEntrySummary, type HistogramMessage } from './protocol';
export { RENDER_STRIDE };

export interface SimConfig {
  seed: number;
  /** World size in cells per side (default 128 → 256 m). */
  size?: number;
  yearDays?: number;
  /** Founding plant-eaters placed at world creation (default 400, in groups of 40). */
  founders?: number;
  /**
   * Founding meat-eaters (default 20, in groups of 4 next to plant-eater herds). They come from a
   * simple meat-eater template and evolve freely from there. They arrive on PREDATOR_ARRIVAL_DAY,
   * after the plant-eaters' unsettled first days (arriving on day 0 they starved in 2–4 of 5 worlds).
   * (Owner's decision, 2026-11-29: carnivory did not evolve from plant-eaters alone in practical time.)
   */
  predatorFounders?: number;
  /** Optional trait values for the world's founders (tests and experiments); default = base template. */
  founderTraits?: Partial<Record<string, number>>;
  /**
   * Optional: reshape the generated world before anything else happens (used by tests to build
   * controlled worlds, e.g. a cold half and a hot half). Edits terrain and base climate only.
   */
  editWorld?: (world: World) => void;
}

/** Ticks between recomputing cell temperature/moisture and plant capacity. */
export const FIELD_INTERVAL = 20;
/** Ticks between biome reclassification. */
export const BIOME_INTERVAL = 200;
const FOUNDER_GROUP = 40;
const PREDATOR_GROUP = 4;
/** Day on which the world's founding meat-eaters arrive. */
export const PREDATOR_ARRIVAL_DAY = 8;
/** The simple meat-eater template for founding predators (all other traits = base template). */
export const PREDATOR_TEMPLATE = { diet: 0.85, aggression: 0.5, size: 1.4, speed: 1.15, care: 0.7 };

/**
 * The simulation. Pure TypeScript: no DOM, no Three.js, no wall-clock time, no Math.random.
 * Same config + same sequence of step() calls = identical state (checked by hash()).
 */
export class Simulation {
  readonly cfg: Required<Omit<SimConfig, 'editWorld' | 'founderTraits'>>;
  private founderTemplate?: Float32Array;
  tick = 0;
  readonly world: World;
  readonly climate: Climate;
  readonly water: WaterMap;
  readonly plants: Plants;
  readonly corpses: Corpses;
  readonly population: Population;
  readonly ledger = new EnergyLedger();
  readonly stats = new StatsHistory();
  readonly species: SpeciesTracker;
  /** Timed world events the player started (ice age, drought, ...). */
  readonly events = new WorldEvents();
  /** Random numbers for player tools (where newcomers stand, who a meteor kills, ...). */
  readonly toolsRng: Rng;
  private rng: Rng;
  private climateRng: Rng;
  private behaviorRng: Rng;
  private geneticsRng: Rng;
  private spawnRng: Rng;
  private mortalityRng: Rng;
  /** True while event effects are applied (so they are reset once the last event ends). */
  private eventsLive = false;
  /** Increments whenever any cell changes biome, so the renderer knows to refresh. */
  biomeVersion = 0;

  constructor(cfg: SimConfig) {
    this.cfg = { seed: cfg.seed >>> 0, size: cfg.size ?? 128, yearDays: cfg.yearDays ?? DEFAULT_YEAR_DAYS, founders: cfg.founders ?? 400, predatorFounders: cfg.predatorFounders ?? (cfg.founders === 0 ? 0 : 20) };
    this.founderTemplate = cfg.founderTraits ? templateFor(cfg.founderTraits) : undefined;
    this.rng = new Rng(this.cfg.seed);
    this.climateRng = this.rng.fork('climate');
    this.behaviorRng = this.rng.fork('behavior');
    this.geneticsRng = this.rng.fork('genetics');
    this.spawnRng = this.rng.fork('spawn');
    this.mortalityRng = this.rng.fork('mortality');
    this.toolsRng = this.rng.fork('tools');
    this.species = new SpeciesTracker(this.rng.fork('species'));
    this.world = new World(this.rng.fork('world'), this.cfg.size);
    cfg.editWorld?.(this.world);
    this.climate = new Climate(this.climateRng, this.cfg.yearDays);
    this.world.updateFields(0, this.climate);
    this.world.reclassify(this.climate);
    this.water = new WaterMap(this.world);
    this.plants = new Plants(this.world);
    this.corpses = new Corpses(this.world);
    this.population = new Population(this.world, this.water, this.plants, this.corpses, this.behaviorRng, this.geneticsRng, this.mortalityRng);
    this.ledger.initial = this.plants.initialise(0.7);
    this.ledger.initial += this.placeFounders(this.cfg.founders);
    this.species.update(this.population.store, this.world, 0);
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
    // every founder group comes from the same simple base template: one species
    const root = total > 0 && good.length > 0 ? this.species.newRoot(this.tick, w.extent / 2, w.extent / 2) : 0;
    while (left > 0 && good.length > 0) {
      const c = good[this.spawnRng.int(good.length)];
      const n = Math.min(FOUNDER_GROUP, left);
      energy += this.population.spawnFounders(((c % w.size) + 0.5) * w.cellSize, (Math.floor(c / w.size) + 0.5) * w.cellSize, n, this.spawnRng, this.tick, root, this.founderTemplate);
      left -= n;
    }
    return energy;
  }

  /** The world's founding meat-eaters arrive, in small groups next to plant-eater herds. */
  private predatorsArrive(): void {
    const s = this.population.store;
    const herds: number[] = [];
    for (let i = 0; i < s.end; i++) if (s.alive[i]) herds.push(i);
    if (herds.length === 0) return;
    const template = templateFor(PREDATOR_TEMPLATE);
    let left = this.cfg.predatorFounders;
    let id = 0;
    while (left > 0) {
      const near = herds[this.spawnRng.int(herds.length)];
      const x = s.x[near];
      const y = s.y[near];
      if (!id) id = this.species.newRoot(this.tick, x, y, 'A small group of meat-eaters has arrived:');
      const n = Math.min(PREDATOR_GROUP, left);
      this.ledger.playerAdded += this.population.spawnFounders(x, y, n, this.spawnRng, this.tick, id, template, undefined, true);
      left -= n;
    }
  }

  /**
   * Spawn a founder group (base template) at a point. By default it is a new lineage with its own
   * species record; pass `speciesId` to add the group to an existing species instead (tests use
   * this to start two separated populations as one species). `traits` optionally sets founder trait
   * values through a gene template (e.g. { diet: 0.9 } for a group of meat-eaters).
   * Booked as player-added energy.
   * Returns the species id.
   */
  spawn(x: number, y: number, count: number, speciesId?: number, traits?: Partial<Record<string, number>>): number {
    const id = speciesId ?? this.species.newRoot(this.tick, x, y);
    const template = traits ? templateFor(traits) : undefined;
    this.ledger.playerAdded += this.population.spawnFounders(x, y, count, this.spawnRng, this.tick, id, template);
    return id;
  }

  step(ticks = 1): void {
    for (let i = 0; i < ticks; i++) this.stepOnce();
  }

  private stepOnce(): void {
    this.tick++;
    const t = this.tick;
    if (t === PREDATOR_ARRIVAL_DAY * DAY_TICKS && this.cfg.predatorFounders > 0) this.predatorsArrive();
    const w = this.world;
    if (t % Climate.DRIFT_INTERVAL === 0) this.climate.stepDrift();
    if (t % FIELD_INTERVAL === 0) {
      if (this.events.active.length || this.eventsLive) this.refreshEventEffects();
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
    this.corpses.step(this.ledger, this.plants);
    this.population.step(t, this.ledger);
    if (t % CHECK_INTERVAL === 0) this.species.update(this.population.store, w, t);
    if (t % SAMPLE_INTERVAL === 0) this.recordStats();
  }

  /**
   * Apply a player command now (between ticks). Returns what happened in plain English.
   * Use Session.run() in the game: it also keeps undo snapshots and the command log.
   */
  apply(cmd: Command, announce = true): CommandResult {
    const result = applyCommand(this, cmd);
    if (result.ok && announce) {
      const half = this.world.extent / 2;
      const x = 'x' in cmd && cmd.x !== undefined ? cmd.x : half;
      const y = 'y' in cmd && cmd.y !== undefined ? cmd.y : half;
      this.species.push({ tick: this.tick, kind: 'player', text: result.message, speciesId: 0, x, y });
    }
    return result;
  }

  /** Recompute the combined effect of active world events (and drop finished ones). */
  refreshEventEffects(): void {
    this.events.prune(this.tick);
    const fx = this.events.effects(this.tick);
    this.climate.eventLongTemp = fx.longTemp;
    this.climate.eventShortTemp = fx.shortTemp;
    this.climate.eventMoisture = fx.moisture;
    this.plants.growthFactor = fx.growth;
    this.plants.capacityFactor = fx.capacity;
    this.eventsLive = this.events.active.length > 0;
  }

  /** Active world events with how far along they are, for the UI. */
  activeEvents(): { kind: string; label: string; describe: string; strength: number; daysLeft: number }[] {
    return this.events.active.map((e) => ({
      kind: e.kind,
      label: EVENT_SHAPES[e.kind].label,
      describe: EVENT_SHAPES[e.kind].describe,
      strength: envelope(e.kind, this.tick - e.startTick),
      daysLeft: (eventDurationTicks(e.kind) - (this.tick - e.startTick)) / DAY_TICKS,
    }));
  }

  /** After the terrain was edited: rebuild everything that depends on it. */
  terrainEdited(): void {
    this.world.terrainChanged();
    this.climateEdited();
  }

  /** After the climate (or a cell's local climate) changed: refresh fields, biomes, water and plants now. */
  climateEdited(): void {
    const w = this.world;
    w.updateFields(this.tick, this.climate);
    w.reclassify(this.climate);
    this.biomeVersion++;
    this.water.update();
    this.plants.updateCapacity();
  }

  private recordStats(): void {
    this.stats.record(this.tick, this.world, this.plants, this.population, this.climate.longTermTempShift(), this.climate.longTermRainShift(), this.species.living().length);
  }

  calendar(): Calendar {
    return this.climate.calendar(this.tick);
  }

  /** Total energy currently held in the world: plants + living creatures + corpses. */
  energyStock(): number {
    return this.plants.total() + this.population.energyStock() + this.corpses.total();
  }

  /** Difference between the actual stock and what the ledger says it should be. Should be ~0. */
  ledgerError(): number {
    return this.energyStock() - this.ledger.expectedStock();
  }

  /**
   * Fill the render buffer (layout: RENDER_STRIDE and RB in protocol.ts).
   * Returns the number of creatures written.
   */
  renderBuffer(out: Float32Array): number {
    const s = this.population.store;
    let n = 0;
    for (let i = 0; i < s.end && (n + 1) * RENDER_STRIDE <= out.length; i++) {
      if (!s.alive[i]) continue;
      const o = n * RENDER_STRIDE;
      const tb = i * TRAIT_COUNT;
      out[o + RB.id] = s.id[i];
      out[o + RB.x] = s.x[i];
      out[o + RB.y] = s.y[i];
      out[o + RB.heading] = s.heading[i];
      out[o + RB.mass] = currentMass(s, i);
      out[o + RB.speed] = s.traits[tb + T.speed];
      out[o + RB.color] = hslToPacked(s.traits[tb + T.hue], s.traits[tb + T.saturation], s.traits[tb + T.lightness]);
      out[o + RB.flags] = s.action[i] + (s.moving[i] > 0.05 ? 8 : 0) + (s.infected[i] > 0 ? 16 : 0);
      out[o + RB.species] = s.species[i];
      out[o + RB.diet] = s.traits[tb + T.diet];
      out[o + RB.defense] = s.traits[tb + T.defense];
      out[o + RB.insulation] = s.traits[tb + T.insulation];
      out[o + RB.sensory] = s.traits[tb + T.sensory];
      out[o + RB.swimming] = s.traits[tb + T.swimming];
      out[o + RB.adultMass] = s.traits[tb + T.size];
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
    const felt = feltTemperature(s, i, w.temperature(cell), sunFactor(w));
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
      feltTemperature: felt,
      comfortLow: s.trait(i, T.thermalOpt) - s.trait(i, T.thermalBreadth),
      comfortHigh: s.trait(i, T.thermalOpt) + s.trait(i, T.thermalBreadth),
      stress: thermalStress(s, i, felt),
      stressCost: s.stressCost[i],
      effPlant: s.effPlant[i],
      effMeat: s.effMeat[i],
      fear: s.fear[i],
      illSeconds: s.infected[i] * DT,
      immuneDays: s.immune[i] / DAY_TICKS,
      hidden: hiddenness(s, w, i),
      speciesId: s.species[i],
      speciesName: this.species.get(s.species[i])?.name ?? 'unknown',
    };
  }

  /** Corpse positions and energy for the renderer: [x, y, energy] triples. */
  corpseBuffer(): Float32Array {
    const c = this.corpses;
    const out = new Float32Array(c.count * 3);
    let n = 0;
    for (let i = 0; i < c.end && n < c.count; i++) {
      if (!c.alive[i]) continue;
      out[n * 3] = c.x[i];
      out[n * 3 + 1] = c.y[i];
      out[n * 3 + 2] = c.energy[i];
      n++;
    }
    return out;
  }

  /** Creatures whose diet is mostly meat. */
  meatEaterCount(): number {
    const s = this.population.store;
    let n = 0;
    for (let i = 0; i < s.end; i++) if (s.alive[i] && s.trait(i, T.diet) > 0.5) n++;
    return n;
  }

  /** Species list for the UI (living first, then extinct, newest first within each). */
  speciesSummary(): SpeciesSummary[] {
    const recs = this.species.records;
    const out = recs.map((r) => ({
      id: r.id,
      name: r.name,
      parentId: r.parentId,
      parentName: r.parentId ? (this.species.get(r.parentId)?.name ?? null) : null,
      foundedTick: r.foundedTick,
      extinctTick: r.extinctTick,
      population: r.population,
      peakPopulation: r.peakPopulation,
      color: r.color,
      homeBiome: BIOMES[r.homeBiome].name,
      traitMeans: Array.from(r.traitMeans),
      x: r.x,
      y: r.y,
      history: downsampleHistory(r.history, 150),
      deaths: this.population.speciesDeaths.get(r.id)?.slice() ?? [],
      origin: r.origin ?? 'world',
      biomes: r.established.reduce((a, b) => a + b, 0),
    }));
    return out.sort((a, b) => (a.extinctTick === null) === (b.extinctTick === null) ? b.population - a.population : a.extinctTick === null ? -1 : 1);
  }

  /**
   * Distribution of one trait across a species (speciesId 0 = all creatures), in `bins` equal bins
   * spanning the values present, plus the all-creature distribution on the same bins.
   */
  traitHistogram(speciesId: number, traitKey: string, bins = 24): Omit<HistogramMessage, 't'> {
    const t = TRAITS.findIndex((d) => d.key === traitKey);
    if (t < 0) throw new Error(`unknown trait ${traitKey}`);
    const def = TRAITS[t];
    const s = this.population.store;
    // bins span the values actually present (all creatures), padded a little, within the trait's range
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < s.end; i++) {
      if (!s.alive[i]) continue;
      const v = s.traits[i * TRAIT_COUNT + t];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (!Number.isFinite(lo)) {
      lo = def.min;
      hi = def.max;
    }
    const pad = Math.max((hi - lo) * 0.08, (def.max - def.min) * 0.01);
    const min = Math.max(def.min, lo - pad);
    const max = Math.min(def.max, hi + pad);
    const counts = new Array(bins).fill(0);
    const allCounts = new Array(bins).fill(0);
    let sum = 0;
    let allSum = 0;
    let n = 0;
    let all = 0;
    for (let i = 0; i < s.end; i++) {
      if (!s.alive[i]) continue;
      const v = s.traits[i * TRAIT_COUNT + t];
      const b = Math.min(bins - 1, Math.max(0, Math.floor(((v - min) / Math.max(1e-9, max - min)) * bins)));
      allCounts[b]++;
      allSum += v;
      all++;
      if (speciesId === 0 || s.species[i] === speciesId) {
        counts[b]++;
        sum += v;
        n++;
      }
    }
    return { speciesId, trait: traitKey, min, max, counts, allCounts, mean: n ? sum / n : 0, allMean: all ? allSum / all : 0, n };
  }

  /** Creatures per world cell, and the species of one creature per occupied cell. */
  occupancy(): { density: Uint16Array; cellSpecies: Int32Array } {
    const w = this.world;
    const s = this.population.store;
    const density = new Uint16Array(w.cells);
    const cellSpecies = new Int32Array(w.cells);
    for (let i = 0; i < s.end; i++) {
      if (!s.alive[i]) continue;
      const c = w.cellIndex(s.x[i], s.y[i]);
      if (density[c] < 65535) density[c]++;
      cellSpecies[c] = s.species[i];
    }
    return { density, cellSpecies };
  }

  /** Recent notable events, newest last. */
  eventLog(limit = 200): LogEntrySummary[] {
    return this.species.log.slice(-limit);
  }

  hash(): string {
    const h = new StateHasher();
    h.number(this.tick);
    h.array(this.rng.getState()).array(this.climateRng.getState()).array(this.behaviorRng.getState()).array(this.geneticsRng.getState()).array(this.spawnRng.getState()).array(this.mortalityRng.getState());
    h.array(this.climate.serializeState());
    h.array(this.toolsRng.getState());
    h.array(this.events.serializeState()).number(this.plants.growthFactor).number(this.plants.capacityFactor);
    h.array(this.world.elevation).array(this.world.seasonTemp).array(this.world.moisture).array(this.world.biome);
    h.array(this.world.lake).array(this.world.baseTemp).array(this.world.tempOffset).array(this.world.moistOffset);
    h.array(this.plants.biomass).array(this.plants.capacity).array(this.plants.soil);
    h.array(this.corpses.energy).array(this.corpses.x).array(this.corpses.y).array(this.corpses.age).array(this.corpses.fromKill);
    for (const a of this.population.store.arrays()) h.array(a);
    h.number(this.species.records.length).number(this.species.log.length);
    for (const r of this.species.records) h.number(r.population).array(r.centroid);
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


/** Reduce a population history to at most `max` points, flattened [tick, pop, ...]. */
function downsampleHistory(h: { tick: number; pop: number }[], max: number): number[] {
  const step = Math.max(1, Math.ceil(h.length / max));
  const out: number[] = [];
  for (let i = 0; i < h.length; i += step) out.push(h[i].tick, h[i].pop);
  const last = h[h.length - 1];
  if (last && out[out.length - 2] !== last.tick) out.push(last.tick, last.pop);
  return out;
}
