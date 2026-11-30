/**
 * Player commands: everything the player can do to the world. A command is plain data, applied at a
 * tick boundary (between two ticks) by Simulation.apply(), and recorded in the session's command log,
 * so the same seed plus the same commands at the same ticks always gives the same world.
 *
 * Positions and radii are in metres. `stroke` groups the many small commands of one brush drag into
 * a single undo step (see Session).
 */
export type TerraformMode = 'raise' | 'lower' | 'flatten' | 'wall';
export type WorldEventKind = 'iceAge' | 'warming' | 'drought' | 'foodBoom' | 'meteor' | 'plague';

export type Command =
  | { kind: 'terraform'; mode: TerraformMode; x: number; y: number; radius: number; stroke?: number }
  | { kind: 'water'; mode: 'add' | 'remove'; x: number; y: number; radius: number; stroke?: number }
  | { kind: 'paintBiome'; biome: number; x: number; y: number; radius: number; stroke?: number }
  | { kind: 'climate'; globalTemp?: number; globalRain?: number; yearDays?: number }
  | { kind: 'event'; event: WorldEventKind; x?: number; y?: number }
  /** ownLook: give the newcomers a colour clearly unlike the animals living there, so the two do not
   *  accept each other as mates and the newcomers stay a separate species (otherwise they are usually
   *  absorbed into the local species by interbreeding). */
  | { kind: 'spawn'; x: number; y: number; count: number; ownLook?: boolean; design?: CreatureDesign }
  | { kind: 'invasive'; fromSpecies: number; x: number; y: number; count: number }
  | { kind: 'cull'; x: number; y: number; radius: number; stroke?: number }
  | { kind: 'food'; mode: 'add' | 'remove'; x: number; y: number; radius: number; stroke?: number };

/** A creature from the designer: a species name and trait values (any trait not given keeps the starting value). */
export interface CreatureDesign {
  name: string;
  traits: Record<string, number>;
}

export interface CommandResult {
  ok: boolean;
  /** Plain-English description of what happened (or why nothing did). */
  message: string;
}

/** Limits for the climate controls. */
export const CLIMATE_LIMITS = {
  globalTemp: { min: -15, max: 15 },
  globalRain: { min: -0.3, max: 0.3 },
  yearDays: { min: 4, max: 16 },
} as const;

/** Short name of a command, for the undo button ("Undo meteor"). */
export function commandLabel(c: Command): string {
  switch (c.kind) {
    case 'terraform':
      return { raise: 'raise land', lower: 'lower land', flatten: 'flatten', wall: 'mountain wall' }[c.mode];
    case 'water':
      return c.mode === 'add' ? 'add water' : 'drain water';
    case 'paintBiome':
      return 'paint biome';
    case 'climate':
      return 'climate change';
    case 'event':
      return { iceAge: 'ice age', warming: 'warming', drought: 'drought', foodBoom: 'food boom', meteor: 'meteor', plague: 'plague' }[c.event];
    case 'spawn':
      return c.design ? 'release your design' : 'add creatures';
    case 'invasive':
      return 'invasive species';
    case 'cull':
      return 'cull';
    case 'food':
      return c.mode === 'add' ? 'add food' : 'remove food';
  }
}

/** The brush stroke a command belongs to, if any. */
export function strokeOf(c: Command): number | undefined {
  return 'stroke' in c ? c.stroke : undefined;
}
