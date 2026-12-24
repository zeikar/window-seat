import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, SPEED_MAX } from '../config';
import { Noise } from './dsp';
import { Knocks } from './knocks';
import { limit } from './limit';
import { createMotion, predictMotion } from './motion';
import { MIX } from './tone';
import { OWN_FROM } from './train';
import { BLOCK, TrainSynth } from './TrainSynth';

const RATE = 48_000;

/** Seconds of the train from a distance, at an acceleration (m/s²), told of its motion 60 times a second. */
function hear(seconds: number, speed: number, { accel = 0, distance = 1200, seed = 7 } = {}): Float32Array {
  const synth = new TrainSynth({ sampleRate: RATE, seed });
  const motion = createMotion();
  const out = new Float32Array(Math.floor((seconds * RATE) / BLOCK) * BLOCK);
  const right = new Float32Array(BLOCK);
  const ride = { distance, speed, acceleration: accel, targetSpeed: SPEED_MAX };
  for (let at = 0; at < out.length; at += BLOCK) {
    const t = at / RATE;
    if (at % (BLOCK * 6) === 0) predictMotion(ride, t, motion);
    synth.render(motion, out.subarray(at, at + BLOCK), right);
  }
  return out;
}

const loudness = (x: Float32Array, from = 0, to = x.length): number => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += x[i]! ** 2;
  return Math.sqrt(sum / (to - from));
};

describe('TrainSynth', () => {
  it('is the same for the same ride and seed, and not for another seed', () => {
    const a = hear(1, 15);
    expect(hear(1, 15)).toEqual(a);
    expect(hear(1, 15, { seed: 8 })).not.toEqual(a);
  });

  it('grows with the speed, and leaves only a breath when the train stands', () => {
    const [still, slow, cruise, fast] = [0, 20 / 3.6, CRUISE_SPEED, SPEED_MAX].map((speed) => loudness(hear(3, speed)));
    expect(still!).toBeGreaterThan(0);
    expect(still!).toBeLessThan(cruise! / 30);
    expect(slow!).toBeLessThan(cruise!);
    expect(cruise!).toBeLessThan(fast!);
  });

  it('makes no two knocks alike', () => {
    // The same axle at joints one after another, the noise in them being the same each time.
    const knock = (joint: number): Float32Array => {
      const [left, right] = [new Float32Array(RATE / 10), new Float32Array(RATE / 10)];
      const knocks = new Knocks(RATE, 7, new Noise(1));
      knocks.strike(OWN_FROM, joint, CRUISE_SPEED, 0);
      knocks.add(left, right);
      return left;
    };
    for (let joint = 50; joint < 60; joint++) {
      const [a, b] = [knock(joint), knock(joint + 1)];
      expect(loudness(a.map((x, i) => x - b[i]!))).toBeGreaterThan(loudness(a) * 0.05);
      expect(Math.abs(20 * Math.log10(loudness(a) / loudness(b)))).toBeLessThan(4);
      expect(knock(joint)).toEqual(a);
    }
  });

  it('sighs once after it stops, and not when the ride begins standing', () => {
    const synth = new TrainSynth({ sampleRate: RATE, seed: 7 });
    const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    const play = (seconds: number, speed: number): number[] =>
      Array.from({ length: Math.round((seconds * RATE) / BLOCK) }, () => {
        synth.render({ joint: 10, past: 3, speed, accel: 0, effort: 0, run: 1 }, left, right);
        return loudness(left);
      });
    const peak = (x: number[]): number => Math.max(...x);
    const breath = peak(play(4, 0));
    play(0.5, 0.2);
    expect(peak(play(3, 0))).toBeGreaterThan(breath * 3);
    expect(peak(play(6, 0).slice(-1000))).toBeLessThan(breath * 1.5);
  });

  it('never clips', () => {
    for (const speed of [4, CRUISE_SPEED, 120 / 3.6]) {
      for (const x of hear(2, speed, { accel: 0.6 })) expect(Math.abs(limit(x * MIX.level * 2))).toBeLessThanOrEqual(MIX.ceiling);
    }
  });

  it('keeps its sound when both ears are summed for one speaker', () => {
    const synth = new TrainSynth({ sampleRate: RATE, seed: 7 });
    const motion = createMotion();
    const ride = { distance: 1200, speed: 8, acceleration: 0.6, targetSpeed: SPEED_MAX };
    const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    let [both, mono] = [0, 0];
    for (let at = 0; at < 6 * RATE; at += BLOCK) {
      predictMotion(ride, at / RATE, motion);
      synth.render(motion, left, right);
      for (let i = 0; i < BLOCK; i++) {
        both += (left[i]! ** 2 + right[i]! ** 2) / 2;
        mono += ((left[i]! + right[i]!) / 2) ** 2;
      }
    }
    expect(10 * Math.log10(mono / both)).toBeGreaterThan(-1.5);
  });
});

describe('the limiter', () => {
  it('leaves a sound alone up to its knee, and lets none past its ceiling', () => {
    expect(limit(MIX.knee)).toBe(MIX.knee);
    expect(limit(-0.3)).toBe(-0.3);
    let last = -Infinity;
    for (let x = -6; x <= 6; x += 0.01) {
      expect(Math.abs(limit(x))).toBeLessThanOrEqual(MIX.ceiling);
      expect(limit(x)).toBeGreaterThanOrEqual(last);
      last = limit(x);
    }
  });
});
