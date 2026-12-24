import { createRandom } from '../../sim/random';
import { decibels, drift, Filter, inCarriage, levelled, samples, smoothstep, soften, through, type Samples } from './sound';
import { VOICE_RATE } from './voice';

/** How loud every announcement comes out (root mean square, full scale 1). */
export const LEVEL = 0.12;

/** How little the crew's mouths bother when the loudspeaker is at its most muffled. */
export const MUMBLE = 0.75;

/** The microphone is open this long before the first word and after the last (s). */
const OPEN_BEFORE = 0.32;
const OPEN_AFTER = 0.22;

export interface Loudspeaker {
  /** 0 is a decent microphone, 1 a fist round a bad one. */
  readonly muffle: number;
  readonly variation: number;
}

/**
 * A voice through the crew's microphone and the carriage's ceiling loudspeakers: a click, a
 * narrow band pushed too hard, hiss and hum while the line is open, and a click.
 */
export function loudspeaker(voice: Samples, { muffle, variation }: Loudspeaker): Samples {
  const random = createRandom(variation >>> 0);
  const before = samples(OPEN_BEFORE);
  const sound = new Float32Array(before + voice.length + samples(OPEN_AFTER));
  sound.set(voice, before);
  levelled(sound, 0.25);
  // The mouth comes nearer to the microphone and goes away again.
  const sway = 1 + 5 * muffle;
  const nearer = drift(sound.length, variation >>> 0, 11, 1.6);
  for (let n = 0; n < sound.length; n++) sound[n]! *= decibels(sway * nearer[n]!);
  const top = 3400 * (1650 / 3400) ** muffle;
  through(sound, [
    new Filter('high', 300 + 90 * muffle),
    new Filter('high', 280),
    new Filter('low', top),
    new Filter('peak', 1050 - 250 * muffle, 1.6, 4 + 4 * muffle),
    // A small cone is all edge, until a hand is over the microphone.
    new Filter('peak', 2300, 0.9, 8 * (1 - muffle)),
  ]);
  const drive = 1.6 + 6 * muffle ** 1.5;
  for (let n = 0; n < sound.length; n++) sound[n] = bend(sound[n]! * drive);
  through(sound, [new Filter('low', top), new Filter('high', 300)]);
  levelled(sound, LEVEL);

  addLine(sound, LEVEL * decibels(-34 + 10 * muffle), top, random.next);
  addClick(sound, samples(0.03), 0.5 + 0.4 * muffle, top, random.next);
  addClick(sound, sound.length - samples(0.05), 0.4 + 0.3 * muffle, top, random.next);
  const heard = inCarriage(sound, 0.55 + 0.45 * muffle);
  for (let n = 0; n < heard.length; n++) heard[n] = soften(heard[n]!);
  return heard;
}

/** Too much for the amplifier, one side sooner than the other. */
export function bend(x: number): number {
  return Math.tanh(x + 0.18) - Math.tanh(0.18);
}

/** The open line: hiss, and the hum of the carriage's own supply. */
function addLine(sound: Samples, level: number, top: number, next: () => number): void {
  const low = [new Filter('low', top * 1.1), new Filter('low', top * 1.1)] as const;
  const high = new Filter('high', 450);
  const seconds = sound.length / VOICE_RATE;
  for (let n = 0; n < sound.length; n++) {
    const t = n / VOICE_RATE;
    const open = smoothstep(0.03, 0.045, t) * (1 - smoothstep(seconds - 0.05, seconds - 0.03, t));
    const buzz = Math.sin(2 * Math.PI * 100 * t) + 0.6 * Math.sin(2 * Math.PI * 300 * t + 1) + 0.25 * Math.sin(2 * Math.PI * 500 * t + 2);
    sound[n]! += open * level * (3.2 * high.pass(low[1].pass(low[0].pass(next() * 2 - 1))) + 0.5 * buzz);
  }
}

/** A switch: the contact, and the loudspeaker's cone thrown by it. */
export function addClick(sound: Samples, at: number, strength: number, top: number, next: () => number): void {
  const low = new Filter('low', top);
  for (let n = 0; n < samples(0.05) && at + n < sound.length; n++) {
    const t = n / VOICE_RATE;
    const snap = (next() * 2 - 1) * Math.exp(-t / 0.0012);
    const thump = Math.sin(2 * Math.PI * 330 * t) * Math.exp(-t / 0.007);
    sound[at + n]! += low.pass(snap * 0.7 + thump * 0.6) * strength;
  }
}
