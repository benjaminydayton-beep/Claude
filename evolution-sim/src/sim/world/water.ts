import { B } from './biomes';
import type { World } from './World';

/**
 * Drinking water. Fresh water = lakes and wetlands. Salt water = shallow coast and deep ocean
 * (only good swimmers can drink it). For every cell we store the nearest drinkable cell of each
 * kind and the distance to it, so a thirsty creature that can sense the water knows where to go.
 */
export class WaterMap {
  /** Nearest fresh-water cell index, or -1 if none. */
  readonly nearestFresh: Int32Array;
  readonly freshDist: Float32Array;
  readonly nearestSalt: Int32Array;
  readonly saltDist: Float32Array;
  private world: World;

  constructor(world: World) {
    this.world = world;
    this.nearestFresh = new Int32Array(world.cells);
    this.freshDist = new Float32Array(world.cells);
    this.nearestSalt = new Int32Array(world.cells);
    this.saltDist = new Float32Array(world.cells);
    this.update();
  }

  isFresh(c: number): boolean {
    const b = this.world.biome[c];
    return b === B.LAKE || b === B.WETLAND;
  }

  isSalt(c: number): boolean {
    const b = this.world.biome[c];
    return b === B.COAST || b === B.DEEP_OCEAN;
  }

  /** Recompute (call after biomes change). */
  update(): void {
    bfs(this.world.size, (c) => this.isFresh(c), this.nearestFresh, this.freshDist);
    bfs(this.world.size, (c) => this.isSalt(c), this.nearestSalt, this.saltDist);
  }

  /** Can a creature standing in cell c drink here (in or next to suitable water)? */
  canDrink(c: number, canDrinkSalt: boolean): boolean {
    return this.freshDist[c] <= 1.5 || (canDrinkSalt && this.saltDist[c] <= 1.5);
  }
}

/** Multi-source breadth-first search on the 8-neighbour grid (distance in cells, diagonal = √2 approx). */
function bfs(size: number, isSource: (c: number) => boolean, nearest: Int32Array, dist: Float32Array): void {
  const N = size * size;
  nearest.fill(-1);
  dist.fill(1e9);
  const queue = new Int32Array(N);
  let qh = 0;
  let qt = 0;
  for (let c = 0; c < N; c++) {
    if (isSource(c)) {
      nearest[c] = c;
      dist[c] = 0;
      queue[qt++] = c;
    }
  }
  while (qh < qt) {
    const c = queue[qh++];
    const cx = c % size;
    const cy = (c / size) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const nc = ny * size + nx;
        if (nearest[nc] !== -1) continue;
        nearest[nc] = nearest[c];
        const sx = (nearest[c] % size) - nx;
        const sy = ((nearest[c] / size) | 0) - ny;
        dist[nc] = Math.sqrt(sx * sx + sy * sy);
        queue[qt++] = nc;
      }
    }
  }
}
