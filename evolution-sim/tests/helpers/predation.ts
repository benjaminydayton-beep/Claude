import { Simulation } from '../../src/sim/Simulation';
import { T } from '../../src/sim/traits/traits';
import { DAY_TICKS } from '../../src/sim/core/clock';
import { camouflage } from '../../src/sim/ecology/camouflage';
import { uniformWorld, TEST_PREDATOR } from './worlds';

/**
 * Shared setup for the predation and camouflage evolution tests.
 * A forest test world (12 °C, moisture 0.5 → temperate forest) gets one species of plant-eaters
 * from the base template. From day 6, the treatment run has meat-eaters: 8 are placed, and
 * whenever fewer than MIN_PREDATORS remain, a few more wander in from outside (steady predator
 * immigration). This keeps predation PRESSURE constant, which is what the test is about; whether
 * predators can sustain themselves is a separate question. The control run is identical but never
 * gets predators. Only the environment differs; no trait is ever set or nudged after founding.
 */
/** Predators in the treatment world are topped up (by immigration) to at least this many. */
export const MIN_PREDATORS = 24;

export interface PreyStats {
  prey: number;
  predators: number;
  speed: number;
  defense: number;
  sociality: number;
  /** Mean colour match to the local biome palette, 0..1 (cover excluded). */
  camo: number;
  kills: number;
}

export function runPredationWorld(seed: number, withPredators: boolean, days: number, size = 80): PreyStats {
  const sim = new Simulation({ seed, size, founders: 0, editWorld: uniformWorld(12, 0.5) });
  const e = sim.world.extent;
  const id = sim.spawn(e * 0.3, e * 0.3, 80);
  sim.spawn(e * 0.7, e * 0.7, 80, id);
  sim.step(6 * DAY_TICKS);
  const s = sim.population.store;
  let predSpecies = 0;
  const countPredators = (): number => {
    let n = 0;
    for (let i = 0; i < s.end; i++) if (s.alive[i] && s.trait(i, T.diet) > 0.5) n++;
    return n;
  };
  for (let d = 6; d < days; d++) {
    if (withPredators && countPredators() < MIN_PREDATORS) {
      const a = (d * 2.399) % (Math.PI * 2);
      predSpecies = sim.spawn(e * (0.5 + 0.3 * Math.cos(a)), e * (0.5 + 0.3 * Math.sin(a)), 4, predSpecies || undefined, TEST_PREDATOR);
    }
    sim.step(DAY_TICKS);
  }
  const w = sim.world;
  const r: PreyStats = { prey: 0, predators: 0, speed: 0, defense: 0, sociality: 0, camo: 0, kills: sim.population.counters.deaths[5] };
  for (let i = 0; i < s.end; i++) {
    if (!s.alive[i]) continue;
    if (s.trait(i, T.diet) > 0.5) {
      r.predators++;
      continue;
    }
    r.prey++;
    r.speed += s.trait(i, T.speed);
    r.defense += s.trait(i, T.defense);
    r.sociality += s.trait(i, T.sociality);
    r.camo += camouflage(s.lab[i * 3], s.lab[i * 3 + 1], s.lab[i * 3 + 2], w.biome[w.cellIndex(s.x[i], s.y[i])]);
  }
  const n = Math.max(1, r.prey);
  r.speed /= n;
  r.defense /= n;
  r.sociality /= n;
  r.camo /= n;
  return r;
}
