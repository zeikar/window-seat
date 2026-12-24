import { describe, expect, it } from 'vitest';
import { SPEED_MAX } from '../config';
import { depthAt, InverterDrive, onePulseAt, pulseVoltage } from './inverter';
import { DRIVE } from './tone';

const TAU = Math.PI * 2;

/** Strength of `x` at a frequency (Hz) that fits its length a whole number of times. */
function strengthAt(x: ArrayLike<number>, hz: number, rate: number): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < x.length; i++) {
    re += x[i]! * Math.cos((TAU * hz * i) / rate);
    im += x[i]! * Math.sin((TAU * hz * i) / rate);
  }
  return (2 * Math.hypot(re, im)) / x.length;
}

describe('the pulses, in closed form', () => {
  // The real thing: three sines cut by a triangle, a line's voltage being the difference of two phases.
  const rate = 2 ** 21;
  const field = 32;
  const carrier = 32 * 21;
  const depth = 0.7;
  const triangle = (t: number): number => 1 - 4 * Math.abs(((t * carrier + 0.5) % 1) - 0.5);
  const line = Float32Array.from({ length: rate / 32 }, (_, i) => {
    const t = i / rate;
    const phase = (k: number): number => (depth * Math.cos(TAU * field * t - (TAU * k) / 3) > triangle(t) ? 0.5 : -0.5);
    return phase(0) - phase(1);
  });

  it('have the strengths that cutting a sine with a triangle gives', () => {
    const scale = strengthAt(line, carrier + 2 * field, rate) / Math.abs(pulseVoltage(1, 2, depth));
    for (const [n, k] of [[1, 2], [1, -2], [1, 4], [1, -4], [2, 1], [2, -1], [2, 5], [2, -5], [2, 7], [3, 2], [3, 4], [4, 1]] as const) {
      expect(strengthAt(line, n * carrier + k * field, rate) / scale, `${n}c + ${k}f`).toBeCloseTo(Math.abs(pulseVoltage(n, k, depth)), 2);
    }
  });

  it('are nothing at the carrier itself and at every third beside it', () => {
    for (const [n, k] of [[1, 0], [1, 1], [1, 3], [2, 0], [2, 3], [2, 6]] as const) {
      expect(Math.abs(pulseVoltage(n, k, depth))).toBeLessThan(1e-9);
      expect(strengthAt(line, n * carrier + k * field, rate)).toBeLessThan(0.01);
    }
  });
});

describe('the pulses, by the speed', () => {
  it('become one a turn, and many again a little later on the way down, so that no speed flutters between', () => {
    const { from } = DRIVE.onePulse;
    expect([onePulseAt(from * 0.99, false), onePulseAt(from, false)]).toEqual([false, true]);
    expect([onePulseAt(from * 0.97, true), onePulseAt(from * 0.9, true)]).toEqual([true, false]);
  });

  it('reach the full voltage and no more', () => {
    expect(depthAt(0)).toBe(DRIVE.boost);
    expect(depthAt(200)).toBe(1);
  });
});

describe('InverterDrive', () => {
  const rate = 48_000;
  /** Half a second at a steady speed and effort, once it has settled. */
  const steady = (speed: number, effort: number): Float32Array => {
    const drive = new InverterDrive(rate, 7, 0);
    const out = new Float32Array(rate / 2 + 128 * 800);
    const right = new Float32Array(128);
    for (let at = 0; at + 128 <= out.length; at += 128) drive.add(out.subarray(at, at + 128), right, speed, effort);
    return out.subarray(out.length - rate / 2);
  };
  const loudness = (x: Float32Array): number => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);

  it('sings pulling and braking, and rests between', () => {
    const pulling = loudness(steady(5, 1));
    expect(pulling).toBeGreaterThan(0.005);
    expect(loudness(steady(5, -1))).toBeGreaterThan(pulling * 0.5);
    expect(loudness(steady(5, 0))).toBeLessThan(pulling * 0.05);
    // Braking, the motors let go for the last few km/h.
    expect(loudness(steady(1, -1))).toBeLessThan(pulling * 0.05);
  });

  it('climbs with the speed, and hands over to a tone of fewer a turn before it leaves where the floor sings', () => {
    const rotor = (speed: number): number => (speed * DRIVE.fieldPerSpeed) / 2;
    /** The strongest of the rotor's tones, by its number of them a turn. */
    const strongest = (speed: number): number => {
      const x = steady(speed, 1);
      const strengths = DRIVE.tones.map(({ of }) => {
        // The play in the gears spreads a tone over a few Hz.
        const hz = 2 * Math.round((of * rotor(speed)) / 2);
        return Math.max(...[-6, -4, -2, 0, 2, 4, 6].map((off) => strengthAt(x, hz + off, rate)));
      });
      const most = Math.max(...strengths);
      expect(most, `at ${speed} m/s`).toBeGreaterThan(loudness(x) * 0.3);
      return DRIVE.tones[strengths.indexOf(most)]!.of;
    };
    const speeds = [2.8, 4, 5.5, 7.5, 9, 11, 13];
    const heard = speeds.map(strongest);
    expect(new Set(heard).size).toBeGreaterThan(1);
    expect(heard).toEqual([...heard].sort((a, b) => b - a));
    for (const [i, of] of heard.entries()) {
      const hz = of * rotor(speeds[i]!);
      expect(hz).toBeGreaterThan(250);
      expect(hz).toBeLessThan(1000);
    }
  });

  it('folds nothing back: no tone stands above those meant, at any speed', () => {
    for (let speed = 0.5; speed <= SPEED_MAX; speed += 1.7) {
      const x = steady(speed, 1);
      const all = loudness(x);
      for (let hz = 4000; hz < 24_000; hz += 502) expect(strengthAt(x, hz, rate), `${hz} Hz at ${speed} m/s`).toBeLessThan(all * 0.01);
    }
  });

  it('takes about a second to come in and to go, without a step', () => {
    const drive = new InverterDrive(rate, 7, 0);
    const window = 128 * 38;
    const levels: number[] = [];
    for (let i = 0; i < 60; i++) {
      const out = new Float32Array(window);
      const right = new Float32Array(128);
      for (let at = 0; at < window; at += 128) drive.add(out.subarray(at, at + 128), right, 2, i < 30 ? 1 : 0);
      levels.push(loudness(out));
    }
    const full = loudness(steady(2, 1));
    expect(levels[1]!).toBeLessThan(full * 0.4);
    expect(levels[14]!).toBeGreaterThan(full * 0.6);
    expect(levels[31]!).toBeGreaterThan(full * 0.5);
    expect(levels[55]!).toBeLessThan(full * 0.05);
  });
});
