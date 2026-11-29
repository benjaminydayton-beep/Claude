/// <reference lib="webworker" />
/**
 * Simulation worker: owns the Simulation, advances it at the requested speed using a fixed
 * timestep, and posts snapshots to the main thread. Wall-clock time is used here (never inside
 * src/sim) only to decide how many ticks to run.
 */
import { Simulation, RENDER_STRIDE } from '../sim/Simulation';
import { Session } from '../sim/Session';
import { encodeSave, decodeSave, encodeSim, decodeSim } from '../sim/save';
import { gzip, gunzip } from './compress';
import { DAY_TICKS } from '../sim/core/clock';
import { TICKS_PER_SECOND } from '../sim/core/clock';
import type { ToWorker, FromWorker, FieldsMessage } from '../sim/protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let session: Session | null = null;
/** The current simulation (it changes on undo, which restores an earlier copy). */
let sim: Simulation | null = null;
let postedTerrainVersion = -1;
let multiplier = 1;
let paused = false;
let owed = 0; // ticks owed (fractional)
let lastTime = 0;
let lastFieldsPost = 0;
let lastFieldsBiomeVersion = -1;
let speedWindow: { time: number; ticks: number }[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
/** Frames sent but not yet acknowledged by the page. If the page falls behind, we wait. */
let framesInFlight = 0;
/** Refreshed with the slower field updates (counting needs a pass over all creatures). */
let meatEaters = 0;
const MAX_FRAMES_IN_FLIGHT = 2;

/** Maximum milliseconds of simulation work per loop iteration, so the worker stays responsive. */
const BUDGET_MS = 14;
const LOOP_MS = 16;
const FIELDS_EVERY_MS = 400;

function post(msg: FromWorker, transfer: Transferable[] = []): void {
  ctx.postMessage(msg, transfer);
}

function postWorld(s: Simulation): void {
  const w = s.world;
  post({
    t: 'world',
    seed: s.cfg.seed,
    size: w.size,
    cellSize: w.cellSize,
    yearDays: s.cfg.yearDays,
    elevation: w.elevation.slice(),
    lake: w.lake.slice(),
  });
}

function postTerrain(s: Simulation): void {
  postedTerrainVersion = s.world.terrainVersion;
  post({ t: 'terrain', elevation: s.world.elevation.slice(), lake: s.world.lake.slice() });
}

function postTools(s: Simulation): void {
  if (!session) return;
  post({
    t: 'tools',
    tick: s.tick,
    undo: session.undoList(),
    events: s.activeEvents(),
    climate: { globalTemp: s.climate.globalTemp, globalRain: s.climate.globalRain, yearDays: s.climate.yearDays },
    sick: s.population.sick,
    bookmarks: session.bookmarks.map((b) => ({ label: b.label, tick: b.tick })),
  });
}

/** After a command, an undo or a return to a bookmark: send everything that may have changed straight away. */
function afterChange(forceTerrain = false): void {
  if (!session) return;
  sim = session.sim;
  // an undo or bookmark restores an older copy: its terrain may differ in either direction
  if (forceTerrain || sim.world.terrainVersion !== postedTerrainVersion) postTerrain(sim);
  postFields(sim);
  postTools(sim);
  lastFieldsPost = performance.now();
}

function postFields(s: Simulation): void {
  const w = s.world;
  const plant = new Float32Array(s.plants.biomass);
  const msg: FieldsMessage = {
    t: 'fields',
    tick: s.tick,
    biomeVersion: s.biomeVersion,
    biome: w.biome.slice(),
    seasonTemp: w.seasonTemp.slice(),
    moisture: w.moisture.slice(),
    plant,
    capacity: s.plants.capacity.slice(),
    soil: s.plants.soil.slice(),
    ...s.occupancy(),
  };
  post(msg, [msg.biome.buffer, msg.seasonTemp.buffer, msg.moisture.buffer, msg.plant.buffer, msg.capacity.buffer, msg.soil.buffer, msg.density.buffer, msg.cellSpecies.buffer]);
  meatEaters = s.meatEaterCount();
  lastFieldsBiomeVersion = s.biomeVersion;
  post({ t: 'species', tick: s.tick, species: s.speciesSummary(), log: s.eventLog() });
  postTools(s);
}

function postFrame(s: Simulation, now: number): void {
  speedWindow.push({ time: now, ticks: s.tick });
  while (speedWindow.length > 2 && now - speedWindow[0].time > 1000) speedWindow.shift();
  const first = speedWindow[0];
  const dtSec = (now - first.time) / 1000;
  const achieved = paused ? 0 : dtSec > 0.2 ? (s.tick - first.ticks) / dtSec / TICKS_PER_SECOND : multiplier;
  const samples = s.stats.samples;
  const n = Math.min(samples.length, 300);
  const history = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const smp = samples[samples.length - n + i];
    history[i * 4] = smp.tick;
    history[i * 4 + 1] = smp.totalPlant;
    history[i * 4 + 2] = smp.tempShift;
    history[i * 4 + 3] = smp.population;
  }
  const store = s.population.store;
  const creatures = new Float32Array(Math.max(1, store.count) * RENDER_STRIDE);
  const creatureCount = s.renderBuffer(creatures);
  const corpses = s.corpseBuffer();
  const latest = s.stats.latest();
  post(
    {
      t: 'frame',
      tick: s.tick,
      calendar: s.calendar(),
      dayNight: s.world.dayNight,
      achievedSpeed: achieved,
      requestedSpeed: multiplier,
      paused,
      tempShift: s.climate.longTermTempShift(),
      rainShift: s.climate.longTermRainShift(),
      totalPlant: s.plants.total(),
      ledger: s.ledger.totals(),
      ledgerError: s.ledgerError(),
      history,
      creatures,
      creatureCount,
      corpses,
      population: {
        count: store.count,
        species: s.species.living().length,
        inviable: s.population.counters.inviable,
        attacks: s.population.counters.attacks,
        kills: s.population.counters.deaths[5],
        corpses: s.corpses.count,
        meatEaters,
        births: s.population.counters.births,
        deaths: s.population.counters.deaths.slice(),
        maxGeneration: latest?.maxGeneration ?? 0,
        traitMean: latest?.traitMean ?? [],
        traitSd: latest?.traitSd ?? [],
        founderMean: s.stats.founderMean,
      },
    },
    [history.buffer, creatures.buffer, corpses.buffer],
  );
}

function loop(): void {
  timer = setTimeout(loop, LOOP_MS);
  if (!sim) return;
  try {
    runLoop(sim);
  } catch (err) {
    paused = true;
    post({ t: 'error', message: err instanceof Error ? err.stack ?? err.message : String(err) });
  }
}

function runLoop(sim: Simulation): void {
  const now = performance.now();
  const elapsed = Math.min(250, now - lastTime);
  lastTime = now;
  if (!paused) {
    owed += (elapsed / 1000) * TICKS_PER_SECOND * multiplier;
    const start = performance.now();
    while (owed >= 1 && performance.now() - start < BUDGET_MS) {
      session!.step(1);
      owed -= 1;
    }
    // if we cannot keep up, drop the backlog instead of spiralling
    if (owed > TICKS_PER_SECOND * multiplier * 0.25) owed = 0;
  }
  if (framesInFlight < MAX_FRAMES_IN_FLIGHT) {
    framesInFlight++;
    postFrame(sim, now);
  } else {
    // keep the speed measurement up to date even while the page is catching up
    speedWindow.push({ time: now, ticks: sim.tick });
    while (speedWindow.length > 2 && now - speedWindow[0].time > 1000) speedWindow.shift();
  }
  if (framesInFlight < MAX_FRAMES_IN_FLIGHT && (now - lastFieldsPost > FIELDS_EVERY_MS || sim.biomeVersion !== lastFieldsBiomeVersion)) {
    lastFieldsPost = now;
    postFields(sim);
  }
}

ctx.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  try {
    if (msg.t === 'ack') {
      framesInFlight = Math.max(0, framesInFlight - 1);
    } else if (msg.t === 'init') {
      framesInFlight = 0;
      session = new Session({ seed: msg.seed, size: msg.size });
      sim = session.sim;
      owed = 0;
      speedWindow = [];
      lastTime = performance.now();
      postWorld(sim);
      postedTerrainVersion = sim.world.terrainVersion;
      postFields(sim);
      lastFieldsPost = lastTime;
      if (!timer) loop();
    } else if (msg.t === 'histogram') {
      if (sim) post({ t: 'histogram', ...sim.traitHistogram(msg.speciesId, msg.trait) });
    } else if (msg.t === 'inspect') {
      post({ t: 'inspect', id: msg.id, report: sim ? sim.inspect(msg.id) : null });
    } else if (msg.t === 'cmd') {
      if (!session) return;
      const r = session.run(msg.cmd);
      post({ t: 'result', ok: r.ok, message: r.message });
      if (r.ok) afterChange();
    } else if (msg.t === 'undo') {
      if (!session) return;
      const u = session.undo();
      post(u ? { t: 'result', ok: true, message: `Undid ${u.label}.`, undone: u } : { t: 'result', ok: false, message: 'Nothing to undo.' });
      if (u) {
        speedWindow = [];
        afterChange(true);
      }
    } else if (msg.t === 'save' || msg.t === 'load' || msg.t === 'bookmark' || msg.t === 'gotoBookmark') {
      void handleAsync(msg);
    } else if (msg.t === 'speed') {
      multiplier = msg.multiplier;
      paused = msg.paused;
      speedWindow = [];
    }
  } catch (err) {
    post({ t: 'error', message: err instanceof Error ? err.stack ?? err.message : String(err) });
  }
};

/** Saving, loading and bookmarks compress or decompress data, which is asynchronous. */
async function handleAsync(msg: Extract<ToWorker, { t: 'save' | 'load' | 'bookmark' | 'gotoBookmark' }>): Promise<void> {
  try {
    if (msg.t === 'save') {
      if (!session) return;
      const s = session.sim;
      const bytes = await gzip(encodeSave(s, session.log, session.bookmarks, msg.seedText));
      post({ t: 'saved', bytes, seedText: msg.seedText, tick: s.tick }, [bytes.buffer]);
    } else if (msg.t === 'load') {
      const c = decodeSave(await gunzip(new Uint8Array(msg.bytes)));
      session = new Session(c.sim, c.log);
      for (const b of c.bookmarks) session.bookmarks.push(b);
      sim = session.sim;
      framesInFlight = 0;
      owed = 0;
      speedWindow = [];
      post({ t: 'loaded', seedText: c.seedText ?? String(sim.cfg.seed) });
      postWorld(sim);
      postedTerrainVersion = sim.world.terrainVersion;
      postFields(sim);
      lastFieldsPost = performance.now();
      if (!timer) loop();
      const cal = sim.calendar();
      post({ t: 'result', ok: true, message: `Loaded a saved world: year ${cal.year}, day ${cal.dayOfYear}, ${sim.population.store.count} creatures.` });
    } else if (msg.t === 'bookmark') {
      if (!session) return;
      const s = session.sim;
      const label = msg.label.trim() || `Day ${(s.tick / DAY_TICKS).toFixed(1)}`;
      session.addBookmark(label, await gzip(encodeSim(s)));
      post({ t: 'result', ok: true, message: `Bookmarked “${label}”. You can return to it from the Bookmarks card.` });
      postTools(s);
    } else if (msg.t === 'gotoBookmark') {
      if (!session) return;
      const b = session.bookmarks[msg.index];
      if (!b) return;
      session.returnTo(b, decodeSim(await gunzip(b.data)));
      speedWindow = [];
      post({ t: 'result', ok: true, message: `Returned to “${b.label}”. Undo brings you back to where you were.` });
      afterChange(true);
    }
  } catch (err) {
    post({ t: 'result', ok: false, message: err instanceof Error ? err.message : String(err) });
  }
}

ctx.onerror = (e) => {
  post({ t: 'error', message: String(e) });
};
