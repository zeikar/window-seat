import { expect, test, type Page } from '@playwright/test';
import { RENDER_WAIT } from './timing';
import { SMALL_VIEWPORT } from './views';

test.use({ viewport: SMALL_VIEWPORT });
const RIDE = './?seed=7&at=7000&time=day&weather=clear&quality=low&seasons=summer,autumn,winter,spring';

const run = async (page: Page, first: string, spring: boolean): Promise<void> => {
  const t0 = Date.now();
  const say = (s: string) => console.log(`DIAG ${test.info().title} +${((Date.now() - t0) / 1000).toFixed(1)} ${s}`);
  page.on('request', (r) => say(`> ${r.url().split('/').pop()!.slice(0, 40)}`));
  page.on('requestfinished', (r) => say(`< ${r.url().split('/').pop()!.slice(0, 40)}`));
  page.on('requestfailed', (r) => say(`! ${r.url().split('/').pop()!.slice(0, 40)} ${r.failure()?.errorText}`));
  page.on('console', (m) => say(`console ${m.text().slice(0, 160)}`));
  await page.addInitScript(() => {
    const log = (s: string) => console.log(`[${Math.round(performance.now())}] ${s}`);
    new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.duration > 700) log(`long task ${Math.round(e.startTime)} ${Math.round(e.duration)}`); }).observe({ type: 'longtask', buffered: true });
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: unknown[]) { const t = performance.now(); const c = (get as (...x: unknown[]) => unknown).apply(this, a); const d = performance.now() - t; if (d > 100 || a[0] === 'webgl2') log(`getContext ${a[0]} ${Math.round(d)}`); return c; } as typeof get;
    for (const name of ['getProgramParameter', 'getShaderPrecisionFormat', 'getParameter', 'readPixels', 'texSubImage2D', 'texImage2D', 'getError', 'checkFramebufferStatus', 'getShaderParameter', 'getActiveUniform'] as const) {
      const was = WebGL2RenderingContext.prototype[name] as (...x: unknown[]) => unknown;
      (WebGL2RenderingContext.prototype as unknown as Record<string, unknown>)[name] = function (this: unknown, ...a: unknown[]) { const t = performance.now(); const r = was.apply(this, a); const d = performance.now() - t; if (d > 500) log(`gl.${name} ${Math.round(d)}`); return r; };
    }
    addEventListener('load', () => log('load'));
  });
  const ready = () => page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 1, null, { timeout: 200_000 });
  await page.goto(`${RIDE}${first}`, { timeout: 200_000 });
  say('first loaded');
  await ready();
  say('first ready');
  await page.waitForFunction(() => 'gone' in document.getElementById('first')!.dataset, null, { timeout: 200_000 });
  say('gone');
  const click = (c: string) => page.evaluate((to) => document.getElementById(`settings-season-${to}`)!.click(), c);
  await click('winter'); await click('passing');
  say('held and passing');
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.paused), RENDER_WAIT).toBe(true);
  say('paused');
  if (spring) { await click('spring'); await expect.poll(() => page.evaluate(() => window.__windowSeat!.season), { timeout: 100_000 }).toBe('spring'); }
  say('spring');
  await click('passing');
  say('passing');
  await page.evaluate(() => localStorage.clear());
  say('leaving');
  await page.goto(RIDE, { timeout: 200_000 });
  say('second loaded');
  await ready();
  say('second ready');
  console.log(`DIAG ${test.info().title} TOTAL ${((Date.now() - t0) / 1000).toFixed(1)}`);
};
for (let i = 0; i < 24; i++) test(`${i} ${i % 3 === 2 ? 'nospring' : 'spring'}`, async ({ page }) => { test.setTimeout(400_000); await run(page, '&season=passing&now=winter', i % 3 !== 2); });
