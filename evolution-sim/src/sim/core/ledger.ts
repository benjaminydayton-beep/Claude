/**
 * Energy ledger. Every energy flow in the simulation is booked here, in energy units (eu).
 * The audit rule: (current energy stock) == (initial stock) + (all inflows) - (all outflows).
 * Sunlight (via photosynthesis) is the only natural inflow. Player tools that add or remove
 * energy are booked separately so they can never hide an accounting error.
 *
 * Transfers inside the stock (plant → creature, reserve → body, parent → child) do not change the
 * total and are not booked as flows; the part of a transfer that is lost (e.g. undigested food) is.
 */
export interface LedgerTotals {
  initial: number;
  /** Energy fixed by plants from sunlight. */
  sunlightIn: number;
  /** Plant biomass lost when a cell holds more than its current capacity (winter, drought). */
  plantDieoff: number;
  /** Food eaten but not absorbed. */
  digestionLoss: number;
  /** Creature energy burned: basal metabolism, trait upkeep, movement. */
  metabolism: number;
  /** Energy of young that were never born (hybrids that were not viable). */
  deathLoss: number;
  /** Corpse energy lost to rotting (the rest of a corpse is eaten or still lying there). */
  decay: number;
  /** Energy added by player tools (and the founding population). */
  playerAdded: number;
  /** Energy removed by player tools. */
  playerRemoved: number;
}

const KEYS: (keyof LedgerTotals)[] = ['initial', 'sunlightIn', 'plantDieoff', 'digestionLoss', 'metabolism', 'deathLoss', 'decay', 'playerAdded', 'playerRemoved'];

export class EnergyLedger implements LedgerTotals {
  initial = 0;
  sunlightIn = 0;
  plantDieoff = 0;
  digestionLoss = 0;
  metabolism = 0;
  deathLoss = 0;
  decay = 0;
  playerAdded = 0;
  playerRemoved = 0;

  /** What the stock should be if nothing was created or destroyed off the books. */
  expectedStock(): number {
    return (
      this.initial + this.sunlightIn + this.playerAdded -
      this.plantDieoff - this.digestionLoss - this.metabolism - this.deathLoss - this.decay - this.playerRemoved
    );
  }

  totals(): LedgerTotals {
    const o = {} as LedgerTotals;
    for (const k of KEYS) o[k] = this[k];
    return o;
  }

  values(): Float64Array {
    return new Float64Array(KEYS.map((k) => this[k]));
  }
}
