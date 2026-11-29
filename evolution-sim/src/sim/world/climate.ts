import type { Rng } from '../core/rng';
import { DAY_TICKS, calendar, calendarFromYears, type Calendar } from '../core/clock';

/**
 * Global climate state. Cell temperatures are built from these values in World.updateFields.
 *  - drift: a slow random walk (Ornstein-Uhlenbeck) on global temperature and rainfall.
 *    It wanders by roughly ±1.5 °C / ±6 % moisture over a few years, and always tends back.
 *  - globalTemp / globalRain: the player's climate sliders. Start at 0.
 *  - event*: the combined effect of active world events (set each field update from WorldEvents).
 *  - seasons: stronger towards the cold north, like real high latitudes.
 *  - day/night: a small daily swing.
 */
export class Climate {
  driftTemp = 0;
  driftRain = 0;
  globalTemp = 0;
  globalRain = 0;
  /** Event temperature change that moves biomes (ice age, warming), °C. */
  eventLongTemp = 0;
  /** Event temperature change that does not move biomes (dust winter), °C. */
  eventShortTemp = 0;
  /** Event multiplier on current moisture (drought). */
  eventMoisture = 1;
  yearDays: number;
  /** The season clock: years elapsed at anchorTick (changes of season speed re-anchor it). */
  private anchorTick = 0;
  private anchorYears: number;
  private rng: Rng;

  /** Ticks between drift updates. */
  static readonly DRIFT_INTERVAL = 200;

  constructor(rng: Rng, yearDays: number) {
    this.rng = rng;
    this.yearDays = yearDays;
    // the world starts at 06:00 on day 1 (see calendar())
    this.anchorYears = 0.25 / yearDays;
  }

  /** Years elapsed (fractional) at a tick, counting from the start of the first spring. */
  yearsAt(tick: number): number {
    return this.anchorYears + (tick - this.anchorTick) / (DAY_TICKS * this.yearDays);
  }

  /** Change the length of the year (season speed) without the season jumping. */
  setYearDays(tick: number, days: number): void {
    this.anchorYears = this.yearsAt(tick);
    this.anchorTick = tick;
    this.yearDays = days;
  }

  calendar(tick: number): Calendar {
    return calendarFromYears(tick, this.yearsAt(tick), this.yearDays);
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
    return this.globalTemp + this.driftTemp + this.eventLongTemp;
  }

  longTermRainShift(): number {
    return this.globalRain + this.driftRain;
  }

  /** Seasonal temperature offset at latitude v (0 = north edge, 1 = south edge). */
  seasonOffset(tick: number, v: number): number {
    const amp = 3 + 9 * (1 - v);
    const years = this.yearsAt(tick);
    const phase = years - Math.floor(years);
    // warmest at mid-summer (phase 0.375), coldest at mid-winter (0.875)
    return amp * Math.cos(2 * Math.PI * (phase - 0.375));
  }

  /** Day/night temperature offset, warmest early afternoon. */
  dayNightOffset(tick: number): number {
    const tod = calendar(tick, this.yearDays).timeOfDay;
    return 3 * Math.cos(2 * Math.PI * (tod - 0.6));
  }

  serializeState(): Float64Array {
    return new Float64Array([this.driftTemp, this.driftRain, this.globalTemp, this.globalRain, this.yearDays, this.eventLongTemp, this.eventShortTemp, this.eventMoisture, this.anchorTick, this.anchorYears]);
  }
}
