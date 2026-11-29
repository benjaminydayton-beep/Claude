import type { Rng } from '../core/rng';
import { DAY_TICKS, calendar } from '../core/clock';

/**
 * Global climate state. Cell temperatures are built from these values in World.updateFields.
 *  - drift: a slow random walk (Ornstein-Uhlenbeck) on global temperature and rainfall.
 *    It wanders by roughly ±1.5 °C / ±6 % moisture over a few years, and always tends back.
 *  - globalTemp / globalRain: player sliders (milestone g). Start at 0.
 *  - seasons: stronger towards the cold north, like real high latitudes.
 *  - day/night: a small daily swing.
 */
export class Climate {
  driftTemp = 0;
  driftRain = 0;
  globalTemp = 0;
  globalRain = 0;
  yearDays: number;
  private rng: Rng;

  /** Ticks between drift updates. */
  static readonly DRIFT_INTERVAL = 200;

  constructor(rng: Rng, yearDays: number) {
    this.rng = rng;
    this.yearDays = yearDays;
  }

  stepDrift(): void {
    const yearTicks = DAY_TICKS * this.yearDays;
    // mean-reversion time ~3 years, stationary SD ~1.5 °C and ~0.06 moisture
    const theta = Climate.DRIFT_INTERVAL / (3 * yearTicks);
    const sdT = 1.5 * Math.sqrt(2 * theta);
    const sdR = 0.06 * Math.sqrt(2 * theta);
    this.driftTemp += -theta * this.driftTemp + sdT * this.rng.normal();
    this.driftRain += -theta * this.driftRain + sdR * this.rng.normal();
  }

  /** Long-term temperature shift applied to every cell (used for biome classification). */
  longTermTempShift(): number {
    return this.globalTemp + this.driftTemp;
  }

  longTermRainShift(): number {
    return this.globalRain + this.driftRain;
  }

  /** Seasonal temperature offset at latitude v (0 = north edge, 1 = south edge). */
  seasonOffset(tick: number, v: number): number {
    const amp = 3 + 9 * (1 - v);
    const phase = calendar(tick, this.yearDays).yearPhase;
    // warmest at mid-summer (phase 0.375), coldest at mid-winter (0.875)
    return amp * Math.cos(2 * Math.PI * (phase - 0.375));
  }

  /** Day/night temperature offset, warmest early afternoon. */
  dayNightOffset(tick: number): number {
    const tod = calendar(tick, this.yearDays).timeOfDay;
    return 3 * Math.cos(2 * Math.PI * (tod - 0.6));
  }

  serializeState(): Float64Array {
    return new Float64Array([this.driftTemp, this.driftRain, this.globalTemp, this.globalRain, this.yearDays]);
  }
}
