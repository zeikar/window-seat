import { expect, type Page } from '@playwright/test';
import { PRESETS, type QualityPreset } from '../src/render/quality';
import {
  budgetOverruns,
  EXPECTED_RENDER_TARGETS,
  GRASS_TRIANGLES,
  RENDER_BUDGETS,
  REFERENCE_VIEWS,
  SHAFTS_ADDS,
  TREE_TRIANGLES,
  referenceQuery,
  type RenderMeasure,
  type ReferenceViewName,
} from './budgets';
import { RENDER_WAIT } from './timing';

// The reference views (e2e/budgets.ts) in the browser, for the screenshot, preset and budget
// tests: open one at a preset, check its render budget, and check that frozen frames are
// pixel-identical. Every check draws at 640×360, so they stay cheap on SwiftShader.

/** The size the screenshot, preset and budget tests draw at. */
export const SMALL_VIEWPORT = { width: 640, height: 360 } as const;

/**
 * The size the long resource-count rides draw at (#78): they draw hundreds of frames, and
 * nothing they count depends on the canvas's size (the same 16:9 view, a quarter of
 * SMALL_VIEWPORT's pixels to fill on SwiftShader).
 */
export const COUNTS_VIEWPORT = { width: 320, height: 180 } as const;

/** The six reference views, in REFERENCE_VIEWS' order. */
export const VIEW_NAMES = Object.keys(REFERENCE_VIEWS) as ReferenceViewName[];

/**
 * Collect page errors, console errors, and WebGL and shader messages (three.js reports shader
 * compile and link failures, and the browser WebGL errors, on the console). The driver's
 * performance notes (a read-back stalls the GPU) are not problems.
 */
export function watchProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (/GL Driver Message \(OpenGL, Performance/.test(text)) return;
    if (msg.type() === 'error' || /webgl|shader|program info log|three\./i.test(text)) problems.push(`${msg.type()}: ${text}`);
  });
  return problems;
}

/** Wait until the loop has drawn `count` more frames. */
export async function waitFrames(page: Page, count: number): Promise<void> {
  const frames = await page.evaluate(() => window.__windowSeat!.frames);
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.frames), RENDER_WAIT).toBeGreaterThan(frames + count - 1);
}

/**
 * Open a reference view, frozen, at a preset (`?quality=`; without one, the e2e build's default,
 * Low), and wait until it has settled: a few frames drawn, and the station-name face loaded and
 * painted onto the boards (the repaint happens in the next update, the upload in the next draw).
 */
export async function openView(page: Page, view: ReferenceViewName, preset?: QualityPreset): Promise<void> {
  await page.goto(`./?${referenceQuery(view)}${preset ? `&quality=${preset}` : ''}`);
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
  await expect
    .poll(() => page.evaluate(() => document.fonts.check('700 32px "Window Seat Station"', '駅')), RENDER_WAIT)
    .toBe(true);
  await waitFrames(page, 3);
}

/**
 * The counts of one whole frame drawn now: draw calls and triangles over every pass, the live
 * programs and textures, and the render targets the frame drew into.
 */
export function frameCounts(page: Page): Promise<RenderMeasure> {
  return page.evaluate(() => {
    const h = window.__windowSeat!;
    h.readPixel(0.5, 0.5);
    const { calls, triangles, programs, textures, renderTargets } = h.renderInfo;
    return { calls, triangles, programs, textures, renderTargets };
  });
}

/**
 * The preset is in force, and a frame of the view is within its render budget, drawing into
 * exactly the render targets the preset has now (less the sun shafts' two where the sun is out of
 * their reach, as at the interior close-up: #58). Its sun shadow pass (#55) is counted in the
 * budget's calls: none on a preset without cascades (Low), some on the others, at every view.
 * Its grass's triangles (#64) and its trees' (#97) are held to their own allowances, apart from the factor's.
 * Returns the counts.
 */
export async function expectWithinBudget(page: Page, preset: QualityPreset, view: ReferenceViewName): Promise<RenderMeasure> {
  expect(await page.evaluate(() => window.__windowSeat!.quality.preset)).toBe(preset);
  const counts = await frameCounts(page);
  const { shadowCalls, grassTriangles, treeTriangles, shafts } = await page.evaluate(() => ({
    shadowCalls: window.__windowSeat!.renderInfo.shadowCalls,
    grassTriangles: window.__windowSeat!.renderInfo.grassTriangles,
    treeTriangles: window.__windowSeat!.renderInfo.treeTriangles,
    shafts: window.__windowSeat!.pipeline.shafts,
  }));
  const where = `${preset} at ${view}: ${JSON.stringify({ ...counts, shadowCalls, grassTriangles, treeTriangles, shaftsDrawn: shafts?.drawn ?? null })}`;
  // The grass's triangles (#64) and the trees' (#97) have their own allowances; the factor holds the rest.
  const rest = counts.triangles - grassTriangles - treeTriangles;
  expect(budgetOverruns({ ...counts, triangles: rest }, RENDER_BUDGETS[preset][view]), where).toEqual([]);
  expect(grassTriangles, where).toBeLessThanOrEqual(GRASS_TRIANGLES[preset]);
  expect(treeTriangles, where).toBeLessThanOrEqual(TREE_TRIANGLES[preset]);
  const undrawn = shafts && !shafts.drawn ? SHAFTS_ADDS.renderTargets : 0;
  expect(counts.renderTargets, where).toBe(EXPECTED_RENDER_TARGETS[preset] - undrawn);
  // The shafts draw at every view but the interior close-up, which looks down, away from the sun.
  if (shafts) expect(shafts.drawn, where).toBe(view !== 'interior');
  if (PRESETS[preset].shadows.cascades === 0) expect(shadowCalls, where).toBe(0);
  else {
    expect(shadowCalls, where).toBeGreaterThan(0);
    expect(shadowCalls, where).toBeLessThan(counts.calls);
  }
  return counts;
}

/**
 * Frozen, consecutive frames are pixel-identical: a frame drawn now, the loop's next frames
 * (each running every update with dt = 0), and a frame drawn after them hash alike, byte for
 * byte. Anything that moves without the engine's dt (wind, waves, grain on the wall clock)
 * fails it.
 */
export async function expectFrozenFramesIdentical(page: Page, where: string): Promise<void> {
  const digest = () => page.evaluate(() => window.__windowSeat!.frameDigest());
  const first = await digest();
  await waitFrames(page, 2);
  const second = await digest();
  expect(second, `${where}: two frozen frames differ`).toEqual(first);
}
