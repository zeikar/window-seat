import { describe, expect, it } from 'vitest';
import { RICE } from '../../config';
import { generateChunk } from '../../world/generate';
import { biomeWeights } from '../../world/biomes';
import { riceGrowth, riceOffset } from './riceRows';

describe('the rice rows', () => {
  it('stand far enough apart that a frame moves a row clearly less than half way to the next', () => {
    // The rows sweep past the window, so a frame's step is what decides how the eye pairs them up:
    // past half a row they seem to run backwards. The default speed at 30 frames a second, as
    // a weak device draws it, with room to spare on that half.
    const step = 60 / 3.6 / 30;
    expect(step / RICE.rowM).toBeLessThan(0.42);
    // Nor does a frame that comes late, at 25 a second, reach the half.
    expect(60 / 3.6 / 25 / RICE.rowM).toBeLessThan(0.5);
    // At the top speed at 60 frames a second too (at 30 they pass the half: PLAN §6).
    expect(100 / 3.6 / 60 / RICE.rowM).toBeLessThan(0.42);
  });

  it('are straight but for a few centimetres, and lean alike over a field', () => {
    for (const field of [0.03, 0.37, 0.5, 0.92]) {
      const lean = (riceOffset(170, field) - riceOffset(0, field)) / 170;
      expect(Math.abs(lean)).toBeLessThanOrEqual(RICE.lean + 1e-3);
      for (let l = 0; l < 60; l += 0.5) expect(Math.abs(riceOffset(l, field) - lean * l)).toBeLessThan(0.1);
    }
  });

  it('pass open, just planted and full within a minute’s ride through the paddies', () => {
    const minute = 1000;
    let windows = 0;
    let all = 0;
    for (const seed of [7, 42, 1, 2, 3, 4]) {
      const seen: { from: number; to: number; stage: string }[] = [];
      for (let k = 0; k < 100; k++) {
        const chunk = generateChunk(seed, k);
        for (const s of chunk.middle.groundStrips) {
          if (s.cover !== 'paddy' || s.lateral0 > 60) continue;
          const growth = riceGrowth(s.shade);
          seen.push({ from: chunk.start + s.x0, to: chunk.start + s.x1, stage: growth === 0 ? 'open' : growth < 0.5 ? 'young' : 'full' });
        }
      }
      for (let d = 0; d < 19_000; d += 250) {
        if ([0, 250, 500, 750, 1000].some((m) => biomeWeights(seed, d + m).paddies < 1)) continue;
        windows++;
        if (new Set(seen.filter((p) => p.to > d && p.from < d + minute).map((p) => p.stage)).size === 3) all++;
      }
    }
    expect(windows).toBeGreaterThan(10);
    expect(all / windows).toBeGreaterThan(0.9);
  });
});
