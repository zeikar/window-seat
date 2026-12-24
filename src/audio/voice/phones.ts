import type { Consonant, Vowel } from './kana';

/*
 * The sounds of Japanese in a grown man's mouth: where the mouth resonates for each vowel, and what each consonant does to
 * it. Frequencies are in Hz, times in ms at the pace delivery.ts names, levels against a vowel's voice.
 */

/** The first three resonances of the mouth. */
export type Formants = readonly [number, number, number];

export const VOWELS: Readonly<Record<Vowel, Formants>> = {
  a: [740, 1230, 2500],
  i: [290, 2230, 3000],
  u: [345, 1270, 2250],
  e: [480, 1880, 2520],
  o: [460, 830, 2420],
};

/** How long each is held inside a word, before a voiced sound (ms, at the pace of delivery.ts). */
export const LENGTHS: Readonly<Record<Vowel, number>> = { a: 76, i: 66, u: 62, e: 77, o: 74 };

/** The mouth at rest, which a mumbled vowel never gets far from. */
export const NEUTRAL: Formants = [430, 1420, 2400];

/** Hissing: two bands of noise. */
export interface Hiss {
  readonly hz: readonly [number, number];
  readonly width: readonly [number, number];
  readonly level: readonly [number, number];
}

export interface ConsonantSound {
  /** How long the mouth is shut or narrowed, and how long it takes to let go, before the vowel. */
  readonly hold: number;
  readonly release: number;
  /** The voice while it is held, and while it lets go. */
  readonly voice: number;
  readonly releaseVoice: number;
  /** The highest the voice's own overtones reach while it is held (Hz): a shut mouth is dark. */
  readonly dark: number;
  /** Where the mouth's resonances head for, and how much of the way the vowel keeps them. */
  readonly locus: Formants;
  readonly keep: Formants;
  /** How long the vowel takes to get clear of it. */
  readonly glide: number;
  /** Hissing while held and on letting go. */
  readonly holdHiss?: Hiss;
  readonly releaseHiss?: Hiss;
  /** Breath through the mouth's resonances while held and on letting go. */
  readonly holdBreath: number;
  readonly releaseBreath: number;
  readonly nasal: boolean;
}

const hiss = (a: number, aw: number, al: number, b: number, bw: number, bl: number): Hiss => ({
  hz: [a, b],
  width: [aw, bw],
  level: [al, bl],
});

const S = hiss(5200, 1500, 0.34, 6600, 2200, 0.42);
const SH = hiss(2850, 700, 0.42, 4300, 1600, 0.4);

const quiet = {
  release: 0, voice: 0, releaseVoice: 0, dark: 6000, holdBreath: 0, releaseBreath: 0, nasal: false,
} as const;
const labial = { locus: [260, 850, 2200], keep: [0.25, 0.7, 0.7], glide: 42 } as const;
const dental = { locus: [280, 1720, 2680], keep: [0.25, 0.45, 0.5], glide: 48 } as const;
const palate = { locus: [270, 2120, 2820], keep: [0.2, 0.3, 0.4], glide: 58 } as const;
/** The tongue's back follows the vowel, a little ahead of it, and its two resonances meet. */
const velar = { locus: [270, 1900, 2150], keep: [0.25, 0.8, 0.45], glide: 60 } as const;

export const CONSONANTS: Readonly<Record<Consonant, ConsonantSound>> = {
  k: { ...quiet, ...velar, hold: 43, release: 26, releaseHiss: hiss(0, 650, 0.6, 3900, 1500, 0.12), releaseBreath: 0.32 },
  t: { ...quiet, ...dental, hold: 44, release: 15, releaseHiss: hiss(3700, 1500, 0.34, 5200, 2200, 0.24), releaseBreath: 0.12 },
  p: { ...quiet, ...labial, hold: 52, release: 14, releaseHiss: hiss(900, 900, 0.2, 2200, 2000, 0.1), releaseBreath: 0.14 },
  ch: { ...quiet, ...palate, hold: 34, release: 54, releaseHiss: SH, releaseBreath: 0.04 },
  ts: { ...quiet, ...dental, hold: 36, release: 54, releaseHiss: S, releaseBreath: 0.03 },
  s: { ...quiet, ...dental, hold: 112, holdHiss: S, holdBreath: 0.03 },
  sh: { ...quiet, ...palate, hold: 98, holdHiss: SH, holdBreath: 0.04 },
  h: { ...quiet, hold: 72, voice: 0.1, holdBreath: 0.4, locus: [500, 1500, 2500], keep: [0.95, 1, 1], glide: 20 },
  f: { ...quiet, ...labial, hold: 80, holdBreath: 0.4, holdHiss: hiss(1400, 1700, 0.34, 4200, 3500, 0.28) },
  b: { ...quiet, ...labial, hold: 44, release: 6, voice: 0.32, releaseVoice: 0.6, dark: 280, releaseHiss: hiss(900, 900, 0.1, 2200, 2000, 0.05) },
  d: { ...quiet, ...dental, hold: 34, release: 8, voice: 0.32, releaseVoice: 0.6, dark: 280, releaseHiss: hiss(3500, 1500, 0.32, 5000, 2200, 0.18) },
  // Between vowels the tongue hardly touches: a dip, not a stop.
  g: { ...quiet, ...velar, hold: 50, voice: 0.32, dark: 380 },
  z: { ...quiet, ...dental, hold: 66, voice: 0.5, dark: 500, holdHiss: hiss(5200, 1500, 0.12, 6600, 2200, 0.14) },
  j: { ...quiet, ...palate, hold: 26, release: 40, voice: 0.3, releaseVoice: 0.35, dark: 380, releaseHiss: hiss(2850, 700, 0.5, 4300, 1600, 0.42) },
  m: { ...quiet, ...labial, hold: 62, voice: 0.62, dark: 700, keep: [0.25, 0.52, 0.7], nasal: true },
  n: { ...quiet, ...dental, hold: 53, voice: 0.66, dark: 950, nasal: true },
  r: { ...quiet, hold: 20, release: 6, voice: 0.4, dark: 1200, releaseVoice: 0.8, locus: [350, 1600, 2600], keep: [0.35, 0.5, 0.5], glide: 34 },
  y: { ...quiet, hold: 56, voice: 0.85, locus: [290, 2220, 2950], keep: [0.1, 0.1, 0.2], glide: 62 },
  w: { ...quiet, hold: 54, voice: 0.8, dark: 2200, locus: [330, 760, 2150], keep: [0.15, 0.2, 0.5], glide: 56 },
};

/** Said with the tongue raised, a consonant leans towards the palate; so does the tongue's own before i. */
export const PALATAL: { readonly locus: Formants; readonly keep: Formants } = palate;

/** h before i is a hiss at the palate. */
export const HI: Hiss = hiss(3050, 600, 0.26, 4300, 1400, 0.12);
