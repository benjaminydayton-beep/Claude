import './ui/style.css';
import { Renderer } from './render/Renderer';
import { Hud, type HoverInfo } from './ui/hud';
import { Inspector } from './ui/inspector';
import { SpeciesPanel } from './ui/species';
import { AnalysisPanel } from './ui/analysis';
import { ToolPanel } from './ui/tools';
import { Tutorial } from './ui/tutorial';
import { Designer } from './ui/designer';
import { Challenges } from './ui/challenges';
import { DAY_TICKS } from './sim/core/clock';
import type { Command } from './sim/tools/commands';
import { seedFromText } from './sim/core/rng';
import { RENDER_STRIDE, RB, type FromWorker, type ToWorker, type FieldsMessage, type WorldMessage, type FrameMessage, type ToolsMessage } from './sim/protocol';
import type { OverlayMode } from './render/colors';

/** Test/debug hook used by the automated browser check (e2e/visual.ts). */
interface EvoDebug {
  ready: boolean;
  tick: number;
  speciesCount: number;
  timeOfDay: number;
  fps: number;
  /** JavaScript time per frame for creature bodies (ms), and how many creatures were drawn. */
  creatureMs(): { ms: number; creatures: number; drawCalls: number };
  errors: string[];
  visitBiome(id: number): boolean;
  setOverlay(mode: OverlayMode): void;
  setSpeed(multiplier: number, paused?: boolean): void;
  newWorld(seed: string): void;
  biomeCellCounts(): number[];
  plantInstances(): number;
  isFlying(): boolean;
  creatureCount(): number;
  /** Screen position of some drawn creature near the screen centre (for click tests). */
  someCreatureOnScreen(): { id: number; x: number; y: number } | null;
  selectCreature(id: number): void;
  flyToCreature(id: number): boolean;
  inspectorText(): string;
  /** Id of the largest drawn meat-eater (diet > 0.5), or -1. */
  findMeatEater(): number;
  /** Select a creature, follow it with the camera and fly in close. */
  followCreature(id: number): boolean;
  /** Player tools (browser test). */
  selectTool(id: string | null): void;
  sendCommand(cmd: Command): void;
  undo(): void;
  undoLabel(): string;
  toolMessage(): string;
  elevationAt(x: number, z: number): number;
  pinSpecies(id: number): void;
  pinnedSpecies(): number;
  sickCount(): number;
  lastResult: { ok: boolean; message: string } | null;
  lastSave: { tick: number; bytes: number } | null;
  tourOpen(): boolean;
  openDesigner(): void;
  designerPoints(): number;
  challengesDone(): number;
  /** Centres (metres) of up to n land cells spread over the map (for tests). */
  landSpots(n: number): { x: number; z: number }[];
  activeEvents(): string[];
  /** World point under the screen centre, or null. */
  centrePoint(): { x: number; z: number } | null;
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
  speciesCount: 0,
  timeOfDay: 0,
  fps: 0,
  creatureMs: () => ({ ms: renderer.creatureMs, creatures: renderer.creatures.count(), drawCalls: renderer.creatures.drawCalls() }),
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
  creatureCount: () => renderer.creatures.count(),
  someCreatureOnScreen: () => {
    if (!lastFrame) return null;
    let best: { id: number; x: number; y: number } | null = null;
    let bestD = Infinity;
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    for (let i = 0; i < lastFrame.creatureCount; i++) {
      const id = lastFrame.creatures[i * RENDER_STRIDE + RB.id];
      const p = renderer.creatureScreenPos(id);
      if (!p) continue;
      const d = (p.x - cx) ** 2 + (p.y - cy) ** 2;
      if (d < bestD) {
        bestD = d;
        best = { id, ...p };
      }
    }
    return best;
  },
  selectCreature: (id) => select(id),
  flyToCreature: (id) => renderer.flyToCreature(id),
  inspectorText: () => document.getElementById('inspector')?.textContent ?? '',
  findMeatEater: () => {
    if (!lastFrame) return -1;
    let best = -1;
    let bestMass = 0;
    for (let i = 0; i < lastFrame.creatureCount; i++) {
      const o = i * RENDER_STRIDE;
      if (lastFrame.creatures[o + RB.diet] > 0.5 && lastFrame.creatures[o + RB.mass] > bestMass) {
        bestMass = lastFrame.creatures[o + RB.mass];
        best = lastFrame.creatures[o + RB.id];
      }
    }
    return best;
  },
  followCreature: (id) => {
    select(id);
    renderer.follow = true;
    return renderer.flyToCreature(id, 9);
  },
  selectTool: (id) => (id ? tools.selectToolById(id) : tools.selectTool(null)),
  sendCommand: (cmd) => send({ t: 'cmd', cmd }),
  undo: () => send({ t: 'undo' }),
  undoLabel: () => tools.undoLabel(),
  toolMessage: () => tools.lastMessage(),
  elevationAt: (x, z) => {
    if (!world) return NaN;
    const s = world.size;
    const cx = Math.min(s - 1, Math.max(0, Math.floor(x / world.cellSize)));
    const cy = Math.min(s - 1, Math.max(0, Math.floor(z / world.cellSize)));
    return world.elevation[cy * s + cx];
  },
  pinSpecies: (id) => analysis.pin(id),
  pinnedSpecies: () => renderer.creatures.pinnedSpecies,
  sickCount: () => lastTools?.sick ?? 0,
  lastResult: null,
  lastSave: null,
  tourOpen: () => tutorial.open,
  openDesigner: () => designer.show(),
  designerPoints: () => designer.points(),
  challengesDone: () => challenges.completed(),
  landSpots: (n) => {
    if (!fields || !world) return [];
    const out: { x: number; z: number }[] = [];
    const s = world.size;
    const land = [3, 2, 5, 1]; // grassland, temperate forest, rainforest, boreal forest
    for (let c = 0; c < fields.biome.length && out.length < n; c += 37) {
      if (land.includes(fields.biome[c])) out.push({ x: ((c % s) + 0.5) * world.cellSize, z: (Math.floor(c / s) + 0.5) * world.cellSize });
    }
    return out;
  },
  activeEvents: () => lastTools?.events.map((e) => e.kind) ?? [],
  centrePoint: () => renderer.pick(window.innerWidth / 2, window.innerHeight / 2),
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
  onFindCreature: () => findCreature(),
  onCreatureColors: (mode) => {
    renderer.creatures.colorMode = mode;
  },
  onToggleAnalysis: () => analysis.toggle(),
  onSave: () => {
    // inside a shared web link the page runs in a locked frame that may not download files
    if (window.self !== window.top) {
      tools.onResult({ t: 'result', ok: false, message: 'Saving to a file is not possible in this shared web version: the page is not allowed to download files. Use 🔖 Bookmarks to keep moments while you play, or run the game on your own computer to save files.' });
      return;
    }
    send({ t: 'save', seedText: currentSeedText });
  },
  onLoad: (file) => {
    void file.arrayBuffer().then((bytes) => worker.postMessage({ t: 'load', bytes } satisfies ToWorker, [bytes]));
  },
  onHelp: () => tutorial.start(),
});

const analysis = new AnalysisPanel(app, {
  requestHistogram: (speciesId, trait) => send({ t: 'histogram', speciesId, trait }),
  goTo: (x, y) => renderer.flyTo(x, y, 60),
  showRanges: () => hud.selectOverlay('species'),
  onPin: (id) => {
    renderer.creatures.pinnedSpecies = id;
  },
});

const designer = new Designer(app, {
  onRelease: (design, count) => {
    tools.setDesign(design, count);
    tools.onResult({ t: 'result', ok: true, message: `Now click on the map to release ${count} ${design.name}.` });
  },
});
const challenges = new Challenges((title, icon) => {
  tools.onResult({ t: 'result', ok: true, message: `${icon} Challenge complete: ${title}!` });
  tools.setChallengeCount(challenges.completed(), challenges.total());
});
let lastTools: ToolsMessage | null = null;
const tools = new ToolPanel(app, {
  send: (cmd) => send({ t: 'cmd', cmd }),
  undo: () => send({ t: 'undo' }),
  bookmark: (label) => send({ t: 'bookmark', label }),
  gotoBookmark: (index) => send({ t: 'gotoBookmark', index }),
  openDesigner: () => designer.show(),
  onChallengesOpen: () => challenges.refresh(),
  onToolChange: (tool) => {
    renderer.setToolActive(tool !== null);
    document.body.classList.toggle('tool-active', tool !== null);
    if (tool === null) renderer.setBrush(0, 0, 0);
    else if (brushAt) renderer.setBrush(brushAt.x, brushAt.z, tools.brushRadius(), tools.brushColor());
  },
});

const speciesPanel = new SpeciesPanel(document.getElementById('life-section')!, {
  onGoTo: (x, y) => renderer.flyTo(x, y, 60),
  onSelect: (id) => analysis.select(id),
});

/** Fly to a random living creature and select it. */
let findCounter = 0;
function findCreature(): void {
  if (!lastFrame || lastFrame.creatureCount === 0) return;
  // step through creatures in a scattered order so repeated clicks visit different herds
  findCounter = (findCounter + 7919) % lastFrame.creatureCount;
  const id = lastFrame.creatures[findCounter * RENDER_STRIDE];
  if (renderer.flyToCreature(id)) select(id);
}
let introFlightDone = false;

const inspector = new Inspector(app, {
  onClose: () => select(-1),
  onSelect: (id) => {
    select(id);
    renderer.flyToCreature(id);
  },
  onFollow: (on) => {
    renderer.follow = on;
  },
});

/** Select a creature by id (-1 = none) and start polling the worker for its details. */
let selectedId = -1;
let lastInspect = 0;
function select(id: number): void {
  selectedId = id;
  document.body.classList.toggle('inspector-open', id >= 0);
  renderer.creatures.selectedId = id;
  if (id < 0) {
    inspector.hide();
    renderer.follow = false;
  } else {
    send({ t: 'inspect', id });
    lastInspect = performance.now();
  }
}

let currentSeedText = '';
const tutorial = new Tutorial(app);

function startWorld(seedText: string): void {
  select(-1);
  introFlightDone = false;
  const text = seedText.trim() || String(Math.floor(Math.random() * 1e6));
  currentSeedText = text;
  challenges.reset();
  tools.setChallengeCount(0, challenges.total());
  hud.setSeed(text);
  debug.ready = false;
  const url = new URL(window.location.href);
  url.searchParams.set('seed', text);
  try {
    window.history.replaceState(null, '', url);
  } catch {
    // some hosts (embedded or sandboxed pages) do not allow changing the address; the seed box still shows it
  }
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
    case 'histogram':
      analysis.onHistogram(m);
      break;
    case 'terrain':
      if (world) {
        world.elevation = m.elevation;
        world.lake = m.lake;
      }
      renderer.updateTerrain(m.elevation);
      break;
    case 'result':
      debug.lastResult = { ok: m.ok, message: m.message };
      tools.onResult(m);
      break;
    case 'tools':
      lastTools = m;
      tools.onTools(m);
      analysis.setBookmarks(m.bookmarks);
      break;
    case 'saved': {
      const blob = new Blob([m.bytes as Uint8Array<ArrayBuffer>], { type: 'application/gzip' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const safe = m.seedText.replace(/[^a-z0-9-]+/gi, '-').slice(0, 30) || 'world';
      a.download = `evolution-${safe}-day-${Math.floor(m.tick / DAY_TICKS)}.evo`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      debug.lastSave = { tick: m.tick, bytes: m.bytes.length };
      tools.onResult({ t: 'result', ok: true, message: `Saved: ${a.download} (${(m.bytes.length / 1e6).toFixed(1)} MB). Load it later with 📂 Load.` });
      break;
    }
    case 'loaded':
      challenges.reset();
      tools.setChallengeCount(0, challenges.total());
      select(-1);
      introFlightDone = false;
      currentSeedText = m.seedText;
      hud.setSeed(m.seedText);
      break;
    case 'species':
      speciesPanel.update(m);
      analysis.update(m);
      tools.onSpecies(m);
      if (lastFrame) challenges.setGeneration(lastFrame.population.maxGeneration);
      challenges.update(m);
      debug.speciesCount = m.species.filter((x) => x.extinctTick === null && x.population > 0).length;
      break;
    case 'inspect':
      if (m.id !== selectedId) break;
      if (m.report) inspector.show(m.report);
      else inspector.showDead(m.id);
      break;
    case 'frame':
      send({ t: 'ack' });
      lastFrame = m;
      renderer.creatures.update(m.creatures, m.creatureCount);
      renderer.corpses.update(m.corpses);
      // on a new world, start the camera near a herd so creatures are visible straight away
      if (!introFlightDone && m.creatureCount > 0 && debug.ready) {
        introFlightDone = true;
        const id = m.creatures[Math.floor(m.creatureCount / 2) * RENDER_STRIDE];
        setTimeout(() => renderer.flyToCreature(id, 90), 300);
      }
      debug.tick = m.tick;
      tools.setTick(m.tick);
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
  // while using a tool the ground info would cover the spot being worked on
  if (tools.tool) {
    hud.setHover(null, 0, 0);
    return;
  }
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
    soil: fields.soil[c],
    elevation: world.elevation[c],
    x: p.x,
    z: p.z,
  };
  hud.setHover(info, hoverPending.x, hoverPending.y);
}

// ---- tools on the map: brush ring follows the mouse; click (or drag, for brushes) to use the tool ----
let brushAt: { x: number; z: number } | null = null;
let stroke = 0;
let painting = false;
let lastDab = 0;
let lastDabAt: { x: number; z: number } | null = null;
/** Minimum time and distance between brush applications while dragging. */
const DAB_MS = 110;

function useToolAt(p: { x: number; z: number }): void {
  const cmd = tools.commandAt(p.x, p.z, stroke);
  if (cmd) send({ t: 'cmd', cmd });
  lastDab = performance.now();
  lastDabAt = p;
}

canvas.addEventListener('pointermove', (e) => {
  if (!tools.tool) return;
  const p = renderer.pick(e.clientX, e.clientY);
  brushAt = p;
  if (p) renderer.setBrush(p.x, p.z, tools.brushRadius(), tools.brushColor());
  else renderer.setBrush(0, 0, 0);
  if (painting && p && performance.now() - lastDab > DAB_MS && (!lastDabAt || Math.hypot(p.x - lastDabAt.x, p.z - lastDabAt.z) > 0.5)) useToolAt(p);
});

// click a creature to inspect it (a click, not the end of a camera drag)
let downAt: { x: number; y: number } | null = null;
canvas.addEventListener('pointerdown', (e) => {
  downAt = { x: e.clientX, y: e.clientY };
  if (e.button === 0 && tools.tool?.drag) {
    const p = renderer.pick(e.clientX, e.clientY);
    if (p) {
      stroke++;
      painting = true;
      useToolAt(p);
    }
  }
});
window.addEventListener('pointerup', () => {
  painting = false;
});
canvas.addEventListener('pointerup', (e) => {
  if (!downAt || e.button !== 0) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  downAt = null;
  if (moved > 5) return;
  if (tools.tool) {
    // single-click tools (meteor, plague, add creatures); brush tools already acted on pointerdown
    if (!tools.tool.drag) {
      const p = renderer.pick(e.clientX, e.clientY);
      if (p) useToolAt(p);
    }
    return;
  }
  const id = renderer.pickCreature(e.clientX, e.clientY);
  if (id >= 0) select(id);
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (designer.open) designer.close();
    else if (tools.tool) tools.selectTool(null);
    else select(-1);
  }
});

let hoverFrame = 0;
function animate(): void {
  requestAnimationFrame(animate);
  if (lastFrame) {
    renderer.setTimeOfDay(lastFrame.calendar.timeOfDay);
    hud.onFrame(lastFrame, renderer.fps);
  }
  if (++hoverFrame % 4 === 0) updateHover();
  if (selectedId >= 0 && performance.now() - lastInspect > 300) {
    send({ t: 'inspect', id: selectedId });
    lastInspect = performance.now();
  }
  renderer.frame();
  debug.fps = renderer.fps;
}

const startSeed = new URLSearchParams(window.location.search).get('seed');
startWorld(startSeed ?? '');
// the tour opens by itself on a first visit (not when a link or the browser test names a seed)
if (startSeed === null) setTimeout(() => tutorial.maybeAutoStart(), 1500);
animate();
