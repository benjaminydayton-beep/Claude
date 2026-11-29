import { describe, it, expect, beforeAll } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { predationRuns } from '../helpers/parallel';
import type { PreyStats } from '../helpers/predation';

/**
 * EVOLUTION TESTS: predation and camouflage.
 * One species of base-template plant-eaters lives in a forest test world. In the treatment runs,
 * meat-eaters hunt them from day 6 (kept at 24 or more by steady immigration); the control runs are
 * identical with no predators. Nothing in the code tells prey what to become.
 *  - Camouflage: under predation, prey colours must come to match the forest palette better
 *    than in the control, on every seed, by more than seed-to-seed chance variation allows.
 *  - Predation: prey must evolve more armour/toxins or more speed than in the control.
 */
const SEEDS = [1, 2, 3];
const DAYS = 36;

let runs: { seed: number; pred: PreyStats; ctrl: PreyStats }[] = [];
const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
const sd = (v: number[]): number => Math.sqrt(mean(v.map((x) => (x - mean(v)) ** 2)));
/** How far apart two runs can be by chance alone: √2 × the spread between control seeds. */
const chance = (key: keyof PreyStats): number => Math.SQRT2 * sd(runs.map((r) => r.ctrl[key]));

describe('evolution: predation and camouflage', () => {
  beforeAll(async () => {
    runs = await predationRuns(SEEDS, DAYS);
    const summary = runs.map((r) => ({
      seed: r.seed,
      predators: r.pred.predators,
      kills: r.pred.kills,
      camo: [+r.pred.camo.toFixed(3), +r.ctrl.camo.toFixed(3)],
      defense: [+r.pred.defense.toFixed(4), +r.ctrl.defense.toFixed(4)],
      speed: [+r.pred.speed.toFixed(3), +r.ctrl.speed.toFixed(3)],
      sociality: [+r.pred.sociality.toFixed(3), +r.ctrl.sociality.toFixed(3)],
    }));
    mkdirSync('reports', { recursive: true });
    writeFileSync('reports/predation.json', JSON.stringify({ summary, chanceCamo: chance('camo'), chanceDefense: chance('defense'), chanceSpeed: chance('speed') }, null, 2));
  }, 2_400_000);

  it('predators actually hunted in every treatment run', () => {
    for (const r of runs) expect(r.pred.kills, `seed ${r.seed} kills`).toBeGreaterThan(200);
  });

  it('camouflage: prey colours match the local biome better under predation, beyond chance', () => {
    const diffs = runs.map((r) => r.pred.camo - r.ctrl.camo);
    for (const d of diffs) expect(d).toBeGreaterThan(0);
    expect(mean(diffs)).toBeGreaterThan(2 * chance('camo'));
  });

  it('predation pushes prey towards armour/toxins or speed, beyond chance', () => {
    const def = runs.map((r) => r.pred.defense - r.ctrl.defense);
    const spd = runs.map((r) => r.pred.speed - r.ctrl.speed);
    const defenseResponds = def.every((d) => d > 0) && mean(def) > 2 * chance('defense');
    const speedResponds = spd.every((d) => d > 0) && mean(spd) > 2 * chance('speed');
    expect(defenseResponds || speedResponds, `defense diffs ${def.map((d) => d.toFixed(4))}; speed diffs ${spd.map((d) => d.toFixed(3))}`).toBe(true);
  });
});
