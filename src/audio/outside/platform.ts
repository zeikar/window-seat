import { TRAVEL_SCREEN_X } from '../../config';
import { BandPass, Noise, runningGain, Softener } from '../dsp';
import type { Moment } from './OutsideSynth';
import { coverAll, type Span } from './scenery';
import { PLATFORM } from './tone';
import { Lining } from './tunnel';

/** A platform's face along the window: the wheels' rush comes back off it, first from the side the train goes to. */
export class Platform {
  private readonly noises: readonly Noise[];
  private readonly bands: readonly (readonly BandPass[])[];
  private readonly softs: readonly Softener[];
  private readonly lining: Lining;
  private overLeft = 0;
  private overRight = 0;

  constructor(
    rate: number,
    private readonly block: number,
    seed: number,
  ) {
    this.noises = [new Noise(seed ^ 0x35a98f4d), new Noise(seed ^ 0x0b4711ef)];
    this.bands = this.noises.map(() => PLATFORM.rush.map(({ hz, q }) => new BandPass(hz, q, rate)));
    this.softs = this.noises.map(() => new Softener(PLATFORM.soft, rate));
    this.lining = new Lining(rate);
  }

  add(left: Float32Array, right: Float32Array, trainLeft: Float32Array, trainRight: Float32Array, platforms: readonly Span[], moment: Moment): void {
    const { block, lining } = this;
    const toLeft = coverAll(platforms, moment.distance - TRAVEL_SCREEN_X * PLATFORM.ahead, PLATFORM.reach);
    const toRight = coverAll(platforms, moment.distance + TRAVEL_SCREEN_X * PLATFORM.ahead, PLATFORM.reach);
    if (toLeft + toRight + this.overLeft + this.overRight === 0) return;
    const rush = runningGain(moment.speed) ** PLATFORM.growth * moment.run;
    const leftBy = (toLeft - this.overLeft) / block;
    const rightBy = (toRight - this.overRight) / block;
    for (let i = 0; i < block; i++) {
      this.overLeft += leftBy;
      this.overRight += rightBy;
      lining.process((trainLeft[i]! + trainRight[i]!) * 0.5 * Math.max(this.overLeft, this.overRight));
      left[i]! += (this.rushOf(0) * rush + lining.left * PLATFORM.echo) * this.overLeft;
      right[i]! += (this.rushOf(1) * rush + lining.right * PLATFORM.echo) * this.overRight;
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
