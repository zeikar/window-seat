import { describe, expect, it } from 'vitest';
import { CAMERA_FOV_DEG, SEA_GLITTER, SEA_STROKES } from '../../config';
import { DUSK, GOLDEN_HOUR, NIGHT, RAINY_DAY, RAINY_DUSK, RAINY_GOLDEN, RAINY_NIGHT, SUMMER_DAY } from '../../palette';
import { SEA_PAINT_GLSL } from './seaPaint';

const { nearM, eyeM } = SEA_STROKES;
/** A row's height on a screen `px` high, `perDoubling` rows to a doubling, at `out` metres (px): as `seaRows` counts them. */
const rowPx = (out: number, perDoubling: number, px: number): number => {
  const rows = (d: number): number => perDoubling * Math.log2(1 + nearM / d);
  const down = (eyeM / out / (2 * Math.tan((CAMERA_FOV_DEG * Math.PI) / 360))) * px;
  // One pixel lower is so much nearer.
  const nearer = out / (1 + 1 / down);
  return 1 / (rows(nearer) - rows(out));
};

describe("the sea's own hand (#301)", () => {
  it('has its strokes and sparks larger close by, and some pixels high still far off, so that none crawls', () => {
    for (const [perDoubling] of [...SEA_STROKES.layers, ...SEA_GLITTER.cell.map(({ rows }) => [rows] as const)]) {
      expect(rowPx(60, perDoubling, 720)).toBeGreaterThan(1.5 * rowPx(1500, perDoubling, 720));
      expect(rowPx(1500, perDoubling, 720)).toBeGreaterThan(1.2);
    }
  });

  it('has the finest sparks close by alone, where they are some pixels high too', () => {
    const { rows, from } = SEA_GLITTER.near;
    // As far out as any of them lies.
    const out = nearM / ((1 + nearM / 55) ** from - 1);
    expect(out).toBeLessThan(400);
    expect(rowPx(out, rows, 720)).toBeGreaterThan(1.2);
  });

  it('twinkles slowly: no spark comes and goes more than once a second, nor lies outside an ordinary window', () => {
    expect(1.3 / SEA_GLITTER.lifeS).toBeLessThan(1);
    expect(1.3 / SEA_STROKES.lifeS).toBeLessThan(1);
    const half = (Math.atan(Math.tan((CAMERA_FOV_DEG * Math.PI) / 360) * (16 / 9)) * 180) / Math.PI;
    expect(SEA_GLITTER.aside).toBeLessThan(half - 10);
  });

  it('works from the place and the time alone, with no texture', () => {
    expect(SEA_PAINT_GLSL).not.toMatch(/texture|sampler|dFd|fwidth/);
  });

  it('sparkles under the sun and the moon, and never in rain', () => {
    for (const { seaGlitter } of [SUMMER_DAY, GOLDEN_HOUR, DUSK, NIGHT]) expect(seaGlitter).toBeGreaterThan(0.5);
    for (const { seaGlitter } of [RAINY_DAY, RAINY_GOLDEN, RAINY_DUSK, RAINY_NIGHT]) expect(seaGlitter).toBe(0);
  });
});
