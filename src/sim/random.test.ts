import { describe, expect, it } from 'vitest';
import { createRandom, fractalNoise1D, hash, hash01, valueNoise1D } from './random';

describe('hash', () => {
  it('is a deterministic uint32 of (seed, index, salt)', () => {
    expect(hash(42, 7)).toBe(hash(42, 7));
    expect(hash(42, 7)).toBe(hash(42, 7, 0));
    for (const [seed, index] of [
      [0, 0],
      [1, -1],
      [0xffffffff, 2 ** 40],
      [123, 5_000_000],
    ] as const) {
      const h = hash(seed, index);
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(2 ** 32);
    }
  });

  it('changes with seed, index, salt and the high bits of large indices', () => {
    const base = hash(1, 1, 1);
    expect(hash(2, 1, 1)).not.toBe(base);
    expect(hash(1, 2, 1)).not.toBe(base);
    expect(hash(1, 1, 2)).not.toBe(base);
    expect(hash(1, 1 + 2 ** 32)).not.toBe(hash(1, 1));
    expect(hash(1, -1)).not.toBe(hash(1, 2 ** 32 - 1));
  });

  it('spreads consecutive indices evenly over [0, 1)', () => {
    const buckets = new Array<number>(10).fill(0);
    const n = 20_000;
    for (let i = 0; i < n; i++) {
      const v = hash01(9, i);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      const b = Math.floor(v * 10);
      buckets[b] = (buckets[b] ?? 0) + 1;
    }
    for (const count of buckets) expect(Math.abs(count - n / 10)).toBeLessThan(n / 50);
  });
});

describe('createRandom', () => {
  it('replays the same sequence for the same seed, and a different one otherwise', () => {
    const a = createRandom(5);
    const b = createRandom(5);
    const c = createRandom(6);
    const seqA = Array.from({ length: 8 }, () => a.next());
    const seqB = Array.from({ length: 8 }, () => b.next());
    const seqC = Array.from({ length: 8 }, () => c.next());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
  });

  it('keeps range and int within bounds', () => {
    const rng = createRandom(77);
    for (let i = 0; i < 1000; i++) {
      const r = rng.range(-3, 5);
      expect(r).toBeGreaterThanOrEqual(-3);
      expect(r).toBeLessThan(5);
      const n = rng.int(2, 6);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThan(6);
    }
  });
});

describe('noise', () => {
  it('is continuous and within [0, 1]', () => {
    let previous = valueNoise1D(3, 0, 0);
    for (let t = 0.001; t < 50; t += 0.001) {
      const v = valueNoise1D(3, 0, t);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Math.abs(v - previous)).toBeLessThan(0.01);
      previous = v;
    }
    for (let t = 0; t < 50; t += 0.37) {
      const f = fractalNoise1D(3, 0, t);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThanOrEqual(1);
    }
  });

  it('hits the lattice values exactly at integers', () => {
    expect(valueNoise1D(3, 4, 10)).toBe(hash01(3, 10, 4));
  });
});
