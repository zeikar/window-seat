import { describe, expect, it } from 'vitest';
import { AUTO_QUALITY_OVERLOAD_MS, AUTO_QUALITY_STABLE_MS, AUTO_QUALITY_WARMUP_MS } from '../config';
import { AutoQualityPolicy } from '../render/autoQuality';
import { chance } from '../testing/display';
import { aboutTime, FULL_PLAN, measurePlan, PASSES, planSteps, remainingMs, SHORT_PLAN, watchesAuto } from './plan';

describe('the measuring plan', () => {
  it('times every preset at every reference view, rides at each, and lets auto choose, in under four minutes', () => {
    const steps = planSteps(FULL_PLAN);
    expect(steps.filter((s) => s.kind === 'view')).toHaveLength(4 * 7);
    expect(steps.filter((s) => s.kind === 'ride').map((s) => s.preset)).toEqual(['low', 'medium', 'high', 'ultra']);
    expect(steps.filter((s) => s.kind === 'auto')).toHaveLength(1);
    const passes = steps.filter((s) => s.kind === 'pass');
    expect(passes).toHaveLength(PASSES.length * 3);
    expect(passes.map((s) => s.preset).filter((p, i, all) => p !== all[i - 1])).toEqual(['high', 'ultra']);
    expect(steps.filter((s) => s.kind === 'bloom')).toHaveLength(1);
    // Among each preset's own steps: no preset is put in force twice for them.
    const presets = steps.flatMap((s) => (s.kind === 'auto' ? [] : [s.preset]));
    expect(presets.filter((p, i) => p !== presets[i - 1])).toEqual(['low', 'medium', 'high', 'ultra']);
    expect(remainingMs(steps, 0, 0)).toBeLessThan(230_000);
  });

  it('watches auto long enough to see it step up, and settle after', () => {
    const { settleMs, ms, afterMs } = FULL_PLAN.auto!;
    const up = AUTO_QUALITY_WARMUP_MS + AUTO_QUALITY_STABLE_MS;
    expect(settleMs).toBeGreaterThanOrEqual(up);
    // Room for a timer that reads over the limit for a while first.
    expect(ms).toBeGreaterThanOrEqual(up + 5000);
    // A step back down takes a warm-up and up to twice the overload's time.
    expect(afterMs).toBeGreaterThanOrEqual(AUTO_QUALITY_WARMUP_MS + 2 * AUTO_QUALITY_OVERLOAD_MS);
    // What is announced for it holds the usual ride: a step up, and what comes after.
    expect(planSteps(FULL_PLAN)[0]!.ms).toBeGreaterThanOrEqual(up + afterMs);
  });

  /** Auto's ride on a 60 Hz display, its frames in time, with these GPU times (ms), as the run watches it: when it went up, and when the watching ended (ms). */
  function watched(timer: (at: number, preset: string) => number): { up: number | null; end: number } {
    const policy = new AutoQualityPolicy('medium');
    let up: number | null = null;
    let at = 0;
    for (; watchesAuto(FULL_PLAN.auto!, at, up, policy.status()); at += 1000 / 60) {
      policy.interval(1000 / 60, at, 1000 / 60, 1000 / 60);
      if (policy.sample(timer(at, policy.preset), 'gpu', at) === null) continue;
      up = at;
      policy.commit();
    }
    return { up, end: at };
  }

  it('sees auto go up on an Apple M4, whose Medium reads about the limit and over it at first', () => {
    for (const overForMs of [0, 5000, 9000, 11_000, 14_000]) {
      let seen = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const random = chance(seed);
        // Medium 8.46 ms at the median and 9.71 at p90 (2026-12-31), over 10 at p90 before that.
        const spread = () => (1.25 / 1.2816) * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
        const { up, end } = watched((at, preset) => (preset === 'high' ? 19.5 : (at < overForMs ? 9.6 : 8.46) + spread()));
        if (up === null) continue;
        seen++;
        expect(end - up).toBeGreaterThanOrEqual(FULL_PLAN.auto!.afterMs);
      }
      expect(seen, `over for ${overForMs} ms`).toBeGreaterThanOrEqual(38);
    }
  });

  it('watches auto go up where its timer swings far over the limit every few seconds (#372)', () => {
    // An Apple M1 Max: p90 about 7 ms and for a moment well over, no frame late.
    const { up, end } = watched((at, preset) => (preset === 'high' ? 15 : at % 8000 < 7500 ? 6.5 : 16));
    expect(up).not.toBeNull();
    expect(end - up!).toBeGreaterThanOrEqual(FULL_PLAN.auto!.afterMs);
  });

  it('watches on where a heavy stretch has just used up the time counted (#372)', () => {
    const { settleMs, ms } = FULL_PLAN.auto!;
    const { up } = watched((at) => (at > settleMs / 2 && at < settleMs + 500 ? 16 : 6.5));
    expect(up).toBeGreaterThan(settleMs);
    expect(up).toBeLessThan(ms);
  });

  it('watches auto no longer than it must where it has nothing to decide', () => {
    const { settleMs, ms } = FULL_PLAN.auto!;
    // Far over the limit, the frames in time.
    expect(watched(() => 14)).toEqual({ up: null, end: expect.closeTo(settleMs, -2) });
    // Just over it, it may yet go up.
    expect(watched(() => 10.5)).toEqual({ up: null, end: expect.closeTo(ms, -2) });
    const late = { preset: 'medium', phase: 'measuring', source: 'gpu', measured: 8, late: 0.2, room: { ms: 0, bestMs: 0, overMs: 0, late: true } } as const;
    expect(watchesAuto(FULL_PLAN.auto!, settleMs, null, late)).toBe(false);
    expect(watchesAuto(FULL_PLAN.auto!, settleMs, null, { ...late, source: 'raf', late: Number.NaN })).toBe(false);
    expect(watchesAuto(FULL_PLAN.auto!, settleMs, null, { ...late, phase: 'overloaded' })).toBe(true);
  });

  it('is shortened only where testable, and only when asked', () => {
    expect(measurePlan('?measure', true)).toBe(FULL_PLAN);
    expect(measurePlan('?measure=short', false)).toBe(FULL_PLAN);
    expect(measurePlan('?measure=short', true)).toBe(SHORT_PLAN);
    expect(measurePlan('?measure=short&presets=high,nope', true)).toEqual({ ...SHORT_PLAN, presets: ['high'] });
    expect(measurePlan('?measure=short&presets=nope', true)).toBe(SHORT_PLAN);
  });

  it('estimates the time left by the pace so far', () => {
    const steps = planSteps(FULL_PLAN);
    const all = remainingMs(steps, 0, 0);
    expect(remainingMs(steps, steps.length, all)).toBe(0);
    // Twice as slow over the first steps: twice as long for the rest.
    const behind = steps.slice(0, 10).reduce((sum, s) => sum + s.ms, 0);
    expect(remainingMs(steps, 10, 2 * behind)).toBeCloseTo(2 * (all - behind));
  });

  it('says a time in words', () => {
    expect([0, 12_000, 58_000, 61_000, 140_000].map(aboutTime)).toEqual(['about 10 s', 'about 10 s', 'about 1 min', 'about 1 min', 'about 2 min 20 s']);
  });
});
