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

function measure(sim: Simulation, seconds: number): number {
  sim.step(200); // warm up the JIT
  const start = performance.now();
  let ticks = 0;
  while (performance.now() - start < seconds * 1000) {
    sim.step(50);
    ticks += 50;
  }
  return ticks / ((performance.now() - start) / 1000);
}

export function runBench(seconds = 3): BenchResult[] {
  const results: BenchResult[] = [];
  const tps = measure(new Simulation({ seed: 1 }), seconds);
  results.push({ label: 'World only (terrain, climate, plants)', creatures: 0, ticksPerSecond: tps, maxSpeed: tps / TICKS_PER_SECOND });
  for (const n of [500, 2000, 5000]) {
    results.push({
      label: `${n.toLocaleString('en-US')} creatures`,
      creatures: n,
      ticksPerSecond: 0,
      maxSpeed: 0,
      note: 'Creatures arrive in milestone b; this row is measured from then on.',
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
    else console.log(`${r.label}: ${Math.round(r.ticksPerSecond).toLocaleString('en-US')} ticks/sec (simulation alone could run at up to ${Math.round(r.maxSpeed)}x)`);
  }
}
