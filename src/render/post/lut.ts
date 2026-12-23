import { ClampToEdgeWrapping, Data3DTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from 'three';
import { GRADE_LUT_LAYERS_PER_FRAME, GRADE_LUT_SIZE } from '../../config';
import { type GradeUniforms, gradeUnclamped } from './grade';
import type { Rgb } from './toneMapping';

// The grading LUT (#59; PLAN §6, "Post chain"): the grade's formula (post/grade.ts) baked into a
// small 3D texture that the final pass reads once a pixel. It takes the tone-mapped colour,
// sRGB-encoded, to the graded one, encoded too, so its steps are even to the eye. Half floats, not
// bytes: between two texels the texture filters to more than 8 bits, and the final pass dithers
// after it, so a smooth sky stays smooth.

const scratch: Rgb = { r: 0, g: 0, b: 0 };

const floats = new Float32Array(4);
const bits = new Int32Array(floats.buffer);
/** The leading one that a 32-bit float leaves out, over its 23 bits of mantissa. */
const HIDDEN_BIT = 1 << 23;

/**
 * The half float of a 32-bit float's bits, as three's DataUtils.toHalfFloat has it. That one is given
 * its number, which allocates one each time: a megabyte a bake, and a passing day bakes many.
 */
export function halfFloat(f: number): number {
  const sign = (f >> 16) & 0x8000;
  const exponent = ((f >> 23) & 0xff) - 127;
  const mantissa = f & (HIDDEN_BIT - 1);
  if (exponent < -24) return sign;
  if (exponent < -14) return sign | ((mantissa | HIDDEN_BIT) >> (-1 - exponent));
  return exponent > 15 ? sign | 0x7bff : sign | ((exponent + 15) << 10) | (mantissa >> 13);
}

/** Bake the grade into `data`: RGBA half floats, red fastest, then green, then blue; all of it, or the layers of blue from `first` to before `end`. In place, no allocation. */
export function bakeGradeLut(grade: GradeUniforms, size: number, data: Uint16Array, first = 0, end = size): void {
  const last = size - 1;
  let i = first * size * size * 4;
  for (let b = first; b < end; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        scratch.r = r / last;
        scratch.g = g / last;
        scratch.b = b / last;
        gradeUnclamped(grade, scratch, scratch);
        floats[0] = scratch.r;
        floats[1] = scratch.g;
        floats[2] = scratch.b;
        floats[3] = 1;
        for (let c = 0; c < 4; c++) data[i++] = halfFloat(bits[c]!);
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

/** What the formula reads of a grade: the curve's four numbers and the three tones' nine. */
const GRADE_NUMBERS = 13;

/**
 * The LUT's texture, baked once when made (the first preset that draws through the final pass), and
 * again only for another grade: at once ({@link bake}), or some layers a frame ({@link renew},
 * {@link step}), the texture keeping the old one until the new one is whole.
 */
export class GradeLut {
  readonly texture: Data3DTexture;
  /** How many times it has been baked. */
  bakes = 0;
  /** How long the last bake took (ms of CPU on the main thread). */
  bakeMs = 0;
  private readonly data = new Uint16Array(GRADE_LUT_SIZE ** 3 * 4);
  /** The grade it holds, or is being given. */
  private readonly made = new Float64Array(GRADE_NUMBERS);
  private readonly asked = new Float64Array(GRADE_NUMBERS);
  private grade: GradeUniforms;
  /** The next layer to bake, or -1 with none under way. */
  private layer = -1;

  constructor(grade: GradeUniforms) {
    this.grade = grade;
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

  /** Bake a grade into the same texture, in place, all of it now: never in the frame. */
  bake(grade: GradeUniforms): void {
    const start = performance.now();
    read(grade, this.made);
    bakeGradeLut(grade, GRADE_LUT_SIZE, this.data);
    this.done();
    this.bakeMs = performance.now() - start;
  }

  /** Whether the texture is still to be given the grade last asked for. */
  get busy(): boolean {
    return this.layer >= 0;
  }

  /**
   * Start to bake a grade, dropping one under way; nothing for the grade it holds. `grade` must hold
   * still until {@link busy} is over. The texture is uploaded only then, so till then it draws the old one.
   */
  renew(grade: GradeUniforms): void {
    read(grade, this.asked);
    let same = true;
    for (let i = 0; i < GRADE_NUMBERS; i++) same &&= this.asked[i] === this.made[i];
    if (same) return;
    this.made.set(this.asked);
    this.grade = grade;
    this.layer = 0;
  }

  /** The next layers of a bake under way, if any. Allocates nothing. */
  step(): void {
    if (this.layer < 0) return;
    const end = Math.min(this.layer + GRADE_LUT_LAYERS_PER_FRAME, GRADE_LUT_SIZE);
    bakeGradeLut(this.grade, GRADE_LUT_SIZE, this.data, this.layer, end);
    this.layer = end;
    if (end === GRADE_LUT_SIZE) this.done();
  }

  /** The rest of a bake under way, now. Never from the frame callback. */
  finish(): void {
    while (this.busy) this.step();
  }

  /** Hand the whole of it to the GPU at the next draw. */
  private done(): void {
    this.layer = -1;
    this.texture.needsUpdate = true;
    this.bakes++;
  }
}

function read(grade: GradeUniforms, out: Float64Array): void {
  grade.uGradeCurve.value.toArray(out as unknown as number[], 0);
  grade.uGradeTone0.value.toArray(out as unknown as number[], 4);
  grade.uGradeTone1.value.toArray(out as unknown as number[], 7);
  grade.uGradeTone2.value.toArray(out as unknown as number[], 10);
}
