import { hash01 } from '../../sim/random';
import type { Delivery } from './delivery';

/** A person: a throat, a mouth and a manner of speaking. */
export interface Speaker {
  /** The pitch the melody rises from (Hz): the middle of it lies some five semitones higher. */
  readonly pitch: number;
  /** The resonances above the vowel's three, which are the speaker's own: [Hz, width]. */
  readonly upper: readonly (readonly [number, number])[];
  /** The share of a cycle the glottis is open, and how unsteady it is from one cycle to the next. */
  readonly open: number;
  readonly jitter: number;
  readonly shimmer: number;
  /** Breath in the voice itself. */
  readonly breathy: number;
  /** How high the overtones of an open vowel reach (Hz). */
  readonly bright: number;
  /** How much of every sound comes out of the nose, 0 to 1. */
  readonly nasal: number;
  readonly delivery: Delivery;
}

/** The guard: quick and narrow, a little through the nose, each phrase drawn out and let down. */
export const GUARD: Speaker = {
  pitch: 110,
  upper: [[3350, 190], [4150, 260], [5100, 420]],
  open: 0.58,
  jitter: 0.007,
  shimmer: 0.05,
  breathy: 0.035,
  bright: 2600,
  nasal: 0.16,
  delivery: {
    pace: 8.4,
    drawl: 3.7,
    close: 2.9,
    breath: 0.24,
    rest: 0.45,
    sag: [5, 8],
    short: [0.45, 0.6],
    tune: { swell: 2.6, accent: 4.6, after: 0.38, quick: 18, rise: -0.07, fall: 0.01, settle: 2.6, close: 2.8, settleFrom: -0.4, short: 2.2, shortFrom: -0.16, low: 0.35, step: 0.6 },
  },
};

/**
 * `speaker` as they are at one station: nobody says a thing twice alike, all day long. `mood` is a hash; what it moves is
 * the pitch (within a semitone or so), the pace, the pauses, how long the ends are drawn out and how wide the melody goes.
 */
export function inMood(speaker: Speaker, mood: number): Speaker {
  const between = (salt: number, from: number, to: number): number => from + (to - from) * hash01(mood, salt, 0x300d);
  const { delivery } = speaker;
  const { tune } = delivery;
  const slack = between(3, 0.6, 1.3);
  return {
    ...speaker,
    pitch: speaker.pitch * 2 ** (between(1, -1.2, 1.2) / 12),
    delivery: {
      ...delivery,
      pace: delivery.pace * between(2, 0.88, 1.06),
      drawl: delivery.drawl * slack,
      close: delivery.close * slack,
      breath: delivery.breath * between(4, 0.7, 1.6),
      rest: delivery.rest * between(5, 0.6, 1.3),
      tune: { ...tune, swell: tune.swell * between(6, 0.6, 1.4), accent: tune.accent * between(7, 0.82, 1.12), settle: tune.settle * between(8, 0.7, 1.4) },
    },
  };
}
