import { hash01 } from '../../sim/random';
import type { AccentPhrase, Breath, Mora } from './kana';
import { CONSONANTS, LENGTHS } from './phones';
import { tuneBreath, type Tune, type TunedBreath } from './tune';

/*
 * How a line is said: every mora's place in time and the pitch it is said at. Who says it, and in
 * what manner, is in speakers.ts.
 */

export interface Delivery {
  /** Morae a second, between the pauses and without the drawn-out ends. */
  readonly pace: number;
  /** How much longer a phrase's last vowel is held than one inside it (times), and a sentence's. */
  readonly drawl: number;
  readonly close: number;
  /** The breath after a phrase and after a sentence (s). */
  readonly breath: number;
  readonly rest: number;
  /** How far the voice has sunk by the end of a phrase and of a sentence (dB). */
  readonly sag: readonly [number, number];
  /** What a sentence cut short keeps of {@link close} and of its sag. */
  readonly short: readonly [close: number, sag: number];
  readonly tune: Tune;
}

/** One mora in time (s): its consonant is held from `start`, let go at `release`, and its vowel, ん or っ runs from `vowel` to `end`. */
export interface Beat {
  readonly mora: Mora;
  readonly start: number;
  readonly release: number;
  readonly vowel: number;
  readonly end: number;
  /** The first of a breath, and the last; and how far the voice has sunk by the end of that breath (dB). */
  readonly first: boolean;
  readonly last: boolean;
  readonly sag: number;
  /** How far it is swallowed, 0 to 1. */
  readonly swallowed: number;
}

export interface Utterance {
  readonly beats: readonly Beat[];
  readonly breaths: readonly TunedBreath[];
  readonly duration: number;
}

/** The pace the lengths of phones.ts are written for (morae a second). */
const WRITTEN_PACE = 7.4;
/** Silence before the first sound and after the last (s). */
const LEAD = 0.03;
/** ん, っ and the second half of a long vowel (ms), and what a vowel with no consonant before it gains (times). */
const NASAL_MS = 104;
const STOP_MS = 96;
const LONG_MS = 92;
const BARE = 1.25;
/** What a swallowed mora loses of its length (share). */
const HURRY = 0.35;

/** Times and tunes `breaths`. `variation` is a hash that makes one saying differ a little from another. */
export function deliver(breaths: readonly Breath[], delivery: Delivery, variation: number): Utterance {
  const scale = WRITTEN_PACE / delivery.pace / 1000;
  const beats: Beat[] = [];
  const tuned: TunedBreath[] = [];
  let at = LEAD;
  let nth = 0;
  breaths.forEach((breath, b) => {
    const morae = breath.phrases.flatMap((p) => p.morae);
    const swallowed = breath.phrases.flatMap(swallow);
    const own = scale * (0.96 + 0.08 * hash01(variation, b, 1));
    const [keeps, sinks] = breath.short ? delivery.short : [1, 1];
    const sag = delivery.sag[breath.end === 'phrase' ? 0 : 1] * sinks;
    const held = (breath.end === 'phrase' ? delivery.drawl : delivery.close) * keeps * (0.93 + 0.14 * hash01(variation, b, 2));
    const first = beats.length;
    morae.forEach((mora, i) => {
      const next = morae[i + 1] ?? null;
      // The last syllable is the vowel before a whispered す; the す itself only hangs on a little.
      const drawn = next === null ? !mora.devoiced : i === morae.length - 2 && next.devoiced;
      const unsteady = 0.96 + 0.08 * hash01(variation, i, 40 + b);
      const timed = time(mora, morae[i - 1] ?? null, next, at, own * unsteady * (1 - HURRY * swallowed[i]!), drawn ? held : 1);
      beats.push({ ...timed, first: i === 0, last: next === null, sag, swallowed: swallowed[i]! });
      at = timed.end;
    });
    tuned.push(tuneBreath(breath, beats.slice(first), delivery.tune, nth));
    // A sentence that starts low goes on where the last one left off, with hardly a pause.
    const goesOn = breath.end === 'phrase' || breaths[b + 1]?.phrases[0]!.low === true;
    nth = goesOn ? nth + 1 : 0;
    if (b < breaths.length - 1) at += (goesOn ? delivery.breath : delivery.rest) * (0.9 + 0.2 * hash01(variation, b, 3));
  });
  return { beats, breaths: tuned, duration: at + LEAD * 2 };
}

/** How far each mora of a phrase is swallowed: the first word of a breath comes up out of nothing, a later one trails off. */
function swallow({ morae, swallowed }: AccentPhrase, nth: number): number[] {
  return morae.map((_, i) => (!swallowed ? 0 : nth === 0 ? 1 - i / morae.length : (i + 1) / morae.length));
}

/** `scale` turns the milliseconds of phones.ts into seconds at this pace; `held` stretches the vowel. */
function time(mora: Mora, before: Mora | null, next: Mora | null, at: number, scale: number, held: number): Pick<Beat, 'mora' | 'start' | 'release' | 'vowel' | 'end'> {
  if (mora.kind !== 'plain') {
    const length = (mora.kind === 'nasal' ? NASAL_MS : STOP_MS) * scale;
    return { mora, start: at, release: at, vowel: at, end: at + length * (mora.kind === 'nasal' ? held : 1) };
  }
  const sound = mora.consonant === null ? null : CONSONANTS[mora.consonant];
  // After っ the mouth is shut already; a breath starts slowly, most of all on a voiceless sound.
  const shut = before?.kind === 'stop' ? 0.6 : before === null && sound ? (sound.nasal || sound.voice < 0.2 ? 1.25 : 1) : 1;
  const release = at + (sound ? sound.hold * shut * scale : 0);
  const vowel = release + (sound ? sound.release * scale : 0);
  let length = mora.long ? LONG_MS : LENGTHS[mora.vowel!] * (sound || before === null ? 1 : BARE);
  if (mora.devoiced) length *= next === null ? 0.95 : 0.7;
  // A vowel is cut short by a voiceless sound after it.
  else if (next && (next.kind === 'stop' || (next.consonant !== null && CONSONANTS[next.consonant].voice < 0.2))) length *= 0.93;
  return { mora, start: at, release, vowel, end: vowel + length * scale * held };
}
