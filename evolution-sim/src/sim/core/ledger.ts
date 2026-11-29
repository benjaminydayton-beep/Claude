/**
 * Energy ledger. Every energy flow in the simulation is booked here, in energy units (eu).
 * The audit rule: (current energy stock) == (initial stock) + (all inflows) - (all outflows).
 * Sunlight (via photosynthesis) is the only natural inflow. Player tools that add or remove
 * energy are booked separately so they can never hide an accounting error.
 */
export interface LedgerTotals {
  initial: number;
  /** Energy fixed by plants from sunlight. */
  sunlightIn: number;
  /** Plant biomass lost when a cell holds more than its current capacity (winter, drought). */
  plantDieoff: number;
  /** Energy added by player tools. */
  playerAdded: number;
  /** Energy removed by player tools. */
  playerRemoved: number;
}

export class EnergyLedger implements LedgerTotals {
  initial = 0;
  sunlightIn = 0;
  plantDieoff = 0;
  playerAdded = 0;
  playerRemoved = 0;

  /** What the stock should be if nothing was created or destroyed off the books. */
  expectedStock(): number {
    return this.initial + this.sunlightIn + this.playerAdded - this.plantDieoff - this.playerRemoved;
  }

  totals(): LedgerTotals {
    return {
      initial: this.initial,
      sunlightIn: this.sunlightIn,
      plantDieoff: this.plantDieoff,
      playerAdded: this.playerAdded,
      playerRemoved: this.playerRemoved,
    };
  }

  values(): Float64Array {
    return new Float64Array([this.initial, this.sunlightIn, this.plantDieoff, this.playerAdded, this.playerRemoved]);
  }
}
