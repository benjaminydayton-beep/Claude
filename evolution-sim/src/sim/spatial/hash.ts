import type { CreatureStore } from '../creatures/store';

/**
 * Uniform spatial hash for neighbour queries (no O(n²) loops).
 * Rebuilt every tick with a counting sort: O(n), no allocation after the first build.
 */
export class SpatialHash {
  readonly cellSize: number;
  readonly cols: number;
  private cellStart: Int32Array;
  private cellCount: Int32Array;
  private items: Int32Array = new Int32Array(0);
  private cellOf: Int32Array = new Int32Array(0);

  constructor(worldExtent: number, cellSize = 8) {
    this.cellSize = cellSize;
    this.cols = Math.ceil(worldExtent / cellSize);
    this.cellStart = new Int32Array(this.cols * this.cols + 1);
    this.cellCount = new Int32Array(this.cols * this.cols);
  }

  private cellIndex(x: number, y: number): number {
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cellSize)));
    const cy = Math.min(this.cols - 1, Math.max(0, Math.floor(y / this.cellSize)));
    return cy * this.cols + cx;
  }

  rebuild(store: CreatureStore): void {
    if (this.items.length < store.capacity) {
      this.items = new Int32Array(store.capacity);
      this.cellOf = new Int32Array(store.capacity);
    }
    const count = this.cellCount;
    count.fill(0);
    for (let s = 0; s < store.end; s++) {
      if (!store.alive[s]) continue;
      const c = this.cellIndex(store.x[s], store.y[s]);
      this.cellOf[s] = c;
      count[c]++;
    }
    const start = this.cellStart;
    start[0] = 0;
    for (let c = 0; c < count.length; c++) start[c + 1] = start[c] + count[c];
    count.fill(0);
    for (let s = 0; s < store.end; s++) {
      if (!store.alive[s]) continue;
      const c = this.cellOf[s];
      this.items[start[c] + count[c]++] = s;
    }
  }

  /**
   * Write the slots of every creature whose hash cell overlaps the circle into `out`
   * (caller checks exact distance). Returns how many were written (capped at out.length).
   */
  query(x: number, y: number, r: number, out: Int32Array): number {
    const cs = this.cellSize;
    const x0 = Math.max(0, Math.floor((x - r) / cs));
    const x1 = Math.min(this.cols - 1, Math.floor((x + r) / cs));
    const y0 = Math.max(0, Math.floor((y - r) / cs));
    const y1 = Math.min(this.cols - 1, Math.floor((y + r) / cs));
    let n = 0;
    const cap = out.length;
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const c = cy * this.cols + cx;
        const end = this.cellStart[c + 1];
        for (let i = this.cellStart[c]; i < end && n < cap; i++) out[n++] = this.items[i];
      }
    }
    return n;
  }

  /** Call fn(slot) for every creature whose hash cell overlaps the circle (caller checks exact distance). */
  forEachNear(x: number, y: number, r: number, fn: (slot: number) => void): void {
    const cs = this.cellSize;
    const x0 = Math.max(0, Math.floor((x - r) / cs));
    const x1 = Math.min(this.cols - 1, Math.floor((x + r) / cs));
    const y0 = Math.max(0, Math.floor((y - r) / cs));
    const y1 = Math.min(this.cols - 1, Math.floor((y + r) / cs));
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const c = cy * this.cols + cx;
        const end = this.cellStart[c + 1];
        for (let i = this.cellStart[c]; i < end; i++) fn(this.items[i]);
      }
    }
  }
}
