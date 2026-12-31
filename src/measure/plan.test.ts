import { describe, expect, it } from 'vitest';
import { AUTO_QUALITY_OVERLOAD_MS, AUTO_QUALITY_STABLE_MS, AUTO_QUALITY_WARMUP_MS } from '../config';
import { aboutTime, FULL_PLAN, measurePlan, PASSES, planSteps, remainingMs, SHORT_PLAN } from './plan';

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
