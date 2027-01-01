import { createRandom, type Random } from '../../sim/random';
import type { Season } from '../../sim/season';
import { LIFE } from '../../sim/seasonLife';
import { Filter, looped, samples, silence, smoothstep, STOP_RATE, TAU, through, type Samples } from './kit';

/*
 * What sings by a country station: the cicadas of a summer afternoon, the higurashi of its golden hour,
 * and the crickets of the dusk and the night; in another season those of them it has (sim/seasonLife.ts). Their pitches, paces and shapes were measured from recordings, of which nothing is kept.
 */

/** The hours by the names the passing day has for them (config.ts, DAY_STATIONS). */
export type Hour = 'day' | 'golden' | 'dusk' | 'night';

/** One singer, or a whole tree of them, and where: `along` the line and `out` beyond the platform's edge (m). */
export interface Singer {
  readonly sound: Samples;
  readonly along: number;
  readonly out: number;
  readonly level: number;
}

/** How long the singing runs before it comes round again (s). */
export const SONG_S = 14;
const LAP_S = 1.2;

/** The hour whose singers an hour of a season has: the crickets of autumn do not wait for the dusk. */
export const singsAs = (hour: Hour, season: Season): Hour => (season === 'autumn' && hour === 'golden' ? 'dusk' : hour);

export function insects(at: Hour, variation: number, season: Season = 'summer'): Singer[] {
  const hour = singsAs(at, season);
  const random = createRandom((variation ^ (hour === 'day' ? 0x1b873593 : 0x2c1b3c6d)) >>> 0);
  const song = (sing: (out: Samples, random: Random) => void): Samples => {
    const out = silence(SONG_S + LAP_S);
    sing(out, random);
    return looped(out, LAP_S);
  };
  const side = random.next() < 0.5 ? -1 : 1;
  /** One of a kind, as loud as the season has them, or none. */
  const one = (kind: 'cicadas' | 'higurashi' | 'crickets', sing: (out: Samples, random: Random) => void, along: number, out: number, level: number): Singer[] =>
    LIFE[kind][season] > 0 ? [{ sound: song(sing), along: side * along, out, level: level * LIFE[kind][season] }] : [];
  if (hour === 'day') return [...one('cicadas', fryer, 9, 11, 0.5), ...one('cicadas', fryer, -16, 14, 0.42), ...one('cicadas', tsukutsuku, -7, 9, 0.5)];
  if (hour === 'golden') return [...one('higurashi', eveningCicada, -14, 22, 0.5), ...one('higurashi', eveningCicada, 24, 30, 0.5), ...one('higurashi', eveningCicada, -45, 50, 0.5)];
  const crickets = [
    ...one('crickets', pineCricket, 8, 8, 0.62),
    ...one('crickets', pineCricket, -12, 10, 0.5),
    ...one('crickets', fieldCricket, -5, 6, 0.5),
    ...one('crickets', evenCricket, 3, 16, 0.24),
  ];
  // At dusk one of the higurashi is still up in the wood; by night there are only the crickets.
  return hour === 'dusk' ? [...crickets, ...one('higurashi', eveningCicada, -22, 40, 0.5)] : crickets;
}

/** Aburazemi, the large brown cicada: fat frying, all day long, round 4.6 kHz. */
function fryer(out: Samples, random: Random): void {
  for (let n = 0; n < out.length; n++) out[n] = random.range(-1, 1);
  const hz = random.range(4450, 4800);
  through(out, [new Filter('band', hz, 2.6), new Filter('band', hz * 1.02, 2.2)]);
  const pulse = random.range(188, 204);
  const [beat, swell, late] = [random.range(1.7, 2.3), random.range(0.11, 0.17), random.range(0, TAU)];
  let phase = 0;
  for (let n = 0; n < out.length; n++) {
    const t = n / STOP_RATE;
    phase += (TAU * pulse * (1 + 0.02 * Math.sin(TAU * 0.6 * t))) / STOP_RATE;
    const breath = 0.74 + 0.16 * Math.sin(TAU * beat * t + late) + 0.2 * Math.sin(TAU * swell * t + late * 2);
    out[n]! *= 2.7 * breath * (0.8 + 0.3 * Math.sin(phase) + 0.2 * Math.sin(2 * phase));
  }
}

/** Tsukutsukuboshi, the cicada of late summer: four quick notes, one drawn up, and a hiss, over and over; then a long hiss. */
function tsukutsuku(out: Samples, random: Random): void {
  const hiss = new Float32Array(out.length);
  let at = random.range(0.2, 0.9);
  while (at < out.length / STOP_RATE) {
    const times = random.int(5, 8);
    for (let i = 0; i < times; i++) {
      const loud = 0.55 + 0.45 * Math.min(1, i / 3);
      for (let k = 0; k < 4; k++) glide(out, at + 0.105 * k, 0.034, 1650, 2950, 0.55 * loud * (0.7 + 0.1 * k));
      glide(out, at + 0.42, 0.25, 1550, 3900, 0.8 * loud);
      gust(hiss, at + 0.68, 0.25, 0.5 * loud, random);
      at += random.range(1.08, 1.16);
    }
    gust(hiss, at, random.range(2.2, 3.2), 0.4, random);
    at += random.range(3.4, 4.6);
  }
  through(hiss, [new Filter('band', 9400, 1.1), new Filter('low', 12500)]);
  for (let n = 0; n < out.length; n++) out[n]! += hiss[n]!;
}

/** A note drawn upward, buzzing at the rate its drum is struck. */
function glide(out: Samples, at: number, seconds: number, from: number, to: number, level: number): void {
  const first = samples(at);
  const length = samples(seconds);
  let phase = 0;
  for (let n = 0; n < length && first + n < out.length; n++) {
    const x = n / length;
    phase += (TAU * from * (to / from) ** (x * x)) / STOP_RATE;
    const drum = 0.62 + 0.38 * Math.sin((TAU * 610 * n) / STOP_RATE);
    out[first + n]! += level * Math.sin(Math.PI * Math.min(1, x * 1.04)) ** 0.6 * drum * (0.62 * Math.sin(phase) + 0.3 * Math.sin(2 * phase + 1));
  }
}

function gust(out: Samples, at: number, seconds: number, level: number, random: Random): void {
  const first = samples(at);
  const length = samples(seconds);
  for (let n = 0; n < length && first + n < out.length; n++) {
    const t = n / STOP_RATE;
    const shape = smoothstep(0, 0.02, t) * (1 - smoothstep(seconds * 0.55, seconds, t));
    out[first + n]! += level * shape * (0.7 + 0.3 * Math.sin(TAU * 610 * t)) * random.range(-1, 1) * 2.2;
  }
}

/** Aomatsumushi, the green tree cricket of station trees: a trill at 4 kHz that swells for a second or two and stops short. */
function pineCricket(out: Samples, random: Random): void {
  const hz = random.range(3880, 4260);
  const trill = random.range(62, 70);
  let at = random.range(0, 0.8);
  while (at < out.length / STOP_RATE) {
    const seconds = random.range(0.95, 1.9);
    const first = samples(at);
    for (let n = 0; n < samples(seconds) && first + n < out.length; n++) {
      const t = n / STOP_RATE;
      const swell = smoothstep(0, seconds * 0.85, t) ** 1.3 * (1 - smoothstep(seconds - 0.02, seconds, t));
      const beat = Math.max(0, Math.sin(TAU * trill * t)) ** 1.5;
      const w = TAU * (hz + 30 * smoothstep(0, seconds, t)) * t;
      out[first + n]! += swell * beat * (Math.sin(w) + 0.42 * Math.sin(2 * w));
    }
    at += seconds + random.range(0.3, 1);
  }
}

/** Enma-korogi, the field cricket: three or four soft arcs, a rest, and again. */
function fieldCricket(out: Samples, random: Random): void {
  const hz = random.range(4400, 4620);
  let at = random.range(0, 0.9);
  while (at < out.length / STOP_RATE) {
    const arcs = random.int(3, 5);
    for (let k = 0; k < arcs; k++) {
      const first = samples(at + k * 0.107);
      const length = samples(0.062);
      let phase = 0;
      for (let n = 0; n < length && first + n < out.length; n++) {
        const x = n / length;
        phase += (TAU * (hz + 260 * Math.sin(Math.PI * x))) / STOP_RATE;
        out[first + n]! += (0.6 + 0.13 * k) * Math.sin(Math.PI * x) ** 1.3 * Math.sin(phase);
      }
    }
    at += arcs * 0.107 + random.range(0.55, 1.1);
  }
}

/** The even singing under the rest, from the grass far and near. */
function evenCricket(out: Samples, random: Random): void {
  for (let n = 0; n < out.length; n++) out[n] = random.range(-1, 1);
  through(out, [new Filter('band', 3880, 16), new Filter('band', 3900, 12)]);
  for (let n = 0; n < out.length; n++) {
    const t = n / STOP_RATE;
    out[n]! *= 7 * (0.7 + 0.3 * Math.sin(TAU * 20.5 * t)) * (0.85 + 0.15 * Math.sin(TAU * 0.4 * t));
  }
}

/** Higurashi, the cicada of dusk, far off in the wood: a bright note struck over and over, sinking and slowing as it goes. */
function eveningCicada(out: Samples, random: Random): void {
  let at = random.range(1, 3);
  while (at < out.length / STOP_RATE) {
    const top = random.range(4250, 4500);
    let t = 0;
    let gap = 0.1;
    const length = random.range(4.2, 5.6);
    while (t < length) {
      const x = t / length;
      const level = smoothstep(0, 0.12, x) * (1 - x) ** 0.7;
      const first = samples(at + t);
      const hz = top * (1 - 0.13 * x);
      let phase = 0;
      for (let n = 0; n < samples(gap * 1.5) && first + n < out.length; n++) {
        const s = n / STOP_RATE;
        phase += (TAU * hz * (1 - 0.35 * s)) / STOP_RATE;
        out[first + n]! += level * smoothstep(0, 0.006, s) * Math.exp(-s / 0.045) * (Math.sin(phase) + 0.12 * Math.sin(2 * phase));
      }
      t += gap;
      gap *= 1.012;
    }
    at += length + random.range(4, 7);
  }
}
