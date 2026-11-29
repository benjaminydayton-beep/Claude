import type { Rng } from '../core/rng';
import { BIOMES, type BiomeDef, classifyCell } from './biomes';
import { generateTerrain, findLakes, altitudeCooling } from './terrain';
import type { Climate } from './climate';

/**
 * The world grid: terrain, current climate fields and biome map.
 * One cell = CELL_SIZE metres. Cell index c = y * size + x.
 */
export const CELL_SIZE = 2;

export class World {
  readonly size: number;
  readonly cellSize = CELL_SIZE;
  readonly cells: number;
  readonly elevation: Float32Array;
  readonly lake: Uint8Array;
  readonly baseTemp: Float32Array;
  readonly baseMoist: Float32Array;
  /** Local temperature / moisture changes (biome painting, craters - milestone g). */
  readonly tempOffset: Float32Array;
  readonly moistOffset: Float32Array;
  /** Current temperature without the day/night swing, °C. */
  readonly seasonTemp: Float32Array;
  /** Current moisture 0..1. */
  readonly moisture: Float32Array;
  /** Biome id per cell. */
  readonly biome: Uint8Array;
  /** Day/night offset currently applied on top of seasonTemp. */
  dayNight = 0;
  /** Increments whenever the player reshapes the terrain, so the renderer knows to rebuild. */
  terrainVersion = 0;

  constructor(rng: Rng, size: number) {
    const t = generateTerrain(rng, size);
    this.size = size;
    this.cells = size * size;
    this.elevation = t.elevation;
    this.lake = t.lake;
    this.baseTemp = t.baseTemp;
    this.baseMoist = t.baseMoist;
    this.tempOffset = new Float32Array(this.cells);
    this.moistOffset = new Float32Array(this.cells);
    this.seasonTemp = new Float32Array(this.cells);
    this.moisture = new Float32Array(this.cells);
    this.biome = new Uint8Array(this.cells);
  }

  /** World width/height in metres. */
  get extent(): number {
    return this.size * this.cellSize;
  }

  cellIndex(x: number, y: number): number {
    const cx = Math.min(this.size - 1, Math.max(0, Math.floor(x / this.cellSize)));
    const cy = Math.min(this.size - 1, Math.max(0, Math.floor(y / this.cellSize)));
    return cy * this.size + cx;
  }

  biomeOf(c: number): BiomeDef {
    return BIOMES[this.biome[c]];
  }

  /** Current temperature at a cell, including day/night. */
  temperature(c: number): number {
    return this.seasonTemp[c] + this.dayNight;
  }

  /** Long-term temperature (no seasons or day/night): what the biome classifier uses. */
  climateTemp(c: number, climate: Climate): number {
    return this.baseTemp[c] + this.tempOffset[c] + climate.longTermTempShift();
  }

  climateMoist(c: number, climate: Climate): number {
    return Math.max(0, Math.min(1, this.baseMoist[c] + this.moistOffset[c] + climate.longTermRainShift()));
  }

  /** Recompute current temperature and moisture fields. */
  updateFields(tick: number, climate: Climate): void {
    const s = this.size;
    const shiftT = climate.longTermTempShift();
    const shiftM = climate.longTermRainShift();
    const shortT = climate.eventShortTemp;
    const moistK = climate.eventMoisture;
    for (let y = 0; y < s; y++) {
      const season = climate.seasonOffset(tick, y / s);
      for (let x = 0; x < s; x++) {
        const c = y * s + x;
        // water moderates seasons
        const seasonal = this.elevation[c] < 0 ? season * 0.5 : season;
        this.seasonTemp[c] = this.baseTemp[c] + this.tempOffset[c] + shiftT + shortT + seasonal;
        const m = (this.baseMoist[c] + this.moistOffset[c] + shiftM) * moistK;
        this.moisture[c] = m < 0 ? 0 : m > 1 ? 1 : m;
      }
    }
    this.dayNight = climate.dayNightOffset(tick);
  }

  /**
   * Change a cell's height (terraforming). Its base temperature follows: higher ground is colder,
   * by the same altitude rule the world was generated with. Call terrainChanged() when done.
   */
  setElevation(c: number, e: number): void {
    const next = Math.max(-1, Math.min(1, e));
    this.baseTemp[c] += altitudeCooling(this.elevation[c]) - altitudeCooling(next);
    this.elevation[c] = next;
  }

  /** After editing heights: re-find which water is lake and which is ocean. */
  terrainChanged(): void {
    findLakes(this.size, this.elevation, this.lake);
    this.terrainVersion++;
  }

  /** Reclassify every cell's biome from its long-term climate. Returns number of cells that changed. */
  reclassify(climate: Climate): number {
    let changed = 0;
    for (let c = 0; c < this.cells; c++) {
      const b = classifyCell(this.climateTemp(c, climate), this.climateMoist(c, climate), this.elevation[c], this.lake[c] === 1);
      if (b !== this.biome[c]) {
        this.biome[c] = b;
        changed++;
      }
    }
    return changed;
  }
}
