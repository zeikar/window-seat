import { SEASON_COLOURS, type ClearSky, type Palette, type SeasonColours } from '../palette';
import type { Season } from '../sim/season';
import { HANDOVER, LAMPS_UNDER_CLOUD } from '../config';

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
  rampSoft: 'number',
  rimIntensity: 'number',
  edgeLight: 'number',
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
  mist: 'number',
  mistAway: 'colour',
  mistSunward: 'colour',
  gapLight: 'colour',
  gapLand: 'colour',
  gapLevel: 'number',
  gapSlit: 'number',
  gapGild: 'number',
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
  woodLight: 'colour',
  caneLight: 'colour',
  treeCool: 'number',
  treeWarm: 'number',
  ridge: 'colour',
  ridgeSunward: 'colour',
  ridgeLit: 'colour',
  mountain: 'colour',
  mountainSunward: 'colour',
  mountainLit: 'colour',
  waterAway: 'colour',
  waterAcross: 'colour',
  waterSunward: 'colour',
  waterDeep: 'colour',
  waterPaint: 'number',
  waterMirror: 'number',
  waterCloud: 'number',
  paddyPaint: 'number',
  seaTint: 'colour',
  seaMid: 'colour',
  seaGlitter: 'number',
  cabinLit: 'colour',
  cabinShade: 'colour',
  cabinAmbient: 'colour',
  cabinLamp: 'number',
  cabinSun: 'colour',
  cabinSunLevel: 'number',
  cabinGlow: 'number',
  cabinNight: 'number',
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
  moon: 'number',
  discOut: 'number',
  stars: 'number',
  glassDark: 'number',
  paneSky: 'colour',
  cloudCover: 'number',
  cloudTorn: 'number',
  cloudHeaps: 'number',
  cloudWisps: 'number',
  cloudStreaks: 'number',
  cloudLift: 'number',
  cloudSoft: 'number',
  cloudSlant: 'number',
  cloudShadow: 'number',
} as const satisfies Record<keyof Palette, 'colour' | 'number' | 'ramp'>;

/** The fields a sky has from its clear hour alone, however far it is closed over. */
export const CLEAR_SKY = ['cloudHeaps', 'cloudWisps', 'cloudStreaks', 'cloudLift', 'cloudSoft', 'cloudSlant'] as const satisfies readonly ClearSky[];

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

function smoothstep(from: number, to: number, x: number): number {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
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
  if (changesLight(a, b)) handOver(a, b, t, out);
  return out;
}

/** Whether the sun gives way to the moon between two hours, or the moon to the sun: the light then takes its place in the mix by itself. */
export function changesLight(a: Palette, b: Palette): boolean {
  return Math.abs(a.moon - b.moon) > 0.5;
}

/** What belongs to the light in the sky, not to the hour: from the sun to the moon it changes all at once, in the dark between them. */
const LIGHT_OWN = ['sunElevationDeg', 'sunAzimuthDeg', 'sun', 'sunDisc', 'sunGlow', 'skyGlow', 'sunIntensity', 'rimIntensity', 'specularIntensity', 'moon'] as const satisfies readonly (keyof Palette)[];
/** What lies on the light's side of the picture, and what lies away from it. */
const LIGHT_SIDES = [['skySunward', 'skyAway'], ['ridgeSunward', 'ridge']] as const satisfies readonly (readonly [keyof Palette, keyof Palette])[];
const LIGHT_SIDE = [['mountainSunward', 'mountain'], ['hazeSunward', 'hazeAway'], ['waterSunward', 'waterAway'], ['waterAcross', 'waterAway']] as const satisfies readonly (readonly [keyof Palette, keyof Palette])[];

/**
 * From the sun to the moon, or back, over a mix (#139). They stand at different places, so a light that went
 * from the one to the other would sweep its shadows and glints over the land. Rather the sun's last light
 * goes, till sunlit and shaded are one and no side of the sky is the brighter; then its place changes,
 * lighting nothing; then the moon comes out where it stands. `t` as the mix's. Allocates nothing.
 */
function handOver(a: Palette, b: Palette, t: number, out: HourBuffer): void {
  const toMoon = b.moon > a.moon;
  const way = toMoon ? t : 1 - t;
  const turned = smoothstep(HANDOVER.sunGone, HANDOVER.moonComes, way);
  const share = toMoon ? turned : 1 - turned;
  const lit = way < HANDOVER.sunGone ? 1 - smoothstep(0, HANDOVER.sunGone, way) : smoothstep(HANDOVER.moonComes, 1, way);
  for (let k = 0; k < LIGHT_OWN.length; k++) {
    const key = LIGHT_OWN[k]!;
    out[key] = (HOUR_FIELDS[key] === 'colour' ? mixColour : mixNumber)(a[key], b[key], share);
  }
  out.sun = mixColour(out.shadowTint, out.sun, lit);
  out.sunGlow = mixColour(0, out.sunGlow, lit);
  out.skyGlow *= lit;
  out.rimIntensity *= lit;
  out.specularIntensity *= lit;
  out.discOut *= lit;
  for (let k = 0; k < LIGHT_SIDES.length; k++) {
    const near = out[LIGHT_SIDES[k]![0]] as unknown as number[];
    const away = out[LIGHT_SIDES[k]![1]];
    for (let i = 0; i < near.length; i++) near[i] = mixColour(away[i]!, near[i]!, lit);
  }
  for (let k = 0; k < LIGHT_SIDE.length; k++) {
    const [near, away] = LIGHT_SIDE[k]!;
    out[near] = mixColour(out[away], out[near], lit);
  }
}

/** An hour under both skies (#189): as it is in the clear, and with the sky closed over by rain cloud. */
export interface Skies {
  readonly clear: Palette;
  readonly rainy: Palette;
}
/** What may be put in force: an hour alone is the same under any sky. */
export type Hour = Palette | Skies;
/** Both skies, to write over. */
export interface SkiesBuffer {
  readonly clear: HourBuffer;
  readonly rainy: HourBuffer;
}

export const clearOf = (hour: Hour): Palette => ('rainy' in hour ? hour.clear : hour);
export const rainyOf = (hour: Hour): Palette => ('rainy' in hour ? hour.rainy : hour);

export function createSkies(hour: Hour): SkiesBuffer {
  return { clear: createHour(clearOf(hour)), rainy: createHour(rainyOf(hour)) };
}

/** Write `t` (0–1) of the way from `a` to `b` into `out`, under each sky by itself. Allocates nothing. */
export function mixSkiesInto(a: Hour, b: Hour, t: number, out: SkiesBuffer): SkiesBuffer {
  mixHoursInto(clearOf(a), clearOf(b), t, out.clear);
  mixHoursInto(rainyOf(a), rainyOf(b), t, out.rainy);
  return out;
}

/** The day's hours by name (config.ts, DAY_STATIONS). */
export type DayHours = Readonly<Record<keyof NonNullable<SeasonColours['hours']>, Skies>>;

/** The day's hours in a season (#360), from summer's: the same objects wherever it has nothing otherwise, and so all of them in summer. `colours` is given by tests alone. */
export function seasonHours(hours: DayHours, season: Season, colours: Readonly<Record<Season, SeasonColours>> = SEASON_COLOURS): DayHours {
  const over = colours[season].hours;
  if (!over) return hours;
  const turned = (name: keyof DayHours): Skies => {
    const { clear, rainy } = hours[name];
    return over[name] ? { clear: { ...clear, ...over[name].clear }, rainy: { ...rainy, ...over[name].rainy } } : hours[name];
  };
  return { day: turned('day'), golden: turned('golden'), dusk: turned('dusk'), night: turned('night') };
}

/**
 * Write an hour whose sky is `cover` (0–1) closed over into `out`: that far from the clear one to the rainy. Only the lamps,
 * and the light they cast, wait until about half the sky is gone (#347): nobody lights a lamp in the sun because a shower is on its way.
 * And what clouds the clear sky has is for its own hour alone to say, as they go: the closed one's never stand among them (#363).
 * Allocates nothing.
 */
export function closeOverInto(hour: Hour, cover: number, out: HourBuffer): HourBuffer {
  const clear = clearOf(hour);
  const rainy = rainyOf(hour);
  mixHoursInto(clear, rainy, cover, out);
  const dark = smoothstep(LAMPS_UNDER_CLOUD.from, LAMPS_UNDER_CLOUD.to, cover);
  out.lampsOn = mixNumber(clear.lampsOn, rainy.lampsOn, dark);
  out.lampPool = mixNumber(clear.lampPool, rainy.lampPool, dark);
  for (let k = 0; k < CLEAR_SKY.length; k++) out[CLEAR_SKY[k]!] = clear[CLEAR_SKY[k]!];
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

/**
 * An hour between the two for e2e and dev builds: `?time=` or, without it, `?sky=`, as a share (0–1) of the way
 * from the golden hour to the summer afternoon; null where neither is one. The hours a rider chooses by
 * name are render/timeOfDay.ts's.
 */
export function hourShare(search: string): number | null {
  const query = new URLSearchParams(search);
  const asked = query.get('time') ?? query.get('sky') ?? '';
  const share = asked.trim() === '' ? Number.NaN : Number(asked);
  return share >= 0 && share <= 1 ? share : null;
}
