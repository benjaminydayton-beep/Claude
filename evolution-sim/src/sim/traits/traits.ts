/**
 * THE TRAIT REGISTRY. Adding a trait = adding one entry to TRAITS (its genes, range, founder
 * value, upkeep cost and an English explanation of the trade-off). The genome layout, inheritance,
 * mutation, the inspector, population averages and genetic distance all read this table.
 *
 * Genes are named; a gene listed under several traits is pleiotropic (one gene, several effects).
 * Several genes under one trait make it polygenic. Gene names are collected automatically.
 *
 * Expression: raw = Σ weight × geneValue   (geneValue = mean of the two alleles)
 *             value = min + (max − min) · sigmoid(raw + bias)
 * where bias is chosen so that raw = 0 gives the trait's founder value.
 */

export type TraitCategory = 'body' | 'physiology' | 'senses' | 'colour' | 'diet' | 'behaviour' | 'reproduction' | 'genetics';

/** What an upkeep function can see about the creature. */
export interface CostContext {
  /** Current body mass (juveniles are lighter than adults). */
  mass: number;
}

export interface TraitDef {
  key: string;
  label: string;
  unit: string;
  category: TraitCategory;
  genes: { gene: string; weight: number }[];
  min: number;
  max: number;
  /** Value of a founder whose genes are all 0. */
  founder: number;
  /** Always-paid energy cost in eu per sim-second (shown in the inspector's energy budget). */
  upkeep?: (v: number, c: CostContext) => number;
  /** Plain-English trade-off. */
  tradeoff: string;
  /** Number of decimals for display. */
  digits: number;
}

export const TRAITS: TraitDef[] = [
  {
    key: 'size', label: 'Body size', unit: 'kg', category: 'body', digits: 2,
    genes: [{ gene: 'size1', weight: 1 }, { gene: 'size2', weight: 1 }, { gene: 'size3', weight: 0.7 }, { gene: 'growth', weight: 0.6 }],
    min: 0.3, max: 5, founder: 1,
    upkeep: (_v, c) => 0.22 * Math.pow(c.mass, 0.75),
    tradeoff: 'Bigger bodies take bigger bites and store more energy, but cost more to run (∝ mass^0.75) and take longer to grow up.',
  },
  {
    key: 'speed', label: 'Speed', unit: '×', category: 'body', digits: 2,
    genes: [{ gene: 'spd1', weight: 1 }, { gene: 'spd2', weight: 1 }, { gene: 'legLength', weight: 0.8 }],
    min: 0.3, max: 2.5, founder: 1,
    upkeep: (v, c) => 0.04 * v * c.mass,
    tradeoff: 'Faster legs reach food and mates sooner, but every metre costs more (∝ mass × speed²) and muscle needs upkeep.',
  },
  {
    key: 'metabolism', label: 'Metabolic rate', unit: '×', category: 'physiology', digits: 2,
    genes: [{ gene: 'met1', weight: 1 }, { gene: 'metab', weight: 1 }],
    min: 0.5, max: 2, founder: 1,
    upkeep: (v, c) => 0.18 * v * Math.pow(c.mass, 0.75),
    tradeoff: 'A faster metabolism eats, grows and moves faster, but burns more energy every second.',
  },
  {
    key: 'sensory', label: 'Sensory range', unit: 'm', category: 'senses', digits: 1,
    genes: [{ gene: 'sen1', weight: 1 }, { gene: 'sen2', weight: 1 }],
    min: 2, max: 20, founder: 8,
    upkeep: (v, c) => 0.0015 * v * v * Math.sqrt(c.mass),
    tradeoff: 'Seeing further finds food, water and mates, but brain and sense organs cost energy (∝ range² × √mass).',
  },
  {
    key: 'lifespan', label: 'Lifespan', unit: 'days', category: 'physiology', digits: 1,
    genes: [{ gene: 'life1', weight: 1 }, { gene: 'growth', weight: 0.5 }],
    min: 1, max: 8, founder: 3,
    upkeep: (v, c) => 0.03 * v * Math.sqrt(c.mass),
    tradeoff: 'A longer life means more chances to breed, but body repair costs energy every day.',
  },
  {
    key: 'litter', label: 'Litter size', unit: 'young', category: 'reproduction', digits: 1,
    genes: [{ gene: 'lit1', weight: 1 }, { gene: 'brood', weight: 1 }],
    min: 1, max: 8, founder: 2,
    tradeoff: 'More young per birth, but each gets a smaller share of the energy.',
  },
  {
    key: 'investment', label: 'Parental investment', unit: '× own mass', category: 'reproduction', digits: 2,
    genes: [{ gene: 'inv1', weight: 1 }, { gene: 'brood', weight: -1 }],
    min: 0.05, max: 0.5, founder: 0.15,
    tradeoff: 'Bigger, better-developed newborns, but a larger energy outlay and a longer wait before breeding again.',
  },
  {
    key: 'swimming', label: 'Swimming', unit: '', category: 'body', digits: 2,
    genes: [{ gene: 'swim1', weight: 1 }, { gene: 'swim2', weight: 1 }, { gene: 'legLength', weight: -0.8 }],
    min: 0, max: 1, founder: 0.1,
    upkeep: (v, c) => 0.03 * v * Math.sqrt(c.mass),
    tradeoff: 'Swimmers move cheaply in water, graze algae and can cross deep sea, but are slow and clumsy on land.',
  },
  {
    key: 'thermalOpt', label: 'Preferred temperature', unit: '°C', category: 'physiology', digits: 1,
    genes: [{ gene: 'th1', weight: 1 }, { gene: 'th2', weight: 1 }, { gene: 'metab', weight: -0.4 }],
    min: -20, max: 40, founder: 15,
    tradeoff: 'The body temperature it works best at. No upkeep, but every degree it is tuned for one climate makes it worse off in the opposite one.',
  },
  {
    key: 'thermalBreadth', label: 'Temperature tolerance', unit: '± °C', category: 'physiology', digits: 1,
    genes: [{ gene: 'tb1', weight: 1 }, { gene: 'tb2', weight: 1 }],
    min: 2, max: 20, founder: 7,
    upkeep: (v, c) => 0.0012 * v * v * Math.sqrt(c.mass),
    tradeoff: 'How far from its preferred temperature it can go without stress. A wide range needs costly protective machinery (∝ range²).',
  },
  {
    key: 'insulation', label: 'Insulation (fur/fat)', unit: '', category: 'body', digits: 2,
    genes: [{ gene: 'ins1', weight: 1 }, { gene: 'ins2', weight: 1 }, { gene: 'pigment', weight: 0.5 }],
    min: 0, max: 1, founder: 0.2,
    upkeep: (v, c) => 0.06 * v * Math.pow(c.mass, 0.75),
    tradeoff: 'Keeps body heat in: up to +14 °C of warmth in the cold, but the same warmth overheats it in hot places, and fur costs energy to grow.',
  },
  {
    key: 'hue', label: 'Colour hue', unit: '°', category: 'colour', digits: 0,
    genes: [{ gene: 'hue1', weight: 1 }, { gene: 'hue2', weight: 1 }],
    min: 0, max: 360, founder: 30,
    tradeoff: 'Together with strength and lightness, sets how well it blends into the local ground and plants: predators see well-matched prey from less far away.',
  },
  {
    key: 'saturation', label: 'Colour strength', unit: '', category: 'colour', digits: 2,
    genes: [{ gene: 'sat1', weight: 1 }, { gene: 'pigment', weight: 0.5 }],
    min: 0.1, max: 0.9, founder: 0.4,
    upkeep: (v, c) => 0.02 * v * Math.pow(c.mass, 0.75),
    tradeoff: 'Strong colour can match vivid surroundings better, but pigment costs energy to make.',
  },
  {
    key: 'lightness', label: 'Colour lightness', unit: '', category: 'colour', digits: 2,
    genes: [{ gene: 'light1', weight: 1 }, { gene: 'light2', weight: 1 }, { gene: 'pigment', weight: -0.7 }],
    min: 0.15, max: 0.85, founder: 0.45,
    tradeoff: 'Light or dark camouflage. Dark coats also soak up sunshine (warmer by day); light coats stay cooler.',
  },
  {
    key: 'diet', label: 'Diet', unit: '0 plants – 1 meat', category: 'diet', digits: 2,
    genes: [{ gene: 'diet1', weight: 1 }, { gene: 'diet2', weight: 1 }, { gene: 'drive', weight: 0.6 }],
    min: 0, max: 1, founder: 0.05,
    tradeoff: 'Higher means digesting meat (corpses, prey) better and plants worse. In-betweens digest both poorly, so specialising pays.',
  },
  {
    key: 'aggression', label: 'Aggression', unit: '', category: 'behaviour', digits: 2,
    genes: [{ gene: 'agg1', weight: 1 }, { gene: 'drive', weight: 0.8 }],
    min: 0, max: 1, founder: 0.15,
    upkeep: (v, c) => 0.03 * v * Math.pow(c.mass, 0.75),
    tradeoff: 'Makes attacks harder to resist and fear weaker, but fighting muscle costs energy and bold animals take more risks.',
  },
  {
    key: 'defense', label: 'Armour / toxins', unit: '', category: 'body', digits: 2,
    genes: [{ gene: 'def1', weight: 1 }, { gene: 'def2', weight: 1 }],
    min: 0, max: 1, founder: 0.2,
    upkeep: (v, c) => 0.06 * v * c.mass,
    tradeoff: 'Attacks fail more often and attackers get hurt, but armour and toxins are costly to grow and armour slows it down.',
  },
  {
    key: 'sociality', label: 'Herding', unit: '', category: 'behaviour', digits: 2,
    genes: [{ gene: 'soc1', weight: 1 }, { gene: 'soc2', weight: 1 }],
    min: 0, max: 1, founder: 0.3,
    tradeoff: 'Herding animals stay together: more eyes spot danger and each one is less likely to be the one caught, but they compete for the same food and spread disease.',
  },
  {
    key: 'choosiness', label: 'Mate choosiness', unit: '', category: 'reproduction', digits: 2,
    genes: [{ gene: 'cho1', weight: 1 }, { gene: 'cho2', weight: 1 }],
    min: 0, max: 1, founder: 0.5,
    tradeoff: 'Choosy animals only mate with partners that look like them (colour, size, hunter or grazer build), so their young are less often poorly-suited mixes. But they turn down partners and may breed less, above all when their own kind is rare.',
  },
  {
    key: 'care', label: 'Parental care', unit: '', category: 'reproduction', digits: 2,
    genes: [{ gene: 'care1', weight: 1 }, { gene: 'care2', weight: 1 }],
    min: 0, max: 1, founder: 0.3,
    tradeoff: 'Parents share food with their own young until they are grown, so more young survive, but the parent gives that energy away and its young stay close to it.',
  },
  {
    key: 'wHunger', label: 'Drive: hunger', unit: '', category: 'behaviour', digits: 2,
    genes: [{ gene: 'wHunger', weight: 1 }],
    min: 0, max: 1, founder: 0.5,
    tradeoff: 'How strongly hunger steers decisions. All drives share one attention budget: more of one means less of the others.',
  },
  {
    key: 'wThirst', label: 'Drive: thirst', unit: '', category: 'behaviour', digits: 2,
    genes: [{ gene: 'wThirst', weight: 1 }],
    min: 0, max: 1, founder: 0.5,
    tradeoff: 'How strongly thirst steers decisions (shares the attention budget).',
  },
  {
    key: 'wMate', label: 'Drive: mating', unit: '', category: 'behaviour', digits: 2,
    genes: [{ gene: 'wMate', weight: 1 }],
    min: 0, max: 1, founder: 0.5,
    tradeoff: 'How strongly the urge to breed steers decisions (shares the attention budget).',
  },
  {
    key: 'wExplore', label: 'Drive: exploring', unit: '', category: 'behaviour', digits: 2,
    genes: [{ gene: 'wExplore', weight: 1 }],
    min: 0, max: 1, founder: 0.5,
    tradeoff: 'How readily it wanders off to explore (shares the attention budget).',
  },
  {
    key: 'wComfort', label: 'Drive: comfort', unit: '', category: 'behaviour', digits: 2,
    genes: [{ gene: 'wComfort', weight: 1 }],
    min: 0, max: 1, founder: 0.5,
    tradeoff: 'How strongly being too hot or too cold makes it move somewhere better (shares the attention budget).',
  },
  {
    key: 'wFear', label: 'Drive: fear', unit: '', category: 'behaviour', digits: 2,
    genes: [{ gene: 'wFear', weight: 1 }],
    min: 0, max: 1, founder: 0.5,
    tradeoff: 'How strongly a sensed predator makes it run (shares the attention budget: jumpy animals eat and breed less).',
  },
  {
    key: 'mutationRate', label: 'Mutation rate', unit: 'per gene', category: 'genetics', digits: 3,
    genes: [{ gene: 'mut1', weight: 1 }],
    min: 0.001, max: 0.08, founder: 0.015,
    upkeep: (v, c) => (0.0004 / v) * Math.pow(c.mass, 0.75),
    tradeoff: 'Copying genes accurately costs repair energy; copying them sloppily produces more badly-mismatched young.',
  },
];

/** Neutral marker genes: they affect nothing, drift randomly and measure ancestry. */
export const NEUTRAL_GENES = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'];

export const T = Object.fromEntries(TRAITS.map((t, i) => [t.key, i])) as Record<string, number>;
export const TRAIT_COUNT = TRAITS.length;

/** Ordered gene names: every gene referenced by a trait (first-use order), then the neutral markers. */
export const GENE_NAMES: string[] = (() => {
  const names: string[] = [];
  for (const t of TRAITS) for (const g of t.genes) if (!names.includes(g.gene)) names.push(g.gene);
  for (const n of NEUTRAL_GENES) names.push(n);
  return names;
})();
export const GENE_COUNT = GENE_NAMES.length;
export const GENE_INDEX = Object.fromEntries(GENE_NAMES.map((g, i) => [g, i])) as Record<string, number>;

/** Which traits each gene feeds (for the inspector: shows pleiotropy). */
export const GENE_TRAITS: string[][] = GENE_NAMES.map((g) => TRAITS.filter((t) => t.genes.some((x) => x.gene === g)).map((t) => t.label));

/** Precomputed expression table. */
const BIAS = TRAITS.map((t) => {
  const f = (t.founder - t.min) / (t.max - t.min);
  return Math.log(f / (1 - f));
});
const TRAIT_GENE_IDX = TRAITS.map((t) => t.genes.map((g) => GENE_INDEX[g.gene]));
const TRAIT_GENE_W = TRAITS.map((t) => t.genes.map((g) => g.weight));

/** Express all traits from gene values (`genes[g]` = mean of the two alleles). Writes into out. */
export function expressTraits(geneValue: (g: number) => number, out: Float32Array, outOffset: number): void {
  for (let t = 0; t < TRAIT_COUNT; t++) {
    const idx = TRAIT_GENE_IDX[t];
    const w = TRAIT_GENE_W[t];
    let raw = BIAS[t];
    for (let k = 0; k < idx.length; k++) raw += w[k] * geneValue(idx[k]);
    const def = TRAITS[t];
    out[outOffset + t] = def.min + (def.max - def.min) / (1 + Math.exp(-raw));
  }
}
