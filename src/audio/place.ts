import { TRAVEL_SCREEN_X } from '../config';
import { approach, TAU } from './dsp';
import { EARS } from './tone';

// Left and right. The listener faces the window, so what is ahead on the line is on the side of the
// frame the train travels to (TRAVEL_SCREEN_X), and what is out there is straight in front.

/** What a sound from one place is to the two ears. */
export interface Place {
  /** The balance: the ears' gains, of constant power (their squares sum to 1). */
  left: number;
  right: number;
  /** How much later it comes to each ear (s): 0 at the nearer one. */
  lateLeft: number;
  lateRight: number;
  /** Above this (Hz) each ear hears it duller: the head stands in the farther one's way. */
  clearLeft: number;
  clearRight: number;
  /** Its loudness in the open, against the same sound EARS.nearM away: 1 or less. */
  level: number;
}

export function createPlace(): Place {
  return { left: Math.SQRT1_2, right: Math.SQRT1_2, lateLeft: 0, lateRight: 0, clearLeft: EARS.clear, clearRight: EARS.clear, level: 1 };
}

/** Which way it lies: −1 is square to the left, 0 straight ahead of the eyes, 1 square to the right. */
export function sideOf(along: number, out: number): number {
  const distance = Math.hypot(along, out);
  return distance > 0 ? (TRAVEL_SCREEN_X * along) / distance : 0;
}

/**
 * The place `along` the line ahead of the seat (m, negative behind) and `out` from the window (m),
 * into `target`: the one way from the world to the ears, for all that sounds.
 */
export function placeAt(along: number, out: number, target: Place): Place {
  const side = sideOf(along, out);
  // Never one ear alone: at most EARS.lean of the way over.
  const angle = (Math.PI / 4) * (1 + EARS.lean * side);
  target.left = Math.cos(angle);
  target.right = Math.sin(angle);
  target.lateLeft = Math.max(0, side) * EARS.apart;
  target.lateRight = Math.max(0, -side) * EARS.apart;
  const { clear, shaded } = EARS;
  target.clearLeft = clear * (shaded / clear) ** Math.max(0, side);
  target.clearRight = clear * (shaded / clear) ** Math.max(0, -side);
  target.level = EARS.nearM / Math.max(EARS.nearM, Math.hypot(along, out));
  return target;
}

/** Samples kept for the later ear: over EARS.apart at any rate a device runs at (a power of two). */
const KEPT = 256;

/** Puts one channel at a place for both ears: adds the next sample of a sound to sample `i` of each. */
export interface Placing {
  add(x: number, left: Float32Array, right: Float32Array, i: number): void;
}

/** One ear's share of a placed sound: delayed, and duller by one pole. */
class Ear {
  private readonly late: number;
  private readonly clear: number;
  private low = 0;

  constructor(
    private readonly gain: number,
    late: number,
    clear: number,
    rate: number,
  ) {
    this.late = Math.round(late * rate);
    this.clear = approach(1 / rate, 1 / (TAU * clear));
  }

  /** The sample at `at` of what waits (`kept`), and of what does not. */
  hear(kept: Float32Array, at: number, above: number): number {
    this.low += (kept[(at - this.late) & (KEPT - 1)]! + above - this.low) * this.clear;
    return this.low * this.gain;
  }
}

/**
 * Puts one channel at a place, for both ears. Its low notes stay in the middle, as no ear can tell
 * where they are, and a phone's one speaker gets them whole.
 */
export class Placed implements Placing {
  private readonly kept = new Float32Array(KEPT);
  private readonly leftEar: Ear;
  private readonly rightEar: Ear;
  private readonly middle: number;
  private readonly waits: number;
  private low = 0;
  private mid = 0;
  private at = 0;

  constructor(place: Place, rate: number) {
    this.leftEar = new Ear(place.left, place.lateLeft, place.clearLeft, rate);
    this.rightEar = new Ear(place.right, place.lateRight, place.clearRight, rate);
    this.middle = approach(1 / rate, 1 / (TAU * EARS.middleBelow));
    this.waits = approach(1 / rate, 1 / (TAU * EARS.waitsBelow));
  }

  /** Adds the next sample of the sound to sample `i` of both ears. */
  add(x: number, left: Float32Array, right: Float32Array, i: number): void {
    this.low += (x - this.low) * this.middle;
    const rest = x - this.low;
    this.mid += (rest - this.mid) * this.waits;
    this.kept[this.at] = this.mid;
    const low = this.low * Math.SQRT1_2;
    const above = rest - this.mid;
    left[i]! += low + this.leftEar.hear(this.kept, this.at, above);
    right[i]! += low + this.rightEar.hear(this.kept, this.at, above);
    this.at = (this.at + 1) & (KEPT - 1);
  }
}

/**
 * {@link Placed} for what passes by: its place is told anew each block ({@link to}), and it glides there
 * over `block` samples. Its level goes with its place.
 */
export class Moving implements Placing {
  private readonly kept = new Float32Array(KEPT);
  private readonly rate: number;
  private readonly middle: number;
  private readonly waits: number;
  private low = 0;
  private mid = 0;
  private lowLeft = 0;
  private lowRight = 0;
  private at = 0;
  private fresh = true;
  // What glides: where it is now, and how far a sample takes it.
  private left = 0;
  private right = 0;
  private centre = 0;
  private lateLeft = 0;
  private lateRight = 0;
  private clearLeft = 1;
  private clearRight = 1;
  private leftBy = 0;
  private rightBy = 0;
  private centreBy = 0;
  private lateLeftBy = 0;
  private lateRightBy = 0;
  private clearLeftBy = 0;
  private clearRightBy = 0;

  constructor(
    rate: number,
    private readonly block: number,
  ) {
    this.rate = rate;
    this.middle = approach(1 / rate, 1 / (TAU * EARS.middleBelow));
    this.waits = approach(1 / rate, 1 / (TAU * EARS.waitsBelow));
  }

  /** Where it is at the end of the block to come, and how loud there. Before the first it is silent. */
  to(place: Place, level: number): void {
    const { rate, block } = this;
    const lateLeft = place.lateLeft * rate;
    const lateRight = place.lateRight * rate;
    const clearLeft = approach(1 / rate, 1 / (TAU * place.clearLeft));
    const clearRight = approach(1 / rate, 1 / (TAU * place.clearRight));
    if (this.fresh) {
      this.fresh = false;
      this.lateLeft = lateLeft;
      this.lateRight = lateRight;
      this.clearLeft = clearLeft;
      this.clearRight = clearRight;
    }
    this.leftBy = (place.left * level - this.left) / block;
    this.rightBy = (place.right * level - this.right) / block;
    this.centreBy = (Math.SQRT1_2 * level - this.centre) / block;
    this.lateLeftBy = (lateLeft - this.lateLeft) / block;
    this.lateRightBy = (lateRight - this.lateRight) / block;
    this.clearLeftBy = (clearLeft - this.clearLeft) / block;
    this.clearRightBy = (clearRight - this.clearRight) / block;
  }

  /** Adds the next sample of the sound to sample `i` of both ears. */
  add(x: number, left: Float32Array, right: Float32Array, i: number): void {
    this.left += this.leftBy;
    this.right += this.rightBy;
    this.centre += this.centreBy;
    this.lateLeft += this.lateLeftBy;
    this.lateRight += this.lateRightBy;
    this.clearLeft += this.clearLeftBy;
    this.clearRight += this.clearRightBy;
    this.low += (x - this.low) * this.middle;
    const rest = x - this.low;
    this.mid += (rest - this.mid) * this.waits;
    this.kept[this.at] = this.mid;
    const low = this.low * this.centre;
    const above = rest - this.mid;
    this.lowLeft += (this.waited(this.lateLeft) + above - this.lowLeft) * this.clearLeft;
    this.lowRight += (this.waited(this.lateRight) + above - this.lowRight) * this.clearRight;
    left[i]! += low + this.lowLeft * this.left;
    right[i]! += low + this.lowRight * this.right;
    this.at = (this.at + 1) & (KEPT - 1);
  }

  /** What was heard `late` samples ago, between two of them where it falls so. */
  private waited(late: number): number {
    const whole = Math.floor(late);
    const near = this.kept[(this.at - whole) & (KEPT - 1)]!;
    return near + (this.kept[(this.at - whole - 1) & (KEPT - 1)]! - near) * (late - whole);
  }
}
