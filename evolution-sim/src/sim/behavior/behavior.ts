import { cueDistance2, reluctance, ACCEPT_LIMIT } from '../creatures/mating';
import type { Rng } from '../core/rng';
import { DT as DT_ } from '../core/clock';
import { T, TRAIT_COUNT as TC } from '../traits/traits';
import { Action, ACTION_COUNT, type CreatureStore } from '../creatures/store';
import {
  currentMass, isMature, maxReserve, terrainCost, topSpeed, refreshBody, feltTemperature, thermalStress,
  MOVE_COST, SALT_DRINK_SWIM, MEAT_BITE, PLANT_EFF_MAX,
} from '../creatures/physiology';
import { camouflage, CAMO_EFFECT, COVER_EFFECT } from '../ecology/camouflage';
import type { World } from '../world/World';
import { BIOMES } from '../world/biomes';
import type { WaterMap } from '../world/water';
import type { Plants } from '../ecology/plants';
import type { Corpses } from '../ecology/corpses';
import type { SpatialHash } from '../spatial/hash';

/**
 * Gene-weighted utility AI.
 * Needs (0..1): hunger, thirst, the urge to mate, temperature discomfort, fear, boredom.
 * Each candidate action is scored
 *   score = drive weight (a gene, normalised to a shared attention budget) × need × how good the option is
 * and the best one wins, with a small bonus for continuing the current action.
 * Food options (grazing, eating a carcass, hunting) are valued by how well this creature can digest
 * that food, which its diet gene decides. Nothing says "be a predator": hunting only scores well
 * for creatures whose genes make meat worth it.
 * Decisions happen every DECIDE_EVERY ticks (staggered by slot); movement happens every tick.
 */
export const DECIDE_EVERY = 5;
const TRAIT_COUNT = TC;
const DT = DT_;
const SENSORY = T.sensory;
const SWIM = T.swimming;
const W_HUNGER = T.wHunger;
const W_THIRST = T.wThirst;
const W_MATE = T.wMate;
const W_EXPLORE = T.wExplore;
const W_COMFORT = T.wComfort;
const W_FEAR = T.wFear;
const AGGRESSION = T.aggression;
const SOCIALITY = T.sociality;
const CONTINUE_BONUS = 0.08;
const FOOD_SAMPLES = 7;
/** Reusable neighbour buffers. Within sight, at most 64 neighbours are considered (enough to see
 *  herd-mates and threats, and keeps dense herds affordable); mate calls consider up to 256. */
const NEAR = new Int32Array(256);
const NEAR_SIGHT = new Int32Array(64);
/**
 * Pace (fraction of top speed) for each action. Hunters sprint (1.1) during a chase, so prey that
 * are slower than the hunter get caught and only genuinely fast prey escape. Sprinting is paid for:
 * movement energy rises with speed squared.
 */
const PACE = [0, 0.6, 0.85, 0.8, 0.55, 0.7, 0.7, 1.1, 1, 0.55];
/** Directions tried when looking for a more comfortable temperature. */
const COMFORT_DIRS = 6;
/** Mates are found by calls and scent, which carry further than sight. */
export const MATE_CALL_RANGE = 2.5;
/** Extra score for carrying on with a chase already under way. */
export const CHASE_COMMIT = 0;
const CARE_T = T.care;
/** Fraction of a full energy reserve a creature needs before it will breed. */
export const BREED_RESERVE = 0.4;
/** Only creatures that absorb at least this much of meat bother with carcasses... */
const MIN_MEAT_EFF = 0.02;
/** ...and at least this much before hunting is ever worth a chase. */
const MIN_HUNT_EFF = 0.15;
/** Ticks after being attacked during which a creature is terrified. */
export const ATTACK_MEMORY_TICKS = 60;

export interface BehaviorContext {
  store: CreatureStore;
  world: World;
  water: WaterMap;
  plants: Plants;
  corpses: Corpses;
  hash: SpatialHash;
  rng: Rng;
}

/** Is this creature ready and able to breed right now? */
export function isWilling(s: CreatureStore, slot: number): boolean {
  return s.matingCooldown[slot] === 0 && isMature(s, slot) && s.energy[slot] >= BREED_RESERVE * maxReserve(s, slot) && s.hydration[slot] > 0.3;
}

/** 0 at night, up to 1 in the warmest part of the day. */
export function sunFactor(w: World): number {
  return w.dayNight > 0 ? w.dayNight / 3 : 0;
}

/**
 * Chance an attack by `a` on `b` succeeds (before herd dilution). Like real hunts, most attempts
 * fail: an evenly matched attack succeeds about 15 % of the time; a much stronger attacker usually wins.
 */
export function attackOdds(s: CreatureStore, a: number, b: number): number {
  return 1 / (1 + Math.exp(-(2.5 * (s.attack[a] - s.resist[b]) - 1.7)));
}

/** Fraction of a predator's normal sensing range at which it spots creature o (colour + cover). */
export function spottedAt(s: CreatureStore, w: World, o: number): number {
  const b = w.biome[w.cellIndex(s.x[o], s.y[o])];
  const camo = camouflage(s.lab[o * 3], s.lab[o * 3 + 1], s.lab[o * 3 + 2], b);
  return (1 - CAMO_EFFECT * camo) * (1 - COVER_EFFECT * BIOMES[b].cover);
}

/** How hard creature o is to spot where it stands, 0..1 (for the inspector). */
export function hiddenness(s: CreatureStore, w: World, o: number): number {
  return 1 - spottedAt(s, w, o);
}

function passable(ctx: BehaviorContext, x: number, y: number, swim: number): boolean {
  const w = ctx.world;
  if (x < 0.5 || y < 0.5 || x > w.extent - 0.5 || y > w.extent - 0.5) return false;
  return terrainCost(w.biome[w.cellIndex(x, y)], swim) !== Infinity;
}

/** Choose a new action for `slot`. */
export function decide(ctx: BehaviorContext, slot: number): void {
  const s = ctx.store;
  const w = ctx.world;
  const rng = ctx.rng;
  const x = s.x[slot];
  const y = s.y[slot];
  const tb = slot * TRAIT_COUNT;
  const R = s.traits[tb + SENSORY];
  const swim = s.traits[tb + SWIM];
  const here = w.cellIndex(x, y);
  const mySpecies = s.species[slot];
  refreshBody(s, slot);

  // ---- drives (shared attention budget) ----
  const wh = s.traits[tb + W_HUNGER];
  const wt = s.traits[tb + W_THIRST];
  const wm = s.traits[tb + W_MATE];
  const we = s.traits[tb + W_EXPLORE];
  const wc = s.traits[tb + W_COMFORT];
  const wf = s.traits[tb + W_FEAR];
  const wsum = wh + wt + wm + we + wc + wf + 1e-6;
  const aggression = s.traits[tb + AGGRESSION];
  const sociality = s.traits[tb + SOCIALITY];

  // ---- needs ----
  const maxE = maxReserve(s, slot);
  const hunger = Math.max(0, 1 - s.energy[slot] / maxE);
  const thirst = Math.max(0, 1 - s.hydration[slot]);
  const bored = Math.min(1, 0.25 + s.boredom[slot] / 200);
  const effPlant = s.effPlant[slot];
  const effMeat = s.effMeat[slot];

  // ---- plants: look at a few spots within sensory range ----
  const plants = ctx.plants;
  let foodCell = here;
  let foodScore = plants.edible(here);
  for (let k = 0; k < FOOD_SAMPLES; k++) {
    // a random point in the square around the creature, kept if it lies inside the sensing circle
    const ox = (rng.next() * 2 - 1) * R;
    const oy = (rng.next() * 2 - 1) * R;
    const d2 = ox * ox + oy * oy;
    if (d2 > R * R) continue;
    const d = Math.sqrt(d2);
    const fx = x + ox;
    const fy = y + oy;
    if (!passable(ctx, fx, fy, swim)) continue;
    const c = w.cellIndex(fx, fy);
    const sc = plants.edible(c) / (1 + d / (0.5 * R)) / Math.sqrt(terrainCost(w.biome[c], swim));
    if (sc > foodScore) {
      foodScore = sc;
      foodCell = c;
    }
  }
  // value of each food option, relative to a perfect plant-eater on a full patch
  const grazeValue = (effPlant / PLANT_EFF_MAX) * Math.min(1, plants.edible(foodCell) / 5);

  // ---- carcasses ----
  let corpse = -1;
  let corpseValue = 0;
  // only look for carcasses when one could beat the plants on offer (saves a search for plant-eaters)
  const bestCorpseValue = (effMeat * MEAT_BITE) / PLANT_EFF_MAX;
  if (effMeat >= MIN_MEAT_EFF && (bestCorpseValue > 0.8 * grazeValue || hunger > 0.6)) {
    corpse = ctx.corpses.nearest(x, y, R, 2);
    if (corpse >= 0) {
      const cdx = ctx.corpses.x[corpse] - x;
      const cdy = ctx.corpses.y[corpse] - y;
      const cd = Math.sqrt(cdx * cdx + cdy * cdy);
      corpseValue = (((effMeat * ctx.corpses.digestibility(corpse) * MEAT_BITE) / PLANT_EFF_MAX) * Math.min(1, ctx.corpses.energy[corpse] / 20)) / (1 + cd / R);
    }
  }

  // ---- neighbours within sight: prey, threats, herd, alarm calls ----
  let prey = -1;
  let preyValue = 0;
  let fear = s.attackedAgo[slot] > 0 && s.attackedAgo[slot] < ATTACK_MEMORY_TICKS ? 1 : 0;
  let threatX = 0;
  let threatY = 0;
  let threatW = 0;
  let alarm = 0;
  let alarmHeading = 0;
  let herdN = 0;
  let herdX = 0;
  let herdY = 0;
  const hunting = effMeat >= MIN_HUNT_EFF;
  const n = ctx.hash.query(x, y, R, NEAR_SIGHT);
  for (let k = 0; k < n; k++) {
    const o = NEAR_SIGHT[k];
    if (o === slot || !s.alive[o]) continue;
    const dx = s.x[o] - x;
    const dy = s.y[o] - y;
    const d2 = dx * dx + dy * dy;
    if (d2 > R * R) continue;
    const d = Math.sqrt(d2);
    if (s.species[o] === mySpecies) {
      herdN++;
      herdX += s.x[o];
      herdY += s.y[o];
      // alarm calls: a frightened herd-mate warns the others
      if (s.fear[o] > alarm) {
        alarm = s.fear[o];
        alarmHeading = s.heading[o];
      }
      continue;
    }
    // is o a danger to me? It eats meat, could overpower me, and is hunting or already close.
    // (Like real prey, animals do not panic at a resting predator in the distance.)
    if (s.effMeat[o] >= 0.15 && (s.action[o] === Action.Hunt || d < 0.4 * R)) {
      const danger = Math.min(1, (s.effMeat[o] * s.attack[o]) / (0.4 * s.resist[slot] + 0.05));
      // fear builds early: a hunting predator halfway across sensing range is already alarming
      const f = danger * Math.sqrt(1 - d / R);
      if (f > 0.05) {
        threatX += (s.x[o] - x) * f;
        threatY += (s.y[o] - y) * f;
        threatW += f;
        if (f > fear) fear = f;
      }
    }
    // could I catch o? Well-camouflaged prey are only seen when close.
    if (hunting) {
      const visibility = spottedAt(s, w, o);
      if (d > R * visibility) continue;
      // like real predators, hunters lock onto the most conspicuous animal they can see
      const v = ((((effMeat * MEAT_BITE) / PLANT_EFF_MAX) * attackOdds(s, slot, o) * Math.min(1, s.body[o] / 40)) / (1 + d / R)) * visibility;
      if (v > preyValue) {
        preyValue = v;
        prey = o;
      }
    }
  }
  // a hunter already chasing an animal stays on that one while it is alive and in sight (switching
  // targets or breaking off every quarter-second would waste every chase)
  let chasing = false;
  if (CHASE_COMMIT > 0 && hunting && s.action[slot] === Action.Hunt) {
    const t = s.target[slot];
    if (t >= 0 && t !== slot && s.alive[t]) {
      const dx = s.x[t] - x;
      const dy = s.y[t] - y;
      if (dx * dx + dy * dy <= R * R) {
        chasing = true;
        prey = t;
        preyValue = Math.max(preyValue, 0.3);
      }
    }
  }
  // herd-mates' alarm spreads fear, more so in social animals
  fear = Math.max(fear, alarm * (0.4 + 0.5 * sociality));
  s.fear[slot] = fear;

  // ---- temperature: how uncomfortable here, and is anywhere nearby better? ----
  const sun = sunFactor(w);
  const stressHere = thermalStress(s, slot, feltTemperature(s, slot, w.temperature(here), sun));
  let comfortX = x;
  let comfortY = y;
  let comfortGain = 0;
  if (stressHere > 0.5) {
    const a0 = rng.next() * Math.PI * 2;
    for (let k = 0; k < COMFORT_DIRS; k++) {
      const a = a0 + (k / COMFORT_DIRS) * Math.PI * 2;
      const cx = x + Math.cos(a) * R;
      const cy = y + Math.sin(a) * R;
      if (!passable(ctx, cx, cy, swim)) continue;
      const st = thermalStress(s, slot, feltTemperature(s, slot, w.temperature(w.cellIndex(cx, cy)), sun));
      if (stressHere - st > comfortGain) {
        comfortGain = stressHere - st;
        comfortX = cx;
        comfortY = cy;
      }
    }
  }

  // ---- water: sensed if within range, else remembered ----
  const canSalt = swim >= SALT_DRINK_SWIM;
  let waterCell = -1;
  const cs = w.cellSize;
  if (ctx.water.freshDist[here] * cs <= R) waterCell = ctx.water.nearestFresh[here];
  if (canSalt && ctx.water.saltDist[here] * cs <= R && (waterCell < 0 || ctx.water.saltDist[here] < ctx.water.freshDist[here])) waterCell = ctx.water.nearestSalt[here];
  if (waterCell < 0) waterCell = s.waterMemory[slot];
  const waterKnown = waterCell >= 0 ? 1 : 0.3;

  // ---- mate: a willing adult found by calls, that both partners find acceptable (see mating.ts);
  //      closer and more similar-looking partners are preferred ----
  let mate = -1;
  const willing = s.willing[slot] === 1;
  if (willing) {
    const callRange = R * MATE_CALL_RANGE;
    let best = Infinity;
    const range2 = callRange * callRange;
    const m = ctx.hash.query(x, y, callRange, NEAR);
    for (let k = 0; k < m; k++) {
      const o = NEAR[k];
      if (o === slot || !s.willing[o] || !s.alive[o]) continue;
      const dx = s.x[o] - x;
      const dy = s.y[o] - y;
      const d2 = dx * dx + dy * dy;
      if (d2 > range2) continue;
      const c2 = cueDistance2(s, slot, o);
      const mine = reluctance(s, slot, c2);
      if (mine >= ACCEPT_LIMIT || reluctance(s, o, c2) >= ACCEPT_LIMIT) continue;
      const score = d2 * (1 + mine);
      if (score < best) {
        best = score;
        mate = o;
      }
    }
  }

  // ---- scores ----
  const sc = s.scores;
  const o = slot * ACTION_COUNT;
  const hungerDrive = (wh / wsum) * Math.pow(hunger, 1.2) * 4;
  sc[o + Action.Rest] = 0.15;
  sc[o + Action.Graze] = hungerDrive * (effPlant / PLANT_EFF_MAX) * (0.3 + 0.7 * Math.min(1, grazeValue));
  sc[o + Action.Scavenge] = corpse >= 0 ? hungerDrive * Math.min(1.3, corpseValue) : 0;
  sc[o + Action.Hunt] = prey >= 0 ? hungerDrive * Math.min(1.3, preyValue) * (0.6 + 0.4 * aggression) + (chasing ? CHASE_COMMIT : 0) : 0;
  sc[o + Action.Drink] = (wt / wsum) * Math.pow(thirst, 1.2) * 4 * waterKnown;
  sc[o + Action.SeekMate] = willing ? (wm / wsum) * 2.2 * (mate >= 0 ? 1 : 0.5) : 0;
  sc[o + Action.Explore] = (we / wsum) * bored;
  sc[o + Action.SeekComfort] = (wc / wsum) * Math.min(1, stressHere / 8) * 4 * (comfortGain > 0.5 ? 1 : 0.1);
  sc[o + Action.Flee] = (wf / wsum) * fear * 6 * (1 - 0.5 * aggression);
  let herdDist = 0;
  if (herdN > 0) {
    herdX /= herdN;
    herdY /= herdN;
    herdDist = Math.hypot(herdX - x, herdY - y);
  }
  sc[o + Action.Herd] = herdN > 0 ? sociality * 0.8 * Math.min(1, herdDist / (0.4 * R)) : 0;
  // young of a caring parent stay close to it (that is how they get fed)
  const carer = s.carer[slot];
  let followCarer = false;
  if (carer >= 0 && s.alive[carer] && s.id[carer] === s.carerId[slot] && !isMature(s, slot)) {
    const care = s.traits[carer * TRAIT_COUNT + CARE_T];
    const cd = Math.hypot(s.x[carer] - x, s.y[carer] - y);
    const v = care * 1.2 * Math.min(1, cd / 4);
    if (cd <= 2 * R && v > sc[o + Action.Herd]) {
      sc[o + Action.Herd] = v;
      followCarer = true;
    }
  }
  const cur = s.action[slot];
  let bestA = Action.Rest;
  let bestS = -1;
  for (let a = 0; a < ACTION_COUNT; a++) {
    const v = sc[o + a] + (a === cur ? CONTINUE_BONUS : 0);
    if (v > bestS) {
      bestS = v;
      bestA = a;
    }
  }
  if (bestA !== cur) s.boredom[slot] = 0;
  s.action[slot] = bestA;
  s.target[slot] = -1;
  s.corpse[slot] = -1;

  // ---- set the target point ----
  const ext = w.extent;
  switch (bestA) {
    case Action.Graze:
      setCellTarget(s, w, slot, foodCell, rng);
      break;
    case Action.Scavenge:
      s.corpse[slot] = corpse;
      s.tx[slot] = ctx.corpses.x[corpse];
      s.ty[slot] = ctx.corpses.y[corpse];
      break;
    case Action.Hunt:
      s.target[slot] = prey;
      s.tx[slot] = s.x[prey];
      s.ty[slot] = s.y[prey];
      break;
    case Action.Flee: {
      // run directly away from the threats, or the way a fleeing herd-mate is running
      let ax: number;
      let ay: number;
      if (threatW > 0) {
        const len = Math.hypot(threatX, threatY) || 1;
        ax = -threatX / len;
        ay = -threatY / len;
      } else {
        ax = Math.cos(alarmHeading);
        ay = Math.sin(alarmHeading);
      }
      s.tx[slot] = Math.min(ext - 1, Math.max(1, x + ax * R));
      s.ty[slot] = Math.min(ext - 1, Math.max(1, y + ay * R));
      break;
    }
    case Action.Herd:
      s.tx[slot] = followCarer ? s.x[carer] : herdX;
      s.ty[slot] = followCarer ? s.y[carer] : herdY;
      break;
    case Action.Drink:
      if (waterCell >= 0) setCellTarget(s, w, slot, waterCell, rng);
      else wander(ctx, slot, R);
      break;
    case Action.SeekMate:
      if (mate >= 0) {
        s.target[slot] = mate;
        s.tx[slot] = s.x[mate];
        s.ty[slot] = s.y[mate];
      } else wander(ctx, slot, R);
      break;
    case Action.Explore:
      wander(ctx, slot, R);
      break;
    case Action.SeekComfort:
      s.tx[slot] = comfortX;
      s.ty[slot] = comfortY;
      break;
    default:
      s.tx[slot] = x;
      s.ty[slot] = y;
  }
}

function setCellTarget(s: CreatureStore, w: World, slot: number, cell: number, rng: Rng): void {
  const cs = w.cellSize;
  s.tx[slot] = ((cell % w.size) + 0.25 + 0.5 * rng.next()) * cs;
  s.ty[slot] = (Math.floor(cell / w.size) + 0.25 + 0.5 * rng.next()) * cs;
}

/** Pick a wander target: keep roughly the current heading, within twice the sensory range. */
function wander(ctx: BehaviorContext, slot: number, R: number): void {
  const s = ctx.store;
  const a = s.heading[slot] + (ctx.rng.next() - 0.5) * 2.2;
  const d = R * (0.8 + 1.2 * ctx.rng.next());
  const ext = ctx.world.extent;
  s.tx[slot] = Math.min(ext - 1, Math.max(1, s.x[slot] + Math.cos(a) * d));
  s.ty[slot] = Math.min(ext - 1, Math.max(1, s.y[slot] + Math.sin(a) * d));
}

/**
 * Move toward the action's target for one tick. Returns true if the creature has arrived
 * (or cannot move and should re-decide).
 * Books movement energy into s.moveCost (eu/s); the caller charges it.
 */
export function move(ctx: BehaviorContext, slot: number): boolean {
  const s = ctx.store;
  const w = ctx.world;
  const act = s.action[slot];
  s.moving[slot] = 0;
  s.moveCost[slot] = 0;
  if (act === Action.Rest) return false;
  const t = s.target[slot];
  if (t >= 0) {
    if (!s.alive[t]) return true;
    s.tx[slot] = s.x[t];
    s.ty[slot] = s.y[t];
  }
  const dx = s.tx[slot] - s.x[slot];
  const dy = s.ty[slot] - s.y[slot];
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist < 0.3) return true;
  const swim = s.traits[slot * TRAIT_COUNT + SWIM];
  const cost = terrainCost(w.biome[w.cellIndex(s.x[slot], s.y[slot])], swim);
  const v = topSpeed(s, slot, cost === Infinity ? 8 : cost) * PACE[act];
  const step = Math.min(dist, v * DT);
  const nx = s.x[slot] + (dx / dist) * step;
  const ny = s.y[slot] + (dy / dist) * step;
  if (!passable(ctx, nx, ny, swim)) return true;
  s.x[slot] = nx;
  s.y[slot] = ny;
  s.heading[slot] = Math.atan2(dy, dx);
  const speed = step / DT;
  s.moving[slot] = speed;
  s.moveCost[slot] = MOVE_COST * currentMass(s, slot) * speed * speed * (cost === Infinity ? 8 : cost);
  return step >= dist;
}
