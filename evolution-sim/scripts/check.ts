/**
 * npm run check: runs every verification step and prints a plain-English pass/fail summary.
 *  1. Type check          4. Performance benchmark
 *  2. All Vitest tests    5. Browser visual check (Playwright, if available)
 *  3. (grouped by kind: purity, unit, determinism, energy, evolution)
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { runBench } from '../bench/bench';
import { runVisual } from '../e2e/visual';

type Status = 'pass' | 'fail' | 'pending';
interface Line {
  status: Status;
  text: string;
  details?: string[];
}
const lines: Line[] = [];
const add = (status: Status, text: string, details?: string[]): void => {
  lines.push({ status, text, details });
};
const icon = (s: Status): string => (s === 'pass' ? '✅' : s === 'fail' ? '❌' : '⏳');

mkdirSync('reports', { recursive: true });
const node = process.execPath;

// 1. type check
console.log('Running the type check...');
const tsc = spawnSync(node, ['node_modules/typescript/bin/tsc', '--noEmit'], { encoding: 'utf8' });
if (tsc.status === 0) add('pass', 'The code compiles with no type errors.');
else add('fail', 'The code has type errors.', (tsc.stdout + tsc.stderr).trim().split('\n').slice(0, 10));

// 2. tests
console.log('Running the automated tests (this can take a few minutes)...');
const vitestOut = 'reports/vitest.json';
// results from an earlier run must never be mistaken for this run's
for (const f of [vitestOut, 'reports/thermal.json', 'reports/predation.json']) rmSync(f, { force: true });
spawnSync(node, ['node_modules/vitest/vitest.mjs', 'run', '--reporter=json', `--outputFile=${vitestOut}`], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'inherit'] });

interface Assertion {
  title: string;
  ancestorTitles: string[];
  status: string;
  failureMessages: string[];
}
const groups: { key: string; label: string; pendingNote?: string }[] = [
  { key: 'tests/unit/purity', label: 'The simulation core stays pure (no graphics, screen, unseeded randomness or clock time)' },
  { key: 'tests/unit/rng', label: 'Seeded random numbers' },
  { key: 'tests/unit/world', label: 'World generation, biomes and climate' },
  { key: 'tests/unit/plants', label: 'Plant growth' },
  { key: 'tests/unit/genetics', label: 'Genetics: inheritance, recombination, mutation rate, trait registry' },
  { key: 'tests/unit/spatial', label: 'Neighbour search (spatial hash) matches a full check' },
  { key: 'tests/unit/population', label: 'Creatures live, breed and die sensibly' },
  { key: 'tests/unit/species', label: 'Species: clustering, splitting, extinction, hybrid viability, deterministic names' },
  { key: 'tests/unit/phylo', label: 'Family-tree layout, population history and trait histograms' },
  { key: 'tests/unit/mating', label: 'Mate choice: animals pick partners that look like them; groups that stop accepting each other become separate species; added plant-eaters with their own colouring stay apart' },
  { key: 'tests/unit/tools', label: 'Player tools: every tool and world event, undo (exact rewind), energy booking, replaying the same commands gives the same world' },
  { key: 'tests/unit/save', label: 'Save and load: a loaded world is identical and continues exactly; bookmarks return to the exact moment and can be undone' },
  { key: 'tests/determinism', label: 'Determinism (same seed → identical history)' },
  { key: 'tests/energy', label: 'Energy conservation (nothing gains energy from nothing)' },
  { key: 'tests/evolution/thermal', label: 'EVOLUTION: cold and hot populations evolve apart in preferred temperature, beyond random drift' },
  { key: 'tests/evolution/predation', label: 'EVOLUTION: under predation, prey colours come to match the biome, beyond chance (armour and speed are reported below)' },
];
if (!existsSync(vitestOut)) {
  add('fail', 'The test runner did not produce results.');
} else {
  const json = JSON.parse(readFileSync(vitestOut, 'utf8')) as { testResults: { name: string; assertionResults: Assertion[]; message?: string; status: string }[] };
  const seen = new Set<string>();
  for (const g of groups) {
    const files = json.testResults.filter((f) => f.name.replace(/\\/g, '/').includes(g.key));
    if (files.length === 0) {
      add('pending', `${g.label}: ${g.pendingNote ?? 'no tests found'}`);
      continue;
    }
    files.forEach((f) => seen.add(f.name));
    const all = files.flatMap((f) => f.assertionResults);
    const failed = all.filter((a) => a.status !== 'passed');
    const fileErrors = files.filter((f) => f.status === 'failed' && f.assertionResults.length === 0).map((f) => f.message ?? 'file failed to run');
    if (failed.length === 0 && fileErrors.length === 0) add('pass', `${g.label}: ${all.length} of ${all.length} tests passed.`);
    else
      add('fail', `${g.label}: ${failed.length} of ${all.length} tests failed.`, [
        ...failed.map((a) => `${[...a.ancestorTitles, a.title].join(' › ')}: ${(a.failureMessages[0] ?? '').split('\n')[0]}`),
        ...fileErrors,
      ]);
  }
  for (const f of json.testResults) {
    if (seen.has(f.name)) continue;
    const failed = f.assertionResults.filter((a) => a.status !== 'passed');
    add(failed.length ? 'fail' : 'pass', `Other tests in ${f.name.split('/tests/')[1] ?? f.name}: ${f.assertionResults.length - failed.length} of ${f.assertionResults.length} passed.`);
  }
}

if (existsSync('reports/thermal.json')) {
  const r = JSON.parse(readFileSync('reports/thermal.json', 'utf8')) as { divergenceC: number[]; driftBaselineC: number[]; thresholdC: number };
  add(
    'pending',
    `Temperature test numbers: hot half minus cold half preferred temperature = ${r.divergenceC.map((d) => d.toFixed(1)).join(', ')} °C ` +
      `(3 seeds). With both halves at the same temperature (chance alone): ${r.driftBaselineC.map((d) => d.toFixed(1)).join(', ')} °C. Needed to pass: above ${r.thresholdC.toFixed(1)} °C on average.`,
  );
}

if (existsSync('reports/predation.json')) {
  const r = JSON.parse(readFileSync('reports/predation.json', 'utf8')) as {
    summary: { seed: number; kills: number; camo: number[]; defense: number[]; speed: number[] }[];
    chanceCamo: number;
    chanceDefense: number;
  };
  add(
    'pending',
    `Predation test numbers (with predators vs without, 3 seeds): colour match ${r.summary.map((x) => `${x.camo[0].toFixed(2)} vs ${x.camo[1].toFixed(2)}`).join(', ')}; ` +
      `armour/toxins ${r.summary.map((x) => `${x.defense[0].toFixed(3)} vs ${x.defense[1].toFixed(3)}`).join(', ')}; ` +
      `speed ${r.summary.map((x) => `${x.speed[0].toFixed(2)} vs ${x.speed[1].toFixed(2)}`).join(', ')}. Kills per run: ${r.summary.map((x) => x.kills).join(', ')}. ` +
      `(A 6-seed measurement found no reliable armour response and a tendency for prey to get slower; only camouflage is required to pass.)`,
  );
}

// 3. performance
console.log('Measuring simulation speed...');
const bench = runBench(3);
writeFileSync('reports/bench.json', JSON.stringify(bench, null, 2));
for (const r of bench) {
  if (r.note) add('pending', `Speed with ${r.label}: ${r.note.replace(/\.$/, '').toLowerCase()}.`);
  else
    add(
      r.ticksPerSecond > 0 ? 'pass' : 'fail',
      `Speed, ${r.label.toLowerCase()}${r.creatures ? ` (${r.creatures} alive on average while measuring)` : ''}: ${Math.round(r.ticksPerSecond).toLocaleString('en-US')} ticks per second, so the simulation alone could run at up to ${Math.round(r.maxSpeed)}x.`,
    );
}

// 4. visual
console.log('Opening the game in a headless browser for the visual check...');
const visual = await runVisual();
writeFileSync('reports/visual.json', JSON.stringify(visual, null, 2));
if (visual.skipped) add('pending', `Browser visual check skipped: ${visual.skipped}`);
else {
  const failed = visual.checks.filter((c) => !c.ok);
  if (failed.length === 0) add('pass', `Browser visual check: ${visual.checks.length} of ${visual.checks.length} checks passed, ${visual.screenshots.length} screenshots saved in e2e/screenshots/.`);
  else add('fail', `Browser visual check: ${failed.length} of ${visual.checks.length} checks failed.`, failed.map((c) => `${c.name}${c.detail ? ` (${c.detail})` : ''}`));
  if (visual.measuredTopSpeed !== undefined)
    add('pending', `At the 100x setting the test browser averaged ${visual.measuredTopSpeed.toFixed(0)}x. This workspace has 4 shared processor cores and no graphics card; your own computer may differ.`);
  if (visual.creatureFrame)
    add(
      'pending',
      `Creature bodies: ${visual.creatureFrame.ms.toFixed(1)} ms of JavaScript per frame for ${visual.creatureFrame.creatures} creatures, ` +
        `${visual.creatureFrame.drawCalls} draw calls (distant creatures are drawn as simple blobs).`,
    );
  if (visual.creatureFrame5k)
    add('pending', `With about 5,000 creatures: ${visual.creatureFrame5k.ms.toFixed(1)} ms of JavaScript per frame for ${visual.creatureFrame5k.creatures} creature bodies (a 60 fps frame has 16.7 ms in total).`);
  if (visual.softwareFps !== undefined)
    add('pending', `Frame rate in this test browser: ${visual.softwareFps.toFixed(0)} fps. This uses software graphics (no graphics card), so it is NOT your real frame rate. Check the fps counter in the game on your own computer.`);
}

// summary
console.log('\n================ CHECK SUMMARY ================\n');
for (const l of lines) {
  console.log(`${icon(l.status)} ${l.text}`);
  for (const d of l.details ?? []) console.log(`     → ${d}`);
}
const fails = lines.filter((l) => l.status === 'fail').length;
const passes = lines.filter((l) => l.status === 'pass').length;
const pending = lines.filter((l) => l.status === 'pending').length;
console.log('\n-----------------------------------------------');
if (fails === 0) console.log(`ALL CHECKS PASSED: ${passes} passed, ${pending} not built yet or for information only.`);
else console.log(`${fails} CHECK(S) FAILED. ${passes} passed, ${pending} not built yet or for information only.`);
writeFileSync('reports/summary.json', JSON.stringify(lines, null, 2));
process.exit(fails === 0 ? 0 : 1);
