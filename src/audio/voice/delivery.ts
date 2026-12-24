import { hash01 } from '../../sim/random';
import type { Breath, Mora } from './kana';
import { CONSONANTS } from './phones';

/*
 * How a line is said: every mora's place in time and the pitch it is said at. Who says it, and in
 * what manner, is in speakers.ts.
 */

export interface Delivery {
  /** Morae a second, between the pauses. */
  readonly pace: number;
  /** How far the pitch rises and falls within a phrase (semitones). */
  readonly range: number;
  /** How much longer a phrase's last syllable is held, in morae, and how far it is let down (semitones). */
  readonly drawl: number;
  readonly fall: number;
  /** The breath after a phrase and after a sentence (s). */
  readonly breath: number;
  readonly rest: number;
}

/** One mora in time (s): its consonant is held from `start`, let go at `release`, and its vowel, ん or っ runs from `vowel` to `end`. */
export interface Beat {
  readonly mora: Mora;
  readonly start: number;
  readonly release: number;
  readonly vowel: number;
  readonly end: number;
  /** The first of a breath, and the last. */
  readonly first: boolean;
  readonly last: boolean;
}

export interface PitchPoint {
  readonly time: number;
  /** Semitones from the speaker's middle pitch. */
  readonly semitones: number;
}

export interface Utterance {
  readonly beats: readonly Beat[];
  readonly pitch: readonly PitchPoint[];
  readonly duration: number;
}

/** A vowel is never shorter than this (s), however long its consonant. */
const SHORTEST_VOWEL = 0.042;
/** Each accented phrase lowers what follows it in the same breath (semitones). */
const DOWNSTEP = 1.4;
/** The pitch sinks while a breath runs out (semitones a second). */
const DECLINE = 0.9;
/** Silence before the first sound and after the last (s). */
const LEAD = 0.03;

/** Times and tunes `breaths`. `variation` is a hash that makes one saying differ a little from another. */
export function deliver(breaths: readonly Breath[], delivery: Delivery, variation: number): Utterance {
  const beat = 1 / delivery.pace;
  const beats: Beat[] = [];
  const pitch: PitchPoint[] = [];
  let at = LEAD;
  breaths.forEach((breath, b) => {
    const morae = breath.phrases.flatMap((p) => p.morae);
    const own = 0.94 + 0.12 * hash01(variation, b, 1);
    const drawl = delivery.drawl * (0.85 + 0.3 * hash01(variation, b, 2));
    const began = at;
    const first = beats.length;
    morae.forEach((mora, i) => {
      const next = morae[i + 1];
      // The last syllable is the vowel before a whispered す; the す itself only hangs on a little.
      const held = i === morae.length - 1 ? !mora.devoiced : i === morae.length - 2 && next!.devoiced;
      // Speech gathers pace inside a phrase and eases at its edges.
      const slack = i === 0 || i >= morae.length - 2 ? 1.06 : 0.97;
      const timed = time(mora, i > 0 ? morae[i - 1]! : null, at, beat * own * slack, held ? drawl * beat : 0);
      beats.push({ ...timed, first: i === 0, last: i === morae.length - 1 });
      at = timed.end;
    });
    tune(breath, beats.slice(first), began, delivery, pitch);
    if (b < breaths.length - 1) {
      at += (breath.end === 'phrase' ? delivery.breath : delivery.rest) * (0.85 + 0.3 * hash01(variation, b, 3));
    }
  });
  return { beats, pitch, duration: at + LEAD * 2 };
}

function time(mora: Mora, before: Mora | null, at: number, beat: number, extra: number): Omit<Beat, 'first' | 'last'> {
  const sound = mora.consonant === null ? null : CONSONANTS[mora.consonant];
  if (!sound) {
    const length = mora.kind === 'plain' ? beat : beat * 0.88;
    return { mora, start: at, release: at, vowel: at, end: at + length + extra };
  }
  // After っ the mouth is shut already; a breath that starts on a hum hums a little longer.
  const shut = before?.kind === 'stop' ? 0.6 : before === null && sound.nasal ? 1.3 : 1;
  const release = at + (sound.hold / 1000) * shut;
  const vowel = release + sound.release / 1000;
  // A long consonant is made up for by its vowel, but not wholly.
  const wanted = beat - (vowel - at) * 0.85;
  const length = mora.devoiced ? Math.max(0.03, wanted * 0.8) : Math.max(SHORTEST_VOWEL, wanted);
  return { mora, start: at, release, vowel, end: vowel + length + extra };
}

function tune(breath: Breath, beats: readonly Beat[], began: number, delivery: Delivery, out: PitchPoint[]): void {
  const { range } = delivery;
  let top = range / 2;
  let i = 0;
  const say = (time: number, semitones: number): void => {
    out.push({ time, semitones: semitones - DECLINE * (time - began) });
  };
  for (const phrase of breath.phrases) {
    phrase.morae.forEach((_, m) => {
      const beat = beats[i++]!;
      const fallen = phrase.accent > 0 && m >= phrase.accent;
      // A phrase starts low, unless its first beat carries the fall or is a long syllable's.
      const second = phrase.morae[1];
      const heavy = second !== undefined && (second.long || second.kind === 'nasal');
      const rising = m === 0 && phrase.accent !== 1 && phrase.morae.length > 1;
      const level = fallen ? top - range : rising ? top - range * (heavy ? 0.25 : 0.65) : top;
      const middle = (beat.vowel + beat.end) / 2;
      if (!beat.last && !(beats[i]?.last === true && beats[i]!.mora.devoiced)) {
        say(middle, level);
        return;
      }
      // The drawn-out end: held, then let down.
      const drop = breath.end === 'phrase' ? delivery.fall : Math.max(delivery.fall, 3.2);
      say(beat.vowel + Math.min(0.05, (beat.end - beat.vowel) / 3), level);
      say(beat.vowel + (beat.end - beat.vowel) * 0.55, level - drop * 0.35);
      say(beat.end, level - drop);
    });
    if (phrase.accent > 0) top -= DOWNSTEP;
  }
}
