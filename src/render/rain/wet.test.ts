import { describe, expect, it } from 'vitest';
import { RAIN } from '../../config';
import { WET_GLSL } from './wet';

describe('the puddles (#190, #304)', () => {
  const smoothstep = (a: number, b: number, x: number): number => {
    const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
    return t * t * (3 - 2 * t);
  };
  const glsl = WET_GLSL.slice(WET_GLSL.indexOf('float puddles('), WET_GLSL.indexOf('// Long and broken'));
  const body = glsl.slice(glsl.indexOf('{') + 1, glsl.lastIndexOf('}')).replace(/vec2 q = p \* ([\d.]+);/, 'const q = { x: p.x * $1, y: p.y * $1 };').replace('float n', 'const n');
  const run = new Function('p', 'wet', 'sin', 'smoothstep', body) as (p: { x: number; y: number }, wet: number, sin: typeof Math.sin, s: typeof smoothstep) => number;
  const at = (x: number, y: number, wet = 1): number => run({ x, y }, wet, Math.sin, smoothstep);
  const places = Array.from({ length: 900 }, (_, i) => [(i % 30) * 0.9, 3 + Math.floor(i / 30) * 0.7] as const);

  it('stay where they lie when the place along the line comes round', () => {
    for (const [x, y] of places) expect(at(x + RAIN.rings.wrapM, y)).toBeCloseTo(at(x, y), 3);
  });

  it('lie here and there on wet ground, and shrink as it dries', () => {
    const share = (wet: number): number => places.reduce((sum, [x, y]) => sum + at(x, y, wet), 0) / places.length;
    expect(share(1)).toBeGreaterThan(0.2);
    expect(share(1)).toBeLessThan(0.55);
    expect(share(0.7)).toBeLessThan(share(1));
    expect(share(0)).toBe(0);
  });
});
