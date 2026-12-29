import { valueNoise1D } from '../sim/random';
import { approach, BandPass, noiseGain, runningGain, smoothstep, Softener, type Noise } from './dsp';
import { BRAKE, ROLLING } from './tone';

/** Filtered noise with a level that glides over each block. */
export class Hiss {
  private readonly filter: BandPass;
  private readonly white: number;
  private level = 0;

  constructor(hz: number, q: number, rate: number) {
    this.filter = new BandPass(hz, q, rate);
    this.white = noiseGain(rate);
  }

  add(out: Float32Array, noise: Noise, level: number): void {
    if (level === 0 && this.level === 0) return;
    const to = level * this.white;
    const step = (to - this.level) / out.length;
    for (let i = 0; i < out.length; i++) {
      this.level += step;
      out[i]! += this.filter.process(noise.next()) * this.level;
    }
    this.level = to < 1e-6 ? 0 : to;
  }
}

/**
 * The wheels' rolling through the floor, the shoes' rub and the brakes' sigh: noise, made as it
 * is needed, so that none of it comes round again.
 */
export class Rolling {
  private readonly middle = new Float32Array(128);
  private readonly side = new Float32Array(128);
  private readonly bands: readonly { readonly middle: Hiss; readonly side: Hiss }[];
  private readonly still: Hiss;
  private readonly rub: readonly Hiss[];
  private readonly sigh: Hiss;
  private readonly softMiddle: Softener;
  private readonly softSide: Softener;
  private readonly air: Hiss;
  private wasMoving = false;
  /** Time since the train came to a stand (s). */
  private stood = Infinity;
  private braking = 0;

  constructor(
    private readonly rate: number,
    private readonly seed: number,
    private readonly noise: Noise,
  ) {
    this.softMiddle = new Softener(ROLLING.soft, rate);
    this.softSide = new Softener(ROLLING.soft, rate);
    this.air = new Hiss(ROLLING.air.hz, ROLLING.air.q, rate);
    this.bands = ROLLING.bands.map((band) => ({
      middle: new Hiss(band.hz, band.q, rate),
      side: new Hiss(band.hz, band.q, rate),
    }));
    this.still = new Hiss(ROLLING.still.hz, ROLLING.still.q, rate);
    this.rub = BRAKE.rub.hz.map((hz) => new Hiss(hz, BRAKE.rub.q, rate));
    this.sigh = new Hiss(BRAKE.sigh.hz, BRAKE.sigh.q, rate);
  }

  /** Adds a block at a distance (m) and speed (m/s); `braking` is the brakes' share of full, 0–1. */
  add(left: Float32Array, right: Float32Array, distance: number, speed: number, braking: number): void {
    const { middle, side, noise } = this;
    const dt = left.length / this.rate;
    middle.fill(0);
    side.fill(0);
    const pace = runningGain(speed);
    // The slowest crawl is silent, whatever the powers below say.
    const moving = smoothstep(0, 1.2, speed);
    for (let i = 0; i < ROLLING.bands.length; i++) {
      const band = ROLLING.bands[i]!;
      const drift = band.drift * (2 * valueNoise1D(this.seed, 0x7011 + i, distance / band.wave) - 1);
      const level = moving * band.level * pace ** band.power * 10 ** (drift / 20);
      this.bands[i]!.middle.add(middle, noise, level);
      if (band.hz >= ROLLING.width.from) this.bands[i]!.side.add(side, noise, level * ROLLING.width.share);
    }
    this.still.add(middle, noise, ROLLING.still.level);
    for (let i = 0; i < left.length; i++) {
      middle[i] = this.softMiddle.process(middle[i]!);
      side[i] = this.softSide.process(side[i]!);
    }
    this.air.add(middle, noise, moving * ROLLING.air.level * pace ** ROLLING.air.power);

    this.braking += (braking - this.braking) * approach(dt, 0.3);
    const { rub, sigh } = BRAKE;
    const { below } = rub;
    // Pressed by the last few km/h, and gone as the wheels come to rest.
    const pressed = this.braking * (1 - smoothstep(below * 0.55, below * 1.3, speed)) * Math.sqrt(smoothstep(0, 1.1, speed));
    for (const hiss of this.rub) hiss.add(middle, noise, rub.level * pressed);

    if (speed > 0) this.stood = Infinity;
    else if (this.wasMoving) this.stood = 0;
    this.wasMoving = speed > 0;
    const t = this.stood - sigh.after;
    this.stood += dt;
    this.sigh.add(middle, noise, t > 0 && t < 12 * sigh.decay ? sigh.level * (1 - Math.exp(-t / sigh.attack)) * Math.exp(-t / sigh.decay) : 0);

    for (let i = 0; i < left.length; i++) {
      left[i]! += middle[i]! + side[i]!;
      right[i]! += middle[i]! - side[i]!;
    }
  }
}
