import { describe, it, expect } from 'vitest';
import { capacityOf, temperatureFactor } from '../../src/sim/ecology/plants';
import { Simulation } from '../../src/sim/Simulation';
import { BIOMES } from '../../src/sim/world/biomes';

describe('plants', () => {
  it('grow fastest in mild temperatures and not at all in deep cold', () => {
    expect(temperatureFactor(-20)).toBe(0);
    expect(temperatureFactor(20)).toBe(1);
    expect(temperatureFactor(2)).toBeGreaterThan(0);
    expect(temperatureFactor(2)).toBeLessThan(1);
    expect(temperatureFactor(45)).toBeLessThan(1);
  });

  it('capacity falls in drought and in winter', () => {
    const normal = capacityOf(60, 0.4, 0.4, 20, false);
    expect(normal).toBe(60);
    expect(capacityOf(60, 0.2, 0.4, 20, false)).toBeLessThan(normal);
    expect(capacityOf(60, 0.4, 0.4, -10, false)).toBeLessThan(normal);
  });

  it('regrow from bare ground towards capacity and never exceed it through growth', () => {
    const sim = new Simulation({ seed: 2, size: 64, founders: 0 });
    const p = sim.plants;
    // clear a patch of land and book the removal as player removal so the ledger stays honest
    let removed = 0;
    const patch: number[] = [];
    for (let c = 0; c < sim.world.cells; c++) {
      if (!BIOMES[sim.world.biome[c]].water && p.capacity[c] > 20 && patch.length < 50) {
        patch.push(c);
        removed += p.biomass[c];
        p.biomass[c] = 0;
      }
    }
    sim.ledger.playerRemoved += removed;
    expect(patch.length).toBe(50);
    sim.step(4000);
    let regrown = 0;
    for (const c of patch) {
      regrown += p.biomass[c];
      expect(p.biomass[c]).toBeLessThanOrEqual(p.capacity[c] + 1e-6 + 0.05 * p.capacity[c]);
    }
    expect(regrown).toBeGreaterThan(0);
    expect(Math.abs(sim.ledgerError())).toBeLessThan(1e-6);
  });
});
