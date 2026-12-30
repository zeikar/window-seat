import { Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_FOV_DEG, LAND_MIST, RAIN_GAP, RAIN_MIST, RIDGE_LAYERS } from '../../config';
import { GAP_SKY } from '../../materials';
import { GAP_GLSL, RAIN_AIR_GLSL, gapCast, gapPlace, gapShafts, mistSheets, mistShreds } from './rainAir';

const along = (from: number, to: number, step: number): number[] => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);

describe('the mist in a shower’s woods (#304)', () => {
  it('stands in tongues near by: here high up the slope, there not at all, never as a strip', () => {
    const half = along(0, LAND_MIST.wrapM, 5).map((x) => mistShreds(x, 0.5));
    expect(half.filter((m) => m > 0.6).length / half.length).toBeGreaterThan(0.15);
    expect(half.filter((m) => m < 0.05).length / half.length).toBeGreaterThan(0.15);
    // Between them the wood shows down to its foot, and none stands over what the tallest reach.
    expect(Math.min(...along(0, LAND_MIST.wrapM, 5).map((x) => mistShreds(x, 0)))).toBeLessThan(0.1);
    const most = RAIN_MIST.full + (RAIN_MIST.broad + RAIN_MIST.torn + RAIN_MIST.fine) / 2;
    for (const x of along(0, LAND_MIST.wrapM, 20)) expect(mistShreds(x, most)).toBe(0);
  });

  it('has soft edges, along the line and up the slope', () => {
    for (const mist of [mistShreds, mistSheets])
      for (const x of along(0, 600, 0.5)) {
        const here = mist(x, 0.4);
        expect(Math.abs(mist(x + 0.5, 0.4) - here)).toBeLessThan(0.12);
        expect(Math.abs(mist(x, 0.42) - here)).toBeLessThan(0.2);
      }
  });

  it('lies before the far ridges: at the foot, no higher than half way up, and far longer than high', () => {
    const { rise, fromM, full, broad, torn } = RAIN_MIST.far;
    for (const { depth, maxHeight } of RIDGE_LAYERS.filter((l) => l.depth >= fromM)) {
      const bank = rise * depth;
      expect(bank * (full + (broad + torn) / 2)).toBeLessThan(0.62 * maxHeight);
      // Going a step up changes it many times as much as the same step along: nothing stands upright in it.
      let [up, aside] = [0, 0];
      for (const x of along(0, LAND_MIST.wrapM, 7))
        for (const y of along(0.1, 1.2, 0.1)) {
          up += Math.abs(mistSheets(x, y + 1 / bank) - mistSheets(x, y));
          aside += Math.abs(mistSheets(x + 1, y) - mistSheets(x, y));
        }
      expect(up / aside, `${depth} m`).toBeGreaterThan(5);
    }
    const mean = (y: number): number => along(0, LAND_MIST.wrapM, 5).reduce((s, x) => s + mistSheets(x, y), 0) / 481;
    expect(mean(0)).toBeGreaterThan(0.5);
    expect(mean(1)).toBeLessThan(0.15);
  });

  it('comes round again without a seam', () => {
    expect(LAND_MIST.wrapM % RAIN_MIST.cellM).toBe(0);
    expect(LAND_MIST.wrapM % RAIN_MIST.far.cellM).toBe(0);
    for (const mist of [mistShreds, mistSheets]) for (const x of along(-3, 3, 0.7)) expect(mist(x + LAND_MIST.wrapM, 0.5)).toBeCloseTo(mist(x, 0.5), 6);
  });
});

describe('the break in the cloud (#304)', () => {
  it('stands in the window, an upright phone’s too, clear of the horizon', () => {
    const up = Math.tan((CAMERA_FOV_DEG / 2) * (Math.PI / 180));
    for (const slit of [0, 0.35, 1]) for (const tear of along(0, 0.99, 0.03)) {
      const [x, y, , high] = gapPlace(slit, gapCast(tear, 500, new Vector4()));
      expect(x).toBeLessThan(up);
      expect(y - high).toBeGreaterThan(0);
      expect(y + high).toBeLessThan(up);
    }
    expect(gapPlace(1)[3]).toBeLessThan(0.5 * gapPlace(0)[3]);
  });

  it('is another every time: aside, wide or narrow, torn elsewhere; its place then stands, and only its torn edge drifts, slowly', () => {
    const casts = along(0.05, 0.95, 0.1).map((tear) => gapCast(tear, 2000, new Vector4()));
    for (const key of ['x', 'y', 'z', 'w'] as const) expect(new Set(casts.map((c) => c[key].toFixed(2))).size, key).toBeGreaterThan(6);
    const [here, on] = [gapCast(0.3, 2000, new Vector4()), gapCast(0.3, 2010, new Vector4())];
    expect([on.x, on.z, on.w]).toEqual([here.x, here.z, here.w]);
    const moved = Math.abs(on.y - here.y);
    expect(Math.min(moved, 1 - moved)).toBeCloseTo(0.01 * RAIN_GAP.cast.perKm * GAP_SKY.masses[0], 9);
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
