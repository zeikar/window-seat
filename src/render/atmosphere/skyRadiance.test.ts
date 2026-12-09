import { describe, expect, it } from 'vitest';
import {
  ATMOSPHERE_BOTTOM_RADIUS_KM,
  ATMOSPHERE_MULTI_SCATTERING_LUT,
  ATMOSPHERE_SKY_VIEW_LUT,
  ATMOSPHERE_SKY_VIEW_STEPS,
  ATMOSPHERE_TRANSMITTANCE_LUT,
  ATMOSPHERE_VIEW_ALTITUDE_KM,
  SKY_GRADE_SHOULDER,
} from '../../config';
import { GOLDEN_HOUR, type Palette } from '../../palette';
import {
  atmosphereModel,
  createLut,
  fillMultiScatteringLut,
  fillSkyViewLut,
  fillTransmittanceLut,
  gradeSky,
  groundDistance,
  hitsGround,
  lookupSky,
  lookupTransmittance,
  luminance,
  marchRay,
  miePhase,
  newMedium,
  opticalDepth,
  raySphere,
  rayleighPhase,
  sampleMedium,
  shoulderSky,
  skyShoulder,
  skyViewDirection,
  skyViewInputs,
  skyViewRadiance,
  skyViewUnitCoords,
  transmittance,
  transmittanceRMu,
  transmittanceUnitCoords,
  type AtmosphereModel,
  type Rgb,
} from './skyRadiance';

const DEG = Math.PI / 180;
const R = ATMOSPHERE_BOTTOM_RADIUS_KM;

/** Earth's clear air: every scale 1, the physical phase lobes. */
const EARTH = { rayleighScale: 1, mieScale: 1, mieG: 0.8, ozoneScale: 1, groundAlbedo: 0.3, skyBackscatter: 1 };
const earth = atmosphereModel(EARTH);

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

/** The tables for a palette, filled once per palette. */
function tables(palette: Palette) {
  const model = atmosphereModel(palette);
  const trans = fillTransmittanceLut(model, createLut(ATMOSPHERE_TRANSMITTANCE_LUT.width, ATMOSPHERE_TRANSMITTANCE_LUT.height));
  const ms = fillMultiScatteringLut(model, trans, createLut(ATMOSPHERE_MULTI_SCATTERING_LUT.width, ATMOSPHERE_MULTI_SCATTERING_LUT.height));
  return { model, trans, ms };
}
const golden = tables(GOLDEN_HOUR);

/**
 * Hillaire's multiple-scattering term Ψ at radius `r` with the sun at zenith cosine `muS`, by
 * brute force: over a 16 × 16 stratified grid of directions, a uniform march with the exact
 * transmittance integral to the sun, isotropic scattering and the lit ground, then the series of
 * orders summed term by term. Independent of the table's quadratic march and closed form.
 */
function bruteForceMultiScattering(m: AtmosphereModel, r: number, muS: number): Rgb {
  const n = 16;
  const steps = 150;
  const sx = Math.sqrt(Math.max(1 - muS * muS, 0));
  const sample = newMedium();
  const sunT: Rgb = [0, 0, 0];
  const L2 = [0, 0, 0];
  const f = [0, 0, 0];
  for (let a = 0; a < n; a++) {
    for (let b = 0; b < n; b++) {
      const phi = (2 * Math.PI * (a + 0.5)) / n;
      const cosT = 1 - (2 * (b + 0.5)) / n;
      const sinT = Math.sqrt(1 - cosT * cosT);
      const d = [sinT * Math.cos(phi), cosT, sinT * Math.sin(phi)] as const;
      const ground = groundDistance(m, r, cosT);
      const length = ground >= 0 ? ground : raySphere(r, cosT, m.topRadius);
      const dt = length / steps;
      const view = [1, 1, 1];
      const at = (t: number): [number, number] => {
        const px = t * d[0];
        const py = r + t * d[1];
        const ri = Math.hypot(px, py, t * d[2]);
        return [ri, (px * sx + py * muS) / ri];
      };
      for (let i = 0; i < steps; i++) {
        const [ri, mu] = at((i + 0.5) * dt);
        sampleMedium(m, ri - m.bottomRadius, sample);
        if (hitsGround(m, ri, mu)) sunT.fill(0);
        else transmittance(m, ri, mu, 80, sunT);
        for (let c = 0; c < 3; c++) {
          const half = Math.exp((-sample.extinction[c]! * dt) / 2);
          view[c]! *= half;
          const scatter = sample.rayleigh[c]! + sample.mie;
          L2[c]! += (view[c]! * scatter * sunT[c]! * dt) / (4 * Math.PI);
          f[c]! += view[c]! * scatter * dt;
          view[c]! *= half;
        }
      }
      if (ground >= 0) {
        const [ri, mu] = at(ground);
        transmittance(m, ri, mu, 80, sunT);
        for (let c = 0; c < 3; c++) L2[c]! += (view[c]! * sunT[c]! * Math.max(mu, 0) * m.groundAlbedo) / Math.PI;
      }
    }
  }
  const count = n * n;
  return [0, 1, 2].map((c) => {
    const transfer = f[c]! / count;
    let sum = 0;
    let term = L2[c]! / count;
    for (let k = 0; k < 64; k++, term *= transfer) sum += term;
    return sum;
  }) as Rgb;
}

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
      const T = transmittance(earth, ref.r, Math.cos(ref.zenithDeg * DEG));
      for (let c = 0; c < 3; c++) expect(Math.abs(T[c]! / ref.T[c]! - 1), `${ref.what}, channel ${c}: ${T}`).toBeLessThan(0.02);
    }
    // Chapman, without ozone.
    const air = atmosphereModel({ ...EARTH, ozoneScale: 0 });
    const chapman = (beta: number, H: number): number => beta * H * Math.sqrt((Math.PI * R) / (2 * H)) * (1 + H / (8 * R));
    const tau = opticalDepth(air, R, 0);
    for (let c = 0; c < 3; c++) {
      const expected = chapman(air.rayleighScattering[c]!, 8) + chapman(air.mieExtinction, 1.2);
      expect(Math.abs(Math.exp(-tau[c]!) / Math.exp(-expected) - 1), `horizontal, channel ${c}`).toBeLessThan(0.02);
    }
  });

  it('reads back from its table within 2% of the integral, wherever the sun can be seen from', () => {
    const lut = fillTransmittanceLut(earth, createLut(ATMOSPHERE_TRANSMITTANCE_LUT.width, ATMOSPHERE_TRANSMITTANCE_LUT.height));
    const out: Rgb = [0, 0, 0];
    let checked = 0;
    for (const altitude of [0.005, 0.5, 3, 12, 40, 90]) {
      for (let zenith = 0; zenith <= 92; zenith += 2.3) {
        const r = R + altitude;
        const mu = Math.cos(zenith * DEG);
        if (hitsGround(earth, r, mu)) continue;
        const T = transmittance(earth, r, mu);
        // Where under 1% of the light gets through, the table's interpolation in that steep
        // fall-off matters to nothing on screen; compare optical depths there instead.
        lookupTransmittance(earth, lut, r, mu, out);
        for (let c = 0; c < 3; c++) {
          const where = `${altitude} km, ${zenith}° from the zenith, channel ${c}`;
          if (T[c]! > 0.01) expect(Math.abs(out[c]! / T[c]! - 1), where).toBeLessThan(0.02);
          else expect(Math.abs(Math.log(out[c]!) / Math.log(T[c]!) - 1), where).toBeLessThan(0.02);
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(200);
  });

  it('maps altitude and view angle to the table and back', () => {
    const rmu: [number, number] = [0, 0];
    const uv: [number, number] = [0, 0];
    for (const altitude of [0.005, 2, 50]) {
      for (const mu of [1, 0.5, 0.05, 0, -0.01]) {
        const r = R + altitude;
        if (hitsGround(earth, r, mu)) continue;
        transmittanceUnitCoords(earth, r, mu, uv);
        expect(uv[0]).toBeGreaterThanOrEqual(0);
        expect(uv[0]).toBeLessThanOrEqual(1);
        transmittanceRMu(earth, uv[0], uv[1], rmu);
        expect(rmu[0]).toBeCloseTo(r, 6);
        expect(rmu[1]).toBeCloseTo(mu, 5);
      }
    }
  });
});

describe('sky radiance', () => {
  /**
   * Luminance along a fixed elevation from opposite the sun (180°) to the sun's azimuth (0°):
   * the graded sky's before the display's shoulder, or (`shown`) after it.
   */
  function sweep(palette: Palette, t: ReturnType<typeof tables>, sunElDeg: number, elDeg: number, shown = false): number[] {
    const inputs = skyViewInputs(palette, Math.sin(sunElDeg * DEG));
    const out: Rgb = [0, 0, 0];
    const ls: number[] = [];
    for (let az = 180; az >= 0; az -= 5) ls.push(luminance(skyViewRadiance(inputs, t.trans, t.ms, Math.sin(elDeg * DEG), Math.cos(az * DEG), out, shown)));
    return ls;
  }

  it('rises monotonically towards the sun’s azimuth at a fixed elevation', () => {
    for (const sunEl of [9, 12]) {
      for (const el of [0.5, 2, 10, 30, 60]) {
        const where = (i: number): string => `sun ${sunEl}° up, ${el}° up, ${180 - 5 * i}° from the sun`;
        // The sky's luminance, physical and graded (the grade keeps the order of luminances).
        const ls = sweep(GOLDEN_HOUR, golden, sunEl, el);
        for (let i = 1; i < ls.length; i++) expect(ls[i], where(i)).toBeGreaterThan(ls[i - 1]!);
        expect(ls[ls.length - 1]!).toBeGreaterThan(ls[0]! * 1.1);
        // As displayed, through the shoulder that keeps the glow golden (it caps the brightest
        // channel, so a more golden texel can show a little less luminance than a paler one):
        // still brighter towards the sun.
        const shown = sweep(GOLDEN_HOUR, golden, sunEl, el, true);
        expect(shown[shown.length - 1]!, where(shown.length - 1)).toBeGreaterThan(shown[0]! * 1.1);
      }
    }
  });

  it('would brighten opposite the sun too with the physical back lobe, which golden hour leaves out (skyBackscatter)', () => {
    expect(GOLDEN_HOUR.skyBackscatter).toBe(0);
    const physical = { ...GOLDEN_HOUR, skyBackscatter: 1 };
    const ls = sweep(physical, tables(physical), 12, 10);
    // Darkest partway round, about 90° from the sun, as Rayleigh scattering is.
    const darkest = ls.indexOf(Math.min(...ls));
    expect(darkest).toBeGreaterThan(5);
    expect(darkest).toBeLessThan(ls.length - 5);
    // Both phase functions are monotonic in the scattering angle without it.
    for (let c = -1; c < 1; c += 0.05) {
      expect(rayleighPhase(c + 0.05, 0)).toBeGreaterThanOrEqual(rayleighPhase(c, 0));
      expect(miePhase(c + 0.05, 0.8, 0)).toBeGreaterThan(miePhase(c, 0.8, 0));
    }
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
      const sv = fillSkyViewLut(inputs, golden.trans, golden.ms, createLut(ATMOSPHERE_SKY_VIEW_LUT.width, ATMOSPHERE_SKY_VIEW_LUT.height));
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
        skyViewRadiance(inputs, golden.trans, golden.ms, Math.sin(el * DEG), Math.cos(az * DEG), out);
        expect(Math.max(...out)).toBeLessThanOrEqual(1);
        expect(Math.min(...out)).toBeGreaterThanOrEqual(0);
      }
    }
    // Just beside the sun: orange, not bleached to white.
    const glow = srgb(skyViewRadiance(inputs, golden.trans, golden.ms, Math.sin(9 * DEG), Math.cos(4 * DEG), out));
    expect(glow[0]).toBeGreaterThan(245);
    expect(chroma(glow), `${glow}`).toBeGreaterThan(80);
    expect(hue(glow), `${glow}`).toBeLessThan(45);
    // Well below the horizon: the painted ground haze's hue.
    const below = srgb(skyViewRadiance(inputs, golden.trans, golden.ms, Math.sin(-15 * DEG), Math.cos(90 * DEG), out));
    const haze = [16, 8, 0].map((shift) => (GOLDEN_HOUR.groundHaze >> shift) & 255);
    expect(Math.abs(hue(below) - hue(haze)), `${below} against ${haze}`).toBeLessThan(10);
  });

  it('is lit by light scattered more than once, by a bounded share at the zenith and the horizon', () => {
    // The sky's march with the multiple-scattering table against with an empty one (the same
    // phases): Hillaire's model at golden hour's air adds about a quarter to two thirds at the
    // zenith and a third to more than double at the horizon off the sun, the most in blue.
    const none = createLut(golden.ms.width, golden.ms.height);
    const out = { radiance: [0, 0, 0] as Rgb, transfer: [0, 0, 0] as Rgb };
    const r = R + ATMOSPHERE_VIEW_ALTITUDE_KM;
    const share = (d: [number, number, number], sun: [number, number, number]): number[] => {
      const lit = [...marchRay(golden.model, golden.trans, golden.ms, r, ...d, ...sun, ATMOSPHERE_SKY_VIEW_STEPS, out).radiance];
      const single = marchRay(golden.model, golden.trans, none, r, ...d, ...sun, ATMOSPHERE_SKY_VIEW_STEPS, out).radiance;
      return lit.map((v, c) => v / single[c]!);
    };
    for (const sunEl of [9, 12]) {
      const sun = sunAt(0, sunEl);
      const zenith = share([0, 1, 0], sun);
      const side = share(viewAt(90, 1), sun);
      for (let c = 0; c < 3; c++) {
        expect(zenith[c], `sun ${sunEl}°, zenith, channel ${c}: ${zenith}`).toBeGreaterThan(1.15);
        expect(zenith[c], `sun ${sunEl}°, zenith, channel ${c}: ${zenith}`).toBeLessThan(1.9);
        expect(side[c], `sun ${sunEl}°, horizon 90° from the sun, channel ${c}: ${side}`).toBeGreaterThan(1.2);
        expect(side[c], `sun ${sunEl}°, horizon 90° from the sun, channel ${c}: ${side}`).toBeLessThan(2.6);
      }
      // More of it in blue, which scatters most.
      expect(zenith[2]).toBeGreaterThan(zenith[0]!);
    }
  });

  it('reads the multiple-scattering table at the ground within 6% of a brute-force sum of every order', () => {
    // At the table's bottom row (the eye's air), for a low and a high sun: an independent
    // estimate, with uniform steps, the exact transmittance integral and four times the
    // directions, of the second-order radiance L₂ and the transfer f, summed over every order
    // (L₂(1 + f + f² + …)) rather than by the table's closed form. Without the orders past the
    // second, the table would read 9–25% low; with rays from the ground marched through the
    // planet, up to twice too high.
    const { model, ms } = golden;
    for (const i of [19, ms.width - 1]) {
      const muS = (i / (ms.width - 1)) * 2 - 1;
      const reference = bruteForceMultiScattering(model, model.bottomRadius, muS);
      for (let c = 0; c < 3; c++) {
        const table = ms.data[i * 4 + c]!;
        expect(Math.abs(table / reference[c]! - 1), `sun zenith cosine ${muS.toFixed(3)}, channel ${c}: table ${table}, reference ${reference[c]}`).toBeLessThan(0.06);
      }
    }
  });

  it('is lit by light scattered more than once: the multiple-scattering table is positive and grows with the sun', () => {
    const { ms } = golden;
    const at = (i: number, j: number, c: number): number => ms.data[(j * ms.width + i) * 4 + c]!;
    for (let c = 0; c < 3; c++) {
      expect(at(ms.width - 1, 0, c)).toBeGreaterThan(0);
      expect(at(ms.width - 1, 0, c)).toBeGreaterThan(at(ms.width / 2, 0, c));
    }
  });
});

describe('the art-direction grade', () => {
  const grade = { horizonPull: 0.9, topPull: 0.8, saturation: 1, contrast: 1 };

  it('pulls the hue to the painted target and keeps the physical luminance', () => {
    const L: Rgb = [0.2, 0.25, 0.3];
    const lum = luminance(L);
    const target: Rgb = [1, 0.5, 0.2];
    gradeSky(L, target, 0, grade);
    expect(luminance(L)).toBeCloseTo(lum, 10);
    // 90% of the way to the target's chromaticity at the horizon.
    const scale = lum / luminance(target);
    expect(L[0]).toBeCloseTo(0.1 * 0.2 + 0.9 * target[0] * scale, 10);
    // Less high up.
    const high: Rgb = [0.2, 0.25, 0.3];
    gradeSky(high, target, 1, grade);
    expect(high[0]).toBeCloseTo(0.2 * 0.2 + 0.8 * target[0] * scale, 10);
  });

  it('compresses the luminance range about 1 and rolls the brightest channel off towards 1, keeping its hue', () => {
    const dark: Rgb = [0.05, 0.05, 0.05];
    gradeSky(dark, [1, 1, 1], 0.5, { ...grade, contrast: 0.7 });
    expect(dark[0]).toBeCloseTo(0.05 ** 0.7, 10);
    const bright: Rgb = [3, 1.5, 0.6];
    shoulderSky(gradeSky(bright, [2, 1, 0.4], 0, { ...grade, horizonPull: 0 }));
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
