import type { Rng } from '../core/rng';
import { DT as DT_, DAY_TICKS as DAY_TICKS_ } from '../core/clock';
import type { EnergyLedger } from '../core/ledger';
import { T, TRAIT_COUNT as TC } from '../traits/traits';
import { makeChild, makeFounder, express } from '../genetics/genetics';
import { GENE_COUNT } from '../traits/traits';
import { Action, DeathCause, CreatureStore } from './store';
import * as P from './physiology';
import {
  adultMass, maxReserve, terrainCost, refreshBody, feltTemperature, thermalStress, currentMass,
} from './physiology';
import { geneticDistance } from '../genetics/genetics';
import { mutuallyAcceptable } from './mating';

// imported constants copied to locals: this loop runs for every creature every tick
const DT = DT_;
const DAY_TICKS = DAY_TICKS_;
const { ENERGY_PER_KG, PLANT_WATER, THIRST_RATE, DEHYDRATION_DAMAGE, DROWNING_DAMAGE, SALT_DRINK_SWIM, STRESS_COST, STRESS_DAMAGE_START, STRESS_DAMAGE_RATE, MEAT_BITE } = P;
const TRAIT_COUNT = TC;
const METAB = T.metabolism;
const SWIM = T.swimming;
const LIFESPAN = T.lifespan;
const DEFENSE = T.defense;
/** Ticks between attacks by the same attacker. */
const ATTACK_COOLDOWN = 20;
/** Energy an attack costs the attacker, eu. */
const ATTACK_COST = 0.5;
/** Herd dilution: other members of the prey's species within this many metres share the risk. */
const DILUTION_RADIUS = 4;
const NEAR_PREY = new Int32Array(128);
/** Hunters of the same species within this many metres interfere with each other's attacks. */
const INTERFERENCE_RADIUS = 6;
import { decide, move, isWilling, sunFactor, attackOdds, DECIDE_EVERY, ATTACK_MEMORY_TICKS, type BehaviorContext } from '../behavior/behavior';
import type { Corpses } from '../ecology/corpses';
import { DEATH_CAUSES } from './store';
import { SpatialHash } from '../spatial/hash';
import { BIOMES } from '../world/biomes';
import type { World } from '../world/World';
import type { WaterMap } from '../world/water';
import type { Plants } from '../ecology/plants';

/** Health lost per second while starving (energy reserve empty). */
const STARVATION_DAMAGE = 1 / 15;
const HEAL_RATE = 0.02;
/** Juvenile growth: fraction of adult body energy built per second at metabolism 1. */
const GROWTH_RATE = 0.025;
/** Hydration restored per second while drinking. */
const DRINK_RATE = 0.5;
/**
 * Ageing: the chance of dying of old age rises steeply with age (a Weibull hazard of shape 4, written
 * out as age³ below, with
 * the lifespan gene as its scale). Most die between about 60 % and 120 % of their lifespan, so
 * generations overlap instead of dying all at once.
 */
const AGEING_SHAPE = 4;

/**
 * Plague (started by the player). An infected creature loses health for the length of its illness and
 * cannot heal meanwhile; a creature that was already weak may die. Each check (every DECIDE_EVERY
 * ticks) every healthy creature within PLAGUE_CONTACT metres of a sick one may catch it, so the
 * disease spreads fastest where animals crowd together. Survivors are immune for a few days. It
 * depends on contact only, never on any particular trait: what it selects for is up to evolution
 * (for example, less crowding).
 */
export const PLAGUE_CONTACT = 1.6;
export const PLAGUE_TRANSMIT = 0.05;
/** Health lost per second while ill. */
export const PLAGUE_DAMAGE = 0.025;
/** Illness lasts between these many ticks (25–45 s). */
export const PLAGUE_MIN_TICKS = 500;
export const PLAGUE_MAX_TICKS = 900;
export const PLAGUE_IMMUNITY_TICKS = 4 * DAY_TICKS;
const NEAR_SICK = new Int32Array(64);
/**
 * Parental care: a parent within PROVISION_RANGE metres passes food to its own young (until they are
 * grown) at up to care × PROVISION_RATE eu/s, keeping at least PARENT_KEEP of its own reserve.
 * PROVISION_EFF of it reaches the young; the rest is lost (booked as digestion loss).
 */
const PROVISION_RANGE = 3;
const PROVISION_RATE = 0.6;
const PARENT_KEEP = 0.4;
const PROVISION_EFF = 0.9;
const CARE = T.care;

interface PendingBirth {
  a: number;
  b: number;
  energy: number;
}

/**
 * Hybrid viability. Parents closer than COMPATIBLE_DISTANCE always have viable young; beyond it the
 * chance falls in a straight line to 0 at ISOLATION_DISTANCE (they can no longer interbreed).
 * Distances are in units where two unrelated founders are about 1.4 apart.
 */
export const COMPATIBLE_DISTANCE = 1.9;
export const ISOLATION_DISTANCE = 2.6;

export function hybridViability(d: number): number {
  if (d <= COMPATIBLE_DISTANCE) return 1;
  if (d >= ISOLATION_DISTANCE) return 0;
  return 1 - (d - COMPATIBLE_DISTANCE) / (ISOLATION_DISTANCE - COMPATIBLE_DISTANCE);
}

export interface PopulationCounters {
  births: number;
  deaths: number[];
  mutations: number;
  /** Young that were not viable because their parents were too genetically different. */
  inviable: number;
  attacks: number;
  successfulAttacks: number;
  /** Meat energy absorbed from animals that predators killed, and from other carcasses (eu). */
  meatFromKills: number;
  meatFromCarrion: number;
}

/**
 * Runs every creature each tick: decisions, movement, eating, drinking, mating, body upkeep,
 * growth, ageing, births and deaths. All energy changes go through the ledger.
 */
export class Population {
  readonly store = new CreatureStore();
  readonly hash: SpatialHash;
  readonly counters: PopulationCounters = { births: 0, deaths: new Array(DEATH_CAUSES).fill(0), mutations: 0, inviable: 0, attacks: 0, successfulAttacks: 0, meatFromKills: 0, meatFromCarrion: 0 };
  private ctx: BehaviorContext;
  private geneticsRng: Rng;
  private mortalityRng: Rng;
  private births: PendingBirth[] = [];
  private lostToInviable = 0;
  private dead: number[] = [];

  private corpses: Corpses;
  /** Random numbers for catching the plague (its own stream, so it only draws while a plague runs). */
  private diseaseRng: Rng;
  /** Creatures currently ill with plague. */
  sick = 0;
  /** Deaths per species, by cause (see DEATH_LABELS): shown in the species details. */
  readonly speciesDeaths = new Map<number, number[]>();

  constructor(world: World, water: WaterMap, plants: Plants, corpses: Corpses, behaviorRng: Rng, geneticsRng: Rng, mortalityRng: Rng) {
    this.hash = new SpatialHash(world.extent, 8);
    this.geneticsRng = geneticsRng;
    this.mortalityRng = mortalityRng;
    this.diseaseRng = mortalityRng.fork('disease');
    this.corpses = corpses;
    this.ctx = { store: this.store, world, water, plants, corpses, hash: this.hash, rng: behaviorRng };
  }

  /** Total energy held in living creatures (reserve + body). Corpses are counted separately. */
  energyStock(): number {
    const s = this.store;
    let e = 0;
    for (let i = 0; i < s.end; i++) if (s.alive[i]) e += s.energy[i] + s.body[i];
    return e;
  }

  /**
   * Place `count` founders of the simple base template near (x, y). Returns the energy created,
   * which the caller books (initial stock at world creation, or player-added later).
   * With `copyFrom` (slots of living creatures), each newcomer instead gets an exact copy of one of
   * their genomes (the invasive-species tool). `youngAdults` gives them ages of 15–30 % of their
   * lifespan instead of a mix of all ages. `variation` scales the genetic variation among new founders
   * (player-added groups use less: the spec's "base template, low variation").
   */
  spawnFounders(x: number, y: number, count: number, rng: Rng, tick: number, species = 0, template?: Float32Array, copyFrom?: number[], youngAdults = false, variation = 1): number {
    const s = this.store;
    const w = this.ctx.world;
    let energy = 0;
    for (let i = 0; i < count; i++) {
      let px = x;
      let py = y;
      for (let tries = 0; tries < 20; tries++) {
        px = x + (rng.next() - 0.5) * 16;
        py = y + (rng.next() - 0.5) * 16;
        const c = w.cellIndex(px, py);
        if (!BIOMES[w.biome[c]].water && !BIOMES[w.biome[c]].barrier) break;
      }
      const slot = s.allocate();
      if (copyFrom && copyFrom.length > 0) {
        const src = copyFrom[i % copyFrom.length];
        s.genome.copyWithin(slot * GENE_COUNT * 2, src * GENE_COUNT * 2, (src + 1) * GENE_COUNT * 2);
        express(s, slot);
      } else makeFounder(s, slot, rng, template, variation);
      s.x[slot] = Math.min(w.extent - 1, Math.max(1, px));
      s.y[slot] = Math.min(w.extent - 1, Math.max(1, py));
      s.heading[slot] = rng.next() * Math.PI * 2;
      s.body[slot] = adultMass(s, slot) * ENERGY_PER_KG;
      s.energy[slot] = 0.6 * maxReserve(s, slot);
      s.hydration[slot] = 0.7 + 0.3 * rng.next();
      s.health[slot] = 1;
      const lifeTicks = s.trait(slot, T.lifespan) * DAY_TICKS;
      // the world's first animals have mixed ages, so they do not all die (or breed) at once;
      // groups that arrive later (placed by the player, migrating predators) are young adults,
      // otherwise many would die of old age before they could raise young
      s.age[slot] = Math.floor((youngAdults ? 0.15 + 0.15 * rng.next() : rng.next() * 0.6) * lifeTicks);
      s.birthTick[slot] = tick;
      s.matingCooldown[slot] = Math.floor(rng.next() * DAY_TICKS);
      s.action[slot] = Action.Explore;
      s.species[slot] = species;
      refreshBody(s, slot, true);
      energy += s.energy[slot] + s.body[slot];
    }
    return energy;
  }

  step(tick: number, ledger: EnergyLedger): void {
    const s = this.store;
    const ctx = this.ctx;
    const w = ctx.world;
    const plant = ctx.plants.biomass;
    this.hash.rebuild(s);
    for (let i = 0; i < s.end; i++) s.willing[i] = s.alive[i] && isWilling(s, i) ? 1 : 0;
    let metabolism = 0;
    let digestion = 0;
    let deathLoss = 0;
    let sick = 0;
    const sun = sunFactor(w);

    for (let i = 0; i < s.end; i++) {
      if (!s.alive[i]) continue;
      // ---- decide (staggered) ----
      if ((i + tick) % DECIDE_EVERY === 0) decide(ctx, i);
      // ---- move ----
      const arrived = move(ctx, i);
      const cell = w.cellIndex(s.x[i], s.y[i]);
      const act = s.action[i];
      let done = false;
      // ---- act ----
      if (act === Action.Graze) {
        const room = maxReserve(s, i) - s.energy[i];
        const edible = ctx.plants.edible(cell);
        const eff = s.effPlant[i];
        if (edible > 0.5 && room > 0 && eff > 0.01) {
          const bite = Math.min(s.biteRate[i] * DT, edible, room / eff);
          plant[cell] -= bite;
          s.energy[i] += bite * eff;
          digestion += bite * (1 - eff);
          // juicy plants also quench a little thirst
          s.hydration[i] = Math.min(1, s.hydration[i] + bite * PLANT_WATER * w.moisture[cell]);
          s.moving[i] = 0;
          s.moveCost[i] = 0;
          s.tx[i] = s.x[i];
          s.ty[i] = s.y[i];
          if (s.energy[i] >= 0.97 * maxReserve(s, i)) done = true;
        } else if (arrived) done = true;
      } else if (act === Action.Drink) {
        if (ctx.water.canDrink(cell, s.traits[i * TRAIT_COUNT + SWIM] >= SALT_DRINK_SWIM)) {
          s.hydration[i] = Math.min(1, s.hydration[i] + DRINK_RATE * DT);
          s.waterMemory[i] = cell;
          s.moving[i] = 0;
          s.moveCost[i] = 0;
          s.tx[i] = s.x[i];
          s.ty[i] = s.y[i];
          if (s.hydration[i] >= 0.98) done = true;
        } else if (arrived) done = true;
      } else if (act === Action.SeekMate) {
        const m = s.target[i];
        if (m >= 0 && s.alive[m]) {
          const dx = s.x[m] - s.x[i];
          const dy = s.y[m] - s.y[i];
          if (dx * dx + dy * dy < 2.25) {
            if (isWilling(s, i) && isWilling(s, m) && mutuallyAcceptable(s, i, m)) this.mate(i, m);
            done = true;
          }
        } else if (arrived) done = true;
      } else if (act === Action.Explore || act === Action.Flee || act === Action.Herd) {
        if (arrived) done = true;
      } else if (act === Action.Scavenge) {
        const c = s.corpse[i];
        const corpses = this.corpses;
        if (c < 0 || !corpses.alive[c] || corpses.energy[c] <= 0) done = true;
        else {
          const dx = corpses.x[c] - s.x[i];
          const dy = corpses.y[c] - s.y[i];
          if (dx * dx + dy * dy < 1.2) {
            const room = maxReserve(s, i) - s.energy[i];
            // old carrion is harder to digest than a fresh kill
            const eff = s.effMeat[i] * corpses.digestibility(c);
            const bite = corpses.take(c, Math.min(s.biteRate[i] * MEAT_BITE * DT, room / Math.max(0.01, eff)));
            s.energy[i] += bite * eff;
            digestion += bite * (1 - eff);
            if (corpses.fromKill[c]) this.counters.meatFromKills += bite * eff;
            else this.counters.meatFromCarrion += bite * eff;
            s.hydration[i] = Math.min(1, s.hydration[i] + bite * 0.003);
            s.moving[i] = 0;
            s.moveCost[i] = 0;
            if (room <= 0.5 || corpses.energy[c] <= 0.5) done = true;
          } else if (arrived) done = true;
        }
      } else if (act === Action.Hunt) {
        const m = s.target[i];
        if (m < 0 || !s.alive[m]) done = true;
        else {
          const dx = s.x[m] - s.x[i];
          const dy = s.y[m] - s.y[i];
          if (dx * dx + dy * dy < 1.5 && s.attackCooldown[i] === 0) {
            metabolism += Math.min(ATTACK_COST, s.energy[i]);
            s.energy[i] -= Math.min(ATTACK_COST, s.energy[i]);
            s.attackCooldown[i] = ATTACK_COOLDOWN;
            this.attack(i, m);
          }
        }
      }
      if (done) {
        s.boredom[i] = 0;
        decide(ctx, i);
      } else if (s.boredom[i] < 60000) s.boredom[i]++;

      // ---- body upkeep ----
      const tb = i * TRAIT_COUNT;
      const met = s.traits[tb + METAB];
      // temperature stress costs energy (and, if severe, health), and old age may strike.
      // Both are checked on the decision schedule (several times a second): they change slowly.
      const scheduled = (i + tick) % DECIDE_EVERY === 0;
      if (scheduled) {
        const st = thermalStress(s, i, feltTemperature(s, i, w.temperature(cell), sun));
        s.stress[i] = st;
        s.stressCost[i] = st > 0 ? STRESS_COST * st * Math.pow(Math.max(0.05, currentMass(s, i)), 0.75) : 0;
      }
      // ---- parental care: a caring parent close by shares food with its young until they are grown ----
      if (scheduled) {
        const k = s.carer[i];
        if (k >= 0 && s.alive[k] && s.id[k] === s.carerId[i] && !P.isMature(s, i)) {
          const care = s.traits[k * TRAIT_COUNT + CARE];
          const dx = s.x[k] - s.x[i];
          const dy = s.y[k] - s.y[i];
          if (care > 0.01 && dx * dx + dy * dy < PROVISION_RANGE * PROVISION_RANGE) {
            const spare = s.energy[k] - PARENT_KEEP * maxReserve(s, k);
            const need = 0.9 * maxReserve(s, i) - s.energy[i];
            const give = Math.min(spare, need / PROVISION_EFF, care * PROVISION_RATE * DECIDE_EVERY * DT);
            if (give > 0) {
              s.energy[k] -= give;
              s.energy[i] += give * PROVISION_EFF;
              digestion += give * (1 - PROVISION_EFF);
            }
          }
        }
      }
      const stress = s.stress[i];
      const cost = (s.upkeepRate[i] + s.moveCost[i] + s.stressCost[i]) * DT;
      metabolism += cost;
      s.energy[i] -= cost;
      let starving = false;
      if (s.energy[i] < 0) {
        // burn body tissue to cover the deficit
        s.body[i] += s.energy[i];
        s.energy[i] = 0;
        starving = true;
      }
      // ---- growth ----
      const adultBody = adultMass(s, i) * ENERGY_PER_KG;
      const maxE = maxReserve(s, i);
      if (s.body[i] < adultBody && s.energy[i] > 0.15 * maxE) {
        const g = Math.min(GROWTH_RATE * adultBody * met * DT, s.energy[i] - 0.15 * maxE, adultBody - s.body[i]);
        s.energy[i] -= g;
        s.body[i] += g;
      }
      // ---- water, health, age ----
      s.hydration[i] = Math.max(0, s.hydration[i] - THIRST_RATE * (0.7 + 0.3 * met) * DT);
      const lifeTicks = s.traits[tb + LIFESPAN] * DAY_TICKS;
      const drowning = terrainCost(w.biome[cell], s.traits[tb + SWIM]) === Infinity;
      let damage = 0;
      if (starving) damage += STARVATION_DAMAGE;
      if (s.hydration[i] <= 0) damage += DEHYDRATION_DAMAGE;
      // old age: hazard per tick = (shape / L) · (age / L)^(shape − 1), checked every DECIDE_EVERY ticks
      const ageFrac = s.age[i] / lifeTicks;
      const oldAge = scheduled && this.mortalityRng.next() < ((DECIDE_EVERY * AGEING_SHAPE) / lifeTicks) * ageFrac * ageFrac * ageFrac;
      if (drowning) damage += DROWNING_DAMAGE;
      const exposure = stress > STRESS_DAMAGE_START;
      if (exposure) damage += (stress - STRESS_DAMAGE_START) * STRESS_DAMAGE_RATE;
      const ill = s.infected[i] > 0;
      if (ill) {
        damage += PLAGUE_DAMAGE;
        sick++;
        if (scheduled) this.spread(i);
        if (--s.infected[i] === 0) s.immune[i] = PLAGUE_IMMUNITY_TICKS;
      } else if (s.immune[i] > 0) s.immune[i]--;
      if (damage > 0) s.health[i] -= damage * DT;
      else if (s.hydration[i] > 0.3 && s.energy[i] > 0.2 * maxE && ageFrac < 1) s.health[i] = Math.min(1, s.health[i] + HEAL_RATE * DT);
      s.age[i]++;
      if (s.matingCooldown[i] > 0) s.matingCooldown[i]--;
      if (s.attackCooldown[i] > 0) s.attackCooldown[i]--;
      if (s.attackedAgo[i] > 0 && s.attackedAgo[i] < 60000) s.attackedAgo[i]++;
      if (s.body[i] <= 1 || s.health[i] <= 0 || oldAge) {
        const killed = s.attackedAgo[i] > 0 && s.attackedAgo[i] < ATTACK_MEMORY_TICKS && s.health[i] <= 0;
        const cause = killed
          ? DeathCause.Killed
          : ill && s.health[i] <= 0
          ? DeathCause.Plague
          : drowning
          ? DeathCause.Drowned
          : starving || s.body[i] <= 1
            ? DeathCause.Starved
            : s.hydration[i] <= 0
              ? DeathCause.Thirst
              : exposure && s.health[i] <= 0
                ? DeathCause.Exposure
                : oldAge
                  ? DeathCause.OldAge
                  : DeathCause.Starved;
        this.counters.deaths[cause]++;
        this.recordDeath(s.species[i], cause);
        // the body becomes a corpse: food for scavengers, then soil
        const body = this.corpses.add(s.x[i], s.y[i], Math.max(0, s.energy[i]) + Math.max(0, s.body[i]), ledger, ctx.plants, killed);
        // the hunter that made the kill starts eating straight away, while the meat is fresh
        const k = s.hitBy[i];
        if (killed && body >= 0 && k >= 0 && s.alive[k] && s.action[k] === Action.Hunt && s.target[k] === i) {
          s.action[k] = Action.Scavenge;
          s.corpse[k] = body;
          s.target[k] = -1;
          s.tx[k] = s.x[i];
          s.ty[k] = s.y[i];
        }
        s.energy[i] = 0;
        s.body[i] = 0;
        s.alive[i] = 0;
        // the slot is freed after births, so a newborn never overwrites a parent it is copying
        this.dead.push(i);
      }
    }
    this.sick = sick;
    ledger.metabolism += metabolism;
    ledger.digestionLoss += digestion;
    ledger.deathLoss += deathLoss;
    this.applyBirths(tick, ledger);
    for (const d of this.dead) this.store.release(d);
    this.dead.length = 0;
  }

  private recordDeath(species: number, cause: number): void {
    let d = this.speciesDeaths.get(species);
    if (!d) this.speciesDeaths.set(species, (d = new Array(DEATH_CAUSES).fill(0)));
    d[cause]++;
  }

  /** Sick creature i may pass the plague to healthy, non-immune creatures within contact distance. */
  private spread(i: number): void {
    const s = this.store;
    const n = this.hash.query(s.x[i], s.y[i], PLAGUE_CONTACT, NEAR_SICK);
    for (let k = 0; k < n; k++) {
      const j = NEAR_SICK[k];
      if (j === i || !s.alive[j] || s.infected[j] > 0 || s.immune[j] > 0) continue;
      const dx = s.x[j] - s.x[i];
      const dy = s.y[j] - s.y[i];
      if (dx * dx + dy * dy > PLAGUE_CONTACT * PLAGUE_CONTACT) continue;
      if (this.diseaseRng.next() < PLAGUE_TRANSMIT) this.infect(j);
    }
  }

  /** Make creature j ill (if it is not already ill or immune). */
  infect(j: number): boolean {
    const s = this.store;
    if (!s.alive[j] || s.infected[j] > 0 || s.immune[j] > 0) return false;
    s.infected[j] = PLAGUE_MIN_TICKS + this.diseaseRng.int(PLAGUE_MAX_TICKS - PLAGUE_MIN_TICKS + 1);
    return true;
  }

  /**
   * Remove a living creature at once (player tools: cull, meteor). Its body becomes a corpse, so its
   * energy stays in the world. Only call between ticks.
   */
  kill(slot: number, cause: DeathCause, ledger: EnergyLedger): void {
    const s = this.store;
    if (!s.alive[slot]) return;
    this.counters.deaths[cause]++;
    this.recordDeath(s.species[slot], cause);
    this.corpses.add(s.x[slot], s.y[slot], Math.max(0, s.energy[slot]) + Math.max(0, s.body[slot]), ledger, this.ctx.plants);
    s.energy[slot] = 0;
    s.body[slot] = 0;
    s.infected[slot] = 0;
    s.release(slot);
  }

  /**
   * Attacker a strikes prey b. Success depends on attack vs resistance, is diluted when b is
   * surrounded by its own kind (each one is less likely to be the one caught), and drops when other
   * hunters of a's species are close by (they compete for the same prey and scare it off). Armoured or toxic
   * prey hurt the attacker when its bite lands (a miss costs only energy). Damage only: a prey that dies
   * becomes a corpse in its own update, which the attacker can then eat.
   */
  private attack(a: number, b: number): void {
    const s = this.store;
    let herd = 0;
    const n = this.hash.query(s.x[b], s.y[b], DILUTION_RADIUS, NEAR_PREY);
    for (let k = 0; k < n; k++) {
      const o = NEAR_PREY[k];
      if (o !== b && s.alive[o] && s.species[o] === s.species[b]) {
        const dx = s.x[o] - s.x[b];
        const dy = s.y[o] - s.y[b];
        if (dx * dx + dy * dy <= DILUTION_RADIUS * DILUTION_RADIUS) herd++;
      }
    }
    // interference: other hunters of the attacker's own species nearby get in the way
    let rivals = 0;
    const m = this.hash.query(s.x[a], s.y[a], INTERFERENCE_RADIUS, NEAR_PREY);
    for (let k = 0; k < m; k++) {
      const o = NEAR_PREY[k];
      if (o !== a && s.alive[o] && s.species[o] === s.species[a] && s.action[o] === Action.Hunt) rivals++;
    }
    const p = (attackOdds(s, a, b) * (0.4 + 0.6 / Math.sqrt(1 + herd))) / (1 + 0.5 * rivals);
    const defense = s.traits[b * TRAIT_COUNT + DEFENSE];
    s.attackedAgo[b] = 1;
    if (this.mortalityRng.next() < p) {
      // the bite lands: spines and toxins hurt the attacker (a missed lunge costs it only energy)
      s.health[a] -= 0.5 * defense;
      s.hitBy[b] = a;
      s.health[b] -= 0.45 + 0.3 * Math.max(0, s.attack[a] - s.resist[b]);
      this.counters.successfulAttacks++;
    }
    this.counters.attacks++;
  }

  /** Parents a (initiator) and b pay for a litter; the young are created after the main loop. */
  private mate(a: number, b: number): void {
    const s = this.store;
    const per = s.trait(a, T.investment) * adultMass(s, a) * ENERGY_PER_KG;
    let n = Math.max(1, Math.min(8, Math.round(s.trait(a, T.litter))));
    const canPay = (p: number, amount: number): boolean => s.energy[p] - amount >= 0.15 * maxReserve(s, p);
    while (n > 0 && !(canPay(a, (n * per) / 2) && canPay(b, (n * per) / 2))) n--;
    const cooldown = (p: number, paid: number): number => Math.round(DAY_TICKS * (0.25 + (1.5 * paid) / (adultMass(s, p) * ENERGY_PER_KG)));
    if (n === 0) {
      s.matingCooldown[a] = Math.round(DAY_TICKS * 0.1);
      return;
    }
    const half = (n * per) / 2;
    s.energy[a] -= half;
    s.energy[b] -= half;
    s.matingCooldown[a] = cooldown(a, half);
    s.matingCooldown[b] = cooldown(b, half);
    // the more different the parents, the more of the young fail; their energy is still spent
    const viability = hybridViability(geneticDistance(s, a, b));
    for (let k = 0; k < n; k++) {
      if (viability >= 1 || this.geneticsRng.next() < viability) this.births.push({ a, b, energy: per });
      else {
        this.counters.inviable++;
        this.lostToInviable += per;
      }
    }
  }

  private applyBirths(tick: number, ledger: EnergyLedger): void {
    ledger.deathLoss += this.lostToInviable;
    this.lostToInviable = 0;
    if (this.births.length === 0) return;
    const rng = this.geneticsRng;
    for (const p of this.births) {
      const child = this.store.allocate(); // may grow (replace) the arrays, so re-read them below
      const s = this.store;
      this.counters.mutations += makeChild(s, p.a, p.b, child, rng);
      this.counters.births++;
      s.children[p.a]++;
      s.children[p.b]++;
      const adultBody = adultMass(s, child) * ENERGY_PER_KG;
      s.body[child] = Math.min(0.75 * p.energy, 0.95 * adultBody);
      const reserve = Math.min(p.energy - s.body[child], maxReserve(s, child));
      s.energy[child] = reserve;
      // anything the newborn cannot hold is lost as heat (rare: only for huge investments)
      ledger.metabolism += p.energy - s.body[child] - reserve;
      s.x[child] = Math.min(this.ctx.world.extent - 1, Math.max(1, s.x[p.a] + (rng.next() - 0.5)));
      s.y[child] = Math.min(this.ctx.world.extent - 1, Math.max(1, s.y[p.a] + (rng.next() - 0.5)));
      s.heading[child] = rng.next() * Math.PI * 2;
      s.hydration[child] = Math.min(s.hydration[p.a], s.hydration[p.b], 1);
      s.health[child] = 1;
      s.birthTick[child] = tick;
      s.generation[child] = Math.max(s.generation[p.a], s.generation[p.b]) + 1;
      s.parentA[child] = s.id[p.a];
      s.carer[child] = p.a;
      s.carerId[child] = s.id[p.a];
      s.parentB[child] = s.id[p.b];
      s.action[child] = Action.Rest;
      // a child belongs to its parents' species; if they differ, to the one it is genetically closer to
      s.stress[child] = s.stress[p.a];
      s.stressCost[child] = 0;
      s.species[child] = s.species[p.a] === s.species[p.b] || geneticDistance(s, child, p.a) <= geneticDistance(s, child, p.b) ? s.species[p.a] : s.species[p.b];
      refreshBody(s, child, true);
      // young learn where their parent drinks
      s.waterMemory[child] = s.waterMemory[p.a] >= 0 ? s.waterMemory[p.a] : s.waterMemory[p.b];
    }
    this.births.length = 0;
  }

  /** Mean and standard deviation of every trait over living creatures. */
  traitStats(): { mean: Float64Array; sd: Float64Array; n: number } {
    const s = this.store;
    const mean = new Float64Array(TRAIT_COUNT);
    const sq = new Float64Array(TRAIT_COUNT);
    let n = 0;
    for (let i = 0; i < s.end; i++) {
      if (!s.alive[i]) continue;
      n++;
      for (let t = 0; t < TRAIT_COUNT; t++) {
        const v = s.traits[i * TRAIT_COUNT + t];
        mean[t] += v;
        sq[t] += v * v;
      }
    }
    const sd = new Float64Array(TRAIT_COUNT);
    for (let t = 0; t < TRAIT_COUNT; t++) {
      if (n > 0) {
        mean[t] /= n;
        sd[t] = Math.sqrt(Math.max(0, sq[t] / n - mean[t] * mean[t]));
      }
    }
    return { mean, sd, n };
  }

  maxGeneration(): number {
    const s = this.store;
    let g = 0;
    for (let i = 0; i < s.end; i++) if (s.alive[i] && s.generation[i] > g) g = s.generation[i];
    return g;
  }
}
