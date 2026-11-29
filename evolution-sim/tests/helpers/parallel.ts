import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { PreyStats } from './predation';

const run = promisify(execFile);

/** Run predation-world simulations in parallel child processes (one per CPU-heavy run). */
export async function predationRuns(seeds: number[], days: number): Promise<{ seed: number; pred: PreyStats; ctrl: PreyStats }[]> {
  const one = async (seed: number, mode: 'pred' | 'ctrl'): Promise<PreyStats> => {
    const { stdout } = await run(process.execPath, ['--import', 'tsx', 'tests/helpers/predation-run.ts', String(seed), mode, String(days)], {
      maxBuffer: 1 << 20,
      timeout: 1_800_000,
    });
    return JSON.parse(stdout.trim()) as PreyStats;
  };
  const jobs = seeds.flatMap((seed) => [one(seed, 'pred'), one(seed, 'ctrl')]);
  const results = await Promise.all(jobs);
  return seeds.map((seed, k) => ({ seed, pred: results[k * 2], ctrl: results[k * 2 + 1] }));
}
