import type { Rng } from '../core/rng';
import { DT as DT_ } from '../core/clock';
import { T, TRAIT_COUNT as TC } from '../traits/traits';
import { Action, ACTION_COUNT, type CreatureStore } from '../creatures/store';
import { currentMass, isMature, maxReserve, terrainCost, topSpeed, refreshBody, feltTemperature, thermalStress, MOVE_COST, SALT_DRINK_SWIM } from '../creatures/physiology';
import type { World } from '../world/World';
import type { WaterMap } from '../world/water';
import type { Plants } from '../ecology/plants';
import type { SpatialHash } from '../spatial/hash';

/**
 * Gene-weighted utility AI.
 * Needs (0..1): hunger, thirst, the urge to mate, boredom. Each candidate action is scored
 *   score = drive weight (from genes, normalised to a shared attention budget) × need × feasibility
 * and the best one wins, with a small bonus for continuing the current action.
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
const CONTINUE_BONUS = 0.08;
const FOOD_SAMPLES = 7;
/** Reusable neighbour buffer (at most this many candidates are considered). */
const NEAR = new Int32Array(256);
/** Walking pace (fraction of top speed) for each action. */
const PACE = [0, 0.6, 0.85, 0.8, 0.55, 0.7];
/** Directions tried when looking for a more comfortable temperature. */
const COMFORT_DIRS = 6;
/** Mates are found by calls and scent, which carry further than sight. */
export const MATE_CALL_RANGE = 2.5;

export interface BehaviorContext {
  store: CreatureStore;
  world: World;
  water: WaterMap;
  plants: Plants;
  hash: SpatialHash;
  rng: Rng;
}

/** Fraction of a full energy reserve a creature needs before it will breed. */
export const BREED_RESERVE = 0.4;

/** Is this creature ready and able to breed right now? */
export function isWilling(s: CreatureStore, slot: number): boolean {
  return s.matingCooldown[slot] === 0 && isMature(s, slot) && s.energy[slot] >= BREED_RESERVE * maxReserve(s, slot) && s.hydration[slot] > 0.3;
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
  refreshBody(s, slot);

  // ---- drives (shared attention budget) ----
  const wh = s.traits[tb + W_HUNGER];
  const wt = s.traits[tb + W_THIRST];
  const wm = s.traits[tb + W_MATE];
  const we = s.traits[tb + W_EXPLORE];
  const wc = s.traits[tb + W_COMFORT];
  const wsum = wh + wt + wm + we + wc + 1e-6;

  // ---- needs ----
  const maxE = maxReserve(s, slot);
  const hunger = Math.max(0, 1 - s.energy[slot] / maxE);
  const thirst = Math.max(0, 1 - s.hydration[slot]);
  const bored = Math.min(1, 0.25 + s.boredom[slot] / 200);

  // ---- food: look at a few spots within sensory range ----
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
  const foodFeasible = Math.min(1, plants.edible(foodCell) / 5);

  // ---- water: sensed if within range, else remembered ----
  const canSalt = swim >= SALT_DRINK_SWIM;
  let waterCell = -1;
  const cs = w.cellSize;
  if (ctx.water.freshDist[here] * cs <= R) waterCell = ctx.water.nearestFresh[here];
  if (canSalt && ctx.water.saltDist[here] * cs <= R && (waterCell < 0 || ctx.water.saltDist[here] < ctx.water.freshDist[here])) waterCell = ctx.water.nearestSalt[here];
  if (waterCell < 0) waterCell = s.waterMemory[slot];
  const waterKnown = waterCell >= 0 ? 1 : 0.3;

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

  // ---- mate: nearest willing adult within range ----
  let mate = -1;
  const willing = s.willing[slot] === 1;
  if (willing) {
    const callRange = R * MATE_CALL_RANGE;
    let best = callRange * callRange;
    const n = ctx.hash.query(x, y, callRange, NEAR);
    for (let k = 0; k < n; k++) {
      const o = NEAR[k];
      if (o === slot || !s.willing[o] || !s.alive[o]) continue;
      const dx = s.x[o] - x;
      const dy = s.y[o] - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < best) {
        best = d2;
        mate = o;
      }
    }
  }

  // ---- scores ----
  const sc = s.scores;
  const o = slot * ACTION_COUNT;
  sc[o + Action.Rest] = 0.15;
  sc[o + Action.Graze] = (wh / wsum) * Math.pow(hunger, 1.2) * 4 * (0.3 + 0.7 * foodFeasible);
  sc[o + Action.Drink] = (wt / wsum) * Math.pow(thirst, 1.2) * 4 * waterKnown;
  sc[o + Action.SeekMate] = willing ? (wm / wsum) * 2.2 * (mate >= 0 ? 1 : 0.5) : 0;
  sc[o + Action.Explore] = (we / wsum) * bored;
  sc[o + Action.SeekComfort] = (wc / wsum) * Math.min(1, stressHere / 8) * 4 * (comfortGain > 0.5 ? 1 : 0.1);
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

  // ---- set the target point ----
  switch (bestA) {
    case Action.Graze:
      setCellTarget(s, w, slot, foodCell, rng);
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

/** 0 at night, up to 1 in the warmest part of the day. */
export function sunFactor(w: World): number {
  return w.dayNight > 0 ? w.dayNight / 3 : 0;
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
