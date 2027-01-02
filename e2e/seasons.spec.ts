import { expect, test, type Page } from '@playwright/test';
import { FOREST_TREE_TRIANGLES } from './budgets';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, postersPrinted, SMALL_VIEWPORT, watchProblems } from './views';

// The season as a rider chooses it (#364). The live page offers all four; `?seasons=` offers those it names.

test.use({ viewport: SMALL_VIEWPORT });

const ready = (page: Page) => page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 1, null, RENDER_WAIT);
/** In the open, out of any tunnel: where that hides the view nothing need be covered. */
const RIDE = './?seed=7&at=7000&time=day&weather=clear&quality=low';

const now = (page: Page) => page.evaluate(() => ({ season: window.__windowSeat!.season, kept: localStorage.getItem('window-seat.season'), named: new URLSearchParams(location.search).get('season') }));

test('with one season ready the menu has none to choose, and with two just those', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('./?seed=7&freeze=500&seasons=summer');
  await ready(page);
  await expect(page.locator('#settings-weather-heading')).toHaveCount(1);
  await expect(page.locator('#settings-season-heading')).toHaveCount(0);
  await expect(page.locator('#settings-button')).not.toHaveAttribute('title', /Season/);
  await page.goto('./?seed=7&freeze=500&seasons=winter,summer');
  await ready(page);
  const items = page.locator('[id^="settings-season-"][role="menuitemradio"]');
  await expect(items).toHaveText(['Summer', 'Winter']);
  await expect(page.locator('#settings-button')).toHaveAttribute('title', /Season: Summer/);
  expect(problems).toEqual([]);
});

test('it is chosen by the arrows, said, and kept; a link opens in its own, and in winter the rain is called snow', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto(`${RIDE}&season=summer&seasons=summer,winter`);
  await ready(page);
  // Paused, each comes at once.
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.paused)).toBe(true);
  await expect(page.locator('#settings-weather-rain')).toHaveText('Rain');
  await page.locator('#settings-button').evaluate((el) => (el as HTMLElement).click());
  const winter = page.locator('#settings-season-winter');
  await page.keyboard.press('End');
  for (let i = 0; i < 20 && !(await winter.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('ArrowUp');
  await expect(winter).toBeFocused();
  await page.keyboard.press('Enter');
  // The address's own gives way to what the rider chose, or a reload would bring it back.
  await expect.poll(() => now(page)).toEqual({ season: 'winter', kept: 'winter', named: null });
  await expect(winter).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#settings-season-summer')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#settings-weather-rain')).toHaveText('Snow');
  await expect(page.locator('#settings-button')).toHaveAttribute('title', /Season: Winter/);

  await page.reload();
  await ready(page);
  expect(await now(page)).toEqual({ season: 'winter', kept: 'winter', named: null });
  expect(await page.evaluate(() => document.documentElement.dataset.season)).toBe('winter');
  // Another's link wins for that visit, and changes nothing of the rider's own.
  await page.goto(`${RIDE}&season=summer&seasons=summer,winter`);
  await ready(page);
  expect(await now(page)).toEqual({ season: 'summer', kept: 'winter', named: 'summer' });
  expect(problems).toEqual([]);
});

for (const quality of ['low', 'high'] as const)
  test(`no frame is of two seasons as another comes, at ${quality}`, async ({ page }) => {
    const problems = watchProblems(page);
    await page.setViewportSize(COUNTS_VIEWPORT);
    await page.goto(`${RIDE.replace('quality=low', `quality=${quality}`)}&seasons=summer,autumn`);
    await ready(page);
    await page.waitForFunction(() => 'gone' in document.getElementById('first')!.dataset, null, RENDER_WAIT);
    // What each frame has, after all that is done in it: the page's own first, then this.
    const seen = await page.evaluate(
      () =>
        new Promise<{ season: string; hung: string; cover: number; drawn: number }[]>((resolve) => {
          const first = document.getElementById('first')!;
          const frames: { season: string; hung: string; cover: number; drawn: number }[] = [];
          const note = (): void => {
            const { season, posters, fronts, frames: drawn } = window.__windowSeat!;
            frames.push({ season, hung: posters.printed && fronts.printed ? posters.season : '', drawn, cover: 'gone' in first.dataset ? 0 : Number(getComputedStyle(first).opacity) });
          };
          const look = (): void => {
            note();
            if (frames.at(-1)!.season === 'autumn' && 'gone' in first.dataset) resolve(frames);
            else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
          document.getElementById('settings-season-autumn')!.click();
          // Chosen, it is summer still: where a frame takes longer than the veil's way up, the next one is covered and turned already.
          note();
        }),
    );
    const turned = seen.findIndex(({ season }) => season === 'autumn');
    expect(turned, JSON.stringify(seen.slice(0, 12))).toBeGreaterThan(0);
    // It came while all was covered, and was drawn before anything of it is seen.
    expect(seen[turned]!.cover, JSON.stringify(seen.slice(0, 12))).toBe(1);
    const shown = seen.slice(turned).find(({ cover }) => cover < 1)!;
    expect(shown.drawn).toBeGreaterThan(seen[turned - 1]!.drawn);
    // And once more: the first of its frames is the slow one, and would take the veil's way out with it.
    expect(new Set(seen.slice(turned).filter(({ cover }) => cover === 1).map(({ drawn }) => drawn)).size).toBeGreaterThan(1);
    expect(seen.slice(0, turned).every(({ season }) => season === 'summer')).toBe(true);
    expect(seen.slice(turned).every(({ season }) => season === 'autumn')).toBe(true);
    // And so is all that is printed of it, the first time too, when its text and its characters are still to come (#379): the veil
    // waits for that, though not as long as a software renderer may take over it at High.
    if (quality === 'low') expect(new Set(seen.slice(turned).filter(({ cover }) => cover < 1).map(({ hung }) => hung))).toEqual(new Set(['autumn']));
    expect(problems).toEqual([]);
  });

test('paused or under reduced motion another season is there at once', async ({ page }) => {
  const problems = watchProblems(page);
  const choose = (season: string) =>
    page.evaluate((to) => {
      document.getElementById(`settings-season-${to}`)!.click();
      return { season: window.__windowSeat!.season, covered: !('gone' in document.getElementById('first')!.dataset) };
    }, season);
  await page.goto(`${RIDE}&seasons=summer,autumn,winter`);
  await ready(page);
  await page.waitForFunction(() => 'gone' in document.getElementById('first')!.dataset, null, RENDER_WAIT);
  // Paused on its way, it comes over to its end all the same.
  expect(await choose('winter')).toEqual({ season: 'summer', covered: true });
  await page.keyboard.press('Space');
  await page.waitForFunction(() => 'gone' in document.getElementById('first')!.dataset, null, RENDER_WAIT);
  expect(await page.evaluate(() => [window.__windowSeat!.season, window.__windowSeat!.paused])).toEqual(['winter', true]);
  expect(await choose('autumn')).toEqual({ season: 'autumn', covered: false });
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.paused)).toBe(false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.motion.reduced)).toBe(true);
  expect(await choose('winter')).toEqual({ season: 'winter', covered: false });
  expect(problems).toEqual([]);
});

// #366: the racks and the spider lilies are cards among the trees', where two rows of racks stand before a wood.
for (const quality of ['low', 'high'] as const)
  test(`a cut paddy in autumn, its racks and all, is within the trees' allowance at ${quality}`, async ({ page }) => {
    const problems = watchProblems(page);
    await page.setViewportSize(COUNTS_VIEWPORT);
    await page.goto(`./?seed=7&freeze=9910&quality=${quality}&season=autumn`);
    await ready(page);
    const { treeTriangles } = await page.evaluate(() => window.__windowSeat!.renderInfo);
    // They are there: summer has 7 312 and 18 342 at this place.
    expect(treeTriangles).toBeGreaterThan({ low: 7_600, high: 18_700 }[quality]);
    expect(treeTriangles).toBeLessThanOrEqual(FOREST_TREE_TRIANGLES[quality]);
    expect(problems).toEqual([]);
  });

test('petals come down in spring by the ride’s time, leaves in autumn, and in summer nothing, with no program more (#389)', async ({ page }) => {
  const problems = watchProblems(page);
  await page.setViewportSize(COUNTS_VIEWPORT);
  await page.goto('./?seed=7&freeze=8403&time=day&weather=clear&quality=low&season=summer&seasons=summer,autumn,spring');
  await ready(page);
  await page.waitForFunction(() => 'gone' in document.getElementById('first')!.dataset, null, RENDER_WAIT);
  const seen = await page.evaluate(() => {
    const h = window.__windowSeat!;
    return (['summer', 'spring', 'autumn'] as const).map((season) => {
      h.putSeason(season);
      const whole = h.frameDigest().digest;
      const { programs } = h.memory;
      const again = h.frameDigest().digest;
      h.setMeshesVisible('falling', false);
      const bare = h.frameDigest().digest;
      h.setMeshesVisible('falling', true);
      return { season, holds: again === whole, falls: bare !== whole, programs };
    });
  });
  const { programs } = seen[0]!;
  expect(seen).toEqual([
    { season: 'summer', holds: true, falls: false, programs },
    { season: 'spring', holds: true, falls: true, programs },
    { season: 'autumn', holds: true, falls: true, programs },
  ]);
  expect(problems).toEqual([]);
});

for (const quality of ['low', 'high'] as const)
  test(`the year goes by behind a tunnel’s wall, in the rain too: the frames at both its mouths are of one season, and nothing is made, at ${quality} (#370)`, async ({ page }) => {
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

test('what hangs in the carriage is the season’s: asked for with the first choice and there as the veil gives way, and hung at once in a tunnel, with no texture more (#379)', async ({ page }) => {
  const problems = watchProblems(page);
  const asked: string[] = [];
  page.on('request', (request) => void asked.push(request.url()));
  const seasonal = () => asked.filter((url) => /otherSeasons|seasons-\w+.*woff2/.test(url)).length;
  await page.setViewportSize(COUNTS_VIEWPORT);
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
      // Once all hangs the rest is ridden undrawn.
      h.simulate(0.1, 0.1, h.year.turning || !seen.at(-1)?.endsWith('all'));
      most = Math.max(most, h.memory.textures);
      const { season, sheets, printed } = hung();
      const now = `${season}, hung: ${sheets}${printed ? ', all' : ''}`;
      if (seen.at(-1) !== now) seen.push(now);
    }
    h.simulate(1e-6, 1e-6, true);
    // Read back, so that what was drawn here is waited for here: a runner that draws on the CPU would have the next test wait for it.
    h.frameDigest();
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

test('the year going by is offered with all four, goes on from a link’s season, and ends at once with a choice (#370)', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto(`${RIDE}&seasons=summer,autumn,winter,spring&season=passing&now=winter`);
  await ready(page);
  const year = () => page.evaluate(() => ({ season: window.__windowSeat!.season, passes: window.__windowSeat!.year.passes }));
  await expect(page.locator('[id^="settings-season-"][role="menuitemradio"]')).toHaveText(['Passing', 'Summer', 'Autumn', 'Winter', 'Spring']);
  await expect(page.locator('#settings-season-passing')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#settings-weather-rain')).toHaveText('Snow');
  expect(await page.evaluate(() => document.documentElement.dataset.season)).toBe('winter');
  expect(await year()).toEqual({ season: 'winter', passes: true });
  // The season there is, held: nothing comes over, so nothing is covered.
  await page.waitForFunction(() => 'gone' in document.getElementById('first')!.dataset, null, RENDER_WAIT);
  const choose = (choice: string) =>
    page.evaluate((to) => {
      document.getElementById(`settings-season-${to}`)!.click();
      return !('gone' in document.getElementById('first')!.dataset);
    }, choice);
  expect([await choose('winter'), await year()]).toEqual([false, { season: 'winter', passes: false }]);
  expect([await choose('passing'), await year()]).toEqual([false, { season: 'winter', passes: true }]);
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.paused)).toBe(true);
  await page.evaluate(() => document.getElementById('settings-season-spring')!.click());
  await expect.poll(year).toEqual({ season: 'spring', passes: false });
  // And on from there.
  await page.evaluate(() => document.getElementById('settings-season-passing')!.click());
  await expect.poll(year).toEqual({ season: 'spring', passes: true });
  expect(await now(page)).toEqual({ season: 'spring', kept: 'passing', named: null });
  // A rider who has chosen nothing rides through the year, from summer on.
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${RIDE}&seasons=summer,autumn,winter,spring`);
  await ready(page);
  expect(await year()).toEqual({ season: 'summer', passes: true });
  expect(problems).toEqual([]);
});
