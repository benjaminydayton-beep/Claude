import { GENE_COUNT, TRAIT_COUNT } from '../traits/traits';

/**
 * All creatures, stored as one typed array per field ("struct of arrays"), indexed by slot.
 * Slots are reused after death; ids are never reused. No per-creature objects, so thousands
 * of creatures stay fast. The store grows (doubling) if it runs out of slots.
 */
export const enum Action {
  Rest = 0,
  Graze = 1,
  Drink = 2,
  SeekMate = 3,
  Explore = 4,
  SeekComfort = 5,
  Scavenge = 6,
  Hunt = 7,
  Flee = 8,
  Herd = 9,
}
export const ACTION_LABELS = [
  'Resting', 'Grazing', 'Going to drink', 'Looking for a mate', 'Exploring', 'Seeking a better temperature',
  'Eating a carcass', 'Hunting', 'Fleeing', 'Staying with the herd',
];
export const ACTION_COUNT = 10;

export const enum DeathCause {
  Starved = 0,
  Thirst = 1,
  OldAge = 2,
  Drowned = 3,
  Exposure = 4,
  Killed = 5,
  Plague = 6,
  Meteor = 7,
  Culled = 8,
}
export const DEATH_LABELS = ['starved', 'died of thirst', 'died of old age', 'drowned', 'died of heat or cold', 'killed by predators', 'died of plague', 'killed by the meteor', 'removed by you'];
export const DEATH_CAUSES = 9;

type ArrayCtor = Float64ArrayConstructor | Float32ArrayConstructor | Int32ArrayConstructor | Uint32ArrayConstructor | Uint8ArrayConstructor | Uint16ArrayConstructor;

/** Field name → (constructor, values per creature). */
const FIELDS = {
  alive: [Uint8Array, 1],
  id: [Uint32Array, 1],
  x: [Float32Array, 1],
  y: [Float32Array, 1],
  heading: [Float32Array, 1],
  /** Current speed this tick, m/s (for animation and movement cost). */
  moving: [Float32Array, 1],
  /** Energy reserve, eu (Float64 so the energy ledger balances exactly). */
  energy: [Float64Array, 1],
  /** Energy locked in body tissue, eu. */
  body: [Float64Array, 1],
  hydration: [Float32Array, 1],
  health: [Float32Array, 1],
  /** Age in ticks. */
  age: [Uint32Array, 1],
  birthTick: [Uint32Array, 1],
  generation: [Uint32Array, 1],
  parentA: [Uint32Array, 1],
  parentB: [Uint32Array, 1],
  matingCooldown: [Uint32Array, 1],
  action: [Uint8Array, 1],
  /** Target point of the current action. */
  tx: [Float32Array, 1],
  ty: [Float32Array, 1],
  /** Slot of the target creature (mate) or -1. */
  target: [Int32Array, 1],
  /** Last remembered drinking spot (cell index) or -1. */
  waterMemory: [Int32Array, 1],
  /** Ticks without completing anything (drives exploring). */
  boredom: [Uint16Array, 1],
  /** Number of children born. */
  children: [Uint16Array, 1],
  /** Utility scores from the last decision (for the inspector). */
  scores: [Float32Array, ACTION_COUNT],
  /** Energy spent last tick on movement, eu/s (for the inspector's budget). */
  moveCost: [Float32Array, 1],
  /** Cached total trait upkeep, eu/s, and bite rate, eu/s (refreshed when body mass changes). */
  upkeepRate: [Float32Array, 1],
  biteRate: [Float32Array, 1],
  /** Body mass when the caches were last refreshed. */
  cachedMass: [Float32Array, 1],
  /** Ready to breed (refreshed at the start of each tick). */
  willing: [Uint8Array, 1],
  /** Species id (assigned by the species tracker; inherited at birth). */
  species: [Int32Array, 1],
  /** Temperature stress, °C beyond the comfortable range, and its energy cost in eu/s
   *  (both refreshed on the decision schedule). */
  stress: [Float32Array, 1],
  stressCost: [Float32Array, 1],
  /** Fraction of food energy absorbed from plants and from meat (fixed at birth by the diet gene). */
  effPlant: [Float32Array, 1],
  effMeat: [Float32Array, 1],
  /** Colour in OKLab (fixed at birth), for camouflage. */
  lab: [Float32Array, 3],
  /** Attack strength and resistance (refreshed with the body caches). */
  attack: [Float32Array, 1],
  resist: [Float32Array, 1],
  /** Ticks until it can attack again. */
  attackCooldown: [Uint16Array, 1],
  /** Corpse being eaten (Scavenge) or -1. */
  corpse: [Int32Array, 1],
  /** Ticks since it was last attacked (0 = never / long ago); used for the cause of death and fear. */
  attackedAgo: [Uint16Array, 1],
  /** Current fear level 0..1 (for alarm calls and the inspector). */
  fear: [Float32Array, 1],
  /** Slot of the last attacker whose bite landed on it, or -1. */
  hitBy: [Int32Array, 1],
  /** The parent that cares for it while young: slot, and that parent's id (to check the slot is still it). */
  carer: [Int32Array, 1],
  carerId: [Uint32Array, 1],
  /** Plague: ticks of infection left (0 = not infected), and ticks of immunity left afterwards. */
  infected: [Uint16Array, 1],
  immune: [Uint16Array, 1],
  genome: [Float32Array, GENE_COUNT * 2],
  traits: [Float32Array, TRAIT_COUNT],
} as const satisfies Record<string, readonly [ArrayCtor, number]>;

type FieldName = keyof typeof FIELDS;
type FieldArray<K extends FieldName> = InstanceType<(typeof FIELDS)[K][0]>;

export class CreatureStore {
  capacity: number;
  /** Highest slot index ever used + 1 (iterate 0..end, skipping dead slots). */
  end = 0;
  count = 0;
  nextId = 1;
  private free: number[] = [];

  alive!: Uint8Array;
  id!: Uint32Array;
  x!: Float32Array;
  y!: Float32Array;
  heading!: Float32Array;
  moving!: Float32Array;
  energy!: Float64Array;
  body!: Float64Array;
  hydration!: Float32Array;
  health!: Float32Array;
  age!: Uint32Array;
  birthTick!: Uint32Array;
  generation!: Uint32Array;
  parentA!: Uint32Array;
  parentB!: Uint32Array;
  matingCooldown!: Uint32Array;
  action!: Uint8Array;
  tx!: Float32Array;
  ty!: Float32Array;
  target!: Int32Array;
  waterMemory!: Int32Array;
  boredom!: Uint16Array;
  children!: Uint16Array;
  scores!: Float32Array;
  moveCost!: Float32Array;
  upkeepRate!: Float32Array;
  biteRate!: Float32Array;
  cachedMass!: Float32Array;
  willing!: Uint8Array;
  species!: Int32Array;
  stress!: Float32Array;
  stressCost!: Float32Array;
  effPlant!: Float32Array;
  effMeat!: Float32Array;
  lab!: Float32Array;
  attack!: Float32Array;
  resist!: Float32Array;
  attackCooldown!: Uint16Array;
  corpse!: Int32Array;
  attackedAgo!: Uint16Array;
  fear!: Float32Array;
  hitBy!: Int32Array;
  carer!: Int32Array;
  carerId!: Uint32Array;
  infected!: Uint16Array;
  immune!: Uint16Array;
  genome!: Float32Array;
  traits!: Float32Array;

  constructor(capacity = 4096) {
    this.capacity = capacity;
    for (const name of Object.keys(FIELDS) as FieldName[]) {
      const [Ctor, n] = FIELDS[name];
      (this as unknown as Record<string, unknown>)[name] = new Ctor(capacity * n);
    }
  }

  private grow(): void {
    const old = this.capacity;
    this.capacity = old * 2;
    for (const name of Object.keys(FIELDS) as FieldName[]) {
      const [Ctor, n] = FIELDS[name];
      const next = new Ctor(this.capacity * n);
      next.set((this as unknown as Record<string, FieldArray<typeof name>>)[name]);
      (this as unknown as Record<string, unknown>)[name] = next;
    }
  }

  /** Allocate a slot for a new creature (fields zeroed, alive = 1, fresh id). */
  allocate(): number {
    let slot: number;
    if (this.free.length > 0) slot = this.free.pop()!;
    else {
      if (this.end >= this.capacity) this.grow();
      slot = this.end++;
    }
    for (const name of Object.keys(FIELDS) as FieldName[]) {
      const n = FIELDS[name][1];
      ((this as unknown as Record<string, FieldArray<typeof name>>)[name]).fill(0, slot * n, slot * n + n);
    }
    this.alive[slot] = 1;
    this.id[slot] = this.nextId++;
    this.target[slot] = -1;
    this.waterMemory[slot] = -1;
    this.corpse[slot] = -1;
    this.hitBy[slot] = -1;
    this.carer[slot] = -1;
    this.count++;
    return slot;
  }

  /** Free a slot (the creature must already be marked dead or be alive; count is adjusted). */
  release(slot: number): void {
    this.alive[slot] = 0;
    this.count--;
    this.free.push(slot);
  }

  trait(slot: number, t: number): number {
    return this.traits[slot * TRAIT_COUNT + t];
  }

  /** Mean of the two alleles of a gene. */
  geneValue(slot: number, gene: number): number {
    const o = (slot * GENE_COUNT + gene) * 2;
    return (this.genome[o] + this.genome[o + 1]) * 0.5;
  }

  /** Find the slot of a living creature by id (linear scan; used only by UI queries). */
  slotOf(id: number): number {
    for (let s = 0; s < this.end; s++) if (this.alive[s] && this.id[s] === id) return s;
    return -1;
  }

  /** All arrays, for hashing. */
  arrays(): ArrayBufferView[] {
    return (Object.keys(FIELDS) as FieldName[]).map((n) => (this as unknown as Record<string, ArrayBufferView>)[n]);
  }

  freeSlots(): readonly number[] {
    return this.free;
  }
}
