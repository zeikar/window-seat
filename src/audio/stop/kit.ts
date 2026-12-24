/* What the sounds of a stop are made with. Everything is made at STOP_RATE, before it is wanted. */

/** Samples a second: the doors' air and the cicadas reach to 12 kHz and more. */
export const STOP_RATE = 32000;

export const TAU = Math.PI * 2;

export type Samples = Float32Array<ArrayBuffer>;

/** Silence, `seconds` long. */
export function silence(seconds: number): Samples {
  return new Float32Array(samples(seconds));
}

export function samples(seconds: number): number {
  return Math.round(seconds * STOP_RATE);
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

/** A two-pole filter: below, above or around `hz` (a band keeps its level at the middle), or a peak of `db` there. */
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
    const w = (TAU * Math.min(hz, STOP_RATE * 0.47)) / STOP_RATE;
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

/** Adds `sound`, at `level`, to `out` from `at` seconds on; what falls outside is left out. */
export function mixInto(out: Samples, sound: Samples, at: number, level = 1): void {
  const from = samples(at);
  for (let n = Math.max(0, -from); n < sound.length && from + n < out.length; n++) out[from + n]! += sound[n]! * level;
}

/** Closes a loop: its last `seconds` are laid under its first, and cut off. */
export function looped(sound: Samples, seconds: number): Samples {
  const lap = samples(seconds);
  const length = sound.length - lap;
  const out = sound.slice(0, length);
  for (let n = 0; n < lap; n++) {
    const x = n / lap;
    out[n] = sound[n]! * Math.sqrt(x) + sound[length + n]! * Math.sqrt(1 - x);
  }
  return out;
}
