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

/**
 * Query that draws without the tone mapping's curve and the palette's grade (#59): colours as the
 * light leaves them, clamped. For tests that tell surfaces apart by colour, or hold the light
 * itself, whose bounds were read before either (the picture as shown is held by the baselines,
 * e2e/look.spec.ts's grade test and render/post/grade.test.ts).
 */
export const UNGRADED = 'tonemap=linear&grade=0';

/** The seven reference views, in REFERENCE_VIEWS' order. */
export const VIEW_NAMES = Object.keys(REFERENCE_VIEWS) as ReferenceViewName[];

/**
 * Give the window another size, the page's own loop running or held: a test that must look closely loads and settles
 * its page small, and draws at the size it looks at only the frames it reads.
 */
export async function resizeTo(page: Page, size: { readonly width: number; readonly height: number }): Promise<void> {
  await page.setViewportSize(size);
  await page.waitForFunction(({ width, height }) => window.__windowSeat!.width === width && window.__windowSeat!.height === height, size, { ...RENDER_WAIT, polling: 50 });
}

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

/**
 * Wait until the loop has drawn `count` more frames. The page itself watches for them, once a
 * frame: a poll from the test's side waits up to a second between looks, and each look waits
 * behind the frame being drawn (a second or more at Ultra on CI). Only they are waited for: what
 * the GPU still has to draw before them is through first (a pixel read back).
 */
export async function waitFrames(page: Page, count: number): Promise<void> {
  const frames = await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>('#app canvas')!.getContext('webgl2')!;
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return window.__windowSeat!.frames;
  });
  await page.waitForFunction((n) => window.__windowSeat!.frames >= n, frames + count, RENDER_WAIT);
}

/**
 * Hold the frame loop: no frame is drawn but those the test's own reads draw, until `goOn` lets it run on from there. A frame is
 * a good part of a second on CI's SwiftShader, and every call from the test's side waits behind the one being drawn.
 */
export async function holdLoop(page: Page): Promise<{ goOn(): Promise<void> }> {
  const loop = await page.evaluateHandle(() => {
    const { requestAnimationFrame: ask, cancelAnimationFrame: cancel } = window;
    const held = new Map<number, FrameRequestCallback>();
    // What was held goes by its own number still when it is let go: a ride paused right after must stop its loop by it.
    const asked = new Map<number, number>();
    let last = 0;
    let settle = (): void => undefined;
    const over = new Promise<void>((resolve) => (settle = resolve));
    window.requestAnimationFrame = (callback) => {
      held.set(--last, callback);
      return last;
    };
    window.cancelAnimationFrame = (id) => {
      held.delete(id);
      cancel.call(window, asked.get(id) ?? id);
    };
    // The callback already asked for still comes, once the GPU is through with the last frame: after it, nothing.
    if (ask.call(window, () => settle()) <= 0) settle();
    return {
      over,
      goOn: (): void => {
        window.requestAnimationFrame = ask;
        for (const [id, callback] of held) asked.set(id, window.requestAnimationFrame(callback));
        held.clear();
      },
    };
  });
  await loop.evaluate(({ over }) => over);
  return {
    goOn: async () => {
      await loop.evaluate(({ goOn }) => goOn());
      await loop.dispose();
    },
  };
}

/**
 * Wait until the carriage's advertisements hang with their words and figures, at the preset's size: they are printed in idle moments once
 * those have come, into a texture that is one more until they hang, and then change the picture once. So is what is
 * drawn of the platforms and the villages' machines (#292), into their atlas.
 *
 * No frame is drawn meanwhile: SwiftShader takes far longer over one than the page does over the printing.
 */
export async function postersPrinted(page: Page): Promise<void> {
  // The printing begins after the first picture.
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 1, null, RENDER_WAIT);
  const loop = await holdLoop(page);
  try {
    await page.waitForFunction(() => window.__windowSeat!.posters.printed && window.__windowSeat!.fronts.printed, null, { ...RENDER_WAIT, polling: 50 });
  } finally {
    await loop.goOn();
  }
}

/** The renderer's live resources (the debug handle's `memory`). */
export type Resources = NonNullable<typeof window.__windowSeat>['memory'];

/**
 * Keep the renderer's resources as the ride's very first frame leaves them, for
 * {@link firstFrameResources}. Call before the page is opened.
 */
export async function keepFirstFrameResources(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      request((time) => {
        callback(time);
        const h = window.__windowSeat;
        if (h && h.frames > 0) (window as { __firstFrame?: unknown }).__firstFrame ??= { ...h.memory, frames: h.frames };
      });
  });
}

/** What the first frame left, once it is drawn: every program and texture of the ride (#42), and the geometries in view. */
export async function firstFrameResources(page: Page): Promise<Resources> {
  const kept = await page.waitForFunction(() => (window as { __firstFrame?: Resources & { frames: number } }).__firstFrame, null, RENDER_WAIT);
  const { frames, ...resources } = (await kept.jsonValue())!;
  expect(frames).toBe(1);
  return resources;
}

/**
 * Open a reference view, frozen, at a preset (`?quality=`; without one, the e2e build's default,
 * Low), and wait until it has settled: some frames drawn, the advertisements printed, and the station-name face loaded and
 * painted onto the boards (the repaint happens in the next update, the upload in the next draw).
 * `query` adds to the URL ({@link UNGRADED}).
 */
export async function openView(page: Page, view: ReferenceViewName, preset?: QualityPreset, query = ''): Promise<void> {
  await page.goto(`./?${referenceQuery(view)}${preset ? `&quality=${preset}` : ''}${query && `&${query}`}`);
  await page.waitForFunction(() => document.fonts.check('700 32px "Window Seat Station"', '駅'), null, RENDER_WAIT);
  await postersPrinted(page);
  await waitFrames(page, 2);
}

/**
 * The counts of one whole frame drawn now: draw calls and triangles over every pass, the live
 * programs and textures, and the render targets the frame drew into.
 */
export async function frameCounts(page: Page): Promise<RenderMeasure> {
  await postersPrinted(page);
  return page.evaluate(() => {
    const h = window.__windowSeat!;
    h.readPixel(0.5, 0.5);
    const { calls, triangles, programs, textures, renderTargets } = h.renderInfo;
    return { calls, triangles, programs, textures, renderTargets };
  });
}

/**
 * A frame of the frozen view drawn now, the loop's next two (each running every update with
 * dt = 0), and another drawn after them: the two drawn frames' digests, and the first one's
 * counts and state. All in one call, as each call from the test's side waits behind the frame
 * the loop is drawing (a second or more at Ultra on CI). The advertisements are printed
 * first, as they change the picture once, and the trees still to be painted now, as each may shift an edge in view.
 */
export async function drawFrozen(page: Page) {
  await postersPrinted(page);
  return page.evaluate(async () => {
    const h = window.__windowSeat!;
    h.paintTrees();
    const first = h.frameDigest();
    const { quality, renderInfo, pipeline, skyLight } = h;
    const next = h.frames + 2;
    while (h.frames < next) await new Promise((resolve) => requestAnimationFrame(resolve));
    return { first, second: h.frameDigest(), quality, renderInfo, pipeline, skyLight };
  });
}

/** What {@link drawFrozen} drew. */
export type FrozenView = Awaited<ReturnType<typeof drawFrozen>>;

/**
 * The preset is in force, and the frame drawn is within its render budget, drawing into
 * exactly the render targets the preset has now (less the sun shafts' two where the sun is out of
 * their reach, as at the interior close-up: #58). Its sun shadow pass (#55) is counted in the
 * budget's calls: none on a preset without cascades (Low), some on the others, at every view.
 * Its grass's triangles (#64) and its trees' (#97) are held to their own allowances, apart from the factor's. `more`:
 * the triangles a frame of its own may draw over the view's (MEETING_TRIANGLES).
 */
export function expectWithinBudget({ quality, renderInfo, pipeline: { shafts } }: FrozenView, preset: QualityPreset, view: ReferenceViewName, more = 0): void {
  expect(quality.preset).toBe(preset);
  const { calls, triangles, programs, textures, renderTargets, shadowCalls, grassTriangles, treeTriangles } = renderInfo;
  const counts: RenderMeasure = { calls, triangles, programs, textures, renderTargets };
  const where = `${preset} at ${view}: ${JSON.stringify({ ...counts, shadowCalls, grassTriangles, treeTriangles, shaftsDrawn: shafts?.drawn ?? null })}`;
  // The grass's triangles (#64) and the trees' (#97) have their own allowances; the factor holds the rest.
  const rest = triangles - grassTriangles - treeTriangles;
  expect(budgetOverruns({ ...counts, triangles: rest - more }, RENDER_BUDGETS[preset][view]), where).toEqual([]);
  expect(grassTriangles, where).toBeLessThanOrEqual(GRASS_TRIANGLES[preset]);
  expect(treeTriangles, where).toBeLessThanOrEqual(TREE_TRIANGLES[preset]);
  const undrawn = shafts && !shafts.drawn ? SHAFTS_ADDS.renderTargets : 0;
  expect(renderTargets, where).toBe(EXPECTED_RENDER_TARGETS[preset] - undrawn);
  // The shafts draw at every view but the interior close-up, which looks down, away from the sun.
  if (shafts) expect(shafts.drawn, where).toBe(view !== 'interior');
  if (PRESETS[preset].shadows.cascades === 0) expect(shadowCalls, where).toBe(0);
  else {
    expect(shadowCalls, where).toBeGreaterThan(0);
    expect(shadowCalls, where).toBeLessThan(calls);
  }
}

/**
 * Frozen, consecutive frames are pixel-identical: the frames {@link drawFrozen} drew before and
 * after the loop's hash alike, byte for byte. Anything that moves without the engine's dt (wind,
 * waves on the wall clock) fails it.
 */
export function expectFrozenFramesIdentical({ first, second }: FrozenView, where: string): void {
  expect(second, `${where}: two frozen frames differ`).toEqual(first);
}

/**
 * Stop the frame loop: each read then draws its own frame, and Playwright's screenshot at the test's end
 * (playwright.config.ts) waits behind none. The last frame stays on the canvas.
 *
 * The callback already asked for still comes, once the GPU is through with the last frame, and is waited for: until then the
 * engine holds its loop to be running, and leaves it to that one to draw a resize or a change.
 */
export async function stopLoop(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const ask = window.requestAnimationFrame;
        window.requestAnimationFrame = () => 0;
        // Stopped already, or held: nothing is to come.
        if (ask.call(window, () => resolve()) <= 0) resolve();
      }),
  );
}
