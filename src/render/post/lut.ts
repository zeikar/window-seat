import { ClampToEdgeWrapping, Data3DTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from 'three';
import { GRADE_LUT_SIZE } from '../../config';
import { type GradeUniforms, gradeUnclamped } from './grade';
import type { Rgb } from './toneMapping';

// The grading LUT (#59; PLAN §6, "Post chain"): the grade's formula (post/grade.ts) baked into a
// small 3D texture that the final pass reads once a pixel. It takes the tone-mapped colour,
// sRGB-encoded, to the graded one, encoded too, so its steps are even to the eye. Half floats, not
// bytes: between two texels the texture filters to more than 8 bits, and the final pass dithers
// after it, so a smooth sky stays smooth.

const scratch: Rgb = { r: 0, g: 0, b: 0 };

/** Bake the grade into `data`: RGBA half floats, red fastest, then green, then blue. In place, no allocation. */
export function bakeGradeLut(grade: GradeUniforms, size: number, data: Uint16Array): void {
  const last = size - 1;
  const one = DataUtils.toHalfFloat(1);
  let i = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        scratch.r = r / last;
        scratch.g = g / last;
        scratch.b = b / last;
        gradeUnclamped(grade, scratch, scratch);
        data[i++] = DataUtils.toHalfFloat(scratch.r);
        data[i++] = DataUtils.toHalfFloat(scratch.g);
        data[i++] = DataUtils.toHalfFloat(scratch.b);
        data[i++] = one;
      }
    }
  }
}

/** A baked LUT read as the GPU reads it (trilinear between its texels) and the canvas shows it (clamped), for tests. Writes into and returns `out`. */
export function sampleGradeLut(data: Uint16Array, size: number, color: Readonly<Rgb>, out: Rgb): Rgb {
  const last = size - 1;
  const at = [color.r, color.g, color.b].map((c) => Math.min(Math.max(c, 0), 1) * last);
  const base = at.map((x) => Math.min(Math.floor(x), last - 1));
  const sum = [0, 0, 0];
  for (let corner = 0; corner < 8; corner++) {
    let weight = 1;
    let index = 0;
    for (let axis = 2; axis >= 0; axis--) {
      const up = (corner >> axis) & 1;
      const f = at[axis]! - base[axis]!;
      weight *= up ? f : 1 - f;
      index = index * size + base[axis]! + up;
    }
    for (let c = 0; c < 3; c++) sum[c]! += weight * DataUtils.fromHalfFloat(data[index * 4 + c]!);
  }
  [out.r, out.g, out.b] = sum.map((x) => Math.min(Math.max(x, 0), 1)) as [number, number, number];
  return out;
}

/** The LUT's texture, baked once when made (the first preset that draws through the final pass), and again only for another grade. */
export class GradeLut {
  readonly texture: Data3DTexture;
  /** How many times it has been baked. */
  bakes = 0;
  /** How long the last bake took (ms of CPU on the main thread). */
  bakeMs = 0;
  private readonly data = new Uint16Array(GRADE_LUT_SIZE ** 3 * 4);

  constructor(grade: GradeUniforms) {
    this.texture = new Data3DTexture(this.data, GRADE_LUT_SIZE, GRADE_LUT_SIZE, GRADE_LUT_SIZE);
    this.texture.name = 'grade-lut';
    this.texture.format = RGBAFormat;
    this.texture.type = HalfFloatType;
    this.texture.minFilter = LinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.wrapS = ClampToEdgeWrapping;
    this.texture.wrapT = ClampToEdgeWrapping;
    this.texture.wrapR = ClampToEdgeWrapping;
    this.bake(grade);
  }

  /** Bake a grade into the same texture, in place: at a palette change, never in the frame. */
  bake(grade: GradeUniforms): void {
    const start = performance.now();
    bakeGradeLut(grade, GRADE_LUT_SIZE, this.data);
    this.texture.needsUpdate = true;
    this.bakes++;
    this.bakeMs = performance.now() - start;
  }
}
