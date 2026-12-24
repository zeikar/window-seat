import { hash01 } from '../sim/random';
import { BandPass, runningGain, Softener, TAU, type Noise } from './dsp';
import { createPlace, Placed, placeAt } from './place';
import { BODY } from './tone';
import { OWN_FROM } from './train';

// The car's own body, now and then: a low thump after a bad joint, a fitting that rattles, a panel
// that creaks. Where on the line each comes is the seed's, so a ride is not a loop. It all stands
// apart from the rest: a level of 0 in BODY (tone.ts), or no CarBody in TrainSynth, leaves it out.

/** The axle after whose knock the body thumps: the last of our front bogie, which ends the four. */
const THUMP_AFTER = OWN_FROM + 1;
/** A voice is over after this many of its decays. */
const RINGS_FOR = 7;

type LoosePart = (typeof BODY.loose)[number];

/** How strong a joint is, 0 to 1: what tells a bad one from a good (knocks.ts strikes by the same). */
export const jointStrength = (seed: number, joint: number): number => hash01(seed, joint, 0x6a00);

/** Whether the body thumps after this joint. */
export function thumpsAt(seed: number, joint: number): boolean {
  const { strongest, share } = BODY.thump;
  return jointStrength(seed, joint) > 1 - strongest && hash01(seed, joint, 0x6b00) < share;
}

/** One low note, dying away: the floor and the frame giving a last time on their springs. */
class Thump {
  private left = 0;
  private wait = 0;
  private re = 0;
  private im = 0;
  private turnRe = 0;
  private turnIm = 0;
  private swell = 0;
  private readonly strike: number;

  constructor(private readonly rate: number) {
    this.strike = 1 - Math.exp(-1 / (BODY.thump.attack * rate));
  }

  begin(seed: number, joint: number, speed: number, wait: number): void {
    const { level, hz, pitch, decay, after } = BODY.thump;
    const turn = (TAU * hz * (1 + pitch * (hash01(seed, joint, 0x6b01) - 0.5))) / this.rate;
    const shrink = Math.exp(-1 / (decay * this.rate));
    this.re = level * runningGain(speed) * Math.SQRT1_2;
    this.im = 0;
    this.turnRe = Math.cos(turn) * shrink;
    this.turnIm = Math.sin(turn) * shrink;
    this.swell = 0;
    this.wait = wait + Math.round((after[0] + (after[1] - after[0]) * hash01(seed, joint, 0x6b02)) * this.rate);
    this.left = Math.ceil(decay * RINGS_FOR * this.rate);
  }

  /** Adds it, if it sounds, to both ears alike: no ear can tell where so low a note is. */
  add(left: Float32Array, right: Float32Array): void {
    if (this.left <= 0) return;
    const from = Math.min(this.wait, left.length);
    this.wait -= from;
    for (let i = from; i < left.length && this.left > 0; i++, this.left--) {
      const { re, im } = this;
      this.re = re * this.turnRe - im * this.turnIm;
      this.im = re * this.turnIm + im * this.turnRe;
      this.swell += (1 - this.swell) * this.strike;
      const x = im * this.swell;
      left[i]! += x;
      right[i]! += x;
    }
  }
}

/** A loose part: a run of small ticks that make it sing, at some places along the line. */
class Loose {
  /** The stretch of line the train is on, and the place in it where the part sounds (NaN for none). */
  private stretch = NaN;
  private place = NaN;
  private length = 0;
  private at = 0;
  private tail = 0;
  private toTick = 0;
  private level = 0;
  private readonly sings: readonly BandPass[];
  private readonly lid: Softener;
  private readonly placed: Placed;

  constructor(
    private readonly part: LoosePart,
    private readonly rate: number,
    private readonly seed: number,
    private readonly noise: Noise,
  ) {
    this.sings = part.hz.map((hz) => new BandPass(hz, part.q, rate));
    this.lid = new Softener(part.soft, rate);
    this.placed = new Placed(placeAt(part.along, part.out, createPlace()), rate);
  }

  /** The train went from one place on the line to another (m). */
  pass(from: number, to: number, speed: number): void {
    const { every, share, salt, seconds, level } = this.part;
    const stretch = Math.floor(to / every);
    if (stretch !== this.stretch) {
      this.stretch = stretch;
      this.place = hash01(this.seed, stretch, salt) < share ? (stretch + hash01(this.seed, stretch, salt + 1)) * every : NaN;
    }
    if (!(from < this.place && this.place <= to)) return;
    // Once a pass, though a correction may take the train back over it.
    this.place = NaN;
    const long = 0.7 + 0.6 * hash01(this.seed, stretch, salt + 2);
    this.length = Math.round(seconds * long * this.rate);
    this.tail = Math.round(0.05 * this.rate);
    this.at = 0;
    this.toTick = 0;
    this.level = level * runningGain(speed);
  }

  add(left: Float32Array, right: Float32Array): void {
    if (this.at >= this.length + this.tail) return;
    const { sings, noise, rate, length } = this;
    const { ticks, uneven } = this.part;
    for (let i = 0; i < left.length; i++, this.at++) {
      let tick = 0;
      if (this.at < length && --this.toTick <= 0) {
        const done = this.at / length;
        // It swells and dies away, and its ticks slow down or hurry on as it goes.
        tick = Math.sin(Math.PI * done) * (1 + uneven * noise.next());
        const pace = ticks[0] + (ticks[1] - ticks[0]) * done;
        this.toTick = Math.max(1, Math.round((rate / pace) * (1 + uneven * noise.next())));
      }
      let sum = 0;
      for (let s = 0; s < sings.length; s++) sum += sings[s]!.process(tick);
      this.placed.add(this.lid.process(sum) * this.level, left, right, i);
    }
  }
}

export class CarBody {
  private readonly thump: Thump;
  private readonly loose: readonly Loose[];
  private position = NaN;

  constructor(
    rate: number,
    private readonly seed: number,
    noise: Noise,
  ) {
    this.thump = new Thump(rate);
    this.loose = BODY.loose.map((part) => new Loose(part, rate, seed, noise));
  }

  /** An axle (of AXLES) knocks at a joint, `wait` samples from now. */
  strike(axle: number, joint: number, speed: number, wait: number): void {
    if (axle === THUMP_AFTER && thumpsAt(this.seed, joint)) this.thump.begin(this.seed, joint, speed, wait);
  }

  /** The train is at `position` (m), at `speed`: adds what sounds there to both ears. */
  add(left: Float32Array, right: Float32Array, position: number, speed: number): void {
    // A jump along the line passes nothing.
    const from = Math.abs(position - this.position) < BODY.jumpM ? this.position : position;
    this.position = position;
    this.thump.add(left, right);
    for (const part of this.loose) {
      part.pass(from, position, speed);
      part.add(left, right);
    }
  }
}
