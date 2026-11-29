import { BIOMES } from '../world/biomes';

/**
 * Camouflage: how well a creature's colour matches the local biome palette, measured in OKLab
 * (a colour space where equal distances look equally different to the eye).
 * camo = 1 − (distance to the closest palette colour) / CAMO_RANGE, clamped to 0..1.
 * Predators spot prey from (1 − CAMO_EFFECT × camo) × (1 − COVER_EFFECT × cover) of their normal
 * sensing range: colour and vegetation each count on their own.
 */
export const CAMO_RANGE = 0.22;
export const CAMO_EFFECT = 0.75;
export const COVER_EFFECT = 0.5;

export type Lab = [number, number, number];

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function rgbToOklab(r: number, g: number, b: number): Lab {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function hexToOklab(hex: number): Lab {
  return rgbToOklab(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
}

/** HSL (degrees, 0..1, 0..1) to OKLab. */
export function hslToOklab(h: number, sat: number, light: number): Lab {
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = light - c / 2;
  return rgbToOklab(r + m, g + m, b + m);
}

/** Each biome's palette in OKLab, flattened: [L, a, b, L, a, b, ...]. */
const PALETTES: Float64Array[] = BIOMES.map((bm) => Float64Array.from(bm.palette.flatMap((hex) => hexToOklab(hex))));

/** Camouflage score 0..1 of colour (L, a, b) against biome `biome`. */
export function camouflage(L: number, a: number, b: number, biome: number): number {
  const p = PALETTES[biome];
  let best = Infinity;
  for (let k = 0; k < p.length; k += 3) {
    const dL = L - p[k];
    const da = a - p[k + 1];
    const db = b - p[k + 2];
    const d = dL * dL + da * da + db * db;
    if (d < best) best = d;
  }
  const c = 1 - Math.sqrt(best) / CAMO_RANGE;
  return c > 0 ? c : 0;
}
