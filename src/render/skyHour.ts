import type { Palette, SkyColours, SkyHour } from '../palette';

// An hour's sky part of the way to another's: the colours mixed channel by channel, the sun and
// the clouds' light moved. The clouds' shapes stay (render/cloudPaint.ts), so half way is one
// cloud under half-way light.

/** Two sRGB colours mixed, `t` of the way from the first. */
export function mixColour(a: number, b: number, t: number): number {
  let out = 0;
  for (let shift = 16; shift >= 0; shift -= 8) {
    const from = (a >> shift) & 255;
    out |= Math.round(from + (((b >> shift) & 255) - from) * t) << shift;
  }
  return out;
}

const mixNumber = (a: number, b: number, t: number): number => a + (b - a) * t;
const mixColours = (a: SkyColours, b: SkyColours, t: number): SkyColours => a.map((c, i) => mixColour(c, b[i]!, t)) as unknown as SkyColours;

/** `palette` with its sky `t` (0–1) of the way to `hour`'s; its land and light stay. */
export function withSky(palette: Palette, hour: SkyHour, t: number): Palette {
  return {
    ...palette,
    skyAway: mixColours(palette.skyAway, hour.skyAway, t),
    skySunward: mixColours(palette.skySunward, hour.skySunward, t),
    groundHaze: mixColour(palette.groundHaze, hour.groundHaze, t),
    sunElevationDeg: mixNumber(palette.sunElevationDeg, hour.sunElevationDeg, t),
    sunAzimuthDeg: mixNumber(palette.sunAzimuthDeg, hour.sunAzimuthDeg, t),
    skyGlow: mixNumber(palette.skyGlow, hour.skyGlow, t),
    cloudSun: mixNumber(palette.cloudSun, hour.cloudSun, t),
    cloudShade: mixColour(palette.cloudShade, hour.cloudShade, t),
    cloudDeep: mixColour(palette.cloudDeep, hour.cloudDeep, t),
    cloudEdge: mixColour(palette.cloudEdge, hour.cloudEdge, t),
    cloudLit: mixColour(palette.cloudLit, hour.cloudLit, t),
    cloudTop: mixColour(palette.cloudTop, hour.cloudTop, t),
    cloudHaze: mixColour(palette.cloudHaze, hour.cloudHaze, t),
  };
}

/** `?sky=<0–1>` (e2e and dev builds): how far the sky is on the way to high summer's, to compare the clouds' lights. */
export const SKY_HOUR_PARAM = 'sky';

export function skyHourParam(search: string): number {
  const value = Number(new URLSearchParams(search).get(SKY_HOUR_PARAM) ?? 0);
  return value >= 0 && value <= 1 ? value : 0;
}
