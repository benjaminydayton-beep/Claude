import { describe, it, expect } from 'vitest';
import { layoutTree, populationAt } from '../../src/ui/phylo';
import { Simulation } from '../../src/sim/Simulation';

describe('family tree layout', () => {
  it('puts children below their parent in founding order, joined to the parent row', () => {
    const nodes = layoutTree(
      [
        { id: 1, parentId: null, foundedTick: 0, extinctTick: null },
        { id: 2, parentId: 1, foundedTick: 500, extinctTick: 900 },
        { id: 3, parentId: 1, foundedTick: 300, extinctTick: null },
        { id: 4, parentId: 3, foundedTick: 700, extinctTick: null },
        { id: 5, parentId: null, foundedTick: 100, extinctTick: null },
      ],
      1000,
    );
    expect(nodes.map((n) => n.id)).toEqual([1, 3, 4, 2, 5]);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    expect(byId.get(3)!.parentRow).toBe(byId.get(1)!.row);
    expect(byId.get(4)!.parentRow).toBe(byId.get(3)!.row);
    expect(byId.get(5)!.parentRow).toBe(-1);
    expect(byId.get(2)!.end).toBe(900); // extinct: line stops there
    expect(byId.get(1)!.end).toBe(1000); // alive: line runs to now
  });

  it('treats a species whose parent is missing as an original lineage', () => {
    const nodes = layoutTree([{ id: 7, parentId: 99, foundedTick: 10, extinctTick: null }], 50);
    expect(nodes[0].parentRow).toBe(-1);
  });

  it('reads population at a time from a history', () => {
    const h = [0, 10, 100, 20, 200, 5];
    expect(populationAt(h, 0)).toBe(10);
    expect(populationAt(h, 150)).toBe(20);
    expect(populationAt(h, 999)).toBe(5);
  });
});

describe('trait histogram', () => {
  it('counts every creature once, and a species histogram is a subset of the whole', () => {
    const sim = new Simulation({ seed: 4, size: 64, founders: 200 });
    sim.step(600);
    const all = sim.traitHistogram(0, 'size');
    expect(all.counts.reduce((a, b) => a + b, 0)).toBe(sim.population.store.count);
    expect(all.allCounts).toEqual(all.counts);
    const sp = sim.species.living()[0].id;
    const one = sim.traitHistogram(sp, 'size');
    one.counts.forEach((c, i) => expect(c).toBeLessThanOrEqual(one.allCounts[i]));
    expect(one.n).toBe(sim.species.get(sp)!.population > 0 ? one.counts.reduce((a, b) => a + b, 0) : 0);
    expect(one.min).toBeLessThan(one.max);
  });
});
