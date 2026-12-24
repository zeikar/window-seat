import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED } from '../config';
import { CarBody, jointStrength, Loose, thumpsAt } from './body';
import { BandPass, Noise } from './dsp';
import { BODY } from './tone';
import { OWN_FROM } from './train';
import { BLOCK } from './TrainSynth';

const RATE = 48_000;
const JOINTS = Array.from({ length: 4000 }, (_, joint) => joint);

/** Where on the line (m) loose parts begin to sound on a ride of `metres`. At a coarse rate, as only the places count. */
function heard(metres: number, { seed = 7, from = 1000, rate = 12_000 } = {}): number[] {
  const body = new CarBody(rate, seed, new Noise(1));
  const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  const places: number[] = [];
  let quiet = Infinity;
  for (let at = from; at < from + metres; at += (CRUISE_SPEED * BLOCK) / rate) {
    left.fill(0);
    right.fill(0);
    body.add(left, right, at, CRUISE_SPEED);
    if (Math.max(...left) > 1e-4) {
      if (quiet > 0.3 * rate) places.push(at);
      quiet = 0;
    } else quiet += BLOCK;
  }
  return places;
}

describe("the car's body", () => {
  it('thumps seldom, after strong knocks only, and at the same joints again', () => {
    const thumps = JOINTS.filter((joint) => thumpsAt(7, joint));
    expect(thumps.length / JOINTS.length).toBeGreaterThan(0.08);
    expect(thumps.length / JOINTS.length).toBeLessThan(0.2);
    for (const joint of thumps) expect(jointStrength(7, joint)).toBeGreaterThan(1 - BODY.thump.strongest);
    expect(JOINTS.filter((joint) => thumpsAt(8, joint))).not.toEqual(thumps);
  });

  it('thumps about half a second after the knock, low', () => {
    const joint = JOINTS.find((j) => thumpsAt(7, j))!;
    const body = new CarBody(RATE, 7, new Noise(1));
    const [left, right] = [new Float32Array(RATE * 1.5), new Float32Array(RATE * 1.5)];
    body.strike(OWN_FROM, joint, CRUISE_SPEED, 0);
    body.add(left, right, 0, CRUISE_SPEED);
    expect(left.every((x) => x === 0)).toBe(true);
    body.strike(OWN_FROM + 1, joint, CRUISE_SPEED, 0);
    body.add(left, right, 0, CRUISE_SPEED);
    const begins = left.findIndex((x) => x !== 0) / RATE;
    expect(begins).toBeGreaterThan(0.4);
    expect(begins).toBeLessThan(0.6);
    // Its zero crossings, over the tenth of a second in which it is loudest.
    const loud = left.subarray(Math.round((begins + 0.01) * RATE), Math.round((begins + 0.11) * RATE));
    const turns = loud.reduce((n, x, i) => (i > 0 && x >= 0 !== loud[i - 1]! >= 0 ? n + 1 : n), 0);
    expect(turns).toBeGreaterThanOrEqual(10);
    expect(turns).toBeLessThanOrEqual(14);
    // Over, not only faint.
    expect(left.subarray(RATE * 1.4).every((x) => x === 0)).toBe(true);
  });

  it('rattles or creaks now and then, at places of its own on every line', () => {
    const places = heard(8000);
    // Eight kilometres are eight minutes at a cruise.
    expect(places.length).toBeGreaterThan(12);
    expect(places.length).toBeLessThan(40);
    const gaps = places.slice(1).map((at, i) => at - places[i]!);
    expect(Math.max(...gaps)).toBeGreaterThan(3 * Math.min(...gaps));
    expect(heard(8000)).toEqual(places);
    expect(heard(8000, { seed: 8 })).not.toEqual(places);
  });

  it('sounds once at a place, though the train is put back a little, and not on a jump past it', () => {
    const [place] = heard(3000, { rate: RATE }) as [number];
    const body = new CarBody(RATE, 7, new Noise(1));
    const loudest = (...positions: number[]): number => {
      const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
      let peak = 0;
      for (const at of positions) {
        for (let i = 0; i < 400; i++) {
          left.fill(0);
          right.fill(0);
          body.add(left, right, at, CRUISE_SPEED);
          peak = Math.max(peak, ...left);
        }
      }
      return peak;
    };
    expect(loudest(place - 40, place + 1)).toBe(0);
    expect(loudest(place - 40, place - 1)).toBe(0);
    expect(loudest(place + 0.1)).toBeGreaterThan(1e-3);
    expect(loudest(place - 0.2, place + 0.1)).toBeLessThan(1e-4);
  });

  it('creaks as the train pulls away and brakes, each departure and stop in its own way', () => {
    const rate = 12_000;
    /** The seconds at which it begins to creak while the speed goes evenly from one to the other. */
    const creaks = (at: number, from: number, to: number): number[] => {
      const body = new CarBody(rate, 7, new Noise(1));
      const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
      const seconds = 27;
      const heardAt: number[] = [];
      let [position, quiet] = [at, Infinity];
      for (let t = 0; t < seconds; t += BLOCK / rate) {
        const speed = from + ((to - from) * t) / seconds;
        position += (speed * BLOCK) / rate;
        left.fill(0);
        right.fill(0);
        body.add(left, right, position, speed);
        if (Math.max(...left) > 1e-3) {
          if (quiet > 0.3 * rate) heardAt.push(t);
          quiet = 0;
        } else quiet += BLOCK;
      }
      return heardAt;
    };
    const stations = Array.from({ length: 12 }, (_, i) => 700 * i + 13);
    const [away, braking] = [stations.map((at) => creaks(at, 0, CRUISE_SPEED)), stations.map((at) => creaks(at, CRUISE_SPEED, 0))];
    for (const all of [away, braking]) {
      const mean = all.reduce((sum, one) => sum + one.length, 0) / all.length;
      expect(mean).toBeGreaterThan(1);
      expect(mean).toBeLessThan(4);
      // One without a creak now and then, and no two others alike.
      const some = all.filter((one) => one.length > 0);
      expect(some.length).toBeGreaterThan(7);
      expect(new Set(some.map((one) => one.join())).size).toBe(some.length);
    }
    // Often at the very start, as the couplings and the panels take the pull.
    const atOnce = away.filter(([first]) => first! < 1).length;
    expect(atOnce).toBeGreaterThan(2);
    expect(atOnce).toBeLessThan(11);
  });
});

// What makes a run of ticks a note, and a horn's when they buzz: that they come evenly, or that the
// part they shake rings clearly. Once they did, and riders heard a trumpet (#169).
describe('a creak and a rattle are no notes', () => {
  /** The most alike a sound is to itself a while later, 0 to 1, for delays from `from` to `to` samples. */
  const alike = (x: Float32Array, from: number, to: number): number => {
    let most = 0;
    for (let delay = from; delay < to; delay++) {
      let [both, one, other] = [0, 0, 0];
      for (let i = 0; i + delay < x.length; i++) {
        both += x[i]! * x[i + delay]!;
        one += x[i]! ** 2;
        other += x[i + delay]! ** 2;
      }
      most = Math.max(most, both / Math.sqrt(one * other + 1e-30));
    }
    return most;
  };
  /** How evenly it ticks: its loudness by the millisecond against itself 7 to 60 ms later, over 150 ms, at the most even. */
  const beat = (x: Float32Array): number => {
    const step = RATE / 1000;
    const raw = Float32Array.from({ length: Math.floor(x.length / step) }, (_, t) => Math.hypot(...x.subarray(t * step, (t + 1) * step)));
    const loud = raw.map((_, t) => (raw[t - 1] ?? 0) / 2 + raw[t]! + (raw[t + 1] ?? 0) / 2);
    const spread = (y: Float32Array): number => {
      const mean = y.reduce((a, b) => a + b, 0) / y.length;
      y.forEach((v, i) => (y[i] = v - mean));
      return y.reduce((a, b) => a + b * b, 0);
    };
    const all = spread(loud.slice());
    let most = 0;
    for (let at = 0; at + 150 <= loud.length; at += 25) {
      const part = loud.slice(at, at + 150);
      if (spread(part) > 0.05 * all) most = Math.max(most, alike(part, 7, 60));
    }
    return most;
  };
  /** How clear a pitch it has, 60 to 900 Hz, taken over the whole of it at a quarter of the rate. */
  const pitch = (x: Float32Array): number => {
    const slow = Float32Array.from({ length: x.length / 4 }, (_, i) => x[4 * i]! + x[4 * i + 1]! + x[4 * i + 2]! + x[4 * i + 3]!);
    return alike(slow, Math.round(RATE / 4 / 900), Math.round(RATE / 4 / 60));
  };
  const median = (all: number[]): number => all.slice().sort((a, b) => a - b)[all.length >> 1]!;

  it('by a measure that tells a buzz: even ticks through clear modes', () => {
    const modes = [520, 890, 1480].map((hz) => new BandPass(hz, 6, RATE));
    const horn = Float32Array.from({ length: RATE * 0.4 }, (_, i) => modes.reduce((sum, mode) => sum + mode.process(i % 640 === 0 ? 1 : 0), 0));
    expect(beat(horn)).toBeGreaterThan(0.9);
    expect(pitch(horn)).toBeGreaterThan(0.8);
  });

  for (const name of ['creak', 'rattle'] as const) {
    it(`over many seeds: the ${name}`, () => {
      const beats: number[] = [];
      const pitches: number[] = [];
      for (let seed = 0; seed < 60; seed++) {
        const loose = new Loose(BODY[name], 0, 1, RATE, seed, new Noise(seed + 1));
        loose.begin(3 * seed + 1, 0x6b40, CRUISE_SPEED, 0);
        // Silence before it, as its first tick begins at once.
        const x = new Float32Array(BLOCK * 420);
        const right = new Float32Array(BLOCK);
        for (let at = BLOCK * 20; at < x.length; at += BLOCK) loose.add(x.subarray(at, at + BLOCK), right);
        expect(Math.max(...x)).toBeGreaterThan(0.001);
        beats.push(beat(x));
        pitches.push(pitch(x));
      }
      // Three ticks can fall evenly by chance; a run of them seldom does.
      expect(median(beats)).toBeLessThan(0.78);
      expect(beats.filter((b) => b > 0.9).length).toBeLessThan(9);
      expect(median(pitches)).toBeLessThan(0.3);
      expect(Math.max(...pitches)).toBeLessThan(0.6);
    });
  }
});
