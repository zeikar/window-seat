import { Color, ShaderChunk, ShaderMaterial, Vector3, Vector4, type IUniform, type Mesh, type Object3D } from 'three';
import type { Palette } from '../../palette';
import type { Rgb } from './toneMapping';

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
  /** The split tones' offsets: added in full at black, and in full at white. No luma of their own. */
  readonly uGradeShadow: IUniform<Vector3>;
  readonly uGradeHighlight: IUniform<Vector3>;
}

export function createGradeUniforms(grade: GradeParams = IDENTITY_GRADE): GradeUniforms {
  const uniforms: GradeUniforms = {
    uGradeCurve: { value: new Vector4() },
    uGradeShadow: { value: new Vector3() },
    uGradeHighlight: { value: new Vector3() },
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
  writeTone(uniforms.uGradeShadow.value, grade.gradeShadow, grade.gradeShadowStrength);
  writeTone(uniforms.uGradeHighlight.value, grade.gradeHighlight, grade.gradeHighlightStrength);
}

/** Grade an sRGB-encoded colour (0–1), clamped to 0–1: the CPU's copy of {@link GRADE_GLSL}. Writes into and returns `out`. */
export function gradeColor(uniforms: GradeUniforms, color: Readonly<Rgb>, out: Rgb): Rgb {
  const curve = uniforms.uGradeCurve.value;
  const shadow = uniforms.uGradeShadow.value;
  const highlight = uniforms.uGradeHighlight.value;
  const r = (curve.z * color.r + curve.y) * color.r + curve.x;
  const g = (curve.z * color.g + curve.y) * color.g + curve.x;
  const b = (curve.z * color.b + curve.y) * color.b + curve.x;
  const luma = r * LUMA[0] + g * LUMA[1] + b * LUMA[2];
  const dark = (1 - luma) * (1 - luma);
  const light = luma * luma;
  out.r = clamp01(luma + (r - luma) * curve.w + shadow.x * dark + highlight.x * light);
  out.g = clamp01(luma + (g - luma) * curve.w + shadow.y * dark + highlight.y * light);
  out.b = clamp01(luma + (b - luma) * curve.w + shadow.z * dark + highlight.z * light);
  return out;
}

const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);

/**
 * `vec3 gradeOutput(vec3 color)`: the grade of an sRGB-encoded colour. Mirrored by
 * {@link gradeColor}. The canvas clamps it.
 */
export const GRADE_GLSL = /* glsl */ `
uniform vec4 uGradeCurve;
uniform vec3 uGradeShadow;
uniform vec3 uGradeHighlight;
vec3 gradeOutput(vec3 color) {
  // Lift, gamma and gain; then the saturation about the luma, and the split tones, which weigh
  // most at black and at white.
  color = (uGradeCurve.z * color + uGradeCurve.y) * color + uGradeCurve.x;
  float luma = dot(color, vec3(${LUMA.join(', ')})); // palette-guard: not a colour
  float dark = 1.0 - luma;
  return luma + (color - luma) * uGradeCurve.w + uGradeShadow * (dark * dark) + uGradeHighlight * (luma * luma);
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
  ShaderChunk.tonemapping_pars_fragment += `\n#ifdef TONE_MAPPING\n${GRADE_GLSL}\n#endif\n`;
  ShaderChunk.colorspace_fragment += '\n#ifdef TONE_MAPPING\n  gl_FragColor.rgb = gradeOutput(gl_FragColor.rgb);\n#endif\n';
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
