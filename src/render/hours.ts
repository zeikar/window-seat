import type { Palette } from '../palette';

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
  lampsOn: 'number',
  lampPool: 'number',
  stars: 'number',
  glassDark: 'number',
  paneSky: 'colour',
} as const satisfies Record<keyof Palette, 'colour' | 'number' | 'ramp'>;

/**
 * Two sRGB colours mixed channel by channel, `t` of the way from the first. An evening's gold so
 * reaches an afternoon's blue through a pale haze, as the sky does: the way round grey, more even in
 * its colour, turns it green or purple, which neither hour is (hours.test.ts holds how far each fades).
 */
export function mixColour(a: number, b: number, t: number): number {
  let out = 0;
  for (let shift = 16; shift >= 0; shift -= 8) {
    const from = (a >> shift) & 255;
    out |= Math.round(from + (((b >> shift) & 255) - from) * t) << shift;
  }
  return out;
}

const mixNumber = (a: number, b: number, t: number): number => a * (1 - t) + b * t;

/** An hour that can be written over ({@link mixHoursInto}, {@link copyHour}): a palette whose numbers may change. */
export type HourBuffer = { -readonly [K in keyof Palette]: Palette[K] };

const KEYS = Object.keys(HOUR_FIELDS) as (keyof Palette)[];

/** An hour to write over, starting as `hour`: its own lists, shared with nobody. */
export function createHour(hour: Palette): HourBuffer {
  return structuredClone(hour);
}

/** Write the hour `t` (0–1) of the way from `a` to `b` into `out`, every field of it. Allocates nothing. */
export function mixHoursInto(a: Palette, b: Palette, t: number, out: HourBuffer): HourBuffer {
  for (let k = 0; k < KEYS.length; k++) {
    const key = KEYS[k]!;
    const kind = HOUR_FIELDS[key];
    if (kind === 'ramp') {
      for (let i = 0; i < out.ramp.length; i++) {
        const stop = out.ramp[i] as { from: number; level: number };
        stop.from = mixNumber(a.ramp[i]!.from, b.ramp[i]!.from, t);
        stop.level = mixNumber(a.ramp[i]!.level, b.ramp[i]!.level, t);
      }
      continue;
    }
    const mix = kind === 'colour' ? mixColour : mixNumber;
    const first = a[key];
    const second = b[key];
    if (typeof first === 'number') (out as Record<string, unknown>)[key] = mix(first, second as number, t);
    else {
      const list = out[key] as number[];
      for (let i = 0; i < list.length; i++) list[i] = mix((first as readonly number[])[i]!, (second as readonly number[])[i]!, t);
    }
  }
  return out;
}

/** Write `hour` over `out`. Allocates nothing. */
export function copyHour(hour: Palette, out: HourBuffer): HourBuffer {
  return mixHoursInto(hour, hour, 0, out);
}

/** The hour `t` (0–1) of the way from `a` to `b`, the whole of it, in a new entry. */
export function mixHours(a: Palette, b: Palette, t: number): Palette {
  return mixHoursInto(a, b, t, createHour(a));
}

/** The hours a ride can be asked for (`?time=`), as how far each is on the way from the golden hour to the summer afternoon. */
export const HOUR_NAMES: Readonly<Record<string, number>> = { golden: 0, day: 1 };

/**
 * `?time=golden|day`: the hour the ride is at, as a share of the way to the summer afternoon.
 * With `between` (e2e and dev builds) any share from 0 to 1 is one too, as `?time=` or, without it, as `?sky=`.
 * Anything else is the default, golden.
 */
export function hourParam(search: string, between = false): number {
  const query = new URLSearchParams(search);
  const asked = query.get('time') ?? (between ? query.get('sky') : null) ?? '';
  if (Object.hasOwn(HOUR_NAMES, asked)) return HOUR_NAMES[asked]!;
  const share = between && asked !== '' ? Number(asked) : 0;
  return share >= 0 && share <= 1 ? share : 0;
}
