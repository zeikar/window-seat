import { createRandom, fractalNoise1D } from '../../sim/random';
import type { Speaker } from './speakers';
import { FRAME_S, type Tracks } from './tracks';

/*
 * The throat and the mouth: a buzz of glottal pulses and a little noise, sent through the
 * mouth's resonances one after another, with hisses added in front of the teeth.
 */

/** The rate everything the crew say is made at (Hz): their loudspeaker passes far less. */
export const VOICE_RATE = 16000;

const FRAME = Math.round(FRAME_S * VOICE_RATE);
const TAU = Math.PI * 2;

/** No throat holds a note still: how far its pitch strays, and how often (a second). */
const STRAY = 0.022;
const STRAY_HZ = 2.7;
/** Nor a mouth its place: how far its resonances stray, and how often. */
const RESTLESS = 0.03;
const RESTLESS_HZ = 4;
/** While the glottis is open the throat below it takes some of the lowest resonance away. */
const LEAK_HZ = 0.05;
const LEAK_WIDTH = 110;
/** The nose's own resonance (Hz), and how far from it the nose's shadow falls when it is open. */
const NOSE = 280;
const NOSE_SHADOW = 230;

/** A resonance: a two-pole filter with unit gain at 0 Hz, or its inverse, a notch. */
class Resonator {
  a = 1;
  b = 0;
  c = 0;
  private y1 = 0;
  private y2 = 0;

  /** Takes on another resonance's tuning. */
  as(other: Resonator): void {
    this.a = other.a;
    this.b = other.b;
    this.c = other.c;
  }

  tune(hz: number, width: number): void {
    const r = Math.exp((-Math.PI * width) / VOICE_RATE);
    this.c = -r * r;
    this.b = 2 * r * Math.cos((TAU * hz) / VOICE_RATE);
    this.a = 1 - this.b - this.c;
  }

  ring(x: number): number {
    const y = this.a * x + this.b * this.y1 + this.c * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }

  /** The other way round: takes the resonance out. */
  shadow(x: number): number {
    const y = (x - this.b * this.y1 - this.c * this.y2) / this.a;
    this.y2 = this.y1;
    this.y1 = x;
    return y;
  }
}

/** A band of noise, by the state-variable filter, which may move while it runs. */
class Band {
  private g = 0;
  private k = 1;
  private d = 1;
  private s1 = 0;
  private s2 = 0;

  tune(hz: number, width: number): void {
    this.g = Math.tan((Math.PI * Math.min(hz, VOICE_RATE * 0.46)) / VOICE_RATE);
    this.k = width / hz;
    this.d = 1 / (1 + this.g * (this.g + this.k));
  }

  pass(x: number): number {
    const v1 = this.d * (this.s1 + this.g * (x - this.s2));
    const v2 = this.s2 + this.g * v1;
    this.s1 = 2 * v1 - this.s1;
    this.s2 = 2 * v2 - this.s2;
    return v1 * this.k;
  }
}

/** The bright edge of the glottis snapping shut, without the aliasing a bare step would bring. */
function softStep(t: number): number {
  if (t >= 0 && t < 1) return -0.5 * (1 - t) * (1 - t);
  if (t < 0 && t > -1) return 0.5 * (1 + t) * (1 + t);
  return 0;
}

/** Speaks the movements in `tracks`: mono samples at VOICE_RATE. The same seed, the same sound. */
export function speakTracks(tracks: Tracks, speaker: Speaker, seed: number): Float32Array<ArrayBuffer> {
  const { pitch, voice, dark, breath, formants, nose, hissHz, hissWidth, hissLevel } = tracks;
  const { open, jitter, shimmer, breathy, damping } = speaker;
  const out = new Float32Array((tracks.frames - 1) * FRAME);
  const random = createRandom(seed);
  const [f1, f2, f3] = [new Resonator(), new Resonator(), new Resonator()];
  const [shut, ajar] = [new Resonator(), new Resonator()];
  const upper = speaker.upper.map(([hz, width]) => {
    const r = new Resonator();
    r.tune(hz, width);
    return r;
  });
  const nosePole = new Resonator();
  const noseZero = new Resonator();
  nosePole.tune(NOSE, 100);
  const low = new Band();
  const high = new Band();

  let phase = 0;
  let wobble = 1;
  let strength = 1;
  let tilt = 0;
  let puff = 0;
  let was = 0;
  let n = 0;
  for (let k = 0; k < tracks.frames - 1; k++) {
    const nasal = nose[k]!;
    const place = k * FRAME_S * RESTLESS_HZ;
    const first = formants[0][k]! * (1 + RESTLESS * (fractalNoise1D(seed, 6, place, 2) * 2 - 1));
    const width = 70 * damping + 60 * nasal + 500 * breath[k]!;
    shut.tune(first, width);
    ajar.tune(first * (1 + LEAK_HZ), width + LEAK_WIDTH);
    f2.tune(formants[1][k]! * (1 + RESTLESS * (fractalNoise1D(seed, 7, place, 2) * 2 - 1)), 90 * damping + 120 * nasal);
    f3.tune(formants[2][k]!, 140 * damping + 120 * nasal);
    noseZero.tune(NOSE + NOSE_SHADOW * nasal, 100);
    low.tune(hissHz[0][k]!, hissWidth[0][k]!);
    high.tune(hissHz[1][k]!, hissWidth[1][k]!);
    const stray = 1 + STRAY * (fractalNoise1D(seed, 5, k * FRAME_S * STRAY_HZ, 3) * 2 - 1);
    const closing = 1 - Math.exp((-TAU * dark[k]!) / VOICE_RATE);
    for (let i = 0; i < FRAME; i++, n++) {
      const x = i / FRAME;
      const loud = voice[k]! + (voice[k + 1]! - voice[k]!) * x;
      const step = ((pitch[k]! + (pitch[k + 1]! - pitch[k]!) * x) * wobble * stray) / VOICE_RATE;
      phase += step;
      if (phase >= 1) {
        phase -= 1;
        wobble = 1 + jitter * random.range(-1, 1);
        strength = 1 + shimmer * random.range(-1, 1);
      }
      // The air's flow through the glottis swells and is cut off: this is its rate of change.
      const u = phase / open;
      const pulse = (u < 1 ? u * (2 - 3 * u) : 0) + softStep((phase - open) / step);
      tilt += (pulse * strength * loud - tilt) * closing;
      const noise = random.range(-1, 1);
      // Breath rushes while the glottis is open.
      const airy = breath[k]! + (breath[k + 1]! - breath[k]!) * x + breathy * loud * (u < 1 ? 1 : 0.3);
      // It has no low end: a rush, not a rumble.
      const rush = noise * airy;
      puff += (rush - puff) * 0.35;
      let y = noseZero.shadow(nosePole.ring(tilt + rush - puff));
      f1.as(u < 1 && loud > 0.05 ? ajar : shut);
      y = f3.ring(f2.ring(f1.ring(y)));
      for (const r of upper) y = r.ring(y);
      const hissed =
        low.pass(noise) * (hissLevel[0][k]! + (hissLevel[0][k + 1]! - hissLevel[0][k]!) * x) +
        high.pass(noise) * (hissLevel[1][k]! + (hissLevel[1][k + 1]! - hissLevel[1][k]!) * x);
      // The lips take the lowest rumble off.
      const sum = y + hissed;
      out[n] = sum - was;
      was += (sum - was) * 0.05;
    }
  }
  return out;
}
