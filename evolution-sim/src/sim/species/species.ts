import type { Rng } from '../core/rng';
import { DAY_TICKS } from '../core/clock';
import { GENE_COUNT, TRAIT_COUNT, T } from '../traits/traits';
import { FOUNDER_SD } from '../genetics/genetics';
import { BIOMES } from '../world/biomes';
import type { World } from '../world/World';
import type { CreatureStore } from '../creatures/store';
import { describeDifference, inventGenus } from './names';
import { mutuallyAcceptable, COLOUR_SCALE, SIZE_SCALE, DIET_SCALE } from '../creatures/mating';

/**
 * Species are never assigned by hand. Every CHECK_INTERVAL ticks, each species is tested for a split,
 * in two ways:
 *  1. Genes: a two-group clustering (2-means) on its members' genes. If the two groups' average
 *     genomes are at least SPLIT_DISTANCE apart (about twice what a well-mixed population shows by
 *     chance: measured at most 0.44) and both have at least MIN_MEMBERS, they are split.
 *  2. Mate choice: a 2-means clustering on what they look like (colour, size, build). If the two
 *     groups mostly refuse each other as mates (see creatures/mating.ts) while each still accepts its
 *     own kind, they are split: this is the biological definition of a species.
 * The group further from the species' previous average becomes a new species whose ancestor is the
 * old one.
 * Distances use the same units as hybrid viability (two unrelated founders ≈ 1.4 apart).
 * Species never merge back, so the record of species forms a proper family tree.
 */
export const CHECK_INTERVAL = 300;
export const SPLIT_DISTANCE = 0.9;
export const MIN_MEMBERS = 25;
/** Mate-choice split: fewer than this share of cross-group pairs accept each other... */
export const MATING_SPLIT_ACCEPTANCE = 0.25;
/** ...while most pairs within each group still do. */
export const MATING_SAME_ACCEPTANCE = 0.6;
/** A species counts as established in a biome once ≥ this share of it lives there for ≥ 2 days. */
const MIGRATION_SHARE = 0.15;
const MIGRATION_TICKS = 2 * DAY_TICKS;
const MAX_LOG = 500;
const MAX_HISTORY = 400;
const KMEANS_ROUNDS = 4;

export interface SpeciesRecord {
  id: number;
  name: string;
  genus: string;
  parentId: number | null;
  foundedTick: number;
  extinctTick: number | null;
  population: number;
  peakPopulation: number;
  /** Mean gene values of living members (at the last check). */
  centroid: Float64Array;
  /** Centroid of the species that founded this genus (a new genus is coined when far from it). */
  genusCentroid: Float64Array;
  traitMeans: Float64Array;
  /** Mean colour of members, 0xRRGGBB (for charts and the species list). */
  color: number;
  homeBiome: number;
  /** Where most members were at the last check. */
  x: number;
  y: number;
  history: { tick: number; pop: number }[];
  /** Ticks spent with ≥ MIGRATION_SHARE of members in each biome. */
  biomeTime: Float64Array;
  established: Uint8Array;
  /** Where it came from: evolved in the world, added by the player, or designed by the player. */
  origin?: 'world' | 'player' | 'designed';
}

/** 'player' = something the player did (tools and world events). */
export type LogKind = 'founding' | 'speciation' | 'extinction' | 'migration' | 'player';

export interface LogEntry {
  tick: number;
  kind: LogKind;
  text: string;
  speciesId: number;
  x: number;
  y: number;
}

export class SpeciesTracker {
  /** All species ever, indexed by id - 1. */
  readonly records: SpeciesRecord[] = [];
  readonly log: LogEntry[] = [];
  private rng: Rng;
  private usedNames = new Set<string>();

  constructor(rng: Rng) {
    this.rng = rng;
  }

  get(id: number): SpeciesRecord | undefined {
    return this.records[id - 1];
  }

  /** A brand-new lineage (founders placed by the world or by the player). */
  newRoot(tick: number, x: number, y: number, announce?: string, opts: { name?: string; origin?: 'world' | 'player' | 'designed' } = {}): number {
    let genus: string;
    let epithet = 'primus';
    const custom = opts.name?.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (custom) {
      // a name the player chose: first word as the genus, the rest (if any) as the species name
      const words = custom.split(' ');
      genus = words[0];
      epithet = words.slice(1).join(' ') || 'novus';
    } else genus = inventGenus(this.rng);
    const rec = this.create(genus, epithet, null, tick);
    if (opts.origin) rec.origin = opts.origin;
    rec.x = x;
    rec.y = y;
    this.push({ tick, kind: 'founding', text: announce ? `${announce} ${rec.name}.` : `${rec.name} was founded.`, speciesId: rec.id, x, y });
    return rec.id;
  }

  private create(genus: string, epithet: string, parentId: number | null, tick: number): SpeciesRecord {
    let name = `${genus} ${epithet}`;
    for (let k = 2; this.usedNames.has(name); k++) name = `${genus} ${epithet} ${roman(k)}`;
    this.usedNames.add(name);
    const rec: SpeciesRecord = {
      id: this.records.length + 1,
      name,
      genus,
      parentId,
      foundedTick: tick,
      extinctTick: null,
      population: 0,
      peakPopulation: 0,
      centroid: new Float64Array(GENE_COUNT),
      genusCentroid: new Float64Array(GENE_COUNT),
      traitMeans: new Float64Array(TRAIT_COUNT),
      color: 0x8a6a4a,
      homeBiome: 0,
      x: 0,
      y: 0,
      history: [],
      biomeTime: new Float64Array(BIOMES.length),
      established: new Uint8Array(BIOMES.length),
    };
    this.records.push(rec);
    return rec;
  }

  push(e: LogEntry): void {
    this.log.push(e);
    if (this.log.length > MAX_LOG) this.log.splice(0, this.log.length - MAX_LOG);
  }

  /** Re-cluster every living species. Call every CHECK_INTERVAL ticks. */
  update(store: CreatureStore, world: World, tick: number): void {
    // ---- group living creatures by species ----
    const members = new Map<number, number[]>();
    for (let i = 0; i < store.end; i++) {
      if (!store.alive[i]) continue;
      const sp = store.species[i];
      let list = members.get(sp);
      if (!list) members.set(sp, (list = []));
      list.push(i);
    }
    // ---- try to split each species (at most once per check) ----
    const existing = this.records.length;
    for (let r = 0; r < existing; r++) {
      const rec = this.records[r];
      const list = members.get(rec.id);
      if (!list || list.length < 2 * MIN_MEMBERS) continue;
      // Two ways to become separate species:
      //  1. the genomes have drifted far apart (typically after a long geographic separation), or
      //  2. two groups that look different no longer accept each other as mates (mate choice).
      let split = twoMeans(store, list);
      let byMating = false;
      if (split && (split[0].length < MIN_MEMBERS || split[1].length < MIN_MEMBERS || centroidDistance(split[2], split[3]) < SPLIT_DISTANCE)) {
        split = null;
        const looks = cueTwoMeans(store, list);
        if (looks && looks[0].length >= MIN_MEMBERS && looks[1].length >= MIN_MEMBERS &&
          acceptanceRate(store, looks[0], looks[1]) < MATING_SPLIT_ACCEPTANCE &&
          acceptanceRate(store, looks[0], looks[0]) > MATING_SAME_ACCEPTANCE && acceptanceRate(store, looks[1], looks[1]) > MATING_SAME_ACCEPTANCE) {
          const ca = centroidOf(store, looks[0]);
          const cb = centroidOf(store, looks[1]);
          split = [looks[0], looks[1], ca, cb];
          byMating = true;
        }
      }
      if (!split) continue;
      const [ga, gb, ca, cb] = split;
      // the group further from the species' previous average is the new species
      const aIsNew = rec.population > 0 && centroidDistance(ca, rec.centroid) > centroidDistance(cb, rec.centroid);
      const newGroup = aIsNew ? ga : gb;
      const oldGroup = aIsNew ? gb : ga;
      const newCentroid = aIsNew ? ca : cb;
      // keep the genus unless the lineage has drifted far from the genus founder
      const farFromGenus = centroidDistance(newCentroid, rec.genusCentroid) > 2.5 * SPLIT_DISTANCE;
      const genus = farFromGenus ? inventGenus(this.rng) : rec.genus;
      const epithet = describeDifference(traitMeansOf(store, newGroup), traitMeansOf(store, oldGroup), this.rng, (e) => this.usedNames.has(`${genus} ${e}`));
      const child = this.create(genus, epithet, rec.id, tick);
      child.genusCentroid.set(farFromGenus ? newCentroid : rec.genusCentroid);
      for (const i of newGroup) store.species[i] = child.id;
      members.set(rec.id, oldGroup);
      members.set(child.id, newGroup);
      const [mx, my] = meanPosition(store, newGroup);
      this.push({
        tick,
        kind: 'speciation',
        text: `${child.name} split from ${rec.name} (${newGroup.length} individuals)${byMating ? ': the two groups look different and no longer accept each other as mates' : ''}. ${describeChange(store, newGroup, oldGroup)}`,
        speciesId: child.id,
        x: mx,
        y: my,
      });
    }
    // ---- refresh every species' summary; detect extinction and migration ----
    for (const rec of this.records) {
      if (rec.extinctTick !== null) continue;
      const list = members.get(rec.id) ?? [];
      const first = rec.history.length === 0;
      rec.population = list.length;
      rec.peakPopulation = Math.max(rec.peakPopulation, list.length);
      rec.history.push({ tick, pop: list.length });
      if (rec.history.length > MAX_HISTORY) rec.history = rec.history.filter((_, k) => k % 2 === 0 || k >= MAX_HISTORY / 2);
      if (list.length === 0) {
        if (!first) {
          rec.extinctTick = tick;
          this.push({ tick, kind: 'extinction', text: `${rec.name} went extinct after ${formatAge(tick - rec.foundedTick)}.`, speciesId: rec.id, x: rec.x, y: rec.y });
        }
        continue;
      }
      rec.centroid.set(centroidOf(store, list));
      if (first && rec.parentId === null) rec.genusCentroid.set(rec.centroid);
      rec.traitMeans.set(traitMeansOf(store, list));
      [rec.x, rec.y] = meanPosition(store, list);
      rec.color = meanColor(rec.traitMeans);
      // where do they live?
      const share = new Float64Array(BIOMES.length);
      for (const i of list) share[world.biome[world.cellIndex(store.x[i], store.y[i])]]++;
      let home = 0;
      for (let b = 0; b < share.length; b++) {
        share[b] /= list.length;
        if (share[b] > share[home]) home = b;
      }
      rec.homeBiome = home;
      for (let b = 0; b < share.length; b++) {
        if (BIOMES[b].barrier) continue;
        if (first || rec.history.length <= 2) {
          // where a species starts out does not count as a migration
          if (share[b] >= MIGRATION_SHARE) rec.established[b] = 1;
          continue;
        }
        if (share[b] >= MIGRATION_SHARE) {
          rec.biomeTime[b] += CHECK_INTERVAL;
          if (!rec.established[b] && rec.biomeTime[b] >= MIGRATION_TICKS) {
            rec.established[b] = 1;
            this.push({
              tick,
              kind: 'migration',
              text: `${rec.name} is now established in ${BIOMES[b].name.toLowerCase()} (${Math.round(share[b] * 100)}% of the species lives there).`,
              speciesId: rec.id,
              x: rec.x,
              y: rec.y,
            });
          }
        } else rec.biomeTime[b] = 0;
      }
    }
  }

  living(): SpeciesRecord[] {
    return this.records.filter((r) => r.extinctTick === null && r.population > 0);
  }
}

// ---------------------------------------------------------------------------------------------

function geneVector(store: CreatureStore, i: number, out: Float64Array): void {
  const o = i * GENE_COUNT * 2;
  for (let g = 0; g < GENE_COUNT; g++) out[g] = (store.genome[o + g * 2] + store.genome[o + g * 2 + 1]) * 0.5;
}

function centroidOf(store: CreatureStore, list: number[]): Float64Array {
  const c = new Float64Array(GENE_COUNT);
  const v = new Float64Array(GENE_COUNT);
  for (const i of list) {
    geneVector(store, i, v);
    for (let g = 0; g < GENE_COUNT; g++) c[g] += v[g];
  }
  for (let g = 0; g < GENE_COUNT; g++) c[g] /= Math.max(1, list.length);
  return c;
}

/** Distance between two average genomes, in the same units as geneticDistance. */
export function centroidDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let g = 0; g < GENE_COUNT; g++) {
    const d = a[g] - b[g];
    s += d * d;
  }
  return Math.sqrt(s / GENE_COUNT) / (FOUNDER_SD / Math.SQRT2);
}

function sqDist(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let g = 0; g < a.length; g++) {
    const d = a[g] - b[g];
    s += d * d;
  }
  return s;
}

/**
 * Split a list of creatures into two groups by 2-means on gene values.
 * Seeds: the member furthest from the average, then the member furthest from that one.
 * Exported for tests.
 */
export function twoMeans(store: CreatureStore, list: number[]): [number[], number[], Float64Array, Float64Array] | null {
  const vecs = list.map((i) => {
    const v = new Float64Array(GENE_COUNT);
    geneVector(store, i, v);
    return v;
  });
  return twoMeansOf(vecs, list, GENE_COUNT);
}

export function cueTwoMeans(store: CreatureStore, list: number[]): [number[], number[], Float64Array, Float64Array] | null {
  const vecs = list.map((i) => {
    const v = new Float64Array(5);
    cueVector(store, i, v);
    return v;
  });
  return twoMeansOf(vecs, list, 5);
}

/** Visible mating cues as a vector (same scaling as mating.ts), for finding groups that look different. */
export function cueVector(store: CreatureStore, i: number, out: Float64Array): void {
  out[0] = store.lab[i * 3] / COLOUR_SCALE;
  out[1] = store.lab[i * 3 + 1] / COLOUR_SCALE;
  out[2] = store.lab[i * 3 + 2] / COLOUR_SCALE;
  out[3] = Math.log(store.trait(i, T.size)) / SIZE_SCALE;
  out[4] = store.trait(i, T.diet) / DIET_SCALE;
}

/** 2-means on vectors (deterministic start: the point furthest from the mean, then the point furthest from that). */
function twoMeansOf(vecs: Float64Array[], list: number[], dim: number): [number[], number[], Float64Array, Float64Array] | null {
  if (list.length < 2) return null;
  const mean = new Float64Array(dim);
  for (const v of vecs) for (let g = 0; g < dim; g++) mean[g] += v[g] / vecs.length;
  let a = 0;
  for (let k = 1; k < vecs.length; k++) if (sqDist(vecs[k], mean) > sqDist(vecs[a], mean)) a = k;
  let b = a === 0 ? 1 : 0;
  for (let k = 0; k < vecs.length; k++) if (k !== a && sqDist(vecs[k], vecs[a]) > sqDist(vecs[b], vecs[a])) b = k;
  const ca = Float64Array.from(vecs[a]);
  const cb = Float64Array.from(vecs[b]);
  let assign = new Uint8Array(vecs.length);
  for (let round = 0; round < KMEANS_ROUNDS; round++) {
    assign = new Uint8Array(vecs.length);
    for (let k = 0; k < vecs.length; k++) assign[k] = sqDist(vecs[k], ca) <= sqDist(vecs[k], cb) ? 0 : 1;
    ca.fill(0);
    cb.fill(0);
    let na = 0;
    let nb = 0;
    for (let k = 0; k < vecs.length; k++) {
      const target = assign[k] === 0 ? ca : cb;
      for (let g = 0; g < dim; g++) target[g] += vecs[k][g];
      if (assign[k] === 0) na++;
      else nb++;
    }
    if (na === 0 || nb === 0) return null;
    for (let g = 0; g < dim; g++) {
      ca[g] /= na;
      cb[g] /= nb;
    }
  }
  const ga: number[] = [];
  const gb: number[] = [];
  for (let k = 0; k < list.length; k++) (assign[k] === 0 ? ga : gb).push(list[k]);
  return [ga, gb, ca, cb];
}

/**
 * Fraction of sampled pairs (one from each group, or two from the same group when b === a) that
 * would accept each other as mates. Deterministic sample of up to `pairs` pairs.
 */
export function acceptanceRate(store: CreatureStore, a: number[], b: number[], pairs = 200): number {
  let ok = 0;
  let n = 0;
  for (let k = 0; k < pairs; k++) {
    const i = a[(k * 7919) % a.length];
    const j = b[(k * 104729 + 31) % b.length];
    if (i === j) continue;
    n++;
    if (mutuallyAcceptable(store, i, j)) ok++;
  }
  return n ? ok / n : 1;
}

function traitMeansOf(store: CreatureStore, list: number[]): Float64Array {
  const m = new Float64Array(TRAIT_COUNT);
  for (const i of list) for (let t = 0; t < TRAIT_COUNT; t++) m[t] += store.traits[i * TRAIT_COUNT + t];
  for (let t = 0; t < TRAIT_COUNT; t++) m[t] /= Math.max(1, list.length);
  return m;
}

function meanPosition(store: CreatureStore, list: number[]): [number, number] {
  let x = 0;
  let y = 0;
  for (const i of list) {
    x += store.x[i];
    y += store.y[i];
  }
  return [x / Math.max(1, list.length), y / Math.max(1, list.length)];
}

/** One plain sentence on how the new group differs from the one it left. */
function describeChange(store: CreatureStore, newGroup: number[], oldGroup: number[]): string {
  const a = traitMeansOf(store, newGroup);
  const b = traitMeansOf(store, oldGroup);
  const opt = a[T.thermalOpt] - b[T.thermalOpt];
  const size = a[T.size] - b[T.size];
  const diet = a[T.diet] - b[T.diet];
  const parts: string[] = [];
  if (Math.abs(diet) >= 0.1) parts.push(`eats ${diet > 0 ? 'more meat' : 'more plants'} (diet ${a[T.diet].toFixed(2)} vs ${b[T.diet].toFixed(2)})`);
  if (Math.abs(opt) >= 1) parts.push(`prefers ${Math.abs(opt).toFixed(1)} °C ${opt > 0 ? 'warmer' : 'colder'}`);
  const sizePart = `${Math.round((Math.abs(size) / b[T.size]) * 100)}% ${size > 0 ? 'larger' : 'smaller'}`;
  if (Math.abs(size) / b[T.size] >= 0.08) parts.push(parts.length ? sizePart : `is ${sizePart}`);
  if (parts.length === 0) return 'They differ mostly in genes that do not show.';
  return `It ${parts[0]}${parts[1] ? ` and is ${parts[1]}` : ''}.`;
}

function meanColor(traitMeans: Float64Array): number {
  const h = traitMeans[T.hue];
  const s = Math.max(0.45, traitMeans[T.saturation]);
  const l = Math.min(0.65, Math.max(0.35, traitMeans[T.lightness]));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  const to = (v: number): number => Math.max(0, Math.min(255, Math.round((v + m) * 255)));
  return (to(r) << 16) | (to(g) << 8) | to(b);
}

function formatAge(ticks: number): string {
  const days = ticks / DAY_TICKS;
  return days < 2 ? `${Math.max(1, Math.round(days * 24))} hours` : `${Math.round(days)} days`;
}

function roman(n: number): string {
  const map: [number, string][] = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  for (const [v, s] of map) while (n >= v) {
    out += s;
    n -= v;
  }
  return out;
}

