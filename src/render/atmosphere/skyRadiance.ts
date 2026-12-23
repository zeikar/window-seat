import {
  ATMOSPHERE_BOTTOM_RADIUS_KM,
  ATMOSPHERE_MIE_EXTINCTION,
  ATMOSPHERE_MIE_SCALE_HEIGHT_KM,
  ATMOSPHERE_OZONE_ABSORPTION,
  ATMOSPHERE_OZONE_CENTRE_KM,
  ATMOSPHERE_OZONE_HALF_WIDTH_KM,
  ATMOSPHERE_RAYLEIGH_SCALE_HEIGHT_KM,
  ATMOSPHERE_RAYLEIGH_SCATTERING,
  ATMOSPHERE_TOP_RADIUS_KM,
  ATMOSPHERE_TRANSMITTANCE_STEPS,
  SKY_GRADE_SHOULDER,
  SKY_STOPS_DEG,
} from '../../config';
import type { Palette } from '../../palette';

// The sky on the CPU. Two things live here:
//
// - The painted sky (#134): the palette's few colours by height, away from the sun and towards it,
//   and the glow round it. It mirrors the sky-view pass (luts.ts) line for line: the haze's light
//   (AerialSkyFit) and Low's sky light (light/ibl.ts, CpuSkySh) are worked out from it, so they
//   follow the sky that is drawn.
// - The air: how much light Earth's atmosphere, scaled by the palette, takes from what passes
//   through it. Aerial perspective reddens far surfaces by it, and it dims the sun's disc as it sinks.

/** A linear RGB triple. */
export type Rgb = [number, number, number];

// --- The air ------------------------------------------------------------------------------------

/** What the air takes at the ground, per km. Mutable, so a palette change rewrites it in place. */
export interface Air {
  readonly rayleigh: Rgb;
  mie: number;
  readonly ozone: Rgb;
}

/** Earth's air (config.ts) scaled by a palette: written into `out` when given (allocating nothing), else into a new one. */
export function airOf(palette: Pick<Palette, 'rayleighScale' | 'mieScale' | 'ozoneScale'>, out?: Air): Air {
  const air: Air = out ?? { rayleigh: [0, 0, 0], mie: 0, ozone: [0, 0, 0] };
  for (let c = 0; c < 3; c++) {
    air.rayleigh[c] = ATMOSPHERE_RAYLEIGH_SCATTERING[c]! * palette.rayleighScale;
    air.ozone[c] = ATMOSPHERE_OZONE_ABSORPTION[c]! * palette.ozoneScale;
  }
  air.mie = ATMOSPHERE_MIE_EXTINCTION * palette.mieScale;
  return air;
}

/**
 * The air's extinction (Rayleigh, Mie and ozone, per km) at an altitude (km). Aerial perspective
 * (aerial.ts) attenuates a surface by it over the few kilometres of nearly level air between the
 * eye and the surface, where it hardly changes. Writes into and returns `out`.
 */
export function airExtinction(air: Air, altitude: number, out: Rgb): Rgb {
  const h = Math.max(altitude, 0);
  const rayleigh = Math.exp(-h / ATMOSPHERE_RAYLEIGH_SCALE_HEIGHT_KM);
  const mie = air.mie * Math.exp(-h / ATMOSPHERE_MIE_SCALE_HEIGHT_KM);
  const ozone = Math.max(0, 1 - Math.abs(h - ATMOSPHERE_OZONE_CENTRE_KM) / ATMOSPHERE_OZONE_HALF_WIDTH_KM);
  for (let c = 0; c < 3; c++) out[c] = air.rayleigh[c]! * rayleigh + mie + air.ozone[c]! * ozone;
  return out;
}

/** r²(mu² − 1) + radius²: the discriminant of a ray from radius `r` with zenith cosine `mu` meeting the sphere of `radius`. */
const discriminant = (r: number, mu: number, radius: number): number => (radius - r) * (radius + r) + r * r * mu * mu;

const extinction: Rgb = [0, 0, 0];

/**
 * The share of light that reaches the eye, `altitude` km up, through the air from space, along
 * a ray whose zenith cosine is `mu` (the sine of its elevation): 0 where the ground is in its way.
 * The optical depth is summed over samples spaced quadratically, so they crowd where the air is
 * densest. Writes into and returns `out`.
 */
export function transmittance(air: Air, altitude: number, mu: number, out: Rgb): Rgb {
  out[0] = out[1] = out[2] = 0;
  const r = ATMOSPHERE_BOTTOM_RADIUS_KM + altitude;
  if (mu < 0 && discriminant(r, mu, ATMOSPHERE_BOTTOM_RADIUS_KM) >= 0) return out;
  const length = Math.max(0, -r * mu + Math.sqrt(Math.max(discriminant(r, mu, ATMOSPHERE_TOP_RADIUS_KM), 0)));
  for (let i = 0; i < ATMOSPHERE_TRANSMITTANCE_STEPS; i++) {
    const x = (i + 0.5) / ATMOSPHERE_TRANSMITTANCE_STEPS;
    const t = length * x * x;
    const dt = (2 * length * x) / ATMOSPHERE_TRANSMITTANCE_STEPS;
    airExtinction(air, Math.sqrt(r * r + t * t + 2 * r * t * mu) - ATMOSPHERE_BOTTOM_RADIUS_KM, extinction);
    for (let c = 0; c < 3; c++) out[c] = out[c]! + extinction[c]! * dt;
  }
  for (let c = 0; c < 3; c++) out[c] = Math.exp(-out[c]!);
  return out;
}

// --- Tables -------------------------------------------------------------------------------------

/** A table of RGBA float texels, row by row from v = 0. */
export interface Lut {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

export function createLut(width: number, height: number): Lut {
  return { width, height, data: new Float32Array(width * height * 4) };
}

/** A unit-range coordinate (0 and 1 at the first and last texel centres) as a texture coordinate. */
export function toTexCoord(x: number, size: number): number {
  return 0.5 / size + x * (1 - 1 / size);
}

/** A texture coordinate as a unit-range coordinate (see {@link toTexCoord}). */
export function fromTexCoord(u: number, size: number): number {
  return (u - 0.5 / size) / (1 - 1 / size);
}

/** Bilinear sample of a table at texture coordinates, clamped to its edge, as the GPU filters it. */
export function sampleLut(lut: Lut, u: number, v: number, out: Rgb): Rgb {
  const x = Math.min(Math.max(u * lut.width - 0.5, 0), lut.width - 1);
  const y = Math.min(Math.max(v * lut.height - 0.5, 0), lut.height - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, lut.width - 1);
  const y1 = Math.min(y0 + 1, lut.height - 1);
  const fx = x - x0;
  const fy = y - y0;
  const d = lut.data;
  const w = lut.width;
  for (let c = 0; c < 3; c++) {
    const a = d[(y0 * w + x0) * 4 + c]!;
    const b = d[(y0 * w + x1) * 4 + c]!;
    const e = d[(y1 * w + x0) * 4 + c]!;
    const f = d[(y1 * w + x1) * 4 + c]!;
    out[c] = (a + (b - a) * fx) * (1 - fy) + (e + (f - e) * fx) * fy;
  }
  return out;
}

const pair: [number, number] = [0, 0];

// --- The sky view -------------------------------------------------------------------------------

/**
 * The sky-view table's coordinates of a view direction with height `dy` (its sine of
 * elevation) and cosine `cosAz` of its azimuth from the sun's, as unit-range [x, y]:
 * x = sin(azimuth / 2), so texels crowd towards the sun; y = 0.5 ± 0.5·sqrt(|dy|), so they
 * crowd towards the horizon at y = 0.5.
 */
export function skyViewUnitCoords(dy: number, cosAz: number, out: [number, number]): [number, number] {
  out[0] = Math.sqrt(Math.min(Math.max(0.5 - 0.5 * cosAz, 0), 1));
  out[1] = 0.5 + 0.5 * Math.sign(dy) * Math.sqrt(Math.min(Math.abs(dy), 1));
  return out;
}

/** The inverse of {@link skyViewUnitCoords}: [dy, cosAz]. */
export function skyViewDirection(x: number, y: number, out: [number, number]): [number, number] {
  const s = 2 * y - 1;
  out[0] = Math.sign(s) * s * s;
  out[1] = 1 - 2 * x * x;
  return out;
}

/** An sRGB 0xRRGGBB colour as linear RGB (as three.js's Color.set). */
export function linearRgb(color: number, out: Rgb = [0, 0, 0]): Rgb {
  for (let c = 0; c < 3; c++) {
    const v = ((color >> (16 - 8 * c)) & 255) / 255;
    out[c] = v < 0.04045 ? v * 0.0773993808 : Math.pow(v * 0.9478672986 + 0.0521327014, 2.4);
  }
  return out;
}

/** The palette's fields the painted sky is drawn from. */
export type SkyPalette = Pick<Palette, 'skyAway' | 'skySunward' | 'skyGlow' | 'sunGlow' | 'groundHaze' | 'hazeAway' | 'hazeSunward'>;

/** The painted sky's linear colours, by height (each written in place on a palette change). */
export interface PaintedSky {
  readonly away: readonly Rgb[];
  readonly sunward: readonly Rgb[];
  readonly sunGlow: Rgb;
  readonly groundHaze: Rgb;
  /** The light the haze over the land scatters in, away from the sun and towards it. */
  readonly hazeAway: Rgb;
  readonly hazeSunward: Rgb;
  glow: number;
}

/** The palette's painted sky in linear RGB: written into `out` when given (allocating nothing), else into a new one. */
export function paintedSky(palette: SkyPalette, out?: PaintedSky): PaintedSky {
  const p: PaintedSky = out ?? {
    away: SKY_STOPS_DEG.map((): Rgb => [0, 0, 0]),
    sunward: SKY_STOPS_DEG.map((): Rgb => [0, 0, 0]),
    sunGlow: [0, 0, 0],
    groundHaze: [0, 0, 0],
    hazeAway: [0, 0, 0],
    hazeSunward: [0, 0, 0],
    glow: 0,
  };
  for (let i = 0; i < SKY_STOPS_DEG.length; i++) {
    linearRgb(palette.skyAway[i]!, p.away[i]!);
    linearRgb(palette.skySunward[i]!, p.sunward[i]!);
  }
  linearRgb(palette.sunGlow, p.sunGlow);
  linearRgb(palette.groundHaze, p.groundHaze);
  linearRgb(palette.hazeAway, p.hazeAway);
  linearRgb(palette.hazeSunward, p.hazeSunward);
  p.glow = palette.skyGlow;
  return p;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Rec. 709 luminance of linear RGB. */
export function luminance(c: Readonly<Rgb>): number {
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** The share of the sky's sunward colours at a cosine of the azimuth from the sun: all towards it, an eighth to its side. */
export function sunwardShare(cosAz: number): number {
  const s = cosAz * 0.5 + 0.5;
  return s * s * s;
}

/**
 * The painted sky (#134) in a direction of height `dy`, azimuth cosine `cosAz` from the sun and
 * cosine `cosSun` to it: the palette's few colours by height, away from the sun and towards it,
 * mixed in gamma space, as a painter blends, and the glow round the sun. Above the horizon only.
 */
export function paintedTarget(p: PaintedSky, dy: number, cosAz: number, cosSun: number, out: Rgb): Rgb {
  const e = Math.asin(Math.min(Math.max(dy, 0), 1)) * (180 / Math.PI);
  let i = 0;
  while (i < SKY_STOPS_DEG.length - 2 && e > SKY_STOPS_DEG[i + 1]!) i++;
  const t = Math.min((e - SKY_STOPS_DEG[i]!) / (SKY_STOPS_DEG[i + 1]! - SKY_STOPS_DEG[i]!), 1);
  const sunward = sunwardShare(cosAz);
  const s = Math.max(cosSun, 0);
  const glow = p.glow * (0.55 * Math.pow(s, 14) + 0.6 * Math.pow(s, 90));
  for (let c = 0; c < 3; c++) {
    const away = mix(Math.sqrt(p.away[i]![c]!), Math.sqrt(p.away[i + 1]![c]!), t);
    const near = mix(Math.sqrt(p.sunward[i]![c]!), Math.sqrt(p.sunward[i + 1]![c]!), t);
    const v = mix(away, near, sunward);
    out[c] = v * v + p.sunGlow[c]! * glow;
  }
  return out;
}

/**
 * The sky kept in the display's range without bleaching its hue: the
 * brightest channel rolls off above SKY_GRADE_SHOULDER towards 1 ({@link skyShoulder}), the
 * others scaled with it, so the glow round the sun stays golden instead of clipping to white.
 * It keeps the order of the brightest channels. Written into `L`.
 */
export function shoulderSky(L: Rgb): Rgb {
  const peak = Math.max(L[0], L[1], L[2], 1e-6);
  const roll = skyShoulder(peak) / peak;
  for (let c = 0; c < 3; c++) L[c] = L[c]! * roll;
  return L;
}

/** The sky's shoulder: the identity up to SKY_GRADE_SHOULDER, then an exponential roll-off towards 1. */
export function skyShoulder(x: number): number {
  const k = SKY_GRADE_SHOULDER;
  return x <= k ? x : k + (1 - k) * (1 - Math.exp(-(x - k) / (1 - k)));
}

/**
 * Everything the sky view is drawn from: the painted sky and the sun's elevation. Its parts are
 * rewritten in place on a palette change ({@link skyViewInputs}' `out`) and its `sunY` when the
 * sun moves.
 */
export interface SkyViewInputs {
  readonly painted: PaintedSky;
  /** Sine of the sun's elevation. */
  sunY: number;
}

/** The sky view's inputs from a palette: written into `out` when given (allocating nothing), else into new ones. */
export function skyViewInputs(palette: SkyPalette, sunY: number, out?: SkyViewInputs): SkyViewInputs {
  const inputs: SkyViewInputs = out ?? {
    painted: paintedSky(palette),
    sunY: 0,
  };
  if (out) paintedSky(palette, out.painted);
  inputs.sunY = sunY;
  return inputs;
}

/**
 * The sky's radiance (linear, before exposure) in a direction of height `dy` and azimuth cosine
 * `cosAz` from the sun: what one sky-view texel holds (without the display's shoulder when
 * `shoulder` is false). Below the horizon its haze fades into the painted ground haze.
 */
export function skyViewRadiance(inputs: SkyViewInputs, dy: number, cosAz: number, out: Rgb, shoulder = true): Rgb {
  const { painted: p, sunY } = inputs;
  const y = Math.max(dy, 0);
  const cosSun = Math.sqrt(Math.max((1 - y * y) * (1 - sunY * sunY), 0)) * cosAz + y * sunY;
  paintedTarget(p, y, cosAz, cosSun, out);
  if (shoulder) shoulderSky(out);
  if (dy >= 0) return out;
  const fade = smoothstep(0, 0.25, -dy);
  for (let c = 0; c < 3; c++) {
    const v = mix(Math.sqrt(out[c]!), Math.sqrt(p.groundHaze[c]!), fade);
    out[c] = v * v;
  }
  return out;
}

const texel: Rgb = [0, 0, 0];

/** The sky-view table: one radiance per (azimuth from the sun, elevation). All of it, or the rows from `first` to before `end`. */
export function fillSkyViewLut(inputs: SkyViewInputs, lut: Lut, first = 0, end = lut.height): Lut {
  for (let j = first; j < end; j++) {
    for (let i = 0; i < lut.width; i++) {
      skyViewDirection(i / (lut.width - 1), j / (lut.height - 1), pair);
      skyViewRadiance(inputs, pair[0], pair[1], texel);
      const k = (j * lut.width + i) * 4;
      lut.data[k] = texel[0];
      lut.data[k + 1] = texel[1];
      lut.data[k + 2] = texel[2];
      lut.data[k + 3] = 1;
    }
  }
  return lut;
}

/**
 * The sky's radiance in a world direction (unit vector), the sun towards `sun` (unit), read
 * from a sky-view table as the dome and `skyColor` do (they read it from 8-bit storage, square-
 * root encoded: this reads the float table, which that storage rounds).
 */
export function lookupSky(lut: Lut, d: Readonly<[number, number, number]>, sun: Readonly<[number, number, number]>, out: Rgb): Rgb {
  const flat = Math.max(Math.sqrt(d[0] * d[0] + d[2] * d[2]), 1e-4);
  const flatSun = Math.max(Math.sqrt(sun[0] * sun[0] + sun[2] * sun[2]), 1e-4);
  const cosAz = (d[0] * sun[0] + d[2] * sun[2]) / (flat * flatSun);
  skyViewUnitCoords(d[1], cosAz, pair);
  return sampleLut(lut, toTexCoord(pair[0], lut.width), toTexCoord(pair[1], lut.height), out);
}
