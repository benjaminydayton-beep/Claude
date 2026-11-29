import { describe, it, expect } from 'vitest';
import { Rng } from '../../src/sim/core/rng';
import { CreatureStore } from '../../src/sim/creatures/store';
import { SpatialHash } from '../../src/sim/spatial/hash';

describe('spatial hash', () => {
  it('finds exactly the same neighbours as checking every pair', () => {
    const rng = new Rng(6);
    const s = new CreatureStore(16);
    for (let i = 0; i < 1500; i++) {
      const k = s.allocate();
      s.x[k] = rng.range(0, 256);
      s.y[k] = rng.range(0, 256);
    }
    for (let i = 0; i < 200; i++) s.release(rng.int(1500)); // some dead slots
    const h = new SpatialHash(256, 8);
    h.rebuild(s);
    const buf = new Int32Array(4096);
    for (let q = 0; q < 100; q++) {
      const x = rng.range(0, 256);
      const y = rng.range(0, 256);
      const r = rng.range(1, 25);
      const n = h.query(x, y, r, buf);
      const fromHash = Array.from(buf.subarray(0, n)).filter((k) => (s.x[k] - x) ** 2 + (s.y[k] - y) ** 2 <= r * r).sort((a, b) => a - b);
      const brute: number[] = [];
      for (let k = 0; k < s.end; k++) if (s.alive[k] && (s.x[k] - x) ** 2 + (s.y[k] - y) ** 2 <= r * r) brute.push(k);
      expect(fromHash).toEqual(brute);
    }
  });
});
