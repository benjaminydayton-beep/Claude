import './ui/style.css';
import { Renderer } from './render/Renderer';
import { Hud, type HoverInfo } from './ui/hud';
import { seedFromText } from './sim/core/rng';
import type { FromWorker, ToWorker, FieldsMessage, WorldMessage, FrameMessage } from './sim/protocol';
import type { OverlayMode } from './render/colors';

/** Test/debug hook used by the automated browser check (e2e/visual.ts). */
interface EvoDebug {
  ready: boolean;
  tick: number;
  timeOfDay: number;
  fps: number;
  errors: string[];
  visitBiome(id: number): boolean;
  setOverlay(mode: OverlayMode): void;
  setSpeed(multiplier: number, paused?: boolean): void;
  newWorld(seed: string): void;
  biomeCellCounts(): number[];
  plantInstances(): number;
  isFlying(): boolean;
}
declare global {
  interface Window {
    __evo: EvoDebug;
  }
}

const app = document.getElementById('app')!;
const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new Renderer(canvas);

let world: WorldMessage | null = null;
let fields: FieldsMessage | null = null;
let lastFrame: FrameMessage | null = null;

const debug: EvoDebug = {
  ready: false,
  tick: 0,
  timeOfDay: 0,
  fps: 0,
  errors: [],
  visitBiome: (id) => visitBiome(id),
  setOverlay: (m) => {
    hud.selectOverlay(m);
  },
  setSpeed: (m, p = false) => hud.setSpeed(m, p),
  newWorld: (s) => startWorld(s),
  biomeCellCounts: () => {
    const counts = new Array(16).fill(0);
    if (fields) for (const b of fields.biome) counts[b]++;
    return counts;
  },
  plantInstances: () => renderer.plantInstanceCount(),
  isFlying: () => renderer.flying,
};
window.__evo = debug;
window.addEventListener('error', (e) => debug.errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => debug.errors.push(String(e.reason)));

const worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
const send = (m: ToWorker): void => worker.postMessage(m);

const hud = new Hud(app, {
  onSpeed: (multiplier, paused) => send({ t: 'speed', multiplier, paused }),
  onNewWorld: (seedText) => startWorld(seedText),
  onOverlay: (mode) => renderer.setOverlay(mode),
  onVisitBiome: (id) => visitBiome(id),
});

function startWorld(seedText: string): void {
  const text = seedText.trim() || String(Math.floor(Math.random() * 1e6));
  hud.setSeed(text);
  debug.ready = false;
  const url = new URL(window.location.href);
  url.searchParams.set('seed', text);
  window.history.replaceState(null, '', url);
  send({ t: 'init', seed: seedFromText(text) });
}

/** Fly the camera to the most "interior" cell of a biome (the one with most same-biome neighbours). */
function visitBiome(id: number): boolean {
  if (!fields || !world) return false;
  const s = world.size;
  const b = fields.biome;
  let best = -1;
  let bestScore = -1;
  for (let y = 4; y < s - 4; y++) {
    for (let x = 4; x < s - 4; x++) {
      const c = y * s + x;
      if (b[c] !== id) continue;
      let score = 0;
      for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) if (b[c + dy * s + dx] === id) score++;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
  }
  if (best < 0) return false;
  renderer.flyTo(((best % s) + 0.5) * world.cellSize, (Math.floor(best / s) + 0.5) * world.cellSize, 60);
  return true;
}

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  switch (m.t) {
    case 'world':
      world = m;
      fields = null;
      renderer.setWorld(m);
      break;
    case 'fields':
      fields = m;
      renderer.setFields(m, m.biomeVersion);
      hud.onFields(m);
      if (!debug.ready) debug.ready = true;
      break;
    case 'frame':
      lastFrame = m;
      debug.tick = m.tick;
      debug.timeOfDay = m.calendar.timeOfDay;
      break;
    case 'error':
      debug.errors.push(m.message);
      hud.showError(m.message);
      console.error(m.message);
      break;
  }
};
worker.onerror = (e) => {
  debug.errors.push(String(e.message));
  hud.showError(String(e.message));
};

// hover info
let hoverPending: { x: number; y: number } | null = null;
canvas.addEventListener('pointermove', (e) => {
  hoverPending = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointerleave', () => {
  hoverPending = null;
  hud.setHover(null, 0, 0);
});

function updateHover(): void {
  if (!hoverPending || !fields || !world) return;
  const p = renderer.pick(hoverPending.x, hoverPending.y);
  if (!p) {
    hud.setHover(null, 0, 0);
    return;
  }
  const s = world.size;
  const cx = Math.min(s - 1, Math.floor(p.x / world.cellSize));
  const cy = Math.min(s - 1, Math.floor(p.z / world.cellSize));
  const c = cy * s + cx;
  const info: HoverInfo = {
    biome: fields.biome[c],
    temp: fields.seasonTemp[c] + (lastFrame?.dayNight ?? 0),
    moisture: fields.moisture[c],
    plant: fields.plant[c],
    capacity: fields.capacity[c],
    elevation: world.elevation[c],
    x: p.x,
    z: p.z,
  };
  hud.setHover(info, hoverPending.x, hoverPending.y);
}

let hoverFrame = 0;
function animate(): void {
  requestAnimationFrame(animate);
  if (lastFrame) {
    renderer.setTimeOfDay(lastFrame.calendar.timeOfDay);
    hud.onFrame(lastFrame, renderer.fps);
  }
  if (++hoverFrame % 4 === 0) updateHover();
  renderer.frame();
  debug.fps = renderer.fps;
}

startWorld(new URLSearchParams(window.location.search).get('seed') ?? '');
animate();
