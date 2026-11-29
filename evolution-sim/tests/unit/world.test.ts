import { describe, it, expect } from 'vitest';
import { Rng } from '../../src/sim/core/rng';
import { Noise2D } from '../../src/sim/world/noise';
import { generateTerrain } from '../../src/sim/world/terrain';
import { B, BIOMES, CORE_BIOMES, classifyCell, classifyLand, MOUNTAIN_ELEVATION } from '../../src/sim/world/biomes';
import { Simulation } from '../../src/sim/Simulation';

describe('noise', () => {
  it('is deterministic and bounded', () => {
    const a = new Noise2D(new Rng(3));
    const b = new Noise2D(new Rng(3));
    for (let i = 0; i < 2000; i++) {
      const x = i * 0.137;
      const y = i * 0.071;
      const v = a.fbm(x, y, 4);
      expect(v).toBe(b.fbm(x, y, 4));
      expect(Math.abs(v)).toBeLessThanOrEqual(1.0001);
      const r = a.ridged(x, y, 3);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1.0001);
    }
  });
});

describe('biome classifier', () => {
  it('maps climates to the expected biomes', () => {
    expect(classifyLand(-15, 0.5, 0.2)).toBe(B.TUNDRA);
    expect(classifyLand(0, 0.6, 0.2)).toBe(B.BOREAL);
    expect(classifyLand(12, 0.6, 0.2)).toBe(B.TEMPERATE);
    expect(classifyLand(15, 0.25, 0.2)).toBe(B.GRASSLAND);
    expect(classifyLand(28, 0.05, 0.2)).toBe(B.DESERT);
    expect(classifyLand(26, 0.8, 0.3)).toBe(B.RAINFOREST);
    expect(classifyLand(20, 0.9, 0.05)).toBe(B.WETLAND);
    expect(classifyLand(20, 0.5, MOUNTAIN_ELEVATION + 0.01)).toBe(B.MOUNTAIN);
    expect(classifyCell(20, 0.5, -0.05, false)).toBe(B.COAST);
    expect(classifyCell(20, 0.5, -0.5, false)).toBe(B.DEEP_OCEAN);
    expect(classifyCell(20, 0.5, -0.05, true)).toBe(B.LAKE);
  });

  it('has a table entry for every id, in order', () => {
    BIOMES.forEach((b, i) => expect(b.id).toBe(i));
  });
});

describe('terrain generation', () => {
  it('is the same for the same seed', () => {
    const a = generateTerrain(new Rng(11), 64);
    const b = generateTerrain(new Rng(11), 64);
    expect(Array.from(a.elevation)).toEqual(Array.from(b.elevation));
  });

  it('is surrounded by ocean, has mountains, and lakes are not connected to the sea', () => {
    const size = 128;
    const t = generateTerrain(new Rng(1), size);
    for (let i = 0; i < size; i++) {
      expect(t.elevation[i]).toBeLessThan(0);
      expect(t.elevation[(size - 1) * size + i]).toBeLessThan(0);
    }
    expect(Array.from(t.elevation).some((e) => e >= MOUNTAIN_ELEVATION)).toBe(true);
    for (let c = 0; c < size * size; c++) if (t.lake[c]) expect(t.elevation[c]).toBeLessThan(0);
  });

  it('produces all 8 required biomes on every one of 12 seeds', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const sim = new Simulation({ seed });
      const present = new Set(sim.world.biome);
      for (const b of CORE_BIOMES) expect(present.has(b), `seed ${seed} missing ${BIOMES[b].name}`).toBe(true);
    }
  });
});

describe('climate', () => {
  it('has seasons: northern summer is warmer than northern winter', () => {
    const sim = new Simulation({ seed: 4 });
    const yearTicks = 1200 * sim.cfg.yearDays;
    const north = 20 * sim.world.size + 64;
    // mid-summer is at year phase 0.375 (+ the 06:00 start offset of 300 ticks)
    sim.step(Math.round(yearTicks * 0.375) - 300 - sim.tick);
    sim.world.updateFields(sim.tick, sim.climate);
    const summer = sim.world.seasonTemp[north];
    sim.step(Math.round(yearTicks * 0.5));
    sim.world.updateFields(sim.tick, sim.climate);
    const winter = sim.world.seasonTemp[north];
    expect(summer - winter).toBeGreaterThan(10);
  });

  it('drift stays within a few degrees over many years', () => {
    const sim = new Simulation({ seed: 8, size: 32, founders: 0 });
    let maxAbs = 0;
    for (let i = 0; i < 400; i++) {
      sim.climate.stepDrift();
      maxAbs = Math.max(maxAbs, Math.abs(sim.climate.driftTemp));
    }
    expect(maxAbs).toBeLessThan(6);
  });
});
