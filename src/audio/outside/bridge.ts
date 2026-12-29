import { BOGIE_AXLE_SPACING, BRIDGE_SPAN_MAX_M } from '../../config';
import { approach, BandPass, Noise, noiseGain, runningGain, smoothstep, Softener } from '../dsp';
import { createPlace, placeAt } from '../place';
import { EARS, LOSS } from '../tone';
import { BOGIES } from '../train';
import type { Moment } from './moment';
import type { Span } from './scenery';
import { BRIDGE } from './tone';

const STILL = 1e-4;

/** What each bogie gives each ear when it is on the bridge: together 1 at each. */
const SHARES = BOGIES.map((ahead, i) => {
  const place = placeAt(ahead, EARS.floorM, createPlace());
  return { left: place.left, right: place.right, loudness: 10 ** (-LOSS[i]! / 20) };
});
const WHOLE = SHARES.reduce((sum, { loudness }) => sum + loudness, 0);

/** A bridge's girders are of one length, as many as keep each under the longest there is. */
function girder({ start, end }: Span): number {
  return (end - start) / Math.ceil((end - start) / BRIDGE_SPAN_MAX_M);
}

/** A bridge without ballast, under the train: each bogie sets its girders humming from the moment it is on. */
export class Bridge {
  private readonly noises: readonly Noise[];
  private readonly white: number;
  private readonly webs: readonly (readonly BandPass[])[];
  private readonly softs: readonly Softener[];
  private readonly blowBand: BandPass;
  private readonly blowSoft: Softener;
  private readonly blowNoise: Noise;
  private readonly blowSwells: number;
  private readonly blowFalls: number;
  private readonly axles = new Float64Array(BOGIES.length * 2).fill(NaN);
  private blow = 0;
  private blowNow = 0;
  private onLeft = 0;
  private onRight = 0;

  constructor(
    rate: number,
    private readonly block: number,
    seed: number,
  ) {
    this.noises = [new Noise(seed ^ 0x4f6cdd1d), new Noise(seed ^ 0x19d699a5)];
    this.white = noiseGain(rate);
    this.webs = [-1, 1].map((side) => BRIDGE.webs.map(({ hz, q }, i) => new BandPass(hz * (1 + side * (i % 2 ? 0.5 : -0.5) * BRIDGE.apart), q, rate)));
    this.softs = this.noises.map(() => new Softener(BRIDGE.soft, rate));
    this.blowBand = new BandPass(BRIDGE.abutment.hz, BRIDGE.abutment.q, rate);
    this.blowSoft = new Softener(BRIDGE.abutment.hz * 2, rate);
    this.blowNoise = new Noise(seed ^ 0x6c078965);
    this.blowSwells = approach(1 / rate, BRIDGE.abutment.swells);
    this.blowFalls = Math.exp(-1 / (BRIDGE.abutment.dies * rate));
  }

  add(left: Float32Array, right: Float32Array, trainLeft: Float32Array, trainRight: Float32Array, bridges: readonly Span[], moment: Moment): void {
    const { block } = this;
    const { distance, speed } = moment;
    let toLeft = 0;
    let toRight = 0;
    for (let b = 0; b < BOGIES.length; b++) {
      const at = distance + BOGIES[b]!;
      const share = SHARES[b]!;
      let on = 0;
      for (const bridge of bridges) on = Math.max(on, this.under(bridge, at));
      toLeft += on * share.left * share.loudness;
      toRight += on * share.right * share.loudness;
    }
    toLeft *= Math.SQRT2 / WHOLE;
    toRight *= Math.SQRT2 / WHOLE;
    this.meet(bridges, distance, speed);
    if (Math.max(toLeft, toRight, this.onLeft, this.onRight, this.blow, this.blowNow) < STILL) return;

    const rolling = BRIDGE.rolling * runningGain(speed) ** BRIDGE.growth * this.white;
    const leftBy = (toLeft - this.onLeft) / block;
    const rightBy = (toRight - this.onRight) / block;
    for (let i = 0; i < block; i++) {
      this.onLeft += leftBy;
      this.onRight += rightBy;
      this.blow *= this.blowFalls;
      this.blowNow += (this.blow - this.blowNow) * this.blowSwells;
      const blow = this.blowSoft.process(this.blowBand.process(this.blowNoise.next())) * this.blowNow;
      const struck = (trainLeft[i]! + trainRight[i]!) * 0.5 * BRIDGE.struck;
      left[i]! += this.hum(0, struck + this.noises[0]!.next() * rolling) * this.onLeft + blow;
      right[i]! += this.hum(1, struck + this.noises[1]!.next() * rolling) * this.onRight + blow;
    }
  }

  private hum(side: 0 | 1, x: number): number {
    const webs = this.webs[side]!;
    let sum = 0;
    for (let w = 0; w < webs.length; w++) sum += webs[w]!.process(x) * BRIDGE.webs[w]!.level;
    return this.softs[side]!.process(sum);
  }

  /** How much a bogie at `at` sets a bridge humming: not off it, most in the middle of a girder. */
  private under(bridge: Span, at: number): number {
    const on = smoothstep(bridge.start, bridge.start + BRIDGE.edge, at) - smoothstep(bridge.end - BRIDGE.edge, bridge.end, at);
    if (on <= 0) return 0;
    const middle = Math.sin((Math.PI * (at - bridge.start)) / girder(bridge)) ** 2;
    return on * (1 - BRIDGE.swell * (1 - middle));
  }

  /** The axles that came on to a bridge, or off it, since the block before: each a dull blow of its own. */
  private meet(bridges: readonly Span[], distance: number, speed: number): void {
    for (let a = 0; a < this.axles.length; a++) {
      const bogie = a >> 1;
      const at = distance + BOGIES[bogie]! + (a & 1 ? -0.5 : 0.5) * BOGIE_AXLE_SPACING;
      const last = this.axles[a]!;
      this.axles[a] = at;
      if (!(at - last < 5)) continue;
      for (const { start, end } of bridges) {
        if (!((last < start && at >= start) || (last < end && at >= end))) continue;
        const uneven = 1 - BRIDGE.abutment.uneven * Math.abs(this.blowNoise.next());
        this.blow = Math.max(this.blow, BRIDGE.abutment.level * SHARES[bogie]!.loudness * runningGain(speed) * uneven * this.white);
      }
    }
  }
}
