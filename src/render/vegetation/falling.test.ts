import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, FALLING, PLATFORM_BACK_LATERAL_M } from '../../config';
import { generateChunk } from '../../world/generate';
import { FALL_WRAP_S, FALLING_KIND, fallingIn, putFalling, sheds } from './falling';
import { BLOSSOM } from './leafStands';
import { seasonTrees } from './seasonPlants';
import { getBakedTextures } from '../bake';
import { Wind } from './wind';

// What comes down from the trees (#389): off which, how much, and by the ride's time alone.

const SAMPLE = Array.from({ length: 60 }, (_, k) => generateChunk(7, 20 + k));

describe('what falls from the trees', () => {
  it('falls in spring and autumn alone, off trees that shed, the same each time it is asked', () => {
    for (const season of ['spring', 'autumn'] as const) {
      let some = 0;
      for (const chunk of SAMPLE) {
        const falling = fallingIn(chunk, season);
        const { trees, stationTrees } = seasonTrees(chunk, season);
        const from = [...trees, ...stationTrees].filter((t) => sheds(t, season));
        expect(falling.length > 0).toBe(from.length > 0);
        if (falling.length > 0) some++;
        expect(fallingIn(chunk, season)).toEqual(falling);
        expect(falling.length).toBeLessThanOrEqual(FALLING.pool);
        for (const p of falling) {
          expect(season === 'spring' ? p.leaf === BLOSSOM : p.leaf >= 1 && p.leaf <= 3).toBe(true);
          expect(from.some((t) => t.leaf === p.leaf && Math.abs(t.x - p.x) <= 1.5 * t.crown + 1e-9 && p.high <= t.height && p.lateral <= t.lateral && p.lateral >= t.lateral - 1.2 * t.crown - 1e-9)).toBe(true);
        }
      }
      expect(some).toBeGreaterThan(10);
      expect(some).toBeLessThan(SAMPLE.length);
    }
    for (const chunk of SAMPLE) for (const season of ['summer', 'winter'] as const) expect(fallingIn(chunk, season)).toEqual([]);
  });

  it('stays behind a platform', () => {
    let behind = 0;
    for (const chunk of SAMPLE) {
      if (seasonTrees(chunk, 'spring').stationTrees.filter((t) => sheds(t, 'spring')).length === 0) continue;
      behind++;
      for (const p of fallingIn(chunk, 'spring')) expect(p.lateral).toBeGreaterThan(PLATFORM_BACK_LATERAL_M);
    }
    expect(behind).toBeGreaterThan(0);
  });

  it('comes down a whole number of times in the wrap, at a petal’s pace, so that nothing jumps as it comes round', () => {
    for (const season of ['spring', 'autumn'] as const) for (const chunk of SAMPLE) for (const p of fallingIn(chunk, season)) {
      expect(Number.isInteger(p.times)).toBe(true);
      const mps = (p.high * p.times) / FALL_WRAP_S;
      expect(mps).toBeGreaterThan(FALLING.mps[season] * 0.7);
      expect(mps).toBeLessThan(FALLING.mps[season] * 1.3);
    }
    const wind = new Wind(getBakedTextures().maps.layers);
    wind.update(3);
    const at = wind.uniforms.uFall.value;
    expect(at).toBeCloseTo(3 / FALL_WRAP_S, 9);
    wind.update(3 + 5 * FALL_WRAP_S);
    expect(wind.uniforms.uFall.value).toBeCloseTo(at, 9);
  });

  it('is told from every tree and plant by its kind', () => {
    const chunk = SAMPLE.find((c) => fallingIn(c, 'autumn').length > 0)!;
    const out = new Float32Array(32);
    putFalling(fallingIn(chunk, 'autumn')[0]!, out, 1);
    expect([...out.slice(0, 16)]).toEqual(Array(16).fill(0));
    expect(out[23]).toBe(FALLING_KIND);
    expect(out[16]).toBeGreaterThan(-20);
    expect(out[16]).toBeLessThan(CHUNK_LENGTH + 20);
  });
});
