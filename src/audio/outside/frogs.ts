import { createRandom, type Random } from '../../sim/random';
import { TAU } from '../dsp';
import type { Loop } from './chorus';
import { looped, silence, STOP_RATE as LOOP_RATE, type Samples } from '../stop/kit';

/*
 * The tree frogs of a flooded paddy by night: each a rattle of quick pulses that swells and stops short, over
 * and over, now this one and now that, and behind them the whole field. Measured from recordings
 * of rice fields in Kyushu, of which nothing is kept.
 */

const SONG_S = 14;
const LAP_S = 0.6;

/** As many different songs: some of one frog and its neighbour, some of a field of them. */
export function frogs(seed: number): Loop[] {
  const random = createRandom((seed ^ 0x51ed270b) >>> 0);
  return [
    { sound: song((out) => { frog(out, random, 1, 0); frog(out, random, 0.45, 0); field(out, random, 0.35); }), level: 1 },
    { sound: song((out) => { frog(out, random, 1, 0); frog(out, random, 0.3, 0); field(out, random, 0.35); }), level: 0.9 },
    { sound: song((out) => field(out, random, 1)), level: 0.8 },
    { sound: song((out) => field(out, random, 1)), level: 0.8 },
  ];
}

/** A whole field of them, from so far off that it is one sound. */
export function fieldOfFrogs(seed: number): Samples {
  const random = createRandom((seed ^ 0x51ed270b) >>> 0);
  return song((out) => {
    field(out, random, 0.8);
    field(out, random, 0.8);
  });
}

function song(sing: (out: Samples) => void): Samples {
  const out = silence(SONG_S + LAP_S);
  sing(out);
  // A throat that small makes nothing low.
  let low = 0;
  for (let n = 0; n < out.length; n++) {
    low += (out[n]! - low) * 0.17;
    out[n]! -= low;
  }
  return looped(out, LAP_S);
}

/** One frog's night: calls of some twenty notes, and a rest between, longer or shorter. */
function frog(out: Float32Array, random: Random, level: number, from: number): void {
  const pitch = random.range(1330, 1640);
  const pulse = random.range(0.0056, 0.0071);
  const pace = random.range(0.235, 0.29);
  let at = from + random.range(0, 1.8);
  while (at < out.length / LOOP_RATE) {
    const notes = random.int(9, 26);
    for (let n = 0; n < notes; n++) {
      // It warms up over the first few.
      const loud = level * Math.min(1, 0.35 + 0.2 * n) * random.range(0.75, 1);
      note(out, random, at, random.range(0.085, 0.125), pitch * random.range(0.985, 1.015), pulse, loud);
      at += pace * random.range(0.93, 1.09);
    }
    at += random.range(0.7, 3.4);
  }
}

/** A rattle of pulses: each a short ring at two pitches, rising a little to the end, where it stops short. */
function note(out: Float32Array, random: Random, at: number, seconds: number, pitch: number, pulse: number, level: number): void {
  for (let t = 0; t < seconds; t += pulse * random.range(0.9, 1.1)) {
    const x = t / seconds;
    const loud = level * (0.25 + 0.75 * Math.min(1, x * 1.7)) * random.range(0.7, 1);
    const hz = pitch * (0.955 + 0.075 * x);
    const first = Math.round((at + t) * LOOP_RATE);
    const [a, b, late] = [random.range(0.4, 0.6), random.range(1, 1.35), random.range(0, TAU)];
    const high = random.range(2.02, 2.12);
    for (let n = 0; n < 0.012 * LOOP_RATE && first + n < out.length; n++) {
      if (first + n < 0) continue;
      const s = n / LOOP_RATE;
      const ring = Math.exp(-s / 0.0021) * Math.min(1, s / 0.0003);
      out[first + n]! += loud * ring * (a * Math.sin(TAU * hz * s + late) + b * Math.exp(-s / 0.006) * Math.sin(TAU * hz * high * s + late * 2));
    }
  }
}

/** A field of them, farther than one can be told from the next. */
function field(out: Float32Array, random: Random, level: number): void {
  for (let n = 0; n < 16; n++) frog(out, random, level * 0.3 * random.range(0.35, 1), random.range(-3, 0));
}
