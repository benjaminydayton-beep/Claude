import { T, TRAIT_COUNT } from '../traits/traits';
import type { CreatureStore } from './store';

/**
 * Mate recognition. Animals judge a possible partner by what they can see: colour (OKLab), body
 * size and build (a hunter's snout and teeth vs a grazer's), and accept only partners that look
 * similar enough. How strict they are is their own heritable "Mate choosiness" trait.
 *
 * This is what lets groups stop interbreeding once they look different, the usual first step in
 * forming new species (and why hunters do not breed with their prey). Nothing decides which look is
 * "right": a difference only matters if choosiness evolves to care about it.
 *
 * cueDistance² = (ΔOKLab / COLOUR_SCALE)² + (Δ ln adult size / SIZE_SCALE)² + (Δ diet / DIET_SCALE)²
 * A chooser of choosiness c accepts a partner when c · ACCEPT_K · cueDistance² < ACCEPT_LIMIT.
 */
export const COLOUR_SCALE = 0.08;
export const SIZE_SCALE = 0.35;
export const DIET_SCALE = 0.2;
export const ACCEPT_K = 0.75;
export const ACCEPT_LIMIT = 1.2;

const SIZE = T.size;
const DIET = T.diet;
const CHOOSY = T.choosiness;

/** Squared difference in visible mating cues between a and b. */
export function cueDistance2(s: CreatureStore, a: number, b: number): number {
  const la = a * 3;
  const lb = b * 3;
  const dl = (s.lab[la] - s.lab[lb]) / COLOUR_SCALE;
  const da = (s.lab[la + 1] - s.lab[lb + 1]) / COLOUR_SCALE;
  const db = (s.lab[la + 2] - s.lab[lb + 2]) / COLOUR_SCALE;
  const ta = a * TRAIT_COUNT;
  const tb = b * TRAIT_COUNT;
  const dm = Math.log(s.traits[ta + SIZE] / s.traits[tb + SIZE]) / SIZE_SCALE;
  const dd = (s.traits[ta + DIET] - s.traits[tb + DIET]) / DIET_SCALE;
  return dl * dl + da * da + db * db + dm * dm + dd * dd;
}

/** How much `chooser` is put off by `other` (0 = not at all). Acceptable while below ACCEPT_LIMIT. */
export function reluctance(s: CreatureStore, chooser: number, cue2: number): number {
  return s.traits[chooser * TRAIT_COUNT + CHOOSY] * ACCEPT_K * cue2;
}

/** Would both a and b accept each other as mates? */
export function mutuallyAcceptable(s: CreatureStore, a: number, b: number): boolean {
  const c2 = cueDistance2(s, a, b);
  return reluctance(s, a, c2) < ACCEPT_LIMIT && reluctance(s, b, c2) < ACCEPT_LIMIT;
}
