import type { SpeciesMessage, SpeciesSummary } from '../sim/protocol';
import { DAY_TICKS } from '../sim/core/clock';
import { T } from '../sim/traits/traits';
import { speciesColor } from '../render/colors';

export interface SpeciesPanelCallbacks {
  /** Fly the camera to a point (metres). */
  onGoTo(x: number, y: number): void;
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

  constructor(anchor: HTMLElement, cb: SpeciesPanelCallbacks) {
    anchor.insertAdjacentHTML(
      'afterend',
      `<section id="species-section">
        <h2>Species</h2>
        <p class="dim small" id="species-summary"></p>
        <div id="species-list"></div>
        <label class="small dim"><input type="checkbox" id="show-extinct"> show extinct species</label>
        <p class="dim small">Species are not assigned: every 15 sim-seconds each species' genomes are clustered, and a group that has drifted far enough apart becomes a new species. Click one to fly to it.</p>
      </section>
      <section id="log-section">
        <h2>Event log</h2>
        <div id="event-log"></div>
      </section>`,
    );
    this.listEl = document.getElementById('species-list')!;
    this.logEl = document.getElementById('event-log')!;
    this.summaryEl = document.getElementById('species-summary')!;
    const extinct = document.getElementById('show-extinct') as HTMLInputElement;
    extinct.onchange = () => {
      this.showExtinct = extinct.checked;
      if (this.last) this.update(this.last);
    };
    const go = (e: Event): void => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-x]');
      if (el) cb.onGoTo(Number(el.dataset.x), Number(el.dataset.y));
    };
    this.listEl.addEventListener('click', go);
    this.logEl.addEventListener('click', go);
  }

  update(m: SpeciesMessage): void {
    this.last = m;
    const living = m.species.filter((s) => s.extinctTick === null && s.population > 0);
    const extinct = m.species.filter((s) => s.extinctTick !== null);
    this.summaryEl.textContent = `${living.length} living · ${extinct.length} extinct · ${m.species.length} ever`;
    const rows = (this.showExtinct ? m.species : living).map((s) => this.row(s));
    this.listEl.innerHTML = rows.join('') || '<p class="dim small">No living species.</p>';
    const log = m.log.slice(-40).reverse();
    this.logEl.innerHTML = log.length
      ? log
          .map(
            (e) =>
              `<div class="log ${e.kind}" data-x="${e.x}" data-y="${e.y}" title="Click to fly there"><span class="when">${day(e.tick)}</span> ${esc(e.text)}</div>`,
          )
          .join('')
      : '<p class="dim small">Nothing notable yet. Speciation, extinction and migration will be listed here.</p>';
  }

  private row(s: SpeciesSummary): string {
    const opt = s.traitMeans[T.thermalOpt];
    const size = s.traitMeans[T.size];
    const status = s.extinctTick !== null ? `extinct ${day(s.extinctTick)}` : `${s.population} alive`;
    return `<div class="species-row ${s.extinctTick !== null ? 'extinct' : ''}" data-x="${s.x}" data-y="${s.y}">
      <span class="swatch" style="background:${hex(speciesColor(s.id))}"></span>
      <div><b><i>${esc(s.name)}</i></b> <span class="dim">· ${status}</span><br>
      <span class="dim small">founded ${day(s.foundedTick)} · ${s.parentName ? `from <i>${esc(s.parentName)}</i>` : 'original lineage'} · lives mostly in ${esc(s.homeBiome.toLowerCase())}<br>
      prefers ${opt !== undefined ? opt.toFixed(1) : '—'} °C · ${size !== undefined ? size.toFixed(2) : '—'} kg</span></div>
    </div>`;
  }
}
