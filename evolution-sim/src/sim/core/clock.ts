/** Fixed simulation timestep and calendar. */

export const TICKS_PER_SECOND = 20;
/** Sim-seconds per tick. */
export const DT = 1 / TICKS_PER_SECOND;
/** One day = 60 sim-seconds. */
export const DAY_TICKS = 60 * TICKS_PER_SECOND;
export const DEFAULT_YEAR_DAYS = 8;

export const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'] as const;
export type SeasonName = (typeof SEASONS)[number];

export interface Calendar {
  year: number; // 1-based
  dayOfYear: number; // 1-based
  season: SeasonName;
  /** 0..1, 0 = midnight, 0.5 = noon */
  timeOfDay: number;
  /** 0..1 position in the year, 0 = start of spring */
  yearPhase: number;
}

export function calendar(tick: number, yearDays: number): Calendar {
  const yearTicks = DAY_TICKS * yearDays;
  // The world starts at 06:00 so the first thing the player sees is sunrise, not darkness.
  const t = tick + DAY_TICKS * 0.25;
  const dayIndex = Math.floor(t / DAY_TICKS);
  const yearPhase = (t % yearTicks) / yearTicks;
  return {
    year: Math.floor(t / yearTicks) + 1,
    dayOfYear: (dayIndex % yearDays) + 1,
    season: SEASONS[Math.min(3, Math.floor(yearPhase * 4))],
    timeOfDay: (t % DAY_TICKS) / DAY_TICKS,
    yearPhase,
  };
}

/**
 * Calendar from a continuous count of years (see Climate.yearsAt), so the player can change the
 * season speed without the date or the season jumping. Gives the same result as calendar() while
 * the year length has never changed.
 */
export function calendarFromYears(tick: number, years: number, yearDays: number): Calendar {
  const t = tick + DAY_TICKS * 0.25;
  const yearPhase = years - Math.floor(years);
  return {
    year: Math.floor(years) + 1,
    dayOfYear: Math.min(yearDays, Math.floor(yearPhase * yearDays + 1e-9) + 1),
    season: SEASONS[Math.min(3, Math.floor(yearPhase * 4))],
    timeOfDay: (t % DAY_TICKS) / DAY_TICKS,
    yearPhase,
  };
}
