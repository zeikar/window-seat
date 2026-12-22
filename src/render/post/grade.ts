import { Color, ShaderChunk, ShaderMaterial, Vector3, Vector4, type IUniform, type Mesh, type Object3D } from 'three';
import type { Palette } from '../../palette';
import { NEUTRAL_COMPRESSION_START, NEUTRAL_DESATURATION, type Rgb } from './toneMapping';

// The colour grade (#59; PLAN §6, "Post chain"): the palette's lift, gamma, gain, saturation and
// split toning, applied to the tone-mapped image in output (sRGB) space, as the eye sees it. One
// formula, here in TypeScript and in GLSL:
// - on the HDR path the final pass reads it from a 3D texture (post/lut.ts);
// - drawn straight to the canvas (Low) there is no pass to do it, so every material grades its own
//   output, right after three.js tone maps and encodes it: a few multiplies and adds a fragment,
//   no texture and no program more (installDirectGrade). A transparent surface is then graded
//   before it is blended, not after: the one difference from the HDR path, and none to the eye.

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
   * one curve's constant, linear and square terms, to cost each fragment on Low as little as can be.
   */
  readonly uGradeTone0: IUniform<Vector3>;
  readonly uGradeTone1: IUniform<Vector3>;
  readonly uGradeTone2: IUniform<Vector3>;
}

export function createGradeUniforms(grade: GradeParams = IDENTITY_GRADE): GradeUniforms {
  const uniforms: GradeUniforms = {
    uGradeCurve: { value: new Vector4() },
    uGradeTone0: { value: new Vector3() },
    uGradeTone1: { value: new Vector3() },
    uGradeTone2: { value: new Vector3() },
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
  uniforms.uGradeTone1.value.copy(shadow).multiplyScalar(-2).addScalar(1 - grade.gradeSaturation);
}

/** Grade an sRGB-encoded colour (0–1), clamped to 0–1: the CPU's copy of {@link GRADE_GLSL}. Writes into and returns `out`. */
export function gradeColor(uniforms: GradeUniforms, color: Readonly<Rgb>, out: Rgb): Rgb {
  const curve = uniforms.uGradeCurve.value;
  const tone0 = uniforms.uGradeTone0.value;
  const tone1 = uniforms.uGradeTone1.value;
  const tone2 = uniforms.uGradeTone2.value;
  const r = (curve.z * color.r + curve.y) * color.r + curve.x;
  const g = (curve.z * color.g + curve.y) * color.g + curve.x;
  const b = (curve.z * color.b + curve.y) * color.b + curve.x;
  const luma = r * LUMA[0] + g * LUMA[1] + b * LUMA[2];
  out.r = clamp01(r * curve.w + (tone2.x * luma + tone1.x) * luma + tone0.x);
  out.g = clamp01(g * curve.w + (tone2.y * luma + tone1.y) * luma + tone0.y);
  out.b = clamp01(b * curve.w + (tone2.z * luma + tone1.z) * luma + tone0.z);
  return out;
}

const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);

/**
 * `vec3 gradeOutput(vec3 color)`: the grade of an sRGB-encoded colour. Mirrored by
 * {@link gradeColor}. The canvas clamps it.
 */
export const GRADE_GLSL = /* glsl */ `
uniform vec4 uGradeCurve;
uniform vec3 uGradeTone0;
uniform vec3 uGradeTone1;
uniform vec3 uGradeTone2;
vec3 gradeOutput(vec3 color) {
  // Lift, gamma and gain; then the saturation about the luma, and the split tones, which weigh
  // most at black and at white.
  color = (uGradeCurve.z * color + uGradeCurve.y) * color + uGradeCurve.x;
  float luma = dot(color, vec3(${LUMA.join(', ')})); // palette-guard: not a colour
  return color * uGradeCurve.w + ((uGradeTone2 * luma + uGradeTone1) * luma + uGradeTone0);
}
`;

/** The sRGB curve on Low ({@link lowEncode}): its square root, fourth root and linear terms. */
const LOW_ENCODE = [1.4213, -0.1348, -0.2953] as const;

/**
 * The sRGB curve as Low draws it, of a linear channel in 0–1: square roots instead of a power,
 * within 2.5/255 of it all along. The power, on three channels of every fragment, cost Low more than
 * the operator and the grade together do. Mirrored in GLSL by {@link installDirectGrade}.
 */
export function lowEncode(x: number): number {
  const root = Math.sqrt(x);
  return LOW_ENCODE[0] * root + LOW_ENCODE[1] * Math.sqrt(root) + LOW_ENCODE[2] * x;
}

let installed = false;

/**
 * Have every material that three.js tone maps for the canvas (it defines TONE_MAPPING for those
 * alone) grade its output as it encodes it. It extends the two shader chunks each of them already
 * includes, so no material's own shader says anything of the grade, on Low or elsewhere, and none
 * can forget it. Call before any program compiles; again does nothing.
 *
 * Every fragment Low draws runs this, so it is kept as cheap as it can be with the same look: the
 * sRGB curve is {@link lowEncode}, and Neutral is three.js's own but for its toe, the same
 * numbers without a branch.
 */
export function installDirectGrade(): void {
  if (installed) return;
  installed = true;
  ShaderChunk.tonemapping_pars_fragment += `
#ifdef TONE_MAPPING
${GRADE_GLSL}
vec3 lowNeutral(vec3 color) {
  color *= toneMappingExposure;
  float toe = min(min(color.r, min(color.g, color.b)), 0.08);
  color += toe * (6.25 * toe - 1.0);
  float peak = max(color.r, max(color.g, color.b));
  if (peak < ${NEUTRAL_COMPRESSION_START}) return color;
  const float d = ${1 - NEUTRAL_COMPRESSION_START};
  float newPeak = 1.0 - d * d / (peak + d - ${NEUTRAL_COMPRESSION_START});
  float white = 1.0 - 1.0 / (${NEUTRAL_DESATURATION} * (peak - newPeak) + 1.0);
  return color * (newPeak / peak * (1.0 - white)) + newPeak * white;
}
// What three.js's own toneMapping(), written after this, calls.
#define NeutralToneMapping lowNeutral
#endif
`;
  ShaderChunk.colorspace_fragment = `#ifdef TONE_MAPPING
  vec3 lowRoot = sqrt(gl_FragColor.rgb);
  gl_FragColor.rgb = gradeOutput(${LOW_ENCODE[0]} * lowRoot + ${LOW_ENCODE[1]} * sqrt(lowRoot) + ${LOW_ENCODE[2]} * gl_FragColor.rgb);
#else
${ShaderChunk.colorspace_fragment}
#endif
`;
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
