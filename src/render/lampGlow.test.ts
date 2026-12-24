import { describe, expect, it } from 'vitest';
import { GOLDEN_HOUR } from '../palette';
import { createGlowDisc, createGlowMaterial, HALO_BLENDING } from './lampGlow';
import { createLook } from './toon';

const material = createGlowMaterial(createLook(GOLDEN_HOUR), 0, HALO_BLENDING);

describe('the lamps’ glow (#139)', () => {
  it('lays the train’s light out over its slot’s own ground alone: a square, its ends held inside the ground', () => {
    // The disc's rim, drawn out by 2.1 and held at 1, is a square's: its corners and the middles of its sides.
    const uv = createGlowDisc().getAttribute('uv');
    for (let i = 1; i < uv.count; i++) {
      const q = [uv.getX(i), uv.getY(i)].map((c) => Math.min(Math.max((c * 2 - 1) * 2.1, -1), 1));
      expect(Math.max(...q.map(Math.abs))).toBeCloseTo(1, 6);
      expect(q.every((c) => Math.abs(c) < 1e-5 || Math.abs(c) > 1 - 1e-5), `${q}`).toBe(true);
    }
    expect(material.vertexShader).toContain('q = clamp(q * 2.1, -1.0, 1.0);');
    expect(material.vertexShader).toContain('clamp(eye.x + q.x * size.x, instanceMatrix[1].x, instanceMatrix[1].y)');
  });

  it('shows a light on Low’s canvas without a power a channel, within three steps of 255 of what the powers gave', () => {
    const shader = material.fragmentShader;
    expect(shader).toContain('sqrt(1.0 + light) * (1.0 - 0.0455 * light / (1.0 + 0.5 * light)) - 1.0');
    expect(shader).toContain('light * light * light / (light * light + 0.0035)');
    expect(shader).not.toContain('pow(');
    const srgb = (x: number): number => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
    const shown = (x: number): number => (x * x * x) / (x * x + 0.0035);
    for (let x = 0; x <= 1; x += 0.002) expect(255 * Math.abs(shown(x) - srgb(x ** 2.2)), `${x}`).toBeLessThan(3.1);
    const brought = (x: number): number => Math.sqrt(1 + x) * (1 - (0.0455 * x) / (1 + 0.5 * x)) - 1;
    for (let x = 0; x <= 2; x += 0.01) expect(255 * Math.abs(brought(x) - ((1 + x) ** (1 / 2.2) - 1)), `${x}`).toBeLessThan(2);
  });
});
