import { expect, test, type Page } from '@playwright/test';
import { MAX_DT_S } from '../src/config';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, stopLoop, watchProblems } from './views';

// The page's own two reloads bring the rider back to where they were (#342; src/comeback.ts, index.html): the sound's that
// could not be fetched, and the one of a page without a picture. Any other load starts as it always did.

test.use({ viewport: COUNTS_VIEWPORT });

const drawn = (page: Page) => page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 0, null, RENDER_WAIT);
const ride = (page: Page) =>
  page.evaluate(() => {
    const { distance, targetSpeed, paused, frames, time, day, weather } = window.__windowSeat!;
    return { distance, frames, left: { targetSpeed, paused, auto: time.auto, hour: day.from, weather: weather.choice }, rain: weather.rain };
  });
const kept = (page: Page) => page.evaluate(() => ({ url: location.search, choices: { ...localStorage }, session: { ...sessionStorage } }));
/** Press what reloads the page, and wait for the page that follows. Returns where the ride was at the press, but for a frame. */
async function reloads(page: Page, button: string): Promise<number> {
  const pressed = await page.evaluate((selector) => {
    Object.assign(window, { __before: true });
    setTimeout(() => document.querySelector<HTMLElement>(selector)!.click());
    return window.__windowSeat?.distance ?? 0;
  }, button);
  await expect.poll(() => page.evaluate(() => '__before' in window).catch(() => true), RENDER_WAIT).toBe(false);
  return pressed;
}

test('“Reload for sound” in mid-ride goes on at the same place, hour, weather and speed, once, and changes no choice', async ({ page }) => {
  await page.route(/RideSound/, (route) => route.fulfill({ status: 404 }));
  // Opened from a link, which a reload would go back to.
  await page.goto('./?seed=7&at=5230&hour=golden');
  await drawn(page);
  await page.evaluate(() => {
    const h = window.__windowSeat!;
    h.fastForward(900, 300);
    // The day has passed on meanwhile.
    h.day.restIn(3);
  });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('w');
  await page.keyboard.press('w');
  // Another tab has chosen otherwise since: that is for an ordinary load.
  await page.evaluate(() => {
    localStorage.setItem('window-seat.time', 'day');
    localStorage.setItem('window-seat.weather', 'clear');
  });
  await page.keyboard.press('m');
  await expect(page.locator('#sound-reload')).toHaveJSProperty('hidden', false, RENDER_WAIT);
  const before = { ...(await ride(page)), ...(await kept(page)) };
  expect(before.left).toMatchObject({ paused: false, auto: true, hour: 3, weather: 'rain' });
  expect(before.session).toEqual({});
  const pressed = await reloads(page, '#sound-reload');
  await drawn(page);
  const after = await ride(page);
  expect(after.left).toEqual(before.left);
  expect(after.rain).toBeGreaterThan(0);
  const on = after.distance - pressed;
  // It rides on from there, by what its frames since allow.
  expect(on).toBeGreaterThan(-1);
  expect(on).toBeLessThan(1 + (after.frames + 1) * MAX_DT_S * after.left.targetSpeed);
  // The night it opens in is there before the picture, too.
  await expect(page.locator('html')).toHaveAttribute('data-hour', 'night');
  expect(await kept(page)).toEqual({ url: before.url, choices: before.choices, session: {} });

  await page.reload();
  await drawn(page);
  const ordinary = await ride(page);
  expect(ordinary.left).toMatchObject({ auto: false, hour: 0, weather: 'clear' });
  expect(ordinary.left.targetSpeed).toBeGreaterThan(before.left.targetSpeed);
  expect(ordinary.distance - 5230).toBeLessThan(1 + ordinary.frames * MAX_DT_S * ordinary.left.targetSpeed);
  await stopLoop(page);
});

test('“Try again” brings the paused ride back, by way of a page whose ride never came', async ({ page }) => {
  const problems = watchProblems(page);
  let broken = false;
  await page.route(/\/assets\/index-.*\.js$/, (route) => (broken ? route.fulfill({ status: 404 }) : route.fallback()));
  // The picture of a paused ride waits for none of the fonts.
  let fontless = false;
  await page.route(/\.woff2$/, (route) => (fontless ? undefined : route.fallback()));
  await page.goto('./?seed=7');
  await drawn(page);
  await page.evaluate(() => {
    const h = window.__windowSeat!;
    h.fastForward(3000 - h.distance, 1000);
    h.day.restIn(2);
  });
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  const before = await ride(page);
  expect(before.left).toMatchObject({ paused: true, auto: true, hour: 2 });
  await page.evaluate(() => document.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext());
  const first = page.locator('#first');
  await expect(first).toHaveAttribute('data-says', 'lost', RENDER_WAIT);
  broken = true;
  await reloads(page, '#first button');
  await expect(first).toHaveAttribute('data-says', 'start', RENDER_WAIT);
  broken = false;
  fontless = true;
  await reloads(page, '#first button');
  await drawn(page);
  const after = await ride(page);
  expect(after.left).toEqual(before.left);
  // Paused, it has not moved: the link's whole metre.
  expect(after.distance).toBe(Math.round(before.distance));
  await expect(page.locator('#pause-button')).toHaveAttribute('aria-label', 'Resume');
  // Used up: were this start to fail yet, the next would be afresh.
  expect(await page.evaluate(() => window.comeback!.taken)).toBeNull();
  expect(problems.filter((said) => !/Context Lost|404/.test(said))).toEqual([]);
  await stopLoop(page);
});
