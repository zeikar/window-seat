import { hash01 } from '../sim/random';
import { BandPass, noiseGain, runningGain, Softener, TAU, type Noise } from './dsp';
import { createPlace, Placed, placeAt, type Placing } from './place';
import { EARS, KNOCK, type Blow } from './tone';
import { AXLES, type HeardAxle } from './train';

const MODES = KNOCK.modes.length;
const BURSTS = KNOCK.bursts.length;
/** A knock is over after this many times its longest decay, the later ear's share with it. */
const RINGS_FOR = 9;
const LONGEST = Math.max(...[...KNOCK.modes, ...KNOCK.bursts].map((part) => part.decay));
/** A burst's band is an octave or so, cut twice over so that it stays there. */
const BURST_Q = 1.2;

/** How far up a part of the knock lies: 0 at the lowest body note, 1 where little is left. */
const LOWEST = KNOCK.modes[0]!.hz;
const HIGHEST = 4000;
const heightOf = (hz: number): number => Math.min(1, Math.max(0, Math.log(hz / LOWEST) / Math.log(HIGHEST / LOWEST)));

/**
 * One axle's knocks, put where `placed` has them: modes as decaying turning phasors, and bursts of
 * noise. The next knock takes over from the last, which has long died away: joints are 50 m apart, and a
 * turnout's strikes some 10 m.
 */
export class AxleVoice {
  /** Samples left to ring, and to wait before it begins. */
  private left = 0;
  private wait = 0;
  private readonly re = new Float64Array(MODES);
  private readonly im = new Float64Array(MODES);
  private readonly turnRe = new Float64Array(MODES);
  private readonly turnIm = new Float64Array(MODES);
  private readonly bursts: readonly BandPass[];
  private readonly again: readonly BandPass[];
  private readonly burst = new Float64Array(BURSTS);
  private readonly burstDecay: Float64Array;
  /** The swelling, in two stages: it sets on without a corner. */
  private swell = 0;
  private struck = 0;
  private readonly strike: number;
  private readonly white: number;
  private readonly lid: Softener;

  constructor(
    private readonly rate: number,
    private readonly seed: number,
    private readonly noise: Noise,
    /** Its number in its train. */
    private readonly index: number,
    private readonly axle: Pick<HeardAxle, 'loss' | 'second'>,
    private readonly placed: Placing,
  ) {
    this.bursts = KNOCK.bursts.map((part) => new BandPass(part.hz, BURST_Q, rate));
    this.again = KNOCK.bursts.map((part) => new BandPass(part.hz, BURST_Q, rate));
    this.burstDecay = Float64Array.from(KNOCK.bursts, (part) => Math.exp(-1 / (part.decay * rate)));
    this.white = noiseGain(rate);
    // What comes from further off comes in softer.
    this.strike = 1 - Math.exp(-1 / (KNOCK.attack * (1 + axle.loss / 12) * rate));
    this.lid = new Softener(KNOCK.soft, rate);
  }

  /** `blow`: what is struck, against a rail joint; `dry`: how loud a blow is now, against one on a dry rail. */
  begin(joint: number, speed: number, wait: number, blow: Blow, dry = 1): void {
    const { spread, second } = KNOCK;
    const { axle } = this;
    const hash = (salt: number): number => hash01(this.seed, joint, 0x6a00 + salt) - 0.5;
    const own = (salt: number): number => hash(32 + this.index * 32 + salt);
    const gain = runningGain(speed);
    const db = blow.db + blow.spread * hash(0) + spread.blow * own(0) - axle.loss;
    const level = KNOCK.level * 10 ** (db / 20) * gain * (axle.second ? second.louder : 1) * dry;
    const pitch = 1 + spread.pitch * own(1);
    // How bright the brightest part is left: struck harder, or lost on the way.
    const top = blow.brighter * gain ** KNOCK.harden * 10 ** ((-axle.loss * KNOCK.dulls) / 20) * (axle.second ? second.brighter : 1);
    for (let m = 0; m < MODES; m++) {
      const mode = KNOCK.modes[m]!;
      const turn = (TAU * mode.hz * pitch) / this.rate;
      const shrink = Math.exp(-1 / (mode.decay * this.rate));
      const share = own(2 + m);
      // Struck now from above, now from below: no two knocks add their notes up alike.
      this.re[m] = level * mode.level * top ** heightOf(mode.hz) * (1 + spread.part * share) * (own(14 + m) < 0 ? -1 : 1);
      this.im[m] = 0;
      this.turnRe[m] = Math.cos(turn) * shrink;
      this.turnIm[m] = Math.sin(turn) * shrink;
    }
    for (let b = 0; b < BURSTS; b++) {
      const part = KNOCK.bursts[b]!;
      this.burst[b] = level * part.level * top ** heightOf(part.hz) * (1 + spread.part * own(24 + b)) * this.white;
    }
    this.swell = 0;
    this.struck = 0;
    this.wait = wait;
    this.left = Math.ceil((LONGEST * RINGS_FOR + EARS.apart) * this.rate);
  }

  /** Adds the knock, if one rings, to both ears. */
  add(left: Float32Array, right: Float32Array): void {
    if (this.left <= 0) return;
    const { re, im, turnRe, turnIm, bursts, again, burst, burstDecay } = this;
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
      const white = this.noise.next();
      for (let b = 0; b < BURSTS; b++) {
        sum += again[b]!.process(bursts[b]!.process(white)) * burst[b]!;
        burst[b]! *= burstDecay[b]!;
      }
      this.swell += (1 - this.swell) * this.strike;
      this.struck += (this.swell - this.struck) * this.strike;
      this.placed.add(this.lid.process(sum * this.struck), left, right, i);
    }
  }
}

/** A rail joint's blow, which the others are measured by. */
const JOINT: Blow = { db: 0, brighter: 1, spread: KNOCK.spread.joint };

/** The rail joints' knocks, axle by axle: each a little unlike the others. */
export class Knocks {
  private readonly voices: readonly AxleVoice[];

  constructor(rate: number, seed: number, noise: Noise) {
    this.voices = AXLES.map((axle, index) => new AxleVoice(rate, seed, noise, index, axle, new Placed(placeAt(axle.offset, EARS.floorM, createPlace()), rate)));
  }

  /** An axle (of AXLES) knocks at a joint, `wait` samples from now, or gives another `blow`; `dry`, 1 or less on a wet rail, softens it. */
  strike(axle: number, joint: number, speed: number, wait: number, blow = JOINT, dry = 1): void {
    if (AXLES[axle]!.loss <= KNOCK.faintest) this.voices[axle]!.begin(joint, speed, wait, blow, dry);
  }

  add(left: Float32Array, right: Float32Array): void {
    for (const voice of this.voices) voice.add(left, right);
  }
}
