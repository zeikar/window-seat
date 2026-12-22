import { AgXToneMapping, CustomToneMapping, LinearToneMapping, NeutralToneMapping, type ToneMapping } from 'three';

// The tone-mapping operators the final pass (and, on the direct path, every material's
// `tonemapping_fragment`) can apply. The renderer's `toneMapping` and `toneMappingExposure`
// are the one place the choice and the exposure live: the final pass reads them, and three.js
// feeds them to every material drawn straight to the canvas.

/**
 * The operators on offer. `linear` is exposure and a clamp to 0–1: the Phase 2 look. `soft`, the
 * default (#59), is Khronos PBR Neutral's highlight compression without its toe
 * ({@link SOFT_TONE_MAPPING_GLSL}).
 */
export const TONE_MAPPINGS = ['linear', 'soft', 'neutral', 'agx'] as const;
export type ToneMappingName = (typeof TONE_MAPPINGS)[number];

/** The dev and e2e URL parameter that picks an operator (`?tonemap=agx`). */
export const TONE_MAPPING_PARAM = 'tonemap';

/** three.js's constant for an operator. */
export function threeToneMapping(name: ToneMappingName): ToneMapping {
  switch (name) {
    case 'linear':
      return LinearToneMapping;
    case 'soft':
      return CustomToneMapping;
    case 'neutral':
      return NeutralToneMapping;
    case 'agx':
      return AgXToneMapping;
  }
}

/** The operator `?tonemap=` names, or null when absent or not one of {@link TONE_MAPPINGS}. */
export function toneMappingParam(search: string): ToneMappingName | null {
  const value = new URLSearchParams(search).get(TONE_MAPPING_PARAM);
  return (TONE_MAPPINGS as readonly string[]).includes(value ?? '') ? (value as ToneMappingName) : null;
}

/** An RGB triple in linear light, written in place by the CPU mirrors below. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);

/** CPU mirror of three.js's `LinearToneMapping`: exposure, then a clamp to 0–1. */
export function linearToneMap(color: Rgb, exposure: number, out: Rgb): Rgb {
  out.r = clamp01(color.r * exposure);
  out.g = clamp01(color.g * exposure);
  out.b = clamp01(color.b * exposure);
  return out;
}

/** Khronos PBR Neutral: where highlight compression starts (peak channel, after the toe). */
export const NEUTRAL_COMPRESSION_START = 0.8 - 0.04;
/** Khronos PBR Neutral: the toe's largest offset, subtracted from every channel. */
export const NEUTRAL_TOE_OFFSET = 0.04;
/** Khronos PBR Neutral: how fast a compressed highlight goes to white. */
const NEUTRAL_DESATURATION = 0.15;

/**
 * CPU mirror of three.js's `NeutralToneMapping` (Khronos PBR Neutral), for tests: exposure, a
 * toe that subtracts the same small offset (up to {@link NEUTRAL_TOE_OFFSET}) from every
 * channel, and above {@link NEUTRAL_COMPRESSION_START} a highlight compression towards white.
 */
export function neutralToneMap(color: Rgb, exposure: number, out: Rgb): Rgb {
  let r = color.r * exposure;
  let g = color.g * exposure;
  let b = color.b * exposure;
  const x = Math.min(r, g, b);
  const offset = x < 0.08 ? x - 6.25 * x * x : NEUTRAL_TOE_OFFSET;
  r -= offset;
  g -= offset;
  b -= offset;
  const peak = Math.max(r, g, b);
  if (peak < NEUTRAL_COMPRESSION_START) {
    out.r = r;
    out.g = g;
    out.b = b;
    return out;
  }
  const d = 1 - NEUTRAL_COMPRESSION_START;
  const newPeak = 1 - (d * d) / (peak + d - NEUTRAL_COMPRESSION_START);
  const scale = newPeak / peak;
  const k = 1 - 1 / (NEUTRAL_DESATURATION * (peak - newPeak) + 1);
  out.r = r * scale + (newPeak - r * scale) * k;
  out.g = g * scale + (newPeak - g * scale) * k;
  out.b = b * scale + (newPeak - b * scale) * k;
  return out;
}

/** `soft`: where its highlight compression starts: Neutral's start before its toe. */
export const SOFT_COMPRESSION_START = 0.8;

/**
 * `soft`: how fast a compressed highlight goes to white: by the square of the light compressed away,
 * where Neutral goes by the light itself. The sun's disc is white, and a lit red lamp a few times
 * over white is still red (Neutral shows it pink).
 */
export const SOFT_DESATURATION = 0.005;

/**
 * `soft`: every colour whose largest channel is under {@link SOFT_COMPRESSION_START} as it is, and
 * above that Neutral's compression, which holds the hue, whitening only what is far over white.
 * Neutral's toe, which it leaves out, takes 0.04 off every channel to cancel the 4% that a physically
 * lit dielectric reflects at any angle. This look's painted albedos have no such share, so the toe
 * only crushed them: a grey of 0.25 showed as 0.13. Low's materials run it in every fragment, and pay
 * only for the exposure, two maxima and a comparison below the highlights. Mirrored by
 * {@link softToneMap}. Needs `toneMappingExposure`.
 */
export const SOFT_TONE_MAPPING_GLSL = /* glsl */ `
vec3 softToneMapping(vec3 color) {
  color *= toneMappingExposure;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < SOFT_START) return color;
  float newPeak = 1.0 - (1.0 - SOFT_START) * (1.0 - SOFT_START) / (peak + 1.0 - 2.0 * SOFT_START);
  float over = peak - newPeak;
  float white = 1.0 - 1.0 / (SOFT_DESATURATION * over * over + 1.0);
  return color * (newPeak / peak * (1.0 - white)) + newPeak * white;
}
`
  .replaceAll('SOFT_START', SOFT_COMPRESSION_START.toFixed(4))
  .replaceAll('SOFT_DESATURATION', SOFT_DESATURATION.toFixed(4));

/** The CPU's copy of {@link SOFT_TONE_MAPPING_GLSL}. */
export function softToneMap(color: Rgb, exposure: number, out: Rgb): Rgb {
  const r = color.r * exposure;
  const g = color.g * exposure;
  const b = color.b * exposure;
  const peak = Math.max(r, g, b);
  if (peak < SOFT_COMPRESSION_START) {
    out.r = r;
    out.g = g;
    out.b = b;
    return out;
  }
  const newPeak = 1 - (1 - SOFT_COMPRESSION_START) ** 2 / (peak + 1 - 2 * SOFT_COMPRESSION_START);
  const white = 1 - 1 / (SOFT_DESATURATION * (peak - newPeak) ** 2 + 1);
  const scale = (newPeak / peak) * (1 - white);
  out.r = r * scale + newPeak * white;
  out.g = g * scale + newPeak * white;
  out.b = b * scale + newPeak * white;
  return out;
}
