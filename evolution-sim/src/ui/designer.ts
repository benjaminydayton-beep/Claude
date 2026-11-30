import * as THREE from 'three';
import { CreatureBodies } from '../render/bodies';
import { TerrainMesh } from '../render/terrain';
import { RENDER_STRIDE, RB } from '../sim/protocol';
import { hslToPacked } from '../sim/Simulation';
import { TRAITS, T } from '../sim/traits/traits';
import type { CreatureDesign } from '../sim/tools/commands';

/**
 * Creature designer: choose trait values with sliders, see the body change live, then release a group
 * on the map as a new species. Raising a "strong" trait above its starting value spends points from a
 * budget (the sandbox switch removes the limit). In the world every trait still costs energy as
 * usual, so a design that looks strong on paper can still starve.
 */

/** Traits on the designer, in groups. `w` = points per 1 % of the trait's range above its starting
 *  value (0 = free: a choice of niche, not a strength). */
const GROUPS: { title: string; traits: { key: string; w: number }[] }[] = [
  { title: 'Body', traits: [{ key: 'size', w: 0.7 }, { key: 'speed', w: 1 }, { key: 'defense', w: 1 }, { key: 'insulation', w: 0.5 }, { key: 'swimming', w: 0.5 }] },
  { title: 'Food and hunting', traits: [{ key: 'diet', w: 0 }, { key: 'aggression', w: 0.4 }, { key: 'sensory', w: 0.8 }] },
  { title: 'Life and breeding', traits: [{ key: 'lifespan', w: 1 }, { key: 'litter', w: 1 }, { key: 'investment', w: 0.8 }, { key: 'metabolism', w: 0.5 }] },
  { title: 'Climate', traits: [{ key: 'thermalOpt', w: 0 }, { key: 'thermalBreadth', w: 0.8 }] },
  { title: 'Behaviour', traits: [{ key: 'sociality', w: 0 }, { key: 'choosiness', w: 0 }] },
  { title: 'Colour', traits: [{ key: 'hue', w: 0 }, { key: 'saturation', w: 0 }, { key: 'lightness', w: 0 }] },
];
export const DESIGN_BUDGET = 60;

const PRESETS: { name: string; label: string; traits: Record<string, number> }[] = [
  { name: 'Herbivora placida', label: 'Grazer', traits: {} },
  { name: 'Venator rapidus', label: 'Hunter', traits: { diet: 0.85, aggression: 0.55, size: 1.4, speed: 1.3, sensory: 10, hue: 15, saturation: 0.45, lightness: 0.32 } },
  { name: 'Lanatus frigidus', label: 'Cold-lover', traits: { thermalOpt: 2, insulation: 0.7, size: 1.8, hue: 210, saturation: 0.1, lightness: 0.8, speed: 0.9 } },
  { name: 'Natator aquaticus', label: 'Swimmer', traits: { swimming: 0.85, hue: 190, saturation: 0.4, lightness: 0.4, speed: 1.1 } },
  { name: 'Spinosus armatus', label: 'Armoured', traits: { defense: 0.6, speed: 0.8, hue: 70, saturation: 0.3, lightness: 0.35 } },
];

const STORE_KEY = 'evo-last-design';
const ALL = GROUPS.flatMap((g) => g.traits);

export interface DesignerCallbacks {
  /** The player pressed "Release on the map". */
  onRelease(design: CreatureDesign, count: number): void;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class Designer {
  private root: HTMLElement;
  private values: Record<string, number> = {};
  private name = PRESETS[0].name;
  private count = 20;
  sandbox = false;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1.6, 0.1, 100);
  private bodies = new CreatureBodies(4);
  private buf = new Float32Array(RENDER_STRIDE);
  private clock = new THREE.Timer();
  private raf = 0;

  constructor(parent: HTMLElement, private cb: DesignerCallbacks) {
    this.reset();
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { name?: string; traits?: Record<string, number>; count?: number; sandbox?: boolean } | null;
      if (saved?.traits) {
        for (const { key } of ALL) if (Number.isFinite(saved.traits[key])) this.values[key] = saved.traits[key];
        if (saved.name) this.name = saved.name;
        if (saved.count) this.count = saved.count;
        this.sandbox = !!saved.sandbox;
      }
    } catch {
      // no saved design (private window or blocked storage): start from the default
    }
    parent.insertAdjacentHTML(
      'beforeend',
      `<div id="designer" hidden role="dialog" aria-label="Creature designer">
        <header><b>🧬 Creature designer</b><span class="spacer"></span><button class="btn tiny" id="designer-close" title="Close">✕</button></header>
        <div class="designer-body">
          <div class="designer-left">
            <canvas id="designer-preview" width="320" height="200"></canvas>
            <label class="small">Species name <input id="design-name" type="text" maxlength="40" spellcheck="false" autocomplete="off"></label>
            <div class="seg wrap" id="design-presets">${PRESETS.map((p, i) => `<button class="btn tiny" data-preset="${i}">${esc(p.label)}</button>`).join('')}</div>
            <div class="budget"><div class="row"><span>Points used</span><b id="design-points"></b></div><span class="bar"><span id="design-points-bar"></span></span></div>
            <label class="small"><input type="checkbox" id="design-sandbox"> Sandbox: no point limit</label>
            <label class="small">How many to release <input type="range" id="design-count" min="5" max="60" step="1"> <b id="design-count-v"></b></label>
            <button class="btn on wide" id="design-release">Release on the map</button>
            <p class="dim small">Raising strong traits (size, speed, armour, senses, lifespan, litter…) costs points. Diet, preferred temperature, colour and behaviour are free choices. In the world every trait also costs energy, so even a well-planned design has to earn its living. Once released, they evolve like everything else.</p>
          </div>
          <div class="designer-right" id="design-sliders"></div>
        </div>
      </div>`,
    );
    this.root = document.getElementById('designer')!;
    const sliders = document.getElementById('design-sliders')!;
    sliders.innerHTML = GROUPS.map(
      (g) => `<section><h3>${esc(g.title)}</h3>${g.traits
        .map(({ key, w }) => {
          const d = TRAITS[T[key]];
          const step = (d.max - d.min) / 200;
          return `<label class="design-trait" title="${esc(d.tradeoff)}"><span>${esc(d.label)}${w ? '' : ' <span class="free">free</span>'}</span><input type="range" data-trait="${key}" min="${d.min}" max="${d.max}" step="${step}"><b data-value="${key}"></b></label>`;
        })
        .join('')}</section>`,
    ).join('');
    document.getElementById('designer-close')!.onclick = () => this.close();
    this.root.addEventListener('input', (e) => this.onInput(e));
    this.root.addEventListener('click', (e) => {
      const p = (e.target as HTMLElement).closest<HTMLElement>('[data-preset]');
      if (p) {
        const preset = PRESETS[Number(p.dataset.preset)];
        this.reset();
        Object.assign(this.values, preset.traits);
        this.name = preset.name;
        this.refresh(true);
      }
    });
    document.getElementById('design-release')!.onclick = () => {
      if (!this.sandbox && this.points() > DESIGN_BUDGET) return;
      this.save();
      const name = this.name.trim() || PRESETS[0].name;
      this.cb.onRelease({ name, traits: { ...this.values } }, this.count);
      this.close();
    };
    // preview scene: a creature on a small patch of grass
    this.scene.background = new THREE.Color(0x9fcbe6);
    const sun = new THREE.DirectionalLight(0xfff1dd, 2.4);
    sun.position.set(6, 10, 8);
    this.scene.add(sun, new THREE.HemisphereLight(0xcfe6ff, 0x5a4a35, 1.1));
    const ground = new THREE.Mesh(new THREE.CircleGeometry(6, 7).rotateX(-Math.PI / 2).translate(8, 0.02, 8), new THREE.MeshStandardMaterial({ color: 0xa9b65a, flatShading: true }));
    this.scene.add(ground);
    this.bodies.setTerrain(new TerrainMesh(8, 2, new Float32Array(64).fill(0.0005)));
    this.scene.add(this.bodies.group);
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  show(): void {
    this.root.hidden = false;
    if (!this.renderer) {
      const canvas = document.getElementById('designer-preview') as HTMLCanvasElement;
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.setSize(320, 200, false);
    }
    this.refresh(true);
    const loop = (): void => {
      this.raf = requestAnimationFrame(loop);
      this.clock.update();
      const t = this.clock.getElapsed();
      const size = this.values.size ?? 1;
      const dist = 4.2 + 1.6 * Math.cbrt(size);
      this.camera.position.set(8 + Math.cos(t * 0.4) * dist, 1.6 + 0.6 * Math.cbrt(size), 8 + Math.sin(t * 0.4) * dist);
      this.camera.lookAt(8, 0.45 * Math.cbrt(size), 8);
      this.bodies.frame(t, this.camera);
      this.renderer!.render(this.scene, this.camera);
    };
    cancelAnimationFrame(this.raf);
    loop();
  }

  close(): void {
    this.root.hidden = true;
    cancelAnimationFrame(this.raf);
  }

  /** Points spent: only raising a costly trait above its starting value costs. */
  points(): number {
    let p = 0;
    for (const { key, w } of ALL) {
      if (!w) continue;
      const d = TRAITS[T[key]];
      p += w * 100 * Math.max(0, (this.values[key] - d.founder) / (d.max - d.min));
    }
    return p;
  }

  private reset(): void {
    for (const { key } of ALL) this.values[key] = TRAITS[T[key]].founder;
  }

  private onInput(e: Event): void {
    const t = e.target as HTMLInputElement;
    if (t.dataset.trait) this.values[t.dataset.trait] = Number(t.value);
    else if (t.id === 'design-name') this.name = t.value;
    else if (t.id === 'design-sandbox') this.sandbox = t.checked;
    else if (t.id === 'design-count') this.count = Number(t.value);
    this.refresh(false);
  }

  /** Update the readouts and the preview (and the inputs too when `inputs`). */
  private refresh(inputs: boolean): void {
    for (const { key } of ALL) {
      const d = TRAITS[T[key]];
      const v = this.values[key];
      if (inputs) (this.root.querySelector(`[data-trait="${key}"]`) as HTMLInputElement).value = String(v);
      this.root.querySelector(`[data-value="${key}"]`)!.textContent = `${v.toFixed(d.digits)}${d.unit && d.unit.length <= 4 ? ' ' + d.unit : ''}`;
    }
    if (inputs) {
      (document.getElementById('design-name') as HTMLInputElement).value = this.name;
      (document.getElementById('design-sandbox') as HTMLInputElement).checked = this.sandbox;
      (document.getElementById('design-count') as HTMLInputElement).value = String(this.count);
    }
    document.getElementById('design-count-v')!.textContent = String(this.count);
    const p = this.points();
    const over = !this.sandbox && p > DESIGN_BUDGET;
    const pts = document.getElementById('design-points')!;
    pts.textContent = this.sandbox ? `${Math.round(p)} (no limit)` : `${Math.round(p)} / ${DESIGN_BUDGET}`;
    pts.className = over ? 'bad' : '';
    const bar = document.getElementById('design-points-bar')!;
    bar.style.width = `${Math.min(100, (p / DESIGN_BUDGET) * 100)}%`;
    bar.className = over ? 'over' : '';
    const release = document.getElementById('design-release') as HTMLButtonElement;
    release.disabled = over;
    release.textContent = over ? `Over budget by ${Math.ceil(p - DESIGN_BUDGET)} points` : 'Release on the map';
    // preview
    const b = this.buf;
    const v = this.values;
    b[RB.id] = 1;
    b[RB.x] = 8;
    b[RB.y] = 8;
    b[RB.heading] = 0;
    b[RB.mass] = v.size;
    b[RB.adultMass] = v.size;
    b[RB.speed] = v.speed;
    b[RB.color] = hslToPacked(v.hue, v.saturation, v.lightness);
    b[RB.flags] = 0;
    b[RB.species] = 1;
    b[RB.diet] = v.diet;
    b[RB.defense] = v.defense;
    b[RB.insulation] = v.insulation;
    b[RB.sensory] = v.sensory;
    b[RB.swimming] = v.swimming;
    this.bodies.update(b, 1);
    this.bodies.update(b, 1);
  }

  private save(): void {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ name: this.name, traits: this.values, count: this.count, sandbox: this.sandbox }));
    } catch {
      // storage blocked: the design is simply not remembered
    }
  }

  /** For the browser test. */
  setTrait(key: string, v: number): void {
    this.values[key] = v;
    this.refresh(true);
  }
}
