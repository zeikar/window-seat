import type { Delivery } from './delivery';

/** A person: a throat, a mouth and a manner of speaking. */
export interface Speaker {
  /** The pitch the melody rises from (Hz): the middle of it lies some five semitones higher. */
  readonly pitch: number;
  /** How much higher than the man's of phones.ts the mouth resonates: its three resonances, and its hisses. */
  readonly mouth: readonly [number, number, number];
  readonly teeth: number;
  /** The resonances above those, which are the speaker and not the vowel: [Hz, width]. */
  readonly upper: readonly (readonly [number, number])[];
  /** How fast the resonances die, against a man's. */
  readonly damping: number;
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
  mouth: [1, 1, 1],
  teeth: 1,
  upper: [[3350, 190], [4150, 260], [5100, 420]],
  damping: 1,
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
    tune: { swell: 2.6, accent: 4.6, after: 0.38, quick: 18, rise: -0.07, fall: 0.01, settle: 2.6, close: 2.8, settleFrom: -0.4, step: 0.6 },
  },
};

/** The voice on the tape: a grown woman, calm, wide and regular, each phrase a step below the last. */
export const TAPE_VOICE: Speaker = {
  pitch: 170,
  mouth: [1.16, 1.17, 1.16],
  teeth: 1.08,
  upper: [[3900, 260], [4800, 340], [5900, 520]],
  damping: 1.25,
  open: 0.66,
  jitter: 0.004,
  shimmer: 0.03,
  breathy: 0.07,
  bright: 2500,
  nasal: 0.05,
  delivery: {
    pace: 6.4,
    drawl: 1.6,
    close: 1.3,
    breath: 0.36,
    rest: 0.75,
    tune: { swell: 0.6, accent: 7.6, after: 0.35, quick: 18, rise: -0.04, fall: 0.07, settle: 6, close: 3.5, settleFrom: -0.5, step: 1 },
  },
};
