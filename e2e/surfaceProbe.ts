import { expect, type Page } from '@playwright/test';

/** How far (linear bytes, per channel) the GPU may draw from the CPU mirror. */
const MIRROR_TOLERANCE = 3;

/**
 * The surface material on the GPU (render/surface.ts), at the page's preset, through the debug
 * handle's probe:
 * - A smooth plastic sphere side-on to the sun shades warm on its lit side and cool (not
 *   grey, not black) on its shadow side, and where the sun's mirror highlight falls, the GGX
 *   specular makes it the brightest of the three, warm with the sun's colour.
 * - The sky light (#54) gives the shadow side the sky's blue: its blue/red ratio is higher than
 *   with the sky light flat (the shadow tint and ambient alone, as before). It is a cool shade
 *   (#128): clearly bluer than it is red, not grey, and not violet, whose red stands over its green.
 * - Flat patches of the carriage's stainless (on and off its stepped highlight) and moquette
 *   (backlit, where its low f0 caps the grazing Fresnel) draw what the CPU mirror, shadeSurface,
 *   shades there, within a few bytes: so the mirror the unit tests test is what the GPU draws.
 */
export async function expectSurfaceProbe(page: Page, where: string): Promise<void> {
  const probe = await page.evaluate(() => window.__windowSeat!.probeSurface());
  const detail = `${where}: ${JSON.stringify(probe)}`;
  const [lr, lg, lb] = probe.lit;
  const [sr, sg, sb] = probe.shadow;
  const [hr, hg, hb] = probe.specular;
  for (const sample of [probe.lit, probe.shadow, probe.specular]) {
    expect(sample, `the probe drew the sphere, ${detail}`).not.toEqual(probe.background);
  }
  expect(sb / Math.max(sr, 1), detail).toBeGreaterThan((lb / Math.max(lr, 1)) * 1.3);
  expect(Math.max(sr, sb), detail).toBeGreaterThan(8);
  expect(lr + lb, detail).toBeGreaterThan(sr + sb);
  expect(sb / Math.max(sr, 1), detail).toBeGreaterThan((hb / Math.max(hr, 1)) * 1.3);
  // Both samples are in the lit band, so the difference is the highlight: clearly brighter, in
  // the channels the lit band leaves room in (red saturates first under the warm sun).
  expect(hg + hb, detail).toBeGreaterThan(lg + lb + 40);
  expect(hr, detail).toBeGreaterThanOrEqual(lr);
  expect(hr, detail).toBeGreaterThan(hb);
  const [fr, , fb] = probe.shadowFlatSky;
  // By a little: the sky lends a tenth of its colour (palette.ts, skyLightChroma).
  expect(sb / Math.max(sr, 1), detail).toBeGreaterThan((fb / Math.max(fr, 1)) * 1.03);
  expect(sb / Math.max(sr, 1), detail).toBeGreaterThan(1.25);
  expect(sr - sg, detail).toBeLessThan(8);

  expect(probe.patches.map((patch) => patch.name)).toEqual(['stainless highlight', 'stainless', 'moquette backlit']);
  for (const { name, drawn, mirrored } of probe.patches) {
    for (let c = 0; c < 3; c++) {
      expect(Math.abs(drawn[c]! - mirrored[c]!), `${name} drawn ${drawn} vs mirrored ${mirrored}, ${where}`).toBeLessThanOrEqual(
        MIRROR_TOLERANCE,
      );
    }
  }
  // Not vacuous: the highlight is in its sample, and stainless is not black.
  const [highlight, plain] = probe.patches;
  expect(highlight!.mirrored[1] - plain!.mirrored[1], detail).toBeGreaterThan(60);
  expect(Math.min(...plain!.mirrored.slice(0, 3)), detail).toBeGreaterThan(60);
}
