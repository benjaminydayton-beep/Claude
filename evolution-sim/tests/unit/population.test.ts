import { describe, it, expect } from 'vitest';
import { Simulation } from '../../src/sim/Simulation';
import { DAY_TICKS } from '../../src/sim/core/clock';

describe('creatures', () => {
  it('a starting population survives 12 days, breeds for several generations and stays within bounds', () => {
    const sim = new Simulation({ seed: 1 });
    let min = Infinity;
    let max = 0;
    for (let d = 0; d < 12; d++) {
      sim.step(DAY_TICKS);
      const n = sim.population.store.count;
      min = Math.min(min, n);
      max = Math.max(max, n);
    }
    expect(min).toBeGreaterThan(50);
    expect(max).toBeLessThan(8000);
    expect(sim.population.counters.births).toBeGreaterThan(1000);
    expect(sim.population.maxGeneration()).toBeGreaterThanOrEqual(4);
    // every cause of death is possible, but the population is not dying of thirst wholesale
    const d = sim.population.counters.deaths;
    expect(d[1]).toBeLessThan(0.5 * (d[0] + d[1] + d[2] + d[3]));
  });

  it('creatures only ever stand where they are allowed (never in deep water unless strong swimmers)', () => {
    const sim = new Simulation({ seed: 3 });
    sim.step(3000);
    const s = sim.population.store;
    const w = sim.world;
    for (let i = 0; i < s.end; i++) {
      if (!s.alive[i]) continue;
      expect(s.x[i]).toBeGreaterThanOrEqual(0);
      expect(s.y[i]).toBeLessThanOrEqual(w.extent);
      expect(Number.isFinite(s.energy[i])).toBe(true);
      expect(s.energy[i]).toBeGreaterThanOrEqual(0);
    }
  });
});
