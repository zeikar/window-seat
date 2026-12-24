import { createRandom, type Random } from '../../sim/random';
import { BandPass, Noise, smoothstep } from '../dsp';
import type { Loop } from './chorus';
import { looped, silence, STOP_RATE as LOOP_RATE, type Samples } from '../stop/kit';

/*
 * Small waves on a sand beach: every nine seconds or so one stands up, falls over along a length of the
 * shore, and runs up the sand and back with a hiss. Measured from recordings of Sagami Bay, of which nothing is kept.
 */

const SONG_S = 27;
const LAP_S = 3;
const WAVES = 3;

/** Songs of one stretch of shore each; the shore is many of them, none in step. */
export function surf(seed: number): Loop[] {
  const random = createRandom((seed ^ 0x3ad8025f) >>> 0);
  return [0, 1, 2].map((n) => ({ sound: shore(random, seed + n), level: 1 }));
}

/** The body of a wave's noise, low to high, and how much later and longer the higher part of it lives. */
const BANDS = [
  { hz: 95, q: 0.8, level: 1.9, late: 0, lasts: 0.75 },
  { hz: 230, q: 0.7, level: 1.45, late: 0.02, lasts: 0.95 },
  { hz: 560, q: 0.7, level: 0.8, late: 0.05, lasts: 1.05 },
  { hz: 1350, q: 0.7, level: 0.33, late: 0.1, lasts: 1.3 },
  { hz: 3300, q: 0.9, level: 0.14, late: 0.18, lasts: 1.9 },
] as const;

function shore(random: Random, seed: number): Samples {
  const out = silence(SONG_S + LAP_S);
  const waves = Array.from({ length: WAVES + 1 }, (_, n) => ({
    at: ((n + random.range(-0.16, 0.16)) * SONG_S) / WAVES + 0.8,
    loud: random.range(0.6, 1),
    falls: random.range(0.22, 0.8),
    lasts: random.range(0.8, 1.25),
  }));
  BANDS.forEach(({ hz, q, level, late, lasts }, b) => {
    const noise = new Noise(seed * 31 + b + 1);
    const band = new BandPass(hz, q, LOOP_RATE);
    // The foam's own grain: it is never even.
    let grain = 0;
    for (let n = 0; n < out.length; n++) {
      const t = n / LOOP_RATE;
      let swell = 0.085;
      for (const wave of waves) {
        const s = t - wave.at - late * 2;
        if (s < -2.5) continue;
        const dies = lasts * wave.lasts;
        // It gathers, then falls over at once, and runs out.
        swell += wave.loud * (s < 0 ? 0.16 * smoothstep(-2.5, 0, s) : smoothstep(-0.02, wave.falls, s) * Math.exp(-Math.max(0, s - wave.falls) / dies) + 0.16 * Math.exp(-s));
      }
      const x = noise.next();
      grain += (x - grain) * 0.0009;
      out[n]! += band.process(x) * level * swell * (1 + 9 * grain);
    }
  });
  return looped(out, LAP_S);
}
