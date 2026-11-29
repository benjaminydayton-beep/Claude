import { describe, it, expect } from 'vitest';
import { Rng, seedFromText, hashString } from '../../src/sim/core/rng';

describe('seeded random numbers', () => {
  it('gives the same sequence for the same seed', () => {
    const a = new Rng(123);
    const b = new Rng(123);
    for (let i = 0; i < 1000; i++) expect(a.nextU32()).toBe(b.nextU32());
  });

  it('gives different sequences for different seeds', () => {
    const a = new Rng(1);
    const b = new Rng(2);
    let same = 0;
    for (let i = 0; i < 100; i++) if (a.nextU32() === b.nextU32()) same++;
    expect(same).toBeLessThan(3);
  });

  it('forked streams do not depend on how much the parent was used', () => {
    const a = new Rng(7);
    const b = new Rng(7);
    for (let i = 0; i < 500; i++) b.next();
    expect(a.fork('climate').next()).toBe(b.fork('climate').next());
    expect(a.fork('climate').next()).not.toBe(a.fork('world').next());
  });

  it('has sensible uniform and normal distributions', () => {
    const r = new Rng(99);
    const n = 100_000;
    let sum = 0;
    let nsum = 0;
    let nsq = 0;
    for (let i = 0; i < n; i++) {
      const u = r.next();
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      sum += u;
      const z = r.normal();
      nsum += z;
      nsq += z * z;
    }
    expect(sum / n).toBeCloseTo(0.5, 2);
    expect(nsum / n).toBeCloseTo(0, 1);
    expect(Math.sqrt(nsq / n)).toBeCloseTo(1, 1);
  });

  it('saves and restores its state exactly', () => {
    const r = new Rng(5);
    r.next();
    const s = r.getState();
    const x = r.next();
    r.setState(s);
    expect(r.next()).toBe(x);
  });

  it('turns seed text into numbers consistently', () => {
    expect(seedFromText('42')).toBe(42);
    expect(seedFromText(' hello ')).toBe(hashString('hello'));
    expect(seedFromText('hello')).not.toBe(seedFromText('hellp'));
  });
});
