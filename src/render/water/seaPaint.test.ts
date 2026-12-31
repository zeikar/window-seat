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

  it('is the same where the place along the line comes round as at 0 (#334)', () => {
    // The shader's own cell, run here: which it is, and where in it a place lies.
    const glsl = SEA_PAINT_GLSL.slice(SEA_PAINT_GLSL.indexOf('vec4 seaCell'), SEA_PAINT_GLSL.indexOf('float seaStroke('));
    const body = glsl.slice(glsl.indexOf('{') + 1, glsl.lastIndexOf('}')).replaceAll('float ', 'const ').replace(/return vec4\((.*)\);/, 'return [$1];');
    const { floor, max, pow } = Math;
    const mod = (a: number, b: number): number => a - b * floor(a / b);
    const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
    const run = new Function('uSeaAt', 'p', 'at', 'perDoubling', 'aspect', 'floor', 'max', 'mod', 'mix', 'exp2', body) as (...args: unknown[]) => [along: number, across: number, cell: number, row: number];
    const kinds = [...SEA_STROKES.layers, ...[...SEA_GLITTER.cell, SEA_GLITTER.near].map(({ rows, aspect }) => [rows, aspect] as const)];
    for (const [perDoubling, aspect] of kinds) {
      for (const y of [30, 90, 400, 2000]) {
        for (let x = -60; x < 60; x += 7.3) {
          const cell = (seaAt: number) => run(seaAt, { x, y }, perDoubling * Math.log2(1 + nearM / y), perDoubling, aspect, floor, max, mod, mix, (n: number) => pow(2, n));
          const [here, there] = [cell(0), cell(SEA_STROKES.wrapM)];
          expect(there[2], `${perDoubling} rows, ${x} m, ${y} m`).toBe(here[2]);
          expect(there[0]).toBeCloseTo(here[0], 6);
        }
      }
    }
  });

  it('sparkles under the sun and the moon, and never in rain', () => {
    for (const { seaGlitter } of [SUMMER_DAY, GOLDEN_HOUR, DUSK, NIGHT]) expect(seaGlitter).toBeGreaterThan(0.5);
    for (const { seaGlitter } of [RAINY_DAY, RAINY_GOLDEN, RAINY_DUSK, RAINY_NIGHT]) expect(seaGlitter).toBe(0);
  });
});
