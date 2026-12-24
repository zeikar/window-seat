import { createRandom } from '../../sim/random';
import { Filter, looped, mixInto, samples, silence, smoothstep, STOP_RATE, TAU, through, type Samples } from './kit';

/* What is heard from the platform: its loudspeakers, the guard's whistle, the open air; and the chime over the doors. */

/** The platform's small horn loudspeakers: no low end, a nose of their own, driven a little hard, and more of them further along. */
export function platformSpeaker(sound: Samples): Samples {
  const out = sound.slice();
  through(out, [new Filter('high', 520, 0.8), new Filter('high', 380), new Filter('peak', 1750, 1.3, 6), new Filter('peak', 3100, 2.5, 5)]);
  for (let n = 0; n < out.length; n++) out[n] = Math.tanh(2.1 * out[n]! + 0.12) - Math.tanh(0.12);
  through(out, [new Filter('low', 4300), new Filter('low', 5200), new Filter('high', 430)]);
  const all = silence(sound.length / STOP_RATE + 0.35);
  mixInto(all, out, 0);
  const far = through(out.slice(), [new Filter('low', 2600)]);
  for (const [late, level] of [[0.071, 0.34], [0.118, 0.24], [0.193, 0.13], [0.262, 0.07]] as const) mixInto(all, far, late, level);
  return all;
}

/** The guard's whistle: two short pulls or a long one, a pea in it, from the end of the train. */
export function whistle(variation: number): Samples {
  const random = createRandom((variation ^ 0x71f3) >>> 0);
  const pulls = random.next() < 0.4 ? [[0, 0.17], [0.27, 0.36]] : [[0, 0.62]];
  const out = silence(0.95);
  const hz = random.range(2720, 2950);
  const pea = random.range(31, 39);
  for (const [at, seconds] of pulls as [number, number][]) {
    const first = samples(at);
    const air = new Filter('band', hz * 1.05, 3);
    let [one, two] = [0, 0];
    for (let n = 0; n < samples(seconds + 0.05) && first + n < out.length; n++) {
      const t = n / STOP_RATE;
      const blown = smoothstep(0, 0.022, t) * (1 - smoothstep(seconds - 0.03, seconds + 0.04, t));
      const roll = Math.sin(TAU * pea * t);
      const rise = 1 - 0.09 * Math.exp(-t / 0.02) + 0.012 * roll;
      one += (TAU * hz * rise) / STOP_RATE;
      two += (TAU * hz * 1.137 * rise) / STOP_RATE;
      const tone = Math.sin(one) + 0.55 * Math.sin(two) + 0.12 * Math.sin(2 * one);
      out[first + n]! += 0.4 * blown * (0.72 + 0.28 * roll) * tone + 0.5 * blown * air.pass(random.range(-1, 1));
    }
  }
  // Off the platform's roof and the houses behind.
  const dry = out.slice();
  for (const [late, level] of [[0.045, 0.2], [0.11, 0.14], [0.21, 0.07]] as const) mixInto(out, dry, late, level);
  return out;
}

/** Our own three notes over the doors, before they shut: up a fourth, and down a minor third. */
export const DOOR_CHIME = [[0, 880], [0.21, 1174.66], [0.42, 987.77]] as const;

export function doorChime(): Samples {
  const out = silence(1);
  for (const [at, hz] of DOOR_CHIME) {
    const first = samples(at);
    for (let n = 0; first + n < out.length; n++) {
      const t = n / STOP_RATE;
      const w = (TAU * hz * n) / STOP_RATE;
      const end = 1 - smoothstep(0.85, 1, at + t);
      out[first + n]! += 0.3 * end * (1 - Math.exp(-t / 0.004)) * Math.exp(-t / 0.17) * (Math.sin(w) + 0.22 * Math.sin(2 * w) + 0.1 * Math.sin(3 * w));
    }
  }
  return through(out, [new Filter('high', 500), new Filter('low', 4200), new Filter('peak', 2100, 1.2, 4)]);
}

/** The open air over the platform: hardly there, but gone when the doors are shut. */
export function openAir(variation: number, seconds: number): Samples {
  const random = createRandom((variation ^ 0x4cf5) >>> 0);
  const out = silence(seconds + 1.5);
  const leaves = silence(seconds + 1.5);
  for (let n = 0; n < out.length; n++) {
    out[n] = random.range(-1, 1);
    leaves[n] = random.range(-1, 1);
  }
  through(out, [new Filter('low', 330, 0.5), new Filter('high', 70)]);
  through(leaves, [new Filter('band', 2600, 0.5)]);
  const [slow, late] = [random.range(0.09, 0.15), random.range(0, TAU)];
  for (let n = 0; n < out.length; n++) {
    const t = n / STOP_RATE;
    const wind = 0.7 + 0.3 * Math.sin(TAU * slow * t + late) + 0.12 * Math.sin(TAU * slow * 3.7 * t);
    out[n] = 2.4 * out[n]! * wind + 0.16 * leaves[n]! * wind * wind;
  }
  return looped(out, 1.5);
}
