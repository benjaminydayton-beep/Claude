import { describe, it, expect } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Simulation } from '../../src/sim/Simulation';
import { T } from '../../src/sim/traits/traits';
import { DAY_TICKS } from '../../src/sim/core/clock';
import { twoClimates } from '../helpers/worlds';

/**
 * THE KEY TEST. One species of identical founders is placed in a cold half and a hot half of a
 * test world, separated by mountains. Nothing in the code says "cold creatures should prefer cold".
 * After ~20 sim-days (about a dozen generations), the hot half must prefer clearly warmer
 * temperatures than the cold half, by much more than the same setup produces by chance when both
 * halves have the SAME temperature (the random-drift baseline).
 */
const DAYS = 20;
const SIZE = 64;
const COLD = 9;
const HOT = 25;
const SEEDS = [1, 2, 3];

interface Result {
  coldOpt: number;
  hotOpt: number;
  coldIns: number;
  hotIns: number;
  coldN: number;
  hotN: number;
}

function run(seed: number, westT: number, eastT: number): Result {
  const sim = new Simulation({ seed, size: SIZE, founders: 0, editWorld: twoClimates(westT, eastT, 0.6) });
  const e = sim.world.extent;
  const id = sim.spawn(e * 0.25, e * 0.5, 120);
  sim.spawn(e * 0.75, e * 0.5, 120, id);
  sim.step(DAYS * DAY_TICKS);
  const s = sim.population.store;
  const r = { coldOpt: 0, hotOpt: 0, coldIns: 0, hotIns: 0, coldN: 0, hotN: 0 };
  for (let i = 0; i < s.end; i++) {
    if (!s.alive[i]) continue;
    if (s.x[i] < e / 2) {
      r.coldN++;
      r.coldOpt += s.trait(i, T.thermalOpt);
      r.coldIns += s.trait(i, T.insulation);
    } else {
      r.hotN++;
      r.hotOpt += s.trait(i, T.thermalOpt);
      r.hotIns += s.trait(i, T.insulation);
    }
  }
  r.coldOpt /= Math.max(1, r.coldN);
  r.hotOpt /= Math.max(1, r.hotN);
  r.coldIns /= Math.max(1, r.coldN);
  r.hotIns /= Math.max(1, r.hotN);
  return r;
}

const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
const sd = (v: number[]): number => Math.sqrt(mean(v.map((x) => (x - mean(v)) ** 2)));

describe('evolution: temperature adaptation', () => {
  it(`cold and hot populations diverge in preferred temperature, beyond random drift (${SEEDS.length} seeds each)`, () => {
    const treated = SEEDS.map((seed) => run(seed, COLD, HOT));
    const control = SEEDS.map((seed) => run(seed, (COLD + HOT) / 2, (COLD + HOT) / 2));
    const diffs = treated.map((r) => r.hotOpt - r.coldOpt);
    const drift = control.map((r) => Math.abs(r.hotOpt - r.coldOpt));
    const threshold = mean(drift) + 3 * Math.max(0.5, sd(drift));
    const summary = {
      divergenceC: diffs.map((d) => +d.toFixed(2)),
      driftBaselineC: drift.map((d) => +d.toFixed(2)),
      thresholdC: +threshold.toFixed(2),
      insulationColdVsHot: treated.map((r) => `${r.coldIns.toFixed(3)} vs ${r.hotIns.toFixed(3)}`),
      populations: treated.map((r) => `${r.coldN} cold / ${r.hotN} hot`),
    };
    mkdirSync('reports', { recursive: true });
    writeFileSync('reports/thermal.json', JSON.stringify(summary, null, 2));
    for (const r of treated) {
      expect(r.coldN, 'cold population survived').toBeGreaterThan(10);
      expect(r.hotN, 'hot population survived').toBeGreaterThan(10);
    }
    // every seed diverges in the right direction...
    for (const d of diffs) expect(d).toBeGreaterThan(0);
    // ...and on average by far more than chance
    expect(mean(diffs)).toBeGreaterThan(threshold);
  });
});
