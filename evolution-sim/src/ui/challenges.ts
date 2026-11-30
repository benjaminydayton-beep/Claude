import type { SpeciesMessage, SpeciesSummary } from '../sim/protocol';
import { DAY_TICKS } from '../sim/core/clock';
import { T } from '../sim/traits/traits';

/**
 * Optional challenges: goals with a clear finish, measured from what the simulation reports.
 * Nothing here changes the world. Progress is worked out again from the current state on every
 * species update; a challenge stays done for the rest of this world once reached.
 */
export interface ChallengeState {
  maxGeneration: number;
}

interface Challenge {
  id: string;
  icon: string;
  title: string;
  goal: string;
  /** Progress 0..1, and a short readout such as "3 / 5 species". */
  progress(sp: SpeciesSummary[], tick: number, st: ChallengeState): [number, string];
}

const living = (sp: SpeciesSummary[]): SpeciesSummary[] => sp.filter((s) => s.extinctTick === null && s.population > 0);

/** Is `s` descended from (or itself) a species the player designed? */
function fromDesign(s: SpeciesSummary, byId: Map<number, SpeciesSummary>): boolean {
  for (let p: SpeciesSummary | undefined = s, k = 0; p && k < 50; p = p.parentId ? byId.get(p.parentId) : undefined, k++) if (p.origin === 'designed') return true;
  return false;
}

/** Did this species fall to 10 or fewer and later reach 100? (from its population history) */
function comeback(s: SpeciesSummary): number {
  const h = s.history;
  let low = false;
  let best = 0;
  for (let i = 1; i < h.length; i += 2) {
    if (h[i] <= 10 && h[i - 1] > s.foundedTick + DAY_TICKS) low = true;
    if (low) best = Math.max(best, h[i]);
  }
  return low ? best : 0;
}

const CHALLENGES: Challenge[] = [
  {
    id: 'branch',
    icon: '🌿',
    title: 'A new branch',
    goal: 'See a new species split off from an existing one.',
    progress: (sp) => {
      const n = sp.filter((s) => s.parentId !== null).length;
      return [n > 0 ? 1 : 0, n > 0 ? 'done' : 'no splits yet'];
    },
  },
  {
    id: 'designer',
    icon: '🧬',
    title: 'Designer',
    goal: 'Release a creature of your own design (Life → Design a creature).',
    progress: (sp) => {
      const n = sp.filter((s) => s.origin === 'designed').length;
      return [n > 0 ? 1 : 0, n > 0 ? 'done' : 'not yet'];
    },
  },
  {
    id: 'survivor',
    icon: '🏕',
    title: 'Built to last',
    goal: 'Keep a species you designed alive for 10 days.',
    progress: (sp, tick) => {
      let best = 0;
      for (const s of living(sp)) if (s.origin === 'designed') best = Math.max(best, (tick - s.foundedTick) / DAY_TICKS);
      return [Math.min(1, best / 10), `${best.toFixed(1)} / 10 days`];
    },
  },
  {
    id: 'explorer',
    icon: '🗺',
    title: 'Explorer',
    goal: 'Get one species established in 7 different biomes.',
    progress: (sp) => {
      const best = Math.max(0, ...sp.map((s) => s.biomes));
      return [Math.min(1, best / 7), `${best} / 7 biomes`];
    },
  },
  {
    id: 'radiation',
    icon: '🌳',
    title: 'Adaptive radiation',
    goal: 'Have 5 species alive at the same time.',
    progress: (sp) => {
      const n = living(sp).length;
      return [Math.min(1, n / 5), `${n} / 5 species`];
    },
  },
  {
    id: 'apex',
    icon: '🦁',
    title: 'Apex predators',
    goal: 'Grow a meat-eating species to 80 members.',
    progress: (sp) => {
      const best = Math.max(0, ...living(sp).filter((s) => (s.traitMeans[T.diet] ?? 0) > 0.5).map((s) => s.population));
      return [Math.min(1, best / 80), `${best} / 80`];
    },
  },
  {
    id: 'dynasty',
    icon: '👑',
    title: 'Dynasty',
    goal: 'A species descended from your design splits into a new species.',
    progress: (sp) => {
      const byId = new Map(sp.map((s) => [s.id, s]));
      const n = sp.filter((s) => s.parentId !== null && fromDesign(byId.get(s.parentId)!, byId)).length;
      return [n > 0 ? 1 : 0, n > 0 ? 'done' : 'not yet'];
    },
  },
  {
    id: 'comeback',
    icon: '📈',
    title: 'Back from the brink',
    goal: 'A species falls to 10 or fewer members, then recovers to 100.',
    progress: (sp) => {
      const best = Math.max(0, ...sp.map(comeback));
      return [Math.min(1, best / 100), best ? `recovered to ${best} / 100` : 'none near the brink yet'];
    },
  },
  {
    id: 'deep',
    icon: '⏳',
    title: 'Deep time',
    goal: 'Reach generation 40.',
    progress: (_sp, _tick, st) => [Math.min(1, st.maxGeneration / 40), `generation ${st.maxGeneration} / 40`],
  },
];

export class Challenges {
  private done = new Set<string>();
  private last: { sp: SpeciesSummary[]; tick: number } | null = null;
  private state: ChallengeState = { maxGeneration: 0 };
  private html = '';

  /** onComplete is called once per challenge when it is reached. */
  constructor(private onComplete: (title: string, icon: string) => void) {}

  /** A new world or a loaded save: start counting again. */
  reset(): void {
    this.done.clear();
    this.last = null;
    this.state.maxGeneration = 0;
    this.html = '';
  }

  setGeneration(g: number): void {
    this.state.maxGeneration = Math.max(this.state.maxGeneration, g);
  }

  update(m: SpeciesMessage): void {
    this.last = { sp: m.species, tick: m.tick };
    for (const c of CHALLENGES) {
      if (this.done.has(c.id)) continue;
      const [p] = c.progress(m.species, m.tick, this.state);
      if (p >= 1) {
        this.done.add(c.id);
        this.onComplete(c.title, c.icon);
      }
    }
    this.render();
  }

  completed(): number {
    return this.done.size;
  }

  total(): number {
    return CHALLENGES.length;
  }

  /** HTML for the challenges card (rebuilt only when something changed). */
  cardHtml(): string {
    if (!this.last) return '<p class="dim small">Starting…</p>';
    const rows = CHALLENGES.map((c) => {
      const done = this.done.has(c.id);
      const [p, text] = done ? [1, 'done'] : c.progress(this.last!.sp, this.last!.tick, this.state);
      return `<div class="challenge ${done ? 'done' : ''}"><span class="ch-icon">${done ? '✅' : c.icon}</span><div><b>${c.title}</b><br><span class="dim small">${c.goal}</span></div><div class="ch-progress"><span class="bar"><span style="width:${Math.round(p * 100)}%"></span></span><span class="dim small">${text}</span></div></div>`;
    }).join('');
    return `<p class="small"><b>${this.done.size} of ${CHALLENGES.length}</b> done in this world. Challenges are optional: the world runs the same either way.</p>${rows}`;
  }

  private render(): void {
    const el = document.getElementById('challenge-list');
    if (!el) return;
    const html = this.cardHtml();
    if (html !== this.html) {
      this.html = html;
      el.innerHTML = html;
    }
  }

  /** Called when the challenges card opens. */
  refresh(): void {
    this.html = '';
    this.render();
  }
}
