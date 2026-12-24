import { fractalNoise1D } from '../../sim/random';
import { VOICE_RATE } from './voice';

/* Parts the loudspeaker and the radio share. All run at VOICE_RATE. */

export type Samples = Float32Array<ArrayBuffer>;

/** Samples in `seconds`. */
export function samples(seconds: number): number {
  return Math.round(seconds * VOICE_RATE);
}

export function decibels(db: number): number {
  return 10 ** (db / 20);
}

/** 0 up to `a`, 1 from `b`, smooth between. */
export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}

type Shape = 'low' | 'high' | 'band' | 'peak';

/** A two-pole filter: below, above or around `hz`, or a peak of `db` there. */
export class Filter {
  private readonly b0: number;
  private readonly b1: number;
  private readonly b2: number;
  private readonly a1: number;
  private readonly a2: number;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(shape: Shape, hz: number, q = Math.SQRT1_2, db = 0) {
    const w = (2 * Math.PI * Math.min(hz, VOICE_RATE * 0.48)) / VOICE_RATE;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const gain = 10 ** (db / 40);
    const [b0, b1, b2, a0, a2] =
      shape === 'low' ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, 1 - alpha]
      : shape === 'high' ? [(1 + cos) / 2, -1 - cos, (1 + cos) / 2, 1 + alpha, 1 - alpha]
      : shape === 'band' ? [alpha, 0, -alpha, 1 + alpha, 1 - alpha]
      : [1 + alpha * gain, -2 * cos, 1 - alpha * gain, 1 + alpha / gain, 1 - alpha / gain];
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = a2 / a0;
  }

  pass(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Runs `sound` through `filters`, in place. */
export function through(sound: Samples, filters: readonly Filter[]): Samples {
  for (const filter of filters) for (let n = 0; n < sound.length; n++) sound[n] = filter.pass(sound[n]!);
  return sound;
}

/** A slow, aimless drift between -1 and 1, `hz` turns a second, for each sample of a sound. */
export function drift(length: number, seed: number, salt: number, hz: number): Samples {
  const out = new Float32Array(length);
  let from = fractalNoise1D(seed, salt, 0, 2);
  for (let n = 0; n < length; n += DRIFT_STEP) {
    const to = fractalNoise1D(seed, salt, ((n + DRIFT_STEP) / VOICE_RATE) * hz, 2);
    for (let i = 0; i < DRIFT_STEP && n + i < length; i++) out[n + i] = (from + ((to - from) * i) / DRIFT_STEP) * 2 - 1;
    from = to;
  }
  return out;
}

const DRIFT_STEP = 64;

/** The root mean square of a sound where it is not silent: its stretches of 50 ms within 25 dB of the loudest. */
export function loudness(sound: Samples): number {
  const size = samples(0.05);
  const powers: number[] = [];
  for (let from = 0; from < sound.length; from += size) {
    const to = Math.min(sound.length, from + size);
    let sum = 0;
    for (let n = from; n < to; n++) sum += sound[n]! ** 2;
    powers.push(sum / (to - from));
  }
  const floor = powers.reduce((a, b) => Math.max(a, b), 0) * 10 ** -2.5;
  const heard = powers.filter((p) => p > floor);
  return heard.length === 0 ? 0 : Math.sqrt(heard.reduce((a, b) => a + b, 0) / heard.length);
}

/** Scales `sound`, in place, to `level` (see {@link loudness}). */
export function levelled(sound: Samples, level: number): Samples {
  const now = loudness(sound);
  if (now === 0) return sound;
  for (let n = 0; n < sound.length; n++) sound[n]! *= level / now;
  return sound;
}

/** The loudest anything comes out: room is left for what resampling and coding add. */
const CEILING = 0.82;
const KNEE = 0.5;

/** Bends what passes the knee so that nothing reaches the ceiling. */
export function soften(x: number): number {
  const a = Math.abs(x);
  const room = CEILING - KNEE;
  return a <= KNEE ? x : Math.sign(x) * (KNEE + room * Math.tanh((a - KNEE) / room));
}

/** Puts sounds one after another, `gap` seconds apart, or that far into one another where it is negative. */
export function join(sounds: readonly Samples[], gap: number): Samples {
  const between = samples(gap);
  const out = new Float32Array(sounds.reduce((sum, s) => sum + s.length + between, -between));
  let at = 0;
  for (const sound of sounds) {
    for (let n = 0; n < sound.length; n++) out[at + n]! += sound[n]!;
    at += sound.length + between;
  }
  return out;
}

/** The carriage's own echo: short, soon dull, the ceiling's other loudspeakers a moment behind. */
export function inCarriage(sound: Samples, wet: number): Samples {
  const out = new Float32Array(sound.length + samples(ECHO_TAIL));
  for (const [seconds, level] of OTHER_SPEAKERS) {
    const late = samples(seconds);
    for (let n = 0; n < sound.length; n++) out[n + late]! += sound[n]! * level * wet;
  }
  const dry = out.slice();
  for (const seconds of ECHO_PATHS) {
    const line = new Float32Array(samples(seconds));
    const back = 10 ** ((-3 * seconds) / ECHO_DECAY);
    let dull = 0;
    for (let n = 0, at = 0; n < out.length; n++, at = at + 1 === line.length ? 0 : at + 1) {
      const heard = line[at]!;
      dull += (heard - dull) * 0.55;
      line[at] = dry[n]! + dull * back;
      out[n]! += heard * 0.3 * wet;
    }
  }
  for (let n = 0; n < sound.length; n++) out[n]! += sound[n]!;
  return out;
}

/** How late (s) and how loud the loudspeakers further along the ceiling are. */
const OTHER_SPEAKERS = [[0.0083, 0.5], [0.0131, 0.36], [0.0217, 0.24]] as const;
/** The lengths of the echo's ways round the carriage (s): no two share a beat. */
const ECHO_PATHS = [0.0171, 0.0213, 0.0267, 0.0331] as const;
/** How long the echo takes to die (s), and how long it is followed. */
const ECHO_DECAY = 0.28;
const ECHO_TAIL = 0.3;
