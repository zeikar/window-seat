import { TRAIN_LENGTH_M, TRAVEL_SCREEN_X } from '../../config';
import { approach, BandPass, Noise, noiseGain, runningGain, Softener, TAU } from '../dsp';
import type { Moment } from './moment';
import { coverAll, type Span } from './scenery';
import { TUNNEL } from './tone';

const STILL = 1e-4;

/** One of the lining's paths: a delay, with what it loses on each way round. */
class Path {
  private readonly line: Float32Array;
  private readonly keeps: number;
  private readonly dull: number;
  private at = 0;
  private low = 0;

  constructor(seconds: number, rate: number) {
    this.line = new Float32Array(Math.round(seconds * rate));
    this.keeps = 10 ** ((-3 * seconds) / TUNNEL.echo.dies);
    this.dull = approach(1 / rate, 1 / (TAU * TUNNEL.echo.dull));
  }

  hear(): number {
    this.low += (this.line[this.at]! - this.low) * this.dull;
    return this.low * this.keeps;
  }

  say(x: number): void {
    this.line[this.at] = x;
    this.at = this.at + 1 === this.line.length ? 0 : this.at + 1;
  }
}

/** The echo off a lining all round: many paths that feed each other, so that it thickens and never beats. */
export class Lining {
  private readonly paths: readonly Path[];
  private readonly heard: Float64Array;
  left = 0;
  right = 0;

  constructor(rate: number) {
    this.paths = TUNNEL.echo.paths.map((seconds) => new Path(seconds, rate));
    this.heard = new Float64Array(this.paths.length);
  }

  /** The next sample goes in; `left` and `right` are what comes back. */
  process(x: number): void {
    const { paths, heard } = this;
    const n = paths.length;
    let sum = 0;
    let left = 0;
    let right = 0;
    for (let p = 0; p < n; p++) {
      const y = paths[p]!.hear();
      heard[p] = y;
      sum += y;
      // Each path comes back to one ear, every other one turned over, so that they do not pile up.
      if (p & 1) right += p & 2 ? -y : y;
      else left += p & 2 ? -y : y;
    }
    const shared = (2 * sum) / n;
    for (let p = 0; p < n; p++) paths[p]!.say(x + heard[p]! - shared);
    this.left = left;
    this.right = right;
  }
}

/** A tunnel heard from inside the train: its lining gives back the train's sound, and the air it shuts in booms. */
export class Tunnel {
  private readonly noises: readonly Noise[];
  private readonly white: number;
  private readonly bands: readonly (readonly BandPass[])[];
  private readonly softs: readonly Softener[];
  private readonly lining: Lining;
  private readonly boomBand: BandPass;
  private readonly boomSoft: Softener;
  private readonly boomNoise: Noise;
  private readonly boomSwells: number;
  private readonly boomFalls: number;
  private boom = 0;
  private boomNow = 0;
  private stir = 0;
  private stirred = 0;
  private overLeft = 0;
  private overRight = 0;
  private front = NaN;

  constructor(
    private readonly rate: number,
    private readonly block: number,
    seed: number,
  ) {
    this.noises = [new Noise(seed ^ 0x1b56c4e9), new Noise(seed ^ 0x7a1f36d5)];
    this.white = noiseGain(rate);
    this.bands = this.noises.map(() => TUNNEL.roar.map(({ hz, q }) => new BandPass(hz, q, rate)));
    this.softs = this.noises.map(() => new Softener(TUNNEL.soft, rate));
    this.lining = new Lining(rate);
    this.boomBand = new BandPass(TUNNEL.boom.hz, TUNNEL.boom.q, rate);
    this.boomSoft = new Softener(TUNNEL.boom.hz * 2, rate);
    this.boomNoise = new Noise(seed ^ 0x2545f491);
    this.boomSwells = approach(1 / rate, TUNNEL.boom.swells);
    this.boomFalls = Math.exp(-1 / (TUNNEL.boom.dies * rate));
  }

  /** `trainLeft` and `trainRight` are the train's own sound over the block. */
  add(left: Float32Array, right: Float32Array, trainLeft: Float32Array, trainRight: Float32Array, tunnels: readonly Span[], moment: Moment): void {
    const { rate, block, lining } = this;
    const { distance, speed } = moment;
    const toLeft = coverAll(tunnels, distance - TRAVEL_SCREEN_X * TUNNEL.ahead, TUNNEL.reach);
    const toRight = coverAll(tunnels, distance + TRAVEL_SCREEN_X * TUNNEL.ahead, TUNNEL.reach);
    this.meet(tunnels, distance, speed);
    const near = Math.max(toLeft, toRight, this.overLeft, this.overRight);
    if (near < STILL && this.boom < STILL && this.boomNow < STILL) return;

    const running = runningGain(speed) ** TUNNEL.growth;
    // The lining is not even: what it gives back stirs as it goes by, by one number a block, and those come faster at a higher rate too.
    this.stir += (this.noises[0]!.next() * this.white - this.stir) * approach((block / rate) * speed, TUNNEL.uneven.metres * 0.35);
    this.stirred += (this.stir * 6 - this.stirred) * approach((block / rate) * speed, TUNNEL.uneven.metres * 0.35);
    const roar = running * (1 + TUNNEL.uneven.depth * Math.min(Math.max(this.stirred, -1), 1)) * this.white;
    const leftBy = (toLeft - this.overLeft) / block;
    const rightBy = (toRight - this.overRight) / block;
    for (let i = 0; i < block; i++) {
      this.overLeft += leftBy;
      this.overRight += rightBy;
      const nearer = Math.max(this.overLeft, this.overRight);
      // Only what is said inside comes back, and it goes on ringing a moment after.
      lining.process((trainLeft[i]! + trainRight[i]!) * 0.5 * nearer);
      const l = this.roarOf(0) * roar + lining.left * TUNNEL.echo.level;
      const r = this.roarOf(1) * roar + lining.right * TUNNEL.echo.level;
      this.boom *= this.boomFalls;
      this.boomNow += (this.boom - this.boomNow) * this.boomSwells;
      const boom = this.boomSoft.process(this.boomBand.process(this.boomNoise.next())) * this.boomNow;
      const a = this.overLeft;
      const b = this.overRight;
      left[i]! += l * (a + TUNNEL.across * (b - a) * (b > a ? 1 : 0)) + boom;
      right[i]! += r * (b + TUNNEL.across * (a - b) * (a > b ? 1 : 0)) + boom;
    }
    if (near < STILL) this.overLeft = this.overRight = 0;
  }

  private roarOf(ear: 0 | 1): number {
    const x = this.noises[ear]!.next();
    const bands = this.bands[ear]!;
    let sum = 0;
    for (let b = 0; b < bands.length; b++) sum += bands[b]!.process(x) * TUNNEL.roar[b]!.level * 4;
    return this.softs[ear]!.process(sum);
  }

  /** The train's front drives the air in at the mouth, and lets it go at the other. */
  private meet(tunnels: readonly Span[], distance: number, speed: number): void {
    const front = distance + TRAIN_LENGTH_M / 2;
    const last = this.front;
    this.front = front;
    if (!(front - last < 5)) return;
    const blow = TUNNEL.boom.level * runningGain(speed) ** 2 * this.white;
    for (const { start, end } of tunnels) {
      if (last < start && front >= start) this.boom = Math.max(this.boom, blow);
      if (last < end && front >= end) this.boom = Math.max(this.boom, blow * TUNNEL.boom.out);
    }
  }
}
