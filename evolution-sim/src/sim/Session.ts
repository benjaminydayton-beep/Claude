import { Simulation, type SimConfig } from './Simulation';
import { deepClone } from './core/snapshot';
import { commandLabel, strokeOf, type Command, type CommandResult } from './tools/commands';

/** One step the player can undo. */
interface UndoEntry {
  label: string;
  /** Tick at which the action happened (the snapshot is the world just before it). */
  tick: number;
  kind: Command['kind'];
  stroke?: number;
  snapshot: Simulation;
  /** Length of the command log before this action. */
  logLength: number;
  /** For undoing a return to a bookmark: the whole log as it was. */
  restoreLog?: LoggedCommand[];
}

export interface LoggedCommand {
  tick: number;
  cmd: Command;
  /** Whether it was announced in the event log (the first command of a brush stroke is; the rest are not). */
  announce: boolean;
}

/** A bookmark: a moment the player can return to. */
export interface Bookmark {
  label: string;
  tick: number;
  /** The world at that moment, as compressed save bytes (compressed by the caller). */
  data: Uint8Array;
  /** Length of the command log at that moment. */
  logLength: number;
}

export interface UndoInfo {
  label: string;
  tick: number;
}

/**
 * A game session: the simulation plus the player's history.
 *  - run(cmd) applies a player command between ticks and records it in the command log.
 *  - Before each action it keeps an exact copy of the whole world, so undo() can put the world back
 *    exactly as it was. This also rewinds the time that passed since: creatures a meteor killed come
 *    back, and children born since then were never born. It is the only kind of undo that is always
 *    exactly right. The last UNDO_LIMIT actions can be undone.
 *  - One brush drag (many small commands sharing a `stroke` number) is one undo step.
 *
 * Pure TypeScript like the rest of src/sim: runs in Node for the tests.
 */
export class Session {
  static readonly UNDO_LIMIT = 5;
  static readonly BOOKMARK_LIMIT = 10;
  sim: Simulation;
  /** Every command that changed the world, with the tick it was applied at (before that tick ran). */
  readonly log: LoggedCommand[] = [];
  /** Bookmarks, oldest first (the last BOOKMARK_LIMIT are kept). */
  readonly bookmarks: Bookmark[] = [];
  private undoStack: UndoEntry[] = [];

  /** A new world from a config, or (for a loaded save) an existing simulation and its command log. */
  constructor(cfg: SimConfig | Simulation, log: LoggedCommand[] = []) {
    this.sim = cfg instanceof Simulation ? cfg : new Simulation(cfg);
    this.log.push(...log);
  }

  /** Keep a bookmark (its compressed world bytes are made by the caller). */
  addBookmark(label: string, data: Uint8Array): Bookmark {
    const b: Bookmark = { label, tick: this.sim.tick, data, logLength: this.log.length };
    this.bookmarks.push(b);
    if (this.bookmarks.length > Session.BOOKMARK_LIMIT) this.bookmarks.shift();
    return b;
  }

  /**
   * Go back to a bookmarked world (already decoded by the caller). This is itself undoable: the
   * current world is kept as an undo step, so "Undo return to bookmark" brings you back.
   */
  returnTo(b: Bookmark, sim: Simulation): void {
    this.undoStack.push({ label: `return to “${b.label}”`, tick: this.sim.tick, kind: 'event', snapshot: this.sim, logLength: this.log.length, restoreLog: this.log.slice() });
    if (this.undoStack.length > Session.UNDO_LIMIT) this.undoStack.shift();
    this.sim = sim;
    this.log.length = Math.min(this.log.length, b.logLength);
  }

  step(ticks = 1): void {
    this.sim.step(ticks);
  }

  run(cmd: Command): CommandResult {
    const sim = this.sim;
    const stroke = strokeOf(cmd);
    const top = this.undoStack[this.undoStack.length - 1];
    const continuing = stroke !== undefined && top !== undefined && top.stroke === stroke && top.kind === cmd.kind;
    const snapshot = continuing ? null : deepClone(sim);
    const logLength = this.log.length;
    const announce = snapshot !== null;
    const result = sim.apply(cmd, announce);
    if (!result.ok) return result;
    this.log.push({ tick: sim.tick, cmd: deepClone(cmd), announce });
    if (snapshot) {
      this.undoStack.push({ label: commandLabel(cmd), tick: sim.tick, kind: cmd.kind, stroke, snapshot, logLength });
      if (this.undoStack.length > Session.UNDO_LIMIT) this.undoStack.shift();
    }
    return result;
  }

  /** Undo the most recent action. Returns what was undone, or null if there is nothing to undo. */
  undo(): { label: string; rewoundTicks: number } | null {
    const e = this.undoStack.pop();
    if (!e) return null;
    const rewoundTicks = this.sim.tick - e.tick;
    this.sim = e.snapshot;
    if (e.restoreLog) {
      this.log.length = 0;
      this.log.push(...e.restoreLog);
    } else this.log.length = e.logLength;
    return { label: e.label, rewoundTicks };
  }

  /** Actions that can be undone, oldest first. */
  undoList(): UndoInfo[] {
    return this.undoStack.map((e) => ({ label: e.label, tick: e.tick }));
  }

  /**
   * Rebuild a world from its seed and a command log: the same commands at the same ticks give the
   * same world (checked in tests/determinism).
   */
  static replay(cfg: SimConfig, log: LoggedCommand[], untilTick: number): Simulation {
    const sim = new Simulation(cfg);
    for (const { tick, cmd, announce } of log) {
      if (tick > untilTick) break;
      sim.step(tick - sim.tick);
      sim.apply(cmd, announce);
    }
    sim.step(untilTick - sim.tick);
    return sim;
  }
}
