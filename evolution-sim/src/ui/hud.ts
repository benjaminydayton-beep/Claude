import { BIOMES, CORE_BIOMES } from '../sim/world/biomes';
import { TRAITS } from '../sim/traits/traits';
import { DEATH_LABELS } from '../sim/creatures/store';
import { SPEEDS, type FrameMessage, type FieldsMessage } from '../sim/protocol';
import { OVERLAYS, type OverlayMode } from '../render/colors';

export interface HudCallbacks {
  onSpeed(multiplier: number, paused: boolean): void;
  onNewWorld(seedText: string): void;
  /** Save the game to a file / load a game from a file. */
  onSave(): void;
  onLoad(file: File): void;
  /** Open the tutorial. */
  onHelp(): void;
  onOverlay(mode: OverlayMode): void;
  onVisitBiome(biomeId: number): void;
  onFindCreature(): void;
  onCreatureColors(mode: 'genes' | 'species'): void;
  onToggleAnalysis(): void;
}

export interface HoverInfo {
  biome: number;
  temp: number;
  moisture: number;
  plant: number;
  capacity: number;
  soil: number;
  elevation: number;
  x: number;
  z: number;
}

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document): T => {
  const el = root.querySelector(sel);
  if (!el) throw new Error(`missing element ${sel}`);
  return el as T;
};

function hex(n: number): string {
  return '#' + n.toString(16).padStart(6, '0');
}

function fmt(n: number, digits = 0): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

/** All DOM user interface for milestone (a): time controls, world panel, overlays, hover info. */
export class Hud {
  private cb: HudCallbacks;
  private multiplier = 1;
  private paused = false;
  private lastText = 0;
  private biomeRows = new Map<number, HTMLElement>();
  private chart: HTMLCanvasElement;
  private popChart: HTMLCanvasElement;
  private traitRows: HTMLElement[] = [];

  constructor(root: HTMLElement, cb: HudCallbacks) {
    this.cb = cb;
    root.insertAdjacentHTML(
      'beforeend',
      `
      <header id="topbar">
        <div class="brand">Evolution Simulator</div>
        <button id="play" class="btn" title="Pause / play (space)">⏸</button>
        <div id="speeds" class="seg"></div>
        <div id="speed-actual" class="dim"></div>
        <div id="date"></div>
        <div id="fps" class="dim"></div>
        <button id="analysis-toggle" class="btn" title="Family tree, population history, trait charts, events (A)">📊 Analysis</button>
        <button id="help" class="btn" title="A short guided tour of the game">❓ Tour</button>
        <button id="panel-toggle" class="btn" title="Show / hide the side panel">☰</button>
      </header>
      <aside id="panel">
        <section>
          <h2>World</h2>
          <div class="row">
            <label for="seed">Seed</label>
            <input id="seed" type="text" spellcheck="false" autocomplete="off" />
            <button id="new-world" class="btn">New world</button>
          </div>
          <p class="dim small">The same seed always makes the same world and the same history.</p>
          <div class="row small">
            <button id="save-game" class="btn" title="Download the whole world (every creature, species history, your actions and bookmarks) as a .evo file">💾 Save</button>
            <button id="load-game" class="btn" title="Open a .evo file you saved earlier">📂 Load</button>
            <input type="file" id="load-file" accept=".evo,application/gzip" hidden />
          </div>
          <p class="dim small">Saving downloads a <b>.evo</b> file (about 1 MB). Loading it later continues exactly where you left off. The undo history is not saved.</p>
        </section>
        <section id="life-section">
          <h2>Life</h2>
          <div class="kv"><span>Creatures alive</span><b id="pop-count"></b></div>
          <button id="find-creature" class="btn wide">🔍 Find a creature</button>
          <div class="kv"><span>Born so far</span><b id="pop-births"></b></div>
          <div class="kv"><span>Died so far</span><b id="pop-deaths"></b></div>
          <p class="dim small" id="pop-death-detail"></p>
          <div class="kv"><span>Newest generation</span><b id="pop-gen"></b></div>
          <div class="kv"><span>Species alive</span><b id="pop-species"></b></div>
          <div class="kv" title="Animals whose diet gene makes them mostly meat-eaters (diet above 0.5)"><span>Mostly meat-eaters</span><b id="pop-meat"></b></div>
          <div class="kv"><span>Attacks / kills so far</span><b id="pop-kills"></b></div>
          <div class="kv"><span>Carcasses on the ground</span><b id="pop-corpses"></b></div>
          <div class="kv" title="Young that failed because their parents were too genetically different"><span>Failed hybrid young</span><b id="pop-inviable"></b></div>
          <canvas id="pop-chart" width="300" height="70"></canvas>
          <p class="dim small"><span class="key blue"></span> creatures alive over time. Click any creature in the world to inspect it.</p>
        </section>
        <section>
          <h2>Population averages</h2>
          <table id="traitavg"><thead><tr><th>Trait</th><th title="Average of the founding population">Start</th><th title="Average of everyone alive now">Now</th><th title="How much individuals differ (standard deviation)">Spread</th></tr></thead><tbody></tbody></table>
          <p class="dim small">Changes here come only from mutation, inheritance and who survives to breed. Nothing pushes them directly.</p>
        </section>
        <section>
          <h2>Map view</h2>
          <div id="overlays" class="seg wrap"></div>
          <p id="legend" class="dim small"></p>
          <div class="row small"><span class="dim">Creature colours:</span>
            <div id="creature-colors" class="seg"><button class="btn on" data-mode="genes">Their genes</button><button class="btn" data-mode="species">By species</button></div></div>
        </section>
        <section>
          <h2>Biomes <span class="dim small">(click ◎ to fly there)</span></h2>
          <table id="biomes"><thead><tr><th></th><th>Biome</th><th title="Share of the map">Area</th><th title="Average temperature now">Temp</th><th title="Plant food compared with a normal year for this biome (can go above 100% in wet years)">Food</th><th></th></tr></thead><tbody></tbody></table>
        </section>
        <section>
          <h2>Climate &amp; plants</h2>
          <div class="kv"><span>Global temperature drift</span><b id="temp-shift"></b></div>
          <div class="kv"><span>Global rainfall drift</span><b id="rain-shift"></b></div>
          <div class="kv"><span>Plant energy in the world</span><b id="plant-total"></b></div>
          <canvas id="chart" width="300" height="80"></canvas>
          <p class="dim small"><span class="key green"></span> plant energy &nbsp; <span class="key orange"></span> temperature drift</p>
          <div class="kv"><span>Energy ledger</span><b id="ledger"></b></div>
          <p class="dim small" id="ledger-detail"></p>
        </section>
      </aside>
      <div id="tooltip" hidden></div>
      <div id="hint">Drag to rotate · right-drag or arrow keys to pan · scroll to zoom · hover the ground for details</div>
      <div id="error" hidden></div>
    `,
    );

    // speed buttons
    const speeds = $('#speeds');
    for (const s of SPEEDS) {
      const b = document.createElement('button');
      b.className = 'btn';
      b.textContent = `${s}x`;
      b.dataset.speed = String(s);
      b.onclick = () => {
        this.multiplier = s;
        this.paused = false;
        this.sendSpeed();
      };
      speeds.appendChild(b);
    }
    $('#play').onclick = () => {
      this.paused = !this.paused;
      this.sendSpeed();
    };
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        this.paused = !this.paused;
        this.sendSpeed();
      }
    });
    $('#panel-toggle').onclick = () => $('#panel').classList.toggle('collapsed');
    // on a phone, start with the panel closed so the world is visible
    if (window.innerWidth < 720) $('#panel').classList.add('collapsed');

    // overlays
    const overlays = $('#overlays');
    for (const o of OVERLAYS) {
      const b = document.createElement('button');
      b.className = 'btn';
      b.textContent = o.label;
      b.dataset.mode = o.mode;
      b.onclick = () => this.selectOverlay(o.mode);
      overlays.appendChild(b);
    }
    this.selectOverlay('natural', false);

    // seed + new world
    const seed = $<HTMLInputElement>('#seed');
    $('#new-world').onclick = () => cb.onNewWorld(seed.value);
    $('#save-game').onclick = () => cb.onSave();
    const file = $('#load-file') as HTMLInputElement;
    $('#load-game').onclick = () => file.click();
    file.onchange = () => {
      const f = file.files?.[0];
      if (f) cb.onLoad(f);
      file.value = '';
    };
    $('#help').onclick = () => cb.onHelp();
    seed.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') cb.onNewWorld(seed.value);
    });

    // biome table
    const tbody = $('#biomes tbody');
    for (const b of BIOMES) {
      const tr = document.createElement('tr');
      tr.title = b.blurb;
      tr.innerHTML = `<td><span class="swatch" style="background:${hex(b.color)}"></span></td><td>${b.name}${
        CORE_BIOMES.includes(b.id) ? '' : ' <span class="dim small">' + (b.barrier ? '(barrier)' : '') + '</span>'
      }</td><td class="num area"></td><td class="num temp"></td><td class="num food"></td><td><button class="btn tiny visit" title="Fly to ${b.name}">◎</button></td>`;
      $<HTMLButtonElement>('.visit', tr).onclick = () => cb.onVisitBiome(b.id);
      tbody.appendChild(tr);
      this.biomeRows.set(b.id, tr);
    }
    $('#find-creature').onclick = () => cb.onFindCreature();
    $('#analysis-toggle').onclick = () => cb.onToggleAnalysis();
    window.addEventListener('keydown', (e) => {
      if ((e.key === 'a' || e.key === 'A') && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) cb.onToggleAnalysis();
    });
    for (const b of document.querySelectorAll<HTMLButtonElement>('#creature-colors .btn')) {
      b.onclick = () => {
        for (const o of document.querySelectorAll('#creature-colors .btn')) o.classList.toggle('on', o === b);
        cb.onCreatureColors(b.dataset.mode as 'genes' | 'species');
      };
    }
    this.chart = $<HTMLCanvasElement>('#chart');
    this.popChart = $<HTMLCanvasElement>('#pop-chart');
    const avg = $('#traitavg tbody');
    for (const t of TRAITS) {
      const tr = document.createElement('tr');
      tr.title = t.tradeoff;
      tr.innerHTML = `<td>${t.label}</td><td class="num start"></td><td class="num now"></td><td class="num sd"></td>`;
      avg.appendChild(tr);
      this.traitRows.push(tr);
    }
    this.sendSpeed(false);
  }

  setSeed(text: string): void {
    $<HTMLInputElement>('#seed').value = text;
  }

  selectOverlay(mode: OverlayMode, notify = true): void {
    for (const b of document.querySelectorAll<HTMLButtonElement>('#overlays .btn')) b.classList.toggle('on', b.dataset.mode === mode);
    $('#legend').textContent = OVERLAYS.find((o) => o.mode === mode)!.legend;
    if (notify) this.cb.onOverlay(mode);
  }

  setSpeed(multiplier: number, paused: boolean): void {
    this.multiplier = multiplier;
    this.paused = paused;
    this.sendSpeed();
  }

  private sendSpeed(notify = true): void {
    for (const b of document.querySelectorAll<HTMLButtonElement>('#speeds .btn')) b.classList.toggle('on', Number(b.dataset.speed) === this.multiplier);
    $('#play').textContent = this.paused ? '▶' : '⏸';
    $('#play').classList.toggle('on', this.paused);
    if (notify) this.cb.onSpeed(this.multiplier, this.paused);
  }

  onFrame(m: FrameMessage, fps: number): void {
    const now = performance.now();
    if (now - this.lastText < 200) return;
    this.lastText = now;
    const c = m.calendar;
    const hh = Math.floor(c.timeOfDay * 24);
    const mm = Math.floor((c.timeOfDay * 24 - hh) * 60);
    $('#date').textContent = `Year ${c.year} · ${c.season} · day ${c.dayOfYear} · ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    const actual = $('#speed-actual');
    if (m.paused) actual.textContent = 'paused';
    else if (m.achievedSpeed < m.requestedSpeed * 0.9) actual.textContent = `running ${fmt(m.achievedSpeed, 1)}x (can't keep up with ${m.requestedSpeed}x)`;
    else actual.textContent = `running ${fmt(m.achievedSpeed, 1)}x`;
    $('#fps').textContent = `${fmt(fps)} fps`;
    $('#temp-shift').textContent = `${m.tempShift >= 0 ? '+' : ''}${fmt(m.tempShift, 2)} °C`;
    $('#rain-shift').textContent = `${m.rainShift >= 0 ? '+' : ''}${fmt(m.rainShift * 100, 1)} %`;
    $('#plant-total').textContent = `${fmt(m.totalPlant)} eu`;
    const balanced = Math.abs(m.ledgerError) < 1e-6 * Math.max(1, m.ledger.initial);
    $('#ledger').textContent = balanced ? 'balanced ✓' : 'MISMATCH ✗';
    $('#ledger').className = balanced ? 'good' : 'bad';
    const L = m.ledger;
    $('#ledger-detail').textContent =
      `Start ${fmt(L.initial)} + sunlight ${fmt(L.sunlightIn)} + added ${fmt(L.playerAdded)} − plant die-back ${fmt(L.plantDieoff)} ` +
      `− undigested food ${fmt(L.digestionLoss)} − burned by creatures ${fmt(L.metabolism)} − failed young ${fmt(L.deathLoss)} − rotted ${fmt(L.decay)} ` +
      `= ${fmt(L.initial + L.sunlightIn + L.playerAdded - L.plantDieoff - L.digestionLoss - L.metabolism - L.deathLoss - L.decay - L.playerRemoved)} eu in plants, creatures and carcasses. Unaccounted: ${m.ledgerError.toExponential(1)} eu.`;
    this.drawChart(m.history);
    const p = m.population;
    $('#pop-count').textContent = fmt(p.count);
    $('#pop-births').textContent = fmt(p.births);
    const totalDeaths = p.deaths.reduce((a, b) => a + b, 0);
    $('#pop-deaths').textContent = fmt(totalDeaths);
    $('#pop-death-detail').textContent = totalDeaths ? p.deaths.map((d, i) => `${fmt(d)} ${DEATH_LABELS[i]}`).join(' · ') : '';
    $('#pop-gen').textContent = fmt(p.maxGeneration);
    $('#pop-species').textContent = fmt(p.species);
    $('#pop-inviable').textContent = fmt(p.inviable);
    $('#pop-meat').textContent = fmt(p.meatEaters);
    $('#pop-kills').textContent = `${fmt(p.attacks)} / ${fmt(p.kills)}`;
    $('#pop-corpses').textContent = fmt(p.corpses);
    TRAITS.forEach((t, i) => {
      const tr = this.traitRows[i];
      const now = p.traitMean[i];
      const start = p.founderMean[i];
      $('.start', tr).textContent = start !== undefined ? fmt(start, t.digits) : '—';
      $('.now', tr).textContent = p.count > 0 && now !== undefined ? fmt(now, t.digits) : '—';
      $('.sd', tr).textContent = p.count > 0 && p.traitSd[i] !== undefined ? `±${fmt(p.traitSd[i], t.digits)}` : '';
      const change = start ? (now - start) / Math.max(1e-9, t.max - t.min) : 0;
      tr.classList.toggle('up', p.count > 0 && change > 0.03);
      tr.classList.toggle('down', p.count > 0 && change < -0.03);
    });
    this.drawPopChart(m.history);
  }

  private drawPopChart(h: Float32Array): void {
    const cv = this.popChart;
    const g = cv.getContext('2d');
    if (!g) return;
    const W = cv.width;
    const H = cv.height;
    g.clearRect(0, 0, W, H);
    const n = h.length / 4;
    if (n < 2) return;
    let max = 1;
    for (let i = 0; i < n; i++) max = Math.max(max, h[i * 4 + 3]);
    const t0 = h[0];
    const t1 = h[(n - 1) * 4];
    g.strokeStyle = '#6bb6ff';
    g.lineWidth = 1.5;
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const x = ((h[i * 4] - t0) / Math.max(1, t1 - t0)) * (W - 4) + 2;
      const y = H - 4 - (h[i * 4 + 3] / max) * (H - 14);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.fillStyle = '#9aa8b6';
    g.font = '10px system-ui';
    g.fillText(`max ${fmt(max)}`, 4, 10);
  }

  onFields(f: FieldsMessage): void {
    const n = BIOMES.length;
    const cells = new Float64Array(n);
    const temp = new Float64Array(n);
    const plant = new Float64Array(n);
    const cap = new Float64Array(n);
    for (let c = 0; c < f.biome.length; c++) {
      const b = f.biome[c];
      cells[b]++;
      temp[b] += f.seasonTemp[c];
      plant[b] += f.plant[c];
      cap[b] += BIOMES[b].capacity;
    }
    for (const b of BIOMES) {
      const tr = this.biomeRows.get(b.id)!;
      const k = cells[b.id];
      $('.area', tr).textContent = k ? `${fmt((100 * k) / f.biome.length, 1)}%` : '—';
      $('.temp', tr).textContent = k ? `${fmt(temp[b.id] / k)}°` : '—';
      $('.food', tr).textContent = k && cap[b.id] > 0 ? `${fmt((100 * plant[b.id]) / cap[b.id])}%` : '—';
      tr.classList.toggle('absent', k === 0);
    }
  }

  private drawChart(h: Float32Array): void {
    const cv = this.chart;
    const g = cv.getContext('2d');
    if (!g) return;
    const W = cv.width;
    const H = cv.height;
    g.clearRect(0, 0, W, H);
    const n = h.length / 4;
    if (n < 2) return;
    const t0 = h[0];
    const t1 = h[(n - 1) * 4];
    let pMin = Infinity;
    let pMax = -Infinity;
    for (let i = 0; i < n; i++) {
      pMin = Math.min(pMin, h[i * 4 + 1]);
      pMax = Math.max(pMax, h[i * 4 + 1]);
    }
    const pad = (pMax - pMin) * 0.1 + 1;
    const line = (idx: number, lo: number, hi: number, color: string): void => {
      g.strokeStyle = color;
      g.lineWidth = 1.5;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const x = ((h[i * 4] - t0) / Math.max(1, t1 - t0)) * (W - 4) + 2;
        const y = H - 4 - ((h[i * 4 + idx] - lo) / (hi - lo)) * (H - 8);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    };
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.beginPath();
    g.moveTo(0, H / 2);
    g.lineTo(W, H / 2);
    g.stroke();
    line(1, pMin - pad, pMax + pad, '#7fd36b');
    line(2, -4, 4, '#f0a04b');
  }

  setHover(info: HoverInfo | null, clientX: number, clientY: number): void {
    const tip = $('#tooltip');
    if (!info) {
      tip.hidden = true;
      return;
    }
    const b = BIOMES[info.biome];
    const cap = b.capacity;
    tip.hidden = false;
    tip.innerHTML =
      `<b>${b.name}</b><br><span class="dim">${b.blurb}</span><br>` +
      `Temperature <b>${fmt(info.temp, 1)} °C</b> · moisture <b>${fmt(info.moisture * 100)}%</b><br>` +
      `Plant food <b>${fmt(info.plant, 1)}</b> / ${fmt(info.capacity, 1)} eu now` +
      (cap > 0 ? ` <span class="dim">(biome best ${cap})</span>` : '') +
      `<br>Soil fertility <b>${fmt(info.soil * 100)}%</b> <span class="dim">(rotting carcasses enrich it)</span>` +
      `<br>Cover <b>${fmt(b.cover * 100)}%</b> <span class="dim">(hides animals from predators)</span>` +
      `<br>Elevation <b>${fmt(info.elevation * 100)}</b> · movement cost ×${b.moveCost}` +
      `<br><span class="dim">x ${fmt(info.x)} m, y ${fmt(info.z)} m</span>`;
    const pad = 16;
    const w = tip.offsetWidth;
    const hgt = tip.offsetHeight;
    tip.style.left = `${Math.min(window.innerWidth - w - 8, clientX + pad)}px`;
    tip.style.top = `${Math.min(window.innerHeight - hgt - 8, clientY + pad)}px`;
  }

  showError(msg: string): void {
    const el = $('#error');
    el.hidden = false;
    el.textContent = `Something went wrong: ${msg}`;
  }
}
