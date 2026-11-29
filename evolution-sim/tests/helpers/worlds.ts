import type { World } from '../../src/sim/world/World';

/**
 * A controlled test world: flat grassland split by a mountain wall into a west half and an east
 * half, each with its own temperature, the same moisture, and the same four fresh-water ponds.
 * Only the temperature differs, so any difference that evolves between the halves is caused by it.
 */
export function twoClimates(westTemp: number, eastTemp: number, moisture = 0.5): (w: World) => void {
  return (w: World) => {
    const n = w.size;
    const mid = Math.floor(n / 2);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const c = y * n + x;
        const edge = x < 2 || y < 2 || x >= n - 2 || y >= n - 2;
        const wall = x >= mid - 2 && x <= mid + 1;
        w.elevation[c] = edge ? -0.4 : wall ? 0.9 : 0.12;
        w.lake[c] = 0;
        w.baseMoist[c] = moisture;
        w.baseTemp[c] = wall ? -15 : x < mid ? westTemp : eastTemp;
      }
    }
    // four ponds per half
    for (const [px, py] of [[0.25, 0.25], [0.25, 0.75], [0.75, 0.25], [0.75, 0.75]]) {
      for (const dx of [0, 1]) {
        for (const dy of [0, 1]) {
          const c = Math.floor(py * n + dy) * n + Math.floor(px * n + dx);
          w.elevation[c] = -0.05;
          w.lake[c] = 1;
        }
      }
    }
  };
}

/**
 * A controlled single-climate world: flat land of one climate (by default cool, fairly dry
 * grassland: 12 °C, moisture 0.28, safely inside the grassland band even when the climate drifts),
 * an ocean ring, and four fresh-water ponds.
 */
export function uniformWorld(temp = 12, moisture = 0.28): (w: World) => void {
  return twoClimatesNoWall(temp, moisture);
}

function twoClimatesNoWall(temp: number, moisture: number): (w: World) => void {
  return (w: World) => {
    const n = w.size;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const c = y * n + x;
        const edge = x < 2 || y < 2 || x >= n - 2 || y >= n - 2;
        w.elevation[c] = edge ? -0.4 : 0.12;
        w.lake[c] = 0;
        w.baseMoist[c] = moisture;
        w.baseTemp[c] = temp;
      }
    }
    for (const [px, py] of [[0.25, 0.25], [0.25, 0.75], [0.75, 0.25], [0.75, 0.75]]) {
      for (const dx of [0, 1]) {
        for (const dy of [0, 1]) {
          const c = Math.floor(py * n + dy) * n + Math.floor(px * n + dx);
          w.elevation[c] = -0.05;
          w.lake[c] = 1;
        }
      }
    }
  };
}

/** Trait values of the meat-eaters that tests place deliberately (never used by the normal game). */
export const TEST_PREDATOR = { diet: 0.9, aggression: 0.6, size: 1.6, speed: 1.2 };
