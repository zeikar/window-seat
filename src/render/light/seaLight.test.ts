import { Vector2 } from 'three';
import { describe, expect, it } from 'vitest';
import { SEA_LIGHT } from '../../config';
import { DUSK, GOLDEN_HOUR, NIGHT, RAINY_DAY, RAINY_DUSK, RAINY_GOLDEN, RAINY_NIGHT, SUMMER_DAY } from '../../palette';
import { segmentStretches, stretchCore } from '../../world/biomes';
import { POSTERS, STRAPS, WINDOW } from '../Carriage';
import { SEA_LIGHT_GLSL, SEA_LIGHT_ROUND_S, SeaLight, seaLightAt } from './seaLight';

const smoothstep = (a: number, b: number, v: number): number => {
  const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** The shader's own function, run here: its GLSL is plain arithmetic, but for the types. */
const run = new Function('x', 'y', 'z', 'at', 'sin', 'abs', 'mix', 'smoothstep', SEA_LIGHT_GLSL.slice(SEA_LIGHT_GLSL.indexOf('{') + 1, SEA_LIGHT_GLSL.lastIndexOf('}')).replaceAll('float ', 'let ')) as (...args: unknown[]) => number;
/** The light `seconds` into its round, at full strength. */
const seaLight = (x: number, y: number, z: number, seconds = 0): number => run(x, y, z, new Vector2(1, seconds / SEA_LIGHT_ROUND_S), Math.sin, Math.abs, mix, smoothstep);

/** Over the window; on a poster's words; on the wall beside the window. */
const OVER = [2.12, -1.4] as const;
const PAPER = [POSTERS.rowBottom + 0.12, -1.39] as const;
const BESIDE = [1.5, -1.4] as const;
const RAIL = [STRAPS.railHeight, -1.4 + STRAPS.railOut] as const;

const middle = ((): number => {
  for (let k = 0; ; k++) for (const s of segmentStretches(7, k)) if (s.biome === 'coast') return (stretchCore(s).start + stretchCore(s).end) / 2;
})();

describe('the sun off the water in the carriage (#301)', () => {
  it('lies in streaks over the wall above the window and the rail: some of it bright, more of it bare, with soft edges', () => {
    for (const [y, z] of [OVER, RAIL]) {
      let [bright, bare, all, step] = [0, 0, 0, 0];
      for (let t = 0; t < 60; t += 7) {
        for (let x = -3; x < 3; x += 0.005) {
          const l = seaLight(x, y, z, t);
          if (l > 0.5) bright++;
          else if (l < 0.1) bare++;
          all++;
          step = Math.max(step, Math.abs(seaLight(x + 0.005, y, z, t) - l));
        }
      }
      expect(bright / all).toBeGreaterThan(0.06);
      expect(bright / all).toBeLessThan(0.4);
      expect(bare / all).toBeGreaterThan(0.3);
      expect(step).toBeLessThan(0.35);
    }
  });

  it('is faint on the advertisements and beside the window, and none falls on the seats', () => {
    const most = ([y, z]: readonly [number, number]): number => Math.max(...Array.from({ length: 4000 }, (_, i) => seaLight(-3 + i * 0.0015, y, z, i % 97)));
    const over = most(OVER);
    expect(most(PAPER)).toBeLessThan(0.45 * over);
    expect(most(BESIDE)).toBeLessThan(0.25 * over);
    expect(most([0.9, -1.2])).toBe(0);
    expect(SEA_LIGHT.fromY[2]).toBeGreaterThanOrEqual(WINDOW.top);
  });

  it('wavers slowly: nowhere more than three changes a second, and never a jump from one frame to the next', () => {
    let quickest = 0;
    let jump = 0;
    for (const [y, z] of [OVER, RAIL, PAPER, BESIDE]) {
      for (let x = -3; x < 3; x += 0.37) {
        let [turns, up, last] = [0, 0, seaLight(x, y, z, 0)];
        const at: number[] = [];
        for (let t = 1 / 60; t < 40; t += 1 / 60) {
          const l = seaLight(x, y, z, t);
          jump = Math.max(jump, Math.abs(l - last));
          const way = Math.sign(l - last);
          if (way !== 0 && way !== up) {
            if (up !== 0) at.push(t);
            up = way;
            turns++;
          }
          last = l;
        }
        // Lighter and darker again are two turns.
        for (const from of at) quickest = Math.max(quickest, at.filter((t) => t >= from && t < from + 1).length / 2);
        expect(turns).toBeGreaterThan(0);
      }
    }
    expect(quickest).toBeLessThanOrEqual(3);
    expect(jump).toBeLessThan(0.07);
  });

  it('comes round without a jump', () => {
    for (let x = -3; x < 3; x += 0.13) expect(seaLight(x, ...OVER, SEA_LIGHT_ROUND_S)).toBeCloseTo(seaLight(x, ...OVER, 0), 6);
  });

  it('shines by the sea alone, by day and at the golden hour, coming and going with the coast without a step', () => {
    for (const { cloudShadow } of [SUMMER_DAY, GOLDEN_HOUR]) {
      expect(seaLightAt(7, middle, cloudShadow)).toBe(1);
      let last = seaLightAt(7, middle, cloudShadow);
      let none = 0;
      for (let d = middle; d < middle + 6000; d += 1) {
        const l = seaLightAt(7, d, cloudShadow);
        expect(Math.abs(l - last)).toBeLessThan(0.03);
        if (l === 0) none++;
        last = l;
      }
      expect(none).toBeGreaterThan(1000);
    }
    for (const { cloudShadow } of [DUSK, NIGHT, RAINY_DAY, RAINY_GOLDEN, RAINY_DUSK, RAINY_NIGHT]) expect(seaLightAt(7, middle, cloudShadow)).toBe(0);
  });

  it('moves with the time and not with the train, and lies still under reduced motion', () => {
    const at = new Vector2();
    const light = new SeaLight(7, at);
    light.update(middle, 0, 1);
    expect(at.toArray()).toEqual([1, 0]);
    light.update(middle + 50, 2, 1);
    const [, round] = at.toArray();
    expect(round).toBeCloseTo(2 / SEA_LIGHT_ROUND_S, 9);
    light.update(middle, 0, 1);
    expect(at.y).toBe(round);
    light.still = true;
    for (let i = 0; i < 100; i++) light.update(middle + i, 0.1, 1);
    expect(at.toArray()).toEqual([1, round]);
  });
});
