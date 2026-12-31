import { describe, expect, it } from 'vitest';
import {
  AUTO_QUALITY_LATE_FRAME,
  FPS_CAP,
  FRAME_EARLY_TOLERANCE_MS,
  FRAME_RESYNC_MS,
  MAX_DT_S,
  REFRESH_CALLBACKS,
  REFRESH_WAIT_MS,
} from '../config';
import { chance, holds, STAMPS, watch, type DisplayOptions } from '../testing/display';
import { FrameClock, pictureMs, SKIP } from './frameClock';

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

describe('FrameClock, the refresh measured (#276)', () => {
  /** A clock as the engine starts it. */
  const measuring = (): FrameClock => {
    const clock = newClock();
    clock.measure();
    return clock;
  };

  /** The clock of before #276, copied: 60 a second whatever the display. */
  class OldGrid {
    private fresh = true;
    private last = 0;
    private next = 0;
    tick(now: number): number {
      if (this.fresh) {
        this.fresh = false;
        this.last = now;
        this.next = now + 1000 / FPS_CAP;
        return 0;
      }
      const early = this.next - now;
      if (early > FRAME_EARLY_TOLERANCE_MS) return SKIP;
      const elapsed = now - this.last;
      this.last = now;
      if (early >= -FRAME_RESYNC_MS && early <= FRAME_RESYNC_MS) this.next = now + 1000 / FPS_CAP;
      else {
        this.next += 1000 / FPS_CAP;
        if (this.next <= now) this.next = now + 1000 / FPS_CAP;
      }
      return Math.min(Math.max(elapsed, 0), MAX_DT_S * 1000) / 1000;
    }
  }

  type Load = (random: () => number) => (picture: number) => number;
  const LOADS: Readonly<Record<string, Load>> = {
    'no load': () => () => 3,
    '10 ms': () => () => 10,
    '14 ms': () => () => 14,
    '13 to 15 ms': (random) => () => 13 + 2 * random(),
    '25 ms': () => () => 25,
    '24 and 6 ms in turn': () => (i) => (i % 2 ? 6 : 24),
    'one in ten of 18 to 30 ms': (random) => () => (random() < 0.1 ? 18 + 12 * random() : 5),
    '6 to 30 ms': (random) => () => 6 + 24 * random(),
    'runs of light and heavy': (random) => (i) => (i % 200 < 100 ? 5 : 20) + 8 * random(),
  };
  const oneIn = (n: number, random: () => number) => () => random() < 1 / n;

  /** The display (Hz), and the refreshes a picture is held for. */
  const UNEVEN = [[72, 1], [75, 1], [85, 2], [90, 2], [100, 2], [110, 2], [144, 2], [155, 3], [165, 3], [200, 3]] as const;
  const EVEN = [30, 48, 50, 59.94, 60, 60.05, 119.88, 120, 180, 240, 360];

  describe.each(STAMPS)('with "%s" stamps', (stamps) => {
    it.each(UNEVEN)('holds every picture equally long at %i Hz, for %i refreshes', (hz, held) => {
      const random = chance(hz);
      const clock = measuring();
      const pictures = watch(clock, { hz, seconds: 60, stamps, jitter: () => random() - 0.5 });
      expect(new Set(holds(pictures))).toEqual(new Set([held]));
      expect(clock.pacing.held).toBe(held);
      expect(Math.abs(clock.pacing.hz / hz - 1)).toBeLessThan(0.03);
      // The ride goes on by the time that passed, but for a stamp's jitter at each end.
      const spent = pictures.at(-1)!.at - pictures[0]!.at;
      expect(Math.abs(pictures.reduce((sum, { dt }) => sum + dt * 1000, 0) - spent)).toBeLessThan(2);
    });

    it('is the old grid, picture for picture, where the refresh is a multiple of 60 Hz, slower, or unknown', () => {
      for (const hz of [...EVEN, 80, 75]) {
        for (const [label, load] of Object.entries(LOADS)) {
          const options = (seed: number): DisplayOptions => {
            const random = chance(seed);
            return { hz, seconds: 20, stamps, work: load(chance(seed + 1)), missed: oneIn(100, chance(seed + 2)), jitter: () => (random() - 0.5) * 0.4 };
          };
          // At 75 Hz every other callback of the measurement is missed: it knows nothing.
          let callbacks = 0;
          const missed = hz === 75 ? () => ++callbacks < 40 && callbacks % 3 === 0 : null;
          const old = new OldGrid();
          const clock = measuring();
          const both: { drawn: number[]; wanted: number[] } = { drawn: [], wanted: [] };
          watch(
            {
              get measuring() {
                return clock.measuring;
              },
              listen: (now) => clock.listen(now),
              tick: (now) => {
                const dt = clock.tick(now);
                both.drawn.push(dt);
                both.wanted.push(old.tick(now));
                return dt;
              },
            },
            { ...options(7), ...(missed ? { missed } : {}) },
          );
          expect(both.drawn, `${hz} Hz, ${label}`).toEqual(both.wanted);
          expect(clock.heldMs, `${hz} Hz, ${label}`).toBe(0);
        }
      }
    });

    it.each([75, 90, 144, 165])('keeps the hold through a stall a second and a callback missed now and then at %i Hz', (hz) => {
      const clock = measuring();
      const held = UNEVEN.find(([rate]) => rate === hz)![1];
      const perSecond = Math.round(hz / held);
      const pictures = watch(clock, { hz, seconds: 60, stamps, work: (i) => (i % perSecond === 0 ? 40 + ((i * 7919) % 160) : 3), missed: oneIn(100, chance(4)) });
      expect(clock.pacing.held).toBe(held);
      const all = holds(pictures);
      expect(all.filter((refreshes) => refreshes === held).length).toBeGreaterThan(0.9 * all.length);
    });

    it.each([
      [75, 60], [90, 60], [85, 60], [100, 60], [144, 60], [165, 60], [75, 120], [90, 120], [100, 120], [144, 120], [165, 120], [75, 144], [90, 144], [144, 100], [144, 90], [144, 240], [165, 75],
    ])('gives the hold of %i Hz up within a second or so on a display of %i Hz', (from, to) => {
      const clock = measuring();
      const random = chance(from + to);
      const work = (i: number) => (i % 5 === 0 ? 5 + 10 * random() : 4);
      watch(clock, { hz: (at) => (at < 5000 ? from : to), seconds: 7, stamps, work });
      // Harmless where every picture still falls on a refresh of its own.
      if (from === 75 && to === 60) return expect(clock.pacing.held).toBe(1);
      expect(clock.heldMs).toBe(0);
      // Measured again when the page has been away: what a clock new on this display knows.
      clock.stop();
      clock.start();
      clock.measure();
      const pictures = watch(clock, { hz: to, seconds: 5, stamps });
      const fresh = UNEVEN.find(([rate]) => rate === to)?.[1] ?? 0;
      expect(clock.pacing.held).toBe(fresh);
      if (fresh > 0) expect(new Set(holds(pictures))).toEqual(new Set([fresh]));
    });

    it('gives the hold up under a load that breaks it, for the grid that suits a slower one', () => {
      for (const hz of [85, 90, 100, 144, 165]) {
        const clock = measuring();
        watch(clock, { hz, seconds: 10, stamps, work: (i) => (i < 100 ? 3 : 32) });
        expect(clock.heldMs, `${hz} Hz`).toBe(0);
      }
    });
  });

  it('knows nothing of a refresh its callbacks disagree on, and waits no longer than it may', () => {
    const clock = measuring();
    let now = 0;
    const gaps = [7, 14, 7, 21, 7, 28, 14, 7, 21];
    expect(clock.listen(now)).toBe(true);
    let i = 0;
    while (clock.listen((now += gaps[i++ % gaps.length]!))) expect(now).toBeLessThan(REFRESH_WAIT_MS);
    expect(now).toBeGreaterThanOrEqual(REFRESH_WAIT_MS);
    expect(clock.pacing).toEqual({ hz: Number.NaN, held: 0 });
    expect(clock.measuring).toBe(false);

    // Unknown, so asked again; here callbacks hardly come.
    clock.measure();
    expect(clock.measuring).toBe(true);
    expect(clock.listen(1000)).toBe(true);
    expect(clock.listen(1000 + REFRESH_WAIT_MS)).toBe(false);
    expect(clock.heldMs).toBe(0);

    // A browser that blurs its stamps gives the same one over and over.
    clock.doubt();
    clock.measure();
    for (let i = 0; i < REFRESH_CALLBACKS; i++) clock.listen(2000 + (i >= 7 ? 100 : 0));
    expect([clock.pacing.hz, clock.heldMs]).toEqual([Number.NaN, 0]);
  });

  it('never takes a 60 Hz display for another, however busy the page is as it is measured', () => {
    for (const stamps of STAMPS) {
      for (let seed = 1; seed <= 300; seed++) {
        const random = chance(seed);
        const clock = measuring();
        // The callbacks measured do nothing: what keeps the page busy misses some, and delays others.
        watch(clock, { hz: 60, seconds: 0.6, stamps, missed: () => random() < 0.2, jitter: () => random() - 0.5 });
        expect(clock.heldMs, `${stamps}, ${seed}`).toBe(0);
      }
    }
  });

  it.each([
    [75, 1, [12, 20, 3, 12, 19, 7, 14, 13, 13]],
    [75, 1, [17, 15, 11, 10, 13, 13, 14, 13, 13]],
    [75, 1, [6, 14, 18, 8, 14, 13, 13, 14, 13]],
    [144, 2, [3, 12, 2, 11, 5, 9, 7, 7, 7]],
  ])('listens on while the page is still busy starting, and knows a %i Hz display once it is quiet', (hz, held, busy) => {
    // Stamps at the callbacks' start, in whole ms; the 75 Hz ones as logged on a real page.
    const clock = measuring();
    let now = 0;
    clock.listen(now);
    for (const gap of busy) expect(clock.listen((now += gap))).toBe(true);
    const quiet = now;
    let refresh = 0;
    while (clock.listen(quiet + Math.floor((++refresh * 1000) / hz)));
    expect(clock.pacing.held).toBe(held);
    expect(refresh).toBeLessThan(REFRESH_CALLBACKS);
  });

  it('is not put off by one stall in the measurement', () => {
    const clock = measuring();
    let now = 0;
    for (let i = 0; i < REFRESH_CALLBACKS; i++) clock.listen((now += i === 3 ? 250 : 1000 / 144));
    expect(clock.pacing.held).toBe(2);
  });

  it('measures only what is in doubt', () => {
    const clock = measuring();
    watch(clock, { hz: 90, seconds: 1 });
    clock.stop();
    clock.start();
    clock.measure();
    expect(clock.measuring).toBe(false);
    clock.doubt();
    expect(clock.heldMs).toBe(0);
    clock.measure();
    expect(clock.measuring).toBe(true);
  });
});

describe('how long a picture is due to be shown for', () => {
  /** A minute of a page with little to do, on a clock that measured the display: with the longest it showed a picture for (ms). */
  function lightPage(hz: number) {
    const clock = newClock();
    clock.measure();
    const random = chance(3);
    const shown = watch(clock, { hz, seconds: 60, jitter: () => 0.6 * (random() - 0.5) });
    return { clock, longest: (1000 * Math.max(...holds(shown.slice(10)))) / hz };
  }

  it.each([48, 50, 57.5, 59.94, 60, 61, 63, 72, 75, 90, 100, 119.88, 120, 122, 144, 165, 180, 240])('is what a light page keeps to at %d Hz', (hz) => {
    const { clock, longest } = lightPage(hz);
    expect(clock.dueMs).toBeGreaterThan(13);
    expect(clock.dueMs).toBe(pictureMs(clock.pacing.hz, clock.pacing.held, FPS_CAP));
    // Never late, as auto takes it.
    expect(longest).toBeLessThan(AUTO_QUALITY_LATE_FRAME * clock.dueMs);
  });

  it.each([62, 62.5, 80, 124, 125])('is 0 at %d Hz, where the grid skips a refresh however light the page', (hz) => {
    const { clock, longest } = lightPage(hz);
    expect(clock.dueMs).toBe(0);
    expect(longest).toBeGreaterThan((AUTO_QUALITY_LATE_FRAME * 1000) / FPS_CAP);
    expect(pictureMs(Number.NaN, 0, FPS_CAP)).toBe(0);
  });

  it('stays where late pictures broke the hold, and goes with the display', () => {
    const clock = newClock();
    clock.measure();
    expect(clock.dueMs).toBe(0);
    watch(clock, { hz: 144, seconds: 10, work: (i) => (i % 2 ? 20 : 3) });
    expect(clock.pacing.held).toBe(0);
    expect(clock.dueMs).toBeCloseTo(2000 / 144, 1);
    clock.doubt();
    expect(clock.dueMs).toBe(0);
  });
});
