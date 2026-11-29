/**
 * Performance benchmark (headless). Reports simulation ticks per second.
 * Usage: npm run bench   (writes reports/bench.json)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { Simulation } from '../src/sim/Simulation';
import { TICKS_PER_SECOND } from '../src/sim/core/clock';

export interface BenchResult {
  label: string;
  creatures: number | null;
  ticksPerSecond: number;
  /** Highest speed multiplier the simulation alone could sustain (ticks/sec ÷ 20). */
  maxSpeed: number;
  note?: string;
}

/**
 * Ticks per second, and the average number of creatures alive while measuring.
 * Runs for `seconds` of wall time, or `maxTicks` ticks if that comes first (keeps a booming
 * population close to its starting size).
 */
function measure(sim: Simulation, seconds: number, maxTicks = Infinity): { tps: number; avgPop: number } {
  sim.step(60); // warm up the JIT
  const start = performance.now();
  let ticks = 0;
  let pop = 0;
  while (performance.now() - start < seconds * 1000 && ticks < maxTicks) {
    sim.step(10);
    ticks += 10;
    pop += sim.population.store.count;
  }
  return { tps: ticks / ((performance.now() - start) / 1000), avgPop: (pop * 10) / Math.max(1, ticks) };
}

/**
 * Each creature row starts with that many founders and measures for a short window, so the
 * population stays close to the target (the average actually alive is reported too).
 */
export function runBench(seconds = 3): BenchResult[] {
  const results: BenchResult[] = [];
  const world = measure(new Simulation({ seed: 1, founders: 0 }), seconds);
  results.push({ label: 'World only (terrain, climate, plants)', creatures: null, ticksPerSecond: world.tps, maxSpeed: world.tps / TICKS_PER_SECOND });
  for (const n of [500, 2000, 5000]) {
    const r = measure(new Simulation({ seed: 1, founders: n }), seconds, 300);
    results.push({
      label: `${n.toLocaleString('en-US')} creatures`,
      creatures: Math.round(r.avgPop),
      ticksPerSecond: r.tps,
      maxSpeed: r.tps / TICKS_PER_SECOND,
    });
  }
  return results;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const results = runBench();
  mkdirSync('reports', { recursive: true });
  writeFileSync('reports/bench.json', JSON.stringify(results, null, 2));
  for (const r of results) {
    if (r.note) console.log(`${r.label}: not measured yet. ${r.note}`);
    else console.log(`${r.label} (average ${r.creatures} alive while measuring): ${Math.round(r.ticksPerSecond).toLocaleString('en-US')} ticks/sec (simulation alone could run at up to ${Math.round(r.maxSpeed)}x)`);
  }
}
