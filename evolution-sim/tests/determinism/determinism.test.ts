import { describe, it, expect } from 'vitest';
import { Simulation } from '../../src/sim/Simulation';

describe('determinism', () => {
  it('same seed + same number of ticks gives an identical state hash', () => {
    const a = new Simulation({ seed: 42 });
    const b = new Simulation({ seed: 42 });
    a.step(5000);
    b.step(5000);
    expect(a.hash()).toBe(b.hash());
  });

  it('stepping in different chunk sizes gives the same result', () => {
    const a = new Simulation({ seed: 9 });
    const b = new Simulation({ seed: 9 });
    a.step(3000);
    for (let i = 0; i < 30; i++) b.step(100);
    expect(a.hash()).toBe(b.hash());
  });

  it('different seeds give different worlds', () => {
    expect(new Simulation({ seed: 1 }).hash()).not.toBe(new Simulation({ seed: 2 }).hash());
  });
});
