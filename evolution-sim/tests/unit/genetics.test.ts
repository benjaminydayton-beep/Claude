import { describe, it, expect } from 'vitest';
import { Rng } from '../../src/sim/core/rng';
import { CreatureStore } from '../../src/sim/creatures/store';
import { makeChild, makeFounder, makeGamete, geneticDistance, express, CHROMOSOME_OF } from '../../src/sim/genetics/genetics';
import { GENE_COUNT, GENE_INDEX, GENE_NAMES, TRAITS, TRAIT_COUNT, T } from '../../src/sim/traits/traits';

function founder(s: CreatureStore, rng: Rng, sd = 0): number {
  const slot = s.allocate();
  makeFounder(s, slot, rng);
  if (sd > 0) {
    for (let k = 0; k < GENE_COUNT * 2; k++) s.genome[slot * GENE_COUNT * 2 + k] = sd * rng.normal();
    express(s, slot);
  }
  return slot;
}

describe('trait registry', () => {
  it('every gene a trait uses exists, and an all-zero genome expresses the founder values', () => {
    for (const t of TRAITS) for (const g of t.genes) expect(GENE_INDEX[g.gene]).toBeTypeOf('number');
    const s = new CreatureStore(4);
    const slot = s.allocate();
    express(s, slot);
    TRAITS.forEach((t, i) => expect(s.traits[slot * TRAIT_COUNT + i]).toBeCloseTo(t.founder, 4));
  });

  it('has pleiotropic genes (one gene, several traits) and polygenic traits (several genes, one trait)', () => {
    const uses = GENE_NAMES.map((g) => TRAITS.filter((t) => t.genes.some((x) => x.gene === g)).length);
    expect(uses.filter((u) => u >= 2).length).toBeGreaterThanOrEqual(3);
    expect(TRAITS.filter((t) => t.genes.length >= 2).length).toBeGreaterThanOrEqual(8);
  });

  it('every trait stays inside its range even for extreme genes', () => {
    const s = new CreatureStore(4);
    const slot = s.allocate();
    for (const v of [-50, 50]) {
      s.genome.fill(v, 0, GENE_COUNT * 2);
      express(s, slot);
      TRAITS.forEach((t, i) => {
        const x = s.traits[slot * TRAIT_COUNT + i];
        // (traits are stored as 32-bit floats, so allow for rounding at the edge)
        expect(x).toBeGreaterThanOrEqual(Math.fround(t.min) - 1e-6);
        expect(x).toBeLessThanOrEqual(Math.fround(t.max) + 1e-6);
      });
    }
  });
});

describe('inheritance and recombination', () => {
  it('without mutation, every child allele is a copy of one of that parent\'s two alleles', () => {
    const rng = new Rng(1);
    const s = new CreatureStore(16);
    const a = founder(s, rng, 1);
    const b = founder(s, rng, 1);
    for (let k = 0; k < 20; k++) {
      const c = s.allocate();
      makeChild(s, a, b, c, rng, 0);
      for (let g = 0; g < GENE_COUNT; g++) {
        const fromA = s.genome[(c * GENE_COUNT + g) * 2];
        const fromB = s.genome[(c * GENE_COUNT + g) * 2 + 1];
        expect([s.genome[(a * GENE_COUNT + g) * 2], s.genome[(a * GENE_COUNT + g) * 2 + 1]]).toContain(fromA);
        expect([s.genome[(b * GENE_COUNT + g) * 2], s.genome[(b * GENE_COUNT + g) * 2 + 1]]).toContain(fromB);
      }
      s.release(c);
    }
  });

  it('linked genes travel together; genes on different chromosomes assort independently', () => {
    const rng = new Rng(2);
    const s = new CreatureStore(4);
    const p = s.allocate();
    // mark the two strands: strand 0 = +1, strand 1 = -1 at every gene
    for (let g = 0; g < GENE_COUNT; g++) {
      s.genome[(p * GENE_COUNT + g) * 2] = 1;
      s.genome[(p * GENE_COUNT + g) * 2 + 1] = -1;
    }
    const gam = new Float32Array(GENE_COUNT);
    // gene 0 and gene 1 share a chromosome; gene 0 and the first gene of chromosome 1 do not
    const far = CHROMOSOME_OF.indexOf(1);
    expect(CHROMOSOME_OF[1]).toBe(CHROMOSOME_OF[0]);
    let sameNear = 0;
    let sameFar = 0;
    const N = 4000;
    for (let k = 0; k < N; k++) {
      makeGamete(s, p, rng, gam);
      if (gam[0] === gam[1]) sameNear++;
      if (gam[0] === gam[far]) sameFar++;
    }
    expect(sameNear / N).toBeGreaterThan(0.85);
    expect(Math.abs(sameFar / N - 0.5)).toBeLessThan(0.04);
  });

  it('offspring resemble their parents (heritability): child size tracks mid-parent size', () => {
    const rng = new Rng(3);
    const s = new CreatureStore(1024);
    const adults = Array.from({ length: 300 }, () => founder(s, rng, 0.6));
    const mid: number[] = [];
    const kid: number[] = [];
    for (let k = 0; k < 300; k++) {
      const a = adults[rng.int(adults.length)];
      const b = adults[rng.int(adults.length)];
      const c = s.allocate();
      makeChild(s, a, b, c, rng);
      mid.push((s.trait(a, T.size) + s.trait(b, T.size)) / 2);
      kid.push(s.trait(c, T.size));
      s.release(c);
    }
    const mean = (v: number[]): number => v.reduce((x, y) => x + y, 0) / v.length;
    const mx = mean(mid);
    const my = mean(kid);
    let cov = 0;
    let vx = 0;
    let vy = 0;
    for (let i = 0; i < mid.length; i++) {
      cov += (mid[i] - mx) * (kid[i] - my);
      vx += (mid[i] - mx) ** 2;
      vy += (kid[i] - my) ** 2;
    }
    const slope = cov / vx;
    const r = cov / Math.sqrt(vx * vy);
    expect(slope).toBeGreaterThan(0.7);
    expect(slope).toBeLessThan(1.3);
    expect(r).toBeGreaterThan(0.5);
  });

  it('the mutation-rate gene is real: high-mutation parents pass on more mutations', () => {
    const rng = new Rng(4);
    const s = new CreatureStore(64);
    const count = (mutGene: number): number => {
      const a = founder(s, rng);
      const b = founder(s, rng);
      for (const p of [a, b]) {
        s.genome[(p * GENE_COUNT + GENE_INDEX.mut1) * 2] = mutGene;
        s.genome[(p * GENE_COUNT + GENE_INDEX.mut1) * 2 + 1] = mutGene;
        express(s, p);
      }
      let m = 0;
      for (let k = 0; k < 200; k++) {
        const c = s.allocate();
        m += makeChild(s, a, b, c, rng);
        s.release(c);
      }
      s.release(a);
      s.release(b);
      return m;
    };
    const low = count(-3);
    const high = count(3);
    expect(high).toBeGreaterThan(low * 4);
  });
});

describe('genetic distance', () => {
  it('is zero for identical genomes and about 1.4 for two unrelated founders', () => {
    const rng = new Rng(5);
    const s = new CreatureStore(512);
    const a = founder(s, rng);
    const b = s.allocate();
    s.genome.copyWithin(b * GENE_COUNT * 2, a * GENE_COUNT * 2, (a + 1) * GENE_COUNT * 2);
    expect(geneticDistance(s, a, b)).toBe(0);
    let sum = 0;
    for (let k = 0; k < 100; k++) {
      const x = founder(s, rng);
      const y = founder(s, rng);
      sum += geneticDistance(s, x, y);
      s.release(x);
      s.release(y);
    }
    expect(sum / 100).toBeGreaterThan(1.1);
    expect(sum / 100).toBeLessThan(1.7);
  });
});
