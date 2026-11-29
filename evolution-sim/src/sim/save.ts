import { serialize, deserialize } from './core/serialize';
import { Simulation } from './Simulation';
import { Rng } from './core/rng';
import { EnergyLedger } from './core/ledger';
import { World } from './world/World';
import { Climate } from './world/climate';
import { WaterMap } from './world/water';
import { WorldEvents } from './world/events';
import { Plants } from './ecology/plants';
import { Corpses } from './ecology/corpses';
import { Population } from './creatures/population';
import { CreatureStore } from './creatures/store';
import { SpatialHash } from './spatial/hash';
import { StatsHistory } from './stats/stats';
import { SpeciesTracker } from './species/species';
import type { LoggedCommand } from './Session';

/**
 * Every class that can appear inside a saved world, under a name that never changes.
 * A new class used by the simulation must be added here (saving fails loudly until it is).
 */
export const SAVE_CLASSES = {
  Simulation, Rng, EnergyLedger, World, Climate, WaterMap, WorldEvents, Plants, Corpses, Population,
  CreatureStore, SpatialHash, StatsHistory, SpeciesTracker,
} as const;

/** Bumped whenever the saved state changes shape; older files are then refused with a clear message. */
export const SAVE_VERSION = 1;

export interface SavedBookmark {
  label: string;
  tick: number;
  /** The bookmarked world, as compressed save bytes. */
  data: Uint8Array;
  logLength: number;
}

export interface SaveContents {
  version: number;
  sim: Simulation;
  log: LoggedCommand[];
  bookmarks: SavedBookmark[];
  /** The seed as the player typed it (words or a number), for display. */
  seedText?: string;
}

/** The whole state of a game as bytes (uncompressed; the game compresses them for files). */
export function encodeSave(sim: Simulation, log: LoggedCommand[], bookmarks: SavedBookmark[] = [], seedText?: string): Uint8Array {
  return serialize({ version: SAVE_VERSION, sim, log, bookmarks, seedText }, SAVE_CLASSES);
}

export function decodeSave(bytes: Uint8Array): SaveContents {
  const c = deserialize(bytes, SAVE_CLASSES) as SaveContents;
  if (!c || typeof c !== 'object' || !(c.sim instanceof Simulation)) throw new Error('This file does not contain a saved world.');
  if (c.version !== SAVE_VERSION) throw new Error(`This world was saved by a different version of the game (save format ${c.version}, this game reads ${SAVE_VERSION}).`);
  return c;
}

/** Just the simulation (for bookmarks). */
export function encodeSim(sim: Simulation): Uint8Array {
  return encodeSave(sim, []);
}

export function decodeSim(bytes: Uint8Array): Simulation {
  return decodeSave(bytes).sim;
}
