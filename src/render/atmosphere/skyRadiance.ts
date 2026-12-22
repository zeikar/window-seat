import {
  ATMOSPHERE_BOTTOM_RADIUS_KM,
  ATMOSPHERE_MIE_ABSORPTION,
  ATMOSPHERE_MIE_SCALE_HEIGHT_KM,
  ATMOSPHERE_MIE_SCATTERING,
  ATMOSPHERE_MULTI_SCATTERING_DIRECTIONS,
  ATMOSPHERE_MULTI_SCATTERING_STEPS,
  ATMOSPHERE_OZONE_ABSORPTION,
  ATMOSPHERE_OZONE_CENTRE_KM,
  ATMOSPHERE_OZONE_HALF_WIDTH_KM,
  ATMOSPHERE_RAYLEIGH_SCALE_HEIGHT_KM,
  ATMOSPHERE_RAYLEIGH_SCATTERING,
  ATMOSPHERE_SKY_VIEW_STEPS,
  ATMOSPHERE_TOP_RADIUS_KM,
  ATMOSPHERE_TRANSMITTANCE_STEPS,
  ATMOSPHERE_VIEW_ALTITUDE_KM,
  SKY_GRADE_SHOULDER,
  SKY_GRADE_TOP_ELEVATION,
} from '../../config';
import type { Palette } from '../../palette';

// The atmosphere on the CPU: a mirror of the LUT shaders (luts.ts), line for line, in the same
// units (km, per km, radiance per unit of sun illuminance before the palette's sun intensity).
// The unit tests check the physics against it, and where the GPU cannot draw into half-float
// targets (no EXT_color_buffer_float) the atmosphere fills its sky-view table from it instead.
//
// The model is Hillaire's ("A Scalable and Production Ready Sky and Atmosphere Rendering
// Technique", 2020): a transmittance table over altitude and view angle (Bruneton's mapping), a
// multiple-scattering table over altitude and sun angle (his isotropic second-order
// approximation), and a sky-view table over elevation and azimuth from the sun, ray-marched from
// the eye with single scattering plus the multiple-scattering table. The palette's art direction
// grades the sky-view table (gradeSky), so the dome and every reflection read the graded sky.

/** A linear RGB triple. */
export type Rgb = [number, number, number];

/**
 * The atmosphere's physical parameters, in km and per km. Mutable, so a palette change rewrites
 * it in place ({@link atmosphereModel}'s `out`) rather than making a new one.
 */
export interface AtmosphereModel {
  bottomRadius: number;
  topRadius: number;
  readonly rayleighScattering: Rgb;
  rayleighScaleHeight: number;
  mieScattering: number;
  mieExtinction: number;
  mieScaleHeight: number;
  mieG: number;
  readonly ozoneAbsorption: Rgb;
  ozoneCentre: number;
  ozoneHalfWidth: number;
  groundAlbedo: number;
  /** The phase functions' backward lobe (art direction; see {@link phaseLobe}). */
  backscatter: number;
}

/** The palette's fields the atmosphere reads. */
export type AtmospherePalette = Pick<
  Palette,
  | 'rayleighScale'
  | 'mieScale'
  | 'mieG'
  | 'ozoneScale'
  | 'groundAlbedo'
  | 'sunIntensity'
  | 'skyHorizonPull'
  | 'skyTopPull'
  | 'skySaturation'
  | 'skyBackscatter'
  | 'skyContrast'
  | 'horizon'
  | 'horizonAway'
  | 'skyLow'
  | 'skyUpper'
  | 'skyTop'
  | 'sunGlow'
  | 'groundHaze'
>;

/**
 * Earth's atmosphere (config.ts) scaled by a palette: written into `out` when given (allocating
 * nothing), else into a new model. Returns it.
 */
export function atmosphereModel(
  palette: Pick<Palette, 'rayleighScale' | 'mieScale' | 'mieG' | 'ozoneScale' | 'groundAlbedo' | 'skyBackscatter'>,
  out?: AtmosphereModel,
): AtmosphereModel {
  const m: AtmosphereModel = out ?? {
    bottomRadius: 0,
    topRadius: 0,
    rayleighScattering: [0, 0, 0],
    rayleighScaleHeight: 0,
    mieScattering: 0,
    mieExtinction: 0,
    mieScaleHeight: 0,
    mieG: 0,
    ozoneAbsorption: [0, 0, 0],
    ozoneCentre: 0,
    ozoneHalfWidth: 0,
    groundAlbedo: 0,
    backscatter: 0,
  };
  m.bottomRadius = ATMOSPHERE_BOTTOM_RADIUS_KM;
  m.topRadius = ATMOSPHERE_TOP_RADIUS_KM;
  for (let c = 0; c < 3; c++) {
    m.rayleighScattering[c] = ATMOSPHERE_RAYLEIGH_SCATTERING[c]! * palette.rayleighScale;
    m.ozoneAbsorption[c] = ATMOSPHERE_OZONE_ABSORPTION[c]! * palette.ozoneScale;
  }
  m.rayleighScaleHeight = ATMOSPHERE_RAYLEIGH_SCALE_HEIGHT_KM;
  m.mieScattering = ATMOSPHERE_MIE_SCATTERING * palette.mieScale;
  m.mieExtinction = (ATMOSPHERE_MIE_SCATTERING + ATMOSPHERE_MIE_ABSORPTION) * palette.mieScale;
  m.mieScaleHeight = ATMOSPHERE_MIE_SCALE_HEIGHT_KM;
  m.mieG = palette.mieG;
  m.ozoneCentre = ATMOSPHERE_OZONE_CENTRE_KM;
  m.ozoneHalfWidth = ATMOSPHERE_OZONE_HALF_WIDTH_KM;
  m.groundAlbedo = palette.groundAlbedo;
  m.backscatter = palette.skyBackscatter;
  return m;
}

// --- Geometry ---------------------------------------------------------------------------------

/**
 * r²(mu² - 1) + radius², the discriminant of a ray from radius `r` with zenith cosine `mu`
 * meeting the sphere of `radius`, in a form that keeps its precision near the ground in 32-bit
 * floats (as the shaders compute it).
 */
export function discriminant(r: number, mu: number, radius: number): number {
  return (radius - r) * (radius + r) + r * r * mu * mu;
}

/** Distance from radius `r` along a ray with zenith cosine `mu` to the sphere of `radius`: the near hit ahead, else the far one, else -1. */
export function raySphere(r: number, mu: number, radius: number): number {
  const disc = discriminant(r, mu, radius);
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  const near = -r * mu - s;
  const far = -r * mu + s;
  if (near > 0) return near;
  return far > 0 ? far : -1;
}

/** Distance to the atmosphere's top from inside it. */
export function distanceToTop(m: AtmosphereModel, r: number, mu: number): number {
  return Math.max(0, -r * mu + Math.sqrt(Math.max(discriminant(r, mu, m.topRadius), 0)));
}

/** Whether a ray from radius `r` with zenith cosine `mu` hits the ground. */
export function hitsGround(m: AtmosphereModel, r: number, mu: number): boolean {
  return mu < 0 && discriminant(r, mu, m.bottomRadius) >= 0;
}

/**
 * Distance to the ground along a ray that meets it, else -1: the near hit, and 0 from on the
 * ground (the multiple-scattering table's bottom row), never the far side of the planet, which
 * {@link raySphere} would give there (the near hit is not ahead).
 */
export function groundDistance(m: AtmosphereModel, r: number, mu: number): number {
  if (!hitsGround(m, r, mu)) return -1;
  return Math.max(-r * mu - Math.sqrt(discriminant(r, mu, m.bottomRadius)), 0);
}

// --- The medium ---------------------------------------------------------------------------------

/** The medium's coefficients at an altitude (km): written into `out`, which is returned. */
export interface Medium {
  rayleigh: Rgb;
  mie: number;
  extinction: Rgb;
}

export function newMedium(): Medium {
  return { rayleigh: [0, 0, 0], mie: 0, extinction: [0, 0, 0] };
}

export function sampleMedium(m: AtmosphereModel, altitude: number, out: Medium): Medium {
  const h = Math.max(altitude, 0);
  const dr = Math.exp(-h / m.rayleighScaleHeight);
  const dm = Math.exp(-h / m.mieScaleHeight);
  const dozone = Math.max(0, 1 - Math.abs(h - m.ozoneCentre) / m.ozoneHalfWidth);
  out.mie = m.mieScattering * dm;
  for (let c = 0; c < 3; c++) {
    out.rayleigh[c] = m.rayleighScattering[c]! * dr;
    out.extinction[c] = out.rayleigh[c]! + m.mieExtinction * dm + m.ozoneAbsorption[c]! * dozone;
  }
  return out;
}

const medium = newMedium();

/**
 * The air's extinction (Rayleigh, Mie and ozone, per km) at an altitude (km): what the
 * transmittance table integrates, at one point. Aerial perspective (aerial.ts) attenuates a
 * surface by it over the few kilometres of nearly level air between the eye and the surface,
 * where it hardly changes. Writes into and returns `out`.
 */
export function airExtinction(m: AtmosphereModel, altitude: number, out: Rgb): Rgb {
  sampleMedium(m, altitude, medium);
  out[0] = medium.extinction[0];
  out[1] = medium.extinction[1];
  out[2] = medium.extinction[2];
  return out;
}

/**
 * Optical depth from radius `r` along zenith cosine `mu` to the atmosphere's top, by `steps`
 * midpoint samples spaced quadratically (t = length·x²), so they crowd where the air is
 * densest, at the start. The ray must not hit the ground.
 */
export function opticalDepth(m: AtmosphereModel, r: number, mu: number, steps = ATMOSPHERE_TRANSMITTANCE_STEPS, out: Rgb = [0, 0, 0]): Rgb {
  const length = distanceToTop(m, r, mu);
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  for (let i = 0; i < steps; i++) {
    const x = (i + 0.5) / steps;
    const t = length * x * x;
    const dt = (2 * length * x) / steps;
    const ri = Math.sqrt(r * r + t * t + 2 * r * t * mu);
    sampleMedium(m, ri - m.bottomRadius, medium);
    out[0] += medium.extinction[0] * dt;
    out[1] += medium.extinction[1] * dt;
    out[2] += medium.extinction[2] * dt;
  }
  return out;
}

/** Transmittance from radius `r` along zenith cosine `mu` to space (the integral, no table). */
export function transmittance(m: AtmosphereModel, r: number, mu: number, steps = ATMOSPHERE_TRANSMITTANCE_STEPS, out: Rgb = [0, 0, 0]): Rgb {
  opticalDepth(m, r, mu, steps, out);
  out[0] = Math.exp(-out[0]);
  out[1] = Math.exp(-out[1]);
  out[2] = Math.exp(-out[2]);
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

/** Bruneton's transmittance mapping: (r, mu) as unit-range coordinates [x_mu, x_r]. */
export function transmittanceUnitCoords(m: AtmosphereModel, r: number, mu: number, out: [number, number]): [number, number] {
  const H = Math.sqrt((m.topRadius - m.bottomRadius) * (m.topRadius + m.bottomRadius));
  const rho = Math.sqrt(Math.max((r - m.bottomRadius) * (r + m.bottomRadius), 0));
  const d = distanceToTop(m, r, mu);
  const dMin = m.topRadius - r;
  const dMax = rho + H;
  out[0] = dMax > dMin ? (d - dMin) / (dMax - dMin) : 0;
  out[1] = rho / H;
  return out;
}

/** The inverse of {@link transmittanceUnitCoords}: [r, mu]. */
export function transmittanceRMu(m: AtmosphereModel, xMu: number, xR: number, out: [number, number]): [number, number] {
  const H = Math.sqrt((m.topRadius - m.bottomRadius) * (m.topRadius + m.bottomRadius));
  const rho = H * xR;
  const r = Math.sqrt(rho * rho + m.bottomRadius * m.bottomRadius);
  const dMin = m.topRadius - r;
  const dMax = rho + H;
  const d = dMin + xMu * (dMax - dMin);
  const mu = d === 0 ? 1 : (H * H - rho * rho - d * d) / (2 * r * d);
  out[0] = r;
  out[1] = Math.min(Math.max(mu, -1), 1);
  return out;
}

const pair: [number, number] = [0, 0];

/** The transmittance table: one texel per (mu, r), the integral at each. */
export function fillTransmittanceLut(m: AtmosphereModel, lut: Lut): Lut {
  const T: Rgb = [0, 0, 0];
  for (let j = 0; j < lut.height; j++) {
    for (let i = 0; i < lut.width; i++) {
      transmittanceRMu(m, i / (lut.width - 1), j / (lut.height - 1), pair);
      transmittance(m, pair[0], pair[1], ATMOSPHERE_TRANSMITTANCE_STEPS, T);
      const k = (j * lut.width + i) * 4;
      lut.data[k] = T[0];
      lut.data[k + 1] = T[1];
      lut.data[k + 2] = T[2];
      lut.data[k + 3] = 1;
    }
  }
  return lut;
}

/** Transmittance to space from (r, mu), read from the table; 0 where the ray meets the ground. */
export function lookupTransmittance(m: AtmosphereModel, lut: Lut, r: number, mu: number, out: Rgb): Rgb {
  if (hitsGround(m, r, mu)) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    return out;
  }
  transmittanceUnitCoords(m, r, mu, pair);
  return sampleLut(lut, toTexCoord(pair[0], lut.width), toTexCoord(pair[1], lut.height), out);
}

/** Multiple scattering read from its table at (r, cosine of the sun's zenith angle). */
export function lookupMultiScattering(m: AtmosphereModel, lut: Lut, r: number, muS: number, out: Rgb): Rgb {
  const x = Math.min(Math.max(muS * 0.5 + 0.5, 0), 1);
  const y = Math.min(Math.max((r - m.bottomRadius) / (m.topRadius - m.bottomRadius), 0), 1);
  return sampleLut(lut, toTexCoord(x, lut.width), toTexCoord(y, lut.height), out);
}

// --- Phase functions ----------------------------------------------------------------------------

/**
 * The (1 + cos²θ) lobe both phase functions share, with its backward half scaled by
 * `backscatter` (the palette's art direction): 1 is the physical lobe, 0 keeps light scattered
 * at most sideways, so the sky brightens steadily towards the sun.
 */
export function phaseLobe(cosTheta: number, backscatter: number): number {
  return 1 + cosTheta * cosTheta * (cosTheta < 0 ? backscatter : 1);
}

export function rayleighPhase(cosTheta: number, backscatter = 1): number {
  return (3 / (16 * Math.PI)) * phaseLobe(cosTheta, backscatter);
}

/** Cornette-Shanks, Hillaire's Mie phase. */
export function miePhase(cosTheta: number, g: number, backscatter = 1): number {
  const g2 = g * g;
  const k = (3 / (8 * Math.PI)) * ((1 - g2) / (2 + g2));
  return (k * phaseLobe(cosTheta, backscatter)) / Math.pow(Math.max(1 + g2 - 2 * g * cosTheta, 1e-6), 1.5);
}

// --- Ray marching -------------------------------------------------------------------------------

/** What one ray march returns: the in-scattered radiance and, for the multiple-scattering table, its transfer. */
export interface MarchResult {
  readonly radiance: Rgb;
  readonly transfer: Rgb;
}

const marchT: Rgb = [0, 0, 0];
const marchMs: Rgb = [0, 0, 0];
const throughput: Rgb = [0, 0, 0];

/**
 * In-scattered radiance (per unit sun illuminance) along a ray from radius `r` (on the y axis)
 * in direction (dx, dy, dz), the sun towards (sx, sy, sz), to the atmosphere's top or the ground
 * (whose lit albedo it adds). `ms` adds the multiple-scattering table's term (the sky view);
 * without it, the phase is isotropic and `out.transfer` collects the second-order transfer (the
 * multiple-scattering table's own march). Samples are spaced quadratically, as for
 * {@link opticalDepth}.
 */
export function marchRay(
  m: AtmosphereModel,
  trans: Lut,
  ms: Lut | null,
  r: number,
  dx: number,
  dy: number,
  dz: number,
  sx: number,
  sy: number,
  sz: number,
  steps: number,
  out: MarchResult,
): MarchResult {
  const L = out.radiance;
  const F = out.transfer;
  L[0] = L[1] = L[2] = 0;
  F[0] = F[1] = F[2] = 0;
  const ground = groundDistance(m, r, dy);
  const length = ground >= 0 ? ground : Math.max(raySphere(r, dy, m.topRadius), 0);
  if (ground < 0 && length <= 0) return out;
  const cosTheta = dx * sx + dy * sy + dz * sz;
  const phaseR = ms ? rayleighPhase(cosTheta, m.backscatter) : 1 / (4 * Math.PI);
  const phaseM = ms ? miePhase(cosTheta, m.mieG, m.backscatter) : 1 / (4 * Math.PI);
  throughput[0] = throughput[1] = throughput[2] = 1;
  for (let i = 0; i < steps; i++) {
    const x0 = i / steps;
    const x1 = (i + 1) / steps;
    const xm = (i + 0.5) / steps;
    const t = length * xm * xm;
    const dt = length * (x1 * x1 - x0 * x0);
    // The sample at (0, r, 0) + t·d.
    const px = t * dx;
    const py = r + t * dy;
    const pz = t * dz;
    const ri = Math.sqrt(px * px + py * py + pz * pz);
    const muS = (px * sx + py * sy + pz * sz) / ri;
    sampleMedium(m, ri - m.bottomRadius, medium);
    lookupTransmittance(m, trans, ri, muS, marchT);
    if (ms) lookupMultiScattering(m, ms, ri, muS, marchMs);
    for (let c = 0; c < 3; c++) {
      const scatter = medium.rayleigh[c]! + medium.mie;
      const ext = Math.max(medium.extinction[c]!, 1e-9);
      const S = marchT[c]! * (medium.rayleigh[c]! * phaseR + medium.mie * phaseM) + (ms ? marchMs[c]! * scatter : 0);
      const stepT = Math.exp(-ext * dt);
      // Energy-conserving integration over the step (Hillaire 2015).
      L[c] = L[c]! + (throughput[c]! * (S - S * stepT)) / ext;
      F[c] = F[c]! + (throughput[c]! * (scatter - scatter * stepT)) / ext;
      throughput[c] = throughput[c]! * stepT;
    }
  }
  if (ground >= 0) {
    // The ground, lit by the sun through the air and bounced back (Lambertian).
    const px = ground * dx;
    const py = r + ground * dy;
    const pz = ground * dz;
    const ri = Math.sqrt(px * px + py * py + pz * pz);
    const muS = (px * sx + py * sy + pz * sz) / ri;
    lookupTransmittance(m, trans, ri, muS, marchT);
    const lit = (Math.max(muS, 0) * m.groundAlbedo) / Math.PI;
    for (let c = 0; c < 3; c++) L[c] = L[c]! + throughput[c]! * marchT[c]! * lit;
  }
  return out;
}

const marchOut: MarchResult = { radiance: [0, 0, 0], transfer: [0, 0, 0] };

/**
 * The multiple-scattering table (Hillaire's Ψ_ms): per (sun zenith cosine, altitude), the
 * second-order radiance averaged over the sphere, summed as a geometric series of its transfer.
 */
export function fillMultiScatteringLut(m: AtmosphereModel, trans: Lut, lut: Lut): Lut {
  const n = ATMOSPHERE_MULTI_SCATTERING_DIRECTIONS;
  for (let j = 0; j < lut.height; j++) {
    for (let i = 0; i < lut.width; i++) {
      const muS = (i / (lut.width - 1)) * 2 - 1;
      const r = m.bottomRadius + (j / (lut.height - 1)) * (m.topRadius - m.bottomRadius);
      const sy = muS;
      const sx = Math.sqrt(Math.max(1 - muS * muS, 0));
      let l0 = 0;
      let l1 = 0;
      let l2 = 0;
      let f0 = 0;
      let f1 = 0;
      let f2 = 0;
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          // A stratified grid of directions, uniform over the sphere.
          const phi = (2 * Math.PI * (a + 0.5)) / n;
          const cosT = 1 - (2 * (b + 0.5)) / n;
          const sinT = Math.sqrt(Math.max(1 - cosT * cosT, 0));
          marchRay(m, trans, null, r, sinT * Math.cos(phi), cosT, sinT * Math.sin(phi), sx, sy, 0, ATMOSPHERE_MULTI_SCATTERING_STEPS, marchOut);
          l0 += marchOut.radiance[0];
          l1 += marchOut.radiance[1];
          l2 += marchOut.radiance[2];
          f0 += marchOut.transfer[0];
          f1 += marchOut.transfer[1];
          f2 += marchOut.transfer[2];
        }
      }
      const count = n * n;
      const k = (j * lut.width + i) * 4;
      lut.data[k] = l0 / count / (1 - f0 / count);
      lut.data[k + 1] = l1 / count / (1 - f1 / count);
      lut.data[k + 2] = l2 / count / (1 - f2 / count);
      lut.data[k + 3] = 1;
    }
  }
  return lut;
}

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

/** The painted sky's linear colours: the art direction's targets (each written in place on a palette change). */
export interface PaintedSky {
  readonly horizon: Rgb;
  readonly horizonAway: Rgb;
  readonly skyLow: Rgb;
  readonly skyUpper: Rgb;
  readonly skyTop: Rgb;
  readonly sunGlow: Rgb;
  readonly groundHaze: Rgb;
}

/** The palette's painted sky in linear RGB: written into `out` when given (allocating nothing), else into a new one. */
export function paintedSky(palette: AtmospherePalette, out?: PaintedSky): PaintedSky {
  const p: PaintedSky = out ?? {
    horizon: [0, 0, 0],
    horizonAway: [0, 0, 0],
    skyLow: [0, 0, 0],
    skyUpper: [0, 0, 0],
    skyTop: [0, 0, 0],
    sunGlow: [0, 0, 0],
    groundHaze: [0, 0, 0],
  };
  linearRgb(palette.horizon, p.horizon);
  linearRgb(palette.horizonAway, p.horizonAway);
  linearRgb(palette.skyLow, p.skyLow);
  linearRgb(palette.skyUpper, p.skyUpper);
  linearRgb(palette.skyTop, p.skyTop);
  linearRgb(palette.sunGlow, p.sunGlow);
  linearRgb(palette.groundHaze, p.groundHaze);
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

/**
 * The painted gradient (the Phase 1 dome's) in a direction of height `dy`, azimuth cosine
 * `cosAz` from the sun and cosine `cosSun` to the sun: mixed in gamma space, as a painter
 * blends, the warm band reaching higher on the sun's side, with the sun's glow. Above the
 * horizon only.
 */
export function paintedTarget(p: PaintedSky, dy: number, cosAz: number, cosSun: number, out: Rgb): Rgb {
  let sunward = cosAz * 0.5 + 0.5;
  sunward *= sunward;
  const e = Math.max(dy, 0);
  const low = mix(0.07, 0.12, sunward);
  const a = smoothstep(0, low, e);
  const b = smoothstep(low * 0.8, 0.26, e);
  const t = smoothstep(0.18, 0.6, e);
  const s = Math.max(cosSun, 0);
  const glow = Math.min(Math.max(0.45 * Math.pow(s, 6) + 0.55 * Math.pow(s, 80), 0), 1);
  for (let c = 0; c < 3; c++) {
    let v = Math.sqrt(mix(p.horizonAway[c]!, p.horizon[c]!, sunward));
    v = mix(v, Math.sqrt(p.skyLow[c]!), a);
    v = mix(v, Math.sqrt(p.skyUpper[c]!), b);
    v = mix(v, Math.sqrt(p.skyTop[c]!), t);
    out[c] = mix(v * v, p.sunGlow[c]!, glow);
  }
  return out;
}

/** The art-direction grade's settings (the palette's; rewritten in place on a palette change). */
export interface SkyGrade {
  horizonPull: number;
  topPull: number;
  saturation: number;
  contrast: number;
}

/**
 * The art-direction grade, written into `L`: the physical radiance with its hue pulled towards
 * the painted `target`'s by the palette's pull (horizon to top over SKY_GRADE_TOP_ELEVATION)
 * and its luminance kept; its saturation scaled (the luminance kept); and its luminance range
 * compressed about 1 by the palette's contrast (L^contrast: the darks lift as painted). Every
 * step keeps the order of luminances. The display's shoulder ({@link shoulderSky}) follows.
 */
export function gradeSky(L: Rgb, target: Readonly<Rgb>, dy: number, grade: SkyGrade): Rgb {
  const lum = luminance(L);
  const scale = lum / Math.max(luminance(target), 1e-6);
  const pull = mix(grade.horizonPull, grade.topPull, smoothstep(0, SKY_GRADE_TOP_ELEVATION, Math.max(dy, 0)));
  for (let c = 0; c < 3; c++) L[c] = mix(L[c]!, target[c]! * scale, pull);
  const range = Math.pow(Math.max(lum, 1e-6), grade.contrast - 1);
  for (let c = 0; c < 3; c++) L[c] = Math.max(lum + (L[c]! - lum) * grade.saturation, 0) * range;
  return L;
}

/**
 * The grade's last step, keeping the sky in the display's range without bleaching its hue: the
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

/** The grade's shoulder: the identity up to SKY_GRADE_SHOULDER, then an exponential roll-off towards 1. */
export function skyShoulder(x: number): number {
  const k = SKY_GRADE_SHOULDER;
  return x <= k ? x : k + (1 - k) * (1 - Math.exp(-(x - k) / (1 - k)));
}

/**
 * Everything the sky view is drawn from: the model, the art direction and the sun's elevation.
 * Its parts are rewritten in place on a palette change ({@link skyViewInputs}' `out`) and its
 * `sunY` when the sun moves.
 */
export interface SkyViewInputs {
  readonly model: AtmosphereModel;
  readonly painted: PaintedSky;
  readonly grade: SkyGrade;
  /** The palette's sun intensity. */
  sunIntensity: number;
  /** Sine of the sun's elevation. */
  sunY: number;
}

/** The sky view's inputs from a palette: written into `out` when given (allocating nothing), else into new ones. */
export function skyViewInputs(palette: AtmospherePalette, sunY: number, out?: SkyViewInputs): SkyViewInputs {
  const inputs: SkyViewInputs = out ?? {
    model: atmosphereModel(palette),
    painted: paintedSky(palette),
    grade: { horizonPull: 0, topPull: 0, saturation: 0, contrast: 0 },
    sunIntensity: 0,
    sunY: 0,
  };
  if (out) {
    atmosphereModel(palette, out.model);
    paintedSky(palette, out.painted);
  }
  inputs.grade.horizonPull = palette.skyHorizonPull;
  inputs.grade.topPull = palette.skyTopPull;
  inputs.grade.saturation = palette.skySaturation;
  inputs.grade.contrast = palette.skyContrast;
  inputs.sunIntensity = palette.sunIntensity;
  inputs.sunY = sunY;
  return inputs;
}

const target: Rgb = [0, 0, 0];
const horizonL: Rgb = [0, 0, 0];

/**
 * The graded sky's radiance (linear, before exposure) in a direction of height `dy` and azimuth
 * cosine `cosAz` from the sun: what one sky-view texel holds (without the display's shoulder
 * when `shoulder` is false). Below the horizon the physical sky
 * is not drawn: the horizon's haze fades into the painted ground haze, at the horizon's
 * brightness, so it follows the sun.
 */
export function skyViewRadiance(inputs: SkyViewInputs, trans: Lut, ms: Lut, dy: number, cosAz: number, out: Rgb, shoulder = true): Rgb {
  const { model: m, painted: p, sunIntensity, sunY } = inputs;
  const sx = Math.sqrt(Math.max(1 - sunY * sunY, 0));
  const r = m.bottomRadius + ATMOSPHERE_VIEW_ALTITUDE_KM;
  const y = Math.max(dy, 0);
  const horizontal = Math.sqrt(Math.max(1 - y * y, 0));
  const sinAz = Math.sqrt(Math.max(1 - cosAz * cosAz, 0));
  const dx = horizontal * cosAz;
  const dz = horizontal * sinAz;
  marchRay(m, trans, ms, r, dx, y, dz, sx, sunY, 0, ATMOSPHERE_SKY_VIEW_STEPS, marchOut);
  for (let c = 0; c < 3; c++) out[c] = marchOut.radiance[c]! * sunIntensity;
  const cosSun = dx * sx + y * sunY;
  paintedTarget(p, y, cosAz, cosSun, target);
  gradeSky(out, target, y, inputs.grade);
  if (shoulder) shoulderSky(out);
  if (dy >= 0) return out;
  // Below the horizon: the painted ground haze at the horizon's luminance (Phase 1's dome).
  horizonL[0] = out[0];
  horizonL[1] = out[1];
  horizonL[2] = out[2];
  const below = -dy;
  const scale = luminance(horizonL) / Math.max(luminance(target), 1e-6);
  const fade = smoothstep(0, 0.004, below);
  const deep = smoothstep(0, 0.25, below);
  for (let c = 0; c < 3; c++) {
    const haze = mix(Math.sqrt(p.horizonAway[c]!), Math.sqrt(p.groundHaze[c]!), 0.35);
    let g = mix(haze, Math.sqrt(p.groundHaze[c]!), deep);
    g = g * g * scale;
    out[c] = mix(horizonL[c]!, g, fade);
  }
  return out;
}

const texel: Rgb = [0, 0, 0];

/** The sky-view table: one graded radiance per (azimuth from the sun, elevation). */
export function fillSkyViewLut(inputs: SkyViewInputs, trans: Lut, ms: Lut, lut: Lut): Lut {
  for (let j = 0; j < lut.height; j++) {
    for (let i = 0; i < lut.width; i++) {
      skyViewDirection(i / (lut.width - 1), j / (lut.height - 1), pair);
      skyViewRadiance(inputs, trans, ms, pair[0], pair[1], texel);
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
  const flat = Math.max(Math.hypot(d[0], d[2]), 1e-4);
  const flatSun = Math.max(Math.hypot(sun[0], sun[2]), 1e-4);
  const cosAz = (d[0] * sun[0] + d[2] * sun[2]) / (flat * flatSun);
  skyViewUnitCoords(d[1], cosAz, pair);
  return sampleLut(lut, toTexCoord(pair[0], lut.width), toTexCoord(pair[1], lut.height), out);
}
