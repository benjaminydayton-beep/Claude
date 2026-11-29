import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The simulation core must stay pure so it runs headless and deterministically. */
const FORBIDDEN: [RegExp, string][] = [
  [/from\s+['"]three/, 'imports three.js'],
  [/\bdocument\./, 'touches the DOM (document)'],
  [/\bwindow\./, 'touches window'],
  [/Math\.random\s*\(/, 'uses Math.random (must use the seeded Rng)'],
  [/Date\.now\s*\(/, 'uses Date.now (must use sim ticks)'],
  [/performance\.now\s*\(/, 'uses performance.now (must use sim ticks)'],
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('simulation purity', () => {
  it('src/sim has no three.js, DOM, Math.random or wall-clock time', () => {
    const problems: string[] = [];
    for (const f of files('src/sim')) {
      const text = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      for (const [re, what] of FORBIDDEN) if (re.test(text)) problems.push(`${f} ${what}`);
    }
    expect(problems).toEqual([]);
  });
});
