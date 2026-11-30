import { DEATH_LABELS } from '../sim/creatures/store';
import type { SpeciesMessage, SpeciesSummary, HistogramMessage, LogEntrySummary } from '../sim/protocol';
import { DAY_TICKS } from '../sim/core/clock';
import { TRAITS } from '../sim/traits/traits';
import { speciesColor } from '../render/colors';
import { layoutTree, populationAt, type TreeNode } from './phylo';

export interface AnalysisCallbacks {
  requestHistogram(speciesId: number, trait: string): void;
  goTo(x: number, y: number): void;
  showRanges(): void;
  /** A species was pinned (0 = unpinned): highlight it on the map. */
  onPin(id: number): void;
}

type Tab = 'tree' | 'populations' | 'traits' | 'events';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const hex = (n: number): string => '#' + n.toString(16).padStart(6, '0');
const days = (tick: number): string => (tick / DAY_TICKS).toFixed(1);
/** "Deaths so far: 60 % old age, 25 % starved, …" (biggest causes first). */
function deathLine(deaths: number[]): string {
  const total = deaths.reduce((a, b) => a + b, 0);
  if (!total) return '';
  const parts = deaths
    .map((n, i) => ({ n, label: DEATH_LABELS[i] }))
    .filter((d) => d.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, 4)
    .map((d) => `${Math.round((100 * d.n) / total)} % ${d.label}`);
  return `<p class="small">Deaths so far (${total}): ${parts.join(', ')}</p>`;
}
const fmt = (n: number, d: number): string => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

/**
 * The Analysis drawer: family tree, population history, trait distributions, event log, and a
 * species detail column. Everything here is read from the simulation; nothing can be edited.
 */
export class AnalysisPanel {
  private root: HTMLElement;
  private cb: AnalysisCallbacks;
  private tab: Tab = 'tree';
  private data: SpeciesMessage | null = null;
  private byId = new Map<number, SpeciesSummary>();
  private selected = -1;
  private bookmarks: { label: string; tick: number }[] = [];
  private bookmarkSig = '';
  /** Pinned species (0 = none): highlighted in every chart and on the map. */
  pinned = 0;
  private histogram: HistogramMessage | null = null;
  private histSpecies = 0;
  private histTrait = 'size';
  private eventFilter: Record<LogEntrySummary['kind'], boolean> = { speciation: true, extinction: true, migration: true, founding: true, player: true };
  // tree view transform: ticks → px (scale, offset) and vertical scroll
  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private nodes: TreeNode[] = [];
  private lastDraw = 0;

  constructor(app: HTMLElement, cb: AnalysisCallbacks) {
    this.cb = cb;
    app.insertAdjacentHTML(
      'beforeend',
      `<section id="analysis" hidden>
        <header>
          <div class="seg" id="analysis-tabs">
            <button class="btn on" data-tab="tree">Family tree</button>
            <button class="btn" data-tab="populations">Populations</button>
            <button class="btn" data-tab="traits">Traits</button>
            <button class="btn" data-tab="events">Events</button>
          </div>
          <span class="dim small" id="analysis-hint"></span>
          <span class="spacer"></span>
          <button class="btn tiny" id="analysis-close" title="Close (A)">✕</button>
        </header>
        <div class="body">
          <div class="main">
            <canvas id="analysis-canvas"></canvas>
            <div id="analysis-html" hidden></div>
            <div id="analysis-tip" hidden></div>
          </div>
          <aside id="species-detail"><p class="dim small">Click a species in the tree, the populations chart or the species list to see its details.</p></aside>
        </div>
      </section>`,
    );
    this.root = document.getElementById('analysis')!;
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('#analysis-tabs .btn')) b.onclick = () => this.show(b.dataset.tab as Tab);
    document.getElementById('analysis-close')!.onclick = () => this.toggle(false);
    const canvas = this.canvas();
    canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    let drag: { x: number; y: number; px: number; py: number; moved: boolean } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, px: this.panX, py: this.panY, moved: false };
    });
    window.addEventListener('pointermove', (e) => {
      if (drag && this.tab === 'tree') {
        if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 4) drag.moved = true;
        this.panX = drag.px + (e.clientX - drag.x);
        this.panY = Math.min(0, drag.py + (e.clientY - drag.y));
        this.draw();
      }
    });
    window.addEventListener('pointerup', (e) => {
      if (drag && !drag.moved && e.target === canvas) this.onClick(e);
      drag = null;
    });
    canvas.addEventListener('mousemove', (e) => this.onHover(e));
    canvas.addEventListener('mouseleave', () => {
      this.tip().hidden = true;
    });
    this.root.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const sp = t.closest<HTMLElement>('[data-species]');
      if (sp) this.select(Number(sp.dataset.species));
      const go = t.closest<HTMLElement>('[data-goto]');
      if (go) {
        const s = this.byId.get(Number(go.dataset.goto));
        if (s) this.cb.goTo(s.x, s.y);
      }
      if (t.closest('[data-ranges]')) this.cb.showRanges();
      const pin = t.closest<HTMLElement>('[data-pin]');
      if (pin) this.pin(Number(pin.dataset.pin));
      const ev = t.closest<HTMLElement>('[data-ex]');
      if (ev) this.cb.goTo(Number(ev.dataset.ex), Number(ev.dataset.ey));
      if (t.closest('[data-histogram]')) {
        this.histSpecies = this.selected;
        this.show('traits');
      }
    });
    this.root.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      if (t.id === 'hist-species') this.histSpecies = Number(t.value);
      if (t.id === 'hist-trait') this.histTrait = t.value;
      if (t.dataset.kind) this.eventFilter[t.dataset.kind as LogEntrySummary['kind']] = (t as HTMLInputElement).checked;
      if (t.id === 'hist-species' || t.id === 'hist-trait') this.requestHistogram();
      if (t.dataset.kind) this.renderEvents();
    });
    window.addEventListener('resize', () => this.draw());
  }

  /** Pin a species (or unpin it if it is already pinned). */
  pin(id: number): void {
    this.pinned = this.pinned === id ? 0 : id;
    this.cb.onPin(this.pinned);
    this.renderDetail();
    this.draw();
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  toggle(open = !this.open): void {
    this.root.hidden = !open;
    document.body.classList.toggle('analysis-open', open);
    if (open) this.show(this.tab);
  }

  private canvas(): HTMLCanvasElement {
    return document.getElementById('analysis-canvas') as HTMLCanvasElement;
  }

  private tip(): HTMLElement {
    return document.getElementById('analysis-tip')!;
  }

  show(tab: Tab): void {
    this.tab = tab;
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('#analysis-tabs .btn')) b.classList.toggle('on', b.dataset.tab === tab);
    const html = document.getElementById('analysis-html')!;
    const canvasTabs = tab === 'tree' || tab === 'populations';
    this.canvas().hidden = !canvasTabs && tab !== 'traits';
    html.hidden = canvasTabs;
    const hint = document.getElementById('analysis-hint')!;
    hint.textContent =
      tab === 'tree'
        ? 'Drag to move, scroll to zoom in time, click a branch. † = extinct.'
        : tab === 'populations'
          ? 'Each band is one species. Hover to see which; click to select it.'
          : tab === 'traits'
            ? 'How a trait is spread across a species (bars) compared with every creature (outline).'
            : 'Notable events, newest first. Click one to fly there.';
    if (tab === 'traits') {
      this.renderTraitControls();
      this.requestHistogram();
    } else if (tab === 'events') this.renderEvents();
    this.draw();
  }

  update(m: SpeciesMessage): void {
    this.data = m;
    this.byId = new Map(m.species.map((s) => [s.id, s]));
    if (!this.open) return;
    const now = performance.now();
    if (now - this.lastDraw > 500) {
      this.lastDraw = now;
      if (this.tab === 'events') this.renderEvents();
      if (this.tab === 'traits') {
        this.renderTraitControls();
        this.requestHistogram();
      }
      this.draw();
      this.renderDetail();
    }
  }

  onHistogram(h: HistogramMessage): void {
    this.histogram = h;
    if (this.tab === 'traits') this.draw();
  }

  select(id: number): void {
    this.selected = id;
    this.histSpecies = id;
    if (!this.open) this.toggle(true);
    this.renderDetail();
    this.draw();
  }

  private requestHistogram(): void {
    this.cb.requestHistogram(this.histSpecies, this.histTrait);
  }

  // ------------------------------------------------------------------- drawing

  private draw(): void {
    if (!this.open || !this.data) return;
    const cv = this.canvas();
    if (cv.hidden) return;
    const rect = cv.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio, 2);
    cv.width = Math.max(10, Math.round(rect.width * dpr));
    cv.height = Math.max(10, Math.round(rect.height * dpr));
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, rect.width, rect.height);
    if (this.tab === 'tree') this.drawTree(g, rect.width, rect.height);
    else if (this.tab === 'populations') this.drawPopulations(g, rect.width, rect.height);
    else if (this.tab === 'traits') this.drawHistogram(g, rect.width, rect.height);
  }

  private treeX(tick: number, w: number): number {
    const now = Math.max(1, this.data!.tick);
    return 12 + this.panX + (tick / now) * (w - 190) * this.zoom;
  }

  private drawTree(g: CanvasRenderingContext2D, w: number, h: number): void {
    const m = this.data!;
    this.nodes = layoutTree(m.species, m.tick);
    const rowH = 22;
    const y = (row: number): number => 20 + this.panY + row * rowH;
    this.drawTimeAxis(g, w, h, (t) => this.treeX(t, w));
    for (const n of this.nodes) {
      const s = this.byId.get(n.id)!;
      const x0 = this.treeX(n.start, w);
      const x1 = this.treeX(n.end, w);
      const yy = y(n.row);
      if (yy < -10 || yy > h + 10) continue;
      const extinct = s.extinctTick !== null;
      const col = extinct ? '#6b7480' : hex(speciesColor(s.id));
      g.globalAlpha = this.pinned && n.id !== this.pinned ? 0.35 : 1;
      if (n.parentRow >= 0) {
        g.strokeStyle = 'rgba(200,210,220,0.45)';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x0, y(n.parentRow));
        g.lineTo(x0, yy);
        g.stroke();
      }
      g.strokeStyle = col;
      g.lineWidth = Math.max(2, Math.min(8, 1 + Math.log2(1 + s.peakPopulation) * 0.7));
      if (extinct) g.setLineDash([5, 3]);
      g.beginPath();
      g.moveTo(x0, yy);
      g.lineTo(Math.max(x0 + 2, x1), yy);
      g.stroke();
      g.setLineDash([]);
      if (n.id === this.selected) {
        g.strokeStyle = '#ffe14d';
        g.lineWidth = 1.5;
        g.strokeRect(x0 - 4, yy - 9, Math.max(x1 - x0, 2) + 8, 18);
      }
      g.fillStyle = extinct ? '#8a94a0' : '#e8edf2';
      g.font = `${n.id === this.selected ? 'bold ' : ''}12px system-ui`;
      g.fillText(`${n.id === this.pinned ? '📌 ' : ''}${extinct ? '† ' : ''}${s.name}${extinct ? '' : ` (${s.population})`}`, Math.max(x0, x1) + 8, yy + 4);
    }
    g.globalAlpha = 1;
    if (this.nodes.length === 0) {
      g.fillStyle = '#9aa8b6';
      g.fillText('No species yet.', 20, 30);
    }
  }

  private drawTimeAxis(g: CanvasRenderingContext2D, w: number, h: number, xOf: (t: number) => number): void {
    const now = Math.max(1, this.data!.tick);
    const totalDays = now / DAY_TICKS;
    const stepDays = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((d) => (totalDays / d) * 70 < w * this.zoom) ?? 1000;
    g.strokeStyle = 'rgba(255,255,255,0.07)';
    g.fillStyle = '#7f8b98';
    g.font = '10px system-ui';
    for (let d = 0; d <= totalDays; d += stepDays) {
      const x = xOf(d * DAY_TICKS);
      if (x < 0 || x > w) continue;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h - 14);
      g.stroke();
      g.fillText(`day ${d}`, x + 2, h - 3);
    }
    // bookmarks: a dashed marker on the timeline
    g.save();
    g.setLineDash([4, 3]);
    g.strokeStyle = 'rgba(255, 210, 90, 0.8)';
    g.fillStyle = '#ffd25a';
    for (const b of this.bookmarks) {
      const x = xOf(b.tick);
      if (x < 0 || x > w) continue;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h - 14);
      g.stroke();
      g.fillText(`🔖 ${b.label}`, x + 3, 11);
    }
    g.restore();
  }

  /** Bookmarks to mark on the timeline. */
  setBookmarks(list: { label: string; tick: number }[]): void {
    const sig = list.map((b) => `${b.tick}:${b.label}`).join('|');
    if (sig === this.bookmarkSig) return;
    this.bookmarkSig = sig;
    this.bookmarks = list;
    this.draw();
  }

  /** Population bands: for each x, species stacked in founding order. */
  private bands(w: number, h: number): { xs: number[]; tops: number[][]; order: SpeciesSummary[]; max: number } {
    const m = this.data!;
    const order = [...m.species].sort((a, b) => a.foundedTick - b.foundedTick || a.id - b.id);
    const N = Math.max(2, Math.floor(w / 4));
    const now = Math.max(1, m.tick);
    const xs: number[] = [];
    const tops: number[][] = order.map(() => []);
    let max = 1;
    for (let k = 0; k < N; k++) {
      const t = (k / (N - 1)) * now;
      xs.push(t);
      let acc = 0;
      order.forEach((s, j) => {
        const alive = t >= s.foundedTick && (s.extinctTick === null || t <= s.extinctTick);
        acc += alive ? populationAt(s.history, t) : 0;
        tops[j].push(acc);
      });
      max = Math.max(max, acc);
    }
    void h;
    return { xs, tops, order, max };
  }

  private drawPopulations(g: CanvasRenderingContext2D, w: number, h: number): void {
    const now = Math.max(1, this.data!.tick);
    const left = 40;
    const xOf = (t: number): number => left + (t / now) * (w - left - 10);
    const { xs, tops, order, max } = this.bands(w, h);
    const yOf = (v: number): number => h - 18 - (v / max) * (h - 30);
    this.drawTimeAxis(g, w, h, xOf);
    for (let j = order.length - 1; j >= 0; j--) {
      const s = order[j];
      g.fillStyle = hex(speciesColor(s.id));
      g.globalAlpha = this.pinned ? (s.id === this.pinned ? 1 : 0.22) : s.id === this.selected || this.selected < 0 ? 0.9 : 0.45;
      g.beginPath();
      g.moveTo(xOf(xs[0]), yOf(0));
      for (let k = 0; k < xs.length; k++) g.lineTo(xOf(xs[k]), yOf(tops[j][k]));
      g.lineTo(xOf(xs[xs.length - 1]), yOf(0));
      g.closePath();
      g.fill();
    }
    g.globalAlpha = 1;
    g.fillStyle = '#9aa8b6';
    g.font = '10px system-ui';
    g.fillText(`${Math.round(max)}`, 4, yOf(max) + 10);
    g.fillText('0', 4, yOf(0));
  }

  private drawHistogram(g: CanvasRenderingContext2D, w: number, h: number): void {
    const hm = this.histogram;
    const top = 56;
    if (!hm) {
      g.fillStyle = '#9aa8b6';
      g.fillText('Loading…', 20, top + 20);
      return;
    }
    const def = TRAITS.find((t) => t.key === hm.trait)!;
    const n = hm.counts.length;
    const left = 30;
    const bw = (w - left - 20) / n;
    const sum = hm.counts.reduce((a, b) => a + b, 0) || 1;
    const allSum = hm.allCounts.reduce((a, b) => a + b, 0) || 1;
    const maxShare = Math.max(...hm.counts.map((c) => c / sum), ...hm.allCounts.map((c) => c / allSum), 0.01);
    const H = h - top - 30;
    const col = hm.speciesId ? hex(speciesColor(hm.speciesId)) : '#8fc8ff';
    for (let i = 0; i < n; i++) {
      const share = hm.counts[i] / sum;
      const bh = (share / maxShare) * H;
      g.fillStyle = col;
      g.fillRect(left + i * bw + 1, top + H - bh, bw - 2, bh);
    }
    // all creatures: outline
    g.strokeStyle = 'rgba(255,255,255,0.75)';
    g.lineWidth = 1.5;
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const y = top + H - ((hm.allCounts[i] / allSum) / maxShare) * H;
      if (i === 0) g.moveTo(left, y);
      g.lineTo(left + i * bw, y);
      g.lineTo(left + (i + 1) * bw, y);
    }
    g.stroke();
    const xOfV = (v: number): number => left + ((v - hm.min) / (hm.max - hm.min)) * n * bw;
    g.setLineDash([4, 3]);
    g.strokeStyle = col;
    g.beginPath();
    g.moveTo(xOfV(hm.mean), top);
    g.lineTo(xOfV(hm.mean), top + H);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = '#9aa8b6';
    g.font = '11px system-ui';
    g.fillText(`${fmt(hm.min, def.digits)} ${def.unit}`, left, top + H + 14);
    const maxLabel = `${fmt(hm.max, def.digits)} ${def.unit}`;
    g.fillText(maxLabel, left + n * bw - g.measureText(maxLabel).width, top + H + 14);
    g.fillStyle = '#e8edf2';
    g.font = '12px system-ui';
    const who = hm.speciesId ? (this.byId.get(hm.speciesId)?.name ?? 'species') : 'All creatures';
    g.fillText(`${def.label}: ${who} average ${fmt(hm.mean, def.digits)} (${hm.n} creatures) · all creatures ${fmt(hm.allMean, def.digits)}`, left, top - 8);
  }

  // ------------------------------------------------------------------- interaction

  private onWheel(e: WheelEvent): void {
    if (this.tab !== 'tree') return;
    e.preventDefault();
    const rect = this.canvas().getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    const next = Math.min(40, Math.max(1, this.zoom * factor));
    // keep the point under the cursor in place
    this.panX = mx - 12 - ((mx - 12 - this.panX) * next) / this.zoom;
    if (next === 1) this.panX = Math.min(0, this.panX);
    this.zoom = next;
    this.draw();
  }

  private speciesAt(e: MouseEvent): number {
    const rect = this.canvas().getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    if (this.tab === 'tree') {
      for (const n of this.nodes) {
        const yy = 20 + this.panY + n.row * 22;
        const s = this.byId.get(n.id);
        if (!s) continue;
        const x0 = this.treeX(n.start, rect.width);
        const x1 = Math.max(x0 + 2, this.treeX(n.end, rect.width));
        const labelEnd = x1 + 8 + s.name.length * 7 + 40;
        if (Math.abs(my - yy) <= 9 && mx >= x0 - 4 && mx <= labelEnd) return n.id;
      }
      return -1;
    }
    if (this.tab === 'populations') {
      const { xs, tops, order, max } = this.bands(rect.width, rect.height);
      const left = 40;
      const k = Math.round(((mx - left) / (rect.width - left - 10)) * (xs.length - 1));
      if (k < 0 || k >= xs.length) return -1;
      const v = ((rect.height - 18 - my) / (rect.height - 30)) * max;
      for (let j = 0; j < order.length; j++) if (v <= tops[j][k] && (j === 0 || v > tops[j - 1][k])) return order[j].id;
    }
    return -1;
  }

  private onClick(e: MouseEvent): void {
    const id = this.speciesAt(e);
    if (id >= 0) this.select(id);
  }

  private onHover(e: MouseEvent): void {
    const tip = this.tip();
    if (this.tab !== 'populations' && this.tab !== 'tree') {
      tip.hidden = true;
      return;
    }
    const id = this.speciesAt(e);
    const s = this.byId.get(id);
    if (!s) {
      tip.hidden = true;
      return;
    }
    tip.hidden = false;
    tip.innerHTML = `<b><i>${esc(s.name)}</i></b><br>${s.extinctTick !== null ? `extinct day ${days(s.extinctTick)}` : `${s.population} alive`} · founded day ${days(s.foundedTick)}`;
    const rect = this.canvas().getBoundingClientRect();
    tip.style.left = `${Math.min(rect.width - 220, e.clientX - rect.left + 12)}px`;
    tip.style.top = `${e.clientY - rect.top + 12}px`;
  }

  // ------------------------------------------------------------------- html parts

  private renderTraitControls(): void {
    if (!this.data) return;
    const html = document.getElementById('analysis-html')!;
    html.hidden = false;
    const living = this.data.species.filter((s) => s.extinctTick === null && s.population > 0);
    if (this.histSpecies && !living.some((s) => s.id === this.histSpecies)) this.histSpecies = 0;
    // (no live numbers in the options: the dropdown is rebuilt only when the species list changes,
    // so it never snaps shut while the player is using it)
    const speciesOptions = [`<option value="0">All creatures</option>`, ...living.map((s) => `<option value="${s.id}" ${s.id === this.histSpecies ? 'selected' : ''}>${esc(s.name)}</option>`)].join('');
    const traitOptions = TRAITS.map((t) => `<option value="${t.key}" ${t.key === this.histTrait ? 'selected' : ''}>${esc(t.label)}</option>`).join('');
    const wanted = `<label>Species <select id="hist-species">${speciesOptions}</select></label> <label>Trait <select id="hist-trait">${traitOptions}</select></label>`;
    // only rebuild when the choices changed (keeps an open dropdown usable)
    if (html.dataset.sig !== wanted) {
      html.innerHTML = `<div class="hist-controls">${wanted}</div>`;
      html.dataset.sig = wanted;
    }
  }

  private renderEvents(): void {
    if (!this.data) return;
    const html = document.getElementById('analysis-html')!;
    const f = this.eventFilter;
    const kinds: [LogEntrySummary['kind'], string][] = [['speciation', 'New species'], ['extinction', 'Extinctions'], ['migration', 'New biomes'], ['founding', 'Arrivals'], ['player', 'Your actions']];
    const items = this.data.log.filter((e) => f[e.kind]).slice(-150).reverse();
    const next =
      `<div class="event-filters">${kinds.map(([k, l]) => `<label class="log-k ${k}"><input type="checkbox" data-kind="${k}" ${f[k] ? 'checked' : ''}> ${l}</label>`).join(' ')}</div>` +
      `<div class="event-list">${
        items.map((e) => `<div class="log ${e.kind}" data-ex="${e.x}" data-ey="${e.y}"><span class="when">day ${days(e.tick)}</span> ${esc(e.text)}</div>`).join('') ||
        '<p class="dim small">No events of these kinds yet.</p>'
      }</div>`;
    // rebuild only when something changed, so clicks are never swallowed by a refresh
    if (html.dataset.sig !== next) {
      html.innerHTML = next;
      html.dataset.sig = next;
    }
  }

  private renderDetail(): void {
    const el = document.getElementById('species-detail')!;
    const s = this.byId.get(this.selected);
    if (!s) return;
    const parent = s.parentId ? this.byId.get(s.parentId) : undefined;
    // ancestor chain
    const chain: SpeciesSummary[] = [];
    for (let p = parent; p && chain.length < 12; p = p.parentId ? this.byId.get(p.parentId) : undefined) chain.push(p);
    const rows = TRAITS.map((t, i) => {
      const v = s.traitMeans[i];
      const pv = parent?.traitMeans[i];
      const diff = pv === undefined ? 0 : (v - pv) / (t.max - t.min);
      const arrow = Math.abs(diff) < 0.03 ? '' : diff > 0 ? '<span class="up">▲</span>' : '<span class="down">▼</span>';
      return `<tr><td>${esc(t.label)}</td><td class="num">${v === undefined ? '—' : fmt(v, t.digits)}</td><td class="num dim">${pv === undefined ? '' : fmt(pv, t.digits)}</td><td>${arrow}</td></tr>`;
    }).join('');
    const spark = this.sparkline(s);
    el.innerHTML = `
      <h3><span class="swatch" style="background:${hex(speciesColor(s.id))}"></span> <i>${esc(s.name)}</i></h3>
      <p class="small">${s.extinctTick !== null ? `<b>Extinct</b> on day ${days(s.extinctTick)}` : `<b>${s.population}</b> alive`} · peak ${s.peakPopulation} · founded day ${days(s.foundedTick)} · lives mostly in ${esc(s.homeBiome.toLowerCase())}</p>
      ${deathLine(s.deaths)}
      <p class="small">Ancestry: ${chain.length ? chain.map((p) => `<a data-species="${p.id}"><i>${esc(p.name)}</i></a>`).join(' ← ') : 'an original lineage'}</p>
      ${spark}
      <div class="row small"><button class="btn tiny" data-goto="${s.id}">Fly there</button> <button class="btn tiny" data-ranges="1">Show species ranges</button> <button class="btn tiny" data-histogram="1">Trait histograms</button> <button class="btn tiny ${this.pinned === s.id ? 'on' : ''}" data-pin="${s.id}" title="Highlight this species on the map (others are dimmed) and in every chart">📌 ${this.pinned === s.id ? 'Pinned' : 'Pin'}</button></div>
      <table class="detail-traits"><thead><tr><th>Trait (average)</th><th>Here</th><th>${parent ? 'Parent' : ''}</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      <p class="dim small">▲▼ mark traits that differ from the parent species by more than 3% of their range.</p>`;
  }

  private sparkline(s: SpeciesSummary): string {
    const h = s.history;
    if (h.length < 4) return '';
    const W = 300;
    const H = 46;
    const t0 = h[0];
    const t1 = h[h.length - 2] || t0 + 1;
    let max = 1;
    for (let i = 1; i < h.length; i += 2) max = Math.max(max, h[i]);
    let d = '';
    for (let i = 0; i < h.length; i += 2) {
      const x = ((h[i] - t0) / Math.max(1, t1 - t0)) * W;
      const y = H - (h[i + 1] / max) * (H - 4);
      d += `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    }
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="${hex(speciesColor(s.id))}" stroke-width="1.5"/></svg>
      <p class="dim small">Population from day ${days(t0)} to day ${days(t1)} (peak ${max}).</p>`;
  }
}
