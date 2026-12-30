import { describe, expect, it } from 'vitest';
import { CAMERA_FOV_DEG, LAND_MIST, RAIN_GAP, RAIN_MIST } from '../../config';
import { GAP_GLSL, RAIN_AIR_GLSL, gapPlace, gapShafts, mistShreds } from './rainAir';

const along = (from: number, to: number, step: number): number[] => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);

describe('the shreds of mist in a shower’s woods (#304)', () => {
  it('stand in tongues: here high up the slope, there not at all, never as a strip', () => {
    for (const cell of RAIN_MIST.cellM) {
      const half = along(0, LAND_MIST.wrapM, 5).map((x) => mistShreds(x, 0.5, cell));
      expect(half.filter((m) => m > 0.6).length / half.length, `${cell} m`).toBeGreaterThan(0.15);
      expect(half.filter((m) => m < 0.05).length / half.length, `${cell} m`).toBeGreaterThan(0.15);
      // Between them the wood shows down to its foot, and none stands over what the tallest reach.
      expect(Math.min(...along(0, LAND_MIST.wrapM, 5).map((x) => mistShreds(x, 0, cell))), `${cell} m`).toBeLessThan(0.1);
      const most = RAIN_MIST.full + (RAIN_MIST.broad + RAIN_MIST.torn + RAIN_MIST.fine) / 2;
      for (const x of along(0, LAND_MIST.wrapM, 20)) expect(mistShreds(x, most, cell)).toBe(0);
    }
  });

  it('have soft edges, along the line and up the slope', () => {
    for (const cell of RAIN_MIST.cellM) {
      for (const x of along(0, 600, 0.5)) {
        const here = mistShreds(x, 0.4, cell);
        expect(Math.abs(mistShreds(x + 0.5, 0.4, cell) - here)).toBeLessThan(0.12);
        expect(Math.abs(mistShreds(x, 0.42, cell) - here)).toBeLessThan(0.2);
      }
    }
  });

  it('come round again without a seam', () => {
    for (const cell of RAIN_MIST.cellM) {
      expect(LAND_MIST.wrapM % cell).toBe(0);
      for (const x of along(-3, 3, 0.7)) expect(mistShreds(x + LAND_MIST.wrapM, 0.5, cell)).toBeCloseTo(mistShreds(x, 0.5, cell), 6);
    }
  });
});

describe('the break in the cloud (#304)', () => {
  it('stands in the window, an upright phone’s too, clear of the horizon', () => {
    const up = Math.tan((CAMERA_FOV_DEG / 2) * (Math.PI / 180));
    for (const slit of [0, 0.35, 1]) {
      const [x, y, , high] = gapPlace(slit);
      expect(x).toBeLessThan(up);
      expect(y - high).toBeGreaterThan(0);
      expect(y + high).toBeLessThan(up);
    }
    expect(gapPlace(1)[3]).toBeLessThan(0.5 * gapPlace(0)[3]);
  });

  it('lets a few broad shafts fall below it alone, slanting, and ending over the land', () => {
    const [x, y] = gapPlace(0);
    for (const at of along(-1, 1, 0.02)) {
      expect(gapShafts(at, y + 0.02)).toBe(0);
      expect(gapShafts(at, RAIN_GAP.shafts.to[0])).toBe(0);
    }
    const level = 0.06;
    const row = along(-1, 1, 0.002).map((at) => gapShafts(at, level));
    const peaks = row.filter((v, i) => i > 0 && i < row.length - 1 && v > row[i - 1]! && v >= row[i + 1]!);
    expect(peaks.length).toBeGreaterThanOrEqual(3);
    expect(peaks.length).toBeLessThanOrEqual(RAIN_GAP.shafts.beams.length);
    // Their middle has gone to the left on the way down.
    const middle = row.reduce((s, v, i) => s + v * (-1 + i * 0.002), 0) / row.reduce((s, v) => s + v, 0);
    expect(middle).toBeLessThan(x - 0.02);
    for (let i = 1; i < row.length; i++) expect(Math.abs(row[i]! - row[i - 1]!)).toBeLessThan(0.12);
  });
});

describe('the shader', () => {
  it('has the mirrors’ numbers', () => {
    const f = (x: number): string => x.toFixed(4);
    expect(GAP_GLSL).toContain(`mix(vec4(${[...RAIN_GAP.at, ...RAIN_GAP.half].map(f).join(', ')}), vec4(${[...RAIN_GAP.slit.at, ...RAIN_GAP.slit.half].map(f).join(', ')}), slit)`);
    expect(GAP_GLSL.match(/beams \+= /g)).toHaveLength(RAIN_GAP.shafts.beams.length);
    expect(RAIN_AIR_GLSL).toContain(`float body = ${f(RAIN_MIST.full)} - up + ${f(RAIN_MIST.broad)} * (broad - 0.5) + ${f(RAIN_MIST.torn)} * (torn - 0.5) + ${f(RAIN_MIST.fine)} * (fine - 0.5);`);
  });
});
