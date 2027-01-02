import { expect, test, type Page } from '@playwright/test';
import { FOREST_TREE_TRIANGLES } from './budgets';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, postersPrinted, SMALL_VIEWPORT, watchProblems } from './views';

// The season as a rider chooses it (#364). `?seasons=` offers it here, as the live page does once more than one is ready.

test.use({ viewport: SMALL_VIEWPORT });

const ready = (page: Page) => page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 1, null, RENDER_WAIT);
/** In the open, out of any tunnel: where that hides the view nothing need be covered. */
const RIDE = './?seed=7&at=7000&time=day&weather=clear&quality=low&seasons=summer,autumn,winter,spring';

const now = (page: Page) => page.evaluate(() => ({ season: window.__windowSeat!.season, kept: localStorage.getItem('window-seat.season'), named: new URLSearchParams(location.search).get('season') }));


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

for (let n = 0; n < 8; n++) {

for (const quality of ['low', 'high'] as const)
  test(`${n} the year goes by behind a tunnel’s wall, in the rain too: the frames at both its mouths are of one season, and nothing is made, at ${quality} (#370)`, async ({ page }) => {
    const problems = watchProblems(page);
    await page.setViewportSize(COUNTS_VIEWPORT);
    // Before the first tunnel; what follows is ridden by hand.
    await page.goto(`./?seed=7&freeze=1400&time=night&weather=rain&quality=${quality}&season=passing&seasons=summer,autumn,winter,spring`);
    await ready(page);
    const ride = await page.evaluate(() => {
      const h = window.__windowSeat!;
      const tunnel = h.nextFeature('tunnel', h.distance)!;
      const hidden = (x: number): boolean => x >= tunnel.start + 4.5 && x < tunnel.end - 4.5;
      const of = () => ({ season: h.season, digest: h.frameDigest().digest });
      const counts = () => ({ textures: h.memory.textures, programs: h.memory.programs, geometries: h.memory.geometries });
      // The last moments of a night.
      document.getElementById('settings-time-auto')!.click();
      h.day.restIn(3, 0.01);
      const before = [h.season];
      while (h.distance < tunnel.start + 4) h.simulate(0.02, 0.02, h.distance > tunnel.start);
      // The last that shows anything of the land, and it as a night of summer's would be.
      const last = of();
      h.putSeason('autumn');
      h.putSeason('summer');
      const summer = of();
      const from = counts();
      const turned: number[] = [];
      const room: number[] = [];
      for (let n = 0; hidden(h.distance + 0.5) || !hidden(h.distance); n++) {
        const { season } = h;
        h.simulate(0.1, 0.1, false);
        if (h.season !== season) turned.push(h.distance - tunnel.start);
        if (n % 3 > 0) continue;
        // One drawn, and how light the seats are in it, which no wall hides: its lowest quarter.
        const seats = h.sampleGrid(16, 8).slice(-3 * 16 * 2);
        room.push(seats.reduce((sum, v) => sum + v) / seats.length);
      }
      const steps = room.slice(1).map((v, i) => Math.abs(v - room[i]!));
      const over = { ...h.year, left: h.treesLeft, to: counts() };
      // Out of it: each frame as it is, and as one that holds nothing but that season.
      const out: { season: string; whole: boolean }[] = [];
      for (let i = 0; i < 2; i++) {
        h.simulate(0.1, 0.1, false);
        const seen = of();
        h.putSeason('summer');
        h.putSeason('autumn');
        out.push({ season: seen.season, whole: of().digest === seen.digest });
      }
      return { before, last, summer, from, turned, step: Math.max(...steps), rose: Math.abs(room.at(-1)! - room[0]!), over, out, hour: h.day.from };
    });
    expect(ride.before).toEqual(['summer']);
    expect(ride.last).toEqual({ ...ride.summer, season: 'summer' });
    expect(ride.turned).toHaveLength(1);
    expect(ride.turned[0]).toBeGreaterThanOrEqual(4.5);
    expect(ride.over).toMatchObject({ passes: true, due: false, turning: false, left: 0, to: { textures: ride.from.textures, programs: ride.from.programs } });
    expect(ride.hour).toBe(0);
    // From the night's light to the day's by steps, as far apart as at any night's end: nine frames, which here are a second.
    expect(ride.rose).toBeGreaterThan(5);
    expect(ride.step).toBeLessThan(ride.rose / 4);
    expect(ride.out).toEqual(Array.from({ length: 2 }, () => ({ season: 'autumn', whole: true })));
    expect(problems).toEqual([]);
  });

test(n + ' what hangs in the carriage is the season’s: asked for with the first choice and there as the veil gives way, and hung at once in a tunnel, with no texture more (#379)', async ({ page }) => {
  const problems = watchProblems(page);
  const asked: string[] = [];
  page.on('request', (request) => void asked.push(request.url()));
  const seasonal = () => asked.filter((url) => /otherSeasons|seasons-\w+.*woff2/.test(url)).length;
  await page.goto('./?seed=7&freeze=1400&time=night&weather=clear&quality=low&season=passing&seasons=summer,autumn,winter,spring');
  await ready(page);
  await postersPrinted(page);
  const ride = await page.evaluate(async (longest) => {
    const h = window.__windowSeat!;
    const until = async (done: () => boolean): Promise<void> => {
      for (const from = performance.now(); !done(); ) {
        if (performance.now() - from > longest) throw new Error(`waited in vain: ${done}`);
        await new Promise((next) => setTimeout(next, 20));
      }
    };
    const hung = () => ({ season: h.season, sheets: h.posters.season, printed: h.posters.printed && h.fronts.printed });
    const tunnel = h.nextFeature('tunnel', h.distance)!;
    const before = { ...hung(), textures: h.memory.textures };
    // The last moments of a night: the day's season is printed, and nothing of it seen or sent.
    document.getElementById('settings-time-auto')!.click();
    h.day.restIn(3, 0.01);
    h.simulate(0.02, 0.02, true);
    await until(() => h.posters.ready);
    const ahead = { ...hung(), textures: h.memory.textures };
    while (h.distance < tunnel.start + 4) h.simulate(0.02, 0.02, h.distance > tunnel.start);
    const seen: string[] = [];
    let most = 0;
    while (h.distance < tunnel.end - 4.5) {
      h.simulate(0.1, 0.1, true);
      most = Math.max(most, h.memory.textures);
      const { season, sheets, printed } = hung();
      const now = `${season}, hung: ${sheets}${printed ? ', all' : ''}`;
      if (seen.at(-1) !== now) seen.push(now);
    }
    h.simulate(1e-6, 1e-6, true);
    return { before, ahead, seen, most, after: { ...hung(), textures: h.memory.textures } };
  }, RENDER_WAIT.timeout);
  const { textures } = ride.before;
  expect(ride.before).toEqual({ season: 'summer', sheets: 'summer', printed: true, textures });
  expect(ride.ahead).toEqual(ride.before);
  expect(ride.seen).toEqual(['autumn, hung: summer', 'autumn, hung: autumn', 'autumn, hung: autumn, all']);
  expect(ride.most).toBeLessThanOrEqual(textures + 1);
  expect(ride.after).toEqual({ season: 'autumn', sheets: 'autumn', printed: true, textures });
  // The chunk and the three faces' characters, once.
  expect(seasonal()).toBe(4);
  expect(problems).toEqual([]);
});

test(`${n} spring`, async ({ page }) => { test.setTimeout(400_000); await run(page, '&season=passing&now=winter', true); });
}
