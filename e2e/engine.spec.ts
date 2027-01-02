import { expect, test, type Page } from '@playwright/test';
import { threeToneMapping } from '../src/render/post/toneMapping';
import { departStation } from './ride';
import { GPU_SAMPLES_WAIT, RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, postersPrinted, stopLoop, waitFrames } from './views';

// The engine's own behaviour: its loop, sizes, clock and render paths. Nothing here looks closer at the picture
// than its averages, or one spot of open sky, so all of it is drawn at the smallest size.
test.use({ viewport: COUNTS_VIEWPORT });

const collectErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
};

test('the frame loop draws continuously, and the GPU timer overlay is absent without ?gpu', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('./');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(10);
  await expect(page.locator('#gpu-timer')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('resizing keeps the canvas on the viewport and the camera aspect at width / height', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('./');
  const canvas = page.locator('#app canvas');
  await expect(canvas).toBeVisible();

  // Wider and lower than it began, narrow and high, and larger both ways.
  for (const size of [
    { width: 450, height: 150 },
    { width: 240, height: 410 },
    { width: 683, height: 384 },
  ]) {
    await page.setViewportSize(size);

    await expect
      .poll(async () => {
        const box = await canvas.boundingBox();
        return { width: box?.width, height: box?.height };
      })
      .toEqual(size);

    await expect
      .poll(() =>
        page.evaluate(() => {
          const h = window.__windowSeat;
          return h && { aspect: h.cameraAspect, width: h.width, height: h.height };
        }),
      )
      .toEqual({ aspect: size.width / size.height, width: size.width, height: size.height });

    // The drawing buffer follows the viewport at the (capped) pixel ratio.
    const buffer = await canvas.evaluate((el: HTMLCanvasElement) => ({ w: el.width, h: el.height }));
    const ratio = await page.evaluate(() => window.__windowSeat?.pixelRatio ?? 0);
    expect(ratio).toBeLessThanOrEqual(2);
    expect(buffer).toEqual({ w: Math.floor(size.width * ratio), h: Math.floor(size.height * ratio) });
  }

  expect(errors).toEqual([]);
});

test('no refresh of a 120 Hz display shows an empty canvas after a new size or another preset (#334)', async ({ page }) => {
  const errors = collectErrors(page);
  await page.addInitScript(() => {
    const request = window.requestAnimationFrame.bind(window);
    let [at, seen] = [1000, 0];
    window.requestAnimationFrame = (callback) =>
      request((now) => {
        if (now !== seen) at += 1000 / 120;
        seen = now;
        callback(at);
        // Drawn by the next refresh: none is put off for the GPU (src/debug.ts, paceByTheGpu).
        const gl = document.querySelector<HTMLCanvasElement>('#app canvas')?.getContext('webgl2');
        gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      });
  });
  await page.goto('./?seed=7&quality=low');
  await postersPrinted(page);
  // After the loop's own callback of each refresh: whether a frame was drawn since the canvas was last sized, which empties it.
  // (Read back, a canvas with nothing new on it since it was last shown may come out blank, whatever is on the screen.)
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#app canvas')!;
    const width = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width')!;
    let emptiedAt = -1;
    Object.defineProperty(canvas, 'width', {
      get: () => width.get!.call(canvas) as number,
      set: (value: number) => {
        width.set!.call(canvas, value);
        emptiedAt = window.__windowSeat!.frames;
        log.emptied++;
      },
    });
    const log = { doing: '', refreshes: 0, emptied: 0, empty: [] as string[] };
    Object.assign(window, { __log: log });
    const look = (): void => {
      requestAnimationFrame(look);
      log.refreshes++;
      if (window.__windowSeat!.frames === emptiedAt) log.empty.push(log.doing);
    };
    requestAnimationFrame(look);
  });
  // Some refreshes apart, odd and even in turn, so that some changes meet a refresh that is drawn, and some one that is not.
  const change = (doing: string, refreshes: number) =>
    page.evaluate(
      async ([what, count]) => {
        (window as unknown as { __log: { doing: string } }).__log.doing = what;
        document.querySelector<HTMLElement>(`#settings-quality-${what}`)?.click();
        for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame);
      },
      [doing, refreshes] as const,
    );
  for (let i = 0; i < 12; i++) {
    await page.setViewportSize({ width: 324 + 4 * i, height: 180 });
    await change(`${324 + 4 * i} wide`, 3 + (i % 2));
  }
  for (const [i, preset] of ['medium', 'low', 'medium', 'low'].entries()) await change(preset, 5 + (i % 2));
  const log = await page.evaluate(() => (window as unknown as { __log: { refreshes: number; emptied: number; empty: string[] } }).__log);
  expect(log.refreshes).toBeGreaterThan(40);
  expect(log.emptied).toBeGreaterThanOrEqual(12 + 4);
  expect(log.empty).toEqual([]);
  expect(errors).toEqual([]);
});

test('the ride moves on by even steps on a 144 Hz display, and on a 100 Hz one after a hide (#276)', async ({ page }) => {
  const errors = collectErrors(page);
  // The browser's callbacks come as they do, but are told the times of such a display's refreshes, from the page's start on.
  await page.addInitScript(() => {
    const request = window.requestAnimationFrame.bind(window);
    const display = { hz: 144, at: 1000, seen: 0 };
    let visibility: DocumentVisibilityState = 'visible';
    const set = (state: DocumentVisibilityState): void => {
      visibility = state;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => visibility });
    Object.assign(window, { __display: display, __setVisibility: set });
    window.requestAnimationFrame = (callback) =>
      request((now) => {
        if (now !== display.seen) display.at += 1000 / display.hz;
        display.seen = now;
        callback(display.at);
        // Drawn by the next refresh, as on such a machine: none is put off for the GPU (src/debug.ts, paceByTheGpu).
        const gl = document.querySelector<HTMLCanvasElement>('#app canvas')?.getContext('webgl2');
        gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      });
  });
  await page.goto('./?quality=low');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(5);
  await departStation(page);
  // Where the train is at each refresh is what counts, not what is drawn of it: the sky alone, which takes no time.
  await page.evaluate(() => {
    window.__windowSeat!.setWorldVisible(false);
    window.__windowSeat!.setCarriageVisible(false);
  });
  for (const hz of [144, 100]) {
    const moved = await page.evaluate(
      (rate) =>
        new Promise<number[]>((resolve) => {
          const w = window as unknown as { __display: { hz: number }; __setVisibility(state: string): void };
          const h = window.__windowSeat!;
          if (w.__display.hz !== rate) {
            w.__setVisibility('hidden');
            w.__display.hz = rate;
            w.__setVisibility('visible');
          }
          // The metres moved at each refresh, 0 where nothing was drawn, once the display is known again.
          const steps: number[] = [];
          let distance = Number.NaN;
          let refresh = 0;
          const look = (): void => {
            if (++refresh > 20) steps.push(h.distance - distance);
            distance = h.distance;
            if (steps.length === 60) resolve(steps);
            else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }),
      hz,
    );
    // Every other refresh draws, and every picture is as far on as the one before.
    const label = `${hz} Hz: ${moved.map((m) => m.toFixed(2)).join(' ')}`;
    moved.forEach((m, i) => expect(m > 0, label).toBe(i % 2 === (moved[0]! > 0 ? 0 : 1)));
    const drawn = moved.filter((m) => m > 0);
    expect(Math.max(...drawn) / Math.min(...drawn), label).toBeLessThan(1.02);
  }
  expect(errors).toEqual([]);
});

test('a tab hidden for a long time comes back without the world jumping', async ({ page }) => {
  const errors = collectErrors(page);
  // Stub the page visibility, so the test can hide the tab while the browser keeps drawing.
  await page.addInitScript(() => {
    let visibility: DocumentVisibilityState = 'visible';
    (window as unknown as { __setVisibility(state: DocumentVisibilityState): void }).__setVisibility = (state) => {
      visibility = state;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => visibility });
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => visibility !== 'visible' });
  });
  await page.goto('./');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(5);
  await postersPrinted(page);
  // It starts standing at a station: ride on through the stop first.
  await departStation(page);
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.rideState), RENDER_WAIT).toBe('RUNNING');

  const GRID: [number, number] = [32, 18];
  const hidden = await page.evaluate((grid) => {
    const h = window.__windowSeat!;
    (window as unknown as { __setVisibility(s: string): void }).__setVisibility('hidden');
    return { distance: h.distance, frames: h.frames, speed: Math.max(h.speed, h.targetSpeed), view: h.sampleGrid(...grid) };
  }, GRID);
  expect(hidden.speed).toBeGreaterThan(5);

  // Hidden for 3 s: nothing is drawn and the ride stands still. dt is capped at MAX_DT_S (0.1 s), so
  // a clock that counted the hidden time would jump only about 1.7 m on the first frame back (the
  // cap × the cruise speed): hence the exact comparisons below.
  await page.waitForTimeout(3_000);
  expect(await page.evaluate(() => [window.__windowSeat!.distance, window.__windowSeat!.frames])).toEqual([
    hidden.distance,
    hidden.frames,
  ]);

  // Back again: the first frame drawn carries on from where the ride was.
  const back = await page.evaluate(
    (grid) =>
      new Promise<{ distance: number; frames: number; view: number[] }>((resolve) => {
        const h = window.__windowSeat!;
        const from = h.frames;
        (window as unknown as { __setVisibility(s: string): void }).__setVisibility('visible');
        const check = (): void => {
          if (h.frames > from) resolve({ distance: h.distance, frames: h.frames, view: h.sampleGrid(...grid) });
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }),
    GRID,
  );
  // The engine asked for its frame first, so this is its first frame back. It is drawn with
  // dt = 0: the same distance and the same view as when the tab was hidden.
  expect(back.frames).toBe(hidden.frames + 1);
  expect(back.distance).toBe(hidden.distance);
  const largest = Math.max(...back.view.map((v, i) => Math.abs(v - (hidden.view[i] ?? 0))));
  expect(largest).toBeLessThanOrEqual(2);

  // And the ride carries on.
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.distance), RENDER_WAIT).toBeGreaterThan(back.distance + 1);
  expect(errors).toEqual([]);
});

test.describe('on a 3x display', () => {
  test.use({ deviceScaleFactor: 3 });

  test('the pixel ratio is capped at 2', async ({ page }) => {
    const errors = collectErrors(page);
    // Ultra, the preset whose own cap is the global one (the e2e build starts on Low). Sizes
    // only, so without its effects: Ultra's AO (#57) is slow on
    // SwiftShader (its draws are tested by e2e/visualPresets.spec.ts). Frozen at the start of the line,
    // as a ride used to start: a fresh ride now starts at a station (#92), whose frame at
    // Ultra is the heaviest of all. At 320×180 CSS, a 640×360 buffer: at 2560×1440 a screenshot
    // alone took some 14 s, and on CI the next test's context then hung in its setup (#104).
    await page.goto('./?seed=7&freeze=0&quality=ultra&ao=0&bloom=0&shafts=0');
    const canvas = page.locator('#app canvas');
    await expect(canvas).toBeVisible();

    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(3);
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.pixelRatio), RENDER_WAIT).toBe(2);

    const viewport = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    const buffer = await canvas.evaluate((el: HTMLCanvasElement) => ({ w: el.width, h: el.height }));
    expect(buffer).toEqual({ w: Math.floor(viewport.w * 2), h: Math.floor(viewport.h * 2) });
    // What the address leaves out is out.
    expect(await page.evaluate(() => window.__windowSeat!.pipeline)).toMatchObject({ path: 'hdr', ao: null, bloom: null, shafts: null });
    expect(errors).toEqual([]);
  });

  test('each preset draws at its own render scale, and an unknown ?quality= is auto, acting as Medium', async ({ page }) => {
    const errors = collectErrors(page);
    // Sizes only, and small: Ultra's buffer at 3x is 640×360.
    await page.goto('./?seed=7&freeze=500&quality=unknown');
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(0);
    const canvas = page.locator('#app canvas');
    const state = () =>
      page.evaluate(() => {
        const h = window.__windowSeat!;
        const el = document.querySelector<HTMLCanvasElement>('#app canvas')!;
        return { quality: h.quality, pixelRatio: h.pixelRatio, path: h.pipeline.path, w: el.width, h: el.height };
      });
    const viewport = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    await expect(canvas).toBeVisible();
    // Each switch then draws its one frame, and Ultra's loop none over it.
    await stopLoop(page);

    // The drawing buffer is min(devicePixelRatio, the preset's cap) × the CSS size, at load and
    // after every switch: Q cycles auto, low, medium, high, ultra and back to auto.
    const steps = [
      ['auto', 'medium', 1.25, 'hdr'],
      ['low', 'low', 1, 'direct'],
      ['medium', 'medium', 1.25, 'hdr'],
      ['high', 'high', 1.5, 'hdr'],
      ['ultra', 'ultra', 2, 'hdr'],
      ['auto', 'medium', 1.25, 'hdr'],
    ] as const;
    for (const [i, [choice, preset, ratio, path]] of steps.entries()) {
      if (i > 0) await page.keyboard.press('q');
      expect(await state(), choice).toEqual({
        quality: { choice, preset, dprCap: ratio },
        pixelRatio: ratio,
        path,
        w: Math.floor(viewport.w * ratio),
        h: Math.floor(viewport.h * ratio),
      });
    }
    expect(errors).toEqual([]);
  });
});

test('the GPU timer overlay appears with ?gpu', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('./?gpu');
  const overlay = page.locator('#gpu-timer');
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText(
    /frame \d+\.\d\d ms · avg \d+\.\d\d · worst \d+\.\d\d/,
    GPU_SAMPLES_WAIT,
  );
  expect(errors).toEqual([]);
});

test.describe('the render paths (#46)', () => {
  const pipelineErrors = (page: Page): string[] => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    // Three.js reports shader compile and link failures on the console.
    page.on('console', (msg) => {
      if (msg.type() === 'error' || /shader|program info log/i.test(msg.text())) errors.push(msg.text());
    });
    return errors;
  };

  test('the HDR path draws through the final pass, and resizing reallocates its targets without a leak', async ({ page }) => {
    const errors = pipelineErrors(page);
    await page.goto('./?seed=7&freeze=500&pipeline=hdr');
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
    await postersPrinted(page);
    // SwiftShader has half-float colour targets, so the path is not the fallback.
    expect(await page.evaluate(() => window.__windowSeat!.pipeline)).toMatchObject({ path: 'hdr', samples: 4 });

    const counts = () =>
      page.evaluate(() => {
        const h = window.__windowSeat!;
        h.readPixel(0.5, 0.5);
        return h.renderInfo;
      });
    const before = await counts();
    // The whole frame: the scene and the final pass's one triangle.
    expect(before.calls).toBeGreaterThan(10);

    for (const size of [
      { width: 450, height: 250 },
      { width: 240, height: 410 },
      COUNTS_VIEWPORT,
    ]) {
      await page.setViewportSize(size);
      await expect.poll(() => page.evaluate(() => window.__windowSeat!.width)).toBe(size.width);
      // A frame at each size, so its targets are made.
      await page.evaluate(() => window.__windowSeat!.readPixel(0.5, 0.5));
    }
    // What a frame's update chooses by the view is chosen for this size only once the loop has run.
    await waitFrames(page, 1);
    // Back at the first size: the same frame, the same resources, nothing left behind.
    expect(await counts()).toEqual(before);
    expect(errors).toEqual([]);
  });

  /** The sky through the window is drawn: bright and warm on the sun's side, not the clear colour's black. */
  const expectSky = async (page: Page, where: string): Promise<void> => {
    const pixel = await page.evaluate(() => window.__windowSeat!.readPixel(0.8, 0.2));
    expect(pixel[0], `${where}: ${pixel}`).toBeGreaterThan(150);
  };

  // Every path with every operator (soft, the page's own, is every other test's): on direct each material maps its own
  // output, so each operator compiles them all anew, a page each; on hdr the final pass alone has it, and one page tries them.
  for (const operator of ['linear', 'neutral', 'agx'] as const) {
    test(`the direct path and the ${operator} tone-mapping operator compile and draw`, async ({ page }) => {
      const errors = pipelineErrors(page);
      await page.goto(`./?seed=7&freeze=500&pipeline=direct&tonemap=${operator}`);
      await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(0);
      expect(await page.evaluate(() => window.__windowSeat!.pipeline)).toMatchObject({ path: 'direct', toneMapping: threeToneMapping(operator) });
      await expectSky(page, operator);
      expect(errors).toEqual([]);
    });
  }

  test('the HDR path and every tone-mapping operator compile and draw', async ({ page }) => {
    const errors = pipelineErrors(page);
    await page.goto('./?seed=7&freeze=500&pipeline=hdr&tonemap=neutral');
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(0);
    // From one picture to the next the operator alone changes.
    await stopLoop(page);
    const pictures: string[] = [];
    for (const operator of ['neutral', 'agx', 'linear'] as const) {
      if (operator !== 'neutral') await page.evaluate((name) => window.__windowSeat!.setToneMapping(name), operator);
      expect(await page.evaluate(() => window.__windowSeat!.pipeline)).toMatchObject({ path: 'hdr', toneMapping: threeToneMapping(operator) });
      await expectSky(page, operator);
      pictures.push(await page.evaluate(() => window.__windowSeat!.frameDigest().digest));
    }
    expect(new Set(pictures).size, 'each its own picture').toBe(3);
    expect(errors).toEqual([]);
  });
});
