import { hash01 } from '../sim/random';
import { BandPass, runningGain, TAU, type Noise } from './dsp';
import { createPlace, Placed, placeAt } from './place';
import { EARS, KNOCK } from './tone';
import { AXLES } from './train';

const MODES = KNOCK.modes.length;
/** A knock is over after this many times its longest decay, the later ear's share with it. */
const RINGS_FOR = 9;

/**
 * One axle's knocks, at its place under the train: modes as decaying turning phasors, and a scuff of
 * noise. The next knock takes over from the last, which has long died away: joints are 25 m apart.
 */
class AxleVoice {
  /** Samples left to ring, and to wait before it begins. */
  private left = 0;
  private wait = 0;
  private readonly re = new Float64Array(MODES);
  private readonly im = new Float64Array(MODES);
  private readonly turnRe = new Float64Array(MODES);
  private readonly turnIm = new Float64Array(MODES);
  private struck = 0;
  private strike = 0;
  private scuff = 0;
  private scuffDecay = 0;
  private readonly bite: BandPass;
  private readonly placed: Placed;

  constructor(
    private readonly rate: number,
    private readonly seed: number,
    private readonly noise: Noise,
    private readonly index: number,
  ) {
    this.bite = new BandPass(KNOCK.scuff.hz, KNOCK.scuff.q, rate);
    this.placed = new Placed(placeAt(AXLES[index]!.offset, EARS.floorM, createPlace()), rate);
  }

  begin(joint: number, speed: number, wait: number): void {
    const { spread, second } = KNOCK;
    const axle = AXLES[this.index]!;
    const vary = (salt: number, share: number): number => 1 + share * (hash01(this.seed, joint, 0x6a00 + this.index * 32 + salt) - 0.5);
    const gain = runningGain(speed);
    const level = KNOCK.level * 10 ** (-axle.loss / 20) * gain * vary(0, spread.level) * (axle.second ? second.louder : 1);
    const pitch = vary(1, spread.pitch);
    // How bright the brightest mode is left: struck harder, or lost on the way.
    const top = gain ** KNOCK.harden * 10 ** ((-axle.loss * KNOCK.dulls) / 20) * (axle.second ? second.brighter : 1);
    let longest = 0;
    for (let m = 0; m < MODES; m++) {
      const mode = KNOCK.modes[m]!;
      const turn = (TAU * mode.hz * pitch) / this.rate;
      const shrink = Math.exp(-1 / (mode.decay * this.rate));
      this.re[m] = level * mode.level * top ** (m / (MODES - 1)) * vary(4 + m, spread.mode);
      this.im[m] = 0;
      this.turnRe[m] = Math.cos(turn) * shrink;
      this.turnIm[m] = Math.sin(turn) * shrink;
      longest = Math.max(longest, mode.decay);
    }
    this.struck = 0;
    // What comes from further off comes in softer.
    this.strike = 1 - Math.exp(-1 / (KNOCK.attack * (1 + axle.loss / 4) * vary(2, spread.attack) * this.rate));
    this.scuff = level * KNOCK.scuff.level * top * vary(3, spread.mode);
    this.scuffDecay = Math.exp(-1 / (KNOCK.scuff.decay * this.rate));
    this.wait = wait;
    this.left = Math.ceil((longest * RINGS_FOR + EARS.apart) * this.rate);
  }

  /** Adds the knock, if one rings, to both ears. */
  add(left: Float32Array, right: Float32Array): void {
    if (this.left <= 0) return;
    const { re, im, turnRe, turnIm } = this;
    const from = Math.min(this.wait, left.length);
    this.wait -= from;
    for (let i = from; i < left.length && this.left > 0; i++, this.left--) {
      let sum = 0;
      for (let m = 0; m < MODES; m++) {
        const a = re[m]!;
        const b = im[m]!;
        re[m] = a * turnRe[m]! - b * turnIm[m]!;
        im[m] = a * turnIm[m]! + b * turnRe[m]!;
        sum += b;
      }
      sum += this.bite.process(this.noise.next()) * this.scuff;
      this.scuff *= this.scuffDecay;
      this.struck += (1 - this.struck) * this.strike;
      this.placed.add(sum * this.struck, left, right, i);
    }
  }
}

/** The rail joints' knocks, axle by axle: each a little unlike the others. */
export class Knocks {
  private readonly voices: readonly AxleVoice[];

  constructor(rate: number, seed: number, noise: Noise) {
    this.voices = AXLES.map((_, index) => new AxleVoice(rate, seed, noise, index));
  }

  /** An axle (of AXLES) knocks at a joint, `wait` samples from now. */
  strike(axle: number, joint: number, speed: number, wait: number): void {
    if (AXLES[axle]!.loss <= KNOCK.faintest) this.voices[axle]!.begin(joint, speed, wait);
  }

  add(left: Float32Array, right: Float32Array): void {
    for (const voice of this.voices) voice.add(left, right);
  }
}
