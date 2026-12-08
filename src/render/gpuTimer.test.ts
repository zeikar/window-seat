import { describe, expect, it } from 'vitest';
import { GpuTimer, RollingWindow, isGpuTimerEnabled } from './gpuTimer';

describe('isGpuTimerEnabled', () => {
  it('is on with the flag and off without it', () => {
    expect(isGpuTimerEnabled('?gpu', 'gpu')).toBe(true);
    expect(isGpuTimerEnabled('?seed=7&gpu=1', 'gpu')).toBe(true);
    expect(isGpuTimerEnabled('', 'gpu')).toBe(false);
    expect(isGpuTimerEnabled('?seed=7', 'gpu')).toBe(false);
    expect(isGpuTimerEnabled('?gpu=0', 'gpu')).toBe(false);
    expect(isGpuTimerEnabled('?gpu=false', 'gpu')).toBe(false);
  });
});

describe('RollingWindow', () => {
  it('reports the latest, average and worst of the last N samples', () => {
    const w = new RollingWindow(3);
    expect(w.size).toBe(0);
    expect(w.average).toBe(0);
    expect(w.worst).toBe(0);

    w.push(2);
    w.push(10);
    w.push(3);
    expect(w.latest).toBe(3);
    expect(w.average).toBe(5);
    expect(w.worst).toBe(10);

    // The 2 and the 10 fall out of the window.
    w.push(4);
    w.push(5);
    expect(w.size).toBe(3);
    expect(w.latest).toBe(5);
    expect(w.average).toBe(4);
    expect(w.worst).toBe(5);
  });

  it('rejects an empty window', () => {
    expect(() => new RollingWindow(0)).toThrow();
  });
});

describe('GpuTimer', () => {
  it('falls back to a CPU estimate without the timer-query extension', () => {
    let t = 0;
    const gl = { getExtension: () => null } as unknown as WebGLRenderingContext;
    const timer = new GpuTimer(gl, { windowSize: 4, queryPool: 4, now: () => t });
    expect(timer.source).toBe('cpu');

    for (const ms of [1, 3, 2]) {
      timer.begin();
      t += ms;
      timer.end();
      t += 10; // time between frames is not counted
    }
    expect(timer.stats()).toEqual({ source: 'cpu', current: 2, average: 2, worst: 3, samples: 3 });
  });
});
