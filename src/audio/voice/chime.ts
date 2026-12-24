import { samples, type Samples } from './sound';
import { VOICE_RATE } from './voice';

/** Our own three notes: up a fifth and back a whole tone, left open. [seconds in, Hz, level] */
export const CHIME_NOTES = [[0, 440, 1], [0.34, 659.26, 0.9], [0.72, 587.33, 0.95]] as const;

/** A struck bar's overtones: [times the note, level, how long they ring (s)]. */
const PARTIALS = [[1, 1, 0.62], [2, 0.16, 0.4], [3.93, 0.2, 0.16], [9.1, 0.05, 0.05]] as const;

const LENGTH = 2.1;

/** The chime before an announcement, at VOICE_RATE. */
export function chime(): Samples {
  const out = new Float32Array(samples(LENGTH));
  for (const [start, hz, level] of CHIME_NOTES) {
    const from = samples(start);
    for (const [times, share, ring] of PARTIALS) {
      const step = (2 * Math.PI * hz * times) / VOICE_RATE;
      for (let n = from; n < out.length; n++) {
        const t = (n - from) / VOICE_RATE;
        const struck = Math.min(1, t / 0.003) * Math.min(1, (LENGTH - n / VOICE_RATE) / 0.2);
        out[n]! += 0.3 * level * share * struck * Math.exp(-t / ring) * Math.sin(step * (n - from));
      }
    }
  }
  return out;
}
