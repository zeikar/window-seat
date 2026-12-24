import { MELODY_MAX_S } from './melody';
import { OPEN, SHUT } from './doors';

/*
 * What is heard of a stop, and when (pure): everything counts from the moment the train stands and
 * from the moment it starts, both of which the ride knows. So it can be joined anywhere in the middle.
 */

/** The sounds of a stop that are played once. */
export type Part = 'open' | 'melody' | 'whistle' | 'chime' | 'shut';

export interface Entry {
  readonly part: Part;
  /** When it starts, seconds after the train came to stand (or would have). */
  readonly at: number;
}

export interface Scene {
  readonly entries: readonly Entry[];
  /** From when to when the doors open (s after the train stood), and shut; the first is null where they already stand open. */
  readonly opens: readonly [number, number] | null;
  readonly shuts: readonly [number, number] | null;
}

/** After the train stands: the brakes' air is let go, then the doors open, and the melody waits until they have. */
const UNLOCK_S = 1.1;
const MELODY_S = 3.5;
/** Before the train starts (s): the doors begin to shut, the chime over them, the whistle, and the guard has done speaking. */
const SHUT_LEAD_S = 2.95;
const CHIME_LEAD_S = 3.75;
const WHISTLE_LEAD_S = 4.55;
export const GUARD_LEAD_S = 4.65;
/** At the station the ride opens at the doors stand open already, there is no melody, and it all goes quicker. */
const OPENING_SHUT_LEAD_S = 2.6;
const OPENING_CHIME_LEAD_S = 3.4;
export const OPENING_GUARD_LEAD_S = 3.5;
/** What the guard says before the whistle takes no longer than this (s). */
export const GUARD_SAYS_S = 3.8;
/** From the window to the doors: just past it where they are on its side, and across the aisle where not (m). */
export const DOORS_OUT = { right: 0.8, left: -2.6 } as const;
/** What comes from behind the rider is a little duller (above so many Hz), and softer (dB). */
export const BEHIND = { above: 4500, db: -2.5 } as const;

/**
 * What goes on beyond the doors comes up as the train comes to stand, and is left behind (time constants, s). What sings
 * along the line makes way for it as it does (../outside/OutsideSynth.ts).
 */
export const OUTSIDE = { up: 0.4, away: 0.35 } as const;

const SHUT_S = SHUT.moves + SHUT.slide;
/** A stop shorter than this has no time for its doors. */
export const LEAST_STOP_S = UNLOCK_S + OPEN.moves + OPEN.slide + 0.5 + CHIME_LEAD_S;

export interface Stop {
  /** How long the train stands (s). */
  readonly dwell: number;
  /** The ride opens here, its doors open. */
  readonly opening: boolean;
  readonly melody: boolean;
}

export function sceneOf({ dwell, opening, melody }: Stop): Scene {
  if (opening) {
    if (dwell < OPENING_CHIME_LEAD_S) return { entries: [], opens: null, shuts: null };
    const shut = dwell - OPENING_SHUT_LEAD_S;
    return {
      entries: [{ part: 'chime', at: dwell - OPENING_CHIME_LEAD_S }, { part: 'shut', at: shut }],
      opens: null,
      shuts: [shut + SHUT.moves, shut + SHUT_S],
    };
  }
  if (dwell < LEAST_STOP_S) return { entries: [], opens: null, shuts: null };
  const shut = dwell - SHUT_LEAD_S;
  const whistle = dwell - WHISTLE_LEAD_S;
  const entries: Entry[] = [{ part: 'open', at: UNLOCK_S }];
  const open = UNLOCK_S + OPEN.moves + OPEN.slide;
  // The melody only where the guard can speak after it.
  if (melody && MELODY_S + MELODY_MAX_S + GUARD_SAYS_S <= dwell - GUARD_LEAD_S) entries.push({ part: 'melody', at: MELODY_S });
  if (whistle > open) entries.push({ part: 'whistle', at: whistle });
  entries.push({ part: 'chime', at: dwell - CHIME_LEAD_S }, { part: 'shut', at: shut });
  return { entries, opens: [UNLOCK_S + OPEN.moves, open], shuts: [shut + SHUT.moves, shut + SHUT_S] };
}

/** How far the doors are open at `t` seconds into the stop: 0 shut, 1 wide open. */
export function doorsAt({ opens, shuts }: Scene, t: number): number {
  if (shuts === null) return 0;
  return (opens === null ? 1 : ramp(opens, t)) - ramp(shuts, t);
}

function ramp(span: readonly [number, number], t: number): number {
  return Math.min(Math.max((t - span[0]) / (span[1] - span[0]), 0), 1);
}
