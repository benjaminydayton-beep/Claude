/// <reference lib="webworker" />
/**
 * Simulation worker: owns the Simulation, advances it at the requested speed using a fixed
 * timestep, and posts snapshots to the main thread. Wall-clock time is used here (never inside
 * src/sim) only to decide how many ticks to run.
 */
import { Simulation, RENDER_STRIDE } from '../sim/Simulation';
import { Session } from '../sim/Session';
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
  });
}

/** After a command or an undo: send everything that may have changed straight away. */
function afterChange(): void {
  if (!session) return;
  sim = session.sim;
  // an undo restores an older copy: its terrain may differ in either direction
  if (sim.world.terrainVersion !== postedTerrainVersion) postTerrain(sim);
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
        afterChange();
      }
    } else if (msg.t === 'speed') {
      multiplier = msg.multiplier;
      paused = msg.paused;
      speedWindow = [];
    }
  } catch (err) {
    post({ t: 'error', message: err instanceof Error ? err.stack ?? err.message : String(err) });
  }
};

ctx.onerror = (e) => {
  post({ t: 'error', message: String(e) });
};
