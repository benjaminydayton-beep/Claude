import type { Simulation } from '../Simulation';
import type { Command, CommandResult, CreatureDesign, TerraformMode } from './commands';
import { CLIMATE_LIMITS } from './commands';
import { B, BIOMES, MOUNTAIN_ELEVATION, WETLAND_MAX_ELEVATION } from '../world/biomes';
import { DeathCause } from '../creatures/store';
import { T, TRAITS } from '../traits/traits';
import { templateFor } from '../genetics/genetics';

/**
 * What each player command does to the world. Called only by Simulation.apply(), between ticks.
 * Every change of energy is booked in the ledger (player-added / player-removed); killed creatures
 * become corpses, so their energy stays in the world.
 */

/** Height change at the brush centre per application (elevation units; 1 unit = 40 m on land). */
export const TERRAFORM_STEP = 0.06;
/** Elevation a mountain wall is raised towards (mountains start at MOUNTAIN_ELEVATION). */
export const WALL_HEIGHT = 0.72;
/** Meteor: crater radius and the radius within which creatures may die, metres. */
export const CRATER_RADIUS = 12;
export const BLAST_RADIUS = 30;
const CRATER_DEPTH = 0.32;
/** Plague: how many creatures fall ill at the start, and the search radius around the click. */
export const PLAGUE_SEED = 6;
const PLAGUE_SEARCH = 12;
const MAX_SPAWN = 60;
/** With no plant-eaters nearby, newcomers prefer the local average temperature plus this (their own
 *  body warmth makes them feel a few degrees warmer than the air). */
const LOCAL_COMFORT_OFFSET = 4;
/** Added plant-eaters: low genetic variation (half that of the world's first animals). */
export const PLAYER_GROUP_VARIATION = 0.5;

export function applyCommand(sim: Simulation, cmd: Command): CommandResult {
  switch (cmd.kind) {
    case 'terraform':
      return terraform(sim, cmd.mode, cmd.x, cmd.y, cmd.radius);
    case 'water':
      return water(sim, cmd.mode, cmd.x, cmd.y, cmd.radius);
    case 'paintBiome':
      return paintBiome(sim, cmd.biome, cmd.x, cmd.y, cmd.radius);
    case 'climate':
      return climate(sim, cmd);
    case 'event':
      if (cmd.event === 'meteor') return meteor(sim, cmd.x ?? sim.world.extent / 2, cmd.y ?? sim.world.extent / 2);
      if (cmd.event === 'plague') return plague(sim, cmd.x, cmd.y);
      sim.events.start(cmd.event, sim.tick);
      sim.refreshEventEffects();
      return { ok: true, message: { iceAge: 'An ice age has begun: the world will cool by 12 °C over 2 days.', warming: 'A warming period has begun: the world will warm by 12 °C over 2 days.', drought: 'A drought has begun: about 4 days of half the usual moisture.', foodBoom: 'A food boom has begun: plants can grow 80 % more for about 3 days.' }[cmd.event] };
    case 'spawn':
      return cmd.design ? spawnDesign(sim, cmd.x, cmd.y, cmd.count, cmd.design) : spawn(sim, cmd.x, cmd.y, cmd.count, cmd.ownLook ?? false);
    case 'invasive':
      return invasive(sim, cmd.fromSpecies, cmd.x, cmd.y, cmd.count);
    case 'cull':
      return cull(sim, cmd.x, cmd.y, cmd.radius);
    case 'food':
      return food(sim, cmd.mode, cmd.x, cmd.y, cmd.radius);
  }
}

/** Call fn for every cell whose centre is within r metres of (x, y); k = distance / r (0 at the centre). */
function forCells(sim: Simulation, x: number, y: number, r: number, fn: (c: number, k: number) => void): void {
  const w = sim.world;
  const cs = w.cellSize;
  const x0 = Math.max(0, Math.floor((x - r) / cs));
  const x1 = Math.min(w.size - 1, Math.floor((x + r) / cs));
  const y0 = Math.max(0, Math.floor((y - r) / cs));
  const y1 = Math.min(w.size - 1, Math.floor((y + r) / cs));
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const dx = (cx + 0.5) * cs - x;
      const dy = (cy + 0.5) * cs - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d <= r) fn(cy * w.size + cx, d / r);
    }
  }
}

/** Soft brush: 1 at the centre, 0 at the edge. */
function falloff(k: number): number {
  const t = 1 - k;
  return t * t * (3 - 2 * t);
}

function place(sim: Simulation, x: number, y: number): string {
  return BIOMES[sim.world.biome[sim.world.cellIndex(x, y)]].name.toLowerCase();
}

function terraform(sim: Simulation, mode: TerraformMode, x: number, y: number, r: number): CommandResult {
  const w = sim.world;
  const where = place(sim, x, y);
  let target = 0;
  if (mode === 'flatten') {
    let sum = 0;
    let n = 0;
    forCells(sim, x, y, r, (c) => {
      sum += w.elevation[c];
      n++;
    });
    target = n ? sum / n : 0;
  }
  let changed = 0;
  forCells(sim, x, y, r, (c, k) => {
    const f = falloff(k);
    const e = w.elevation[c];
    let next = e;
    if (mode === 'raise') next = e + TERRAFORM_STEP * f;
    else if (mode === 'lower') next = e - TERRAFORM_STEP * f;
    else if (mode === 'flatten') next = e + (target - e) * 0.5 * f;
    else next = Math.max(e, e + (WALL_HEIGHT - e) * Math.min(1, 1.6 * f));
    if (next !== e) {
      w.setElevation(c, next);
      changed++;
    }
  });
  if (!changed) return { ok: false, message: 'Nothing to change there.' };
  sim.terrainEdited();
  const verb = { raise: 'raised the land', lower: 'lowered the land', flatten: 'flattened the land', wall: 'raised a mountain wall' }[mode];
  return { ok: true, message: `You ${verb} in the ${where}.` };
}

function water(sim: Simulation, mode: 'add' | 'remove', x: number, y: number, r: number): CommandResult {
  const w = sim.world;
  const where = place(sim, x, y);
  let changed = 0;
  forCells(sim, x, y, r, (c, k) => {
    const f = Math.min(1, 1.6 * falloff(k));
    const e = w.elevation[c];
    // add: sink below sea level (a lake, or sea if it touches the ocean); remove: lift just above it
    const next = mode === 'add' ? Math.min(e, e + (-0.1 - e) * f) : Math.max(e, e + (0.05 - e) * f);
    if (next !== e) {
      w.setElevation(c, next);
      changed++;
    }
  });
  if (!changed) return { ok: false, message: mode === 'add' ? 'That is already water.' : 'There is no water there to drain.' };
  sim.terrainEdited();
  return { ok: true, message: mode === 'add' ? `You added water in the ${where}.` : `You drained water to make land in the ${where}.` };
}

function paintBiome(sim: Simulation, biome: number, x: number, y: number, r: number): CommandResult {
  const def = BIOMES[biome];
  if (!def?.paint) return { ok: false, message: 'Only land biomes can be painted (use the land and water tools for mountains and water).' };
  const w = sim.world;
  let painted = 0;
  let lowered = false;
  forCells(sim, x, y, r, (c) => {
    const e = w.elevation[c];
    if (e < 0 || e >= MOUNTAIN_ELEVATION) return;
    w.tempOffset[c] = def.paint!.temp - w.baseTemp[c];
    w.moistOffset[c] = def.paint!.moist - w.baseMoist[c];
    // wetland only forms on low ground
    if (biome === B.WETLAND && e >= WETLAND_MAX_ELEVATION) {
      w.setElevation(c, WETLAND_MAX_ELEVATION - 0.03);
      lowered = true;
    }
    painted++;
  });
  if (!painted) return { ok: false, message: 'Biomes can only be painted on land below the mountains.' };
  if (lowered) sim.terrainEdited();
  else sim.climateEdited();
  return { ok: true, message: `You painted ${def.name.toLowerCase()} (its climate) onto ${painted} cells.` };
}

function climate(sim: Simulation, cmd: Extract<Command, { kind: 'climate' }>): CommandResult {
  const c = sim.climate;
  const clamp = (v: number, l: { min: number; max: number }): number => Math.min(l.max, Math.max(l.min, v));
  const parts: string[] = [];
  if (cmd.globalTemp !== undefined) {
    c.globalTemp = clamp(cmd.globalTemp, CLIMATE_LIMITS.globalTemp);
    parts.push(`temperature ${c.globalTemp >= 0 ? '+' : ''}${c.globalTemp.toFixed(1)} °C`);
  }
  if (cmd.globalRain !== undefined) {
    c.globalRain = clamp(cmd.globalRain, CLIMATE_LIMITS.globalRain);
    parts.push(`rainfall ${c.globalRain >= 0 ? '+' : ''}${Math.round(c.globalRain * 100)} %`);
  }
  if (cmd.yearDays !== undefined) {
    c.setYearDays(sim.tick, Math.round(clamp(cmd.yearDays, CLIMATE_LIMITS.yearDays)));
    parts.push(`a year of ${c.yearDays} days`);
  }
  if (!parts.length) return { ok: false, message: 'No climate setting given.' };
  sim.climateEdited();
  return { ok: true, message: `You set the global climate: ${parts.join(', ')}.` };
}

function meteor(sim: Simulation, x: number, y: number): CommandResult {
  const w = sim.world;
  const where = place(sim, x, y);
  const R = CRATER_RADIUS;
  // crater: a bowl with a low rim; everything growing there is destroyed
  let burned = 0;
  forCells(sim, x, y, R * 1.4, (c, k) => {
    const d = k * 1.4;
    const e = w.elevation[c];
    const delta = d < 1 ? -CRATER_DEPTH * (1 - d * d) : 0.05 * (1 - (d - 1) / 0.4);
    w.setElevation(c, e + delta);
    burned += sim.plants.biomass[c];
    sim.plants.biomass[c] = 0;
  });
  sim.ledger.playerRemoved += burned;
  // deaths: certain inside the crater, less likely further out
  const s = sim.population.store;
  let killed = 0;
  for (let i = 0; i < s.end; i++) {
    if (!s.alive[i]) continue;
    const d = Math.hypot(s.x[i] - x, s.y[i] - y);
    if (d > BLAST_RADIUS) continue;
    const p = d < R ? 1 : (BLAST_RADIUS - d) / (BLAST_RADIUS - R);
    if (d < R || sim.toolsRng.next() < p) {
      sim.population.kill(i, DeathCause.Meteor, sim.ledger);
      killed++;
    }
  }
  sim.events.start('dustWinter', sim.tick);
  sim.refreshEventEffects();
  sim.terrainEdited();
  return { ok: true, message: `A meteor struck the ${where}: ${killed} creature${killed === 1 ? '' : 's'} died. Dust is darkening the sky (−4 °C, slower plant growth for about 2 days).` };
}

function plague(sim: Simulation, x?: number, y?: number): CommandResult {
  const s = sim.population.store;
  let cx = x;
  let cy = y;
  if (cx === undefined || cy === undefined) {
    // the most crowded spot: the 8 m square holding the most creatures
    const cell = 8;
    const n = Math.ceil(sim.world.extent / cell);
    const counts = new Uint16Array(n * n);
    let best = -1;
    for (let i = 0; i < s.end; i++) {
      if (!s.alive[i]) continue;
      const k = Math.min(n - 1, Math.floor(s.y[i] / cell)) * n + Math.min(n - 1, Math.floor(s.x[i] / cell));
      counts[k]++;
      if (best < 0 || counts[k] > counts[best]) best = k;
    }
    if (best < 0) return { ok: false, message: 'There is nobody to infect.' };
    cx = ((best % n) + 0.5) * cell;
    cy = (Math.floor(best / n) + 0.5) * cell;
  }
  const near: { i: number; d: number }[] = [];
  for (let i = 0; i < s.end; i++) {
    if (!s.alive[i]) continue;
    const d = Math.hypot(s.x[i] - cx, s.y[i] - cy);
    if (d < PLAGUE_SEARCH) near.push({ i, d });
  }
  near.sort((a, b) => a.d - b.d || a.i - b.i);
  let infected = 0;
  for (const { i } of near) {
    if (infected >= PLAGUE_SEED) break;
    if (sim.population.infect(i)) infected++;
  }
  if (!infected) return { ok: false, message: 'No creature there could catch the plague (none nearby, or all immune).' };
  return { ok: true, message: `A plague broke out in the ${place(sim, cx, cy)}: ${infected} creatures fell ill. It spreads by contact, fastest where animals crowd together.` };
}

function onLand(sim: Simulation, x: number, y: number): boolean {
  const b = BIOMES[sim.world.biome[sim.world.cellIndex(x, y)]];
  return !b.water && !b.barrier;
}

function spawn(sim: Simulation, x: number, y: number, count: number, ownLook: boolean): CommandResult {
  if (!onLand(sim, x, y)) return { ok: false, message: 'Pick a spot on land (not water or mountains).' };
  const n = Math.max(1, Math.min(MAX_SPAWN, Math.round(count)));
  // Newcomers come from somewhere with a similar climate: their preferred temperature and insulation
  // match the plant-eaters already living nearby (or, with none near, the local climate). Everything
  // else is the simple starting template. Without this they start at the original 15 °C and soon
  // lose out to locals that have adapted; tests showed their young starving within days.
  const targets: Record<string, number> = {};
  let near: { hue: number; light: number; opt: number; ins: number } | null = null;
  let best = 60;
  for (const r of sim.species.living()) {
    if (r.traitMeans[T.diet] > 0.5) continue;
    const d = Math.hypot(r.x - x, r.y - y);
    if (d < best) {
      best = d;
      near = { hue: r.traitMeans[T.hue], light: r.traitMeans[T.lightness], opt: r.traitMeans[T.thermalOpt], ins: r.traitMeans[T.insulation] };
    }
  }
  const c = sim.world.cellIndex(x, y);
  targets.thermalOpt = near ? near.opt : Math.max(-15, Math.min(35, sim.world.climateTemp(c, sim.climate) + LOCAL_COMFORT_OFFSET));
  if (near) targets.insulation = near.ins;
  if (ownLook) {
    // a colour clearly unlike the locals: opposite hue, opposite lightness
    targets.hue = (((near ? near.hue : 30) + 120 + sim.toolsRng.next() * 120) % 360 + 360) % 360;
    targets.lightness = near && near.light > 0.45 ? 0.22 + 0.08 * sim.toolsRng.next() : 0.68 + 0.08 * sim.toolsRng.next();
    targets.saturation = 0.55 + 0.2 * sim.toolsRng.next();
  }
  const template = templateFor(targets);
  const id = sim.species.newRoot(sim.tick, x, y, 'You introduced a new group of plant-eaters:', { origin: 'player' });
  sim.ledger.playerAdded += sim.population.spawnFounders(x, y, n, sim.toolsRng, sim.tick, id, template, undefined, true, PLAYER_GROUP_VARIATION);
  return {
    ok: true,
    message: ownLook
      ? `You added ${n} plant-eaters in the ${place(sim, x, y)}, with their own colouring: choosy animals will not mix with the species already there, so they compete as a separate species.`
      : `You added ${n} plant-eaters in the ${place(sim, x, y)}. They look like the animals already there, so they will interbreed and may be absorbed into that species.`,
  };
}

/**
 * Release creatures from the designer. Trait values are clamped to each trait's range and turned
 * into genes (templateFor); the group has low variation and starts as young adults, like other added
 * groups, and then evolves freely. The point budget is a rule of the designer screen, not of the world:
 * here every trait still has its real cost in energy.
 */
function spawnDesign(sim: Simulation, x: number, y: number, count: number, design: CreatureDesign): CommandResult {
  const swims = (design.traits.swimming ?? 0) >= 0.6;
  const b = BIOMES[sim.world.biome[sim.world.cellIndex(x, y)]];
  if (b.barrier || (b.water && !swims)) return { ok: false, message: swims ? 'Pick a spot that is not deep ocean or mountains.' : 'Pick a spot on land (only strong swimmers can start in water).' };
  const targets: Record<string, number> = {};
  for (const [key, v] of Object.entries(design.traits)) {
    const t = T[key];
    if (t === undefined || !Number.isFinite(v)) continue;
    const def = TRAITS[t];
    targets[key] = Math.min(def.max - (def.max - def.min) * 0.01, Math.max(def.min + (def.max - def.min) * 0.01, v));
  }
  const n = Math.max(1, Math.min(MAX_SPAWN, Math.round(count)));
  const id = sim.species.newRoot(sim.tick, x, y, 'You released a species of your own design:', { name: design.name, origin: 'designed' });
  sim.ledger.playerAdded += sim.population.spawnFounders(x, y, n, sim.toolsRng, sim.tick, id, templateFor(targets), undefined, true, PLAYER_GROUP_VARIATION);
  const rec = sim.species.get(id)!;
  return { ok: true, message: `You released ${n} ${rec.name} in the ${place(sim, x, y)}. From here on they evolve like everything else.` };
}

function invasive(sim: Simulation, fromSpecies: number, x: number, y: number, count: number): CommandResult {
  if (!onLand(sim, x, y)) return { ok: false, message: 'Pick a spot on land (not water or mountains).' };
  const s = sim.population.store;
  const members: number[] = [];
  for (let i = 0; i < s.end; i++) if (s.alive[i] && s.species[i] === fromSpecies) members.push(i);
  const rec = sim.species.get(fromSpecies);
  if (!rec || members.length === 0) return { ok: false, message: 'That species has no living members to copy.' };
  const n = Math.max(1, Math.min(MAX_SPAWN, Math.round(count)));
  const picks: number[] = [];
  for (let k = 0; k < n; k++) picks.push(members[sim.toolsRng.int(members.length)]);
  const meat = picks.filter((p) => s.trait(p, T.diet) > 0.5).length;
  sim.ledger.playerAdded += sim.population.spawnFounders(x, y, n, sim.toolsRng, sim.tick, fromSpecies, undefined, picks, true);
  return { ok: true, message: `You moved ${n} copies of ${rec.name}${meat > n / 2 ? ' (meat-eaters)' : ''} to the ${place(sim, x, y)}.` };
}

function cull(sim: Simulation, x: number, y: number, r: number): CommandResult {
  const s = sim.population.store;
  let n = 0;
  for (let i = 0; i < s.end; i++) {
    if (!s.alive[i]) continue;
    if (Math.hypot(s.x[i] - x, s.y[i] - y) <= r) {
      sim.population.kill(i, DeathCause.Culled, sim.ledger);
      n++;
    }
  }
  if (!n) return { ok: false, message: 'No creatures there.' };
  return { ok: true, message: `You removed ${n} creature${n === 1 ? '' : 's'} in the ${place(sim, x, y)}. Their bodies are left for scavengers.` };
}

function food(sim: Simulation, mode: 'add' | 'remove', x: number, y: number, r: number): CommandResult {
  const p = sim.plants;
  let moved = 0;
  forCells(sim, x, y, r, (c) => {
    if (mode === 'add') {
      const before = p.biomass[c];
      if (p.capacity[c] > before) {
        p.biomass[c] = p.capacity[c];
        // book the exact stored change so the ledger balances to the last bit
        moved += p.biomass[c] - before;
      }
    } else {
      moved += p.biomass[c];
      p.biomass[c] = 0;
    }
  });
  if (mode === 'add') sim.ledger.playerAdded += moved;
  else sim.ledger.playerRemoved += moved;
  if (moved <= 0) return { ok: false, message: mode === 'add' ? 'The plants there are already as full as they can be.' : 'There is no plant food there.' };
  return { ok: true, message: mode === 'add' ? `You filled the plants in the ${place(sim, x, y)} to capacity.` : `You cleared the plant food in the ${place(sim, x, y)}.` };
}
