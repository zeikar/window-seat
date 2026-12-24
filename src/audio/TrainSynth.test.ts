import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, RAIL_JOINT_SPACING, SPEED_MAX } from '../config';
import { limit } from './limit';
import { createMotion, predictMotion } from './motion';
import { MIX, type DriveKind } from './tone';
import { BLOCK, TrainSynth } from './TrainSynth';

const RATE = 48_000;

/** Seconds of the train from a distance, at an acceleration (m/s²), told of its motion 60 times a second. */
function hear(seconds: number, speed: number, { accel = 0, drive = 'inverter' as DriveKind, distance = 1200, seed = 7 } = {}): Float32Array {
  const synth = new TrainSynth({ sampleRate: RATE, seed, drive });
  const motion = createMotion();
  const out = new Float32Array(Math.floor((seconds * RATE) / BLOCK) * BLOCK);
  const right = new Float32Array(BLOCK);
  const ride = { distance, speed, acceleration: accel };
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
    // Knock and all: the same axle at joints one after another.
    const x = hear(12, CRUISE_SPEED);
    const every = Math.round((RAIL_JOINT_SPACING / CRUISE_SPEED) * RATE);
    const first = Math.round(((RAIL_JOINT_SPACING - 2.85) / CRUISE_SPEED) * RATE);
    const knocks = Array.from({ length: 7 }, (_, i) => loudness(x, first + i * every, first + i * every + 0.06 * RATE));
    for (let i = 1; i < knocks.length; i++) expect(Math.abs(knocks[i]! / knocks[i - 1]! - 1)).toBeGreaterThan(0.001);
  });

  it('sighs once after it stops, and not when the ride begins standing', () => {
    const synth = new TrainSynth({ sampleRate: RATE, seed: 7, drive: 'inverter' });
    const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    const play = (seconds: number, speed: number): number[] =>
      Array.from({ length: Math.round((seconds * RATE) / BLOCK) }, () => {
        synth.render({ joint: 10, past: 3, speed, accel: 0, run: 1 }, left, right);
        return loudness(left);
      });
    const peak = (x: number[]): number => Math.max(...x);
    const breath = peak(play(4, 0));
    play(0.5, 0.2);
    expect(peak(play(3, 0))).toBeGreaterThan(breath * 3);
    expect(peak(play(6, 0).slice(-1000))).toBeLessThan(breath * 1.5);
  });

  for (const drive of ['inverter', 'resistor'] as const) {
    it(`never clips: ${drive}`, () => {
      for (const speed of [4, CRUISE_SPEED, 120 / 3.6]) {
        for (const x of hear(2, speed, { accel: 0.6, drive })) expect(Math.abs(limit(x * MIX.level * 2))).toBeLessThanOrEqual(MIX.ceiling);
      }
    });
  }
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
