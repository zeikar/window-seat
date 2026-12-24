import type { Beat } from './delivery';
import type { Breath } from './kana';

/*
 * The melody of a breath, the way a larynx makes it: two sorts of push, each answered slowly. One
 * push starts the breath, and the pitch swells and sinks as it is spent. Smaller ones hold the high
 * morae of each word up, and let go where its accent falls. What the pitch does between is not
 * drawn; it follows. (The idea is Fujisaki's; the numbers are ours.)
 */

export interface Tune {
  /** How far the breath's push swells (semitones). */
  readonly swell: number;
  /** How far a word's high morae stand over its low ones (semitones). */
  readonly accent: number;
  /** What a word keeps of that after an accent earlier in the same breath. */
  readonly after: number;
  /** How quickly the pitch answers a word's push (1/s). */
  readonly quick: number;
  /** When a word's push starts and ends, against the mora it belongs to (s): speech lags behind it. */
  readonly rise: number;
  readonly fall: number;
  /** How far the last syllable is let down at a phrase's end and at a sentence's (semitones), and from how far into its vowel. */
  readonly settle: number;
  readonly close: number;
  readonly settleFrom: number;
  /** The same for an end cut short, and when that starts, against the vowel (s). */
  readonly short: number;
  readonly shortFrom: number;
  /** What a word that stays low keeps of its rise, and a breath that starts with one of its swell. */
  readonly low: number;
  /** Each breath of a sentence starts this much lower than the one before (semitones). */
  readonly step: number;
}

/** A stretch of a breath in which the pitch is pushed. */
interface Push {
  readonly from: number;
  readonly to: number;
  readonly by: number;
  readonly quick: number;
}

export interface TunedBreath {
  /** When the breath's own push came, and how strong it is. */
  readonly began: number;
  readonly swell: number;
  /** The level it starts from (semitones). */
  readonly level: number;
  readonly pushes: readonly Push[];
  readonly from: number;
}

/** How quickly a breath is spent (1/s), and how long before the first sound it starts (s). */
const SPENT = 3;
const BREATH_LEAD = 0.18;

/** The tune of one breath, the `nth` of its sentence, over the beats it is said in. */
export function tuneBreath(breath: Breath, beats: readonly Beat[], tune: Tune, nth: number): TunedBreath {
  const start = beats[0]!.start;
  const end = beats.at(-1)!.end;
  const pushes: Push[] = [];
  let by = tune.accent;
  let i = 0;
  for (const { morae, accent, low } of breath.phrases) {
    const own = beats.slice(i, i + morae.length);
    i += morae.length;
    // The first mora is low, unless the accent is on it or it is a long syllable's.
    const second = morae[1];
    const heavy = second !== undefined && (second.long || second.kind === 'nasal');
    const high = accent === 1 || heavy ? own[0]! : (own[1] ?? own[0]!);
    const last = accent > 0 ? own[accent - 1]! : null;
    pushes.push({ from: high.start + tune.rise, to: last ? last.end + tune.fall : end + 1, by: low ? by * tune.low : by, quick: tune.quick });
    if (accent > 0) by *= tune.after;
  }
  // The end: the last syllable that is voiced is let down; cut short, from a mora or so before it.
  const final = beats.at(-1)!.mora.devoiced ? (beats.at(-2) ?? beats.at(-1)!) : beats.at(-1)!;
  const drop = breath.short ? tune.short : breath.end === 'phrase' ? tune.settle : tune.close;
  const lets = breath.short ? tune.shortFrom : (final.end - final.vowel) * tune.settleFrom;
  pushes.push({ from: final.vowel + lets, to: end + 1, by: -drop, quick: tune.quick * 0.8 });
  return { began: start - BREATH_LEAD, swell: tune.swell * (breath.phrases[0]!.low ? tune.low : 1), level: -tune.step * nth, pushes, from: start };
}

/** The pitch at `time` (semitones over the speaker's ground). */
export function pitchOf(breath: TunedBreath, time: number): number {
  const t = Math.max(0, time - breath.began) * SPENT;
  let pitch = breath.level + breath.swell * t * Math.exp(1 - t);
  for (const push of breath.pushes) pitch += push.by * (answer(time - push.from, push.quick) - answer(time - push.to, push.quick));
  return pitch;
}

function answer(since: number, quick: number): number {
  if (since <= 0) return 0;
  const t = since * quick;
  return 1 - (1 + t) * Math.exp(-t);
}
