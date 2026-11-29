import { describe, it, expect } from 'vitest';
import { Simulation } from '../../src/sim/Simulation';

describe('energy conservation', () => {
  it('the ledger balances at every checkpoint over 20,000 ticks with plants and creatures', () => {
    const sim = new Simulation({ seed: 77 });
    let worst = 0;
    for (let i = 0; i < 200; i++) {
      sim.step(100);
      worst = Math.max(worst, Math.abs(sim.ledgerError()));
    }
    // floating-point rounding only: far below one millionth of the total stock
    expect(worst).toBeLessThan(1e-6 * sim.ledger.initial);
    expect(sim.ledger.sunlightIn).toBeGreaterThan(0);
    expect(sim.ledger.metabolism).toBeGreaterThan(0);
    expect(sim.ledger.digestionLoss).toBeGreaterThan(0);
    expect(sim.ledger.decay).toBeGreaterThan(0); // carcasses rot
    expect(sim.ledger.deathLoss).toBeGreaterThanOrEqual(0); // only failed hybrid young land here
  });

  it('with no food anywhere (no plants, no carcasses), no creature ever gains energy (it can only spend or pass it to young)', () => {
    const sim = new Simulation({ seed: 12, founders: 300 });
    const p = sim.plants;
    sim.ledger.playerRemoved += p.total();
    p.biomass.fill(0);
    // freeze plant growth for this test
    (p as unknown as { step: () => void }).step = () => {};
    // and take every carcass away as soon as it appears (booked as removed by the "player")
    (sim.corpses as unknown as { add: (x: number, y: number, e: number, l: typeof sim.ledger) => void }).add = (_x, _y, e, l) => {
      l.playerRemoved += e;
    };
    const s = sim.population.store;
    for (let t = 0; t < 1500; t++) {
      const before = new Map<number, number>();
      for (let i = 0; i < s.end; i++) if (s.alive[i]) before.set(s.id[i], s.energy[i] + s.body[i]);
      sim.step(1);
      for (let i = 0; i < s.end; i++) {
        if (!s.alive[i]) continue;
        const b = before.get(s.id[i]);
        if (b === undefined) continue; // born this tick (energy came from the parents)
        expect(s.energy[i] + s.body[i]).toBeLessThanOrEqual(b + 1e-9);
      }
    }
    expect(Math.abs(sim.ledgerError())).toBeLessThan(1e-6 * sim.ledger.initial);
  });

  it('no plant cell or creature ever holds negative or NaN energy', () => {
    const sim = new Simulation({ seed: 5 });
    sim.step(8000);
    for (const v of sim.plants.biomass) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
    }
    const s = sim.population.store;
    for (let i = 0; i < s.end; i++) {
      if (!s.alive[i]) continue;
      expect(Number.isFinite(s.energy[i] + s.body[i])).toBe(true);
      expect(s.energy[i]).toBeGreaterThanOrEqual(0);
      expect(s.body[i]).toBeGreaterThan(0);
    }
  });
});
