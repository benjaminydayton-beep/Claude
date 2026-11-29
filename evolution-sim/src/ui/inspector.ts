import type { CreatureReport } from '../sim/protocol';
import { GENE_TRAITS } from '../sim/traits/traits';

export interface InspectorCallbacks {
  onClose(): void;
  onSelect(id: number): void;
  onFollow(on: boolean): void;
}

const fmt = (n: number, d = 1): string => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function bar(frac: number, cls = ''): string {
  return `<span class="bar ${cls}"><span style="width:${Math.max(0, Math.min(1, frac)) * 100}%"></span></span>`;
}

/**
 * The creature inspector: everything about one creature, in plain words. Genome, traits with
 * their energy cost, where its energy goes each second, what it is trying to do and why.
 */
export class Inspector {
  private el: HTMLElement;
  private following = false;
  private genesOpen = false;

  constructor(root: HTMLElement, cb: InspectorCallbacks) {
    root.insertAdjacentHTML('beforeend', `<aside id="inspector" hidden></aside>`);
    this.el = root.querySelector('#inspector')!;
    this.el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('.close')) cb.onClose();
      const link = t.closest<HTMLElement>('[data-id]');
      if (link) cb.onSelect(Number(link.dataset.id));
      if (t.closest('.follow')) {
        this.following = !this.following;
        cb.onFollow(this.following);
        this.el.querySelector('.follow')?.classList.toggle('on', this.following);
      }
    });
    this.el.addEventListener('toggle', (e) => {
      if ((e.target as HTMLElement).classList.contains('genes')) this.genesOpen = (e.target as HTMLDetailsElement).open;
    }, true);
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  hide(): void {
    this.el.hidden = true;
    this.following = false;
  }

  showDead(id: number): void {
    this.el.hidden = false;
    this.el.innerHTML = `<header><b>Creature #${id}</b><button class="btn tiny close" title="Close">✕</button></header>
      <p class="dim">This creature has died. Click another creature to inspect it.</p>`;
  }

  show(r: CreatureReport): void {
    const scroll = this.el.scrollTop;
    this.el.hidden = false;
    const maxScore = Math.max(0.01, ...r.scores.map((s) => s.score));
    const budget = r.traits.filter((t) => t.upkeep > 0.0005).map((t) => ({ label: t.label, v: t.upkeep }));
    budget.push({ label: 'Moving', v: r.movementCost });
    if (r.stressCost > 0) budget.push({ label: r.feltTemperature > r.comfortHigh ? 'Overheating' : 'Keeping warm', v: r.stressCost });
    const total = budget.reduce((a, b) => a + b.v, 0);
    const parents = r.parents[0]
      ? `child of <a data-id="${r.parents[0]}">#${r.parents[0]}</a> &amp; <a data-id="${r.parents[1]}">#${r.parents[1]}</a>`
      : 'a founder';
    this.el.innerHTML = `
      <header><b>Creature #${r.id}</b>
        <span class="spacer"></span>
        <button class="btn tiny follow ${this.following ? 'on' : ''}" title="Keep the camera on this creature">Follow</button>
        <button class="btn tiny close" title="Close">✕</button></header>
      <p class="small">Species <b><i>${esc(r.speciesName)}</i></b><br>Generation ${r.generation} · ${parents} · ${r.children} young<br>
        Age ${fmt(r.ageDays)} of ${fmt(r.lifespanDays)} days · ${r.grownUp ? 'adult' : 'juvenile'} · in ${esc(r.biome)} at ${fmt(r.temperature)} °C</p>
      <h3>Doing now: ${esc(r.action)}</h3>
      <div class="scores">${r.scores
        .map((s) => `<div class="row-bar"><span>${esc(s.label)}</span>${bar(s.score / maxScore, s.label === r.action ? 'hi' : '')}<span class="num">${fmt(s.score, 2)}</span></div>`)
        .join('')}</div>
      <p class="dim small">Each option is scored as gene-set drive × how strong the need is × whether it is possible. The highest score wins.</p>
      <h3>Condition</h3>
      <div class="row-bar"><span>Energy reserve</span>${bar(r.energy / r.maxEnergy, 'energy')}<span class="num">${fmt(r.energy, 0)}/${fmt(r.maxEnergy, 0)}</span></div>
      <div class="row-bar"><span>Body</span>${bar(r.bodyMass / r.adultMass, 'body')}<span class="num">${fmt(r.bodyMass, 2)}/${fmt(r.adultMass, 2)} kg</span></div>
      <div class="row-bar"><span>Water</span>${bar(r.hydration, 'water')}<span class="num">${fmt(r.hydration * 100, 0)}%</span></div>
      <div class="row-bar"><span>Health</span>${bar(r.health, 'health')}<span class="num">${fmt(r.health * 100, 0)}%</span></div>
      ${r.illSeconds > 0 ? `<p class="small warn">🦠 Ill with plague: losing health for another ${fmt(r.illSeconds, 0)} s, and catching it spreads to anyone close by.</p>` : r.immuneDays > 0 ? `<p class="small dim">Survived the plague: immune for ${fmt(r.immuneDays, 1)} more days.</p>` : ''}
      <p class="small">Digests ${fmt(r.effPlant * 100, 0)}% of plant energy and ${fmt(r.effMeat * 100, 0)}% of meat energy ·
        ${fmt(r.hidden * 100, 0)}% hidden here (colour + cover)${r.fear > 0.05 ? ` · <b class="warn">fear ${fmt(r.fear * 100, 0)}%</b>` : ''}</p>
      <p class="small ${r.stress > 0 ? 'warn' : ''}">Feels ${fmt(r.feltTemperature)} °C (air ${fmt(r.temperature)} °C plus its own warmth) · comfortable ${fmt(r.comfortLow)} to ${fmt(r.comfortHigh)} °C${
        r.stress > 0 ? ` · <b>${fmt(r.stress)} °C ${r.feltTemperature > r.comfortHigh ? 'too hot' : 'too cold'}</b>, costing energy${r.stress > 10 ? ' and health' : ''}` : ' · comfortable'
      }</p>
      ${r.matingCooldownDays > 0 ? `<p class="dim small">Can breed again in ${fmt(r.matingCooldownDays, 2)} days.</p>` : ''}
      <h3>Energy spent per second: ${fmt(total, 2)} eu</h3>
      <div class="budget">${budget
        .sort((a, b) => b.v - a.v)
        .map((b) => `<div class="row-bar"><span>${esc(b.label)}</span>${bar(b.v / Math.max(0.001, total), 'cost')}<span class="num">${fmt(b.v, 3)}</span></div>`)
        .join('')}</div>
      <h3>Traits</h3>
      <table class="traits">${r.traits
        .map(
          (t) =>
            `<tr title="${esc(t.tradeoff)}"><td>${esc(t.label)}</td><td class="num">${fmt(t.value, t.digits)} ${esc(t.unit)}</td><td>${bar((t.value - t.min) / (t.max - t.min), 'trait')}</td></tr>`,
        )
        .join('')}</table>
      <p class="dim small">Hover a trait to read its trade-off. Bars show where the value sits between the lowest and highest possible.</p>
      <details class="genes" ${this.genesOpen ? 'open' : ''}><summary>Genome (${r.genes.length} genes × 2 copies)</summary>
        <table class="genome">${r.genes
          .map((g, i) => {
            const feeds = GENE_TRAITS[i];
            return `<tr title="${feeds.length ? 'Affects: ' + esc(feeds.join(', ')) : 'Neutral marker: affects nothing, drifts over time'}"><td>${esc(g.name)}${feeds.length > 1 ? ' <span class="pleio">×' + feeds.length + '</span>' : ''}</td><td class="num">${g.a >= 0 ? '+' : ''}${fmt(g.a, 2)}</td><td class="num">${g.b >= 0 ? '+' : ''}${fmt(g.b, 2)}</td></tr>`;
          })
          .join('')}</table>
        <p class="dim small">Two copies of each gene: one from each parent. ×2 marks a gene that affects two traits. Hover for details.</p>
      </details>`;
    this.el.scrollTop = scroll;
  }
}
