import { describe, it, expect } from 'vitest';
import { Simulation } from '../../src/sim/Simulation';

describe('energy conservation', () => {
  it('the ledger balances at every checkpoint over 20,000 ticks (2+ years of seasons and drift)', () => {
    const sim = new Simulation({ seed: 77 });
    let worst = 0;
    for (let i = 0; i < 200; i++) {
      sim.step(100);
      worst = Math.max(worst, Math.abs(sim.ledgerError()));
    }
    // floating-point rounding only: far below one millionth of the total stock
    expect(worst).toBeLessThan(1e-6 * sim.ledger.initial);
    expect(sim.ledger.sunlightIn).toBeGreaterThan(0);
    expect(sim.ledger.plantDieoff).toBeGreaterThan(0);
  });

  it('no plant cell ever goes negative or becomes NaN', () => {
    const sim = new Simulation({ seed: 5 });
    sim.step(12000);
    for (const v of sim.plants.biomass) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
    }
  });
});
