import type { Rng } from '../core/rng';
import { Noise2D } from './noise';

/**
 * Procedural terrain: a continent surrounded by ocean, with mountain ridges and inland lakes.
 * Latitude runs north (y = 0, cold) to south (y = size-1, hot).
 */
export interface TerrainData {
  size: number;
  /** -1..1, sea level 0. */
  elevation: Float32Array;
  /** 1 = water cell not connected to the open ocean (fresh water). */
  lake: Uint8Array;
  /** Long-term base temperature, °C (latitude + altitude + noise). */
  baseTemp: Float32Array;
  /** Long-term base moisture 0..1. */
  baseMoist: Float32Array;
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Degrees of cooling at a given elevation: gentle on lowland, steep on mountains. */
export function altitudeCooling(e: number): number {
  if (e <= 0) return 0;
  return 14 * e + 32 * Math.max(0, e - 0.35);
}

export function generateTerrain(rng: Rng, size: number): TerrainData {
  const n = new Noise2D(rng.fork('terrain-noise'));
  const N = size * size;
  const elevation = new Float32Array(N);
  const lake = new Uint8Array(N);
  const baseTemp = new Float32Array(N);
  const baseMoist = new Float32Array(N);

  // ---- elevation ----
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const dx = (u - 0.5) * 1.05;
      const dy = (v - 0.5) * 0.92;
      const d = Math.sqrt(dx * dx + dy * dy) * 2;
      const warp = n.fbm(u * 2.2 + 3.1, v * 2.2 + 7.7, 3) * 0.3;
      const continent = 1 - smooth(0.7, 1.06, d + warp);
      const base = n.fbm(u * 4 + 10, v * 4 + 10, 5) * 0.28;
      let e = continent * 0.5 + base - 0.22;
      const ridges = n.ridged(u * 2.6 + 50, v * 2.6 + 50, 4);
      const mountainMask = smooth(-0.05, 0.45, n.fbm(u * 1.5 + 90, v * 1.5 + 90, 2));
      e += Math.max(0, ridges - 0.46) * 2.4 * mountainMask * continent;
      const lakeNoise = n.fbm(u * 5 + 200, v * 5 + 200, 3);
      if (lakeNoise > 0.42 && continent > 0.75) e -= (lakeNoise - 0.42) * 2.6;
      // always a ring of ocean at the map edge
      const edge = Math.min(u, 1 - u, v, 1 - v);
      if (edge < 0.07) e = Math.min(e, -0.3 + (e + 0.3) * (edge / 0.07));
      elevation[y * size + x] = Math.max(-1, Math.min(1, e));
    }
  }

  // ---- ocean vs lake ----
  const ocean = findLakes(size, elevation, lake);

  // ---- distance to ocean (for coastal moisture) ----
  const oceanDist = distanceField(size, (c) => ocean[c] === 1);
  const lakeDist = distanceField(size, (c) => lake[c] === 1);

  // ---- temperature and moisture ----
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = y * size + x;
      const u = x / size;
      const v = y / size;
      const e = elevation[c];
      baseTemp[c] = -15.5 + 55 * v + n.fbm(u * 3 + 400, v * 3 + 400, 3) * 6 - altitudeCooling(e);
      let m = 0.5 + 0.5 * n.fbm(u * 3 + 300, v * 3 + 300, 4);
      m += 0.28 * Math.exp(-oceanDist[c] / 9) - 0.12;
      m += 0.25 * Math.exp(-lakeDist[c] / 3);
      // dry belt (like Earth's subtropical deserts) south of the middle of the map
      m -= 0.32 * Math.exp(-(((v - 0.6) / 0.09) ** 2));
      baseMoist[c] = Math.max(0, Math.min(1, m));
    }
  }

  return { size, elevation, lake, baseTemp, baseMoist };
}

/** Grid distance (in cells, 8-neighbour approx) to the nearest cell matching `isSource`. */
export function distanceField(size: number, isSource: (c: number) => boolean): Float32Array {
  const N = size * size;
  const d = new Float32Array(N).fill(1e9);
  for (let c = 0; c < N; c++) if (isSource(c)) d[c] = 0;
  const D = Math.SQRT2;
  // two-pass chamfer distance transform
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = y * size + x;
      let v = d[c];
      if (x > 0) v = Math.min(v, d[c - 1] + 1);
      if (y > 0) {
        v = Math.min(v, d[c - size] + 1);
        if (x > 0) v = Math.min(v, d[c - size - 1] + D);
        if (x < size - 1) v = Math.min(v, d[c - size + 1] + D);
      }
      d[c] = v;
    }
  }
  for (let y = size - 1; y >= 0; y--) {
    for (let x = size - 1; x >= 0; x--) {
      const c = y * size + x;
      let v = d[c];
      if (x < size - 1) v = Math.min(v, d[c + 1] + 1);
      if (y < size - 1) {
        v = Math.min(v, d[c + size] + 1);
        if (x < size - 1) v = Math.min(v, d[c + size + 1] + D);
        if (x > 0) v = Math.min(v, d[c + size - 1] + D);
      }
      d[c] = v;
    }
  }
  return d;
}

/**
 * Water cells connected to the map border are ocean; other water cells are lakes. Fills `lake`
 * (1 = lake) and returns the ocean mask. Re-run after the terrain is edited.
 */
export function findLakes(size: number, elevation: Float32Array, lake: Uint8Array): Uint8Array {
  const N = size * size;
  const ocean = new Uint8Array(N);
  const queue = new Int32Array(N);
  let qh = 0;
  let qt = 0;
  for (let i = 0; i < size; i++) {
    for (const c of [i, (size - 1) * size + i, i * size, i * size + size - 1]) {
      if (elevation[c] < 0 && !ocean[c]) {
        ocean[c] = 1;
        queue[qt++] = c;
      }
    }
  }
  while (qh < qt) {
    const c = queue[qh++];
    const cx = c % size;
    const cy = (c / size) | 0;
    for (let k = 0; k < 4; k++) {
      const nx = cx + (k === 0 ? 1 : k === 1 ? -1 : 0);
      const ny = cy + (k === 2 ? 1 : k === 3 ? -1 : 0);
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const nc = ny * size + nx;
      if (!ocean[nc] && elevation[nc] < 0) {
        ocean[nc] = 1;
        queue[qt++] = nc;
      }
    }
  }
  for (let c = 0; c < N; c++) lake[c] = elevation[c] < 0 && !ocean[c] ? 1 : 0;
  return ocean;
}
