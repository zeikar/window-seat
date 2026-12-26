import { describe, expect, it } from 'vitest';
import { CAMERA_ACROSS_AISLE, CAMERA_HEIGHT, CHUNK_LENGTH, FENCE_JITTER_M, FENCE_LATERAL, VERGE, VERGE_GROUND, VERGE_DAYLILIES } from '../config';
import { overlapsAny } from './landuse';
import { featuresIn } from './line';
import {
  generateFence,
  generateLinePosts,
  generateTroughs,
  generateVergePlants,
  inTheWay,
  MAX_FENCE_POSTS,
  MAX_LINE_POSTS,
  MAX_TROUGHS,
  vergeAt,
  vergeGround,
  vergeStretches,
} from './verge';

const SEEDS = [1, 7, 11, 1234];
const KM = 40_000;

describe('the verge’s stretches', () => {
  it('run on end to end, 100 to 400 m each, no two alike running, and are the same whatever was asked first', () => {
    for (const seed of SEEDS) {
      const all = vergeStretches(seed, 0, KM);
      all.forEach((s, i) => {
        expect(s.end - s.start).toBeGreaterThanOrEqual(100);
        expect(s.end - s.start).toBeLessThanOrEqual(400);
        const next = all[i + 1];
        if (next) expect([next.start, next.index, next.kind === s.kind]).toEqual([s.end, s.index + 1, false]);
      });
      for (let d = KM - 1; d > 0; d -= 1717) {
        const s = vergeAt(seed, d);
        expect(d).toBeGreaterThanOrEqual(s.start);
        expect(d).toBeLessThan(s.end);
        expect(all).toContainEqual(s);
      }
    }
    expect(VERGE.cellM + 2 * VERGE.strayM).toBeLessThanOrEqual(400);
    expect(VERGE.cellM - 2 * VERGE.strayM).toBeGreaterThanOrEqual(100);
  });

  it('are of every kind, a third of them plain grass, silver grass seldom; without a fence for much of the way and seldom with the ranch’s', () => {
    const length = new Map<string, number>();
    for (const seed of SEEDS) {
      for (const s of vergeStretches(seed, 0, KM)) {
        for (const key of [s.kind, `fence:${s.fence}`]) length.set(key, (length.get(key) ?? 0) + s.end - s.start);
      }
    }
    const share = (key: string): number => (length.get(key) ?? 0) / (SEEDS.length * KM);
    for (const kind of Object.keys(VERGE_GROUND)) expect(share(kind), kind).toBeGreaterThan(0.04);
    expect(share('mown')).toBeGreaterThan(0.29);
    expect(share('mown')).toBeLessThan(0.38);
    expect(share('susuki')).toBeLessThan(0.12);
    expect(share('fence:null')).toBeGreaterThan(0.35);
    for (const kind of ['concrete', 'sleepers', 'mesh']) expect(share(`fence:${kind}`), kind).toBeGreaterThan(0.03);
    expect(share('fence:ranch')).toBeLessThan(0.08);
  });

  it('run into one another: neither the ballast nor the straw jumps', () => {
    for (let d = 0, was = vergeGround(7, 0); d < 8000; d++) {
      const now = vergeGround(7, d);
      for (const key of ['ballast', 'dry'] as const) expect(Math.abs(now[key] - was[key])).toBeLessThan(0.06);
      was = now;
    }
  });
});

describe('what stands on the verge', () => {
  it('keeps clear of every feature of the line and every road over it, and within the pools', () => {
    for (const seed of SEEDS) {
      for (let start = 0; start < 16_000; start += CHUNK_LENGTH) {
        const end = start + CHUNK_LENGTH;
        const boxes = inTheWay(seed, start, end, 0.2);
        const clear = (x0: number, x1: number, lateral0: number, lateral1: number): void => expect(overlapsAny(boxes, start + x0, start + x1, lateral0, lateral1)).toBe(false);
        for (const t of generateVergePlants(seed, start, end)) clear(t.x - t.crown, t.x + t.crown, t.lateral, t.lateral);
        const troughs = generateTroughs(seed, start, end);
        for (const t of troughs) clear(t.x0, t.x1, t.lateral0, t.lateral1);
        const posts = generateLinePosts(seed, start, end);
        for (const p of posts) clear(p.x - 0.1, p.x + 0.1, p.lateral, p.lateral);
        expect(troughs.length).toBeLessThanOrEqual(MAX_TROUGHS);
        expect(posts.length).toBeLessThanOrEqual(MAX_LINE_POSTS);
        expect(generateFence(seed, start, end).length).toBeLessThanOrEqual(MAX_FENCE_POSTS);
      }
    }
  });

  it('is the same however the line is cut', () => {
    const at = <T extends { x: number }>(start: number, things: T[]): number[] => things.map((t) => Math.round((start + t.x) * 1e6) / 1e6).sort((a, b) => a - b);
    const makers: ((seed: number, start: number, end: number) => { x: number }[])[] = [generateVergePlants, generateFence, generateLinePosts];
    for (const make of makers) {
      const whole = at(400, make(7, 400, 1200));
      const parts = [400, 600, 800, 1000].flatMap((start) => at(start, make(7, start, start + 200)));
      expect(parts.sort((a, b) => a - b)).toEqual(whole);
    }
    const length = (from: number, to: number): number => generateTroughs(7, from, to).reduce((sum, t) => sum + t.x1 - t.x0, 0);
    expect(length(0, 600)).toBeCloseTo(length(0, 200) + length(200, 400) + length(400, 600), 6);
  });

  it('stays under the view: seen over the bench, no plant’s top comes above the lower third of the window', () => {
    // The sight line to there falls 0.077 m a metre, from the eye.
    for (const seed of SEEDS) {
      for (const t of generateVergePlants(seed, 0, KM / 4)) expect(t.height, t.verge).toBeLessThan(CAMERA_HEIGHT - 0.077 * (t.lateral + CAMERA_ACROSS_AISLE));
    }
  });

  it('has low weeds at the feet of most posts, and every one of them at a post', () => {
    for (const seed of SEEDS) {
      const posts = [...generateFence(seed, 0, KM), ...generateLinePosts(seed, 0, KM)].filter((p) => ['mown', 'gravel'].includes(vergeAt(seed, p.x).kind));
      const at = generateVergePlants(seed, 0, KM).filter((t) => t.verge === 'weeds' && posts.some((p) => Math.abs(p.x - t.x) < 0.2 && Math.abs(p.lateral - t.lateral) < 0.2));
      expect(at.length / posts.length).toBeGreaterThan(0.55);
      expect(at.length / posts.length).toBeLessThan(0.9);
      for (const t of at) expect(t.height).toBeLessThan(0.65);
    }
  });

  it('is never evenly spaced: no fence’s posts stand at a beat', () => {
    for (const seed of SEEDS) {
      const posts = generateFence(seed, 0, KM / 2);
      const gaps = posts.flatMap((p) => (p.next ? [p.next.x - p.x] : []));
      const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const spread = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
      expect(spread / mean).toBeGreaterThan(0.08);
      for (const p of posts) expect(p.lateral).toBe(FENCE_LATERAL);
    }
    expect(Object.values(FENCE_JITTER_M).every((j) => j > 0)).toBe(true);
  });

  it('has hydrangeas only by the crossings and stations, and daylilies by the paddies', () => {
    for (const seed of SEEDS) {
      const near = featuresIn(seed, 0, KM).filter((f) => f.kind === 'crossing' || f.kind === 'station');
      let hedged = 0;
      const feet = [...generateFence(seed, 0, KM), ...generateLinePosts(seed, 0, KM)];
      const foot = (t: { x: number; lateral: number }): boolean => feet.some((p) => Math.abs(p.x - t.x) < 0.2 && Math.abs(p.lateral - t.lateral) < 0.2);
      for (const t of generateVergePlants(seed, 0, KM)) {
        if (t.verge === 'hydrangea') {
          hedged++;
          expect(near.some((f) => t.x > f.start - 200 && t.x < f.end + 200)).toBe(true);
        }
        const kind = vergeAt(seed, t.x).kind;
        if (t.verge !== 'hydrangea' && !foot(t)) expect(kind).not.toBe('mown');
        if (t.verge === 'daylilies') expect(t.lateral).toBeGreaterThan(Math.min(...VERGE_DAYLILIES.rows.map((r) => r.from)) - 1e-9);
      }
      expect(hedged).toBeGreaterThan(0);
    }
  });
});
