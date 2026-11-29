import type { Rng } from '../core/rng';
import { TRAITS, TRAIT_COUNT } from '../traits/traits';

/**
 * Procedural Latin-style species names: "Genus epithet".
 * The genus is invented from syllables; the epithet describes the trait that most sets the new
 * species apart from its sister lineage at the moment it split. The name describes what evolved;
 * it never causes anything.
 */
const ONSET = ['b', 'c', 'd', 'f', 'g', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'th', 'ph', 'cr', 'tr', 'gl', 'br', 'st'];
const VOWEL = ['a', 'e', 'i', 'o', 'u', 'ae', 'io', 'au'];
const ENDING = ['us', 'ia', 'odon', 'ops', 'erus', 'ella', 'ix', 'onyx', 'urus', 'anthe', 'ion', 'ora'];

export function inventGenus(rng: Rng): string {
  const syllables = 1 + rng.int(2);
  let w = '';
  for (let i = 0; i < syllables; i++) w += ONSET[rng.int(ONSET.length)] + VOWEL[rng.int(VOWEL.length)];
  w += ONSET[rng.int(ONSET.length)] + ENDING[rng.int(ENDING.length)];
  return w[0].toUpperCase() + w.slice(1);
}

/** [epithets when the trait is higher, epithets when lower] for each trait key. */
const EPITHETS: Record<string, [string[], string[]]> = {
  size: [['magnus', 'grandis', 'robustus', 'giganteus'], ['minimus', 'parvus', 'pusillus', 'nanus']],
  speed: [['velox', 'celer', 'cursor', 'agilis'], ['tardus', 'lentipes', 'gradiens', 'segnis']],
  metabolism: [['ardens', 'vivax', 'fervidus'], ['lentus', 'placidus', 'torpidus']],
  sensory: [['vigilans', 'oculatus', 'acutus', 'sagax'], ['caecus', 'hebes', 'obtusus']],
  lifespan: [['longaevus', 'perennis', 'senex'], ['brevis', 'fugax', 'ephemerus']],
  litter: [['fecundus', 'prolificus', 'multiparus'], ['parcus', 'unicus', 'rarus']],
  investment: [['nutrix', 'materna', 'curans'], ['neglegens', 'profusus', 'vagus']],
  swimming: [['natans', 'aquaticus', 'fluvialis', 'marinus'], ['terrestris', 'campestris', 'siccicola']],
  thermalOpt: [['aestivus', 'calidus', 'torridus', 'solaris', 'australis'], ['frigidus', 'glacialis', 'borealis', 'nivalis', 'hiemalis']],
  thermalBreadth: [['tolerans', 'versatilis', 'eurythermus'], ['delicatus', 'tener', 'stenothermus']],
  insulation: [['lanatus', 'villosus', 'hirsutus', 'pellitus'], ['nudus', 'glaber', 'calvus']],
  saturation: [['vividus', 'pictus', 'splendens'], ['pallidus', 'griseus', 'obscurus']],
  lightness: [['albus', 'candidus', 'niveus'], ['niger', 'ater', 'fuscus']],
  diet: [['carnivorus', 'rapax', 'vorator', 'sarcophagus'], ['herbivorus', 'phytophagus', 'graminivorus', 'folivorus']],
  aggression: [['ferox', 'bellicosus', 'saevus'], ['mitis', 'pacificus', 'clemens']],
  defense: [['armatus', 'spinosus', 'venenosus', 'loricatus'], ['inermis', 'molliculus', 'indefensus']],
  sociality: [['gregarius', 'socialis', 'congregans'], ['solitarius', 'singularis', 'eremita']],
  wFear: [['timidus', 'pavidus', 'trepidus'], ['audax', 'intrepidus', 'fortis']],
  wHunger: [['vorax', 'edax', 'gulosus'], ['sobrius', 'frugalis', 'modestus']],
  wThirst: [['bibax', 'potator', 'uvidus'], ['siccus', 'aridus', 'sitiens']],
  wMate: [['amator', 'ardentior', 'cupidus'], ['castus', 'continens', 'pudicus']],
  wExplore: [['vagans', 'errans', 'peregrinus', 'explorator'], ['sedens', 'domesticus', 'stabilis']],
  wComfort: [['mollis', 'delicatulus', 'quaerens'], ['durus', 'stoicus', 'patiens']],
  mutationRate: [['mutabilis', 'varius', 'inconstans'], ['constans', 'fidelis', 'stabilior']],
};

/**
 * Pick an epithet for `mine` compared with `other` (trait means, indexed like TRAITS):
 * the trait with the largest difference relative to its possible range decides the meaning,
 * and `rng` picks one of that meaning's synonyms (preferring ones not yet in `taken`).
 */
export function describeDifference(mine: ArrayLike<number>, other: ArrayLike<number>, rng: Rng, taken: (epithet: string) => boolean): string {
  let best = -1;
  let bestKey = 'size';
  let higher = true;
  for (let t = 0; t < TRAIT_COUNT; t++) {
    const def = TRAITS[t];
    if (def.key === 'hue') continue;
    const d = (mine[t] - other[t]) / (def.max - def.min);
    if (Math.abs(d) > best && EPITHETS[def.key]) {
      best = Math.abs(d);
      bestKey = def.key;
      higher = d > 0;
    }
  }
  const options = EPITHETS[bestKey][higher ? 0 : 1];
  const fresh = options.filter((o) => !taken(o));
  const pool = fresh.length ? fresh : options;
  return pool[rng.int(pool.length)];
}
