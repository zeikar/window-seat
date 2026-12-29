import { swayGain } from '../sim/sway';
import { GROWTH } from './tone';

// Small signal-processing parts the train's voices share. Pure and allocation-free once made.

export const TAU = Math.PI * 2;

/** Endless white noise in [-1, 1): xorshift32, whose period is a day of samples, so it never loops. */
export class Noise {
  private state: number;

  constructor(seed: number) {
    this.state = seed | 0 || 0x9e3779b9 | 0;
  }

  next(): number {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x;
    return x / 2147483648;
  }
}

/** The rate (Hz) the levels in both tone.ts are measured at. Another device's must sound as loud. */
export const VOICED_RATE = 48_000;

/**
 * What makes a sound's white noise ({@link Noise}) as loud at any rate, 1 at VOICED_RATE. It spreads its power evenly up to
 * half the rate, so the faster the samples come, the less of it falls in a band that is told in Hz.
 * It goes with noise that is made anew for each sample (or each block) and then filtered; not with noise that picks a
 * number, nor with a drop's single blow, nor with what is set to a level of its own after the filter.
 */
export function noiseGain(rate: number): number {
  return Math.sqrt(rate / VOICED_RATE);
}

/** A band-pass filter with unit gain at its centre (the state-variable form, stable while it moves). */
export class BandPass {
  private g = 0;
  private k = 0;
  private a1 = 0;
  private s1 = 0;
  private s2 = 0;

  constructor(hz: number, q: number, sampleRate: number) {
    this.tune(hz, q, sampleRate);
  }

  /** Moves it to another band, whatever rings in it going on. */
  tune(hz: number, q: number, sampleRate: number): void {
    this.g = Math.tan((Math.PI * Math.min(hz, sampleRate * 0.45)) / sampleRate);
    this.k = 1 / q;
    this.a1 = 1 / (1 + this.g * (this.g + this.k));
  }

  process(x: number): number {
    const v1 = this.a1 * (this.s1 + this.g * (x - this.s2));
    const v2 = this.s2 + this.g * v1;
    this.s1 = 2 * v1 - this.s1;
    this.s2 = 2 * v2 - this.s2;
    return v1 * this.k;
  }
}

/** Takes the top off a sound: two poles in a row, 12 dB an octave above `hz`. */
export class Softener {
  private readonly share: number;
  private a = 0;
  private b = 0;

  constructor(hz: number, sampleRate: number) {
    this.share = approach(1 / sampleRate, 1 / (TAU * hz));
  }

  process(x: number): number {
    this.a += (x - this.a) * this.share;
    this.b += (this.a - this.b) * this.share;
    return this.b;
  }
}

/** 0 up to `a`, 1 from `b`, smooth between. */
export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}

/** How loud the train runs at a speed (m/s): 0 standing, 1 at a cruise. */
export function runningGain(speed: number): number {
  return swayGain(speed) ** GROWTH;
}

/** The share of the way to its goal a smoothed value goes in `dt`, with time constant `tau`. */
export function approach(dt: number, tau: number): number {
  return 1 - Math.exp(-dt / tau);
}

export interface Resonance {
  readonly hz: number;
  readonly width: number;
  readonly gain: number;
}

/**
 * How strongly a tone at `hz` made in the motor reaches the seat: case and floor sing at their
 * resonances, and `between` them less; the case radiates little below `low`, and the floor lets little
 * above `high` through.
 */
export function throughFloor(hz: number, resonances: readonly Resonance[], between: number, low: number, high: number): number {
  let sing = between;
  for (const r of resonances) {
    const x = (hz - r.hz) / r.width;
    sing += r.gain / (1 + x * x);
  }
  const l = (hz / low) ** 2;
  const h = (hz / high) ** 2;
  return (sing * l) / ((1 + l) * (1 + h * h));
}
