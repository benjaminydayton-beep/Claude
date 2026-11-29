/**
 * Seeded random number generator (sfc32). ALL randomness in the simulation comes from
 * instances of this class, created from one world seed. Never use Math.random() in src/sim.
 *
 * `fork(label)` derives an independent stream from this generator's seed and a label, so
 * each subsystem (world generation, climate, mutation, ...) has its own stream. A change in how
 * many numbers one subsystem draws never reshuffles another subsystem's numbers.
 */
export class Rng {
  readonly seed: number;
  private a = 0;
  private b = 0;
  private c = 0;
  private d = 0;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    // splitmix32 to spread the seed over the 128-bit state
    let s = this.seed;
    const sm = (): number => {
      s = (s + 0x9e3779b9) | 0;
      let z = s;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
      return (z ^ (z >>> 16)) >>> 0;
    };
    this.a = sm();
    this.b = sm();
    this.c = sm();
    this.d = sm();
    for (let i = 0; i < 12; i++) this.nextU32();
  }

  /** Uniform 32-bit unsigned integer. */
  nextU32(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return t >>> 0;
  }

  /** Uniform in [0, 1). */
  next(): number {
    return this.nextU32() / 4294967296;
  }

  /** Uniform integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.next() * n);
  }

  /** Uniform in [a, b). */
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  /** Standard normal (mean 0, sd 1), Box-Muller. */
  normal(): number {
    let u = this.next();
    if (u < 1e-12) u = 1e-12;
    const v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** Independent stream derived from this generator's seed and a label. */
  fork(label: string): Rng {
    return new Rng((hashString(label) ^ Math.imul(this.seed ^ 0x5bd1e995, 0x9e3779b1)) >>> 0);
  }

  getState(): Uint32Array {
    return new Uint32Array([this.a >>> 0, this.b >>> 0, this.c >>> 0, this.d >>> 0]);
  }

  setState(s: Uint32Array): void {
    this.a = s[0] | 0;
    this.b = s[1] | 0;
    this.c = s[2] | 0;
    this.d = s[3] | 0;
  }
}

/** FNV-1a hash of a string to a 32-bit unsigned integer. */
export function hashString(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Turn whatever the player typed as a seed into a number. Plain integers are used as-is. */
export function seedFromText(text: string): number {
  const t = text.trim();
  if (/^\d{1,9}$/.test(t)) return Number(t) >>> 0;
  return hashString(t);
}
