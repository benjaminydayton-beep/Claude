import { describe, it, expect } from 'vitest';
import { Simulation } from '../../src/sim/Simulation';
import { mutuallyAcceptable, cueDistance2 } from '../../src/sim/creatures/mating';
import { T, TRAIT_COUNT } from '../../src/sim/traits/traits';
import { acceptanceRate } from '../../src/sim/species/species';

function members(sim: Simulation, species: number): number[] {
  const s = sim.population.store;
  const out: number[] = [];
  for (let i = 0; i < s.end; i++) if (s.alive[i] && s.species[i] === species) out.push(i);
  return out;
}

describe('mate recognition', () => {
  it('animals of one kind accept each other; hunters and grazers do not', () => {
    const sim = new Simulation({ seed: 71, founders: 0, predatorFounders: 0 });
    const grazers = sim.spawn(120, 120, 40);
    const hunters = sim.spawn(124, 120, 40, undefined, { diet: 0.85, size: 1.4, speed: 1.15 });
    const g = members(sim, grazers);
    const h = members(sim, hunters);
    expect(acceptanceRate(sim.population.store, g, g)).toBeGreaterThan(0.85);
    expect(acceptanceRate(sim.population.store, h, h)).toBeGreaterThan(0.85);
    expect(acceptanceRate(sim.population.store, g, h)).toBeLessThan(0.05);
    expect(cueDistance2(sim.population.store, g[0], g[0])).toBe(0);
  });

  it('an animal with no choosiness accepts anyone, even very different partners', () => {
    const sim = new Simulation({ seed: 72, founders: 0, predatorFounders: 0 });
    const a = members(sim, sim.spawn(120, 120, 5))[0];
    const b = members(sim, sim.spawn(124, 120, 5, undefined, { diet: 0.85 }))[0];
    const s = sim.population.store;
    s.traits[a * TRAIT_COUNT + T.choosiness] = 0;
    s.traits[b * TRAIT_COUNT + T.choosiness] = 0;
    expect(mutuallyAcceptable(s, a, b)).toBe(true);
    s.traits[b * TRAIT_COUNT + T.choosiness] = 1;
    expect(mutuallyAcceptable(s, a, b)).toBe(false);
  });

  it('two colour forms living together that no longer accept each other are recognised as two species', () => {
    const sim = new Simulation({ seed: 73, founders: 0, predatorFounders: 0 });
    const sp = sim.spawn(120, 120, 120);
    // same genes, but half of them look clearly darker: only the mate-choice route can split them
    const s = sim.population.store;
    members(sim, sp).forEach((i, k) => {
      if (k % 2) s.lab[i * 3] -= 0.3;
    });
    expect(sim.species.records.length).toBe(1);
    sim.species.update(s, sim.world, sim.tick);
    expect(sim.species.records.length).toBe(2);
    expect(sim.species.living().length).toBe(2);
    const split = sim.species.log.find((e) => e.kind === 'speciation');
    expect(split?.text).toContain('no longer accept each other as mates');
  });

  it('one interbreeding colour form is not split', () => {
    const sim = new Simulation({ seed: 74, founders: 0, predatorFounders: 0 });
    sim.spawn(120, 120, 120);
    sim.species.update(sim.population.store, sim.world, sim.tick);
    expect(sim.species.living().length).toBe(1);
  });

  it('plant-eaters added with their own colouring do not accept the locals as mates (and vice versa)', () => {
    const sim = new Simulation({ seed: 75, founders: 0, predatorFounders: 0 });
    const locals = sim.spawn(120, 120, 60);
    sim.species.update(sim.population.store, sim.world, sim.tick);
    expect(sim.apply({ kind: 'spawn', x: 124, y: 120, count: 30, ownLook: true }).ok).toBe(true);
    const newcomers = sim.species.records[sim.species.records.length - 1].id;
    const s = sim.population.store;
    expect(acceptanceRate(s, members(sim, locals), members(sim, newcomers))).toBeLessThan(0.1);
    expect(acceptanceRate(s, members(sim, newcomers), members(sim, newcomers))).toBeGreaterThan(0.8);
  });
});
