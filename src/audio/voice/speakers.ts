import type { Delivery } from './delivery';

/** A person: a throat, a mouth and a manner of speaking. */
export interface Speaker {
  /** The middle pitch (Hz). */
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

/** The guard: even, quick and flat, a little through the nose, each phrase drawn out and let down. */
export const GUARD: Speaker = {
  pitch: 136,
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
  delivery: { pace: 7.7, range: 4, drawl: 1.25, fall: 2.2, breath: 0.26, rest: 0.5 },
};

/** The voice on the tape: a grown woman, calm and exact, every accent in its place. */
export const TAPE_VOICE: Speaker = {
  pitch: 214,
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
  delivery: { pace: 6.7, range: 6, drawl: 0.35, fall: 1, breath: 0.34, rest: 0.75 },
};
