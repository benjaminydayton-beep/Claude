import type { Rng } from '../core/rng';
import { GENE_COUNT, GENE_INDEX, TRAITS, TRAIT_COUNT, T, expressTraits } from '../traits/traits';
import type { CreatureStore } from '../creatures/store';

/**
 * Diploid genetics.
 *  - Each gene has two alleles (real numbers centred on 0); its value is their mean.
 *  - Genes sit on CHROMOSOMES chromosomes in a fixed order. Making a gamete walks each
 *    chromosome, starting on a random strand and switching strand at crossover points
 *    (Poisson, mean 1 per chromosome). Nearby genes therefore tend to be inherited together.
 *  - Mutation: each allele mutates with probability μ (the parent's own mutationRate trait),
 *    adding a normal step of size σ = 0.15 + 2μ.
 */
export const CHROMOSOMES = 4;
const GENES_PER_CHROMOSOME = Math.ceil(GENE_COUNT / CHROMOSOMES);

/** Gene index ranges for each chromosome: genes are dealt out in order. */
export const CHROMOSOME_OF = Array.from({ length: GENE_COUNT }, (_, g) => Math.floor(g / GENES_PER_CHROMOSOME));

/** Founder allele spread (standard deviation). */
export const FOUNDER_SD = 0.25;

/** Number of crossovers on one chromosome (Poisson with mean 1). */
function poisson1(rng: Rng): number {
  const L = Math.exp(-1);
  let k = 0;
  let p = rng.next();
  while (p > L) {
    k++;
    p *= rng.next();
  }
  return k;
}

/**
 * Write one gamete (one allele per gene) from `parent` into out[0..GENE_COUNT).
 * Exported for tests.
 */
export function makeGamete(store: CreatureStore, parent: number, rng: Rng, out: Float32Array): void {
  const base = parent * GENE_COUNT * 2;
  const g = store.genome;
  for (let c = 0; c < CHROMOSOMES; c++) {
    const start = c * GENES_PER_CHROMOSOME;
    const stop = Math.min(GENE_COUNT, start + GENES_PER_CHROMOSOME);
    const len = stop - start;
    if (len <= 0) continue;
    // crossover positions (between genes)
    const n = poisson1(rng);
    const cuts: number[] = [];
    for (let i = 0; i < n; i++) cuts.push(start + 1 + rng.int(Math.max(1, len - 1)));
    cuts.sort((a, b) => a - b);
    let strand = rng.int(2);
    let ci = 0;
    for (let gi = start; gi < stop; gi++) {
      while (ci < cuts.length && cuts[ci] <= gi) {
        strand ^= 1;
        ci++;
      }
      out[gi] = g[base + gi * 2 + strand];
    }
  }
}

const gameteA = new Float32Array(GENE_COUNT);
const gameteB = new Float32Array(GENE_COUNT);

/**
 * Create the child's genome from parents a and b, mutate it, and express its traits.
 * `mutationScale` is 1 normally; tests set it to 0 to check pure inheritance.
 * Returns the number of mutations.
 */
export function makeChild(store: CreatureStore, a: number, b: number, child: number, rng: Rng, mutationScale = 1): number {
  makeGamete(store, a, rng, gameteA);
  makeGamete(store, b, rng, gameteB);
  const o = child * GENE_COUNT * 2;
  const g = store.genome;
  // each allele is copied by the parent it came from, with that parent's copying accuracy
  const muA = store.trait(a, T.mutationRate) * mutationScale;
  const muB = store.trait(b, T.mutationRate) * mutationScale;
  let mutations = 0;
  for (let gi = 0; gi < GENE_COUNT; gi++) {
    let va = gameteA[gi];
    let vb = gameteB[gi];
    if (muA > 0 && rng.next() < muA) {
      va += (0.15 + 2 * muA) * rng.normal();
      mutations++;
    }
    if (muB > 0 && rng.next() < muB) {
      vb += (0.15 + 2 * muB) * rng.normal();
      mutations++;
    }
    g[o + gi * 2] = va;
    g[o + gi * 2 + 1] = vb;
  }
  express(store, child);
  return mutations;
}

/** Fill a founder genome: every allele = template value + small random variation. */
export function makeFounder(store: CreatureStore, slot: number, rng: Rng, template?: Float32Array, variation = 1): void {
  const o = slot * GENE_COUNT * 2;
  const sd = FOUNDER_SD * variation;
  for (let gi = 0; gi < GENE_COUNT; gi++) {
    const base = template ? template[gi] : 0;
    store.genome[o + gi * 2] = base + sd * rng.normal();
    store.genome[o + gi * 2 + 1] = base + sd * rng.normal();
  }
  express(store, slot);
}

/** (Re)compute a creature's traits from its genome. */
export function express(store: CreatureStore, slot: number): void {
  const o = slot * GENE_COUNT * 2;
  const g = store.genome;
  expressTraits((gi) => (g[o + gi * 2] + g[o + gi * 2 + 1]) * 0.5, store.traits, slot * TRAIT_COUNT);
}

/**
 * Genetic distance: root-mean-square difference of gene values, in units of the founder
 * spread of a gene value (FOUNDER_SD / √2). Two random founders are about √2 ≈ 1.4 apart.
 */
export function geneticDistance(store: CreatureStore, a: number, b: number): number {
  let sum = 0;
  for (let gi = 0; gi < GENE_COUNT; gi++) {
    const d = store.geneValue(a, gi) - store.geneValue(b, gi);
    sum += d * d;
  }
  return Math.sqrt(sum / GENE_COUNT) / (FOUNDER_SD / Math.SQRT2);
}

/**
 * A founder template: gene values that make a founder express the given trait values (all other
 * traits stay at their founder defaults). Each target is reached through one of the trait's own
 * genes that affects no other trait, so templates never shift unrelated traits.
 * Used by tests (e.g. to place predators deliberately) and by the player's spawn tools.
 */
export function templateFor(targets: Partial<Record<string, number>>): Float32Array {
  const genes = new Float32Array(GENE_COUNT);
  for (const [key, value] of Object.entries(targets)) {
    if (value === undefined) continue;
    const def = TRAITS.find((t) => t.key === key);
    if (!def) throw new Error(`unknown trait ${key}`);
    const own = def.genes.find((g) => TRAITS.filter((t) => t.genes.some((x) => x.gene === g.gene)).length === 1);
    if (!own) throw new Error(`trait ${key} has no gene of its own`);
    const clamp = Math.min(0.999, Math.max(0.001, (value - def.min) / (def.max - def.min)));
    const founderF = (def.founder - def.min) / (def.max - def.min);
    const needed = Math.log(clamp / (1 - clamp)) - Math.log(founderF / (1 - founderF));
    genes[GENE_INDEX[own.gene]] = needed / own.weight;
  }
  return genes;
}
