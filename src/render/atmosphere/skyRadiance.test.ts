import { describe, expect, it } from 'vitest';
import {
  ATMOSPHERE_BOTTOM_RADIUS_KM,
  ATMOSPHERE_SKY_VIEW_LUT,
  ATMOSPHERE_VIEW_ALTITUDE_KM,
  SKY_GRADE_SHOULDER,
  SKY_STOPS_DEG,
} from '../../config';
import { GOLDEN_HOUR, type Palette } from '../../palette';
import {
  airOf,
  createLut,
  fillSkyViewLut,
  linearRgb,
  lookupSky,
  luminance,
  shoulderSky,
  skyShoulder,
  skyViewDirection,
  skyViewInputs,
  skyViewRadiance,
  skyViewUnitCoords,
  transmittance,
  type Rgb,
} from './skyRadiance';

const DEG = Math.PI / 180;
const R = ATMOSPHERE_BOTTOM_RADIUS_KM;

/** Earth's clear air: every scale 1. */
const EARTH = { rayleighScale: 1, mieScale: 1, ozoneScale: 1 };
const earth = airOf(EARTH);

// sRGB bytes as the screen shows a linear colour (linear tone mapping: a clamp), and their hue
// and chroma, as e2e/look.spec.ts measures them.
const srgb = (c: Readonly<Rgb>): number[] =>
  c.map((v) => {
    const x = Math.min(Math.max(v, 0), 1);
    return Math.round((x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055) * 255);
  });
const hue = ([r = 0, g = 0, b = 0]: number[]): number => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
};
const chroma = (p: number[]): number => Math.max(...p) - Math.min(...p);

/** The sun's direction for an azimuth and elevation (degrees), as toon.ts's sunDirection. */
const sunAt = (azDeg: number, elDeg: number): [number, number, number] => [
  Math.sin(azDeg * DEG) * Math.cos(elDeg * DEG),
  Math.sin(elDeg * DEG),
  -Math.cos(azDeg * DEG) * Math.cos(elDeg * DEG),
];
/** A view direction: `yawDeg` from straight out of the window (-z) towards +x, `elDeg` up. */
const viewAt = (yawDeg: number, elDeg: number): [number, number, number] => sunAt(yawDeg, elDeg);

describe('transmittance', () => {
  it('mirrors the integral within 2% of reference values', () => {
    // Zenith from the ground: exact for exponential layers to the top at 100 km, and the ozone
    // tent's area (its peak absorption × its half-width).
    // Horizontal from the ground, Rayleigh and Mie only: Chapman's grazing-incidence function,
    // τ = βH·sqrt(πR / 2H)·(1 + H / 8R).
    // Slanted rays: a straight-line trapezoid integral of 200 000 steps (computed apart from this
    // code, recorded here).
    const references: { what: string; r: number; zenithDeg: number; T: Rgb; ozone?: boolean }[] = [
      { what: 'zenith', r: R, zenithDeg: 0, T: [0.94036, 0.86762, 0.76231] },
      { what: '60° from the zenith', r: R, zenithDeg: 60, T: [0.88478, 0.75386, 0.58228] },
      { what: '80° from the zenith', r: R, zenithDeg: 80, T: [0.71294, 0.45938, 0.22163] },
      { what: 'the horizon', r: R, zenithDeg: 90, T: [0.10643, 0.0095798, 0.000052071] },
      { what: 'the horizon from 1 km up', r: R + 1, zenithDeg: 90, T: [0.16943, 0.019635, 0.00020573] },
      { what: '5° above the horizontal from 5 km up', r: R + 5, zenithDeg: 85, T: [0.71432, 0.4354, 0.23482] },
    ];
    for (const ref of references) {
      const T = transmittance(earth, ref.r - R, Math.cos(ref.zenithDeg * DEG), [0, 0, 0]);
      for (let c = 0; c < 3; c++) expect(Math.abs(T[c]! / ref.T[c]! - 1), `${ref.what}, channel ${c}: ${T}`).toBeLessThan(0.02);
    }
    // Chapman, without ozone.
    const air = airOf({ ...EARTH, ozoneScale: 0 });
    const chapman = (beta: number, H: number): number => beta * H * Math.sqrt((Math.PI * R) / (2 * H)) * (1 + H / (8 * R));
    const T = transmittance(air, 0, 0, [0, 0, 0]);
    for (let c = 0; c < 3; c++) {
      const expected = chapman(air.rayleigh[c]!, 8) + chapman(air.mie, 1.2);
      expect(Math.abs(T[c]! / Math.exp(-expected) - 1), `horizontal, channel ${c}`).toBeLessThan(0.02);
    }
  });

  it('is none where the ground is in the way', () => {
    expect(transmittance(earth, ATMOSPHERE_VIEW_ALTITUDE_KM, Math.sin(-2 * DEG), [1, 1, 1])).toEqual([0, 0, 0]);
  });
});

describe('sky radiance', () => {
  /**
   * Luminance along a fixed elevation from opposite the sun (180°) to the sun's azimuth (0°):
   * the painted sky's before the display's shoulder, or (`shown`) after it.
   */
  function sweep(palette: Palette, sunElDeg: number, elDeg: number, shown = false): number[] {
    const inputs = skyViewInputs(palette, Math.sin(sunElDeg * DEG));
    const out: Rgb = [0, 0, 0];
    const ls: number[] = [];
    for (let az = 180; az >= 0; az -= 5) ls.push(luminance(skyViewRadiance(inputs, Math.sin(elDeg * DEG), Math.cos(az * DEG), out, shown)));
    return ls;
  }

  it('rises monotonically towards the sun’s azimuth at a fixed elevation', () => {
    for (const sunEl of [9, 12]) {
      for (const el of [0.5, 2, 10, 30, 60]) {
        const where = (i: number): string => `sun ${sunEl}° up, ${el}° up, ${180 - 5 * i}° from the sun`;
        const ls = sweep(GOLDEN_HOUR, sunEl, el);
        for (let i = 1; i < ls.length; i++) expect(ls[i], where(i)).toBeGreaterThan(ls[i - 1]!);
        expect(ls[ls.length - 1]!).toBeGreaterThan(ls[0]! * 1.1);
        // As displayed, through the shoulder that keeps the glow golden (it caps the brightest
        // channel, so a more golden texel can show a little less luminance than a paler one):
        // still brighter towards the sun.
        const shown = sweep(GOLDEN_HOUR, sunEl, el, true);
        expect(shown[shown.length - 1]!, where(shown.length - 1)).toBeGreaterThan(shown[0]! * 1.1);
      }
    }
  });

  it('is the palette’s own colours at their heights, away from the sun and towards it, with no glow', () => {
    const inputs = skyViewInputs({ ...GOLDEN_HOUR, skyGlow: 0 }, Math.sin(12 * DEG));
    const out: Rgb = [0, 0, 0];
    SKY_STOPS_DEG.forEach((deg, i) => {
      for (const [cos, colours] of [[-1, GOLDEN_HOUR.skyAway], [1, GOLDEN_HOUR.skySunward]] as const) {
        skyViewRadiance(inputs, Math.sin(deg * DEG), cos, out, false);
        const wanted = linearRgb(colours[i]!);
        for (let c = 0; c < 3; c++) expect(out[c], `${deg}° up, cos ${cos}, channel ${c}`).toBeCloseTo(wanted[c]!, 5);
      }
    });
  });

  it('keeps golden hour’s warm horizon and blue-violet upper sky, with the sun at 22°/9° and at 60°/12°', () => {
    // As e2e/look.spec.ts samples them: the horizon 0.5° up across the 16:9 view (x 0.2, 0.5,
    // 0.8: 26° either side of straight out), and the sky 50° up out of the window and turned
    // 60° either way.
    for (const [az, el] of [
      [22, 9],
      [60, 12],
    ] as const) {
      const inputs = skyViewInputs(GOLDEN_HOUR, Math.sin(el * DEG));
      const sv = fillSkyViewLut(inputs, createLut(ATMOSPHERE_SKY_VIEW_LUT.width, ATMOSPHERE_SKY_VIEW_LUT.height));
      const sun = sunAt(az, el);
      for (const yaw of [-26.4, 0, 26.4]) {
        const p = srgb(lookupSky(sv, viewAt(yaw, 0.5), sun, [0, 0, 0]));
        expect(p[0]!, `sun ${az}/${el}, horizon at yaw ${yaw}: ${p}`).toBeGreaterThan(p[2]!);
        expect(chroma(p), `sun ${az}/${el}, horizon at yaw ${yaw}: ${p}`).toBeGreaterThan(40);
      }
      for (const yaw of [-60, 0, 60]) {
        for (const up of [42, 50, 58]) {
          const p = srgb(lookupSky(sv, viewAt(yaw, up), sun, [0, 0, 0]));
          const where = `sun ${az}/${el}, ${up}° up at yaw ${yaw}: ${p}`;
          expect(hue(p), where).toBeGreaterThan(215);
          expect(hue(p), where).toBeLessThan(255);
          expect(chroma(p), where).toBeGreaterThan(60);
        }
      }
    }
  });

  it('stays within the display’s range, its glow golden round the sun, and fades below the horizon to the painted ground haze', () => {
    const inputs = skyViewInputs(GOLDEN_HOUR, Math.sin(9 * DEG));
    const out: Rgb = [0, 0, 0];
    for (let az = 0; az <= 180; az += 15) {
      for (let el = -20; el <= 90; el += 5) {
        skyViewRadiance(inputs, Math.sin(el * DEG), Math.cos(az * DEG), out);
        expect(Math.max(...out)).toBeLessThanOrEqual(1);
        expect(Math.min(...out)).toBeGreaterThanOrEqual(0);
      }
    }
    // Just beside the sun: orange, not bleached to white.
    const glow = srgb(skyViewRadiance(inputs, Math.sin(9 * DEG), Math.cos(4 * DEG), out));
    expect(glow[0]).toBeGreaterThan(245);
    expect(chroma(glow), `${glow}`).toBeGreaterThan(80);
    expect(hue(glow), `${glow}`).toBeLessThan(45);
    // Well below the horizon: the painted ground haze's hue.
    const below = srgb(skyViewRadiance(inputs, Math.sin(-15 * DEG), Math.cos(90 * DEG), out));
    const haze = [16, 8, 0].map((shift) => (GOLDEN_HOUR.groundHaze >> shift) & 255);
    expect(Math.abs(hue(below) - hue(haze)), `${below} against ${haze}`).toBeLessThan(10);
  });
});

describe('the sky’s shoulder', () => {
  it('rolls the brightest channel off towards 1, keeping the hue', () => {
    const bright: Rgb = [3, 1.5, 0.6];
    shoulderSky(bright);
    expect(Math.max(...bright)).toBeLessThan(1);
    expect(bright[1] / bright[0]).toBeCloseTo(0.5, 10);
    expect(skyShoulder(SKY_GRADE_SHOULDER * 0.9)).toBe(SKY_GRADE_SHOULDER * 0.9);
    expect(skyShoulder(100)).toBeLessThanOrEqual(1);
    expect(skyShoulder(1.2)).toBeGreaterThan(skyShoulder(1.1));
  });
});

describe('the sky-view table', () => {
  it('maps a view to the table and back, crowding texels at the horizon and towards the sun', () => {
    const xy: [number, number] = [0, 0];
    const back: [number, number] = [0, 0];
    for (const dy of [-1, -0.3, -1e-4, 0, 1e-4, 0.2, 1]) {
      for (const cosAz of [1, 0.9, 0, -0.7, -1]) {
        skyViewUnitCoords(dy, cosAz, xy);
        skyViewDirection(xy[0], xy[1], back);
        expect(back[0]).toBeCloseTo(dy, 9);
        expect(back[1]).toBeCloseTo(cosAz, 9);
      }
    }
    // The first row above the horizon is within 0.05° of it.
    const H = ATMOSPHERE_SKY_VIEW_LUT.height;
    skyViewDirection(0, (Math.floor(H / 2) + 0) / (H - 1), back);
    expect(Math.asin(back[0]) / DEG).toBeLessThan(0.05);
  });

  it('is seen from the eye’s altitude, inside the air', () => {
    expect(ATMOSPHERE_VIEW_ALTITUDE_KM).toBeGreaterThan(0);
    expect(ATMOSPHERE_VIEW_ALTITUDE_KM).toBeLessThan(0.1);
  });
});
