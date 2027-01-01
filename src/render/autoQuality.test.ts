import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_QUALITY_GPU_BUDGET_MS,
  AUTO_QUALITY_LATE_FULL_SHARE,
  AUTO_QUALITY_LATE_PART_SHARE,
  AUTO_QUALITY_LATE_PARTS,
  AUTO_QUALITY_LATE_RELIEF,
  AUTO_QUALITY_LATE_SHARE,
  AUTO_QUALITY_OVERLOAD_MS,
  AUTO_QUALITY_RAF_SLOW,
  AUTO_QUALITY_STABLE_MS,
  AUTO_QUALITY_STEP_UP_MS,
  AUTO_QUALITY_THROTTLE_MS,
  AUTO_QUALITY_WARMUP_MS,
  AUTO_QUALITY_WINDOW,
  FPS_CAP,
  FRAME_EARLY_TOLERANCE_MS,
  FRAME_RESYNC_MS,
  MAX_DT_S,
} from '../config';
import { AUTO_LADDER, AutoQualityPolicy, RefreshEstimator, selectQuantile } from './autoQuality';
import { chance, STAMPS, watch, type Stamps } from '../testing/display';
import { FrameClock, SKIP } from './frameClock';
import { FrameTimeFeed, GpuTimer, type FrameSampleSource, type FrameTimeSink } from './gpuTimer';
import { QUALITY_PRESET_NAMES, type QualityPreset } from './quality';

/** 60 fps: one frame every 16.7 ms. */
const FRAME_MS = 1000 / 60;

interface Switch {
  readonly at: number;
  readonly from: QualityPreset;
  readonly to: QualityPreset;
}

/**
 * Feed `policy` one frame every `interval` ms from `from` to `to` (ms), each frame's time
 * given by `frameTime(t)`. GPU samples come with the intervals `paceMs` between drawn frames on a
 * 60 Hz display, by default late ones, so that a step down is up to the timer alone (and none goes up). A decided switch is committed `applyMs` later, as Quality does
 * outside the frame callback. Returns the switches and where the clock ended.
 */
function run(
  policy: AutoQualityPolicy,
  frameTime: (t: number, preset: QualityPreset) => number,
  options: { from?: number; to: number; source?: FrameSampleSource; interval?: number; applyMs?: number; refreshMs?: number; paceMs?: number | ((t: number) => number) },
): Switch[] {
  const switches: Switch[] = [];
  const interval = options.interval ?? FRAME_MS;
  const source = options.source ?? 'gpu';
  let commitAt = Number.NaN;
  for (let t = options.from ?? 0; t < options.to; t += interval) {
    if (t >= commitAt) {
      policy.commit();
      commitAt = Number.NaN;
    }
    const from = policy.preset;
    const { paceMs = 2 * interval } = options;
    if (source === 'gpu') policy.interval(typeof paceMs === 'number' ? paceMs : paceMs(t), t, FRAME_MS);
    // Intervals come with the refresh period: a 60 Hz display unless the test says.
    const to = policy.sample(frameTime(t, from), source, t, source === 'raf' ? (options.refreshMs ?? FRAME_MS) : Number.NaN);
    if (to !== null) {
      switches.push({ at: t, from, to });
      commitAt = t + (options.applyMs ?? 1);
    }
  }
  if (!Number.isNaN(commitAt)) policy.commit();
  return switches;
}

describe('selectQuantile', () => {
  it('finds the nearest-rank quantile in place, whatever the order, with ties and spikes', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const scratch = new Float64Array(AUTO_QUALITY_WINDOW);
    for (let n = 1; n <= AUTO_QUALITY_WINDOW; n++) {
      for (const kind of ['random', 'sorted', 'reversed', 'ties'] as const) {
        const values = Array.from({ length: n }, (_, i) =>
          kind === 'random' ? random() * 40 : kind === 'sorted' ? i : kind === 'reversed' ? n - i : Math.floor(random() * 3),
        );
        scratch.set(values);
        const sorted = [...values].sort((a, b) => a - b);
        for (const q of [0, 0.5, 0.9, 1]) {
          scratch.set(values);
          const expected = sorted[Math.max(0, Math.ceil(q * n) - 1)];
          expect(selectQuantile(scratch, n, q), `${kind} n=${n} q=${q}`).toBe(expected);
          // Reordered, never changed.
          expect([...scratch.subarray(0, n)].sort((a, b) => a - b)).toEqual(sorted);
        }
      }
    }
  });
});

describe('the auto-quality policy', () => {
  it('steps over the presets in their order, with PLAN §6 budgets', () => {
    expect(AUTO_LADDER).toEqual([...QUALITY_PRESET_NAMES]);
    // GPU p90 budgets: Medium and High 10 ms, Ultra 8 ms. Low's is whole-frame wall time
    // against the pre-epic SwiftShader baseline, and auto never steps below Low anyway.
    expect(AUTO_QUALITY_GPU_BUDGET_MS).toEqual({ medium: 10, high: 10, ultra: 8 });
    // Without timer queries: the rate achieved, under 80% of what the display allows, and
    // never under a fixed cadence of 25 ms or more (a throttle).
    expect([AUTO_QUALITY_RAF_SLOW, AUTO_QUALITY_THROTTLE_MS]).toEqual([1.25, 25]);
    // With them: more than one in twenty of the display's slots without a frame, throughout 2 s.
    expect([AUTO_QUALITY_LATE_SHARE, AUTO_QUALITY_LATE_PART_SHARE, AUTO_QUALITY_LATE_PARTS]).toEqual([0.05, 0.03, 4]);
    // Or as much in all, in stretches: a half second counts in full from one in eight, and one in time takes a quarter off.
    expect([AUTO_QUALITY_LATE_FULL_SHARE, AUTO_QUALITY_LATE_RELIEF]).toEqual([0.125, 0.25]);
    expect(AUTO_QUALITY_WINDOW).toBe(120);
    expect([AUTO_QUALITY_WARMUP_MS, AUTO_QUALITY_OVERLOAD_MS, AUTO_QUALITY_STABLE_MS]).toEqual([2000, 2000, 10_000]);
    // The step up has limits of its own (#326): to High 60% of a 60 fps slot, else 60% of the next preset's budget.
    expect(AUTO_QUALITY_STEP_UP_MS).toEqual({ medium: 6, high: 10, ultra: 4.8 });
    expect(AUTO_QUALITY_STEP_UP_MS.high).toBeCloseTo((0.6 * 1000) / FPS_CAP, 9);
  });

  it('steps down on a sustained overload, about 2 s after the warm-up', () => {
    const policy = new AutoQualityPolicy('medium');
    // 14 ms GPU frames: over Medium's 10 ms from the first.
    const switches = run(policy, () => 14, { to: 30_000 });
    // Low has no GPU budget to break: 14 ms is fine there, so auto stays.
    expect(switches.length).toBe(1);
    const [first] = switches;
    expect(first).toMatchObject({ from: 'medium', to: 'low' });
    // Warm-up (2 s), enough frames for a p90 (5), then 2 s over budget.
    expect(first!.at).toBeGreaterThanOrEqual(AUTO_QUALITY_WARMUP_MS + AUTO_QUALITY_OVERLOAD_MS);
    expect(first!.at).toBeLessThan(AUTO_QUALITY_WARMUP_MS + AUTO_QUALITY_OVERLOAD_MS + 300);
    expect(policy.preset).toBe('low');
    expect(policy.steppedDown).toBe(true);
  });

  it('steps down from Ultra on its 8 ms budget, and again from High after its own warm-up', () => {
    const policy = new AutoQualityPolicy('ultra');
    const switches = run(policy, (_, preset) => (preset === 'ultra' ? 9 : preset === 'high' ? 12 : 4), { to: 20_000 });
    expect(switches.map((s) => s.to)).toEqual(['high', 'medium']);
    // The second step waits for a warm-up and a 2 s overload of its own.
    expect(switches[1]!.at - switches[0]!.at).toBeGreaterThanOrEqual(AUTO_QUALITY_WARMUP_MS + AUTO_QUALITY_OVERLOAD_MS);
  });

  it('does not step down on a single spike, a short burst, or an overload shorter than 2 s', () => {
    // 7 ms frames, late: within Medium's budget, and no ground to step up.
    const spike = new AutoQualityPolicy('medium');
    expect(run(spike, (t) => (Math.abs(t - 5000) < FRAME_MS / 2 ? 250 : 7), { to: 30_000 })).toEqual([]);
    // Nor as the first frame after the warm-up, while the window holds only a few frames.
    const early = new AutoQualityPolicy('medium');
    let spiked = false;
    const earlyPhases = new Set<string>();
    const spikeFirst = () => {
      earlyPhases.add(early.phase);
      if (spiked || early.phase !== 'measuring') return 7;
      spiked = true;
      return 250;
    };
    expect(run(early, spikeFirst, { to: 30_000 })).toEqual([]);
    // It did lift the p90 over budget for a few frames.
    expect(earlyPhases.has('overloaded')).toBe(true);

    // Ten 50 ms frames in a row: under a tenth of the window.
    const burst = new AutoQualityPolicy('medium');
    expect(run(burst, (t) => (t >= 6000 && t < 6000 + 10 * FRAME_MS ? 50 : 7), { to: 30_000 })).toEqual([]);

    // Fifteen in a row: enough to lift the p90 over budget, but it falls back within 2 s as
    // they leave the 120-frame window.
    const short = new AutoQualityPolicy('medium');
    const phases = new Set<string>();
    const burstEnd = 6000 + 15 * FRAME_MS - 1;
    expect(run(short, (t) => (phases.add(short.phase), t >= 6000 && t < burstEnd ? 50 : 7), { to: 30_000 })).toEqual([]);
    expect(phases.has('overloaded')).toBe(true);
    expect(short.phase).toBe('measuring');
    for (const policy of [spike, early, burst, short]) expect([policy.preset, policy.steppedDown, policy.steppedUp]).toEqual(['medium', false, false]);
  });

  it('ignores the first 2 s after load, and after a switch, while shaders compile', () => {
    const policy = new AutoQualityPolicy('high');
    // Compiling: 200 ms frames for the first 1.9 s, then 7 ms. Nothing happens.
    expect(run(policy, (t) => (t < 1900 ? 200 : 7), { to: 1900, interval: 50 })).toEqual([]);
    expect(policy.status()).toMatchObject({ phase: 'warmup', samples: 0, measured: 0 });
    expect(run(policy, () => 7, { from: 1900, to: 30_000 })).toEqual([]);
    expect(policy.preset).toBe('high');

    // After a switch: the new preset's first 2 s of stalls (its programs compiling) are not
    // held against it. Without the warm-up they would step Medium down to Low too.
    const switched = new AutoQualityPolicy('high');
    let switchedAt = Number.NaN;
    const switches = run(
      switched,
      (t, preset) => {
        if (preset === 'high') return 14;
        if (Number.isNaN(switchedAt)) switchedAt = t;
        return t - switchedAt < 1900 ? 200 : 7;
      },
      { to: 30_000 },
    );
    expect(switches.map((s) => s.to)).toEqual(['medium']);
    expect(switched.preset).toBe('medium');
  });

  it('restarts the warm-up when the loop restarts (pause, a hidden page)', () => {
    const policy = new AutoQualityPolicy('medium');
    // Over budget for 1.5 s, then paused: the run before the pause does not count after it.
    expect(run(policy, () => 14, { to: AUTO_QUALITY_WARMUP_MS + 1500 })).toEqual([]);
    expect(policy.phase).toBe('overloaded');
    policy.restart();
    const after = run(policy, () => 14, { from: 60_000, to: 60_000 + AUTO_QUALITY_WARMUP_MS + 1500 });
    expect(after).toEqual([]);
    expect(policy.phase).toBe('overloaded');
  });

  it('steps up at most once a session, after 10 s with the next preset’s headroom', () => {
    const policy = new AutoQualityPolicy('low');
    // 3 ms, the frames in time: under every preset's limit (6 ms for Medium, 10 for High, 4.8 for Ultra).
    const inTime = { to: 120_000, paceMs: FRAME_MS };
    const switches = run(policy, () => 3, inTime);
    expect(switches.map((s) => [s.from, s.to])).toEqual([['low', 'medium']]);
    expect(switches[0]!.at).toBeGreaterThanOrEqual(AUTO_QUALITY_WARMUP_MS + AUTO_QUALITY_STABLE_MS);
    expect(switches[0]!.at).toBeLessThan(AUTO_QUALITY_WARMUP_MS + AUTO_QUALITY_STABLE_MS + 300);
    expect(policy.steppedUp).toBe(true);

    // Each on its own limit, and not over it.
    for (const [start, under, over] of [['low', 5.9, 6.1], ['medium', 9.9, 10.1], ['high', 4.7, 4.9]] as const) {
      const next = AUTO_LADDER[AUTO_LADDER.indexOf(start) + 1];
      expect(run(new AutoQualityPolicy(start), () => under, inTime).map((s) => s.to), start).toEqual([next]);
      expect(run(new AutoQualityPolicy(start), () => over, inTime), start).toEqual([]);
    }
    // Nor when it is over the limit for about as long as under it.
    const broken = new AutoQualityPolicy('low');
    expect(run(broken, (t) => (Math.floor(t / 8000) % 2 === 0 ? 3 : 7), inTime)).toEqual([]);
    // Nor when the frames come late, or did for a while within the 10 s.
    expect(run(new AutoQualityPolicy('low'), () => 3, { to: 120_000 })).toEqual([]);
    const late = new AutoQualityPolicy('low');
    run(late, () => 3, { to: 8000, paceMs: FRAME_MS });
    run(late, () => 3, { from: 8000, to: 9000 });
    const after = run(late, () => 3, { from: 9000, to: 60_000, paceMs: FRAME_MS });
    expect(after.map((s) => s.to)).toEqual(['medium']);
    expect(after[0]!.at).toBeGreaterThan(9000 + AUTO_QUALITY_STABLE_MS);
  });

  describe('the room for a step up, counted where the timer swings (#372)', () => {
    /** Medium's ride with these GPU times (ms), the frames in time: when it went up (s), and the policy. */
    const upAfter = (timer: (t: number) => number, seconds: number, paceMs: (t: number) => number = () => FRAME_MS) => {
      const policy = new AutoQualityPolicy('medium');
      const up = run(policy, timer, { to: seconds * 1000, paceMs }).find((s) => s.to === 'high');
      return { up: up === undefined ? Number.POSITIVE_INFINITY : up.at / 1000, policy };
    };
    /** `over` ms for the last `ms` of every `every` s, else `under`. */
    const bursts = (every: number, ms: number, under = 6.5, over = 13) => (t: number) => (t % (every * 1000) < every * 1000 - ms ? under : over);

    it('goes up within 40 s where the timer is over the limit for a moment every few seconds (an Apple M1 Max)', () => {
      // (A quarter of a second of them holds the p90 over for the window's two.)
      for (const [every, ms] of [[6, 250], [7, 250], [8, 500], [9, 1000]] as const) {
        const label = `${ms} ms every ${every} s`;
        const { up } = upAfter(bursts(every, ms), 40);
        // Never 10 s on end.
        expect(up, label).toBeGreaterThan((AUTO_QUALITY_WARMUP_MS + AUTO_QUALITY_STABLE_MS) / 1000 + 2);
        expect(up, label).toBeLessThan(40);
      }
    });

    it('never goes up where the timer is over the limit about as often as under it', () => {
      for (const [every, ms] of [[3, 1000], [4, 250], [6, 2000], [8, 3000], [12, 4000], [16, 7000]] as const) {
        expect(upAfter(bursts(every, ms), 1800).up, `${ms} ms every ${every} s`).toBe(Number.POSITIVE_INFINITY);
      }
      // By chance, with the p90 a tenth of a ms over it in the long run. (Nearer, some rides go up.)
      for (let seed = 1; seed <= 10; seed++) {
        const random = chance(seed);
        const spread = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
        expect(upAfter(() => 10.1 - 1.2816 + spread(), 300).up, `seed ${seed}`).toBe(Number.POSITIVE_INFINITY);
      }
    });

    it('goes up after 10 s with room on end, whatever came before', () => {
      // (Some 2 s more until the heavy frames have left the window.)
      for (const heavy of [10, 60, 600]) expect(upAfter((t) => (t < heavy * 1000 ? 14 : 7), heavy + 60).up - heavy, `${heavy} s`).toBeLessThan(AUTO_QUALITY_STABLE_MS / 1000 + 2.1);
      // Heavy and light in turn, longer heavy.
      expect(upAfter((t) => (t < 60_000 && t % 15_000 < 9000 ? 14 : 7), 90).up).toBeLessThan(72.1);
    });

    it('starts again from nothing once frames come late, in a swing of the timer too', () => {
      // Late frames from 8 to 9 s, while the timer is over the limit or under it.
      for (const during of [7, 13]) {
        const { up } = upAfter((t) => (t > 8000 && t < 9000 ? during : 7), 60, (t) => (t > 8000 && t < 9000 ? 2 * FRAME_MS : FRAME_MS));
        expect(up, `${during} ms`).toBeGreaterThan(9 + AUTO_QUALITY_STABLE_MS / 1000);
        expect(up, `${during} ms`).toBeLessThan(60);
      }
    });

    it('never goes up from High where a swing over the budget starts the count of late frames again', () => {
      // A late frame every 2 s, more rarely than the 5% and than what shows within seconds.
      const policy = new AutoQualityPolicy('high');
      for (let t = 0, i = 0; t < 120_000; t += FRAME_MS, i++) {
        policy.interval(i % 120 === 0 ? 2 * FRAME_MS : FRAME_MS, t, FRAME_MS, FRAME_MS);
        expect(policy.sample(t % 7000 < 250 ? 13 : 4, 'gpu', t), `${t} ms`).toBeNull();
      }
    });

    it('tells how near it came, and what took it back', () => {
      // 2 s of warm-up, then 5 of room.
      const swing = (ms: number) => (t: number) => (t < 7000 ? 7 : ms);
      const { policy } = upAfter(swing(12.5), 9);
      expect(policy.status().room).toEqual({ ms: expect.closeTo(2500, -3), bestMs: expect.closeTo(5200, -3), overMs: 12.5, late: false });
      const late = upAfter(swing(7), 8.5, (t) => (t < 7000 ? FRAME_MS : 2 * FRAME_MS)).policy;
      expect(late.status().room).toEqual({ ms: 0, bestMs: expect.closeTo(5200, -3), overMs: 0, late: true });
      // None to tell of after a restart, once its step up is used, or on intervals.
      const none = { ms: 0, bestMs: 0, overMs: 0, late: false };
      for (const stopped of [policy, late]) {
        stopped.restart();
        expect(stopped.status().room).toEqual(none);
      }
      const low = new AutoQualityPolicy('low');
      run(low, () => 3, { to: 60_000, paceMs: FRAME_MS });
      expect(low.status()).toMatchObject({ preset: 'medium', steppedUp: true, room: none });
      const raf = new AutoQualityPolicy('medium');
      run(raf, () => 5, { to: 60_000, source: 'raf' });
      expect(raf.status().room).toEqual(none);
    });
  });

  it('never oscillates: after a step down, step-ups are locked out', () => {
    const policy = new AutoQualityPolicy('high');
    // Heavy for 6 s, then light for good, the frames late and then in time: down once, never back up.
    const pace = (heavy: (t: number) => boolean) => ({ to: 300_000, paceMs: (t: number) => (heavy(t) ? 2 * FRAME_MS : FRAME_MS) });
    const switches = run(policy, (t) => (t < 6000 ? 25 : 2), pace((t) => t < 6000));
    expect(switches.map((s) => s.to)).toEqual(['medium']);
    expect(policy.status()).toMatchObject({ preset: 'medium', steppedDown: true, steppedUp: false });

    // Load that comes and goes in waves: every switch goes down, none up.
    const waves = new AutoQualityPolicy('ultra');
    const heavy = (t: number) => Math.floor(t / 7000) % 2 === 0;
    const wavy = run(waves, (t) => (heavy(t) ? 20 : 2), pace(heavy));
    expect(wavy.length).toBeGreaterThan(0);
    for (const s of wavy) expect(AUTO_LADDER.indexOf(s.to)).toBeLessThan(AUTO_LADDER.indexOf(s.from));

    // After its one step up, a step down is still allowed, and then nothing more.
    const upThenDown = new AutoQualityPolicy('medium');
    const both = run(upThenDown, (t) => (t < 20_000 ? 3 : t < 22_500 ? 14 : 3), pace((t) => t >= 20_000 && t < 22_500));
    expect(both.map((s) => s.to)).toEqual(['high', 'medium']);
  });

  it('falls back to the rate the frame intervals achieve without timer queries, and never steps up on them', () => {
    // 15 ms: over Medium's GPU budget, but 15 ms intervals keep up with 60 fps.
    const keepingUp = new AutoQualityPolicy('medium');
    expect(run(keepingUp, () => 15, { to: 30_000, source: 'raf' })).toEqual([]);
    expect(keepingUp.status()).toMatchObject({ source: 'raf', refreshMs: FRAME_MS });
    const gpu = new AutoQualityPolicy('medium');
    expect(run(gpu, () => 15, { to: 30_000 }).map((s) => s.to)).toEqual(['low']);

    // Frames drawn at 30 fps on a 60 Hz display: half the rate, so down, once the warm-up and 2 s pass.
    const slow = new AutoQualityPolicy('ultra');
    const down = run(slow, () => 33.3, { to: 12_000, source: 'raf', interval: 33.3 });
    expect(down.map((s) => s.to)).toEqual(['high', 'medium']);
    expect(slow.status().budget).toBeCloseTo(AUTO_QUALITY_RAF_SLOW * FRAME_MS, 6);

    // The same 30 fps where the display itself refreshes at 30 (a power-saving throttle), or
    // with the refresh not known yet: nothing to step down on.
    for (const refreshMs of [1000 / 30, Number.NaN]) {
      const throttled = new AutoQualityPolicy('ultra');
      expect(run(throttled, () => 33.3, { to: 60_000, source: 'raf', interval: 33.3, refreshMs })).toEqual([]);
      expect(throttled.status().budget).toBe(Number.POSITIVE_INFINITY);
    }

    // One long stall counts for at most 4 slots, so it does not drag the mean over.
    const stall = new AutoQualityPolicy('medium');
    expect(run(stall, (t) => (Math.abs(t - 6000) < FRAME_MS / 2 ? 2000 : FRAME_MS), { to: 30_000, source: 'raf' })).toEqual([]);

    // 5 ms intervals are under Medium's limit of 6 ms for a step up, but only
    // GPU time steps up: the intervals hide a light frame behind the cap.
    const fast = new AutoQualityPolicy('low');
    expect(run(fast, () => 5, { to: 120_000, source: 'raf', interval: 5 })).toEqual([]);
    expect([fast.steppedUp, fast.phase]).toEqual([false, 'measuring']);
    const fastGpu = new AutoQualityPolicy('low');
    expect(run(fastGpu, () => 3, { to: 120_000, paceMs: FRAME_MS }).map((s) => s.to)).toEqual(['medium']);
  });

  it('steps down promptly after a burst of quick frames, however slow the ones that follow', () => {
    // SwiftShader on a slow machine: frames queued behind the shader compile flush one a refresh.
    for (const slowMs of [150, 400, 900]) {
      const policy = new AutoQualityPolicy('medium');
      const burstEnd = AUTO_QUALITY_WARMUP_MS + 100 * FRAME_MS;
      expect(run(policy, () => FRAME_MS, { source: 'raf', to: burstEnd })).toEqual([]);
      const switches = run(policy, () => slowMs, { source: 'raf', from: burstEnd + slowMs, to: burstEnd + 12_000, interval: slowMs });
      expect(switches[0], `${slowMs} ms`).toMatchObject({ from: 'medium', to: 'low' });
      expect(switches[0]!.at - burstEnd, `${slowMs} ms`).toBeLessThanOrEqual(AUTO_QUALITY_OVERLOAD_MS + 2000 + slowMs);
    }
  });

  it('does not step down on intervals for one long stall in a steady 60 fps', () => {
    for (const stallMs of [500, 2000, 5000]) {
      const policy = new AutoQualityPolicy('medium');
      const stallAt = AUTO_QUALITY_WARMUP_MS + 60 * FRAME_MS;
      expect(run(policy, () => FRAME_MS, { source: 'raf', to: stallAt })).toEqual([]);
      const back = stallAt + stallMs;
      expect(policy.sample(stallMs, 'raf', back, FRAME_MS)).toBeNull();
      expect(run(policy, () => FRAME_MS, { source: 'raf', from: back + FRAME_MS, to: back + 10_000 }), `${stallMs} ms`).toEqual([]);
    }
  });

  it('keeps the step-down timer running while the refresh is only momentarily ambiguous', () => {
    /** 30 fps intervals on a 60 Hz display, the refresh unknown from 3 s to `clearAt`. */
    const ride = (clearAt: number) => {
      const policy = new AutoQualityPolicy('ultra');
      const phases = new Set<string>();
      for (let t = 0; t < 12_000; t += 33.3) {
        const refreshMs = t >= 3000 && t < clearAt ? Number.NaN : FRAME_MS;
        const to = policy.sample(33.3, 'raf', t, refreshMs);
        if (t >= 3000 && t < clearAt) phases.add(policy.phase);
        if (to !== null) return { at: t, phases };
      }
      return { at: Number.NaN, phases };
    };
    // Over budget from just after the warm-up (2 s), so due at about 4.1 s: still unknown then,
    // it steps down on the first frame judged after, not 2 s later.
    const held = ride(4500);
    expect(held.at).toBeGreaterThanOrEqual(4500);
    expect(held.at).toBeLessThan(4600);
    expect([...held.phases]).toEqual(['overloaded']);
    // Unknown for long enough, it steps down only once judged again: nothing is decided blind.
    expect(ride(9000).at).toBeGreaterThanOrEqual(9000);
  });

  it('never steps up to the ceiling (where an earlier visit stepped down from) or above', () => {
    const capped = new AutoQualityPolicy('low', { ceiling: 'medium' });
    expect(run(capped, () => 2, { to: 120_000, paceMs: FRAME_MS })).toEqual([]);
    expect(capped.status()).toMatchObject({ ceiling: 'medium', steppedUp: false });
    // Below it, the one step up is still there.
    const room = new AutoQualityPolicy('low', { ceiling: 'high' });
    expect(run(room, () => 2, { to: 120_000, paceMs: FRAME_MS }).map((s) => s.to)).toEqual(['medium']);
    // A step down is never held back by it.
    const down = new AutoQualityPolicy('medium', { ceiling: 'high' });
    expect(run(down, () => 14, { to: 30_000 }).map((s) => s.to)).toEqual(['low']);
  });

  it('starts the window afresh when the frame times change source', () => {
    const policy = new AutoQualityPolicy('medium');
    // GPU frames within budget, then intervals (the queries starved): a p90 of the intervals alone.
    run(policy, () => 7, { to: 5000 });
    expect(policy.status()).toMatchObject({ source: 'gpu', samples: 180 > AUTO_QUALITY_WINDOW ? AUTO_QUALITY_WINDOW : 180 });
    policy.sample(400, 'raf', 5000, FRAME_MS);
    expect(policy.status()).toMatchObject({ source: 'raf', samples: 1, phase: 'measuring' });
    // 2 fps on a 60 Hz display: down to Low, 2 s after five intervals.
    const down = run(policy, () => 500, { from: 5500, to: 12_000, source: 'raf', interval: 500 });
    expect(down.map((s) => [s.to, s.at])).toEqual([['low', 9000]]);
  });

  it('ignores frames while a switch waits, and drops it when cancelled', () => {
    const policy = new AutoQualityPolicy('medium');
    let decided: QualityPreset | null = null;
    let t = 0;
    for (; decided === null && t < 10_000; t += FRAME_MS) {
      policy.interval(2 * FRAME_MS, t, FRAME_MS);
      decided = policy.sample(14, 'gpu', t);
    }
    expect(decided).toBe('low');
    expect([policy.pending, policy.phase, policy.preset]).toEqual(['low', 'switching', 'medium']);
    expect(policy.sample(14, 'gpu', t)).toBeNull();
    policy.cancel();
    expect([policy.pending, policy.phase, policy.preset, policy.steppedDown]).toEqual([null, 'warmup', 'medium', false]);
    // Junk samples are skipped.
    for (const junk of [Number.NaN, -1, Number.POSITIVE_INFINITY]) expect(policy.sample(junk, 'gpu', t)).toBeNull();
    expect(policy.status().samples).toBe(0);
  });
});

describe('FrameTimeFeed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function recorder(): FrameTimeSink & { got: [number, FrameSampleSource, number][]; restarts: number } {
    const sink = {
      got: [] as [number, FrameSampleSource, number][],
      restarts: 0,
      frameTime(ms: number, source: FrameSampleSource, now: number) {
        sink.got.push([ms, source, now]);
      },
      restart() {
        sink.restarts++;
      },
    };
    return sink;
  }

  it('hands out the interval between drawn frames without timer queries', () => {
    const gl = { getExtension: () => null } as unknown as WebGLRenderingContext;
    const feed = new FrameTimeFeed(new GpuTimer(gl, { windowSize: 4, queryPool: 4 }), { starvedFrames: 6 });
    expect(feed.source).toBe('raf');
    // Nothing for the timer to do on this source.
    expect(feed.timed).toBe(false);
    const sink = recorder();
    feed.frame(0);
    feed.connect(sink);
    // The first frame after connecting has no interval yet.
    for (const now of [100, 116, 150, 166]) feed.frame(now);
    expect(sink.got).toEqual([
      [16, 'raf', 116],
      [34, 'raf', 150],
      [16, 'raf', 166],
    ]);
    // A restart of the loop (pause, a hidden page): the stop is not an interval.
    feed.restart();
    feed.frame(5000);
    feed.frame(5017);
    expect(sink.restarts).toBe(1);
    expect(sink.got.slice(3)).toEqual([[17, 'raf', 5017]]);
    // Disconnected, nothing.
    feed.connect(null);
    feed.frame(6000);
    feed.frame(6016);
    expect(sink.got.length).toBe(4);
  });

  it('keeps the lowest refresh estimate of a run, and probes an ambiguous one with a callback left undrawn', () => {
    const gl = { getExtension: () => null } as unknown as WebGLRenderingContext;
    const feed = new FrameTimeFeed(new GpuTimer(gl, { windowSize: 4, queryPool: 4 }), { starvedFrames: 6 });
    const sink = recorder();
    /** One rAF callback at `now`, as the engine handles it; true where it was left undrawn. */
    const callback = (now: number) => {
      feed.tick(now);
      if (feed.probe(now)) return true;
      feed.frame(now);
      return false;
    };
    // Not connected: no probe, whatever the cadence.
    for (let t = 0; t < 5000; t += 50) expect(callback(t)).toBe(false);
    feed.connect(sink);
    // A second at 60 Hz, then 9 s of frames landing every other refresh, with one landing
    // three refreshes late every 26: so few differences of a refresh that the estimate of the
    // last callbacks climbs to 33.3 ms, but the refresh still shows, and the run keeps its
    // lowest estimate. Nothing is ambiguous.
    let t = 10_000;
    for (; t < 11_000; t += FRAME_MS) expect(callback(t)).toBe(false);
    for (let i = 0; t < 20_000; i++) {
      expect(callback(t)).toBe(false);
      t += i % 26 === 25 ? 3 * FRAME_MS : 2 * FRAME_MS;
    }
    const live = new RefreshEstimator();
    for (let u = 0, i = 0; i < 200; i++) {
      live.tick(u);
      u += i % 26 === 25 ? 3 * FRAME_MS : 2 * FRAME_MS;
    }
    expect(live.periodMs).toBeCloseTo(2 * FRAME_MS, 6);
    expect(feed.refreshMs).toBeCloseTo(FRAME_MS, 0);

    // A new run (a switch), at a steady 50 ms: the refresh never shows, so it is unknown.
    // After the warm-up one callback is left undrawn; the next comes a refresh later, and that
    // is the run's refresh period.
    feed.restart();
    const from = t;
    for (; t < from + AUTO_QUALITY_WARMUP_MS; t += 50) expect(callback(t)).toBe(false);
    expect(feed.refreshMs).toBeNaN();
    const got = sink.got.length;
    expect(callback(t)).toBe(true);
    t += FRAME_MS;
    expect(callback(t)).toBe(false);
    expect(feed.refreshMs).toBeCloseTo(FRAME_MS, 6);
    // The frame after the probe hands out no interval spanning it; the next ones do. The
    // answer holds: no more probes, however long the cadence stays.
    expect(sink.got.length).toBe(got);
    for (let i = 0; i < 400; i++) expect(callback((t += 50))).toBe(false);
    expect(sink.got.length).toBe(got + 400);
    expect(sink.got.at(-1)?.[0]).toBeCloseTo(50, 6);
    expect(feed.refreshMs).toBeCloseTo(FRAME_MS, 6);
  });

  it('asks again when the refresh stops showing midway, and restarts the sink when a throttle ends', () => {
    const gl = { getExtension: () => null } as unknown as WebGLRenderingContext;
    const feed = new FrameTimeFeed(new GpuTimer(gl, { windowSize: 4, queryPool: 4 }), { starvedFrames: 6 });
    const sink = recorder();
    const probes: number[] = [];
    /** The refresh period handed out as each probe was decided. */
    const before: number[] = [];
    const callback = (now: number) => {
      feed.tick(now);
      const refreshMs = feed.refreshMs;
      if (!feed.probe(now)) return feed.frame(now);
      probes.push(now);
      before.push(refreshMs);
    };
    feed.connect(sink);
    // 60 Hz for 10 s: clear, no probe.
    let t = 0;
    for (; t < 10_000; t += FRAME_MS) callback(t);
    expect([feed.refreshMs, probes.length]).toEqual([expect.closeTo(FRAME_MS, 6), 0]);
    // A 30 fps throttle starts: within a second without a refresh shown it is unknown again,
    // long before the estimate of the callbacks moves, and the probe follows.
    const throttleFrom = t;
    while (probes.length === 0 && t < throttleFrom + 10_000) {
      t += 2 * FRAME_MS;
      callback(t);
    }
    expect(before).toEqual([Number.NaN]);
    expect(probes[0]! - throttleFrom).toBeGreaterThan(1000);
    expect(probes[0]! - throttleFrom).toBeLessThan(1100);
    // Its gap is the cadence: a throttle, probed again ever less often.
    t += 2 * FRAME_MS;
    callback(t);
    expect(feed.refreshMs).toBeCloseTo(2 * FRAME_MS, 6);
    while (t < throttleFrom + 30_000) {
      t += 2 * FRAME_MS;
      callback(t);
    }
    expect(feed.refreshMs).toBeCloseTo(2 * FRAME_MS, 6);
    expect(probes.length).toBe(3);
    expect(sink.restarts).toBe(0);
    // The throttle ends: the refresh shows again, and the sink starts over.
    for (const end = t + 1000; t < end; ) callback((t += FRAME_MS));
    expect(feed.refreshMs).toBeCloseTo(FRAME_MS, 6);
    expect(sink.restarts).toBe(1);
  });

  it('starts each run on a new estimate: a display of another refresh is not judged by the last', () => {
    const gl = { getExtension: () => null } as unknown as WebGLRenderingContext;
    const feed = new FrameTimeFeed(new GpuTimer(gl, { windowSize: 4, queryPool: 4 }), { starvedFrames: 6 });
    feed.connect(recorder());
    let t = 0;
    for (; t < 5000; t += 1000 / 144) feed.tick(t);
    expect(feed.refreshMs).toBeCloseTo(1000 / 144, 6);
    // The window moved to a 50 Hz display while the page was hidden: the loop restarts.
    feed.restart();
    for (const end = t + 1000; t < end; t += 20) feed.tick(t);
    expect(feed.refreshMs).toBeCloseTo(20, 6);
  });

  it('never probes on GPU samples, whatever their cadence', () => {
    const { feed, draw } = fakeTimerQueries(() => true);
    const sink = recorder();
    feed.connect(sink);
    for (let t = 0; t < 10_000; t += 50) {
      feed.tick(t);
      expect(feed.probe(t)).toBe(false);
      draw(t);
    }
    expect(feed.source).toBe('gpu');
  });

  /** A WebGL2 stand-in with timer queries, whose results come back when `ready` says. */
  function fakeTimerQueries(ready: () => boolean) {
    const QUERY_RESULT_AVAILABLE = 0x8867;
    const QUERY_RESULT = 0x8866;
    class FakeWebGL2 {
      readonly QUERY_RESULT_AVAILABLE = QUERY_RESULT_AVAILABLE;
      readonly QUERY_RESULT = QUERY_RESULT;
      begun = 0;
      getExtension = () => ({ TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 });
      createQuery = () => ({});
      deleteQuery = () => undefined;
      beginQuery = () => {
        this.begun++;
      };
      endQuery = () => undefined;
      getParameter = () => false;
      // 4.5 ms of GPU time.
      getQueryParameter = (_: unknown, name: number) => (name === QUERY_RESULT_AVAILABLE ? ready() : 4_500_000);
    }
    vi.stubGlobal('WebGL2RenderingContext', FakeWebGL2);
    const gl = new FakeWebGL2();
    const timer = new GpuTimer(gl as unknown as WebGL2RenderingContext, { windowSize: 4, queryPool: 4 });
    const feed = new FrameTimeFeed(timer, { starvedFrames: 6 });
    /**
     * One drawn frame at `now`, as the engine draws it: timed while the feed needs GPU time,
     * or always with the `?gpu` overlay on.
     */
    const draw = (now: number, overlay = false) => {
      feed.frame(now);
      const timed = overlay || feed.timed;
      if (timed) timer.begin();
      if (timed) timer.end();
    };
    return { gl, timer, feed, draw };
  }

  it('hands out GPU samples, stamped with the frame they are read back in, where timer queries exist', () => {
    const { gl, feed, draw } = fakeTimerQueries(() => true);
    expect(feed.source).toBe('gpu');
    const sink = recorder();
    feed.connect(sink);
    expect(feed.timed).toBe(true);
    for (const now of [0, 16, 33]) draw(now);
    // GPU time only: the intervals are not handed out.
    expect(sink.got).toEqual([
      [4.5, 'gpu', 0],
      [4.5, 'gpu', 16],
      [4.5, 'gpu', 33],
    ]);
    expect(gl.begun).toBe(3);
  });

  it('falls back to the frame interval for the run where timer-query results starve', () => {
    // Results come back only while `ready` is set (SwiftShader: rarely, and ever later).
    let ready = true;
    const { gl, timer, feed, draw } = fakeTimerQueries(() => ready);
    const sink = recorder();
    feed.connect(sink);
    draw(0);
    expect(sink.got).toEqual([[4.5, 'gpu', 0]]);
    ready = false;
    // Six frames without a result are allowed (real GPUs answer one to three frames late)...
    for (let i = 1; i <= 6; i++) draw(i * 500);
    expect([feed.source, sink.got.length]).toEqual(['gpu', 1]);
    // ...the seventh starves: intervals from then on, and no more queries.
    const begun = gl.begun;
    draw(3500);
    draw(4000);
    expect(feed.source).toBe('raf');
    expect(feed.timed).toBe(false);
    expect(sink.got.slice(1)).toEqual([
      [500, 'raf', 3500],
      [500, 'raf', 4000],
    ]);
    expect(gl.begun).toBe(begun);
    // Late results are no longer handed out, even where the `?gpu` overlay keeps the timer
    // collecting them.
    ready = true;
    const collected = timer.stats().samples;
    draw(4500, true);
    draw(5000, true);
    expect(timer.stats().samples).toBeGreaterThan(collected);
    expect(sink.got.slice(3)).toEqual([
      [500, 'raf', 4500],
      [500, 'raf', 5000],
    ]);
    // The next run (a preset switch, the loop restarting) tries the queries again.
    // Results still in flight timed the starved run's frames, so they are dropped.
    feed.restart();
    expect([feed.source, feed.timed]).toEqual(['gpu', true]);
    draw(9000);
    draw(9500);
    expect(sink.got.slice(5)).toEqual([
      [4.5, 'gpu', 9000],
      [4.5, 'gpu', 9500],
    ]);
  });
});

describe('RefreshEstimator', () => {
  it('finds the refresh period from callback timestamps, and a fixed cadence as itself', () => {
    const period = (timestamps: number[]) => {
      const estimator = new RefreshEstimator();
      for (const t of timestamps) estimator.tick(t);
      return estimator.periodMs;
    };
    const every = (ms: number, n: number, jitter = 0) => Array.from({ length: n }, (_, i) => i * ms + (i % 3 === 1 ? jitter : -jitter));
    /** Within the ±0.3 ms timestamp jitter (two of them make an interval). */
    const near = (value: number, ms: number) => expect(Math.abs(value - ms), `${value} vs ${ms}`).toBeLessThanOrEqual(0.61);
    near(period(every(1000 / 144, 60, 0.3)), 1000 / 144);
    near(period(every(20, 60, 0.3)), 20);
    // Safari's Low Power Mode: 30 fps, jitter and all.
    near(period(every(1000 / 30, 60, 0.3)), 1000 / 30);
    // Late frames on a 60 Hz display land on refreshes 2, 3 or 4 apart: their steps show 16.7 ms.
    const late: number[] = [0];
    for (let i = 1; i < 60; i++) late.push((late[i - 1] ?? 0) + (2 + (i % 3)) * (1000 / 60));
    expect(period(late)).toBeCloseTo(1000 / 60, 0);
    // Too few callbacks: unknown. A gap (a pause) is not an interval.
    expect(period(every(1000 / 60, 4))).toBeNaN();
    const paused = new RefreshEstimator();
    for (const t of every(1000 / 60, 30)) paused.tick(t);
    paused.gap();
    paused.tick(60_000);
    paused.tick(60_000 + 1000 / 60);
    expect(paused.periodMs).toBeCloseTo(1000 / 60, 6);
    // Reset: no values at all.
    paused.reset();
    paused.tick(70_000);
    paused.tick(70_000 + 1000 / 60);
    expect(paused.periodMs).toBeNaN();
  });
});

describe('the frame-interval fallback on real display pacing', () => {
  /** A deterministic jitter of up to ±0.3 ms on rAF timestamps. */
  function jitter(seed: number): () => number {
    let x = seed;
    return () => {
      x = (x * 1103515245 + 12345) % 2147483648;
      return (x / 2147483648 - 0.5) * 0.6;
    };
  }

  /**
   * Ride `seconds` on a `hz` display without timer queries, as the engine does: every rAF
   * callback goes to the feed's refresh estimate, then to its probe (a probed callback is left
   * undrawn, and the clock never sees it), then to the fps cap's FrameClock; each drawn frame
   * hands the feed its interval and keeps the main thread busy `work(i)` ms, so the next
   * callback is the first refresh after that. A decided switch is put in force before the next
   * callback (a task of its own), starting a new run of the feed, as Engine.setQuality does.
   * From `throttle.from` to `throttle.to` (ms) the browser throttles the callbacks to every
   * other refresh (30 fps on a 60 Hz panel). After a probe the GPU is still busy for `queue(i)` ms.
   * Returns the switches and the callbacks probed.
   */
  function ride(
    hz: number,
    start: QualityPreset,
    work: (frame: number) => number,
    seconds: number,
    throttle: { from: number; to: number } = { from: Number.POSITIVE_INFINITY, to: Number.POSITIVE_INFINITY },
    queue: (probe: number) => number = () => 0,
  ) {
    const period = 1000 / hz;
    const clock = new FrameClock({ fpsCap: FPS_CAP, maxDt: MAX_DT_S, earlyToleranceMs: FRAME_EARLY_TOLERANCE_MS, resyncMs: FRAME_RESYNC_MS });
    const noQueries = { getExtension: () => null } as unknown as WebGLRenderingContext;
    const feed = new FrameTimeFeed(new GpuTimer(noQueries, { windowSize: 4, queryPool: 4 }), { starvedFrames: 6 });
    const policy = new AutoQualityPolicy(start);
    const switches: Switch[] = [];
    const probes: number[] = [];
    let commit = false;
    feed.connect({
      frameTime(ms, source, now, refreshMs) {
        const from = policy.preset;
        const to = policy.sample(ms, source, now, refreshMs);
        if (to === null) return;
        switches.push({ at: now, from, to });
        commit = true;
      },
      // As Quality does: a switch waiting is committed (which restarts the policy) after it.
      restart: () => {
        if (policy.pending === null) policy.restart();
      },
    });
    const noise = jitter(hz);
    let frame = 0;
    /** The first refresh from `refresh` on that gets a callback. */
    const next = (refresh: number) => {
      const at = refresh * period;
      return at >= throttle.from && at < throttle.to ? Math.ceil(refresh / 2) * 2 : refresh;
    };
    for (let refresh = 0; refresh * period < seconds * 1000; refresh = next(refresh)) {
      if (commit) {
        feed.restart();
        policy.commit();
        commit = false;
      }
      const now = refresh * period + noise();
      feed.tick(now);
      if (feed.probe(now)) {
        probes.push(now);
        refresh = Math.max(refresh + 1, Math.ceil(refresh + queue(probes.length - 1) / period));
        continue;
      }
      if (clock.tick(now) === SKIP) {
        refresh++;
        continue;
      }
      feed.frame(now);
      refresh = Math.max(refresh + 1, Math.floor((refresh * period + work(frame++)) / period) + 1);
    }
    return { switches, probes };
  }

  /** The first step down of a ride comes after its warm-up and 2 s over budget, and within 5 s. */
  function promptly(switches: Switch[], label: string): void {
    expect(switches.map((s) => s.to), label).toEqual(['high', 'medium', 'low']);
    expect(switches[0]!.at, label).toBeGreaterThanOrEqual(AUTO_QUALITY_WARMUP_MS + AUTO_QUALITY_OVERLOAD_MS);
    expect(switches[0]!.at, label).toBeLessThan(5000);
  }

  it.each([50, 60, 75, 90, 100, 120, 144, 165, 240])('never steps down at %i Hz with an idle GPU, nor probes', (hz) => {
    expect(ride(hz, 'ultra', () => 2, 60)).toEqual({ switches: [], probes: [] });
  });

  it('never steps down under a 30 fps throttle (Safari Low Power Mode), light or heavy: its probes find the cadence', () => {
    // Even frames running late by whole throttled refreshes: an undrawn callback is followed
    // by the next 33.3 ms later, so the cadence is the display's own.
    for (const work of [() => 2, (frame: number) => 35 + ((frame * 37) % 60)]) {
      const { switches, probes } = ride(30, 'ultra', work, 60);
      expect(switches).toEqual([]);
      // After the warm-up, then ever less often: 4 s, doubled after each throttle found.
      expect(probes.length).toBeGreaterThanOrEqual(1);
      expect(probes.length).toBeLessThanOrEqual(4);
      // (Within the timestamp jitter of the run's first callback.)
      expect(probes[0]).toBeGreaterThanOrEqual(AUTO_QUALITY_WARMUP_MS - 1);
      for (let i = 1; i < probes.length; i++) expect(probes[i]! - probes[i - 1]!).toBeGreaterThanOrEqual(8000);
    }
  });

  it('never steps down under a 30 fps throttle that starts midway (Low Power Mode on unplug), nor when it ends', () => {
    // 60 Hz idle, then throttled from 20 s: the run's estimate is 16.7 ms, but the refresh
    // stops showing, so the probe comes before any step down and finds the throttle.
    const midway = ride(60, 'ultra', () => 2, 60, { from: 20_000, to: Number.POSITIVE_INFINITY });
    expect(midway.switches).toEqual([]);
    expect(midway.probes[0]).toBeGreaterThan(20_000);
    expect(midway.probes[0]).toBeLessThan(21_200);
    // Throttled from 20 s to 40 s, then 60 Hz again: its intervals do not judge the display's.
    expect(ride(60, 'ultra', () => 2, 60, { from: 20_000, to: 40_000 }).switches).toEqual([]);
  });

  it('steps down where frames genuinely run late, on a 144 Hz panel and a 60 Hz one', () => {
    // 22 to 38 ms of work a frame: about 30 fps, on whichever refresh comes next.
    const heavy = (frame: number) => 22 + ((frame * 7919) % 17);
    for (const hz of [144, 60]) promptly(ride(hz, 'ultra', heavy, 20).switches, `${hz} Hz`);
  });

  it('steps down on a steady overload at a fixed cadence a throttle would give, once a probe finds the faster refresh', () => {
    // 22 to 31 ms a frame lands every other refresh of a 60 Hz panel: a steady 33.3 ms, as a
    // 30 fps throttle draws. 40 ms a frame: a steady 50 ms.
    const steady = (frame: number) => 22 + ((frame * 7919) % 10);
    for (const [hz, work, label] of [
      [60, steady, '60 Hz, 22 to 31 ms'],
      [60, () => 40, '60 Hz, 40 ms'],
      [90, steady, '90 Hz, 22 to 31 ms'],
      [90, () => 40, '90 Hz, 40 ms'],
      [144, steady, '144 Hz, 22 to 31 ms'],
      [144, () => 40, '144 Hz, 40 ms'],
    ] as const) {
      const { switches, probes } = ride(hz, 'ultra', work, 20);
      promptly(switches, label);
      // At most one probe a run (each preset's, Low's too), where its cadence leaves the
      // refresh ambiguous: the refresh it finds holds for the run.
      expect(probes.length, label).toBeLessThanOrEqual(4);
    }
  });

  it('steps down at a few frames a second however late the callback after a probe comes, and whenever two intervals happen to show the refresh', () => {
    // A software renderer: 400 to 760 ms a frame, and the frames before a probe still to be drawn.
    for (const queue of [0, 40, 90, 300, 600]) {
      for (let phase = 0; phase < 40; phase++) {
        const work = (frame: number) => 400 + (((frame + phase) * 7919) % 361);
        const { switches } = ride(60, 'medium', work, 30, undefined, () => queue);
        const label = `${queue} ms after a probe, phase ${phase}`;
        expect(switches.map((s) => s.to), label).toEqual(['low']);
        // The warm-up, the fewest frames there must be, 2 s over budget, and the frames a probe takes.
        expect(switches[0]!.at, label).toBeLessThan(10_000);
      }
    }
  });
});

describe('the frame-interval fallback where pictures are held for whole refreshes (#276)', () => {
  /** When auto first steps down (s; Infinity for never) from High, on a clock that measures the display as the engine's does. */
  function firstStep(hz: (at: number) => number, stamps: Stamps, seconds: number, work: (i: number, at: number) => number): number {
    const clock = new FrameClock({ fpsCap: FPS_CAP, maxDt: MAX_DT_S, earlyToleranceMs: FRAME_EARLY_TOLERANCE_MS, resyncMs: FRAME_RESYNC_MS });
    clock.measure();
    const noQueries = { getExtension: () => null } as unknown as WebGLRenderingContext;
    const feed = new FrameTimeFeed(new GpuTimer(noQueries, { windowSize: 4, queryPool: 4 }), { starvedFrames: 6 });
    const policy = new AutoQualityPolicy('high');
    let step = Number.POSITIVE_INFINITY;
    feed.connect({
      frameTime(ms, source, now, refreshMs) {
        if (policy.sample(ms, source, now, refreshMs) !== null) step = Math.min(step, now - 5000);
      },
      restart: () => policy.restart(),
    });
    watch(
      {
        get measuring() {
          return clock.measuring;
        },
        listen: (now) => clock.listen(now),
        tick(now) {
          feed.tick(now);
          if (feed.probe(now)) return SKIP;
          const dt = clock.tick(now);
          if (dt !== SKIP) feed.frame(now, clock.heldMs);
          return dt;
        },
      },
      { hz, seconds, stamps, work },
    );
    return step / 1000;
  }

  it.each(STAMPS)('takes an even 42 to 50 pictures a second for no overload, with "%s" stamps', (stamps) => {
    for (const hz of [72, 75, 85, 90, 100, 110, 144, 155, 165]) expect(firstStep(() => hz, stamps, 60, () => 3), `${hz} Hz`).toBe(Number.POSITIVE_INFINITY);
  });

  it.each(STAMPS)('steps down in time where the display falls to 60 Hz and the pictures come late, with "%s" stamps', (stamps) => {
    for (const from of [85, 90, 100, 144]) {
      for (const [label, load] of [['25 ms', () => () => 25], ['20 to 30 ms', (random: () => number) => () => 20 + 10 * random()]] as const) {
        const heavy = load(chance(from));
        const step = firstStep((at) => (at < 10_000 ? from : 60), stamps, 20, (_, at) => (at < 10_000 ? 3 : heavy()));
        expect(step, `${from} Hz, ${label}`).toBeGreaterThan(12);
        expect(step, `${from} Hz, ${label}`).toBeLessThan(15);
      }
    }
  });
});

describe('the GPU timer and how late the frames come, together (#317)', () => {
  interface GpuRide {
    /** The refresh rate (Hz) at a time (ms). */
    readonly hz: number | ((at: number) => number);
    readonly start?: QualityPreset;
    readonly seconds?: number;
    /** What the timer reads for a frame (ms). */
    readonly timer: (at: number, preset: QualityPreset) => number;
    /** What the frame takes the GPU in truth (ms), and the page (ms). */
    readonly gpu?: (at: number, preset: QualityPreset, frame: number) => number;
    readonly page?: (at: number, frame: number) => number;
    /** Frames the browser lets the GPU have before the next callback waits: 2 keep it busy, 1 waits for each. */
    readonly depth?: number;
    /** Whether the page measured the display before its first frame, as the engine does (#276). */
    readonly measured?: boolean;
    /** The browser gives only every other refresh a callback at a time (ms): a 30 fps throttle at 60 Hz. */
    readonly throttled?: (at: number) => boolean;
  }

  /**
   * A ride as the engine drives it, on a display whose browser waits for the GPU: every callback
   * goes to the feed, its probe, and the clock, and a drawn frame's timer sample comes back in it.
   * With the switches, the probes and the pictures, when the timer alone would first have stepped
   * down (the rule before #317).
   */
  function ride(options: GpuRide) {
    const { hz, start = 'medium', seconds = 30, timer, gpu = () => 5, page = () => 2, depth = 2, measured = true, throttled = () => false } = options;
    const clock = new FrameClock({ fpsCap: FPS_CAP, maxDt: MAX_DT_S, earlyToleranceMs: FRAME_EARLY_TOLERANCE_MS, resyncMs: FRAME_RESYNC_MS });
    if (measured) clock.measure();
    const queries = { source: 'gpu', onSample: null as ((ms: number) => void) | null, discardPending: () => undefined };
    const feed = new FrameTimeFeed(queries as unknown as GpuTimer, { starvedFrames: 6 });
    const policy = new AutoQualityPolicy(start);
    const switches: Switch[] = [];
    const probes: number[] = [];
    const phases: { at: number; phase: string }[] = [];
    const lates: number[] = [];
    const drawn: { at: number; preset: QualityPreset }[] = [];
    let commit = false;
    feed.connect({
      frameTime(ms, source, now) {
        const from = policy.preset;
        const to = policy.sample(ms, source, now);
        phases.push({ at: now, phase: policy.phase });
        if (policy.status().late >= 0) lates.push(policy.status().late);
        if (to === null) return;
        switches.push({ at: now, from, to });
        commit = true;
      },
      interval: (ms, now, refreshMs, dueMs) => policy.interval(ms, now, refreshMs, dueMs),
      get asksRefresh() {
        return policy.asksRefresh;
      },
      restart: () => {
        if (policy.pending === null) policy.restart();
      },
    });
    const noise = chance(17);
    /** When the GPU is done with each frame, and the page with the last. */
    const done: number[] = [];
    let busy = 0;
    // The timer's rule by itself, over a plain sorted window.
    const window: number[] = [];
    let from = Number.NaN;
    let over = Number.NaN;
    let alone = Number.POSITIVE_INFINITY;
    const timerAlone = (ms: number, at: number) => {
      if (Number.isNaN(from)) from = at;
      if (at - from < AUTO_QUALITY_WARMUP_MS || alone < at) return;
      window.push(ms);
      if (window.length > AUTO_QUALITY_WINDOW) window.shift();
      if (window.length < 5) return;
      const p90 = [...window].sort((a, b) => a - b)[Math.ceil(0.9 * window.length) - 1]!;
      if (p90 <= (AUTO_QUALITY_GPU_BUDGET_MS as Record<string, number>)[start]!) over = Number.NaN;
      else if (Number.isNaN(over)) over = at;
      if (at - over >= AUTO_QUALITY_OVERLOAD_MS) alone = at;
    };
    for (let at = 0, refresh = 0; at < seconds * 1000; at += 1000 / (typeof hz === 'number' ? hz : hz(at)), refresh++) {
      if (busy > at || (done[done.length - depth] ?? 0) > at || (throttled(at) && refresh % 2 === 1)) continue;
      if (commit) {
        clock.measure();
        feed.restart();
        policy.commit();
        commit = false;
      }
      const now = at + 0.6 * (noise() - 0.5);
      if (clock.measuring && clock.listen(now)) continue;
      feed.tick(now);
      if (feed.probe(now)) {
        probes.push(now);
        continue;
      }
      if (clock.tick(now) === SKIP) continue;
      feed.frame(now, clock.heldMs, clock.dueMs);
      const frame = done.length;
      busy = at + page(at, frame);
      done.push(Math.max(busy, done.at(-1) ?? 0) + gpu(at, policy.preset, frame));
      const ms = timer(at, policy.preset);
      if (policy.preset === start) timerAlone(ms, now);
      queries.onSample!(ms);
      drawn.push({ at, preset: policy.preset });
    }
    return { switches, probes, phases, lates, alone, frames: done.length, drawn, policy };
  }

  it('keeps a device whose timer reads over budget while every frame is in time (an Apple M4)', () => {
    // Medium's ride, its samples over 10 ms; and High's, 19.5 ms at the median and 20.2 at p90.
    for (const [start, reads] of [['medium', 11], ['medium', 14], ['high', 19.5], ['ultra', 60]] as const) {
      const { switches, probes, phases, alone, policy } = ride({ hz: 60, start, seconds: 60, timer: () => reads });
      expect(switches, start).toEqual([]);
      // The timer alone stepped down after 4 s.
      expect(alone).toBeLessThan(4500);
      expect(policy.status()).toMatchObject({ measured: reads, late: 0, steppedDown: false });
      // The refresh shows, so no frame is given up to ask for it; and auto has nothing left to decide.
      expect(probes).toEqual([]);
      expect(new Set(phases.filter(({ at }) => at > 4500).map(({ phase }) => phase))).toEqual(new Set(['measuring']));
    }
  });

  it.each([50, 60, 61, 63, 64, 66, 72, 75, 85, 90, 100, 110, 120, 144, 155, 165, 240])('takes no frame at %i Hz for late, held for whole refreshes or on the cap’s uneven grid', (hz) => {
    for (const measured of [true, false]) {
      const { switches, probes, lates } = ride({ hz, start: 'ultra', seconds: 40, timer: () => 20, measured });
      // A display slower than the cap is asked once whether it is one.
      expect([switches, probes.length], `measured ${measured}`).toEqual([[], hz < 60 ? 1 : 0]);
      expect(Math.max(...lates), `measured ${measured}`).toBeLessThan(0.03);
    }
  });

  it('takes no display that slows down midway for late, as when the window is dragged to another', () => {
    for (const [from, to] of [
      [60, 50], [60, 48], [60, 45], [60, 40], [75, 50], [90, 60], [90, 50],
      [120, 60], [120, 55], [120, 50], [120, 48], [120, 40], [120, 30], [144, 50], [144, 48],
    ] as const) {
      const { switches, probes } = ride({ hz: (at) => (at < 10_000 ? from : to), seconds: 40, timer: () => 14 });
      expect(switches, `${from} to ${to} Hz`).toEqual([]);
      // Asked once, or seldom where it could be a throttle.
      expect(probes.length, `${from} to ${to} Hz`).toBeLessThanOrEqual(to > 40 ? 1 : 3);
    }
  });

  it('takes an even cadence of late frames for no slower display: a probe finds the refresh they miss', () => {
    for (const [hz, ms] of [[120, 24], [144, 20], [144, 27], [90, 32], [60, 32]] as const) {
      // One frame in flight, each held for as many refreshes: nothing shows the display from 10 s on.
      const { switches, probes } = ride({ hz, depth: 1, timer: (at) => (at < 10_000 ? 14 : ms), gpu: (at, preset) => (at < 10_000 || preset === 'low' ? 5 : ms) });
      expect(switches.map((s) => s.to), `${ms} ms at ${hz} Hz`).toEqual(['low']);
      expect(switches[0]!.at, `${ms} ms at ${hz} Hz`).toBeLessThan(13_000);
      expect(probes.length, `${ms} ms at ${hz} Hz`).toBe(1);
    }
  });

  it('steps down where the frames are late too, on the very frame the timer alone did', () => {
    // From just past the slot, where the mean interval would not tell, to a few frames a second. With
    // two frames in flight some are held for two refreshes; with one, all are.
    for (const depth of [1, 2]) {
      for (const hz of [50, 60, 75, 90, 120, 144]) {
        for (const ms of [18, 19, 20, 22, 25, 30, 40, 61, 100, 250, 700]) {
          // Under 50 Hz's own slot, or that of a 90 Hz display's pictures held for two refreshes, it is in time.
          if ((hz === 50 && ms < 21) || (hz === 90 && ms < 23)) continue;
          const label = `${ms} ms at ${hz} Hz, ${depth} in flight`;
          const { switches, alone } = ride({ hz, timer: () => ms, gpu: (_, preset) => (preset === 'low' ? 5 : ms), depth });
          expect(switches.map((s) => s.to), label).toEqual(['low']);
          expect(switches[0]!.at, label).toBeLessThanOrEqual(alone);
        }
      }
    }
  });

  it('steps down in the same time where the overload starts midway, or its frames vary', () => {
    for (const ms of [18, 20, 25, 40]) {
      const random = chance(ms);
      const heavy = (at: number) => (at < 10_000 ? 5 : ms - 1 + 2 * random());
      const { switches, alone } = ride({ hz: 60, timer: (at) => (at < 10_000 ? 5 : ms), gpu: (at, preset) => (preset === 'low' ? 5 : heavy(at)) });
      expect(switches.map((s) => s.to), `${ms} ms`).toEqual(['low']);
      expect(alone).toBeGreaterThan(12_000);
      // Just past the slot a late frame or two may be wanting for some frames yet.
      expect(switches[0]!.at - alone, `${ms} ms`).toBeLessThanOrEqual(ms < 20 ? 300 : 0);
    }
  });

  it('steps down soon after an overload where the timer read over budget all along with the frames in time', () => {
    for (const before of [12, 14]) {
      for (const ms of [18, 20, 25, 34, 60]) {
        const load = (light: number) => (at: number, preset: QualityPreset) => (preset === 'low' ? 5 : at < 10_000 ? light : ms);
        const { switches } = ride({ hz: 60, timer: load(before), gpu: load(before) });
        expect(switches.map((s) => s.to), `${before} to ${ms} ms`).toEqual(['low']);
        expect(switches[0]!.at, `${before} to ${ms} ms`).toBeGreaterThan(11_500);
        // Just past the slot it takes up to twice as long: strays could look like that by chance.
        expect(switches[0]!.at, `${before} to ${ms} ms`).toBeLessThan(ms === 18 ? 14_500 : 13_000);
      }
    }
  });

  it('steps down where a real overload comes and goes with the scenery', () => {
    for (const hz of [60, 120]) {
      for (const [heavy, light, heavyS, lightS] of [
        [34, 8, 1, 1], [60, 8, 1, 1], [20, 8, 1, 1], [34, 14, 2, 1], [60, 8, 2, 2], [60, 8, 3, 1], [25, 14, 3, 3], [25, 8, 5, 5],
      ] as const) {
        const cycle = heavyS + lightS;
        for (let phase = 0; phase < cycle; phase += cycle / 8) {
          const load = (at: number, preset: QualityPreset) => (preset === 'low' ? 5 : (at / 1000 + phase) % cycle < heavyS ? heavy : light);
          const label = `${heavyS} s of ${heavy} ms, ${lightS} s of ${light} ms at ${hz} Hz, from ${phase} s`;
          const { switches } = ride({ hz, timer: load, gpu: load });
          expect(switches.map((s) => s.to), label).toEqual(['low']);
          // Within ten seconds, about its second heavy stretch where the calm is short.
          expect(switches[0]!.at, label).toBeLessThan(AUTO_QUALITY_WARMUP_MS + 10_000);
        }
      }
    }
    // And one that swells and ebbs.
    const swell = (at: number, preset: QualityPreset) => (preset === 'low' ? 5 : 20 + 10 * Math.sin((at / 4000) * 2 * Math.PI));
    const { switches } = ride({ hz: 60, timer: swell, gpu: swell });
    expect(switches.map((s) => s.to)).toEqual(['low']);
    expect(switches[0]!.at).toBeLessThan(8000);
  });

  it('counts no late stretch of the CPU’s, within the timer’s budget, towards one over it', () => {
    const { switches, policy } = ride({ hz: 60, timer: (at) => (at < 10_000 ? 7 : 14), page: (at) => (at < 9500 ? 30 : 2) });
    expect(switches).toEqual([]);
    expect(policy.phase).toBe('measuring');
  });

  it('goes by the mean rate’s blind side: 18 ms frames leave 7% of the slots empty, 20 ms ones 17%', () => {
    for (const [ms, least, most] of [[18, 0.045, 0.09], [20, 0.13, 0.18]] as const) {
      const policy = new AutoQualityPolicy('medium');
      let last = 0;
      for (let i = 0; i < 300; i++) {
        // The refresh a queued frame shows at.
        const t = Math.ceil((i * ms) / FRAME_MS) * FRAME_MS;
        policy.interval(t - last, t, FRAME_MS);
        policy.sample(7, 'gpu', t);
        last = t;
      }
      const { late } = policy.status();
      expect(late, `${ms} ms`).toBeGreaterThan(least);
      expect(late, `${ms} ms`).toBeLessThan(most);
      expect(ms / FRAME_MS).toBeLessThan(AUTO_QUALITY_RAF_SLOW);
    }
  });

  it('does not count a stray stall, or a second of shaders compiling, while the timer reads over budget', () => {
    const over = (page: (at: number, frame: number) => number) => ride({ hz: 60, seconds: 40, timer: () => 14, page }).switches;
    for (const ms of [30, 100, 500, 3000]) expect(over((_, frame) => (frame === 600 ? ms : 2)), `one of ${ms} ms`).toEqual([]);
    // Nor one every second, nor strays here and there: one frame in fifty, for ten minutes.
    expect(over((_, frame) => (frame % 60 === 0 ? 30 : 2))).toEqual([]);
    for (const seed of [1, 2, 3]) {
      const random = chance(seed);
      expect(ride({ hz: 60, seconds: 600, timer: () => 14, page: () => (random() < 0.02 ? 30 : 2) }).switches).toEqual([]);
    }
    for (const ms of [30, 60, 200]) expect(over((at) => (at > 10_000 && at < 11_000 ? ms : 2)), `a second of ${ms} ms`).toEqual([]);
  });

  it('does not count a 30 fps throttle, from the start, midway, or as it ends; its probes find the cadence', () => {
    for (const [label, throttled] of [
      ['from the start', () => true],
      ['midway', (at: number) => at > 10_000],
      ['for a while', (at: number) => at > 10_000 && at < 20_000],
    ] as const) {
      // Power saving slows the GPU's clock as well: its timer reads over budget.
      const { switches, probes } = ride({ hz: 60, seconds: 60, timer: () => 14, throttled });
      expect(switches, label).toEqual([]);
      expect(probes.length, label).toBeGreaterThanOrEqual(1);
      expect(probes.length, label).toBeLessThanOrEqual(5);
    }
    // Frames later than the throttle's own cadence are an overload there too.
    expect(ride({ hz: 60, timer: () => 45, gpu: () => 45, throttled: () => true }).switches.map((s) => s.to)).toEqual(['low']);
  });

  it('gives no frame up to a probe while the timer is within budget, with no room to step up', () => {
    // High's budget is 10 ms, and Ultra's limit 4.8.
    expect(ride({ hz: 60, start: 'high', timer: () => 7, throttled: () => true })).toMatchObject({ switches: [], probes: [] });
  });

  it('stays where the frames are late but the timer is within budget: the CPU’s doing', () => {
    const { switches, probes, frames } = ride({ hz: 60, start: 'high', timer: () => 7, page: () => 25 });
    expect([switches, probes]).toEqual([[], []]);
    expect(frames).toBeLessThan(1000);
  });

  describe('the step up to High, by its gate of 60 fps (#326)', () => {
    /** Times about a median, 9 in 10 of them under `p90`: a ride's spread. */
    const spread = (p50: number, p90: number, seed: number) => {
      const random = chance(seed);
      return () => p50 + ((p90 - p50) / 1.2816) * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    };
    const upOnce = AUTO_QUALITY_WARMUP_MS + AUTO_QUALITY_STABLE_MS;

    it('goes up once and stays, with an Apple M4’s readings', () => {
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        // Riding on 2026-12-31: Medium 8.46 ms at the median and 9.71 at p90, High 19.52 and 20.21, both without a late frame.
        const reads = { medium: spread(8.46, 9.71, seed), high: spread(19.52, 20.21, seed) } as Record<QualityPreset, () => number>;
        const { switches, probes, policy } = ride({ hz: 60, seconds: 300, timer: (_, preset) => reads[preset](), gpu: (_, preset) => (preset === 'medium' ? 8 : 14) });
        expect(switches.map((s) => s.to), `seed ${seed}`).toEqual(['high']);
        // A moment over 10 ms takes some of its 10 s back.
        expect(switches[0]!.at, `seed ${seed}`).toBeGreaterThanOrEqual(upOnce);
        expect(switches[0]!.at, `seed ${seed}`).toBeLessThan(20_000);
        expect(probes).toEqual([]);
        expect(policy.status()).toMatchObject({ preset: 'high', phase: 'measuring', steppedUp: true, steppedDown: false });
      }
    });

    it('goes up once, back once within seconds and no more, where High’s frames come late', () => {
      for (const hz of [60, 75, 120]) {
        for (const depth of [1, 2]) {
          const ms = (_: number, preset: QualityPreset) => (preset === 'medium' ? 9.9 : 18);
          const { switches, policy } = ride({ hz, depth, seconds: 300, timer: ms, gpu: ms });
          const label = `${hz} Hz, ${depth} in flight`;
          expect(switches.map((s) => s.to), label).toEqual(['high', 'medium']);
          expect(switches[1]!.at - switches[0]!.at, label).toBeLessThan(6000);
          expect(policy.status(), label).toMatchObject({ preset: 'medium', steppedUp: true, steppedDown: true });
        }
      }
    });

    it('goes back within seconds where High lands just past the slot, a few frames a second late', () => {
      for (const hz of [60, 120]) {
        for (const high of [17, 17.2, 17.4, 17.6]) {
          for (const seed of [1, 2, 3]) {
            const label = `${high} ms at ${hz} Hz, seed ${seed}`;
            const noise = spread(1, 1.05, seed);
            const ms = (_: number, preset: QualityPreset) => (preset === 'medium' ? 9.4 : high);
            const { switches, policy } = ride({ hz, seconds: 120, timer: ms, gpu: (at, preset) => ms(at, preset) * noise() });
            expect(switches.map((s) => s.to), label).toEqual(['high', 'medium']);
            // The warm-up and some seconds.
            expect(switches[1]!.at - switches[0]!.at, label).toBeLessThan(12_000);
            expect(policy.steppedDown, label).toBe(true);
          }
        }
      }
      // One every other second takes longer; and on High from an earlier visit's record it is the same.
      const near = (_: number, preset: QualityPreset) => (preset === 'medium' ? 9.4 : 16.8);
      expect(ride({ hz: 60, seconds: 60, timer: near, gpu: near }).switches.map((s) => s.to)).toEqual(['high', 'medium']);
      expect(ride({ hz: 60, seconds: 60, start: 'high', timer: near, gpu: near }).switches.map((s) => s.to)).toEqual(['medium']);
    });

    it('stays on High through a stray late frame, a second of shaders compiling, and a throttle', () => {
      const reads = (_: number, preset: QualityPreset) => (preset === 'medium' ? 8.5 : 19.5);
      const gpu = (_: number, preset: QualityPreset) => (preset === 'medium' ? 8 : 14);
      // Three a minute, for half an hour.
      const random = chance(3);
      expect(ride({ hz: 60, seconds: 1800, timer: reads, gpu, page: () => (random() < 1 / 1200 ? 30 : 2) }).switches.map((s) => s.to)).toEqual(['high']);
      expect(ride({ hz: 60, seconds: 60, timer: reads, gpu, page: (at) => (at > 30_000 && at < 31_000 ? 30 : 2) }).switches.map((s) => s.to)).toEqual(['high']);
      expect(ride({ hz: 60, seconds: 60, timer: reads, gpu, throttled: (at) => at > 30_000 }).switches.map((s) => s.to)).toEqual(['high']);
      expect(ride({ hz: (at) => (at < 30_000 ? 60 : 50), seconds: 60, timer: reads, gpu }).switches.map((s) => s.to)).toEqual(['high']);
    });

    it.each([48, 50, 57, 59.94, 60, 61, 62, 62.5, 63, 72, 75, 80, 90, 100, 120, 124, 125, 144, 165, 185, 240])('never takes a display’s uneven drawing at %d Hz for High’s late frames', (hz) => {
      for (const measured of [true, false]) {
        const { switches } = ride({ hz, start: 'high', seconds: 120, timer: () => 14, measured });
        expect(switches, `measured ${measured}`).toEqual([]);
      }
    });

    it('goes back where High breaks the even pictures that Medium holds, at 75 and 144 Hz', () => {
      for (const [hz, high] of [[75, 14.5], [75, 15.4], [144, 14.5], [144, 15.4]] as const) {
        const ms = (_: number, preset: QualityPreset) => (preset === 'medium' ? 8 : high);
        const { switches, drawn } = ride({ hz, seconds: 60, timer: ms, gpu: ms });
        const label = `${high} ms at ${hz} Hz`;
        expect(switches.map((s) => s.to), label).toEqual(['high', 'medium']);
        expect(switches[1]!.at - switches[0]!.at, label).toBeLessThan(6000);
        // Even again: every picture for one refresh at 75 Hz, for two at 144.
        const after = drawn.filter(({ at }) => at > switches[1]!.at + 1000);
        const gaps = after.slice(1).map(({ at }, i) => at - after[i]!.at);
        expect(Math.max(...gaps) - Math.min(...gaps), label).toBeLessThan(0.01);
      }
      // Where it keeps them it stays: 100 Hz holds a picture for 20 ms.
      const ms = (_: number, preset: QualityPreset) => (preset === 'medium' ? 8 : 15.4);
      for (const hz of [90, 100, 120, 165]) expect(ride({ hz, seconds: 60, timer: ms, gpu: ms }).switches.map((s) => s.to), `${hz} Hz`).toEqual(['high']);
    });

    it('never goes up where one of Medium’s frames in 60 or more comes late', () => {
      for (const every of [15, 20, 22, 25, 30, 60]) {
        const ms = (_: number, preset: QualityPreset) => (preset === 'medium' ? 8 : 14);
        expect(ride({ hz: 60, seconds: 120, timer: ms, gpu: ms, page: (_, frame) => (frame % every === 0 ? 30 : 3) }).switches, `one in ${every}`).toEqual([]);
      }
    });

    it('never goes up where Medium’s frames come late, its timer over the limit for a moment every few seconds too (#372)', () => {
      for (const every of [15, 60, 118]) {
        const ms = (at: number, preset: QualityPreset) => (preset === 'high' ? 14 : at % 7000 < 250 ? 13 : 7);
        expect(ride({ hz: 60, seconds: 300, timer: ms, gpu: () => 7, page: (_, frame) => (frame % every === 0 ? 30 : 3) }).switches, `one in ${every}`).toEqual([]);
      }
    });

    it('never goes up where Medium’s own frames come late by the CPU, whatever the display', () => {
      for (const hz of [50, 60, 75, 120, 144, 240]) {
        for (const page of [25, 30, 40, 60, 110]) {
          const { switches, probes } = ride({ hz, seconds: 60, timer: () => 5, page: () => page });
          expect(switches, `${page} ms at ${hz} Hz`).toEqual([]);
          // An even cadence of them hides the display's refresh: it is asked for, seldom.
          expect(probes.length, `${page} ms at ${hz} Hz`).toBeLessThanOrEqual(4);
        }
      }
      // Late here and there, a second at a time: few frames are given up for it.
      const random = chance(5);
      let page = 0;
      const { switches, probes } = ride({ hz: 60, seconds: 120, timer: () => 5, page: (_, frame) => (frame % 60 === 0 ? (page = 10 + 20 * random()) : page) });
      expect(switches).toEqual([]);
      expect(probes.length).toBeLessThanOrEqual(6);
    });

    it.each([30, 40, 48, 50, 60, 63, 72, 75, 90, 100, 120, 144, 165, 240])('goes up at %i Hz, the frames in time by that display', (hz) => {
      for (const measured of [true, false]) {
        const { switches, probes } = ride({ hz, seconds: 60, timer: (_, preset) => (preset === 'medium' ? 8 : 9), measured });
        expect(switches.map((s) => s.to), `measured ${measured}`).toEqual(['high']);
        expect(switches[0]!.at).toBeLessThan(upOnce + 1000);
        // A display slower than the cap is asked whether it is one.
        expect(probes.length).toBeLessThanOrEqual(hz < 60 ? 2 : 0);
      }
    });

    it('waits while the display’s refresh is unknown, and the wait ends with a probe', () => {
      // Never answered, it never goes up.
      const policy = new AutoQualityPolicy('medium');
      let t = 0;
      for (; t < 60_000; t += 2 * FRAME_MS) {
        policy.interval(2 * FRAME_MS, t, Number.NaN);
        expect(policy.sample(8, 'gpu', t)).toBeNull();
      }
      expect([policy.phase, policy.asksRefresh]).toEqual(['headroom', true]);
      expect(policy.status().late).toBeNaN();
      // A 60 Hz display's, those frames were late; a 30 Hz one's, or a throttle's, they were in time.
      policy.interval(2 * FRAME_MS, t, FRAME_MS);
      expect(policy.sample(8, 'gpu', t)).toBeNull();
      expect([policy.phase, policy.asksRefresh]).toEqual(['measuring', false]);
      const { switches, probes } = ride({ hz: 60, timer: () => 8, throttled: () => true });
      expect(switches.map((s) => s.to)).toEqual(['high']);
      expect(probes.length).toBeGreaterThanOrEqual(1);
      expect(probes.length).toBeLessThanOrEqual(2);
    });
  });
});
