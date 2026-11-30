import type { Command, CreatureDesign } from '../sim/tools/commands';
import { CLIMATE_LIMITS } from '../sim/tools/commands';
import type { ResultMessage, SpeciesMessage, ToolsMessage } from '../sim/protocol';
import { BIOMES } from '../sim/world/biomes';
import { TICKS_PER_SECOND, DAY_TICKS } from '../sim/core/clock';
import { BLAST_RADIUS } from '../sim/tools/tools';

/**
 * The player's tool bar: reshape land and water, paint biomes, add or remove life and food,
 * start world events, set the global climate, and undo. Tools send Commands to the simulation;
 * nothing here changes the world directly.
 */
export type GroupId = 'land' | 'biome' | 'life' | 'events' | 'climate' | 'bookmarks' | 'challenges';

export interface ToolDef {
  id: string;
  group: GroupId;
  label: string;
  /** Drag to paint (many small commands = one undo step), or a single click. */
  drag: boolean;
  /** Brush ring colour. */
  color: number;
  help: string;
}

const TOOLS: ToolDef[] = [
  { id: 'raise', group: 'land', label: '⛰ Raise', drag: true, color: 0xf0c04b, help: 'Raise the ground. Build hills, or a land bridge across water.' },
  { id: 'lower', group: 'land', label: '⛏ Lower', drag: true, color: 0xc99a6b, help: 'Lower the ground. Dig valleys; below sea level becomes water.' },
  { id: 'flatten', group: 'land', label: '▭ Flatten', drag: true, color: 0xdddddd, help: 'Even the ground out towards its average height.' },
  { id: 'wall', group: 'land', label: '🏔 Mountain wall', drag: true, color: 0xb0aaa4, help: 'Raise a mountain barrier. Drag a line to split a population in two.' },
  { id: 'addWater', group: 'land', label: '💧 Add water', drag: true, color: 0x5fb0ff, help: 'Sink the ground below sea level: a fresh-water lake (or sea, if it touches the ocean).' },
  { id: 'drain', group: 'land', label: '🏜 Drain water', drag: true, color: 0xc9a35f, help: 'Lift water just above sea level to make new land, such as a land bridge.' },
  { id: 'paint', group: 'biome', label: '🎨 Paint', drag: true, color: 0xffffff, help: 'Give the ground the climate of a biome, so it becomes that biome. Creatures really feel the new temperature and moisture.' },
  { id: 'spawn', group: 'life', label: '🐾 Add plant-eaters', drag: false, color: 0xffffff, help: 'Click on land to add a group built from the simple starting template, as a new species. With their own colouring they stay separate; without it they usually interbreed with the locals and are absorbed into their species.' },
  { id: 'invasive', group: 'life', label: '🧬 Invasive species', drag: false, color: 0xff9ad5, help: 'Click on land to place exact genetic copies of members of the chosen species.' },
  { id: 'designed', group: 'life', label: '🧬 Release my design', drag: false, color: 0xff9ad5, help: 'Click on land to release the creatures you designed, as a new species. Open the designer to change them.' },
  { id: 'cull', group: 'life', label: '✂ Cull', drag: true, color: 0xff6b6b, help: 'Remove every creature inside the circle. Their bodies are left for scavengers.' },
  { id: 'addFood', group: 'life', label: '🌱 Add food', drag: true, color: 0x7fd36b, help: 'Fill the plants inside the circle to their capacity.' },
  { id: 'removeFood', group: 'life', label: '🔥 Remove food', drag: true, color: 0xb07a40, help: 'Clear all plant food inside the circle. It grows back over time.' },
  { id: 'meteor', group: 'events', label: '☄ Meteor', drag: false, color: 0xff8a3d, help: `Click where it should strike: a crater, deaths within ${BLAST_RADIUS} m (certain near the middle), then about 2 days of dust winter.` },
  { id: 'plague', group: 'events', label: '🦠 Plague here', drag: false, color: 0xb5c934, help: 'Click to make a few creatures there ill. It spreads by contact (fastest in crowds), drains health, and survivors become immune for a while.' },
];

const GROUPS: { id: GroupId; label: string }[] = [
  { id: 'land', label: '⛰ Land' },
  { id: 'biome', label: '🎨 Biomes' },
  { id: 'life', label: '🐾 Life' },
  { id: 'events', label: '☄ Events' },
  { id: 'climate', label: '🌡 Climate' },
  { id: 'bookmarks', label: '🔖 Bookmarks' },
  { id: 'challenges', label: '🏆 Challenges' },
];

const GLOBAL_EVENTS: { event: 'iceAge' | 'warming' | 'drought' | 'foodBoom'; label: string; title: string }[] = [
  { event: 'iceAge', label: '❄ Ice age', title: '−12 °C over 2 days, holds 6 days, recovers over 4' },
  { event: 'warming', label: '🔥 Warming', title: '+12 °C over 2 days, holds 6 days, recovers over 4' },
  { event: 'drought', label: '🌵 Drought', title: 'Half the moisture everywhere for about 4 days' },
  { event: 'foodBoom', label: '🌾 Food boom', title: 'Plants can grow 80 % more for about 3 days' },
];

export interface ToolCallbacks {
  send(cmd: Command): void;
  undo(): void;
  /** The active tool changed (null = look around). */
  onToolChange(tool: ToolDef | null): void;
  bookmark(label: string): void;
  /** Open the creature designer. */
  openDesigner(): void;
  /** The challenges card was opened (fill it). */
  onChallengesOpen(): void;
  gotoBookmark(index: number): void;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const hex = (n: number): string => '#' + n.toString(16).padStart(6, '0');

export function formatRewind(ticks: number): string {
  const sec = ticks / TICKS_PER_SECOND;
  if (sec < 90) return `${Math.max(0, Math.round(sec))} s`;
  return `${(ticks / DAY_TICKS).toFixed(1)} days`;
}

export class ToolPanel {
  tool: ToolDef | null = null;
  radius = 10;
  biome = 4;
  count = 20;
  invasiveSpecies = 0;
  /** The creature design waiting to be released (from the designer), and how many. */
  design: CreatureDesign | null = null;
  designCount = 20;
  /** Add plant-eaters with their own colouring, so they stay a separate species. */
  ownLook = true;
  private group: GroupId | null = null;
  private root: HTMLElement;
  private cb: ToolCallbacks;
  private undoInfo: { label: string; tick: number }[] = [];
  private tick = 0;
  private lastUndoText = '';
  private msgTimer: ReturnType<typeof setTimeout> | null = null;
  private speciesSig = '';
  private lastEventsHtml = '';

  constructor(parent: HTMLElement, cb: ToolCallbacks) {
    this.cb = cb;
    parent.insertAdjacentHTML(
      'beforeend',
      `<div id="toolbar">
        <div id="tool-card" hidden></div>
        <div id="tool-msg" hidden></div>
        <div class="tool-row">
          <button class="btn on" id="tool-look" title="Look around: drag to turn the camera, click a creature to inspect it (Esc)">🖐 Look</button>
          ${GROUPS.map((g) => `<button class="btn" data-group="${g.id}">${g.label}</button>`).join('')}
          <button class="btn" id="undo" disabled title="Undo puts the whole world back exactly as it was just before your last action, so the time since then is rewound too (Ctrl+Z). The last 5 actions can be undone.">↶ Undo</button>
        </div>
      </div>`,
    );
    this.root = document.getElementById('toolbar')!;
    document.getElementById('tool-look')!.onclick = () => this.selectTool(null);
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('[data-group]')) b.onclick = () => this.openGroup(b.dataset.group as GroupId);
    document.getElementById('undo')!.onclick = () => cb.undo();
    const card = document.getElementById('tool-card')!;
    card.addEventListener('click', (e) => this.onCardClick(e));
    card.addEventListener('input', (e) => this.onCardInput(e, false));
    card.addEventListener('change', (e) => this.onCardInput(e, true));
    window.addEventListener('keydown', (e) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z') && !typing) {
        e.preventDefault();
        cb.undo();
      } else if ((e.key === 'b' || e.key === 'B') && !typing && !e.ctrlKey && !e.metaKey) cb.bookmark('');
    });
  }

  /** Pick a tool (null = look around). */
  selectTool(tool: ToolDef | null): void {
    this.tool = tool;
    document.getElementById('tool-look')!.classList.toggle('on', tool === null);
    if (tool === null) this.openGroup(null);
    else this.renderCard();
    this.cb.onToolChange(tool);
  }

  /** Select a tool by id (tests and keyboard). */
  selectToolById(id: string): void {
    const t = TOOLS.find((x) => x.id === id);
    if (!t) throw new Error(`unknown tool ${id}`);
    if (this.group !== t.group) this.openGroup(t.group);
    this.selectTool(t);
  }

  private openGroup(g: GroupId | null): void {
    this.group = this.group === g ? null : g;
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('[data-group]')) b.classList.toggle('on', b.dataset.group === this.group);
    // leaving a group drops its tool
    if (this.tool && this.tool.group !== this.group) {
      this.tool = null;
      document.getElementById('tool-look')!.classList.add('on');
      this.cb.onToolChange(null);
    }
    this.renderCard();
  }

  /** Brush radius in metres for the ring on the ground (0 = no ring). */
  brushRadius(): number {
    if (!this.tool) return 0;
    if (this.tool.id === 'meteor') return BLAST_RADIUS;
    if (this.tool.id === 'plague') return 12;
    if (this.tool.id === 'spawn' || this.tool.id === 'invasive') return 8;
    return this.radius;
  }

  brushColor(): number {
    if (this.tool?.id === 'paint') return BIOMES[this.biome].color;
    return this.tool?.color ?? 0xffffff;
  }

  /** The command the current tool sends at world point (x, y), or null. */
  commandAt(x: number, y: number, stroke: number): Command | null {
    const t = this.tool;
    if (!t) return null;
    const r = this.radius;
    switch (t.id) {
      case 'raise':
      case 'lower':
      case 'flatten':
      case 'wall':
        return { kind: 'terraform', mode: t.id, x, y, radius: r, stroke };
      case 'addWater':
        return { kind: 'water', mode: 'add', x, y, radius: r, stroke };
      case 'drain':
        return { kind: 'water', mode: 'remove', x, y, radius: r, stroke };
      case 'paint':
        return { kind: 'paintBiome', biome: this.biome, x, y, radius: r, stroke };
      case 'spawn':
        return { kind: 'spawn', x, y, count: this.count, ownLook: this.ownLook };
      case 'designed':
        return this.design ? { kind: 'spawn', x, y, count: this.designCount, design: this.design } : null;
      case 'invasive':
        return this.invasiveSpecies ? { kind: 'invasive', fromSpecies: this.invasiveSpecies, x, y, count: this.count } : null;
      case 'cull':
        return { kind: 'cull', x, y, radius: r, stroke };
      case 'addFood':
        return { kind: 'food', mode: 'add', x, y, radius: r, stroke };
      case 'removeFood':
        return { kind: 'food', mode: 'remove', x, y, radius: r, stroke };
      case 'meteor':
        return { kind: 'event', event: 'meteor', x, y };
      case 'plague':
        return { kind: 'event', event: 'plague', x, y };
    }
    return null;
  }

  private renderCard(): void {
    const card = document.getElementById('tool-card')!;
    const g = this.group;
    card.hidden = g === null;
    if (g === null) return;
    const tools = TOOLS.filter((t) => t.group === g);
    const buttons = tools.map((t) => `<button class="btn ${this.tool?.id === t.id ? 'on' : ''}" data-tool="${t.id}">${t.label}</button>`).join('');
    const toolButtons = tools.length ? `<div class="seg wrap">${buttons}</div>` : '';
    const size = `<label class="small">Brush size <input type="range" id="brush-size" min="4" max="30" step="1" value="${this.radius}"> <b id="brush-size-v">${this.radius} m</b></label>`;
    const count = `<label class="small">How many <input type="range" id="tool-count" min="5" max="60" step="1" value="${this.count}"> <b id="tool-count-v">${this.count}</b></label>`;
    let body = '';
    if (g === 'land') body = `${toolButtons}${size}`;
    else if (g === 'biome') {
      const land = BIOMES.filter((b) => b.paint);
      body = `<div class="seg wrap">${land.map((b) => `<button class="btn biome-pick ${b.id === this.biome && this.tool?.id === 'paint' ? 'on' : ''}" data-biome="${b.id}"><span class="swatch" style="background:${hex(b.color)}"></span> ${esc(b.name)}</button>`).join('')}</div>${size}
        <p class="dim small">Painting sets the ground's long-term temperature and moisture to the middle of that biome's range. Mountains and water stay as they are (use the Land tools). Wetland only forms on low ground, so painting it also lowers the land.</p>`;
    } else if (g === 'life') {
      body = `<button class="btn wide" id="open-designer">🧬 Design a creature…</button>${toolButtons}
        <label class="small" id="invasive-row">Species to copy <select id="invasive-species"></select></label>
        <label class="small" id="ownlook-row" title="Animals choose mates that look like them. Newcomers that look like the locals interbreed with them and are usually absorbed into the local species within days; with their own colouring they stay a separate species."><input type="checkbox" id="own-look" ${this.ownLook ? 'checked' : ''}> Give them their own colouring (so they stay a separate species)</label>
        ${count}${size}`;
    } else if (g === 'events') {
      body = `<div class="seg wrap">${GLOBAL_EVENTS.map((e) => `<button class="btn" data-event="${e.event}" title="${esc(e.title)}">${e.label}</button>`).join('')}</div>
        <div class="seg wrap">${buttons}<button class="btn" data-event="plague" title="Start the plague where creatures are most crowded">🦠 Plague in the most crowded place</button></div>
        <div id="active-events">${this.lastEventsHtml}</div>`;
    } else if (g === 'climate') {
      const L = CLIMATE_LIMITS;
      body = `<label class="small slider">Global temperature <input type="range" id="clim-temp" min="${L.globalTemp.min}" max="${L.globalTemp.max}" step="0.5" value="0"> <b id="clim-temp-v">+0.0 °C</b></label>
        <label class="small slider">Rainfall <input type="range" id="clim-rain" min="${L.globalRain.min * 100}" max="${L.globalRain.max * 100}" step="1" value="0"> <b id="clim-rain-v">+0 %</b></label>
        <label class="small slider">Season speed (year length) <input type="range" id="clim-year" min="${L.yearDays.min}" max="${L.yearDays.max}" step="1" value="8"> <b id="clim-year-v">8 days</b></label>
        <p class="dim small">These shift the whole world, on top of the climate's own slow random drift. Each change can be undone. A shorter year means faster seasons.</p>`;
    } else if (g === 'challenges') {
      body = `<div id="challenge-list"></div>`;
    } else if (g === 'bookmarks') {
      body = `<div class="row"><input id="bookmark-name" type="text" placeholder="Name (optional)" maxlength="40" spellcheck="false" autocomplete="off"><button class="btn" id="bookmark-now" title="Remember this exact moment (B)">🔖 Bookmark now</button></div>
        <div id="bookmark-list">${this.bookmarkListHtml()}</div>
        <p class="dim small">A bookmark remembers the whole world at this moment (the last 10 are kept, and they are saved with the game). Returning to one is like loading it; Undo brings you back. Bookmarks are marked on the Analysis timelines.</p>`;
    }
    const help = this.tool ? `<p class="small tool-help"><b>${esc(this.tool.label)}:</b> ${esc(this.tool.help)} ${this.tool.drag ? 'Click or drag on the map.' : 'Click on the map.'} Right-drag moves the camera; press Esc to go back to looking around.</p>` : g === 'climate' || g === 'events' ? '' : '<p class="dim small">Pick a tool, then click on the map.</p>';
    card.innerHTML = `<div class="tool-card-head"><b>${GROUPS.find((x) => x.id === g)!.label}</b><span class="spacer"></span><button class="btn tiny" id="tool-card-close" title="Close">✕</button></div>${body}${help}`;
    if (g === 'life') this.fillSpeciesSelect();
    if (g === 'challenges') this.cb.onChallengesOpen();
    if (g === 'climate' && this.lastClimate) this.setClimateSliders(this.lastClimate);
    const inv = document.getElementById('invasive-row');
    if (inv) inv.hidden = this.tool?.id !== 'invasive';
    const own = document.getElementById('ownlook-row');
    if (own) own.hidden = this.tool?.id !== 'spawn';
  }

  private onCardClick(e: Event): void {
    const t = e.target as HTMLElement;
    if (t.closest('#tool-card-close')) {
      this.selectTool(null);
      return;
    }
    const tb = t.closest<HTMLElement>('[data-tool]');
    if (tb) {
      const def = TOOLS.find((x) => x.id === tb.dataset.tool)!;
      if (this.tool?.id === def.id) {
        // clicking the active tool again puts it down (the card stays open)
        this.tool = null;
        document.getElementById('tool-look')!.classList.add('on');
        this.cb.onToolChange(null);
        this.renderCard();
      } else this.selectTool(def);
      return;
    }
    const bb = t.closest<HTMLElement>('[data-biome]');
    if (bb) {
      this.biome = Number(bb.dataset.biome);
      this.selectTool(TOOLS.find((x) => x.id === 'paint')!);
      return;
    }
    if (t.closest('#open-designer')) {
      this.cb.openDesigner();
      return;
    }
    if (t.closest('#bookmark-now')) {
      const input = document.getElementById('bookmark-name') as HTMLInputElement | null;
      this.cb.bookmark(input?.value ?? '');
      if (input) input.value = '';
      return;
    }
    const bm = t.closest<HTMLElement>('[data-bookmark]');
    if (bm) {
      this.cb.gotoBookmark(Number(bm.dataset.bookmark));
      return;
    }
    const ev = t.closest<HTMLElement>('[data-event]');
    if (ev) this.cb.send({ kind: 'event', event: ev.dataset.event as 'iceAge' });
  }

  private onCardInput(e: Event, committed: boolean): void {
    const t = e.target as HTMLInputElement;
    const v = Number(t.value);
    const label = (id: string, text: string): void => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    if (t.id === 'brush-size') {
      this.radius = v;
      label('brush-size-v', `${v} m`);
      this.cb.onToolChange(this.tool);
    } else if (t.id === 'tool-count') {
      this.count = v;
      label('tool-count-v', `${v}`);
    } else if (t.id === 'own-look') {
      this.ownLook = t.checked;
    } else if (t.id === 'invasive-species') {
      this.invasiveSpecies = v;
    } else if (t.id === 'clim-temp') {
      label('clim-temp-v', `${v >= 0 ? '+' : ''}${v.toFixed(1)} °C`);
      if (committed) this.cb.send({ kind: 'climate', globalTemp: v });
    } else if (t.id === 'clim-rain') {
      label('clim-rain-v', `${v >= 0 ? '+' : ''}${v} %`);
      if (committed) this.cb.send({ kind: 'climate', globalRain: v / 100 });
    } else if (t.id === 'clim-year') {
      label('clim-year-v', `${v} days`);
      if (committed) this.cb.send({ kind: 'climate', yearDays: v });
    }
  }

  private lastClimate: ToolsMessage['climate'] | null = null;

  private setClimateSliders(c: ToolsMessage['climate']): void {
    const set = (id: string, value: number, text: string): void => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (!el || document.activeElement === el) return;
      el.value = String(value);
      document.getElementById(id + '-v')!.textContent = text;
    };
    set('clim-temp', c.globalTemp, `${c.globalTemp >= 0 ? '+' : ''}${c.globalTemp.toFixed(1)} °C`);
    set('clim-rain', Math.round(c.globalRain * 100), `${c.globalRain >= 0 ? '+' : ''}${Math.round(c.globalRain * 100)} %`);
    set('clim-year', c.yearDays, `${c.yearDays} days`);
  }

  private living: { id: number; name: string; population: number }[] = [];

  /** Species list for the invasive-species picker (rebuilt only when the set of living species changes). */
  onSpecies(m: SpeciesMessage): void {
    this.living = m.species.filter((s) => s.extinctTick === null && s.population > 0).map((s) => ({ id: s.id, name: s.name, population: s.population }));
    if (!this.living.some((s) => s.id === this.invasiveSpecies)) this.invasiveSpecies = this.living[0]?.id ?? 0;
    const sig = this.living.map((s) => s.id).join(',');
    if (sig !== this.speciesSig) {
      this.speciesSig = sig;
      this.fillSpeciesSelect();
    }
  }

  private fillSpeciesSelect(): void {
    const sel = document.getElementById('invasive-species') as HTMLSelectElement | null;
    if (!sel) return;
    sel.innerHTML = this.living.map((s) => `<option value="${s.id}" ${s.id === this.invasiveSpecies ? 'selected' : ''}>${esc(s.name)}</option>`).join('') || '<option value="0">No living species</option>';
  }

  private bookmarks: { label: string; tick: number }[] = [];

  private bookmarkListHtml(): string {
    if (!this.bookmarks.length) return '<p class="dim small">No bookmarks yet.</p>';
    return this.bookmarks
      .map((b, i) => ({ b, i }))
      .reverse()
      .map(({ b, i }) => `<div class="bookmark-row"><span>🔖 ${esc(b.label)}</span><span class="dim small">day ${(b.tick / DAY_TICKS).toFixed(1)}</span><button class="btn tiny" data-bookmark="${i}" title="Go back to this moment (undoable)">Return here</button></div>`)
      .join('');
  }

  onTools(m: ToolsMessage): void {
    const sig = (l: { label: string; tick: number }[]): string => l.map((b) => `${b.tick}:${b.label}`).join('|');
    if (sig(m.bookmarks) !== sig(this.bookmarks)) {
      this.bookmarks = m.bookmarks;
      const el = document.getElementById('bookmark-list');
      if (el) el.innerHTML = this.bookmarkListHtml();
    }
    this.undoInfo = m.undo;
    this.lastClimate = m.climate;
    this.setClimateSliders(m.climate);
    const ev = m.events.length
      ? m.events.map((e) => `<div class="active-event" title="${esc(e.describe)}"><span>${esc(e.label)}</span><span class="bar"><span style="width:${Math.round(e.strength * 100)}%"></span></span><span class="dim small">${e.daysLeft.toFixed(1)} days left</span></div>`).join('')
      : '<p class="dim small">No world events running.</p>';
    const html = `${ev}${m.sick > 0 ? `<p class="small warn">🦠 ${m.sick} creature${m.sick === 1 ? ' is' : 's are'} ill with plague.</p>` : ''}`;
    if (html !== this.lastEventsHtml) {
      this.lastEventsHtml = html;
      const el = document.getElementById('active-events');
      if (el) el.innerHTML = html;
    }
    this.refreshUndo();
  }

  /** Called every frame with the current tick, so the undo button shows how far it rewinds. */
  setTick(tick: number): void {
    this.tick = tick;
    this.refreshUndo();
  }

  private refreshUndo(): void {
    const top = this.undoInfo[this.undoInfo.length - 1];
    const text = top ? `↶ Undo ${top.label} (rewinds ${formatRewind(this.tick - top.tick)})` : '↶ Undo';
    if (text === this.lastUndoText) return;
    this.lastUndoText = text;
    const b = document.getElementById('undo') as HTMLButtonElement;
    b.textContent = text;
    b.disabled = !top;
  }

  onResult(m: ResultMessage): void {
    const el = document.getElementById('tool-msg')!;
    el.textContent = m.message;
    el.className = m.ok ? '' : 'warn';
    el.hidden = false;
    if (this.msgTimer) clearTimeout(this.msgTimer);
    this.msgTimer = setTimeout(() => {
      el.hidden = true;
    }, m.ok ? 6000 : 4000);
  }

  /** Show how many challenges are done on the tool-bar button. */
  setChallengeCount(done: number, total: number): void {
    const b = this.root.querySelector<HTMLButtonElement>('[data-group="challenges"]');
    if (b) b.textContent = `🏆 Challenges ${done}/${total}`;
  }

  /** The designer released a design: pick the tool that places it. */
  setDesign(design: CreatureDesign, count: number): void {
    this.design = design;
    this.designCount = count;
    this.selectToolById('designed');
  }

  /** Text of the last message (for the browser test). */
  lastMessage(): string {
    return document.getElementById('tool-msg')!.textContent ?? '';
  }

  undoLabel(): string {
    return document.getElementById('undo')!.textContent ?? '';
  }
}
