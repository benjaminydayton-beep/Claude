import { DAY_TICKS } from '../core/clock';

/**
 * World events the player can trigger. Each is a timed change to the environment only (never to
 * creature genes). Effects ramp in and out smoothly. Several events can overlap; their effects add
 * up (temperatures) or multiply (moisture, growth, capacity).
 *
 * The meteor's crater and deaths and the plague's first infections happen at once (see tools.ts);
 * what is listed here is what they leave behind over time.
 */
export type TimedEventKind = 'iceAge' | 'warming' | 'dustWinter' | 'drought' | 'foodBoom';

interface Shape {
  /** Days to reach full strength, days at full strength, days to fade away. */
  up: number;
  hold: number;
  down: number;
  label: string;
  describe: string;
}

export const EVENT_SHAPES: Record<TimedEventKind, Shape> = {
  iceAge: { up: 2, hold: 6, down: 4, label: 'Ice age', describe: '−12 °C everywhere: cools over 2 days, stays cold for 6, recovers over 4. Biomes shift towards the cold ones while it lasts.' },
  warming: { up: 2, hold: 6, down: 4, label: 'Warming period', describe: '+12 °C everywhere: warms over 2 days, stays hot for 6, recovers over 4. Biomes shift towards the hot ones while it lasts.' },
  dustWinter: { up: 0.1, hold: 1.5, down: 0.5, label: 'Dust winter', describe: 'Dust from the meteor blocks the sun: −4 °C and plants grow 40 % slower for about 2 days.' },
  drought: { up: 0.5, hold: 3, down: 0.5, label: 'Drought', describe: 'Half the usual moisture everywhere for about 4 days, so plants hold less food.' },
  foodBoom: { up: 0.3, hold: 2.4, down: 0.3, label: 'Food boom', describe: 'Plants can grow 80 % more food than usual for about 3 days.' },
};

/** Strength of each event at full effect. */
const ICE_AGE_TEMP = -12;
const WARMING_TEMP = 12;
const DUST_TEMP = -4;
const DUST_GROWTH = 0.6;
const DROUGHT_MOISTURE = 0.5;
const BOOM_CAPACITY = 1.8;

export interface ActiveEvent {
  kind: TimedEventKind;
  startTick: number;
}

/** Totals of all active events at one moment. */
export interface EventEffects {
  /** Temperature change that also moves biomes (ice age, warming), °C. */
  longTemp: number;
  /** Temperature change on top of that which does not move biomes (dust winter), °C. */
  shortTemp: number;
  /** Multiplier on current moisture. */
  moisture: number;
  /** Multiplier on plant growth rate. */
  growth: number;
  /** Multiplier on plant capacity. */
  capacity: number;
}

export function eventDurationTicks(kind: TimedEventKind): number {
  const s = EVENT_SHAPES[kind];
  return Math.round((s.up + s.hold + s.down) * DAY_TICKS);
}

/** 0..1 strength of an event `age` ticks after it started. */
export function envelope(kind: TimedEventKind, age: number): number {
  const s = EVENT_SHAPES[kind];
  const d = age / DAY_TICKS;
  if (d < 0) return 0;
  if (d < s.up) return smooth(d / s.up);
  if (d < s.up + s.hold) return 1;
  if (d < s.up + s.hold + s.down) return smooth(1 - (d - s.up - s.hold) / s.down);
  return 0;
}

function smooth(x: number): number {
  return x * x * (3 - 2 * x);
}

export class WorldEvents {
  active: ActiveEvent[] = [];

  start(kind: TimedEventKind, tick: number): void {
    this.active.push({ kind, startTick: tick });
  }

  /** Drop events that have finished. */
  prune(tick: number): void {
    this.active = this.active.filter((e) => tick - e.startTick < eventDurationTicks(e.kind));
  }

  effects(tick: number): EventEffects {
    const out: EventEffects = { longTemp: 0, shortTemp: 0, moisture: 1, growth: 1, capacity: 1 };
    for (const e of this.active) {
      const k = envelope(e.kind, tick - e.startTick);
      if (k <= 0) continue;
      if (e.kind === 'iceAge') out.longTemp += ICE_AGE_TEMP * k;
      else if (e.kind === 'warming') out.longTemp += WARMING_TEMP * k;
      else if (e.kind === 'dustWinter') {
        out.shortTemp += DUST_TEMP * k;
        out.growth *= 1 - (1 - DUST_GROWTH) * k;
      } else if (e.kind === 'drought') out.moisture *= 1 - (1 - DROUGHT_MOISTURE) * k;
      else if (e.kind === 'foodBoom') out.capacity *= 1 + (BOOM_CAPACITY - 1) * k;
    }
    return out;
  }

  /** For hashing. */
  serializeState(): Float64Array {
    const kinds = Object.keys(EVENT_SHAPES);
    const out = new Float64Array(this.active.length * 2);
    this.active.forEach((e, i) => {
      out[i * 2] = kinds.indexOf(e.kind);
      out[i * 2 + 1] = e.startTick;
    });
    return out;
  }
}
