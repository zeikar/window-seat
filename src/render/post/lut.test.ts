import { DataUtils, HalfFloatType, LinearFilter } from 'three';
import { describe, expect, it } from 'vitest';
import { GRADE_LUT_LAYERS_PER_FRAME, GRADE_LUT_SIZE } from '../../config';
import { GOLDEN_HOUR, SUMMER_DAY } from '../../palette';
import { createGradeUniforms, gradeColor, IDENTITY_GRADE, writeGrade } from './grade';
import { bakeGradeLut, GradeLut, halfFloat, sampleGradeLut } from './lut';
import type { Rgb } from './toneMapping';

const N = GRADE_LUT_SIZE;
const baked = (grade = GOLDEN_HOUR as typeof IDENTITY_GRADE): Uint16Array => {
  const data = new Uint16Array(N ** 3 * 4);
  bakeGradeLut(createGradeUniforms(grade), N, data);
  return data;
};
const rgb = (): Rgb => ({ r: 0, g: 0, b: 0 });

/** Every colour on a grid that falls between the LUT's texels. */
function forColours(visit: (c: Rgb) => void): void {
  const steps = 17;
  for (let r = 0; r <= steps; r++) for (let g = 0; g <= steps; g++) for (let b = 0; b <= steps; b++) visit({ r: r / steps, g: g / steps, b: b / steps });
}

describe('the grading LUT', () => {
  it('writes half floats as three does', () => {
    const float = new Float32Array(1);
    const bits = new Int32Array(float.buffer);
    for (const sign of [1, -1]) {
      for (let v = 1e-9; v < 65504; v *= 1.0137) {
        float[0] = sign * v;
        expect(halfFloat(bits[0]!), String(float[0])).toBe(DataUtils.toHalfFloat(float[0]!));
      }
    }
    for (const v of [0, -0, 1, 0.5, 65504, 1e9]) {
      float[0] = v;
      expect(halfFloat(bits[0]!), String(v)).toBe(v > 65504 ? DataUtils.toHalfFloat(65504) : DataUtils.toHalfFloat(v));
    }
  });

  it('is an identity, within 1/255, for a grade that changes nothing', () => {
    const data = baked(IDENTITY_GRADE);
    let worst = 0;
    for (let b = 0; b < N; b++) {
      for (let g = 0; g < N; g++) {
        for (let r = 0; r < N; r++) {
          const i = (r + N * (g + N * b)) * 4;
          [r, g, b].forEach((x, c) => (worst = Math.max(worst, Math.abs(DataUtils.fromHalfFloat(data[i + c]!) - x / (N - 1)))));
        }
      }
    }
    const out = rgb();
    forColours((c) => {
      sampleGradeLut(data, N, c, out);
      worst = Math.max(worst, Math.abs(out.r - c.r), Math.abs(out.g - c.g), Math.abs(out.b - c.b));
    });
    expect(worst).toBeLessThan(1 / 255);
  });

  it('is the formula to within half of an 8-bit step between its texels, so both paths show one grade', () => {
    const grade = createGradeUniforms(GOLDEN_HOUR);
    const data = baked();
    const out = rgb();
    const exact = rgb();
    let worst = 0;
    forColours((c) => {
      sampleGradeLut(data, N, c, out);
      gradeColor(grade, c, exact);
      worst = Math.max(worst, Math.abs(out.r - exact.r), Math.abs(out.g - exact.g), Math.abs(out.b - exact.b));
    });
    expect(worst).toBeLessThan(0.5 / 255);
  });

  it('is baked once when made, and again, in place, only for another grade', () => {
    const grade = createGradeUniforms(GOLDEN_HOUR);
    const lut = new GradeLut(grade);
    expect(lut.bakes).toBe(1);
    const { data } = lut.texture.image as { data: Uint16Array };
    expect(data).toEqual(baked());
    const version = lut.texture.version;
    writeGrade(grade, IDENTITY_GRADE);
    lut.bake(grade);
    expect(lut.bakes).toBe(2);
    expect((lut.texture.image as { data: Uint16Array }).data).toBe(data);
    expect(data).toEqual(baked(IDENTITY_GRADE));
    expect(lut.texture.version).toBeGreaterThan(version);
  });

  it('is baked for another hour a few layers a frame, the texture left alone till the whole of it is done, and not at all for the same grade', () => {
    const grade = createGradeUniforms(GOLDEN_HOUR);
    const lut = new GradeLut(grade);
    const { version } = lut.texture;
    lut.renew(grade);
    expect(lut.busy).toBe(false);
    writeGrade(grade, SUMMER_DAY);
    lut.renew(grade);
    let frames = 0;
    for (; lut.busy; frames++) {
      expect([lut.texture.version, lut.bakes]).toEqual([version, 1]);
      lut.step();
    }
    expect(frames).toBe(N / GRADE_LUT_LAYERS_PER_FRAME);
    expect([lut.texture.version, lut.bakes]).toEqual([version + 1, 2]);
    expect((lut.texture.image as { data: Uint16Array }).data).toEqual(baked(SUMMER_DAY));
  });

  it('is filtered half floats, so it adds no steps of its own to a smooth sky', () => {
    const { texture } = new GradeLut(createGradeUniforms());
    expect(texture.type).toBe(HalfFloatType);
    expect([texture.minFilter, texture.magFilter]).toEqual([LinearFilter, LinearFilter]);
    expect(texture.generateMipmaps).toBe(false);
    expect([texture.image.width, texture.image.height, texture.image.depth]).toEqual([N, N, N]);
  });
});
