import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, SPEED_MAX } from '../config';
import { beat, pitch } from '../testing/notes';
import type { Strike } from '../world/loop';
import { Noise } from './dsp';
import { Knocks } from './knocks';
import { limit } from './limit';
import { createMotion, predictMotion } from './motion';
import { KNOCK, MIX, TURNOUT, WET } from './tone';
import { AXLES, OWN_FROM } from './train';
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
      // As far apart as good joints and bad ones are, and their parts' shares; no more.
      expect(Math.abs(20 * Math.log10(loudness(a) / loudness(b)))).toBeLessThan(KNOCK.spread.joint + KNOCK.spread.blow + 3);
      expect(knock(joint)).toEqual(a);
    }
  });

  it("tells a joint's own strength to every wheel that crosses it", () => {
    const strength = (axle: number, joint: number): number => {
      const [left, right] = [new Float32Array(RATE / 10), new Float32Array(RATE / 10)];
      const knocks = new Knocks(RATE, 7, new Noise(1));
      knocks.strike(axle, joint, CRUISE_SPEED, 0);
      knocks.add(left, right);
      return 20 * Math.log10(loudness(left));
    };
    const joints = Array.from({ length: 60 }, (_, i) => 100 + i);
    const [first, second] = [0, 1].map((axle) => {
      const all = joints.map((joint) => strength(OWN_FROM + axle, joint));
      const mean = all.reduce((sum, x) => sum + x, 0) / all.length;
      return all.map((x) => x - mean);
    }) as [number[], number[]];
    const dot = (a: number[], b: number[]): number => a.reduce((sum, x, i) => sum + x * b[i]!, 0);
    expect(dot(first, second) / Math.sqrt(dot(first, first) * dot(second, second))).toBeGreaterThan(0.4);
  });

  it('strikes a frog harder than a good joint and the blades softer, dry both', () => {
    const blow = (kind: keyof typeof TURNOUT | null, place: number): Float32Array => {
      const [left, right] = [new Float32Array(RATE / 4), new Float32Array(RATE / 4)];
      const knocks = new Knocks(RATE, 7, new Noise(place));
      knocks.strike(OWN_FROM, place, 33 / 3.6, 0, kind ? TURNOUT[kind] : undefined);
      knocks.add(left, right);
      return left;
    };
    const places = Array.from({ length: 24 }, (_, i) => 1000 + i);
    const strength = (kind: keyof typeof TURNOUT | null): number => places.reduce((sum, at) => sum + 20 * Math.log10(loudness(blow(kind, at))), 0) / places.length;
    expect(strength('frog')).toBeGreaterThan(strength(null) + 1);
    expect(strength('frog')).toBeLessThan(strength(null) + 6);
    expect(strength('blades')).toBeLessThan(strength(null) - 2);
    // No more of a note or a tick than the joints' knocks have.
    const mean = (kind: keyof typeof TURNOUT | null, of: (x: Float32Array) => number): number => places.reduce((sum, at) => sum + of(blow(kind, at)), 0) / places.length;
    for (const kind of ['blades', 'frog'] as const) {
      expect(mean(kind, pitch)).toBeLessThan(mean(null, pitch) + 0.05);
      expect(mean(kind, beat)).toBeLessThan(mean(null, beat) + 0.05);
    }
  });

  it('knocks and creaks a little softer on a wet rail, and is the same else (#191)', () => {
    const run = (wet: number, speed: number): Float32Array => {
      const synth = new TrainSynth({ sampleRate: RATE, seed: 7 });
      synth.follower.strikes = [{ kind: 'frog', at: 1230 }];
      const motion = createMotion();
      const out = new Float32Array(BLOCK * 3000);
      for (let at = 0; at < out.length; at += BLOCK) {
        predictMotion({ distance: 1205, speed, acceleration: 0, targetSpeed: SPEED_MAX }, at / RATE, motion);
        synth.render(motion, out.subarray(at, at + BLOCK), new Float32Array(BLOCK), wet);
      }
      return out;
    };
    const [dry, damp, wet] = [0, 0.5, 1].map((x) => run(x, 9));
    expect(dry).not.toEqual(wet);
    // What it takes away is only of the blows themselves: twice as much at twice as wet.
    dry!.forEach((x, i) => expect(Math.abs(x - 2 * damp![i]! + wet![i]!)).toBeLessThan(1e-6));
    const taken = loudness(dry!.map((x, i) => x - wet![i]!)) / loudness(dry!);
    expect(taken).toBeGreaterThan(0.02);
    expect(taken).toBeLessThan(0.25);
    expect(WET.knocks).toBeGreaterThan(0.7);
    expect(WET.creak).toBeGreaterThan(0.7);
    expect(run(1, 0)).toEqual(run(0, 0));
  });

  it('gives every wheel over a turnout its blow, and none where it is told of none', () => {
    const place = 1230;
    const run = (strikes: readonly Strike[]): Float32Array => {
      const synth = new TrainSynth({ sampleRate: RATE, seed: 7 });
      synth.follower.strikes = strikes;
      const motion = createMotion();
      const out = new Float32Array(BLOCK * 2000);
      for (let at = 0; at < out.length; at += BLOCK) {
        predictMotion({ distance: place - 25, speed: 9, acceleration: 0, targetSpeed: SPEED_MAX }, at / RATE, motion);
        synth.render(motion, out.subarray(at, at + BLOCK), new Float32Array(BLOCK));
      }
      return out;
    };
    const plain = run([]);
    const frog = run([{ kind: 'frog', at: place }]);
    const added = frog.map((x, i) => x - plain[i]!);
    const own = AXLES.slice(OWN_FROM, OWN_FROM + 4).map(({ offset }) => (25 - offset) / 9);
    for (const t of own) {
      const at = Math.round(t * RATE);
      expect(loudness(added, at, at + RATE * 0.06)).toBeGreaterThan(3 * loudness(added, at - RATE * 0.06, at - RATE * 0.005));
    }
  });

  it('swells and rings like a thud: neither a click nor a note', () => {
    const [left, right] = [new Float32Array(RATE / 4), new Float32Array(RATE / 4)];
    const sum = new Float32Array(RATE / 4);
    const knocks = 24;
    for (let joint = 0; joint < knocks; joint++) {
      left.fill(0);
      const knock = new Knocks(RATE, 7, new Noise(joint + 1));
      knock.strike(OWN_FROM, joint, CRUISE_SPEED, 0);
      knock.add(left, right);
      for (let i = 0; i < sum.length; i++) sum[i]! += left[i]! ** 2;
    }
    const step = RATE / 500;
    const power = Array.from({ length: 125 }, (_, k) => sum.subarray(k * step, (k + 1) * step).reduce((a, b) => a + b, 0));
    const peak = power.indexOf(Math.max(...power));
    const gone = power.findIndex((p, k) => k > peak && p < power[peak]! / 100);
    expect(peak * 2).toBeGreaterThanOrEqual(6);
    expect(peak * 2).toBeLessThanOrEqual(24);
    expect((gone - peak) * 2).toBeGreaterThan(45);
    expect((gone - peak) * 2).toBeLessThan(110);
  });

  it('sighs once after it stops, and not when the ride begins standing', () => {
    const synth = new TrainSynth({ sampleRate: RATE, seed: 7 });
    const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    const play = (seconds: number, speed: number): number[] =>
      Array.from({ length: Math.round((seconds * RATE) / BLOCK) }, () => {
        synth.render({ joint: 10, past: 3, speed, accel: 0, effort: 0, run: 1, lamps: 0, stood: 0 }, left, right);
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
