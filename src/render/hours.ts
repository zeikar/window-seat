import type { Palette, RampStop } from '../palette';

// An hour part of the way to another: two whole entries of the palette mixed field by field, a
// colour channel by channel, a number straight. The clouds' shapes stay (render/cloudPaint.ts), so
// half way is one cloud under half-way light. Which fields are colours is written down here, for
// both are plain numbers.

/** How a field of the palette mixes. */
export const HOUR_FIELDS = {
  skyAway: 'colour',
  skySunward: 'colour',
  groundHaze: 'colour',
  sunElevationDeg: 'number',
  sunAzimuthDeg: 'number',
  sun: 'colour',
  sunDisc: 'colour',
  sunGlow: 'colour',
  skyGlow: 'number',
  shadowTint: 'colour',
  ambient: 'colour',
  skyLightChroma: 'number',
  ramp: 'ramp',
  rimIntensity: 'number',
  specularIntensity: 'number',
  cloudSun: 'number',
  cloudShade: 'colour',
  cloudDeep: 'colour',
  cloudEdge: 'colour',
  cloudLit: 'colour',
  cloudTop: 'colour',
  cloudHaze: 'colour',
  exposure: 'number',
  rayleighScale: 'number',
  mieScale: 'number',
  ozoneScale: 'number',
  sunIntensity: 'number',
  fogDensity: 'number',
  hazeAway: 'colour',
  hazeSunward: 'colour',
  fogFalloff: 'number',
  fogMax: 'number',
  aoTint: 'colour',
  aoStrength: 'number',
  bloomStrength: 'number',
  shaftStrength: 'number',
  shadeColour: 'colour',
  bounce: 'colour',
  shadowLift: 'number',
  grassTint: 'colour',
  sandTint: 'colour',
  fieldTint: 'colour',
  grassBlade: 'colour',
  rice: 'colour',
  riceBlade: 'colour',
  fieldSoil: 'colour',
  stubble: 'colour',
  track: 'colour',
  treeBroad: 'colour',
  treeConifer: 'colour',
  treeWood: 'colour',
  treeBark: 'colour',
  treeCool: 'number',
  treeWarm: 'number',
  ridge: 'colour',
  ridgeSunward: 'colour',
  ridgeLit: 'colour',
  waterAway: 'colour',
  waterAcross: 'colour',
  waterSunward: 'colour',
  waterDeep: 'colour',
  waterPaint: 'number',
  waterMirror: 'number',
  waterCloud: 'number',
  cabinLit: 'colour',
  cabinShade: 'colour',
  cabinAmbient: 'colour',
  cabinLamp: 'number',
  cabinSun: 'colour',
  cabinSunLevel: 'number',
  cabinPile: 'colour',
  cabinGilt: 'colour',
  cabinSky: 'colour',
  cabinLand: 'colour',
  cabinCeiling: 'colour',
  cabinWall: 'colour',
  cabinFloor: 'colour',
  gradeLift: 'number',
  gradeGamma: 'number',
  gradeGain: 'number',
  gradeSaturation: 'number',
  gradeShadow: 'colour',
  gradeShadowStrength: 'number',
  gradeHighlight: 'colour',
  gradeHighlightStrength: 'number',
} as const satisfies Record<keyof Palette, 'colour' | 'number' | 'ramp'>;

/** Two sRGB colours mixed, `t` of the way from the first. */
export function mixColour(a: number, b: number, t: number): number {
  let out = 0;
  for (let shift = 16; shift >= 0; shift -= 8) {
    const from = (a >> shift) & 255;
    out |= Math.round(from + (((b >> shift) & 255) - from) * t) << shift;
  }
  return out;
}

const mixNumber = (a: number, b: number, t: number): number => a * (1 - t) + b * t;

/** The hour `t` (0–1) of the way from `a` to `b`, the whole of it. Allocates. */
export function mixHours(a: Palette, b: Palette, t: number): Palette {
  const field = (key: keyof Palette): unknown => {
    const kind = HOUR_FIELDS[key];
    if (kind === 'ramp') {
      const to = b.ramp;
      return a.ramp.map((stop, i): RampStop => ({ from: mixNumber(stop.from, to[i]!.from, t), level: mixNumber(stop.level, to[i]!.level, t) }));
    }
    const mix = kind === 'colour' ? mixColour : mixNumber;
    const [from, to] = [a[key], b[key]] as readonly (number | readonly number[])[];
    return typeof from === 'number' ? mix(from, to as number, t) : from!.map((c, i) => mix(c, (to as readonly number[])[i]!, t));
  };
  return Object.fromEntries((Object.keys(HOUR_FIELDS) as (keyof Palette)[]).map((key) => [key, field(key)])) as unknown as Palette;
}

/** The hours a ride can be asked for (`?time=`), as how far each is on the way from the golden hour to the summer afternoon. */
export const HOUR_NAMES: Readonly<Record<string, number>> = { golden: 0, day: 1 };

/**
 * `?time=golden|day`: the hour the ride is at, as a share of the way to the summer afternoon.
 * With `between` (e2e and dev builds) any share from 0 to 1 is one too. Anything else is the default, golden.
 */
export function hourParam(search: string, between = false): number {
  const asked = new URLSearchParams(search).get('time') ?? '';
  if (Object.hasOwn(HOUR_NAMES, asked)) return HOUR_NAMES[asked]!;
  const share = between && asked !== '' ? Number(asked) : 0;
  return share >= 0 && share <= 1 ? share : 0;
}
