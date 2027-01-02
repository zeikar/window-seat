import { describe, expect, it } from 'vitest';
import { GOLDEN_HOUR } from '../palette';
import { createGlowSquare, createGlowMaterial, HALO_BLENDING } from './lampGlow';
import { createLook } from './toon';

const material = createGlowMaterial(createLook(GOLDEN_HOUR), 0, HALO_BLENDING);

describe('the lamps’ glow (#139)', () => {
  it('draws a light on a square of two triangles, which its round fall ends inside', () => {
    const square = createGlowSquare();
    expect(square.index!.count).toBe(6);
    const uv = square.getAttribute('uv');
    expect(new Set(Array.from({ length: uv.count }, (_, i) => `${uv.getX(i)} ${uv.getY(i)}`))).toEqual(new Set(['0 0', '0 1', '1 0', '1 1']));
    // Nothing at the middle of a side, a whole half width out.
    expect(material.fragmentShader).toContain('float e = max(1.0 - rr * 1.08, 0.0);');
    expect(material.fragmentShader).toContain('if (level <= 0.0) discard;');
  });

  it('lays the train’s light out over its slot’s own ground alone', () => {
    expect(material.vertexShader).toContain('clamp(eye.x + q.x * size.x, instanceMatrix[1].x, instanceMatrix[1].y)');
  });

  it('lays less of a lamp’s pool on snow, and by the look’s own word for it, so that no other season has less (#368)', () => {
    const look = createLook(GOLDEN_HOUR);
    expect(createGlowMaterial(look, 0, HALO_BLENDING).uniforms.uSnow).toBe((look.uniforms as Record<string, unknown>).uSnow);
    expect(material.vertexShader).toContain('if (uSnow > 0.0 && (shape < 1.5 || (shape > 4.5 && shape < 5.5))) power *=');
    // And turns a warm one gold there, where the snow's own blue would have it rose (#369).
    expect(material.vertexShader).toMatch(/if \(uSnow > 0\.0 && \(shape < 1\.5 \|\| \(shape > 4\.5 && shape < 5\.5\)\)\) \{[^}]*vLight\.gb \*= vec2\(/);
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
