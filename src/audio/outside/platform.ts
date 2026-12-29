import { TRAVEL_SCREEN_X } from '../../config';
import { BandPass, Noise, noiseGain, runningGain, Softener } from '../dsp';
import type { Moment } from './moment';
import { coverAll, type Span } from './scenery';
import { PLATFORM, type PlatformFace } from './tone';
import { Lining } from './tunnel';

/** One platform's face along the line: the wheels' rush comes back off it, first from the side the train goes to. */
class Face {
  private readonly noises: readonly Noise[];
  private readonly white: number;
  private readonly bands: readonly (readonly BandPass[])[];
  private readonly softs: readonly Softener[];
  private readonly lining: Lining;
  /** The train's sound on its way to the face and back. */
  private readonly away: Float32Array;
  private at = 0;
  private overLeft = 0;
  private overRight = 0;

  constructor(
    rate: number,
    private readonly block: number,
    seed: number,
    private readonly tone: PlatformFace,
  ) {
    this.noises = [new Noise(seed ^ 0x35a98f4d), new Noise(seed ^ 0x0b4711ef)];
    this.white = noiseGain(rate);
    this.bands = this.noises.map(() => PLATFORM.rush.map(({ hz, q }) => new BandPass(hz, q, rate)));
    this.softs = this.noises.map(() => new Softener(tone.soft, rate));
    this.lining = new Lining(rate);
    this.away = new Float32Array(Math.round(tone.late * rate) + 1);
  }

  add(left: Float32Array, right: Float32Array, trainLeft: Float32Array, trainRight: Float32Array, platforms: readonly Span[], moment: Moment): void {
    const { block, lining, away, tone } = this;
    const toLeft = coverAll(platforms, moment.distance - TRAVEL_SCREEN_X * PLATFORM.ahead, tone.reach);
    const toRight = coverAll(platforms, moment.distance + TRAVEL_SCREEN_X * PLATFORM.ahead, tone.reach);
    if (toLeft + toRight + this.overLeft + this.overRight === 0) return;
    const rush = runningGain(moment.speed) ** PLATFORM.growth * this.white;
    const leftBy = (toLeft - this.overLeft) / block;
    const rightBy = (toRight - this.overRight) / block;
    for (let i = 0; i < block; i++) {
      this.overLeft += leftBy;
      this.overRight += rightBy;
      away[this.at] = (trainLeft[i]! + trainRight[i]!) * 0.5 * Math.max(this.overLeft, this.overRight);
      this.at = this.at + 1 === away.length ? 0 : this.at + 1;
      lining.process(away[this.at]!);
      left[i]! += (this.rushOf(0) * rush + lining.left * PLATFORM.echo) * this.overLeft * tone.level;
      right[i]! += (this.rushOf(1) * rush + lining.right * PLATFORM.echo) * this.overRight * tone.level;
    }
    if (toLeft + toRight === 0) this.overLeft = this.overRight = 0;
  }

  private rushOf(ear: 0 | 1): number {
    const x = this.noises[ear]!.next();
    const bands = this.bands[ear]!;
    let sum = 0;
    for (let b = 0; b < bands.length; b++) sum += bands[b]!.process(x) * PLATFORM.rush[b]!.level * 4;
    return this.softs[ear]!.process(sum);
  }
}

/** The platforms the train runs along: the one under the window; or the one across the loop, with our own behind the rider. */
export class Platform {
  private readonly near: Face;
  private readonly across: Face;
  private readonly behind: Face;

  constructor(rate: number, block: number, seed: number) {
    this.near = new Face(rate, block, seed, PLATFORM.near);
    this.across = new Face(rate, block, seed ^ 0x4cf5ad43, PLATFORM.across);
    this.behind = new Face(rate, block, seed ^ 0x2745937f, PLATFORM.behind);
  }

  /** `platforms` are those under the window, `facing` those of a station whose doors open on the other side, across its loop. */
  add(left: Float32Array, right: Float32Array, trainLeft: Float32Array, trainRight: Float32Array, platforms: readonly Span[], facing: readonly Span[], moment: Moment): void {
    this.near.add(left, right, trainLeft, trainRight, platforms, moment);
    this.across.add(left, right, trainLeft, trainRight, facing, moment);
    this.behind.add(left, right, trainLeft, trainRight, facing, moment);
  }
}
