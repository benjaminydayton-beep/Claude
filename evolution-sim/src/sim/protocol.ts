/**
 * Messages between the main thread (rendering + UI) and the simulation worker.
 * Types only: shared by both sides.
 */
import type { Calendar } from './core/clock';
import type { LedgerTotals } from './core/ledger';
import type { Command } from './tools/commands';

export const SPEEDS = [1, 2, 5, 10, 25, 50, 100] as const;
/**
 * Floats per creature in the render buffer (see Simulation.renderBuffer):
 * [id, x, y, heading, mass, speed, colourRGB, flags, species, diet, defense, insulation, sensory,
 *  swimming, adultMass]. flags = action + 8 × moving + 16 × ill with plague.
 */
export const RENDER_STRIDE = 15;
/** Offsets of each field in the render buffer. */
export const RB = {
  id: 0, x: 1, y: 2, heading: 3, mass: 4, speed: 5, color: 6, flags: 7, species: 8,
  diet: 9, defense: 10, insulation: 11, sensory: 12, swimming: 13, adultMass: 14,
} as const;

export type ToWorker =
  | { t: 'init'; seed: number; size?: number }
  | { t: 'speed'; multiplier: number; paused: boolean }
  | { t: 'inspect'; id: number }
  /** Trait distribution for one species (or 0 = every creature). */
  | { t: 'histogram'; speciesId: number; trait: string }
  /** The page finished handling a frame; the worker may send the next one (back-pressure). */
  | { t: 'ack' }
  /** A player tool or world event (applied between ticks; undoable). */
  | { t: 'cmd'; cmd: Command }
  /** Undo the most recent player action. */
  | { t: 'undo' }
  /** Save the whole game (answered with 'saved'). */
  | { t: 'save'; seedText: string }
  /** Load a saved game (bytes of a .evo file). */
  | { t: 'load'; bytes: ArrayBuffer }
  /** Bookmark this moment, or go back to bookmark number `index`. */
  | { t: 'bookmark'; label: string }
  | { t: 'gotoBookmark'; index: number };

export interface CreatureReport {
  id: number;
  generation: number;
  parents: [number, number];
  children: number;
  ageDays: number;
  lifespanDays: number;
  action: string;
  scores: { label: string; score: number }[];
  energy: number;
  maxEnergy: number;
  bodyMass: number;
  adultMass: number;
  grownUp: boolean;
  hydration: number;
  health: number;
  matingCooldownDays: number;
  /** Movement energy last tick, eu per second. */
  movementCost: number;
  traits: { key: string; label: string; unit: string; value: number; digits: number; upkeep: number; tradeoff: string; min: number; max: number }[];
  genes: { name: string; a: number; b: number }[];
  x: number;
  y: number;
  biome: string;
  temperature: number;
  /** Temperature the creature feels (air + its own warmth), its preferred range, and stress. */
  feltTemperature: number;
  comfortLow: number;
  comfortHigh: number;
  stress: number;
  /** Energy spent on temperature stress, eu per second. */
  stressCost: number;
  /** Share of plant / meat energy it absorbs (from its diet gene). */
  effPlant: number;
  effMeat: number;
  fear: number;
  /** Plague: seconds of illness left (0 = not ill), and days of immunity left. */
  illSeconds: number;
  immuneDays: number;
  /** How hard it is to spot here (camouflage + cover), 0..1. */
  hidden: number;
  speciesId: number;
  speciesName: string;
}

export interface SpeciesSummary {
  id: number;
  name: string;
  parentId: number | null;
  parentName: string | null;
  foundedTick: number;
  extinctTick: number | null;
  population: number;
  peakPopulation: number;
  color: number;
  homeBiome: string;
  traitMeans: number[];
  x: number;
  y: number;
  /** Population over time, flattened [tick, population, tick, population, ...] (at most ~150 points). */
  history: number[];
  /** Deaths so far by cause (see DEATH_LABELS). */
  deaths: number[];
  origin: 'world' | 'player' | 'designed';
  /** Number of biomes it has become established in. */
  biomes: number;
}

export interface LogEntrySummary {
  tick: number;
  kind: 'founding' | 'speciation' | 'extinction' | 'migration' | 'player';
  text: string;
  speciesId: number;
  x: number;
  y: number;
}

/** Species list and event log (sent a few times a second). */
export interface SpeciesMessage {
  t: 'species';
  tick: number;
  species: SpeciesSummary[];
  log: LogEntrySummary[];
}

export interface InspectMessage {
  t: 'inspect';
  id: number;
  report: CreatureReport | null;
}

/** Population summary sent with each frame. */
export interface PopulationSummary {
  count: number;
  /** Species alive now. */
  species: number;
  inviable: number;
  attacks: number;
  kills: number;
  corpses: number;
  /** Creatures whose diet is mostly meat (diet > 0.5). */
  meatEaters: number;
  births: number;
  deaths: number[];
  maxGeneration: number;
  traitMean: number[];
  traitSd: number[];
  founderMean: number[];
}

export interface WorldMessage {
  t: 'world';
  seed: number;
  size: number;
  cellSize: number;
  yearDays: number;
  elevation: Float32Array;
  lake: Uint8Array;
}

export interface FieldsMessage {
  t: 'fields';
  tick: number;
  biomeVersion: number;
  biome: Uint8Array;
  seasonTemp: Float32Array;
  moisture: Float32Array;
  plant: Float32Array;
  capacity: Float32Array;
  soil: Float32Array;
  /** Creatures per cell, and the species of one creature in each occupied cell (0 = empty). */
  density: Uint16Array;
  cellSpecies: Int32Array;
}

export interface FrameMessage {
  t: 'frame';
  tick: number;
  calendar: Calendar;
  dayNight: number;
  /** Achieved speed in multiples of real time (may be below the requested speed). */
  achievedSpeed: number;
  requestedSpeed: number;
  paused: boolean;
  tempShift: number;
  rainShift: number;
  totalPlant: number;
  ledger: LedgerTotals;
  ledgerError: number;
  /** Recent history for the world chart: [tick, totalPlant, tempShift, population] quads. */
  history: Float32Array;
  /** Creatures: RENDER_STRIDE floats each (see Simulation.renderBuffer). */
  creatures: Float32Array;
  creatureCount: number;
  /** Corpses: [x, y, energy] triples. */
  corpses: Float32Array;
  population: PopulationSummary;
}

/** The terrain heights changed (player tools or undo). */
export interface TerrainMessage {
  t: 'terrain';
  elevation: Float32Array;
  lake: Uint8Array;
}

/** What a player command did. */
export interface ResultMessage {
  t: 'result';
  ok: boolean;
  message: string;
  /** Set for undo: the action undone and how many ticks were rewound. */
  undone?: { label: string; rewoundTicks: number };
}

/** State of the player's tools: undo history, active events, climate settings. */
export interface ToolsMessage {
  t: 'tools';
  tick: number;
  undo: { label: string; tick: number }[];
  events: { kind: string; label: string; describe: string; strength: number; daysLeft: number }[];
  climate: { globalTemp: number; globalRain: number; yearDays: number };
  /** Creatures ill with plague right now. */
  sick: number;
  bookmarks: { label: string; tick: number }[];
}

/** A saved game, ready to download (gzip-compressed). */
export interface SavedMessage {
  t: 'saved';
  bytes: Uint8Array;
  seedText: string;
  tick: number;
}

/** A saved game was loaded: the 'world' message that follows belongs to it. */
export interface LoadedMessage {
  t: 'loaded';
  seedText: string;
}

export interface ErrorMessage {
  t: 'error';
  message: string;
}

export interface HistogramMessage {
  t: 'histogram';
  speciesId: number;
  trait: string;
  min: number;
  max: number;
  /** Counts per bin for the species, and for all creatures (same bins). */
  counts: number[];
  allCounts: number[];
  mean: number;
  allMean: number;
  n: number;
}

export type FromWorker = WorldMessage | FieldsMessage | FrameMessage | InspectMessage | SpeciesMessage | HistogramMessage | TerrainMessage | ResultMessage | ToolsMessage | SavedMessage | LoadedMessage | ErrorMessage;
