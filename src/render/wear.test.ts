import { describe, expect, it } from 'vitest';
import { createRandom } from '../sim/random';
import { createRaster, type Raster } from './bake';
import { RELIEF_FLAT, weather, type WearAmounts, type WearRegion } from './wear';

// The wear layer: subtle, deterministic, and inside the rectangle it is asked for.

const GREY = 170;
function wall(): Raster {
  const r = createRaster(96, 64);
  for (let i = 0; i < r.data.length; i++) r.data[i] = i % 4 === 3 ? RELIEF_FLAT : GREY;
  return r;
}
const REGION: WearRegion = { x0: 8, y0: 8, x1: 88, y1: 56, width: 2.5, height: 1.5, relief: true };
const ALL: WearAmounts = { mottle: 0.1, grime: 0.3, grimeReach: 0.4, stains: 2, runs: 3, cracks: 2, patches: 1, moss: 0.4, rust: 1, rustFoot: 0.3 };
const worn = (amounts: WearAmounts, seed = 5, region = REGION): Raster => {
  const r = wall();
  weather(r, region, amounts, createRandom(seed));
  return r;
};
/** Mean change of a channel over rows y0–y1 of the region. */
const change = (r: Raster, channel: number, y0: number, y1: number): number => {
  let sum = 0;
  for (let y = y0; y < y1; y++) for (let x = REGION.x0; x < REGION.x1; x++) sum += r.data[(y * r.width + x) * 4 + channel]! - (channel === 3 ? RELIEF_FLAT : GREY);
  return sum / ((y1 - y0) * (REGION.x1 - REGION.x0));
};

describe('weather', () => {
  it('is deterministic, and leaves what lies outside its region alone', () => {
    expect(worn(ALL).data).toEqual(worn(ALL).data);
    expect(worn(ALL).data).not.toEqual(worn(ALL, 6).data);
    const r = worn(ALL);
    for (let y = 0; y < r.height; y++) {
      for (let x = 0; x < r.width; x++) {
        if (x >= REGION.x0 && x < REGION.x1 && y >= REGION.y0 && y < REGION.y1) continue;
        const i = (y * r.width + x) * 4;
        expect([...r.data.subarray(i, i + 4)]).toEqual([GREY, GREY, GREY, RELIEF_FLAT]);
      }
    }
  });

  it('paints nothing it is not asked for, and stays quiet when it is', () => {
    expect(worn({}).data).toEqual(wall().data);
    for (const channel of [0, 1, 2]) expect(Math.abs(change(worn(ALL), channel, REGION.y0, REGION.y1))).toBeLessThan(45);
  });

  it('gathers grime, moss and rust towards the foot, moss greener and rust redder', () => {
    const [top, foot] = [[8, 20], [48, 56]] as const;
    const grime = worn({ grime: 0.4, grimeReach: 0.5 });
    expect(change(grime, 0, ...foot)).toBeLessThan(change(grime, 0, ...top) - 10);
    const moss = worn({ moss: 0.6, grimeReach: 0.5 });
    expect(change(moss, 1, ...foot)).toBeGreaterThan(change(moss, 2, ...foot) + 5);
    const rust = worn({ rustFoot: 0.5, grimeReach: 0.5 });
    expect(change(rust, 0, ...foot)).toBeGreaterThan(change(rust, 2, ...foot) + 10);
  });

  it('cuts cracks into the relief only where the raster carries one', () => {
    const lowest = (r: Raster): number => r.data.reduce((low, v, i) => (i % 4 === 3 ? Math.min(low, v) : low), 255);
    expect(lowest(worn({ cracks: 3 }))).toBeLessThan(RELIEF_FLAT - 15);
    expect(lowest(worn({ cracks: 3 }, 5, { ...REGION, relief: false }))).toBe(RELIEF_FLAT);
  });
});
