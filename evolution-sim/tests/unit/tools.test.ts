import { describe, it, expect } from 'vitest';
import { Simulation } from '../../src/sim/Simulation';
import { Session } from '../../src/sim/Session';
import { deepClone } from '../../src/sim/core/snapshot';
import { B, BIOMES, MOUNTAIN_ELEVATION } from '../../src/sim/world/biomes';
import { DAY_TICKS } from '../../src/sim/core/clock';
import { DeathCause } from '../../src/sim/creatures/store';
import { GENE_COUNT, T } from '../../src/sim/traits/traits';
import { CRATER_RADIUS } from '../../src/sim/tools/tools';
import type { Command } from '../../src/sim/tools/commands';

/** Centre (metres) of a land cell with the most land around it, for placing brushes. */
function landSpot(sim: Simulation): { x: number; y: number } {
  const w = sim.world;
  let best = 0;
  let bestScore = -1;
  for (let y = 10; y < w.size - 10; y += 2) {
    for (let x = 10; x < w.size - 10; x += 2) {
      let score = 0;
      for (let dy = -6; dy <= 6; dy += 2) {
        for (let dx = -6; dx <= 6; dx += 2) {
          const b = BIOMES[w.biome[(y + dy) * w.size + x + dx]];
          if (!b.water && !b.barrier && w.elevation[(y + dy) * w.size + x + dx] < 0.4) score++;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        best = y * w.size + x;
      }
    }
  }
  return { x: ((best % w.size) + 0.5) * w.cellSize, y: (Math.floor(best / w.size) + 0.5) * w.cellSize };
}

function aliveWithin(sim: Simulation, x: number, y: number, r: number): number {
  const s = sim.population.store;
  let n = 0;
  for (let i = 0; i < s.end; i++) if (s.alive[i] && Math.hypot(s.x[i] - x, s.y[i] - y) <= r) n++;
  return n;
}

describe('undo snapshots', () => {
  it('a copy of the world runs exactly like the original, and running one never changes the other', () => {
    const a = new Simulation({ seed: 21 });
    a.step(1500);
    const b = deepClone(a);
    expect(b.hash()).toBe(a.hash());
    expect(b.population.store.x).not.toBe(a.population.store.x);
    a.step(800);
    const fresh = new Simulation({ seed: 21 });
    fresh.step(2300);
    expect(a.hash()).toBe(fresh.hash());
    // b was not touched by running a
    b.step(800);
    expect(b.hash()).toBe(a.hash());
  });

  it('undo puts the world back exactly as it was before the action, rewinding time', () => {
    const s = new Session({ seed: 22 });
    s.step(1200);
    const before = s.sim.hash();
    const tick = s.sim.tick;
    const p = landSpot(s.sim);
    expect(s.run({ kind: 'event', event: 'meteor', x: p.x, y: p.y }).ok).toBe(true);
    s.step(600);
    const u = s.undo();
    expect(u).toEqual({ label: 'meteor', rewoundTicks: 600 });
    expect(s.sim.tick).toBe(tick);
    expect(s.sim.hash()).toBe(before);
    expect(s.undo()).toBeNull();
  });

  it('keeps the last 5 actions, and one brush drag is one undo step', () => {
    const s = new Session({ seed: 23 });
    const p = landSpot(s.sim);
    for (let k = 0; k < 4; k++) s.run({ kind: 'terraform', mode: 'raise', x: p.x, y: p.y, radius: 8, stroke: 1 });
    expect(s.undoList().length).toBe(1);
    for (let k = 0; k < 7; k++) s.run({ kind: 'terraform', mode: 'raise', x: p.x, y: p.y, radius: 8, stroke: 10 + k });
    expect(s.undoList().length).toBe(Session.UNDO_LIMIT);
  });
});

describe('player tools', () => {
  it('raise, lower, mountain wall: change heights and biomes; temperature follows altitude', () => {
    const sim = new Simulation({ seed: 31, founders: 0 });
    const p = landSpot(sim);
    const c = sim.world.cellIndex(p.x, p.y);
    const e0 = sim.world.elevation[c];
    const t0 = sim.world.baseTemp[c];
    sim.apply({ kind: 'terraform', mode: 'raise', x: p.x, y: p.y, radius: 8 });
    expect(sim.world.elevation[c]).toBeGreaterThan(e0 + 0.05);
    expect(sim.world.baseTemp[c]).toBeLessThan(t0);
    sim.apply({ kind: 'terraform', mode: 'wall', x: p.x, y: p.y, radius: 8 });
    expect(sim.world.elevation[c]).toBeGreaterThan(MOUNTAIN_ELEVATION);
    expect(sim.world.biome[c]).toBe(B.MOUNTAIN);
    const v = sim.world.terrainVersion;
    sim.apply({ kind: 'terraform', mode: 'lower', x: p.x, y: p.y, radius: 8 });
    expect(sim.world.terrainVersion).toBe(v + 1);
  });

  it('add water makes a lake you can drink from; draining it makes land again', () => {
    const sim = new Simulation({ seed: 32, founders: 0 });
    const p = landSpot(sim);
    const c = sim.world.cellIndex(p.x, p.y);
    sim.apply({ kind: 'water', mode: 'add', x: p.x, y: p.y, radius: 8 });
    expect(sim.world.elevation[c]).toBeLessThan(0);
    expect(sim.world.lake[c]).toBe(1);
    expect(sim.world.biome[c]).toBe(B.LAKE);
    expect(sim.water.freshDist[c]).toBe(0);
    sim.apply({ kind: 'water', mode: 'remove', x: p.x, y: p.y, radius: 8 });
    expect(sim.world.elevation[c]).toBeGreaterThan(0);
    expect(BIOMES[sim.world.biome[c]].water).toBe(false);
  });

  it('painting a biome gives the cells its climate, so they become that biome', () => {
    const sim = new Simulation({ seed: 33, founders: 0 });
    const p = landSpot(sim);
    for (const b of [B.DESERT, B.TUNDRA, B.RAINFOREST, B.WETLAND]) {
      expect(sim.apply({ kind: 'paintBiome', biome: b, x: p.x, y: p.y, radius: 6 }).ok).toBe(true);
      expect(sim.world.biome[sim.world.cellIndex(p.x, p.y)]).toBe(b);
    }
    expect(sim.apply({ kind: 'paintBiome', biome: B.MOUNTAIN, x: p.x, y: p.y, radius: 6 }).ok).toBe(false);
  });

  it('climate controls shift temperature and change the season speed without the season jumping', () => {
    const sim = new Simulation({ seed: 34, founders: 0 });
    sim.step(300);
    const c = sim.world.cellIndex(128, 128);
    sim.apply({ kind: 'climate', globalTemp: 0 });
    const t0 = sim.world.seasonTemp[c];
    sim.apply({ kind: 'climate', globalTemp: -10 });
    expect(sim.world.seasonTemp[c]).toBeCloseTo(t0 - 10, 4);
    const phase = sim.calendar().yearPhase;
    sim.apply({ kind: 'climate', yearDays: 4 });
    expect(sim.calendar().yearPhase).toBeCloseTo(phase, 9);
    sim.step(DAY_TICKS);
    // a 4-day year: one day = a quarter of the year
    expect(sim.calendar().yearPhase - phase).toBeCloseTo(0.25, 6);
  });

  it('meteor: a crater, deaths inside it, then a dust winter', () => {
    const sim = new Simulation({ seed: 35 });
    sim.step(200);
    const s = sim.population.store;
    let i = 0;
    while (!s.alive[i]) i++;
    const x = s.x[i];
    const y = s.y[i];
    expect(aliveWithin(sim, x, y, CRATER_RADIUS)).toBeGreaterThan(0);
    const c = sim.world.cellIndex(x, y);
    const e0 = sim.world.elevation[c];
    const r = sim.apply({ kind: 'event', event: 'meteor', x, y });
    expect(r.ok).toBe(true);
    expect(aliveWithin(sim, x, y, CRATER_RADIUS)).toBe(0);
    expect(sim.population.counters.deaths[DeathCause.Meteor]).toBeGreaterThan(0);
    expect(sim.world.elevation[c]).toBeLessThan(e0 - 0.2);
    expect(sim.plants.biomass[c]).toBe(0);
    sim.step(DAY_TICKS);
    expect(sim.climate.eventShortTemp).toBeLessThan(-3.5);
    expect(sim.plants.growthFactor).toBeLessThan(0.7);
    sim.step(2 * DAY_TICKS);
    expect(sim.events.active.length).toBe(0);
    expect(sim.climate.eventShortTemp).toBe(0);
    expect(sim.plants.growthFactor).toBe(1);
  });

  it('ice age cools the world by 12 °C at its height, then the world recovers', () => {
    const sim = new Simulation({ seed: 36, founders: 0 });
    const base = sim.climate.longTermTempShift();
    sim.apply({ kind: 'event', event: 'iceAge' });
    sim.step(4 * DAY_TICKS);
    expect(sim.climate.eventLongTemp).toBeCloseTo(-12, 5);
    expect(sim.climate.longTermTempShift() - base).toBeLessThan(-10);
    sim.step(9 * DAY_TICKS);
    expect(sim.climate.eventLongTemp).toBe(0);
  });

  it('drought halves moisture; a food boom raises plant capacity by 80 %', () => {
    const sim = new Simulation({ seed: 37, founders: 0 });
    sim.step(DAY_TICKS);
    const c = sim.world.cellIndex(128, 128);
    const m0 = sim.world.moisture[c];
    sim.apply({ kind: 'event', event: 'drought' });
    sim.step(DAY_TICKS);
    expect(sim.world.moisture[c]).toBeLessThan(m0 * 0.6);
    const sim2 = new Simulation({ seed: 37, founders: 0 });
    sim2.step(DAY_TICKS);
    sim2.apply({ kind: 'event', event: 'foodBoom' });
    sim2.step(DAY_TICKS);
    expect(sim2.plants.capacityFactor).toBeCloseTo(1.8, 6);
  });

  it('plague: infects creatures, spreads by contact, kills some, survivors become immune', () => {
    const sim = new Simulation({ seed: 38 });
    sim.step(600);
    const r = sim.apply({ kind: 'event', event: 'plague' });
    expect(r.ok).toBe(true);
    const s = sim.population.store;
    let ill = 0;
    for (let i = 0; i < s.end; i++) if (s.alive[i] && s.infected[i] > 0) ill++;
    expect(ill).toBe(6);
    let everIll = new Set<number>();
    for (let k = 0; k < 30; k++) {
      sim.step(100);
      for (let i = 0; i < s.end; i++) if (s.alive[i] && s.infected[i] > 0) everIll.add(s.id[i]);
    }
    expect(everIll.size).toBeGreaterThan(12);
    expect(sim.population.counters.deaths[DeathCause.Plague]).toBeGreaterThan(0);
    let immune = 0;
    for (let i = 0; i < s.end; i++) if (s.alive[i] && s.immune[i] > 0) immune++;
    expect(immune).toBeGreaterThan(0);
  });

  it('add creatures: a new group on land (new species); refused on water', () => {
    const sim = new Simulation({ seed: 39, founders: 0 });
    const p = landSpot(sim);
    const before = sim.species.records.length;
    expect(sim.apply({ kind: 'spawn', x: p.x, y: p.y, count: 15 }).ok).toBe(true);
    expect(sim.population.store.count).toBe(15);
    expect(sim.species.records.length).toBe(before + 1);
    expect(sim.ledger.playerAdded).toBeGreaterThan(0);
    expect(sim.apply({ kind: 'spawn', x: 2, y: 2, count: 15 }).ok).toBe(false);
  });

  it('invasive species: newcomers are exact genetic copies of members of the chosen species', () => {
    const sim = new Simulation({ seed: 40 });
    sim.step(200);
    const s = sim.population.store;
    const sp = sim.species.living()[0].id;
    const genomes = new Set<string>();
    for (let i = 0; i < s.end; i++) if (s.alive[i] && s.species[i] === sp) genomes.add(Array.from(s.genome.subarray(i * GENE_COUNT * 2, (i + 1) * GENE_COUNT * 2)).join(','));
    const startId = s.nextId;
    const p = landSpot(sim);
    expect(sim.apply({ kind: 'invasive', fromSpecies: sp, x: p.x, y: p.y, count: 10 }).ok).toBe(true);
    let copies = 0;
    for (let i = 0; i < s.end; i++) {
      if (!s.alive[i] || s.id[i] < startId) continue;
      expect(s.species[i]).toBe(sp);
      expect(genomes.has(Array.from(s.genome.subarray(i * GENE_COUNT * 2, (i + 1) * GENE_COUNT * 2)).join(','))).toBe(true);
      copies++;
    }
    expect(copies).toBe(10);
  });

  it('cull removes every creature in the circle and leaves their bodies as corpses', () => {
    const sim = new Simulation({ seed: 41 });
    sim.step(200);
    const s = sim.population.store;
    let i = 0;
    while (!s.alive[i]) i++;
    const n = aliveWithin(sim, s.x[i], s.y[i], 10);
    const corpses = sim.corpses.count;
    const stock = sim.energyStock();
    expect(sim.apply({ kind: 'cull', x: s.x[i], y: s.y[i], radius: 10 }).ok).toBe(true);
    expect(aliveWithin(sim, s.x[i], s.y[i], 10)).toBe(0);
    expect(sim.corpses.count).toBeGreaterThan(corpses);
    expect(sim.population.counters.deaths[DeathCause.Culled]).toBe(n);
    expect(sim.energyStock()).toBeCloseTo(stock, 6);
  });

  it('add and remove food fill or clear the plants in the circle, booked as player energy', () => {
    const sim = new Simulation({ seed: 42, founders: 0 });
    const p = landSpot(sim);
    const c = sim.world.cellIndex(p.x, p.y);
    sim.apply({ kind: 'food', mode: 'add', x: p.x, y: p.y, radius: 8 });
    expect(sim.plants.biomass[c]).toBeCloseTo(sim.plants.capacity[c], 4);
    expect(sim.ledger.playerAdded).toBeGreaterThan(0);
    sim.apply({ kind: 'food', mode: 'remove', x: p.x, y: p.y, radius: 8 });
    expect(sim.plants.biomass[c]).toBe(0);
    expect(sim.ledger.playerRemoved).toBeGreaterThan(0);
  });
});

describe('player tools: energy and determinism', () => {
  const p = { x: 128, y: 128 };
  const plan: [number, Command][] = [
    [300, { kind: 'event', event: 'meteor', x: 110, y: 130 }],
    [350, { kind: 'terraform', mode: 'raise', x: p.x, y: p.y, radius: 10, stroke: 1 }],
    [351, { kind: 'terraform', mode: 'raise', x: p.x + 2, y: p.y, radius: 10, stroke: 1 }],
    [400, { kind: 'water', mode: 'add', x: 140, y: 100, radius: 8 }],
    [450, { kind: 'paintBiome', biome: B.DESERT, x: 100, y: 100, radius: 10 }],
    [500, { kind: 'climate', globalTemp: 4, globalRain: -0.1, yearDays: 6 }],
    [550, { kind: 'event', event: 'plague' }],
    [600, { kind: 'event', event: 'drought' }],
    [650, { kind: 'event', event: 'foodBoom' }],
    [700, { kind: 'event', event: 'warming' }],
    [750, { kind: 'spawn', x: 130, y: 130, count: 20 }],
    [800, { kind: 'invasive', fromSpecies: 1, x: 120, y: 140, count: 10 }],
    [850, { kind: 'cull', x: 128, y: 128, radius: 8 }],
    [900, { kind: 'food', mode: 'add', x: 128, y: 128, radius: 12 }],
    [950, { kind: 'food', mode: 'remove', x: 100, y: 140, radius: 12 }],
  ];

  function play(seed: number): Session {
    const s = new Session({ seed });
    for (const [tick, cmd] of plan) {
      s.step(tick - s.sim.tick);
      s.run(cmd);
      expect(Math.abs(s.sim.ledgerError())).toBeLessThan(1e-6 * s.sim.ledger.initial);
    }
    s.step(1500);
    return s;
  }

  it('no tool creates or destroys energy off the books', () => {
    const s = play(51);
    expect(Math.abs(s.sim.ledgerError())).toBeLessThan(1e-6 * s.sim.ledger.initial);
    expect(s.sim.ledger.playerAdded).toBeGreaterThan(0);
    expect(s.sim.ledger.playerRemoved).toBeGreaterThan(0);
  });

  it('same seed + same commands = identical world, and replaying the command log reproduces it', () => {
    const a = play(52);
    const b = play(52);
    expect(a.sim.hash()).toBe(b.sim.hash());
    expect(Session.replay({ seed: 52 }, a.log, a.sim.tick).hash()).toBe(a.sim.hash());
  });

  it('a designed creature: released with its traits, its name, as a designed species; refused in water unless it swims', () => {
    const sim = new Simulation({ seed: 81, founders: 0, predatorFounders: 0 });
    const p = landSpot(sim);
    const r = sim.apply({ kind: 'spawn', x: p.x, y: p.y, count: 12, design: { name: 'Venator rapidus', traits: { diet: 0.85, speed: 1.3, size: 1.4, hue: 15, lightness: 0.32, defense: 99 } } });
    expect(r.ok).toBe(true);
    const rec = sim.species.records[sim.species.records.length - 1];
    expect(rec.name).toBe('Venator rapidus');
    expect(rec.origin).toBe('designed');
    const s = sim.population.store;
    let n = 0;
    let diet = 0;
    let speed = 0;
    let defense = 0;
    for (let i = 0; i < s.end; i++) {
      if (!s.alive[i]) continue;
      n++;
      diet += s.trait(i, T.diet);
      speed += s.trait(i, T.speed);
      defense += s.trait(i, T.defense);
    }
    expect(n).toBe(12);
    expect(diet / n).toBeGreaterThan(0.75);
    expect(speed / n).toBeGreaterThan(1.15);
    // out-of-range values are clamped to the trait's range, never beyond
    expect(defense / n).toBeLessThanOrEqual(1);
    expect(defense / n).toBeGreaterThan(0.8);
    expect(sim.apply({ kind: 'spawn', x: 2, y: 2, count: 5, design: { name: 'Landlubber', traits: {} } }).ok).toBe(false);
  });
});
