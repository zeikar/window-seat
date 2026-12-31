import { Color, ShaderChunk, ShaderMaterial, Vector3, Vector4, type IUniform, type Mesh, type Object3D } from 'three';
import type { Palette } from '../../palette';
import { SOFT_TONE_MAPPING_GLSL, type Rgb } from './toneMapping';

// The colour grade (#59; PLAN §6, "Post chain"): the palette's lift, gamma, gain, saturation and
// split toning, applied to the tone-mapped image in output (sRGB) space, as the eye sees it. One
// formula (gradeColor), used in two ways:
// - on the HDR path the final pass reads it from a 3D texture (post/lut.ts);
// - drawn straight to the canvas (Low) there is no pass to do it, so every material grades its own
//   output as it encodes it (LOW_GLSL, installDirectGrade): a square root and a few multiplies and
//   adds a fragment, no texture and no program more. It differs from the LUT in two ways: the
//   formula and the sRGB curve are fitted as one, about two levels of 255 off, and a transparent
//   surface is graded before it is blended, not after.

/** The palette's grade (palette.ts). */
export type GradeParams = Pick<
  Palette,
  | 'gradeLift'
  | 'gradeGamma'
  | 'gradeGain'
  | 'gradeSaturation'
  | 'gradeShadow'
  | 'gradeShadowStrength'
  | 'gradeHighlight'
  | 'gradeHighlightStrength'
>;

/** A grade that changes nothing (`?grade=0`, and a palette without one). The hues are not read. */
export const IDENTITY_GRADE: GradeParams = {
  gradeLift: 0,
  gradeGamma: 0,
  gradeGain: 1,
  gradeSaturation: 1,
  gradeShadow: 0,
  gradeShadowStrength: 0,
  gradeHighlight: 0,
  gradeHighlightStrength: 0,
};

/** The dev and e2e URL parameter that turns the grade off (`?grade=0`), to compare and measure. */
export const GRADE_PARAM = 'grade';

/** `false` for `?grade=0`, or null for the palette's grade. */
export function gradeParam(search: string): false | null {
  return new URLSearchParams(search).get(GRADE_PARAM) === '0' ? false : null;
}

/** Rec. 709 luminance weights, of the encoded channels (luma). */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** The grade as uniforms: what the shader reads, and the formula's constants on the CPU. */
export interface GradeUniforms {
  [name: string]: IUniform;
  /** The tone curve's constant, linear and square terms, and the saturation. */
  readonly uGradeCurve: IUniform<Vector4>;
  /**
   * What is added by the luma: the split tones, and the luma that the saturation leaves out, as
   * one curve's constant, linear and square terms.
   */
  readonly uGradeTone0: IUniform<Vector3>;
  readonly uGradeTone1: IUniform<Vector3>;
  readonly uGradeTone2: IUniform<Vector3>;
  /**
   * The same grade with the sRGB curve folded in, as Low's materials apply it ({@link LOW_GLSL}): of a
   * linear channel, its square root's term, its own and a constant; then the tones by the luma.
   */
  readonly uLowCurve: IUniform<Vector3>;
  readonly uLowTone1: IUniform<Vector3>;
  readonly uLowTone2: IUniform<Vector3>;
}

export function createGradeUniforms(grade: GradeParams = IDENTITY_GRADE): GradeUniforms {
  const uniforms: GradeUniforms = {
    uGradeCurve: { value: new Vector4() },
    uGradeTone0: { value: new Vector3() },
    uGradeTone1: { value: new Vector3() },
    uGradeTone2: { value: new Vector3() },
    uLowCurve: { value: new Vector3() },
    uLowTone1: { value: new Vector3() },
    uLowTone2: { value: new Vector3() },
  };
  writeGrade(uniforms, grade);
  return uniforms;
}

const tone = new Color();
const encoded = { r: 0, g: 0, b: 0 };

/** A split tone's offset: its colour's hue and saturation, without its luma, times its strength. */
function writeTone(target: Vector3, color: number, strength: number): void {
  // As written in the palette: the channels in sRGB, the space the grade works in.
  tone.set(color).getRGB(encoded, 'srgb');
  const luma = encoded.r * LUMA[0] + encoded.g * LUMA[1] + encoded.b * LUMA[2];
  target.set(encoded.r - luma, encoded.g - luma, encoded.b - luma).multiplyScalar(strength);
}

/** Write a grade into its uniforms, in place (no allocation). */
export function writeGrade(uniforms: GradeUniforms, grade: GradeParams): void {
  const { gradeLift: lift, gradeGamma: gamma, gradeGain: gain } = grade;
  // lift + (gain − lift) x + gamma x (1 − x), by powers of x.
  uniforms.uGradeCurve.value.set(lift, gain - lift + gamma, -gamma, grade.gradeSaturation);
  // shadow (1 − l)² + highlight l² + (1 − saturation) l, by powers of the luma l: the shadows' tone
  // is added in full at black, the highlights' in full at white.
  const shadow = uniforms.uGradeTone0.value;
  writeTone(shadow, grade.gradeShadow, grade.gradeShadowStrength);
  const square = uniforms.uGradeTone2.value;
  writeTone(square, grade.gradeHighlight, grade.gradeHighlightStrength);
  square.add(shadow);
  const linear = uniforms.uGradeTone1.value.copy(shadow).multiplyScalar(-2).addScalar(1 - grade.gradeSaturation);
  // Low's: the curve of the encoded channel, with the encoding fitted, and all times the saturation;
  // so its luma is the saturation times the formula's, and the tones are divided by that.
  const saturation = Math.max(grade.gradeSaturation, 0.01);
  const { x: constant, y: first, z: second } = uniforms.uGradeCurve.value;
  const low = uniforms.uLowCurve.value.set(0, 0, constant);
  low.x += first * ENCODED_FIT[0] + second * ENCODED_SQUARE_FIT[0];
  low.y += first * ENCODED_FIT[1] + second * ENCODED_SQUARE_FIT[1];
  low.z += first * ENCODED_FIT[2] + second * ENCODED_SQUARE_FIT[2];
  low.multiplyScalar(saturation);
  uniforms.uLowTone1.value.copy(linear).divideScalar(saturation);
  uniforms.uLowTone2.value.copy(square).divideScalar(saturation * saturation);
}

/** A pane before the view: its colour as the canvas shows it (sRGB), and its opacity. */
export interface PaneTint {
  readonly color: Readonly<Rgb>;
  readonly opacity: number;
}

/**
 * Write into `target` Low's grade of what is seen through a pane, given the grade itself: the pane's tint over
 * the graded colour, `out (1 − opacity) + color · opacity`, folded into the constants. So the window's glass costs Low
 * nothing, where a quad over the whole view blended every pixel of it again. Allocates nothing.
 */
export function writeThroughPane(target: GradeUniforms, grade: GradeUniforms, { color, opacity }: PaneTint): void {
  for (const name of ['uGradeCurve', 'uGradeTone1', 'uGradeTone2'] as const) (target[name].value as Vector3).copy(grade[name].value as Vector3);
  const left = 1 - opacity;
  // The curve is that much less, and its luma with it: the tone by the luma stays, the one by its square is divided once.
  target.uLowCurve.value.copy(grade.uLowCurve.value).multiplyScalar(left);
  target.uLowTone1.value.copy(grade.uLowTone1.value);
  target.uLowTone2.value.copy(grade.uLowTone2.value).divideScalar(left);
  const constant = target.uGradeTone0.value.copy(grade.uGradeTone0.value).multiplyScalar(left);
  constant.x += color.r * opacity;
  constant.y += color.g * opacity;
  constant.z += color.b * opacity;
}

/**
 * The grade of an sRGB-encoded colour (0–1), as the LUT holds it: not clamped, so that the texture's
 * filter doesn't cross the clamp's corner. Writes into and returns `out`.
 */
export function gradeUnclamped(uniforms: GradeUniforms, color: Readonly<Rgb>, out: Rgb): Rgb {
  const curve = uniforms.uGradeCurve.value;
  const tone0 = uniforms.uGradeTone0.value;
  const tone1 = uniforms.uGradeTone1.value;
  const tone2 = uniforms.uGradeTone2.value;
  const r = (curve.z * color.r + curve.y) * color.r + curve.x;
  const g = (curve.z * color.g + curve.y) * color.g + curve.x;
  const b = (curve.z * color.b + curve.y) * color.b + curve.x;
  const luma = r * LUMA[0] + g * LUMA[1] + b * LUMA[2];
  out.r = r * curve.w + (tone2.x * luma + tone1.x) * luma + tone0.x;
  out.g = g * curve.w + (tone2.y * luma + tone1.y) * luma + tone0.y;
  out.b = b * curve.w + (tone2.z * luma + tone1.z) * luma + tone0.z;
  return out;
}

/** The grade of an sRGB-encoded colour (0–1) as the canvas shows it, clamped to 0–1. Writes into and returns `out`. */
export function gradeColor(uniforms: GradeUniforms, color: Readonly<Rgb>, out: Rgb): Rgb {
  gradeUnclamped(uniforms, color, out);
  out.r = clamp01(out.r);
  out.g = clamp01(out.g);
  out.b = clamp01(out.b);
  return out;
}

const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);

/**
 * The sRGB curve, and its square, of a linear channel x in 0–1, each fitted as a√x + bx + c (the least
 * worst error: 3.2 and 2.2 of 255). Low's grade is made of them ({@link writeGrade}): a power on three
 * channels of every fragment would cost it more than the operator does.
 */
const ENCODED_FIT = [1.1409, -0.116, -0.0125] as const;
const ENCODED_SQUARE_FIT = [0.1561, 0.8608, -0.0084] as const;

/** Encode and grade a tone-mapped linear colour as Low does, clamped to 0–1: the CPU's copy of {@link LOW_GLSL}'s `lowOutput`. */
export function gradeLow(uniforms: GradeUniforms, color: Readonly<Rgb>, out: Rgb): Rgb {
  const { x: root, y: linear, z: constant } = uniforms.uLowCurve.value;
  const tone0 = uniforms.uGradeTone0.value;
  const tone1 = uniforms.uLowTone1.value;
  const tone2 = uniforms.uLowTone2.value;
  const r = root * Math.sqrt(color.r) + (linear * color.r + constant);
  const g = root * Math.sqrt(color.g) + (linear * color.g + constant);
  const b = root * Math.sqrt(color.b) + (linear * color.b + constant);
  const luma = r * LUMA[0] + g * LUMA[1] + b * LUMA[2];
  out.r = clamp01(r + (tone2.x * luma + tone1.x) * luma + tone0.x);
  out.g = clamp01(g + (tone2.y * luma + tone1.y) * luma + tone0.y);
  out.b = clamp01(b + (tone2.z * luma + tone1.z) * luma + tone0.z);
  return out;
}

/**
 * `vec3 lowOutput(vec3 color)`: the sRGB encoding and the grade in one, of a tone-mapped linear
 * colour, mirrored by {@link gradeLow}; the canvas clamps it. Every fragment Low draws runs it, so it is
 * as cheap as it can be with the same look.
 */
const LOW_GLSL = /* glsl */ `
uniform vec3 uLowCurve;
uniform vec3 uGradeTone0;
uniform vec3 uLowTone1;
uniform vec3 uLowTone2;
vec3 lowOutput(vec3 color) {
  color = uLowCurve.x * sqrt(color) + (uLowCurve.y * color + uLowCurve.z);
  float luma = dot(color, vec3(${LUMA.join(', ')})); // palette-guard: not a colour
  return color + ((uLowTone2 * luma + uLowTone1) * luma + uGradeTone0);
}
`;

let installed = false;

/**
 * Have every material that three.js tone maps for the canvas (it defines TONE_MAPPING for those
 * alone) grade its output as it encodes it. It extends the two shader chunks each of them already
 * includes, so no material's own shader says anything of the grade, on Low or elsewhere, and none
 * can forget it. Call before any program compiles; again does nothing.
 */
export function installDirectGrade(): void {
  if (installed) return;
  installed = true;
  // three.js's own toneMapping() comes after the chunk, and calls the operator by its name: `soft` is
  // its custom one.
  ShaderChunk.tonemapping_pars_fragment += `\n#ifdef TONE_MAPPING\n${SOFT_TONE_MAPPING_GLSL}\n${LOW_GLSL}\n#define CustomToneMapping softToneMapping\n#endif\n`;
  ShaderChunk.colorspace_fragment = `#ifdef TONE_MAPPING\n  gl_FragColor.rgb = lowOutput(gl_FragColor.rgb);\n#else\n${ShaderChunk.colorspace_fragment}\n#endif\n`;
}

/**
 * Give every tone-mapped material under `root` the grade's uniforms, shared by reference, so a
 * palette change reaches them all with no rebuild. Call before they compile for the canvas
 * (Engine.compile).
 */
export function shareGradeUniforms(root: Object3D, uniforms: GradeUniforms): void {
  root.traverse((object) => {
    const material = (object as Mesh).material as unknown;
    for (const m of Array.isArray(material) ? material : [material]) {
      if (m instanceof ShaderMaterial && m.toneMapped && m.uniforms.uGradeCurve !== uniforms.uGradeCurve) Object.assign(m.uniforms, uniforms);
    }
  });
}
