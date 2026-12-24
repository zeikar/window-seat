import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED } from '../config';
import { CarBody, jointStrength, thumpsAt } from './body';
import { Noise } from './dsp';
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
    expect(places.length).toBeGreaterThan(20);
    expect(places.length).toBeLessThan(60);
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
      expect(mean).toBeGreaterThan(3);
      expect(mean).toBeLessThan(8);
      expect(new Set(all.map((one) => one.join())).size).toBe(all.length);
    }
    // Mostly at the very start, as the couplings and the panels take the pull.
    expect(away.filter(([first]) => first! < 1).length).toBeGreaterThan(7);
  });
});
