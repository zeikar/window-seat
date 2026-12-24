import { createRandom } from '../../sim/random';
import { decibels, drift, Filter, inCarriage, levelled, loudness, samples, smoothstep, soften, through, type Samples } from './sound';
import { VOICE_RATE } from './voice';

/** How loud every announcement comes out (root mean square, full scale 1). */
export const LEVEL = 0.12;

/** How little the crew's mouths bother when the loudspeaker is at its most muffled. */
export const MUMBLE = 0.35;

/** The microphone is open this long before the first word and after the last (s): between these. */
const OPEN_BEFORE = [0.2, 0.5] as const;
const OPEN_AFTER = [0.07, 0.28] as const;

export interface Loudspeaker {
  /** 0 is a decent microphone, 1 a fist round a bad one. */
  readonly muffle: number;
  readonly variation: number;
  /** The train is under way, and its rumble gets into the open microphone. */
  readonly rolling?: boolean;
}

/**
 * A voice through the crew's microphone and the carriage's ceiling loudspeakers. The switch clicks; the
 * mouth is too close to the microphone, which booms and is driven a little too hard, the cab's rumble
 * with it; and the cone it comes out of is the size of a hand, with a ring of its own and no low end.
 */
export function loudspeaker(voice: Samples, { muffle, variation, rolling = false }: Loudspeaker): Samples {
  const random = createRandom(variation >>> 0);
  const before = samples(random.range(...OPEN_BEFORE));
  const sound = new Float32Array(before + voice.length + samples(random.range(...OPEN_AFTER)));
  sound.set(voice, before);
  levelled(sound, 0.25);
  // The mouth comes nearer to the microphone and goes away again.
  const sway = 1 + 5 * muffle;
  const nearer = drift(sound.length, variation >>> 0, 11, 1.6);
  for (let n = 0; n < sound.length; n++) sound[n]! *= decibels(sway * nearer[n]!);
  // Close to, the low end swells.
  through(sound, [new Filter('peak', 210, 0.7, 2), new Filter('high', 130)]);
  addCab(sound, 0.25 * decibels(rolling ? -22 : -34), random.next);
  const top = 3600 * (2100 / 3600) ** muffle;
  through(sound, [new Filter('low', top), new Filter('peak', 1000, 0.8, 5)]);
  const drive = 1.5 + 2.5 * muffle ** 1.5;
  for (let n = 0; n < sound.length; n++) sound[n] = bend(sound[n]! * drive);
  through(sound, [
    new Filter('high', CONE_HZ, 0.9),
    new Filter('high', 300),
    new Filter('peak', CONE_HZ * 1.25, 3, 4),
    new Filter('peak', 1500, 2.5, -3),
    // A small cone is all edge, until a hand is over the microphone.
    new Filter('peak', 2350, 2, 10 - 7 * muffle),
    new Filter('low', top),
  ]);
  even(sound);
  levelled(sound, LEVEL);

  addLine(sound, LEVEL * decibels(-34 + 8 * muffle), top, random.next);
  const press = 0.6 + 0.4 * random.next();
  addClick(sound, samples(0.03), 0.6 * press, top, random.next);
  addClick(sound, samples(0.03 + random.range(0.012, 0.03)), press, top, random.next);
  const release = sound.length - samples(0.05);
  addClick(sound, release, 0.9 * press, top, random.next);
  addClick(sound, release + samples(random.range(0.008, 0.018)), 0.4 * press, top, random.next);
  const heard = inCarriage(sound, 0.55 + 0.45 * muffle);
  for (let n = 0; n < heard.length; n++) heard[n] = soften(heard[n]!);
  return heard;
}

/** The amplifier's own hand on the volume: what of a difference in loudness it takes away (share), and the most it adds (dB). */
const EVENED = 0.75;
const ADDS_DB = 10;

/**
 * Turns soft words up and loud ones down, in place, as a carriage's amplifier does. It goes by what carries over
 * the train, not by the boom under it, and lets the open microphone alone between the words.
 */
function even(sound: Samples): void {
  const carries = through(sound.slice(), [new Filter('high', 700), new Filter('high', 700)]);
  const usual = loudness(carries);
  if (usual === 0) return;
  const soft = usual * decibels(-ADDS_DB / EVENED);
  // The power of the 0.24 s around each sample.
  const half = samples(0.12);
  let sum = 0;
  for (let n = -half; n < sound.length; n++) {
    if (n + half < sound.length) sum += carries[n + half]! ** 2;
    if (n - half > 0) sum -= carries[n - half - 1]! ** 2;
    if (n < 0) continue;
    const level = Math.sqrt(Math.max(0, sum) / (2 * half + 1));
    sound[n]! *= (usual / Math.max(level, soft)) ** EVENED * Math.min(1, level / soft);
  }
}

/** Below this the cone hardly moves the air, and a little above it it rings (Hz). */
const CONE_HZ = 380;

/** The rumble of the train under the cab floor, as loud as the open microphone hears it. */
function addCab(sound: Samples, level: number, next: () => number): void {
  const rumble = new Float32Array(sound.length);
  for (let n = 0; n < rumble.length; n++) rumble[n] = next() * 2 - 1;
  through(rumble, [new Filter('low', 420), new Filter('low', 900), new Filter('high', 120)]);
  levelled(rumble, level);
  const seconds = sound.length / VOICE_RATE;
  for (let n = 0; n < sound.length; n++) sound[n]! += rumble[n]! * open(n / VOICE_RATE, seconds);
}

/** 1 while the line is open, 0 before its first click and after its last. */
function open(t: number, seconds: number): number {
  return smoothstep(0.03, 0.045, t) * (1 - smoothstep(seconds - 0.05, seconds - 0.03, t));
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
    const buzz = Math.sin(2 * Math.PI * 100 * t) + 0.6 * Math.sin(2 * Math.PI * 300 * t + 1) + 0.25 * Math.sin(2 * Math.PI * 500 * t + 2);
    sound[n]! += open(t, seconds) * level * (3.2 * high.pass(low[1].pass(low[0].pass(next() * 2 - 1))) + 0.5 * buzz);
  }
}

/** A switch: the contact, and the loudspeaker's cone thrown by it. */
export function addClick(sound: Samples, at: number, strength: number, top: number, next: () => number): void {
  const low = new Filter('low', top);
  for (let n = 0; n < samples(0.05) && at + n < sound.length; n++) {
    const t = n / VOICE_RATE;
    const snap = (next() * 2 - 1) * Math.exp(-t / 0.0012);
    const thump = Math.sin(2 * Math.PI * CONE_HZ * t) * Math.exp(-t / 0.007);
    sound[at + n]! += low.pass(snap * 0.7 + thump * 0.6) * strength;
  }
}
