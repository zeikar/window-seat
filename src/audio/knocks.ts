import { AXLE_OFFSETS, AXLE_WEIGHTS } from '../sim/sway';
import { hash01 } from '../sim/random';
import { BandPass, runningGain, TAU, type Noise } from './dsp';
import { KNOCK } from './tone';

const MODES = KNOCK.modes.length;
/** Knocks that may ring at once: a carriage's four axles and the four before them. */
const VOICES = 8;
/** A knock is over after this many times its longest decay. */
const RINGS_FOR = 7;

/** One knock ringing: its modes as decaying turning phasors, and its scuff of noise. */
class Voice {
  /** Samples left to ring, and to wait before it begins. */
  left = 0;
  wait = 0;
  private readonly re = new Float64Array(MODES);
  private readonly im = new Float64Array(MODES);
  private readonly turnRe = new Float64Array(MODES);
  private readonly turnIm = new Float64Array(MODES);
  private struck = 0;
  private strike = 0;
  private scuff = 0;
  private scuffDecay = 0;
  private leftEar = 0;
  private rightEar = 0;
  private readonly rub: BandPass;

  constructor(private readonly rate: number) {
    this.rub = new BandPass(KNOCK.scuff.hz, KNOCK.scuff.q, rate);
  }

  begin(seed: number, axle: number, joint: number, speed: number, wait: number): void {
    const { spread } = KNOCK;
    const vary = (salt: number, share: number): number => 1 + share * (hash01(seed, joint, 0x6a00 + axle * 32 + salt) - 0.5);
    const gain = runningGain(speed);
    const rear = AXLE_OFFSETS[axle]! < 0 ? 1 : 0;
    const level = KNOCK.level * AXLE_WEIGHTS[axle]! * gain * vary(0, spread.level);
    const pitch = KNOCK.pitch[axle]! * vary(1, spread.pitch);
    let longest = 0;
    for (let m = 0; m < MODES; m++) {
      const mode = KNOCK.modes[m]!;
      const bright = gain ** ((KNOCK.harden * 2 * m) / (MODES - 1));
      const turn = (TAU * mode.hz * pitch) / this.rate;
      const shrink = Math.exp(-1 / (mode.decay * this.rate));
      this.re[m] = level * mode.level * bright * vary(4 + m, spread.mode);
      this.im[m] = 0;
      this.turnRe[m] = Math.cos(turn) * shrink;
      this.turnIm[m] = Math.sin(turn) * shrink;
      longest = Math.max(longest, mode.decay);
    }
    this.struck = 0;
    this.strike = 1 - Math.exp(-1 / (KNOCK.attack[rear]! * vary(2, spread.attack) * this.rate));
    this.scuff = level * KNOCK.scuff.level * gain * vary(3, spread.mode);
    this.scuffDecay = Math.exp(-1 / (KNOCK.scuff.decay * this.rate));
    // The front bogie is to the left, where the train is bound; the ears are not far apart.
    const side = Math.max(-1, Math.min(1, AXLE_OFFSETS[axle]! / 14)) * 0.35;
    this.leftEar = 1 + side;
    this.rightEar = 1 - side;
    this.wait = wait;
    this.left = Math.ceil(longest * RINGS_FOR * this.rate);
  }

  /** Adds the knock to both ears. */
  add(left: Float32Array, right: Float32Array, noise: Noise): void {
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
      sum += this.rub.process(noise.next()) * this.scuff;
      this.scuff *= this.scuffDecay;
      this.struck += (1 - this.struck) * this.strike;
      sum *= this.struck;
      left[i]! += sum * this.leftEar;
      right[i]! += sum * this.rightEar;
    }
  }
}

/** The rail joints' knocks: each rings by itself, a little unlike the others. */
export class Knocks {
  private readonly voices: readonly Voice[];
  private next = 0;

  constructor(
    rate: number,
    private readonly seed: number,
    private readonly noise: Noise,
  ) {
    this.voices = Array.from({ length: VOICES }, () => new Voice(rate));
  }

  /** An axle knocks at a joint, `wait` samples from now. */
  strike(axle: number, joint: number, speed: number, wait: number): void {
    this.voices[this.next]!.begin(this.seed, axle, joint, speed, wait);
    this.next = (this.next + 1) % VOICES;
  }

  add(left: Float32Array, right: Float32Array): void {
    for (const voice of this.voices) if (voice.left > 0) voice.add(left, right, this.noise);
  }
}
