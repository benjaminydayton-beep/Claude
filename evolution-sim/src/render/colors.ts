import * as THREE from 'three';
import { BIOMES, B } from '../sim/world/biomes';

export type OverlayMode = 'natural' | 'temperature' | 'moisture' | 'plants' | 'density' | 'species';

export const OVERLAYS: { mode: OverlayMode; label: string; legend: string }[] = [
  { mode: 'natural', label: 'Natural', legend: 'Biome colours. Ground turns browner where plants are sparse; snow settles in winter.' },
  { mode: 'temperature', label: 'Temperature', legend: 'Dark blue −25 °C · light blue 0 °C · cream 10 °C · orange 22 °C · red 32 °C+ (current season; the day/night swing of ±3 °C is shown in the hover info)' },
  { mode: 'moisture', label: 'Moisture', legend: 'Brown = dry · blue = wet' },
  { mode: 'plants', label: 'Plant food', legend: 'Dark = bare · bright green = full (relative to the biome’s best)' },
  { mode: 'density', label: 'Crowding', legend: 'How many creatures are in each spot: dark = none · yellow = a few · red = crowded (8+)' },
  { mode: 'species', label: 'Species ranges', legend: 'Where each species lives, in its species colour (same colours as the species list). Grey = empty' },
];

const tmp = new THREE.Color();
const BARE = new THREE.Color(0x8a7556);
const SNOW = new THREE.Color(0xf2f5f7);
const biomeColors = BIOMES.map((b) => new THREE.Color(b.color));

export interface CellFields {
  biome: Uint8Array;
  seasonTemp: Float32Array;
  moisture: Float32Array;
  plant: Float32Array;
  density?: Uint16Array;
  cellSpecies?: Int32Array;
}

/** Colour of one cell for the given overlay. Writes into `out`. */
export function cellColor(mode: OverlayMode, c: number, elevation: number, f: CellFields, out: THREE.Color): THREE.Color {
  const b = f.biome[c];
  const t = f.seasonTemp[c];
  if (mode === 'temperature') return temperatureRamp(t, out);
  if (mode === 'density') {
    const d = f.density ? f.density[c] : 0;
    if (d === 0) return out.setRGB(0.12, 0.12, 0.14);
    return out.setRGB(0.95, 0.85, 0.2).lerp(tmp.setRGB(0.9, 0.12, 0.08), Math.min(1, (d - 1) / 7));
  }
  if (mode === 'species') {
    const sp = f.cellSpecies ? f.cellSpecies[c] : 0;
    if (sp === 0) return out.setRGB(0.32, 0.33, 0.34);
    return out.setHex(speciesColor(sp));
  }
  if (mode === 'moisture') return out.setRGB(0.55, 0.42, 0.25).lerp(tmp.setRGB(0.15, 0.4, 0.9), f.moisture[c]);
  const cap = BIOMES[b].capacity;
  const frac = cap > 0 ? Math.min(1, f.plant[c] / cap) : 0;
  if (mode === 'plants') {
    return out.setRGB(0.12, 0.1, 0.08).lerp(tmp.setRGB(0.35, 0.95, 0.3), BIOMES[b].barrier ? 0 : frac);
  }
  out.copy(biomeColors[b]);
  if (BIOMES[b].water) {
    // deeper water = darker sea floor (seen through the transparent surface)
    const depth = Math.min(1, -elevation / 0.6);
    out.multiplyScalar(1 - 0.6 * depth);
    return out;
  }
  if (b !== B.MOUNTAIN && b !== B.DESERT) out.lerp(BARE, 0.55 * (1 - frac));
  // snow cover where it is below freezing (seasonal on lowland, permanent on high peaks)
  if (t < -2) out.lerp(SNOW, Math.min(0.92, (-2 - t) / 7));
  return out;
}

const TEMP_STOPS: [number, number][] = [
  [-25, 0x22318f],
  [-10, 0x3f7fd8],
  [0, 0x7fd0e8],
  [10, 0xeef0c8],
  [22, 0xf5b048],
  [32, 0xe0552a],
  [42, 0x9c1414],
];
const tempStopColors = TEMP_STOPS.map(([, c]) => new THREE.Color(c));

export function temperatureRamp(t: number, out: THREE.Color): THREE.Color {
  if (t <= TEMP_STOPS[0][0]) return out.copy(tempStopColors[0]);
  for (let i = 1; i < TEMP_STOPS.length; i++) {
    if (t <= TEMP_STOPS[i][0]) {
      const k = (t - TEMP_STOPS[i - 1][0]) / (TEMP_STOPS[i][0] - TEMP_STOPS[i - 1][0]);
      return out.copy(tempStopColors[i - 1]).lerp(tempStopColors[i], k);
    }
  }
  return out.copy(tempStopColors[tempStopColors.length - 1]);
}

/** Small deterministic hash → [0,1) for visual jitter (rendering only, not simulation). */
export function hash01(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** A distinct display colour per species id (used for the species list and "colour by species"). */
export function speciesColor(id: number): number {
  const h = ((id * 137.508) % 360) / 360;
  const s = 0.65;
  const l = 0.55;
  const f = (n: number): number => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return (f(0) << 16) | (f(8) << 8) | f(4);
}
