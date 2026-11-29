/**
 * A short guided tour in plain English. It points at each part of the screen in turn; the world
 * keeps running underneath and everything stays clickable. It opens by itself on a first visit and
 * can be reopened any time with the ❓ Tour button.
 */
interface Step {
  /** Element to point at (CSS selector), or null for a card in the middle of the screen. */
  target: string | null;
  title: string;
  text: string;
}

const STEPS: Step[] = [
  {
    target: null,
    title: 'Welcome',
    text: 'This is a world where species evolve on their own. Nothing about how creatures adapt is scripted: every change comes from mutation, inheritance and who survives to breed. You watch, and you can change the world, but never the creatures themselves.',
  },
  {
    target: '#view',
    title: 'Look around',
    text: 'Drag to rotate the view, right-drag (or the arrow keys) to move, and scroll to zoom. Hover the ground to see its biome, temperature and how much food grows there.',
  },
  {
    target: '#speeds',
    title: 'Time',
    text: 'Evolution needs many generations. Speed time up: 25x or 50x is a good start. The space bar pauses. Next to the buttons, the game shows the speed it really reaches.',
  },
  {
    target: '#view',
    title: 'Meet a creature',
    text: 'Click any animal to inspect it: its genes, its traits and what each one costs it, its energy, what it is doing and why. "Follow" keeps the camera on it. Its body shape comes from its genes: long legs mean fast, spikes mean armour, fur means insulation.',
  },
  {
    target: '#species-section',
    title: 'Species',
    text: 'Species are not assigned. The game keeps sorting genomes into groups, and when one group has drifted far enough from the rest it becomes a new species, with its own name. Click one to fly to it.',
  },
  {
    target: '#analysis-toggle',
    title: 'Analysis',
    text: 'Open it to see the family tree of every species, populations over time, how any trait is spread across a species, and a log of notable events. The A key opens it too.',
  },
  {
    target: '.tool-row',
    title: 'Your tools',
    text: 'Raise mountains, add lakes, paint biomes, add or remove creatures and food, change the climate, or start an ice age, a meteor strike or a plague. You create pressure; evolution decides what comes of it.',
  },
  {
    target: '#undo',
    title: 'Undo',
    text: 'Undo puts the whole world back exactly as it was just before your last action, rewinding the time since. Your last 5 actions can be undone. Ctrl+Z works too.',
  },
  {
    target: '#save-game',
    title: 'Save, load and bookmarks',
    text: 'Save downloads the whole world as a .evo file you can load later. Bookmarks (in the tool bar, or the B key) remember moments you can go back to.',
  },
  {
    target: null,
    title: 'A first experiment',
    text: 'Run at 25x, open Analysis, then use Land → Mountain wall to drag a line through a herd. Over a few in-game years, watch whether the two sides drift apart into separate species. That is how new species form in nature, too.',
  },
];

const DONE_KEY = 'evo-tour-done';

export class Tutorial {
  private card: HTMLElement;
  private step = 0;
  private highlighted: Element | null = null;

  constructor(parent: HTMLElement) {
    parent.insertAdjacentHTML(
      'beforeend',
      `<div id="tour" role="dialog" aria-live="polite" hidden>
        <div class="tour-head"><b id="tour-title"></b><span class="spacer"></span><span class="dim small" id="tour-count"></span></div>
        <p id="tour-text"></p>
        <div class="tour-buttons"><button class="btn" id="tour-skip">Close tour</button><span class="spacer"></span><button class="btn" id="tour-back">Back</button><button class="btn on" id="tour-next">Next</button></div>
      </div>`,
    );
    this.card = document.getElementById('tour')!;
    document.getElementById('tour-skip')!.onclick = () => this.close();
    document.getElementById('tour-back')!.onclick = () => this.show(this.step - 1);
    document.getElementById('tour-next')!.onclick = () => (this.step >= STEPS.length - 1 ? this.close() : this.show(this.step + 1));
    window.addEventListener('resize', () => {
      if (!this.card.hidden) this.place();
    });
  }

  get open(): boolean {
    return !this.card.hidden;
  }

  /** Open by itself only on a first visit (remembered in this browser). */
  maybeAutoStart(): void {
    let done = false;
    try {
      done = localStorage.getItem(DONE_KEY) === '1';
    } catch {
      done = false;
    }
    if (!done) this.start();
  }

  start(): void {
    this.show(0);
  }

  close(): void {
    this.card.hidden = true;
    this.highlighted?.classList.remove('tour-target');
    this.highlighted = null;
    try {
      localStorage.setItem(DONE_KEY, '1');
    } catch {
      // private window or blocked storage: the tour may simply show again next time
    }
  }

  show(i: number): void {
    this.step = Math.max(0, Math.min(STEPS.length - 1, i));
    const s = STEPS[this.step];
    document.getElementById('tour-title')!.textContent = s.title;
    document.getElementById('tour-text')!.textContent = s.text;
    document.getElementById('tour-count')!.textContent = `${this.step + 1} / ${STEPS.length}`;
    (document.getElementById('tour-back') as HTMLButtonElement).disabled = this.step === 0;
    document.getElementById('tour-next')!.textContent = this.step === STEPS.length - 1 ? 'Done' : 'Next';
    this.card.hidden = false;
    this.place();
  }

  /** Put the card next to the step's target (or in the middle) and highlight the target. */
  private place(): void {
    const s = STEPS[this.step];
    this.highlighted?.classList.remove('tour-target');
    this.highlighted = null;
    const el = s.target ? document.querySelector(s.target) : null;
    const visible = el !== null && (el as HTMLElement).offsetParent !== null && el.id !== 'view';
    const card = this.card;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const W = window.innerWidth;
    const H = window.innerHeight;
    let left = (W - cw) / 2;
    let top = (H - ch) / 2;
    if (visible && el) {
      el.classList.add('tour-target');
      this.highlighted = el;
      const r = el.getBoundingClientRect();
      left = r.left + r.width / 2 - cw / 2;
      top = r.bottom + 12 + ch < H ? r.bottom + 12 : r.top - 12 - ch;
      // a target taller than the room left: sit beside it instead
      if (top < 50) {
        top = Math.max(56, r.top);
        left = r.left - cw - 12 > 8 ? r.left - cw - 12 : r.right + 12;
      }
    }
    card.style.left = `${Math.round(Math.max(8, Math.min(W - cw - 8, left)))}px`;
    card.style.top = `${Math.round(Math.max(52, Math.min(H - ch - 8, top)))}px`;
  }
}
