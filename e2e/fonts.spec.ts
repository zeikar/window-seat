import { expect, test } from '@playwright/test';
import { nextStop } from '../src/world/line';
import { RENDER_WAIT } from './timing';
import { postersPrinted, SMALL_VIEWPORT, waitFrames } from './views';

// The station-name font subset is fetched from the build under /window-seat/ at startup and
// becomes a usable face for the characters the name generator produces.
test('loads the station-name font subset under /window-seat/', async ({ page }) => {
  const fontResponse = page.waitForResponse((response) => /station-names.*\.woff2$/.test(response.url()));
  await page.goto('./');

  const response = await fontResponse;
  expect(response.status()).toBe(200);
  expect(new URL(response.url()).pathname).toMatch(/^\/window-seat\/assets\/station-names-[\w-]+\.woff2$/);

  await expect
    .poll(() =>
      page.evaluate(async () => {
        await document.fonts.ready;
        const face = [...document.fonts].find((f) => f.family.replace(/"/g, '') === 'Window Seat Station');
        return face?.status ?? 'missing';
      }),
    )
    .toBe('loaded');
  expect(await page.evaluate(() => document.fonts.check('700 32px "Window Seat Station"', '浜ノ原はまのはらHamanohara'))).toBe(
    true,
  );
});

// One lost request once left every name board blank for the visit (#278).
test('a refused font is asked for again, and the name board paints itself, in a paused ride too', async ({ page }) => {
  await page.setViewportSize(SMALL_VIEWPORT);
  let asked = 0;
  // The second is answered once the blank board has been seen, however slow the machine.
  let answer = (): void => undefined;
  const seenBlank = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/station-names*.woff2', async (route) => {
    if (++asked === 1) return route.abort();
    await seenBlank;
    return route.continue();
  });
  const refused = page.waitForEvent('requestfailed', (request) => /station-names.*\.woff2$/.test(request.url()));
  await page.goto(`./?seed=7&freeze=${nextStop(7, 0).stop}`);
  await refused;
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 0, null, RENDER_WAIT);
  await postersPrinted(page);
  await waitFrames(page, 2);
  await page.keyboard.press('Space');
  const seen = () => page.evaluate(() => ({ paused: window.__windowSeat!.paused, frames: window.__windowSeat!.frames, picture: window.__windowSeat!.frameDigest().digest }));
  const blank = await seen();
  expect(blank.paused).toBe(true);
  await expect.poll(() => asked, RENDER_WAIT).toBe(2);
  answer();
  // One more frame, with the name on the board.
  await expect.poll(async () => (await seen()).frames, RENDER_WAIT).toBe(blank.frames + 1);
  expect((await seen()).picture).not.toBe(blank.picture);
  expect(await page.evaluate(() => [...document.fonts].map((f) => f.status))).toEqual(Array(4).fill('loaded'));
});

// The carriage's advertisements (#285) are set in three subsets of their own.
test('the advertisements hang wordless while a face of theirs is missing, and print themselves when it comes, in a paused ride too', async ({ page }) => {
  await page.setViewportSize(SMALL_VIEWPORT);
  const asked: Record<string, number> = {};
  let answer = (): void => undefined;
  const seenWordless = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/poster-*.woff2', async (route) => {
    const { pathname } = new URL(route.request().url());
    const name = /^\/window-seat\/assets\/poster-([a-z]+)-[\w-]+\.woff2$/.exec(pathname)?.[1] ?? pathname;
    asked[name] = (asked[name] ?? 0) + 1;
    if (name !== 'mincho') return route.continue();
    if (asked[name] === 1) return route.abort();
    await seenWordless;
    return route.continue();
  });
  const refused = page.waitForEvent('requestfailed', (request) => request.url().includes('poster-mincho'));
  await page.goto('./?seed=7&freeze=500');
  await refused;
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
  // Printed at their full size, without the words.
  await page.waitForFunction(() => window.__windowSeat!.posters.texels === 240, null, RENDER_WAIT);
  await page.keyboard.press('Space');
  /** The strip of picture over the window: how it changes along its rows, more so with type on the sheets. */
  const strip = () =>
    page.evaluate(() => {
      const h = window.__windowSeat!;
      const lumas = (y: number): number[] => h.readPixels(Array.from({ length: 320 }, (_, i): [number, number] => [(i + 0.5) / 320, y])).map((p) => p[0] + p[1] + p[2]);
      return { printed: h.posters.printed, paused: h.paused, change: [0.02, 0.03, 0.04, 0.05].flatMap((y) => lumas(y).map((l, i, all) => Math.abs(l - (all[i - 1] ?? l)))).reduce((sum, d) => sum + d, 0) };
    });
  const wordless = await strip();
  expect(wordless).toMatchObject({ printed: false, paused: true });
  // The missing one may have been asked for again by now, after 5 s, and waits for its answer.
  expect(asked).toMatchObject({ gothic: 1, round: 1 });
  answer();
  await postersPrinted(page);
  const words = await strip();
  expect(words.paused).toBe(true);
  expect(words.change).toBeGreaterThan(wordless.change * 1.1);
  // Those that came are not asked for again.
  expect(asked).toEqual({ gothic: 1, mincho: 2, round: 1 });
});

// A slow line neither fails nor brings a face.
test('the advertisements are printed at their full size while a face of theirs is only slow, and with their words when it comes', async ({ page }) => {
  await page.setViewportSize(SMALL_VIEWPORT);
  let answer = (): void => undefined;
  const seenWordless = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/poster-mincho*.woff2', async (route) => {
    await seenWordless;
    return route.continue();
  });
  // The page's load event waits for the face too.
  await page.goto('./?seed=7&freeze=500', { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__windowSeat?.posters.texels === 240, null, RENDER_WAIT);
  expect(await page.evaluate(() => window.__windowSeat!.posters.printed)).toBe(false);
  answer();
  await postersPrinted(page);
});

// Six of them have a figure (#291), drawn by a chunk of its own.
test('the advertisements hang on plain grounds while their figures’ drawings do not load, and with the figures when they do, in a paused ride too', async ({ page, baseURL }) => {
  await page.setViewportSize(SMALL_VIEWPORT);
  const asked: string[] = [];
  let answer = (): void => undefined;
  const seenGround = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/figures-*.js*', async (route) => {
    asked.push(new URL(route.request().url()).origin);
    if (asked.length === 1) return route.abort();
    await seenGround;
    return route.continue();
  });
  const warned: string[] = [];
  page.on('console', (message) => void (message.type() === 'warning' && message.text().includes('advertisements') && warned.push(message.text())));
  await page.goto('./?seed=4&freeze=500');
  await page.waitForFunction(() => window.__windowSeat?.posters.texels === 240, null, RENDER_WAIT);
  await page.keyboard.press('Space');
  /** The colours of the ramune, over the left of the window, and of the day ticket, over the right. */
  const seen = () =>
    page.evaluate(() => {
      const h = window.__windowSeat!;
      const sheet = (x: number): string => h.readPixels(Array.from({ length: 48 }, (_, i): [number, number] => [x + (i % 12) * 0.004, 0.015 + Math.floor(i / 12) * 0.012])).join();
      return { posters: h.posters, paused: h.paused, ramune: sheet(0.31), dayTicket: sheet(0.65) };
    });
  const ground = await seen();
  expect(ground.paused).toBe(true);
  expect(ground.posters.printed).toBe(false);
  expect(ground.posters.sheets.slice(7, 11)).toEqual(['ramune', expect.any(String), expect.any(String), 'dayTicket']);
  expect(warned).toEqual([expect.stringContaining('figures did not load')]);
  // Asked for again some seconds after it failed (LOAD_RETRY), and only then printed: each has a wait of its own.
  const come = page.waitForEvent('requestfinished', { predicate: (request) => /figures-.*\.js/.test(request.url()), ...RENDER_WAIT });
  answer();
  await come;
  await postersPrinted(page);
  const figures = await seen();
  expect(figures.paused).toBe(true);
  expect(figures.ramune).not.toBe(ground.ramune);
  expect(figures.dayTicket).not.toBe(ground.dayTicket);
  expect(asked).toEqual(Array(2).fill(new URL(baseURL!).origin));
});
