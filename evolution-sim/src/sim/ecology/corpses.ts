import type { World } from '../world/World';
import type { EnergyLedger } from '../core/ledger';
import type { Plants } from './plants';
import { DT } from '../core/clock';

/**
 * Corpses. When a creature dies its body and remaining reserve become a corpse at that spot.
 * Corpses can be eaten (scavenged) and they rot: DECAY_RATE of their energy per second leaves the
 * energy stock (booked in the ledger as decay). Rotting also enriches the soil in proportion,
 * making plants in that cell grow faster. Soil fertility is a nutrient level, not stored energy,
 * so ALL rotted energy is booked as lost; the nutrients only change how fast sunlight is captured.
 */
export const DECAY_RATE = 0.01;
/** Soil nutrient units added per eu of corpse energy that rots into the ground. */
export const NUTRIENT_PER_EU = 0.0036;
/**
 * Carrion quality. Meat is fully nourishing when fresh and gets harder to digest as it ages:
 * digestibility = exp(−age / CARRION_FRESH_SECONDS). Energy eaten but not absorbed is booked as
 * digestion loss. This makes a fresh kill worth far more to a meat-eater than old remains.
 */
export const CARRION_FRESH_SECONDS = 1e9;
/** Corpses smaller than this (eu) vanish (booked as decay). */
const MIN_CORPSE = 0.5;

export class Corpses {
  capacity: number;
  x: Float32Array;
  y: Float32Array;
  energy: Float64Array;
  alive: Uint8Array;
  /** Ticks since death, and whether a predator made the kill. */
  age: Uint32Array;
  fromKill: Uint8Array;
  count = 0;
  end = 0;
  private free: number[] = [];
  /** Per world cell: first corpse index (or -1); per corpse: next index in the same cell. */
  private head: Int32Array;
  private next: Int32Array;
  private cellOf: Int32Array;
  private world: World;

  constructor(world: World, capacity = 4096) {
    this.world = world;
    this.capacity = capacity;
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.energy = new Float64Array(capacity);
    this.alive = new Uint8Array(capacity);
    this.age = new Uint32Array(capacity);
    this.fromKill = new Uint8Array(capacity);
    this.next = new Int32Array(capacity);
    this.cellOf = new Int32Array(capacity);
    this.head = new Int32Array(world.cells).fill(-1);
  }

  /** Add a corpse; returns its index, or -1. If the pool is full, the energy rots at once instead (booked as decay). */
  add(x: number, y: number, e: number, ledger: EnergyLedger, plants: Plants, fromKill = false): number {
    if (e <= 0) return -1;
    let i: number;
    if (this.free.length) i = this.free.pop()!;
    else if (this.end < this.capacity) i = this.end++;
    else {
      this.rot(this.world.cellIndex(x, y), e, ledger, plants);
      return -1;
    }
    this.x[i] = x;
    this.y[i] = y;
    this.energy[i] = e;
    this.alive[i] = 1;
    this.age[i] = 0;
    this.fromKill[i] = fromKill ? 1 : 0;
    this.count++;
    return i;
  }

  private rot(cell: number, e: number, ledger: EnergyLedger, plants: Plants): void {
    ledger.decay += e;
    plants.soil[cell] += e * NUTRIENT_PER_EU;
  }

  private remove(i: number): void {
    this.alive[i] = 0;
    this.energy[i] = 0;
    this.count--;
    this.free.push(i);
  }

  /** Fraction of corpse i's energy a meat-eater can still absorb (1 when fresh). */
  digestibility(i: number): number {
    return Math.exp((-this.age[i] * DT) / CARRION_FRESH_SECONDS);
  }

  /** Take up to `amount` eu from corpse i. Returns what was taken. */
  take(i: number, amount: number): number {
    const t = Math.min(amount, this.energy[i]);
    this.energy[i] -= t;
    return t;
  }

  /** Decay every corpse one tick, and rebuild the per-cell index. */
  step(ledger: EnergyLedger, plants: Plants): void {
    this.head.fill(-1);
    const w = this.world;
    let heat = 0;
    for (let i = 0; i < this.end; i++) {
      if (!this.alive[i]) continue;
      const c = w.cellIndex(this.x[i], this.y[i]);
      const d = this.energy[i] < MIN_CORPSE ? this.energy[i] : this.energy[i] * DECAY_RATE * DT;
      this.energy[i] -= d;
      heat += d;
      if (this.age[i] < 4e9) this.age[i]++;
      plants.soil[c] += d * NUTRIENT_PER_EU;
      if (this.energy[i] <= 0) {
        this.remove(i);
        continue;
      }
      this.cellOf[i] = c;
      this.next[i] = this.head[c];
      this.head[c] = i;
    }
    ledger.decay += heat;
  }

  /** Nearest corpse with at least `minEnergy` within r metres of (x, y), or -1. */
  nearest(x: number, y: number, r: number, minEnergy = 1): number {
    const w = this.world;
    const cs = w.cellSize;
    const x0 = Math.max(0, Math.floor((x - r) / cs));
    const x1 = Math.min(w.size - 1, Math.floor((x + r) / cs));
    const y0 = Math.max(0, Math.floor((y - r) / cs));
    const y1 = Math.min(w.size - 1, Math.floor((y + r) / cs));
    let best = -1;
    let bestD = r * r;
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let i = this.head[cy * w.size + cx]; i >= 0; i = this.next[i]) {
          if (this.energy[i] < minEnergy) continue;
          const dx = this.x[i] - x;
          const dy = this.y[i] - y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD) {
            bestD = d2;
            best = i;
          }
        }
      }
    }
    return best;
  }

  total(): number {
    let t = 0;
    for (let i = 0; i < this.end; i++) if (this.alive[i]) t += this.energy[i];
    return t;
  }
}
