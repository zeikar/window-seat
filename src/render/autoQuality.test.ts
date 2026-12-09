import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_QUALITY_GPU_BUDGET_MS,
  AUTO_QUALITY_HEADROOM,
  AUTO_QUALITY_OVERLOAD_MS,
  AUTO_QUALITY_RAF_BUDGET_MS,
  AUTO_QUALITY_STABLE_MS,
  AUTO_QUALITY_WARMUP_MS,
  AUTO_QUALITY_WINDOW,
} from '../config';
import { AUTO_LADDER, AutoQualityPolicy, selectQuantile } from './autoQuality';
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
 * given by `frameTime(t)`. A decided switch is committed `applyMs` later, as Quality does
 * outside the frame callback. Returns the switches and where the clock ended.
 */
function run(
  policy: AutoQualityPolicy,
  frameTime: (t: number, preset: QualityPreset) => number,
  options: { from?: number; to: number; source?: FrameSampleSource; interval?: number; applyMs?: number },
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
    const to = policy.sample(frameTime(t, from), source, t);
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
    // Without timer queries: the frame interval's p90 against the 60 fps cap's 16.7 ms.
    expect(AUTO_QUALITY_RAF_BUDGET_MS).toBe(18);
    expect(AUTO_QUALITY_WINDOW).toBe(120);
    expect([AUTO_QUALITY_WARMUP_MS, AUTO_QUALITY_OVERLOAD_MS, AUTO_QUALITY_STABLE_MS]).toEqual([2000, 2000, 10_000]);
    expect(AUTO_QUALITY_HEADROOM).toBe(0.6);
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
    // 7 ms frames: within Medium's budget, without the headroom to step up.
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
    expect(policy.status()).toMatchObject({ phase: 'warmup', samples: 0, p90: 0 });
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
    // 3 ms: under 60% of every preset's budget (6 ms for Medium and High, 4.8 ms for Ultra).
    const switches = run(policy, () => 3, { to: 120_000 });
    expect(switches.map((s) => [s.from, s.to])).toEqual([['low', 'medium']]);
    expect(switches[0]!.at).toBeGreaterThanOrEqual(AUTO_QUALITY_WARMUP_MS + AUTO_QUALITY_STABLE_MS);
    expect(switches[0]!.at).toBeLessThan(AUTO_QUALITY_WARMUP_MS + AUTO_QUALITY_STABLE_MS + 300);
    expect(policy.steppedUp).toBe(true);

    // Not without the headroom: 6.5 ms is within Medium's 10 ms but over 60% of it.
    const tight = new AutoQualityPolicy('low');
    expect(run(tight, () => 6.5, { to: 60_000 })).toEqual([]);
    // Nor when the headroom breaks off before 10 s.
    const broken = new AutoQualityPolicy('low');
    expect(run(broken, (t) => (Math.floor(t / 8000) % 2 === 0 ? 3 : 7), { to: 60_000 })).toEqual([]);
  });

  it('never oscillates: after a step down, step-ups are locked out', () => {
    const policy = new AutoQualityPolicy('high');
    // Heavy for 6 s, then light for good: down once, never back up.
    const switches = run(policy, (t) => (t < 6000 ? 25 : 2), { to: 300_000 });
    expect(switches.map((s) => s.to)).toEqual(['medium']);
    expect(policy.status()).toMatchObject({ preset: 'medium', steppedDown: true, steppedUp: false });

    // Load that comes and goes in waves: every switch goes down, none up.
    const waves = new AutoQualityPolicy('ultra');
    const wavy = run(waves, (t) => (Math.floor(t / 7000) % 2 === 0 ? 20 : 2), { to: 300_000 });
    expect(wavy.length).toBeGreaterThan(0);
    for (const s of wavy) expect(AUTO_LADDER.indexOf(s.to)).toBeLessThan(AUTO_LADDER.indexOf(s.from));

    // After its one step up, a step down is still allowed, and then nothing more.
    const upThenDown = new AutoQualityPolicy('medium');
    const both = run(upThenDown, (t) => (t < 20_000 ? 3 : t < 22_500 ? 14 : 3), { to: 300_000 });
    expect(both.map((s) => s.to)).toEqual(['high', 'medium']);
  });

  it('falls back to the frame interval without timer queries: 18 ms, and it never steps up', () => {
    // 15 ms: over Medium's GPU budget, but a 15 ms interval is keeping up with 60 fps.
    const keepingUp = new AutoQualityPolicy('medium');
    expect(run(keepingUp, () => 15, { to: 30_000, source: 'raf' })).toEqual([]);
    expect(keepingUp.status().source).toBe('raf');
    const gpu = new AutoQualityPolicy('medium');
    expect(run(gpu, () => 15, { to: 30_000 }).map((s) => s.to)).toEqual(['low']);

    // Frames drawn at 30 fps (33 ms apart): not keeping up, so down, once the warm-up and 2 s pass.
    const slow = new AutoQualityPolicy('ultra');
    const down = run(slow, () => 33.3, { to: 12_000, source: 'raf', interval: 33.3 });
    expect(down.map((s) => s.to)).toEqual(['high', 'medium']);

    // At the cap, the interval never shows headroom: no step up, however long.
    const capped = new AutoQualityPolicy('low');
    expect(run(capped, () => FRAME_MS, { to: 120_000, source: 'raf' })).toEqual([]);
    expect(capped.steppedUp).toBe(false);
  });

  it('starts the window afresh when the frame times change source', () => {
    const policy = new AutoQualityPolicy('medium');
    // GPU frames within budget, then intervals (the queries starved): a p90 of the intervals alone.
    run(policy, () => 7, { to: 5000 });
    expect(policy.status()).toMatchObject({ source: 'gpu', samples: 180 > AUTO_QUALITY_WINDOW ? AUTO_QUALITY_WINDOW : 180 });
    policy.sample(400, 'raf', 5000);
    expect(policy.status()).toMatchObject({ source: 'raf', samples: 1, phase: 'measuring' });
    // 2 fps: down to Low, 2 s after five intervals.
    const down = run(policy, () => 500, { from: 5500, to: 12_000, source: 'raf', interval: 500 });
    expect(down.map((s) => [s.to, s.at])).toEqual([['low', 9000]]);
  });

  it('ignores frames while a switch waits, and drops it when cancelled', () => {
    const policy = new AutoQualityPolicy('medium');
    let decided: QualityPreset | null = null;
    let t = 0;
    for (; decided === null && t < 10_000; t += FRAME_MS) decided = policy.sample(14, 'gpu', t);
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
    /** One drawn frame at `now`, as the engine draws it: timed while the feed needs GPU time. */
    const draw = (now: number) => {
      feed.frame(now);
      if (feed.timed) timer.begin();
      if (feed.timed) timer.end();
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
    const { gl, feed, draw } = fakeTimerQueries(() => ready);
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
    // A late result is no longer handed out.
    ready = true;
    draw(4500);
    expect(sink.got.slice(3)).toEqual([[500, 'raf', 4500]]);
    // The next run (a preset switch, the loop restarting) tries the queries again.
    // Results still in flight timed the starved run's frames, so they are dropped.
    feed.restart();
    expect([feed.source, feed.timed]).toEqual(['gpu', true]);
    draw(9000);
    draw(9500);
    expect(sink.got.slice(4)).toEqual([[4.5, 'gpu', 9500]]);
  });
});
