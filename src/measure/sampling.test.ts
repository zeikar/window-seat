import { describe, expect, it } from 'vitest';
import {
  FrameTimer,
  pairedCosts,
  sampleFrames,
  Settling,
  summarize,
  summarizeCosts,
  summarizePace,
  type FrameSource,
  type SampleSpec,
} from './sampling';

describe('statistics', () => {
  it('summarizes times by nearest rank, leaving them in order', () => {
    const times = [9, 1, 5, 3, 7, 2, 8, 4, 6, 100];
    const before = [...times];
    expect(summarize(times)).toEqual({ p50: 5, p90: 9, samples: 10 });
    expect(times).toEqual(before);
    expect(summarize([4])).toEqual({ p50: 4, p90: 4, samples: 1 });
  });

  it('has no time to give for no samples', () => {
    expect(summarize([])).toEqual({ p50: Number.NaN, p90: Number.NaN, samples: 0 });
    expect(summarizeCosts([]).median).toBeNaN();
  });

  it("gives a cost with its rounds' whole spread", () => {
    expect(summarizeCosts([0.8, -0.1, 0.9, 1.4, 1])).toEqual({ median: 0.9, low: -0.1, high: 1.4, rounds: 5 });
  });

  it('counts the late frames of a ride, and its rate over the whole of it', () => {
    const slot = 1000 / 60;
    expect(summarizePace(new Array(60).fill(slot), slot)).toMatchObject({ frames: 60, late: 0 });
    expect(summarizePace(new Array(60).fill(slot), slot).fps).toBeCloseTo(60);
    // A 144 Hz display under the cap: 13.9 and 20.8 ms in turn, none of them late.
    expect(summarizePace([13.9, 20.8, 13.9, 20.8], slot).late).toBe(0);
    // One refresh late at 120 Hz, 25 ms, is late whichever way its stamp errs.
    expect(summarizePace([16.7, 24.9, 25.1, 16.7], slot).late).toBe(2);
    const pace = summarizePace([10, 10, 50, 30], slot);
    expect(pace).toEqual({ fps: 40, frames: 4, late: 2, longest: 50, changes: 1 });
    // 30 fps: even, and with single refreshes among the double ones.
    expect(summarizePace([33.3, 33.3, 33.3, 33.3], slot)).toMatchObject({ late: 4, changes: 0 });
    expect(summarizePace([33.3, 16.7, 33.3, 33.3, 16.7], slot)).toMatchObject({ late: 3, changes: 3 });
  });
});

describe('Settling', () => {
  it('leaves out frames until enough of them and enough time have passed', () => {
    const settling = new Settling({ warmFrames: 2, warmMs: 25 }, 0);
    // The first frame starts the count; two frames are behind at 30, but only at 40 are 25 ms too.
    expect([10, 20, 30, 40, 50].map((now) => settling.frame(now, 5))).toEqual([false, false, false, true, true]);
  });

  it('starts over whenever a program is made, or other work is under way', () => {
    const settling = new Settling({ warmFrames: 1, warmMs: 0 }, 0);
    const programs = [5, 5, 5, 6, 6, 6];
    expect(programs.map((n, i) => settling.frame(i, n))).toEqual([false, false, true, false, false, true]);
    expect(settling.frame(7, 6, true)).toBe(false);
    expect(settling.frame(8, 6)).toBe(false);
    expect(settling.frame(9, 6)).toBe(true);
  });
});

/** A made-up renderer: `frame(i)` is the time and the programs of its i-th frame, each taking its time. */
function made(frame: (i: number) => { ms: number | null; wall?: number; programs?: number }): FrameSource & { drawn: number } {
  let clock = 0;
  let programs = 1;
  const source = {
    drawn: 0,
    now: () => clock,
    time: async () => {
      const f = frame(source.drawn++);
      programs = f.programs ?? programs;
      clock += f.wall ?? f.ms ?? 10;
      return f.ms;
    },
    programs: () => programs,
    busy: () => false,
  };
  return source;
}

const spec: SampleSpec = { warmFrames: 2, warmMs: 0, frames: 4, ms: 0, maxMs: 1000 };

describe('sampleFrames', () => {
  it('leaves out the slow frames in which programs compile, whenever they come', async () => {
    // Compiling at frames 0 and 1, and once more at frame 5, between settled frames.
    const source = made((i) => ({ ms: i < 2 || i === 5 ? 300 : 10, programs: i < 1 ? 1 : i < 5 ? 2 : 3 }));
    expect((await sampleFrames(source, spec)).times).toEqual([10, 10, 10, 10]);
    expect(source.drawn).toBe(11);
  });

  it('leaves out frames whose time cannot be trusted, and times others in their place', async () => {
    const source = made((i) => ({ ms: i % 2 ? null : 10 + i }));
    expect((await sampleFrames(source, spec)).times).toEqual([14, 16, 18, 20]);
  });

  it('goes on for the time asked, and gives up at the most', async () => {
    expect((await sampleFrames(made(() => ({ ms: 10 })), { ...spec, ms: 200 })).times).toHaveLength(20);
    expect((await sampleFrames(made(() => ({ ms: 400 })), spec)).times).toHaveLength(3);
    // No good time ever: it ends, with nothing.
    expect(await sampleFrames(made(() => ({ ms: null })), spec)).toEqual({ times: [], walls: [] });
  });

  it('gives each frame the time the clock saw too, whatever the timer said', async () => {
    // A timer that counts overlapping work twice: 20 ms for frames that took 13.
    const source = made((i) => ({ ms: i % 2 ? null : 20, wall: 13 }));
    expect(await sampleFrames(source, spec)).toEqual({ times: [20, 20, 20, 20], walls: [13, 13, 13, 13] });
  });
});

describe('pairedCosts', () => {
  it('finds the cost under a clock that drifts one way', async () => {
    let on = true;
    const switches: boolean[] = [];
    // The clock slows by 0.01 ms a frame, 2 ms over the run: more than the 0.5 ms cost.
    const source = made((i) => ({ ms: 8 + (on ? 0.5 : 0) + i * 0.01 }));
    const { times: costs, walls } = await pairedCosts(source, spec, 8, (state) => {
      on = state;
      switches.push(state);
    });
    // This timer and the clock agree.
    walls.forEach((wall, i) => expect(wall).toBeCloseTo(costs[i]!, 6));
    expect(costs).toHaveLength(8);
    const cost = summarizeCosts(costs);
    // Rounds err by the drift in turns either way, so their mean is the cost and their spread shows it.
    expect(costs.reduce((a, b) => a + b, 0) / 8).toBeCloseTo(0.5, 6);
    expect(Math.abs(cost.median - 0.5)).toBeLessThan(0.08);
    expect(cost.low).toBeLessThan(0.5);
    expect(cost.high).toBeGreaterThan(0.5);
    // With, without, without, with: one switch a round, and it ends switched on.
    expect(switches).toEqual([false, true, false, true, false, true, false, true]);
  });

  it('tells what a pass costs by the clock from what a timer that counts twice says', async () => {
    let on = true;
    const source = made(() => (on ? { ms: 20, wall: 13 } : { ms: 11.5, wall: 12.5 }));
    const costs = await pairedCosts(source, spec, 2, (state) => (on = state));
    expect(costs.times).toEqual([8.5, 8.5]);
    expect(costs.walls).toEqual([0.5, 0.5]);
  });

  it('puts the pass back when it is interrupted', async () => {
    let on = true;
    const source = made((i) => {
      if (i === 10) throw new Error('hidden');
      return { ms: 10 };
    });
    await expect(pairedCosts(source, spec, 4, (state) => (on = state))).rejects.toThrow('hidden');
    expect(on).toBe(true);
  });
});

/** A WebGL context with timer queries: `results[i]` is the i-th query's (ms), arriving after `tasks` tasks. */
function fakeGl(results: { ms: number; tasks?: number; disjoint?: boolean }[]) {
  const ext = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 };
  let next = -1;
  let waited = 0;
  let disjoint = false;
  let made = 0;
  let deleted = 0;
  const gl = {
    QUERY_RESULT: 10,
    QUERY_RESULT_AVAILABLE: 11,
    getExtension: () => ext,
    createQuery: () => ({ id: made++ }),
    deleteQuery: () => deleted++,
    flush: () => {},
    beginQuery: () => {
      next++;
      waited = 0;
    },
    endQuery: () => {
      if (results[next]?.disjoint) disjoint = true;
    },
    getParameter: () => {
      const was = disjoint;
      disjoint = false;
      return was;
    },
    getQueryParameter: (_: unknown, what: number) => {
      const result = results[next]!;
      return what === 11 ? waited >= (result.tasks ?? 1) : result.ms * 1e6;
    },
  };
  let clock = 0;
  const options = {
    now: () => clock,
    nextTask: async () => {
      clock++;
      waited++;
    },
    check: () => {},
    timeoutMs: 20,
  };
  return {
    gl: gl as unknown as WebGL2RenderingContext,
    options,
    raiseDisjoint: () => (disjoint = true),
    get queries() {
      return { made, deleted };
    },
  };
}

describe('FrameTimer', () => {
  it('waits for each frame, reads its GPU time and reuses its query', async () => {
    const fake = fakeGl([{ ms: 5 }, { ms: 7, tasks: 9 }]);
    const timer = new FrameTimer(fake.gl, fake.options);
    expect(timer.source).toBe('gpu');
    let drawn = 0;
    expect(await timer.time(() => drawn++)).toBe(5);
    expect(await timer.time(() => drawn++)).toBe(7);
    expect(drawn).toBe(2);
    expect(fake.queries).toEqual({ made: 1, deleted: 0 });
  });

  it('discards a frame a disjoint event spoiled, and only that one', async () => {
    const fake = fakeGl([{ ms: 5, disjoint: true }, { ms: 6 }]);
    const timer = new FrameTimer(fake.gl, fake.options);
    expect(await timer.time(() => {})).toBeNull();
    // An event between two frames is neither's.
    fake.raiseDisjoint();
    expect(await timer.time(() => {})).toBe(6);
  });

  it('gives up on a result that does not come, and never reads it later', async () => {
    const fake = fakeGl([{ ms: 5, tasks: 1000 }, { ms: 6 }]);
    const timer = new FrameTimer(fake.gl, fake.options);
    expect(await timer.time(() => {})).toBeNull();
    expect(fake.queries).toEqual({ made: 1, deleted: 1 });
    expect(await timer.time(() => {})).toBe(6);
    expect(fake.queries.made).toBe(2);
  });

  it('leaves the query of an interrupted frame behind', async () => {
    const fake = fakeGl([{ ms: 5, tasks: 3 }, { ms: 6 }]);
    let hidden = true;
    const check = (): void => {
      if (hidden) throw new Error('hidden');
    };
    const timer = new FrameTimer(fake.gl, { ...fake.options, check });
    await expect(timer.time(() => {})).rejects.toThrow('hidden');
    hidden = false;
    expect(await timer.time(() => {})).toBe(6);
    expect(fake.queries).toEqual({ made: 2, deleted: 1 });
  });

  it('measures by the CPU where the queries give nothing, and says so', async () => {
    const silent = fakeGl([{ ms: 0 }, { ms: 0 }, { ms: 0 }, { ms: 0 }]);
    const timer = new FrameTimer(silent.gl, silent.options);
    expect(await timer.probe(() => {})).toBe('cpu');
    expect(timer.source).toBe('cpu');
    const good = fakeGl([{ ms: 5, disjoint: true }, { ms: 5 }]);
    expect(await new FrameTimer(good.gl, good.options).probe(() => {})).toBe('gpu');
  });

  it('without queries, times a frame from its start until a pixel is read back', async () => {
    let clock = 0;
    const gl = { getExtension: () => null, readPixels: () => (clock += 30) } as unknown as WebGL2RenderingContext;
    const nextTask = async (): Promise<void> => {
      clock += 4;
    };
    const timer = new FrameTimer(gl, { now: () => clock, nextTask, check: () => {}, timeoutMs: 20 });
    expect(timer.source).toBe('cpu');
    expect(await timer.time(() => (clock += 12))).toBe(42);
  });
});
