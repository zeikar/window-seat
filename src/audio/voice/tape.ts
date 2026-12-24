import { createRandom } from '../../sim/random';
import { LEVEL } from './loudspeaker';
import { decibels, drift, Filter, inCarriage, levelled, samples, smoothstep, soften, through, type Samples } from './sound';
import { VOICE_RATE } from './voice';

/** The tape runs this long before the sound on it and after it (s). */
const RUN_IN = 0.55;
const RUN_OUT = 0.6;

export interface Tape {
  /** 0 is a new tape, 1 one that has been round for twenty years. */
  readonly wear: number;
  readonly variation: number;
}

/** A recording off the train's announcement tape, by the carriage's loudspeakers: hiss, an uneven speed, highs that come and go. */
export function tape(recording: Samples, { wear, variation }: Tape): Samples {
  const seed = variation >>> 0;
  const random = createRandom(seed);
  const before = samples(RUN_IN);
  const sound = new Float32Array(before + recording.length + samples(RUN_OUT));
  // The capstan runs a little out of true, and the tape shivers over the head.
  const wow = 0.0016 + 0.0052 * wear;
  const flutter = 0.0005 + 0.0014 * wear;
  const slip = drift(sound.length, seed, 21, 1.3);
  let at = 0;
  for (let n = before; n < sound.length && at < recording.length - 1; n++) {
    const t = n / VOICE_RATE;
    const i = Math.floor(at);
    const x = at - i;
    sound[n] = cubic(recording[i - 1] ?? 0, recording[i]!, recording[i + 1]!, recording[i + 2] ?? 0, x);
    at += 1 + wow * Math.sin(2 * Math.PI * 0.72 * t + 1) + wow * slip[n]!
      + flutter * Math.sin(2 * Math.PI * 9.3 * t);
  }
  levelled(sound, 0.25);
  const top = 4600 - 1300 * wear;
  through(sound, [new Filter('high', 200), new Filter('low', top), new Filter('peak', 2700, 0.7, 6 - 3 * wear)]);
  // Where the coating is thin the highs drop out, and a little of the level with them.
  const dull = new Filter('low', 1300);
  const thin = drift(sound.length, seed, 22, 5);
  const drive = 1.2 + 1.6 * wear;
  for (let n = 0; n < sound.length; n++) {
    const worn = wear * smoothstep(0.1, 0.7, thin[n]!);
    const without = dull.pass(sound[n]!);
    sound[n] = Math.tanh((sound[n]! + (without - sound[n]!) * 0.8 * worn) * (1 - 0.35 * worn) * drive);
  }
  through(sound, [new Filter('low', top), new Filter('high', 190)]);
  levelled(sound, LEVEL);
  addHiss(sound, LEVEL * decibels(-36 + 13 * wear), random.next);
  const heard = inCarriage(sound, 0.55);
  for (let n = 0; n < heard.length; n++) heard[n] = soften(heard[n]!);
  return heard;
}

/** The tape's own hiss, coming up as it starts to run and gone as it stops. */
function addHiss(sound: Samples, level: number, next: () => number): void {
  const high = new Filter('high', 900);
  const low = new Filter('low', 5000);
  const seconds = sound.length / VOICE_RATE;
  for (let n = 0; n < sound.length; n++) {
    const t = n / VOICE_RATE;
    const running = smoothstep(0, 0.3, t) * (1 - smoothstep(seconds - 0.4, seconds, t));
    sound[n]! += running * level * 2.4 * low.pass(high.pass(next() * 2 - 1));
  }
}

/** Reads between two samples, through the four around them. */
function cubic(a: number, b: number, c: number, d: number, x: number): number {
  return b + 0.5 * x * (c - a + x * (2 * a - 5 * b + 4 * c - d + x * (3 * (b - c) + d - a)));
}
