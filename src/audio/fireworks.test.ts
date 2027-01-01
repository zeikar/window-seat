import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Season } from '../sim/season';
import { showNear, volley } from '../world/fireworks';
import { HeardFireworks, thump } from './fireworks';
import { SOUND_MPS } from './outside/tone';
import { STOP_RATE } from './stop/kit';

const SEED = 7;
const clock = { currentTime: 0 };
let starts: number[] = [];
const stop = vi.fn();

beforeEach(() => {
  starts = [];
  stop.mockClear();
  class Node {
    connect = <T>(to: T): T => to;
    disconnect = (): void => undefined;
  }
  class Source extends Node {
    start = (at: number): void => void starts.push(at);
    stop = stop;
  }
  vi.stubGlobal('GainNode', Node);
  vi.stubGlobal('AudioBufferSourceNode', Source);
  vi.stubGlobal('AudioBuffer', class { copyToChannel = (): void => undefined; });
});
afterEach(() => vi.unstubAllGlobals());

describe('a thump from far off', () => {
  it('is low, starts at once and dies away', () => {
    const sound = thump(1);
    const rms = (from: number, to: number): number => Math.sqrt(sound.slice(from * STOP_RATE, to * STOP_RATE).reduce((s, x) => s + x * x, 0) / ((to - from) * STOP_RATE));
    expect(Math.max(...sound.map(Math.abs))).toBeCloseTo(0.7, 3);
    expect(rms(0, 0.2)).toBeGreaterThan(5 * rms(1.6, 1.8));
    expect(Math.abs(sound.at(-1)!)).toBeLessThan(1e-3);
    // How often it crosses nothing: twice its middle note, a second.
    let turns = 0;
    for (let i = 1; i < 0.4 * STOP_RATE; i++) if (sound[i]! * sound[i - 1]! < 0) turns++;
    expect(turns / 0.8).toBeLessThan(160);
  });
});

describe('HeardFireworks', () => {
  const show = showNear(SEED, 4000, 3000)!;
  const heard = (shown: number, distance = show.x): { fire: HeardFireworks; outside: { season: Season }; run: (from: number, to: number) => void } => {
    let time = 0;
    const outside: { season: Season } = { season: 'summer' };
    const fire = new HeardFireworks(clock as unknown as BaseAudioContext, {} as AudioNode, { seed: SEED, time: () => time, shown: () => shown, season: () => outside.season, calm: () => false });
    return {
      fire,
      outside,
      run: (from, to) => {
        for (time = from; time < to; time += 1 / 60) {
          clock.currentTime = time;
          fire.frame(distance);
        }
      },
    };
  };

  it('plays each shell once, as much later than its light as the air is wide', () => {
    heard(1).run(10, 50);
    const shells = Array.from({ length: 40 }, (_, n) => volley(SEED, show, n)).flat().filter(({ at }) => at > 10 && at < 49.5);
    expect(starts.length).toBeGreaterThanOrEqual(shells.length);
    for (const { at, x, height } of shells) {
      const due = at + Math.hypot(x, show.lateral, height) / SOUND_MPS;
      expect(due - at).toBeGreaterThan(3);
      expect(starts.filter((s) => Math.abs(s - due) < 0.02).length).toBeGreaterThanOrEqual(1);
    }
    expect(starts.length).toBeLessThanOrEqual(shells.length + 2);
  });

  it('hears none under a closed sky, far away, or in a jump of time', () => {
    heard(0).run(10, 40);
    heard(1, Array.from({ length: 100 }, (_, i) => i * 1000).find((d) => showNear(SEED, d, 4000) === null)).run(10, 40);
    const { fire, run } = heard(1);
    run(10, 10.1);
    run(300, 300.1);
    expect(starts).toEqual([]);
    run(300.1, 320);
    expect(starts.length).toBeGreaterThan(0);
    fire.hush();
    expect(stop).toHaveBeenCalled();
  });

  it('hears none out of their season, nor those on their way as another comes (#365)', () => {
    const { outside, run } = heard(1);
    outside.season = 'winter';
    run(10, 40);
    expect(starts).toEqual([]);
    outside.season = 'summer';
    run(40, 60);
    const before = starts.length;
    expect(before).toBeGreaterThan(0);
    expect(stop).not.toHaveBeenCalled();
    outside.season = 'autumn';
    run(60, 90);
    expect(starts).toHaveLength(before);
    expect(stop).toHaveBeenCalledTimes(before);
  });
});
