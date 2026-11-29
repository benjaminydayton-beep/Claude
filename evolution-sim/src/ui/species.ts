import type { SpeciesMessage, SpeciesSummary } from '../sim/protocol';
import { DAY_TICKS } from '../sim/core/clock';
import { T } from '../sim/traits/traits';
import { speciesColor } from '../render/colors';

export interface SpeciesPanelCallbacks {
  /** Fly the camera to a point (metres). */
  onGoTo(x: number, y: number): void;
  /** A species row was clicked. */
  onSelect(id: number): void;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function hex(n: number): string {
  return '#' + n.toString(16).padStart(6, '0');
}

function day(tick: number): string {
  return `day ${(tick / DAY_TICKS).toFixed(1)}`;
}

/**
 * Species list and event log in the side panel. Species are found automatically by clustering
 * genomes; this panel only shows what the simulation found.
 */
export class SpeciesPanel {
  private listEl: HTMLElement;
  private logEl: HTMLElement;
  private summaryEl: HTMLElement;
  private last: SpeciesMessage | null = null;
  private showExtinct = false;
  private rows = new Map<number, HTMLElement>();
  private lastLogHtml = '';
  private emptyEl: HTMLElement;

  constructor(anchor: HTMLElement, cb: SpeciesPanelCallbacks) {
    anchor.insertAdjacentHTML(
      'afterend',
      `<section id="species-section">
        <h2>Species</h2>
        <p class="dim small" id="species-summary"></p>
        <div id="species-list"></div>
        <label class="small dim"><input type="checkbox" id="show-extinct"> show extinct species</label>
        <p class="dim small">Species are not assigned: every 15 sim-seconds each species' genomes are clustered, and a group that has drifted far enough apart becomes a new species. Click one to fly to it and open its details.</p>
      </section>
      <section id="log-section">
        <h2>Event log</h2>
        <div id="event-log"></div>
      </section>`,
    );
    this.listEl = document.getElementById('species-list')!;
    this.logEl = document.getElementById('event-log')!;
    this.summaryEl = document.getElementById('species-summary')!;
    this.emptyEl = document.createElement('p');
    this.emptyEl.className = 'dim small';
    this.emptyEl.textContent = 'No living species.';
    this.listEl.after(this.emptyEl);
    const extinct = document.getElementById('show-extinct') as HTMLInputElement;
    extinct.onchange = () => {
      this.showExtinct = extinct.checked;
      if (this.last) this.update(this.last);
    };
    const go = (e: Event): void => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-x]');
      if (el) cb.onGoTo(Number(el.dataset.x), Number(el.dataset.y));
    };
    this.listEl.addEventListener('click', (e) => {
      go(e);
      const row = (e.target as HTMLElement).closest<HTMLElement>('.species-row');
      const sid = row?.querySelector<HTMLElement>('[data-sid]')?.dataset.sid;
      if (sid) cb.onSelect(Number(sid));
    });
    this.logEl.addEventListener('click', go);
  }

  /**
   * Refresh the list and the log. Rows are kept and only their contents change, and nothing is
   * rebuilt when nothing changed, so a row is never replaced between mouse-down and mouse-up
   * (which would swallow the player's click).
   */
  update(m: SpeciesMessage): void {
    this.last = m;
    const living = m.species.filter((s) => s.extinctTick === null && s.population > 0);
    const extinct = m.species.filter((s) => s.extinctTick !== null);
    this.summaryEl.textContent = `${living.length} living · ${extinct.length} extinct · ${m.species.length} ever`;
    const shown = this.showExtinct ? m.species : living;
    // keyed rows
    const seen = new Set<number>();
    let prev: Element | null = null;
    for (const sp of shown) {
      seen.add(sp.id);
      let row = this.rows.get(sp.id);
      const html = this.row(sp);
      if (!row) {
        const holder = document.createElement('div');
        holder.innerHTML = html;
        row = holder.firstElementChild as HTMLElement;
        this.rows.set(sp.id, row);
        row.dataset.html = html;
      } else if (row.dataset.html !== html) {
        const holder = document.createElement('div');
        holder.innerHTML = html;
        const fresh = holder.firstElementChild as HTMLElement;
        row.className = fresh.className;
        row.dataset.x = fresh.dataset.x;
        row.dataset.y = fresh.dataset.y;
        row.innerHTML = fresh.innerHTML;
        row.dataset.html = html;
      }
      // keep order without moving rows that are already in place
      const expected: Element | null = prev ? prev.nextElementSibling : this.listEl.firstElementChild;
      if (expected !== row) this.listEl.insertBefore(row, expected);
      prev = row;
    }
    for (const [id, row] of this.rows) {
      if (!seen.has(id)) {
        row.remove();
        this.rows.delete(id);
      }
    }
    this.emptyEl.hidden = shown.length > 0;
    const log = m.log.slice(-40).reverse();
    const logHtml = log.length
      ? log
          .map(
            (e) =>
              `<div class="log ${e.kind}" data-x="${e.x}" data-y="${e.y}" title="Click to fly there"><span class="when">${day(e.tick)}</span> ${esc(e.text)}</div>`,
          )
          .join('')
      : '<p class="dim small">Nothing notable yet. Speciation, extinction and migration will be listed here.</p>';
    if (logHtml !== this.lastLogHtml) {
      this.logEl.innerHTML = logHtml;
      this.lastLogHtml = logHtml;
    }
  }

  private row(s: SpeciesSummary): string {
    const opt = s.traitMeans[T.thermalOpt];
    const size = s.traitMeans[T.size];
    const status = s.extinctTick !== null ? `extinct ${day(s.extinctTick)}` : `${s.population} alive`;
    return `<div class="species-row ${s.extinctTick !== null ? 'extinct' : ''}" data-x="${s.x}" data-y="${s.y}">
      <span class="swatch" style="background:${hex(speciesColor(s.id))}"></span>
      <div data-sid="${s.id}"><b><i>${esc(s.name)}</i></b> <span class="dim">· ${status}</span><br>
      <span class="dim small">founded ${day(s.foundedTick)} · ${s.parentName ? `from <i>${esc(s.parentName)}</i>` : 'original lineage'} · lives mostly in ${esc(s.homeBiome.toLowerCase())}<br>
      prefers ${opt !== undefined ? opt.toFixed(1) : '—'} °C · ${size !== undefined ? size.toFixed(2) : '—'} kg</span></div>
    </div>`;
  }
}
