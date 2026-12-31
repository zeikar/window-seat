import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DAY_RAMP_SOFT, RAMP_TEXTURE_WIDTH } from '../config';
import { GOLDEN_HOUR, SUMMER_DAY, type Palette } from '../palette';
import { applyPalette, buildRampData, createLook, LAND_RAMP_GLSL, rampLevel, sunDirection } from './toon';

// The shared look: the ramp texture (the ground, the sky and the water read it), the sun's
// direction, and the palette written into the uniforms. The surface material is surface.test.ts.

/** Runs of equal texel values across a ramp (one per band). */
function bands(data: Uint8Array): number[] {
  const runs: number[] = [];
  for (let i = 0; i < data.length; i += 4) {
    const v = data[i] ?? -1;
    if (runs[runs.length - 1] !== v) runs.push(v);
  }
  return runs;
}

describe('toon ramp', () => {
  it('has exactly 3 bands, rising from shadow to lit', () => {
    const data = buildRampData(GOLDEN_HOUR.ramp, RAMP_TEXTURE_WIDTH);
    expect(data).toHaveLength(RAMP_TEXTURE_WIDTH * 4);
    const runs = bands(data);
    expect(runs).toHaveLength(3);
    expect(runs[0]).toBe(0);
    expect(runs[2]).toBe(255);
    expect(runs[0]!).toBeLessThan(runs[1]!);
    expect(runs[1]!).toBeLessThan(runs[2]!);
  });

  it('blends its bands between two hours, without moving their middles or lifting the shade', () => {
    const { ramp } = GOLDEN_HOUR;
    let last = 0;
    for (let i = 0; i <= 1000; i++) {
      const level = rampLevel(ramp, i / 1000, DAY_RAMP_SOFT.width);
      expect(level - last).toBeGreaterThanOrEqual(0);
      expect(level - last).toBeLessThan(0.011);
      last = level;
    }
    expect(last).toBe(1);
    for (const hour of [GOLDEN_HOUR, SUMMER_DAY]) {
      expect(rampLevel(hour.ramp, 0, DAY_RAMP_SOFT.width)).toBe(0);
      expect(rampLevel(hour.ramp, hour.ramp[2].from, DAY_RAMP_SOFT.width)).toBeCloseTo((hour.ramp[1].level + 1) / 2, 9);
      // An hour one stays in keeps its crisp bands.
      expect(hour.rampSoft).toBe(0);
    }
  });

  it('is the texture every material samples, built at the configured width', () => {
    const look = createLook(GOLDEN_HOUR);
    expect(look.ramp.image.width).toBe(RAMP_TEXTURE_WIDTH);
    expect(bands(look.ramp.image.data as Uint8Array)).toHaveLength(3);
    expect(look.uniforms.uRamp.value).toBe(look.ramp);
  });

  it('is worked out on Low’s land from the same edges and levels, never a step of 255 off (#327)', () => {
    const smooth = (a: number, b: number, x: number): number => {
      const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
      return t * t * (3 - 2 * t);
    };
    for (const hour of [GOLDEN_HOUR, SUMMER_DAY]) {
      const { uRampEdges, uRampLevels, uRampSoft } = createLook(hour).uniforms;
      const { x: mid, y: lit } = uRampEdges.value;
      const { x: low, y: middle, z: high } = uRampLevels.value;
      const w = Math.max(uRampSoft.value, 0.001);
      for (let i = 0; i <= 1000; i++) {
        const x = i / 1000;
        if (Math.min(Math.abs(x - mid), Math.abs(x - lit)) < 2 * w) continue;
        const level = low + (middle - low) * smooth(mid - w, mid + w, x) + (high - middle) * smooth(lit - w, lit + w, x);
        expect(Math.abs(level - rampLevel(hour.ramp, x) * (1 - hour.cloudCover)), `${x}`).toBeLessThan(1 / 255);
      }
    }
    // Its three reads are Medium's and up's alone, whose pictures stay as they are.
    expect(LAND_RAMP_GLSL).toMatch(/#ifdef SURFACE_ENV_MAP[\s\S]*texture2D\(uRamp[\s\S]*#else(?:(?!texture)[\s\S])*#endif/);
  });

  it('maps N·L to the band it falls in', () => {
    const ramp = GOLDEN_HOUR.ramp;
    expect(rampLevel(ramp, 0)).toBe(ramp[0].level);
    expect(rampLevel(ramp, ramp[1].from)).toBe(ramp[1].level);
    expect(rampLevel(ramp, (ramp[1].from + ramp[2].from) / 2)).toBe(ramp[1].level);
    expect(rampLevel(ramp, 1)).toBe(ramp[2].level);
  });
});

describe('the shared look', () => {
  it('points the sun from the palette elevation and azimuth', () => {
    const dir = sunDirection(GOLDEN_HOUR, new Vector3());
    expect(dir.length()).toBeCloseTo(1, 6);
    expect(Math.asin(dir.y) * (180 / Math.PI)).toBeCloseTo(GOLDEN_HOUR.sunElevationDeg, 6);
    expect(Math.atan2(dir.x, -dir.z) * (180 / Math.PI)).toBeCloseTo(GOLDEN_HOUR.sunAzimuthDeg, 6);
  });

  it('writes the palette into the shared uniforms in place, the surface ramp, rim and specular too', () => {
    const look = createLook(GOLDEN_HOUR);
    const edges = look.uniforms.uRampEdges.value;
    const ramp = GOLDEN_HOUR.ramp;
    expect(edges.toArray()).toEqual([ramp[1].from, ramp[2].from]);
    expect(look.uniforms.uRampLevels.value.toArray()).toEqual(ramp.map((s) => s.level));
    expect(look.uniforms.uRimIntensity.value).toBe(GOLDEN_HOUR.rimIntensity);
    expect(look.uniforms.uSpecularIntensity.value).toBe(GOLDEN_HOUR.specularIntensity);
    const other: Palette = {
      ...GOLDEN_HOUR,
      ramp: [ramp[0], { from: 0.2, level: 0.4 }, ramp[2]],
      rimIntensity: 0.1,
      specularIntensity: 0.5,
    };
    applyPalette(look, other);
    expect(look.uniforms.uRampEdges.value).toBe(edges);
    expect(edges.x).toBe(0.2);
    expect(look.uniforms.uRampLevels.value.y).toBe(0.4);
    expect(look.uniforms.uRimIntensity.value).toBe(0.1);
    expect(look.uniforms.uSpecularIntensity.value).toBe(0.5);
    expect(look.palette).toBe(other);
  });
});
