import { describe, it, expect } from 'vitest';
import { Rng } from '../../src/sim/core/rng';
import { CreatureStore } from '../../src/sim/creatures/store';
import { makeFounder, express } from '../../src/sim/genetics/genetics';
import { GENE_COUNT } from '../../src/sim/traits/traits';
import { SpeciesTracker, twoMeans, centroidDistance, SPLIT_DISTANCE } from '../../src/sim/species/species';
import { hybridViability, COMPATIBLE_DISTANCE, ISOLATION_DISTANCE } from '../../src/sim/creatures/population';
import { Simulation } from '../../src/sim/Simulation';

/** A fake world: everything is one biome. Only what the tracker reads is provided. */
function fakeWorld(): Parameters<SpeciesTracker['update']>[1] {
  return { biome: new Uint8Array(1).fill(3), cellIndex: () => 0 } as unknown as Parameters<SpeciesTracker['update']>[1];
}

/** n creatures of species `sp` whose genes are founders shifted by `offset` on every gene. */
function group(s: CreatureStore, rng: Rng, n: number, offset: number, sp: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const i = s.allocate();
    makeFounder(s, i, rng);
    for (let g = 0; g < GENE_COUNT * 2; g++) s.genome[i * GENE_COUNT * 2 + g] += offset;
    express(s, i);
    s.species[i] = sp;
    out.push(i);
  }
  return out;
}

describe('species clustering', () => {
  it('splits a species made of two clearly different groups, and names the new one', () => {
    const rng = new Rng(1);
    const s = new CreatureStore(256);
    const t = new SpeciesTracker(new Rng(2));
    const root = t.newRoot(0, 0, 0);
    const a = group(s, rng, 60, -0.25, root);
    const b = group(s, rng, 60, +0.25, root);
    t.update(s, fakeWorld(), 300);
    expect(t.records.length).toBe(2);
    const child = t.records[1];
    expect(child.parentId).toBe(root);
    expect(child.name.split(' ').length).toBeGreaterThanOrEqual(2);
    // each original group ends up entirely in one species
    const spA = new Set(a.map((i) => s.species[i]));
    const spB = new Set(b.map((i) => s.species[i]));
    expect(spA.size).toBe(1);
    expect(spB.size).toBe(1);
    expect([...spA][0]).not.toBe([...spB][0]);
    expect(t.log.some((e) => e.kind === 'speciation')).toBe(true);
  });

  it('does not split one well-mixed population, however large', () => {
    const rng = new Rng(3);
    const s = new CreatureStore(1024);
    const t = new SpeciesTracker(new Rng(4));
    const root = t.newRoot(0, 0, 0);
    group(s, rng, 600, 0, root);
    t.update(s, fakeWorld(), 300);
    t.update(s, fakeWorld(), 600);
    expect(t.records.length).toBe(1);
    const split = twoMeans(s, Array.from({ length: 600 }, (_, k) => k))!;
    expect(centroidDistance(split[2], split[3])).toBeLessThan(SPLIT_DISTANCE / 2);
  });

  it('records extinction when the last member dies', () => {
    const rng = new Rng(5);
    const s = new CreatureStore(64);
    const t = new SpeciesTracker(new Rng(6));
    const root = t.newRoot(0, 0, 0);
    const g = group(s, rng, 10, 0, root);
    t.update(s, fakeWorld(), 300);
    for (const i of g) s.release(i);
    t.update(s, fakeWorld(), 600);
    expect(t.get(root)!.extinctTick).toBe(600);
    expect(t.log.some((e) => e.kind === 'extinction')).toBe(true);
  });

  it('hybrid viability falls from 1 to 0 between the compatible and isolation distances', () => {
    expect(hybridViability(0)).toBe(1);
    expect(hybridViability(COMPATIBLE_DISTANCE)).toBe(1);
    expect(hybridViability((COMPATIBLE_DISTANCE + ISOLATION_DISTANCE) / 2)).toBeCloseTo(0.5, 5);
    expect(hybridViability(ISOLATION_DISTANCE)).toBe(0);
    expect(hybridViability(10)).toBe(0);
  });

  it('species history and names are deterministic for a seed', () => {
    const run = (): string => {
      const sim = new Simulation({ seed: 21, size: 64 });
      sim.step(1500);
      return sim.species.records.map((r) => `${r.name}:${r.population}`).join('|') + sim.hash();
    };
    expect(run()).toBe(run());
  });
});
