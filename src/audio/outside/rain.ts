import { STATION_ROOF_FRONT_LATERAL_M, CARRIAGE_WALL_LATERAL } from '../../config';
import { valueNoise1D } from '../../sim/random';
import { approach, BandPass, Noise, noiseGain, runningGain, smoothstep, Softener, VOICED_RATE } from '../dsp';
import type { Told } from '../motion';
import { createPlace, Placed, placeAt } from '../place';
import { Hiss } from '../rolling';
import { DOORS_OUT } from '../stop/scene';
import type { Moment } from './moment';
import { coverAll, type PlatformSpan, type Scenery, type Span } from './scenery';
import { RAIN } from './tone';

/*
 * The rain as it is heard from under it: on the car's roof, on the window, on the land outside, and at a stop on the platform's roof and
 * off its eaves. Every drop falls by chance, from noise that never comes round, so there is no loop in it, no beat and no
 * note. Pure and allocation-free once made; silent, and nothing worked out, where it is dry.
 */

/** The weather and the doors, as the audio thread is told of them. */
export type Air = Pick<Told, 'overcast' | 'rain' | 'wet' | 'doors'>;
export const CLEAR: Air = { overcast: 0, rain: 0, wet: 0, doors: 0 };

/** Under this nothing of it is heard. */
const SILENT = 1e-4;
/** All of it has rung out this long after the last of it (s). */
const RINGS_S = 0.4;

/** Drops that fall by chance, so many a second; the odds of one never depend on the last. */
class Falls {
  /** How many of them are still to fall, on the average, before the next one does. */
  private wait: number;

  constructor(private readonly noise: Noise) {
    this.wait = this.next();
  }

  /** Whether another falls while `share` of a drop falls on the average. It is asked until none does, with 0 from the second time on. */
  fell(share: number): boolean {
    this.wait -= share;
    if (this.wait > 0) return false;
    this.wait += this.next();
    return true;
  }

  private next(): number {
    // In (0, 1], so never endless.
    return -Math.log(1 - (this.noise.next() + 1) / 2);
  }
}

interface PatterTone {
  readonly level: number;
  readonly small: number;
  readonly soft: number;
  readonly bands: readonly { readonly hz: number; readonly q: number; readonly level: number }[];
}

/** So many drops on one sheet of steel that they are a patter: each strikes its bands in other shares. */
class Patter {
  private readonly falls: Falls;
  private readonly bands: readonly BandPass[];
  private readonly soft: Softener;
  private readonly placed: Placed;
  private readonly blow: number;

  constructor(
    private readonly rate: number,
    private readonly noise: Noise,
    private readonly tone: PatterTone,
    along: number,
    out: number,
  ) {
    this.falls = new Falls(noise);
    this.bands = tone.bands.map(({ hz, q }) => new BandPass(hz, q, rate));
    this.soft = new Softener(tone.soft, rate);
    this.placed = new Placed(placeAt(along, out, createPlace()), rate);
    // One sample's blow is worth more the longer the sample.
    this.blow = (tone.level * rate) / VOICED_RATE;
  }

  /** `drops` a second, each `loud`. */
  add(left: Float32Array, right: Float32Array, drops: number, loud: number): void {
    const { falls, noise, bands, soft, placed, tone } = this;
    const share = drops / this.rate;
    for (let i = 0; i < left.length; i++) {
      let hit = 0;
      for (let s = share; falls.fell(s); s = 0) hit += this.blow * loud * drop(noise, tone.small);
      let sum = 0;
      for (let b = 0; b < bands.length; b++) {
        const struck = hit === 0 ? 0 : hit * tone.bands[b]!.level * (1 + 0.7 * noise.next());
        sum += bands[b]!.process(struck);
      }
      placed.add(soft.process(sum), left, right, i);
    }
  }
}

/** How hard one drop strikes, and which way: from `small` for most of them to 1 for the few biggest. */
function drop(noise: Noise, small: number): number {
  const x = noise.next();
  return Math.sign(x) * (small + (1 - small) * Math.abs(x) ** 5);
}

interface TickTone {
  readonly hz: readonly [number, number];
  readonly q: number;
  readonly dry: number;
  readonly small: number;
  readonly pane?: { readonly hz: number; readonly q: number; readonly level: number };
}

/** One drop heard for itself: a scrap of noise through a wide band, each at a height of its own. */
class Tick {
  private left = 0;
  private wait = 0;
  private burst = 0;
  private readonly band: BandPass;
  private readonly pane: BandPass | null;
  private readonly lid: Softener;
  private readonly placed: Placed;
  private readonly dries: number;
  /** How loud the noise of one is: by how near it falls, and at any rate alike. */
  private readonly near: number;

  constructor(
    private readonly rate: number,
    private readonly noise: Noise,
    private readonly tone: TickTone,
    along: number,
    out: number,
  ) {
    const { hz, q, pane, dry } = tone;
    this.band = new BandPass(hz[0], q, rate);
    this.pane = pane ? new BandPass(pane.hz, pane.q, rate) : null;
    this.lid = new Softener(hz[1] * 1.6, rate);
    const place = placeAt(along, out, createPlace());
    this.near = place.level * noiseGain(rate);
    this.placed = new Placed(place, rate);
    this.dries = Math.exp(-1 / (dry * rate));
  }

  get rings(): boolean {
    return this.left > 0;
  }

  /** It falls `wait` samples from now, `loud`, sounding `times` as high as another would. */
  strike(loud: number, times: number, wait: number): void {
    const { tone, noise, rate } = this;
    const [low, high] = tone.hz;
    this.band.tune(low * (high / low) ** ((noise.next() + 1) / 2) * times, tone.q, rate);
    this.burst = loud * this.near;
    this.wait = wait;
    this.left = Math.ceil(0.045 * rate);
  }

  add(left: Float32Array, right: Float32Array): void {
    if (this.left <= 0) return;
    const { noise, band, pane, lid, placed, dries, tone } = this;
    const from = Math.min(this.wait, left.length);
    this.wait -= from;
    for (let i = from; i < left.length && this.left > 0; i++, this.left--) {
      const scrap = this.burst * noise.next();
      this.burst *= dries;
      let x = band.process(scrap);
      if (pane) x += pane.process(scrap) * tone.pane!.level;
      placed.add(lid.process(x), left, right, i);
    }
  }
}

/** Drops far enough apart to be told from each other, falling now on this spot and now on that. */
class Ticks {
  private readonly falls: Falls;
  private readonly spots: readonly Tick[];

  constructor(
    private readonly rate: number,
    private readonly noise: Noise,
    private readonly tone: TickTone & { readonly spots: readonly number[] },
    out: number,
  ) {
    this.falls = new Falls(noise);
    this.spots = tone.spots.map((along) => new Tick(rate, noise, tone, along, out));
  }

  /** `drops` a second, each `loud`, sounding `times` as high as they would. */
  add(left: Float32Array, right: Float32Array, drops: number, loud: number, times: number): void {
    const { falls, spots, noise, tone } = this;
    for (let s = (drops * left.length) / this.rate; falls.fell(s); s = 0) {
      const spot = spots[Math.floor(((noise.next() + 1) / 2) * spots.length)]!;
      // One still ringing there takes no second.
      if (!spot.rings) spot.strike(loud * Math.abs(drop(noise, tone.small)), times, Math.floor(((noise.next() + 1) / 2) * left.length));
    }
    for (let t = 0; t < spots.length; t++) spots[t]!.add(left, right);
  }
}

/** The land's hiss under the rain, wide, and nowhere in particular. */
class Land {
  private readonly bands: readonly { readonly middle: Hiss; readonly side: Hiss }[];
  private readonly middle: Float32Array;
  private readonly side: Float32Array;

  constructor(
    rate: number,
    block: number,
    private readonly noise: Noise,
  ) {
    this.middle = new Float32Array(block);
    this.side = new Float32Array(block);
    this.bands = RAIN.land.map(({ hz, q }) => ({ middle: new Hiss(hz, q, rate), side: new Hiss(hz, q, rate) }));
  }

  add(left: Float32Array, right: Float32Array, loud: number, doors: number): void {
    const { middle, side, noise, bands } = this;
    middle.fill(0);
    side.fill(0);
    for (let b = 0; b < bands.length; b++) {
      const { shut, open } = RAIN.land[b]!;
      const level = loud * (shut + (open - shut) * doors);
      bands[b]!.middle.add(middle, noise, level);
      bands[b]!.side.add(side, noise, level * 0.6);
    }
    for (let i = 0; i < left.length; i++) {
      left[i]! += middle[i]! + side[i]!;
      right[i]! += middle[i]! - side[i]!;
    }
  }
}

/** From the car's side to the edge of the platform's roof (m). */
const EDGE_M = STATION_ROOF_FRONT_LATERAL_M - CARRIAGE_WALL_LATERAL;
const SALT_GUST = 0x8a10;

/** From what is left of a sound through the shut doors, to all of it as they stand open. */
const through = (shut: number, doors: number): number => shut + (1 - shut) * doors;

type Side = 'right' | 'left';

/** All of it together (OutsideSynth.ts has one). */
export class Rain {
  private readonly roof: readonly Patter[];
  private readonly glass: Ticks;
  private readonly land: Land;
  /** The platform's roof and eaves, on the side the doors open on: past the window, or across the aisle. */
  private readonly shelters: Readonly<Record<Side, Patter>>;
  private readonly eaves: Readonly<Record<Side, Ticks>>;
  /** How much of the platform on each side was last heard. */
  private readonly near: Record<Side, number> = { right: 0, left: 0 };
  private rain = 0;
  private wet = 0;
  private doors = 0;
  private time = 0;
  /** How long it still rings (s). */
  private rings = 0;

  constructor(
    private readonly rate: number,
    private readonly block: number,
    private readonly seed: number,
  ) {
    const { roof, glass, shelter, eaves } = RAIN;
    const noise = (salt: number): Noise => new Noise(seed ^ salt);
    this.roof = roof.spots.map(([along, out], i) => new Patter(rate, noise(0x71c9a3b5 + i * 0x1f35), roof, along, out));
    this.glass = new Ticks(rate, noise(0x1d6e42f7), glass, glass.out);
    this.land = new Land(rate, block, noise(0x5e3b9c11));
    const beyond = { right: DOORS_OUT.right + EDGE_M, left: DOORS_OUT.left - EDGE_M };
    this.shelters = { right: new Patter(rate, noise(0x2ab7d059), shelter, -1, beyond.right + 1), left: new Patter(rate, noise(0x2ab7d059), shelter, -1, beyond.left - 1) };
    this.eaves = { right: new Ticks(rate, noise(0x64f1083d), eaves, beyond.right), left: new Ticks(rate, noise(0x64f1083d), eaves, beyond.left) };
  }

  /** Adds the next block of it, `air` being the weather and the doors as last told. */
  add(left: Float32Array, right: Float32Array, { tunnels, platforms, facing }: Scenery, { distance, speed }: Moment, air: Air): void {
    const { rate, block, roof } = this;
    const dt = block / rate;
    if (air.rain > 0 || air.wet > 0) this.rings = RINGS_S;
    else if (this.rain < SILENT && this.wet < SILENT) {
      // What still sounds rings out; then there is none.
      if (this.rings <= 0) return;
      this.rings -= dt;
      this.rain = this.wet = 0;
    }
    const comes = approach(dt, RAIN.comes);
    this.rain += (air.rain - this.rain) * comes;
    this.wet += (air.wet - this.wet) * comes;
    this.doors += (air.doors - this.doors) * comes;
    this.time += dt;

    const run = runningGain(speed);
    const big = RAIN.least + (1 - RAIN.least) * this.rain;
    for (let s = 0; s < roof.length; s++) {
      // A tunnel's mouth goes over the roof from the end the train goes to.
      const open = this.open(tunnels, distance + Math.sign(RAIN.roof.spots[s]![0]) * RAIN.ahead);
      roof[s]!.add(left, right, RAIN.roof.drops * this.rain * this.gust(s), big * open);
    }
    const open = this.open(tunnels, distance);
    const { still, run: more, driven, brighter, level } = RAIN.glass;
    this.glass.add(left, right, (still + more * run) * this.rain * this.gust(3), level * big * open * (1 + (driven - 1) * run), 1 + (brighter - 1) * run);
    this.land.add(left, right, this.rain ** 0.7 * open * this.gust(4), this.doors);

    const quiet = 1 / (1 + (speed / RAIN.stands) ** 2);
    this.beside('right', platforms, left, right, distance, quiet * open);
    this.beside('left', facing, left, right, distance, quiet * open);
  }

  /** The platform on one side, where the train is at one with a roof. */
  private beside(side: Side, platforms: readonly PlatformSpan[], left: Float32Array, right: Float32Array, distance: number, loud: number): void {
    let at = 0;
    for (let p = 0; p < platforms.length; p++) {
      const { start, end, open } = platforms[p]!;
      if (open) continue;
      at = Math.max(at, 1 - smoothstep(RAIN.roofM[0], RAIN.roofM[1], Math.abs(distance - (start + end) / 2)));
    }
    const { shelter, eaves } = RAIN;
    const big = RAIN.least + (1 - RAIN.least) * this.rain;
    const heard = at * loud;
    if (heard < 1e-3 && this.near[side] < 1e-3) return;
    this.near[side] = heard;
    this.shelters[side].add(left, right, shelter.drops * this.rain * this.gust(5), big * heard * through(shelter.shut, this.doors));
    const { muffled } = eaves;
    this.eaves[side].add(left, right, eaves.drops * this.rain + eaves.after * this.wet, eaves.level * heard * through(muffled.level, this.doors), through(muffled.hz, this.doors));
  }

  /** How much of what falls at a place on the line falls on the train there: none in a tunnel. */
  private open(tunnels: readonly Span[], at: number): number {
    return 1 - coverAll(tunnels, at, RAIN.reach);
  }

  /** How much more or less falls just now on one part of it all, round 1. */
  private gust(part: number): number {
    const { share, seconds } = RAIN.gusts;
    return 1 + share * (valueNoise1D(this.seed, SALT_GUST + part, this.time / seconds[0]) + valueNoise1D(this.seed, SALT_GUST + 16 + part, this.time / seconds[1]) - 1);
  }
}
