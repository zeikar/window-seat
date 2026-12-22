import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgXToneMapping, Color, CustomToneMapping, LinearToneMapping, NeutralToneMapping, ShaderChunk } from 'three';
import { describe, expect, it } from 'vitest';
import { SUN_DISC_RADIANCE, TONE_MAPPING } from '../../config';
import { ALBEDO, CARRIAGE, CROSSING, GOLDEN_HOUR, INTERIOR_LIGHT, TUNNEL, WATERSIDE, type Palette } from '../../palette';
import {
  linearToneMap,
  NEUTRAL_COMPRESSION_START,
  NEUTRAL_TOE_OFFSET,
  neutralToneMap,
  threeToneMapping,
  TONE_MAPPINGS,
  toneMappingParam,
  SOFT_COMPRESSION_START,
  SOFT_TONE_MAPPING_GLSL,
  softToneMap,
  type Rgb,
} from './toneMapping';

/** Every sRGB colour the palette paints with: the palette entry's and the surface tables'. */
function paletteColours(): number[] {
  const palette = GOLDEN_HOUR as unknown as Record<keyof Palette, unknown>;
  const fromPalette = Object.entries(palette)
    .filter(([key, value]) => typeof value === 'number' && !/Deg$|exposure/.test(key))
    .map(([, value]) => value as number);
  return [
    ...fromPalette,
    ...Object.values(ALBEDO).flat(),
    ...Object.values(WATERSIDE),
    ...Object.values(CARRIAGE),
    ...Object.values(INTERIOR_LIGHT),
    ...Object.values(TUNNEL),
  ];
}

const linear = (hex: number): Rgb => {
  const c = new Color(hex);
  return { r: c.r, g: c.g, b: c.b };
};

describe('tone mapping', () => {
  it('offers linear, soft, Neutral and AgX, mapped to three.js operators', () => {
    expect(TONE_MAPPINGS).toEqual(['linear', 'soft', 'neutral', 'agx']);
    expect(threeToneMapping('linear')).toBe(LinearToneMapping);
    expect(threeToneMapping('soft')).toBe(CustomToneMapping);
    expect(threeToneMapping('neutral')).toBe(NeutralToneMapping);
    expect(threeToneMapping('agx')).toBe(AgXToneMapping);
    expect(TONE_MAPPINGS).toContain(TONE_MAPPING);
  });

  it('reads ?tonemap= only for an operator it offers', () => {
    expect(toneMappingParam('?seed=7&tonemap=agx')).toBe('agx');
    expect(toneMappingParam('?tonemap=neutral')).toBe('neutral');
    expect(toneMappingParam('?tonemap=linear')).toBe('linear');
    expect(toneMappingParam('?tonemap=aces')).toBeNull();
    expect(toneMappingParam('')).toBeNull();
  });

  it('at exposure 1, linear leaves every palette colour exactly as painted; the default is soft (#59)', () => {
    expect(GOLDEN_HOUR.exposure).toBe(1);
    expect(TONE_MAPPING).toBe('soft');
    const out: Rgb = { r: 0, g: 0, b: 0 };
    const colours = paletteColours();
    expect(colours.length).toBeGreaterThan(60);
    for (const hex of colours) {
      const c = linear(hex);
      linearToneMap(c, GOLDEN_HOUR.exposure, out);
      expect(out, hex.toString(16)).toEqual(c);
    }
  });

  it('at exposure 1, Neutral leaves LDR colours below its compression start unchanged but for its toe: one offset off every channel', () => {
    const out: Rgb = { r: 0, g: 0, b: 0 };
    let below = 0;
    for (const hex of paletteColours()) {
      const c = linear(hex);
      const min = Math.min(c.r, c.g, c.b);
      const offset = min < 0.08 ? min - 6.25 * min * min : NEUTRAL_TOE_OFFSET;
      if (Math.max(c.r, c.g, c.b) - offset >= NEUTRAL_COMPRESSION_START) continue;
      below++;
      neutralToneMap(c, 1, out);
      // The same shift on every channel (so no hue shift), never more than the toe's 0.04.
      expect(c.r - out.r, hex.toString(16)).toBeCloseTo(offset, 12);
      expect(c.g - out.g, hex.toString(16)).toBeCloseTo(offset, 12);
      expect(c.b - out.b, hex.toString(16)).toBeCloseTo(offset, 12);
      expect(offset).toBeLessThanOrEqual(NEUTRAL_TOE_OFFSET);
    }
    expect(below).toBeGreaterThan(40);
    // Black stays black, and highlights compress towards white without passing it.
    expect(neutralToneMap({ r: 0, g: 0, b: 0 }, 1, out)).toEqual({ r: 0, g: 0, b: 0 });
    neutralToneMap({ r: 8, g: 4, b: 2 }, 1, out);
    expect(Math.max(out.r, out.g, out.b)).toBeLessThan(1);
    expect(out.r).toBeGreaterThan(out.b);
  });

  it('soft leaves every colour under its start exactly as painted, and compresses the rest as Neutral does', () => {
    const out: Rgb = { r: 0, g: 0, b: 0 };
    let below = 0;
    for (const hex of paletteColours()) {
      const c = linear(hex);
      if (Math.max(c.r, c.g, c.b) >= SOFT_COMPRESSION_START) continue;
      below++;
      expect(softToneMap(c, 1, out), hex.toString(16)).toEqual(c);
    }
    expect(below).toBeGreaterThan(40);
    // Brighter light is never shown darker, and never as more than white.
    let last = 0;
    for (let level = 0.5; level < 40; level *= 1.05) {
      softToneMap({ r: level, g: level * 0.7, b: level * 0.5 }, 1, out);
      expect(out.r).toBeGreaterThan(last);
      expect(out.r).toBeLessThan(1);
      // The hue stays: red over green over blue.
      expect(out.r).toBeGreaterThan(out.g);
      expect(out.g).toBeGreaterThan(out.b);
      last = out.r;
    }
    expect(SOFT_TONE_MAPPING_GLSL).toContain('if (peak < 0.8000) return color;');
  });

  it('soft shows the sun’s disc white, and a lit lamp several times over white in its own red', () => {
    const out: Rgb = { r: 0, g: 0, b: 0 };
    const disc = linear(GOLDEN_HOUR.sunDisc);
    softToneMap({ r: disc.r * SUN_DISC_RADIANCE, g: disc.g * SUN_DISC_RADIANCE, b: disc.b * SUN_DISC_RADIANCE }, 1, out);
    expect(Math.min(out.r, out.g, out.b)).toBeGreaterThan(0.95);
    const lamp = linear(CROSSING.lampLit);
    softToneMap({ r: lamp.r * 4, g: lamp.g * 4, b: lamp.b * 4 }, 1, out);
    expect(out.r).toBeGreaterThan(0.95);
    expect(Math.max(out.g, out.b)).toBeLessThan(0.15);
  });

  it('mirrors three.js’s NeutralToneMapping chunk', () => {
    const chunk = ShaderChunk.tonemapping_pars_fragment.replace(/\s+/g, ' ');
    expect(chunk).toContain('const float StartCompression = 0.8 - 0.04;');
    expect(chunk).toContain('const float Desaturation = 0.15;');
    expect(chunk).toContain('float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;');
    expect(NEUTRAL_COMPRESSION_START).toBeCloseTo(0.76, 12);
  });
});

describe('every material', () => {
  const SRC = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return files(path);
      return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
    });
  // The final pass applies its operator itself, and draws only to the screen.
  const EXEMPT = ['render/post/FinalPass.ts'];

  it('tone maps right before it encodes its output, so the direct path is tone mapped too', () => {
    let encoders = 0;
    for (const path of files(SRC)) {
      const name = relative(SRC, path).replaceAll('\\', '/');
      if (EXEMPT.includes(name)) continue;
      const lines = readFileSync(path, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!line.includes('#include <colorspace_fragment>')) return;
        encoders++;
        expect(lines[i - 1]?.trim(), `${name}:${i + 1}`).toBe('#include <tonemapping_fragment>');
      });
    }
    // Toon and outline, sky dome and clouds, ground and ridges, water, both glasses, and the
    // tunnel's wall, lamp, glow and hill.
    expect(encoders).toBeGreaterThanOrEqual(13);
  });
});
