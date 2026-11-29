/**
 * Messages between the main thread (rendering + UI) and the simulation worker.
 * Types only: shared by both sides.
 */
import type { Calendar } from './core/clock';
import type { LedgerTotals } from './core/ledger';

export const SPEEDS = [1, 2, 5, 10, 25, 50, 100] as const;

export type ToWorker =
  | { t: 'init'; seed: number; size?: number }
  | { t: 'speed'; multiplier: number; paused: boolean };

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
  /** Recent history for the world chart: [tick, totalPlant, tempShift] triples. */
  history: Float32Array;
}

export interface ErrorMessage {
  t: 'error';
  message: string;
}

export type FromWorker = WorldMessage | FieldsMessage | FrameMessage | ErrorMessage;
