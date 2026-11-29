/**
 * Family-tree (phylogeny) layout. Each species is a horizontal line from the time it was founded to
 * the time it went extinct (or now). Children are drawn directly below their parent in founding order
 * (depth-first), and joined to the parent's line by a vertical connector at their founding time.
 * Pure functions: unit-tested in tests/unit/phylo.test.ts.
 */
export interface TreeSpecies {
  id: number;
  parentId: number | null;
  foundedTick: number;
  extinctTick: number | null;
}

export interface TreeNode {
  id: number;
  row: number;
  /** Line start and end in ticks. */
  start: number;
  end: number;
  /** Row of the parent, or -1 for an original lineage. */
  parentRow: number;
  depth: number;
}

export function layoutTree(species: TreeSpecies[], nowTick: number): TreeNode[] {
  const byParent = new Map<number | null, TreeSpecies[]>();
  const ids = new Set(species.map((s) => s.id));
  for (const s of species) {
    // a parent that is not in the list is treated as missing: draw the species as a root
    const p = s.parentId !== null && ids.has(s.parentId) ? s.parentId : null;
    let list = byParent.get(p);
    if (!list) byParent.set(p, (list = []));
    list.push(s);
  }
  for (const list of byParent.values()) list.sort((a, b) => a.foundedTick - b.foundedTick || a.id - b.id);
  const out: TreeNode[] = [];
  const visit = (s: TreeSpecies, parentRow: number, depth: number): void => {
    const row = out.length;
    out.push({ id: s.id, row, start: s.foundedTick, end: s.extinctTick ?? nowTick, parentRow, depth });
    for (const c of byParent.get(s.id) ?? []) visit(c, row, depth + 1);
  };
  for (const root of byParent.get(null) ?? []) visit(root, -1, 0);
  return out;
}

/** Population of a species at `tick` from its flattened history [tick, pop, ...] (last sample at or before). */
export function populationAt(history: number[], tick: number): number {
  let pop = 0;
  for (let i = 0; i < history.length; i += 2) {
    if (history[i] > tick) break;
    pop = history[i + 1];
  }
  return pop;
}
