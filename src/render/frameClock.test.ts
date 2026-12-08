import { describe, expect, it } from 'vitest';
import {
  FPS_CAP,
  FRAME_EARLY_TOLERANCE_MS,
  FRAME_RESYNC_MS,
  MAX_DT_S,
} from '../config';
import { FrameClock, SKIP } from './frameClock';

const newClock = (): FrameClock =>
  new FrameClock({
    fpsCap: FPS_CAP,
    maxDt: MAX_DT_S,
    earlyToleranceMs: FRAME_EARLY_TOLERANCE_MS,
    resyncMs: FRAME_RESYNC_MS,
  });

const NORMAL_FRAME_S = 1 / FPS_CAP;

/** Deterministic jitter in [-amplitude, +amplitude] ms (a fixed LCG, so runs repeat). */
function jitterSequence(amplitude: number, seed = 12345): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return (state / 4294967296) * 2 * amplitude - amplitude;
  };
}

/** Feeds `count` refreshes at `hz` (plus optional jitter) and returns each tick's result. */
function run(clock: FrameClock, hz: number, count: number, jitter?: () => number): number[] {
  const results: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = 1000 + (i * 1000) / hz + (jitter ? jitter() : 0);
    results.push(clock.tick(t));
  }
  return results;
}

const drawn = (results: number[]): number => results.filter((r) => r !== SKIP).length;

describe('FrameClock', () => {
  it('caps dt at 0.1 s', () => {
    const clock = newClock();
    expect(clock.tick(1000)).toBe(0);
    expect(clock.tick(1000 + 5000)).toBe(MAX_DT_S);
    expect(MAX_DT_S).toBe(0.1);
    // A 250 ms stall is still capped.
    expect(clock.tick(1000 + 5000 + 250)).toBe(0.1);
    // A normal frame afterwards is not.
    expect(clock.tick(1000 + 5000 + 250 + 1000 / 60)).toBeCloseTo(1 / 60, 9);
  });

  it('draws every frame at 60 Hz', () => {
    const results = run(newClock(), 60, 600);
    expect(results).not.toContain(SKIP);
    for (const dt of results.slice(1)) expect(dt).toBeCloseTo(1 / 60, 9);
  });

  it('draws every frame at 60 Hz when timestamps jitter early and late', () => {
    const results = run(newClock(), 60, 6000, jitterSequence(2));
    expect(results).not.toContain(SKIP);
  });

  it('never drops a frame on a display running slightly faster than 60 Hz', () => {
    // 60.05 Hz for ten minutes: the timestamps creep earlier than the 60 fps slots.
    const results = run(newClock(), 60.05, 60.05 * 600, jitterSequence(1));
    expect(results).not.toContain(SKIP);
  });

  it('draws every other frame at 120 Hz', () => {
    const results = run(newClock(), 120, 1200);
    results.forEach((r, i) => {
      if (i % 2 === 0) expect(r, `refresh ${i}`).not.toBe(SKIP);
      else expect(r, `refresh ${i}`).toBe(SKIP);
    });
    for (const dt of results.filter((r, i) => i > 0 && r !== SKIP)) {
      expect(dt).toBeCloseTo(1 / 60, 9);
    }
  });

  it('draws every other frame at 120 Hz with jittered timestamps', () => {
    const results = run(newClock(), 120, 1200, jitterSequence(1.5));
    expect(drawn(results)).toBe(600);
    results.forEach((r, i) => expect(r === SKIP, `refresh ${i}`).toBe(i % 2 === 1));
  });

  it.each([119.88, 119.99])(
    'never draws two refreshes in a row on a slightly slow 120 Hz display (%f Hz, jittered)',
    (hz) => {
      // Ten minutes: without re-anchoring on slightly-late frames, the drawn refreshes drift
      // later than their slots until a skipped one lands inside the early tolerance.
      const results = run(newClock(), hz, Math.round(hz * 600), jitterSequence(0.5));
      for (let i = 1; i < results.length; i++) {
        expect(results[i - 1] !== SKIP && results[i] !== SKIP, `refreshes ${i - 1} and ${i}`).toBe(
          false,
        );
      }
      expect(drawn(results)).toBeGreaterThanOrEqual(Math.floor(results.length / 2));
    },
  );

  it('draws every refresh on a 59.94 Hz display', () => {
    const results = run(newClock(), 59.94, Math.round(59.94 * 600), jitterSequence(0.5));
    expect(results).not.toContain(SKIP);
  });

  it.each([75, 90, 144, 165, 240])('averages at most 60 fps at %i Hz', (hz) => {
    const seconds = 60;
    const frames = drawn(run(newClock(), hz, hz * seconds));
    expect(frames).toBeLessThanOrEqual(60 * seconds + 1);
    expect(frames).toBeGreaterThanOrEqual(59 * seconds);
  });

  it('draws every refresh on a display slower than the cap', () => {
    const results = run(newClock(), 30, 300);
    expect(results).not.toContain(SKIP);
    for (const dt of results.slice(1)) expect(dt).toBeCloseTo(1 / 30, 9);
  });

  it('skips while stopped and resumes after a long hide without a jump', () => {
    const clock = newClock();
    let t = 1000;
    for (let i = 0; i < 60; i++, t += 1000 / 60) clock.tick(t);

    clock.stop();
    expect(clock.isRunning).toBe(false);
    // Some browsers still deliver a refresh or two while hiding.
    expect(clock.tick(t)).toBe(SKIP);

    // Hidden for ten minutes.
    t += 10 * 60 * 1000;
    clock.start();
    expect(clock.isRunning).toBe(true);

    const first = clock.tick(t);
    expect(first).not.toBe(SKIP);
    expect(first).toBeLessThanOrEqual(NORMAL_FRAME_S);
    // And the frame after that is a normal frame again.
    expect(clock.tick(t + 1000 / 60)).toBeCloseTo(NORMAL_FRAME_S, 9);
  });

  it('ignores start while already running', () => {
    const clock = newClock();
    clock.tick(1000);
    clock.start();
    expect(clock.tick(1000 + 1000 / 60)).toBeCloseTo(1 / 60, 9);
  });
});
