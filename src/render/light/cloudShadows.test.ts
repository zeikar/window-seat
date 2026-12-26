import { describe, expect, it } from 'vitest';
import { CLOUD_SHADOW } from '../../config';
import { DUSK, GOLDEN_HOUR, NIGHT, RAINY_DAY, RAINY_DUSK, RAINY_GOLDEN, RAINY_NIGHT, SUMMER_DAY } from '../../palette';
import { CLOUD_SHADOW_GLSL } from './cloudShadows';

/** The shader's own function, run here: its GLSL is plain arithmetic, but for the types. */
function cloudLight(at: number, deep: number, x: number, out: number): number {
  const body = CLOUD_SHADOW_GLSL.slice(CLOUD_SHADOW_GLSL.indexOf('{') + 1, CLOUD_SHADOW_GLSL.lastIndexOf('}')).replaceAll('float ', 'const ');
  const smoothstep = (a: number, b: number, v: number): number => {
    const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
    return t * t * (3 - 2 * t);
  };
  const run = new Function('uCloudAt', 'world', 'sin', 'smoothstep', body) as (...args: unknown[]) => number;
  return run({ x: at, y: deep }, { x, y: -out }, Math.sin, smoothstep);
}

describe("the clouds' shadows", () => {
  it('lie on some of the land at any distance out, and leave most of it in the sun', () => {
    for (const out of [40, 60, 90, 150, 400, 900]) {
      let shade = 0;
      for (let x = 0; x < CLOUD_SHADOW.wrapM; x += 8) shade += 1 - cloudLight(0, 1, x, out);
      const share = shade / (CLOUD_SHADOW.wrapM / 8);
      expect(share).toBeGreaterThan(0.1);
      expect(share).toBeLessThan(0.3);
    }
  });

  it('close without a seam where the line comes round', () => {
    for (let x = 0; x < 600; x += 20) for (const out of [50, 120, 700]) expect(cloudLight(CLOUD_SHADOW.wrapM, 1, x, out)).toBeCloseTo(cloudLight(0, 1, x, out), 1);
  });

  it('stay off the train and the ground beside it, where the sun lies in the carriage', () => {
    for (let x = 0; x < CLOUD_SHADOW.wrapM; x += 8) for (const out of [-5, 0, 6, CLOUD_SHADOW.outFromM[0]]) expect(cloudLight(0, 1, x, out)).toBe(1);
  });

  it('fall only while a sun does', () => {
    for (const sunny of [SUMMER_DAY, GOLDEN_HOUR]) expect(sunny.cloudShadow).toBeGreaterThan(0);
    for (const sunless of [DUSK, NIGHT, RAINY_DAY, RAINY_GOLDEN, RAINY_DUSK, RAINY_NIGHT]) expect(sunless.cloudShadow).toBe(0);
  });
});
