import { expect, test, type Page } from '@playwright/test';
import { departStation } from './ride';
import { GPU_SAMPLES_WAIT, RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, postersPrinted, SMALL_VIEWPORT } from './views';

const collectErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
};

test('the frame loop draws continuously', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('./');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(10);
  expect(errors).toEqual([]);
});

test('resizing keeps the canvas on the viewport and the camera aspect at width / height', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('./');
  const canvas = page.locator('#app canvas');
  await expect(canvas).toBeVisible();

  for (const size of [
    { width: 900, height: 500 },
    { width: 480, height: 820 },
    { width: 1366, height: 768 },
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

test('the ride moves on by even steps on a 144 Hz display, and on a 100 Hz one after a hide (#276)', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize(COUNTS_VIEWPORT);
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
      });
  });
  await page.goto('./?quality=low');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(5);
  await departStation(page);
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
    // only, so without its AO (#57): Ultra's GTAO is slow on
    // SwiftShader (its draws are tested by e2e/visualPresets.spec.ts). Frozen at the start of the line,
    // as a ride used to start: a fresh ride now starts at a station (#92), whose frame at
    // Ultra is the heaviest of all. At 640×360 CSS, a 1280×720 buffer: at 2560×1440 a screenshot
    // alone took some 14 s, and on CI the next test's context then hung in its setup (#104).
    await page.setViewportSize(SMALL_VIEWPORT);
    await page.goto('./?seed=7&freeze=0&quality=ultra&ao=0');
    const canvas = page.locator('#app canvas');
    await expect(canvas).toBeVisible();

    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(3);
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.pixelRatio), RENDER_WAIT).toBe(2);

    const viewport = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    const buffer = await canvas.evaluate((el: HTMLCanvasElement) => ({ w: el.width, h: el.height }));
    expect(buffer).toEqual({ w: Math.floor(viewport.w * 2), h: Math.floor(viewport.h * 2) });
    expect(errors).toEqual([]);
  });

  test('each preset draws at its own render scale, and an unknown ?quality= is auto, acting as Medium', async ({ page }) => {
    // Ultra's frames here are 1280×720 at the paddies, with its grass (#64, 1.45 M triangles)
    // vertex-shaded on the CPU by SwiftShader: 60 s was at the edge on CI.
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    // Sizes only: at 640×360 CSS, so Ultra's buffer at 3x is 1280×720 and the switches stay cheap.
    await page.setViewportSize(SMALL_VIEWPORT);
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

test('the GPU timer overlay is absent without ?gpu', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('./');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(0);
  await expect(page.locator('#gpu-timer')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe('the render paths (#46)', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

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
    test.setTimeout(120_000);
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
      { width: 900, height: 500 },
      { width: 480, height: 820 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(size);
      await expect.poll(() => page.evaluate(() => window.__windowSeat!.width)).toBe(size.width);
      // A frame at each size, so its targets are made.
      await page.evaluate(() => window.__windowSeat!.readPixel(0.5, 0.5));
    }
    // Back at the first size: the same frame, the same resources, nothing left behind.
    expect(await counts()).toEqual(before);
    expect(errors).toEqual([]);
  });

  test('both paths and every tone-mapping operator compile and draw', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = pipelineErrors(page);
    // Every path with every operator: the materials' tonemapping_fragment on direct, the final
    // pass's branches on hdr (hdr with linear is the test above). One load and one frame each.
    for (const [query, path] of [
      ['pipeline=direct&tonemap=linear', 'direct'],
      ['pipeline=direct&tonemap=neutral', 'direct'],
      ['pipeline=direct&tonemap=agx', 'direct'],
      ['pipeline=hdr&tonemap=neutral', 'hdr'],
      ['pipeline=hdr&tonemap=agx', 'hdr'],
    ] as const) {
      await page.goto(`./?seed=7&freeze=500&${query}`);
      await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(0);
      expect(await page.evaluate(() => window.__windowSeat!.pipeline.path), query).toBe(path);
      // The sky through the window is drawn: bright and warm on the sun's side, not the clear colour's black.
      const pixel = await page.evaluate(() => window.__windowSeat!.readPixel(0.8, 0.2));
      expect(pixel[0], `${query}: ${pixel}`).toBeGreaterThan(150);
    }
    expect(errors).toEqual([]);
  });
});
