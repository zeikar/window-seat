import type { Palette } from '../palette';

// An hour part of the way to another: two whole entries of the palette mixed field by field, a
// colour round the greys ({@link mixColour}), a number straight. The clouds' shapes stay (render/cloudPaint.ts), so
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

/**
 * How much of the greyer end's chroma (Oklab) a mix keeps at least, on the whole way. A straight
 * line from an evening's gold to an afternoon's blue runs through grey.
 */
export const MIX_CHROMA_KEPT = 0.6;

/** The hues (degrees, Oklab) between blue and red that a mix of opposites keeps clear of on its way round grey, unless an end is among them. */
const PURPLE = [285, 360] as const;

const TAU = 2 * Math.PI;
/** How far round the greys two colours must be from each other to be opposites (rad). */
const OPPOSITE = 0.6 * Math.PI;
const decode = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encode = (v: number): number => Math.round(Math.min(Math.max(v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055, 0), 1) * 255);

/** A colour's lightness and its two colour axes in Oklab (Ottosson 2020), into `out`. */
export function toOklab(color: number, out: Float64Array): Float64Array {
  const r = decode(((color >> 16) & 255) / 255);
  const g = decode(((color >> 8) & 255) / 255);
  const b = decode((color & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return out;
}

/** The sRGB colour of an Oklab one, each channel held to its range. */
function fromOklab(L: number, a: number, b: number): number {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return (
    (encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) << 16) |
    (encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) << 8) |
    encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  );
}

const isPurple = (radians: number): boolean => {
  const degrees = ((radians / TAU) * 360 + 720) % 360;
  return degrees > PURPLE[0] && degrees < PURPLE[1];
};

const from = new Float64Array(3);
const to = new Float64Array(3);

/**
 * Two sRGB colours mixed, `t` of the way from the first: along a straight line in Oklab, which is
 * even to the eye, but round the greys in its middle and not through them ({@link MIX_CHROMA_KEPT}),
 * by way of green and never of purple. The ends are exact. Allocates nothing.
 */
export function mixColour(a: number, b: number, t: number): number {
  if (t <= 0 || a === b) return a;
  if (t >= 1) return b;
  toOklab(a, from);
  toOklab(b, to);
  const lightness = from[0]! + (to[0]! - from[0]!) * t;
  const dx = to[1]! - from[1]!;
  const dy = to[2]! - from[2]!;
  const x = from[1]! + dx * t;
  const y = from[2]! + dy * t;
  const floor = MIX_CHROMA_KEPT * Math.min(Math.hypot(from[1]!, from[2]!), Math.hypot(to[1]!, to[2]!));
  if (Math.hypot(x, y) >= floor) return fromOklab(lightness, x, y);
  // Inside the greys: the line enters their circle at t0 and leaves it at t1. Go round it from the
  // one to the other instead, at an even pace.
  const length2 = dx * dx + dy * dy;
  const middle = -(from[1]! * dx + from[2]! * dy) / length2;
  const nearest = Math.hypot(from[1]! + dx * middle, from[2]! + dy * middle);
  const half = Math.sqrt(Math.max(floor * floor - nearest * nearest, 0) / length2);
  const enter = Math.atan2(from[2]! + dy * (middle - half), from[1]! + dx * (middle - half));
  const leave = Math.atan2(from[2]! + dy * (middle + half), from[1]! + dx * (middle + half));
  let turn = ((leave - enter + 1.5 * TAU) % TAU) - TAU / 2;
  // The two ways round are about as long where the ends are opposites: only there is there a choice.
  if (Math.abs(turn) > OPPOSITE && !isPurple(Math.atan2(from[2]!, from[1]!)) && !isPurple(Math.atan2(to[2]!, to[1]!))) {
    for (let i = 1; i < 16; i++) {
      if (!isPurple(enter + (turn * i) / 16)) continue;
      turn -= Math.sign(turn) * TAU;
      break;
    }
  }
  const angle = enter + turn * ((t - (middle - half)) / (2 * half));
  return fromOklab(lightness, floor * Math.cos(angle), floor * Math.sin(angle));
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

/** `?sky=<0–1>` (e2e and dev builds): how far the hour is on the way to high summer's, to compare the two and what lies between. */
export const HOUR_PARAM = 'sky';

export function hourParam(search: string): number {
  const value = Number(new URLSearchParams(search).get(HOUR_PARAM) ?? 0);
  return value >= 0 && value <= 1 ? value : 0;
}
