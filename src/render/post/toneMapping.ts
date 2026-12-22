import { AgXToneMapping, LinearToneMapping, NeutralToneMapping, type ToneMapping } from 'three';

// The tone-mapping operators the final pass (and, on the direct path, every material's
// `tonemapping_fragment`) can apply. The renderer's `toneMapping` and `toneMappingExposure`
// are the one place the choice and the exposure live: the final pass reads them, and three.js
// feeds them to every material drawn straight to the canvas.

/** The operators on offer. `linear` is exposure and a clamp to 0–1: the Phase 2 look. */
export const TONE_MAPPINGS = ['linear', 'neutral', 'agx'] as const;
export type ToneMappingName = (typeof TONE_MAPPINGS)[number];

/** The dev and e2e URL parameter that picks an operator (`?tonemap=agx`). */
export const TONE_MAPPING_PARAM = 'tonemap';

/** three.js's constant for an operator. */
export function threeToneMapping(name: ToneMappingName): ToneMapping {
  switch (name) {
    case 'linear':
      return LinearToneMapping;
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
export const NEUTRAL_DESATURATION = 0.15;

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
