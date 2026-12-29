import { hash01 } from '../sim/random';
import { BandPass, noiseGain, runningGain, Softener, TAU, type Noise } from './dsp';
import { createPlace, Placed, placeAt } from './place';
import { BODY } from './tone';
import { OWN_FROM } from './train';

// The car's own body, now and then: a low thump after a bad joint, a fitting that rattles, a panel
// that creaks, most as the train pulls away and brakes. Where on the line each comes, and how it
// sounds, is the seed's, so a ride is not a loop. It all stands apart from the rest: a level of 0 in
// BODY (tone.ts), or no CarBody in TrainSynth, leaves it out.

/** The axle after whose knock the body thumps: the last of our front bogie, which ends the four. */
const THUMP_AFTER = OWN_FROM + 1;
/** A loose part rings this long after its last tick, and is over (s). */
const RINGS_S = 0.05;
/** A thump is over after this many of its decays. */
const RINGS_FOR = 7;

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

/** Where a part lies, how it sings and how its ticks run: what one kind of loose part is made of. */
type Kind = typeof BODY.rattle | typeof BODY.creak;

/** A share (0 to 1) of the way through `range`. */
const within = (range: readonly [number, number], share: number): number => range[0] + (range[1] - range[0]) * share;

/**
 * A loose part that sticks and slips: a few small dry ticks, each its own scrap of noise through the
 * part's modes, with gaps that follow no beat. Even ticks through clear modes would be a note, and a
 * horn's at that: body.test.ts holds it to having no pitch.
 */
export class Loose {
  private wait = 0;
  /** Ticks to go, and samples to the next. */
  private ticks = 0;
  private toTick = 0;
  /** Samples it still sounds after the last tick. */
  private rings = 0;
  private level = 0;
  /** What the next tick weighs against the first, and what each keeps of it: the run dies away. */
  private weight = 0;
  private falls = 1;
  private burst = 0;
  private readonly white: number;
  private readonly dries: number;
  private readonly sings: readonly BandPass[];
  private readonly lid: Softener;
  private readonly placed: Placed;

  constructor(
    private readonly kind: Kind,
    along: number,
    out: number,
    private readonly rate: number,
    private readonly seed: number,
    private readonly noise: Noise,
  ) {
    this.sings = kind.hz.map((hz) => new BandPass(hz, kind.q, rate));
    this.lid = new Softener(kind.soft, rate);
    this.placed = new Placed(placeAt(along, out, createPlace()), rate);
    this.white = noiseGain(rate);
    this.dries = Math.exp(-1 / (kind.dry * rate));
  }

  /** Sounds after `wait` samples; how, `index` and `salt` tell, and `loud` how loud against the usual. */
  begin(index: number, salt: number, speed: number, wait: number, loud = 1): void {
    const { kind, rate, seed, sings } = this;
    const own = (part: number): number => hash01(seed, index, salt + part);
    const pitch = kind.pitch[0] * (kind.pitch[1] / kind.pitch[0]) ** own(1);
    for (let s = 0; s < sings.length; s++) sings[s]!.tune(kind.hz[s]! * pitch, kind.q, rate);
    // Few ticks more often than many.
    this.ticks = Math.round(within(kind.ticks, own(2) ** 1.5));
    this.falls = kind.falls ** (1 / this.ticks);
    this.level = kind.level * 10 ** ((kind.spread * (own(5) - 0.5)) / 20) * Math.max(kind.least, runningGain(speed)) * loud;
    this.weight = 1;
    this.wait = wait;
    this.toTick = 0;
    this.rings = 1;
  }

  add(left: Float32Array, right: Float32Array): void {
    if (this.rings <= 0) return;
    const { sings, noise, rate, kind, dries } = this;
    const from = Math.min(this.wait, left.length);
    this.wait -= from;
    for (let i = from; i < left.length; i++) {
      if (this.ticks > 0 && --this.toTick <= 0) {
        this.burst = this.weight * (0.65 + 0.35 * noise.next()) * this.white;
        this.weight *= this.falls;
        this.ticks--;
        // Any gap from the shortest to the longest, each as likely by its ratio: no two in a row agree.
        const [short, long] = kind.gaps;
        this.toTick = Math.round(short * (long / short) ** (0.5 + 0.5 * noise.next()) * rate);
        this.rings = Math.round(RINGS_S * rate);
      }
      const scrap = this.burst * noise.next();
      this.burst *= dries;
      let sum = 0;
      for (let s = 0; s < sings.length; s++) sum += sings[s]!.process(scrap);
      this.placed.add(this.lid.process(sum) * this.level, left, right, i);
      if (this.ticks === 0 && --this.rings <= 0) return;
    }
  }
}

/** Some places along the line, one at most in each stretch of `every` metres, at a `share` of them. */
class Places {
  /** The stretch the train is on, and the place in it (NaN for none, or passed). */
  stretch = NaN;
  private place = NaN;

  constructor(
    private readonly every: number,
    private readonly share: number,
    private readonly seed: number,
    private readonly salt: number,
  ) {}

  /** Whether the train just passed one: once, though a correction may take it back over the place. */
  passed(from: number, to: number): boolean {
    const stretch = Math.floor(to / this.every);
    if (stretch !== this.stretch) {
      this.stretch = stretch;
      const has = hash01(this.seed, stretch, this.salt) < this.share;
      this.place = has ? (stretch + hash01(this.seed, stretch, this.salt + 1)) * this.every : NaN;
    }
    if (!(from < this.place && this.place <= to)) return false;
    this.place = NaN;
    return true;
  }
}

/** The salts of what makes the body sound, apart from each other: hash01's third number. */
const SALT = { rattles: 0x6b10, rattle: 0x6b20, creaks: 0x6b30, creak: 0x6b40, joint: 0x6b50, strain: 0x6b60 } as const;

/** Which of the speeds at which the body may give a train has passed: none standing, the first as it moves at all. */
function strainStep(speed: number): number {
  const { moves, step } = BODY.creak.strain;
  return speed < moves ? 0 : 1 + Math.floor(speed / step);
}

export class CarBody {
  /** How loud it creaks, against a dry day (1). */
  creaking = 1;
  private readonly thump: Thump;
  private readonly rattle: Loose;
  private readonly creaks: readonly Loose[];
  private readonly rattles: Places;
  private readonly creakPlaces: Places;
  private position = NaN;
  private speed = 0;
  /** Samples to go before the body may give under strain again: a corrected speed passes nothing twice. */
  private rests = 0;

  constructor(
    private readonly rate: number,
    private readonly seed: number,
    noise: Noise,
  ) {
    const { rattle, creak } = BODY;
    this.thump = new Thump(rate);
    this.rattle = new Loose(rattle, rattle.along, rattle.out, rate, seed, noise);
    this.creaks = creak.spots.map(([along, out]) => new Loose(creak, along, out, rate, seed, noise));
    this.rattles = new Places(rattle.every, rattle.share, seed, SALT.rattles);
    this.creakPlaces = new Places(creak.every, creak.share, seed, SALT.creaks);
  }

  /** An axle (of AXLES) knocks at a joint, `wait` samples from now. */
  strike(axle: number, joint: number, speed: number, wait: number): void {
    if (axle !== THUMP_AFTER) return;
    if (thumpsAt(this.seed, joint)) this.thump.begin(this.seed, joint, speed, wait);
    const { strongest, share, after } = BODY.creak.joints;
    if (jointStrength(this.seed, joint) > 1 - strongest && hash01(this.seed, joint, SALT.joint) < share) {
      this.creak(joint, SALT.joint, speed, wait + Math.round(within(after, hash01(this.seed, joint, SALT.joint + 9)) * this.rate));
    }
  }

  /** The train is at `position` (m), at `speed`: adds what sounds there to both ears. */
  add(left: Float32Array, right: Float32Array, position: number, speed: number): void {
    // A jump along the line, or of the speed, passes nothing.
    const from = Math.abs(position - this.position) < BODY.jumpM ? this.position : position;
    const before = Math.abs(speed - this.speed) < BODY.jumpSpeed ? this.speed : speed;
    this.position = position;
    this.speed = speed;
    if (this.rattles.passed(from, position)) this.rattle.begin(this.rattles.stretch, SALT.rattle, speed, 0);
    if (this.creakPlaces.passed(from, position)) this.creak(this.creakPlaces.stretch, SALT.creak, speed, 0);
    if (this.rests > 0) this.rests -= left.length;
    else this.strain(before, speed, position);
    this.thump.add(left, right);
    this.rattle.add(left, right);
    for (const creak of this.creaks) creak.add(left, right);
  }

  /** The body gives as the train pulls away or brakes: at some of its speeds, going up or down. */
  private strain(before: number, speed: number, position: number): void {
    const step = strainStep(speed);
    const was = strainStep(before);
    if (step === was) return;
    this.rests = this.rate / 2;
    const { firstShare, share } = BODY.creak.strain;
    const passed = Math.max(step, was);
    // Every departure and every stop its own: by where on the line it is, and which way the speed goes.
    const index = (Math.floor(position / 50) * 64 + passed) * 2 + (step > was ? 1 : 0);
    if (hash01(this.seed, index, SALT.strain) < (passed === 1 ? firstShare : share)) this.creak(index, SALT.strain, speed, 0);
  }

  private creak(index: number, salt: number, speed: number, wait: number): void {
    this.creaks[Math.floor(hash01(this.seed, index, salt + 6) * this.creaks.length)]!.begin(index, salt, speed, wait, this.creaking);
  }
}
