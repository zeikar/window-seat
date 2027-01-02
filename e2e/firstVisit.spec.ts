import { expect, test, type Page, type Route } from '@playwright/test';
import { RENDER_WAIT } from './timing';
import { SMALL_VIEWPORT, stopLoop, waitFrames, watchProblems } from './views';

// The first visit, and the phone (#192): what the page shows before the first picture and without one, the
// controls' first showing, a touch on hidden controls, the menu on a small screen, and a sound that can't be had.

const FROZEN = './?seed=7&freeze=500';
const words = (page: Page) => page.locator('#first [role="alert"]');
const pictured = (page: Page) => page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 0, null, RENDER_WAIT);

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true });

  test('the controls stay some 6 s from the first picture with a word about the sound; a tap on hidden ones only shows them', async ({ page }) => {
    const problems = watchProblems(page);
    // When the first picture was there, and when the controls went, on the page's own clock.
    await page.addInitScript(() => {
      const seen = { picture: 0, hidden: 0, early: false };
      Object.assign(window, { __seen: seen });
      // As it happens: a frame may take seconds here, and a look once a frame would be late by one.
      new MutationObserver(() => {
        const idle = document.documentElement.classList.contains('ws-idle');
        if (!seen.picture && document.querySelector('#first[data-passed]')) seen.picture = performance.now();
        if (!seen.picture && idle) seen.early = true;
        if (!seen.hidden && idle) seen.hidden = performance.now();
      }).observe(document, { attributes: true, subtree: true });
    });
    await page.goto(FROZEN);
    await pictured(page);
    const note = page.locator('#sound-note');
    await expect(note).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/ws-idle/, RENDER_WAIT);
    const seen = await page.evaluate(() => (window as unknown as { __seen: { picture: number; hidden: number; early: boolean } }).__seen);
    expect(seen.early).toBe(false);
    expect(seen.hidden - seen.picture).toBeGreaterThan(5900);
    const controls = page.locator('#controls');
    await expect(controls).toBeHidden();

    // Nothing is left for the eye, but the page is not empty to a screen reader.
    await expect(page.getByRole('heading', { name: 'Window Seat' })).toHaveCount(1);
    await expect(page.getByRole('img', { name: /window seat/ })).toHaveCount(1);
    await expect(page.getByRole('button')).toHaveText('Show the ride controls');

    const state = () =>
      page.evaluate(() => ({ paused: window.__windowSeat!.paused, sound: localStorage.getItem('window-seat.sound'), speed: window.__windowSeat!.targetSpeed }));
    const before = await state();
    const hide = () => page.evaluate(() => document.documentElement.classList.contains('ws-idle'));
    for (const id of ['pause-button', 'sound-button', 'settings-button', 'faster-button']) {
      await expect.poll(hide, RENDER_WAIT).toBe(true);
      await expect(controls).toBeHidden();
      const box = (await page.locator(`#${id}`).boundingBox())!;
      expect([box.height, id === 'faster-button' ? 44 : box.width], id).toEqual([id === 'faster-button' ? 42 : 44, 44]);
      const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
      await page.touchscreen.tap(...at);
      await expect(controls, id).toBeVisible();
      expect(await state(), id).toEqual(before);
      await expect(page.locator('#settings-menu')).toBeHidden();
      if (id !== 'pause-button') continue;
      // Shown, it is pressed at once. The word does not come a second time.
      await page.touchscreen.tap(...at);
      expect((await state()).paused).toBe(true);
      await page.touchscreen.tap(...at);
      expect((await state()).paused).toBe(false);
      await expect(note).toBeHidden();
    }

    // The stand-in leads a screen reader's press to the controls, which stay while focus is in them.
    await expect.poll(hide, RENDER_WAIT).toBe(true);
    await page.locator('#show-controls').evaluate((el) => (el as HTMLElement).click());
    await expect(page.locator('#pause-button')).toBeFocused();
    await expect(controls).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('a press on the words over the sound button turns the sound on, as the button does', async ({ page }) => {
    // At the first picture, on the page itself: the words stay for some seconds alone, and a slow machine takes longer to answer.
    await page.addInitScript(() => {
      const watch = new MutationObserver(() => {
        if (!document.querySelector('#first[data-passed]')) return;
        watch.disconnect();
        const { x, y, width, height } = document.querySelector('#sound-note')!.getBoundingClientRect();
        const at = () => document.elementFromPoint(x + width / 2, y + height / 2) as HTMLElement;
        const under = at();
        const before = localStorage.getItem('window-seat.sound');
        under.click();
        Object.assign(window, { __pressed: { id: under.id, height, before, then: at().id } });
      });
      watch.observe(document, { attributes: true, subtree: true });
    });
    // What it sounds like is another test's (e2e/controls.spec.ts).
    await page.route(/RideSound/, () => {});
    await page.goto(FROZEN);
    await pictured(page);
    // They have done their part: a second press, while they fade, is not theirs and doesn't turn it off again.
    const pressed = await page.evaluate(() => (window as unknown as { __pressed: { then: string } }).__pressed);
    expect(pressed).toMatchObject({ id: 'sound-note', height: 44, before: null });
    expect(pressed.then).not.toBe('sound-note');
    await expect(page.locator('#sound-button')).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => localStorage.getItem('window-seat.sound'))).toBe('on');
    await expect(page.locator('#sound-note')).toBeHidden();
  });

  const menuFits = async (page: Page, seasons: string): Promise<void> => {
    await page.goto(`${FROZEN}&seasons=${seasons}`);
    await pictured(page);
    await stopLoop(page);
    const button = page.locator('#settings-button');
    await button.evaluate((el) => (el as HTMLElement).click());
    const menu = page.locator('#settings-menu');
    // The link and the picture end it.
    const last = menu.locator('> :last-child');
    await expect(last.locator('#settings-share')).toHaveCount(1);
    await expect(page.locator('#settings-season-heading')).toHaveCount(seasons.includes(',') ? 1 : 0);
    for (const [width, height] of [[1280, 720], [360, 740], [740, 360], [375, 553], [667, 331], [640, 360], [320, 480], [280, 653], [240, 400]] as const) {
      await page.setViewportSize({ width, height });
      const size = `${width}×${height}`;
      const box = (await menu.boundingBox())!;
      // Whole where there is room, or it would look whole while most of it lay below its edge (#335).
      const beyond = await menu.evaluate((el) => el.scrollHeight - el.clientHeight);
      if (width * height >= 360 * 740) expect(beyond, `the whole menu at ${size}`).toBeLessThanOrEqual(0);
      expect(box.y, size).toBeGreaterThanOrEqual(8);
      expect(box.x, size).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, size).toBeLessThan((await button.boundingBox())!.y);
      expect(await menu.evaluate((el) => el.scrollWidth - el.clientWidth), `nothing of the menu beside itself at ${size}`).toBeLessThanOrEqual(0);
      // The whole bar is on the page, its buttons side by side, tall enough for a finger.
      let end = 0;
      for (const id of ['pause-button', 'slower-button', 'speed-value', 'faster-button', 'sound-button', 'settings-button', 'fullscreen-button']) {
        const part = (await page.locator(`#${id}`).boundingBox())!;
        expect(part.x, `${id} at ${size}`).toBeGreaterThanOrEqual(end);
        end = part.x + part.width;
        if (id !== 'speed-value') expect(part.height, `${id} at ${size}`).toBeGreaterThanOrEqual(42);
      }
      expect(end, size).toBeLessThanOrEqual(width);
      await menu.evaluate((el) => el.scrollTo(0, 0));
      // As it opens: the hour and the weather, and the edge says so where there is more.
      await expect(page.locator('#settings-time-heading'), `the menu's start at ${size}`).toBeInViewport({ ratio: 1 });
      await expect(page.locator('#settings-time-night'), `the hours at ${size}`).toBeInViewport({ ratio: 1 });
      await expect(page.locator('#settings-weather-rain'), `the weather at ${size}`).toBeInViewport({ ratio: 1 });
      const marked = (edge: string) => expect(page.locator('.ws-menu'), `its edges at ${size}`).toHaveAttribute('data-more', edge);
      if (beyond > 0) await marked('below');
      else await expect(page.locator('.ws-menu'), `its edges at ${size}`).not.toHaveAttribute('data-more');
      await menu.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect(last, `the menu's end at ${size}`).toBeInViewport({ ratio: 1 });
      if (beyond > 0) await marked('above');
    }
  };

  test('the settings menu fits small screens and scrolls to both ends', ({ page }) => menuFits(page, 'summer'));
  test('and so it does with a section more, every season to choose from (#364)', ({ page }) => menuFits(page, 'summer,autumn,winter,spring'));
});

/** Holds the ride's code back until the function it gives is called, with an answer of its own or none. */
const holdRide = async (page: Page) => {
  let answer = (_: (route: Route) => Promise<void>): void => {};
  const held = new Promise<(route: Route) => Promise<void>>((resolve) => (answer = resolve));
  await page.route(/\/assets\/index-.*\.js$/, async (route) => (await held)(route));
  return (then: (route: Route) => Promise<void> = (route) => route.continue()) => answer(then);
};

/** How the sign of departure stands: its opacity, and where its train is (px), or null where it is not there. */
const sign = (page: Page) =>
  page.evaluate(() => {
    const line = document.getElementById('setting-off')!;
    if (!line.getClientRects().length) return null;
    return { opacity: Number(getComputedStyle(line).opacity), train: new DOMMatrix(getComputedStyle(line, '::after').transform).e };
  });
/** The same at a time (ms) from the page's first paint, whatever the machine takes. */
const signAt = async (page: Page, ms: number) => {
  await page.evaluate((at) => {
    for (const animation of document.getAnimations()) {
      animation.pause();
      animation.currentTime = at;
    }
  }, ms);
  return (await sign(page))!;
};

test.describe('at 640×360', () => {
  test.use({ viewport: SMALL_VIEWPORT });

  test('a start that takes its time shows a sign of departure after a second, which moves, and goes with the first picture', async ({ page }) => {
    const letRide = await holdRide(page);
    await page.addInitScript(() => {
      // As the picture comes, not once the words have faded.
      new MutationObserver((_, watch) => {
        if (!document.querySelector('#first[data-passed]')) return;
        watch.disconnect();
        Object.assign(window, { __signAtPicture: document.getElementById('setting-off')!.getClientRects().length });
      }).observe(document, { attributes: true, subtree: true });
    });
    await page.goto(FROZEN, { waitUntil: 'commit' });
    await page.locator('#setting-off').waitFor({ state: 'attached' });
    // By itself.
    await expect.poll(async () => (await sign(page))?.opacity, RENDER_WAIT).toBe(1);
    const trains = new Set<number>();
    await expect.poll(async () => trains.add((await sign(page))!.train).size, RENDER_WAIT).toBeGreaterThan(3);
    // A page kept busy moves neither but by these two.
    const moved = await page.evaluate(() => [...new Set(document.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k))))]);
    expect(moved.filter((name) => !['offset', 'computedOffset', 'easing', 'composite'].includes(name)).sort()).toEqual(['opacity', 'transform']);
    // A picture within the second finds none.
    const [before, early, later] = [await signAt(page, 990), await signAt(page, 2400), await signAt(page, 3400)];
    expect(before.opacity).toBe(0);
    expect([early.opacity, later.opacity]).toEqual([1, 1]);
    expect(later.train).toBeGreaterThan(early.train + 20);
    // It takes no room: the words stand the same when it goes.
    const shift = await page.evaluate(() => {
      const line = document.getElementById('setting-off')!;
      const title = () => document.querySelector('#first h1')!.getBoundingClientRect().y;
      const beside = title();
      line.style.display = 'none';
      const alone = title();
      line.style.display = '';
      return alone - beside;
    });
    expect(shift).toBe(0);

    letRide();
    await pictured(page);
    await expect(page.locator('#first')).toHaveAttribute('data-passed', '', RENDER_WAIT);
    expect(await page.evaluate(() => (window as unknown as { __signAtPicture: number }).__signAtPicture)).toBe(0);
    expect(await sign(page)).toBeNull();
  });

  test('the sign of departure stands still under reduced motion, and is gone beside a word about a failure', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const letRide = await holdRide(page);
    await page.goto(FROZEN, { waitUntil: 'commit' });
    await page.locator('#setting-off').waitFor({ state: 'attached' });
    await expect.poll(async () => (await sign(page))?.opacity, RENDER_WAIT).toBe(1);
    // It comes all at once, and nothing of it goes on.
    expect((await signAt(page, 990)).opacity).toBe(0);
    expect((await signAt(page, 1010)).opacity).toBe(1);
    expect((await signAt(page, 3000)).train).toBe(0);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(1);
    letRide((route) => route.fulfill({ status: 404 }));
    await expect(words(page)).toHaveText(/couldn’t set off/, { useInnerText: true });
    expect(await sign(page)).toBeNull();
  });

  test('without WebGL2 the page says so, calmly, in the first paint', async ({ page }) => {
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...a: unknown[]) => unknown;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: unknown[]) {
        return String(a[0]).startsWith('webgl') ? null : get.apply(this, a);
      } as typeof HTMLCanvasElement.prototype.getContext;
    });
    await page.goto('./');
    await expect(words(page)).toHaveText(/can’t draw the view/, { useInnerText: true, ...RENDER_WAIT });
    // What the page is still stands there: a search engine's browser may have no WebGL either.
    await expect(page.getByRole('heading', { name: 'Window Seat' })).toBeVisible();
    await expect(page.locator('.about')).toBeVisible();
    await expect(page.getByRole('button')).toHaveText('Try again');
  });

  test('a start that fails says so, and Try again starts anew', async ({ page }) => {
    let broken = true;
    await page.route(/\/assets\/index-.*\.js$/, (route) => (broken ? route.fulfill({ status: 404 }) : route.continue()));
    await page.goto(FROZEN);
    await expect(words(page)).toHaveText(/couldn’t set off/, { useInnerText: true });
    // No way to a link nobody sees.
    await expect(page.locator('#credit')).toBeHidden();
    broken = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await pictured(page);
    await expect(words(page)).toBeHidden();
    await expect(page.locator('#first')).toHaveCSS('opacity', '0');
  });

  for (const [how, answer] of [
    ['is blocked', null],
    ['throws', "throw new Error('not the ride’s');"],
  ] as const) {
    test(`a script from elsewhere that ${how}, as the analytics may, is not taken for a failed start`, async ({ page }) => {
      await page.route('https://elsewhere.example/**', (route) => (answer === null ? route.abort() : route.fulfill({ contentType: 'text/javascript', body: answer })));
      // It fails before the ride's code has come, while an error of the ride's own would still be told of.
      await page.addInitScript(() => {
        const timer = setInterval(() => {
          if (!document.getElementById('first')) return;
          clearInterval(timer);
          const script = document.createElement('script');
          script.src = 'https://elsewhere.example/tag.js';
          script.onload = script.onerror = () => Object.assign(window, { __said: document.getElementById('first')!.dataset.says ?? 'nothing' });
          document.head.append(script);
        });
      });
      await page.route(/\/assets\/index-.*\.js$/, async (route) => {
        await page.waitForFunction(() => '__said' in window);
        await route.continue();
      });
      await page.goto(FROZEN, { waitUntil: 'commit' });
      await pictured(page);
      expect(await page.evaluate(() => (window as unknown as { __said: string }).__said)).toBe('nothing');
      await expect(words(page)).toBeHidden();
    });
  }

  test('a graphics context that stays away is told of after some seconds, and the ride goes on if it comes back', async ({ page }) => {
    await page.goto(FROZEN);
    await pictured(page);
    await page.evaluate(() => {
      const lose = document.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
      Object.assign(window, { __lose: lose });
      lose.loseContext();
    });
    await expect(words(page)).toHaveText(/The view has gone out/, { useInnerText: true, ...RENDER_WAIT });
    await expect(page.locator('#first')).toHaveCSS('opacity', '1');
    await page.evaluate(() => (window as unknown as { __lose: WEBGL_lose_context }).__lose.restoreContext());
    await expect(page.locator('#first')).toHaveCSS('opacity', '0', RENDER_WAIT);
    await waitFrames(page, 2);
  });

  test('a sound that can’t be fetched, as after a deploy, says so at its button; a session is told of a sound wanted, not before', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' } });
    });
    await page.route(/RideSound/, (route) => route.fulfill({ status: 404 }));
    await page.goto(FROZEN);
    await pictured(page);
    const session = () => page.evaluate(() => (navigator as unknown as { audioSession: { type: string } }).audioSession.type);
    const reload = page.locator('#sound-reload');
    await expect(reload).toBeHidden();
    expect(await session()).toBe('auto');
    await page.keyboard.press('m');
    await expect(reload).toHaveText('Reload for sound');
    await expect(reload).toBeVisible();
    await expect(page.locator('#settings-status')).toHaveText('Reload for sound');
    await expect(page.locator('#sound-button')).toHaveAttribute('aria-pressed', 'false');
    expect(await session()).toBe('playback');
    // The seed is in the URL and the choice is kept: the same line comes back, its sound with the first gesture. The sound
    // pressed again does as its words do.
    for (const words of [true, false]) {
      await page.evaluate(() => Object.assign(window, { __before: true }));
      await (words ? reload.click() : page.keyboard.press('m'));
      await expect.poll(() => page.evaluate(() => '__before' in window).catch(() => true), RENDER_WAIT).toBe(false);
      await pictured(page);
      if (words) {
        await page.keyboard.press('m');
        await expect(reload).toBeVisible();
        // Where there is no page either, the ride goes on.
        const away = (route: Route) => (route.request().method() === 'HEAD' ? route.abort() : route.fallback());
        await page.route('**/*', away);
        const asked = page.waitForEvent('requestfailed', (request) => request.method() === 'HEAD');
        await page.keyboard.press('m');
        await asked;
        await expect(reload).toBeVisible();
        await waitFrames(page, 2);
        await page.unroute('**/*', away);
      }
    }
    expect(await page.evaluate(() => localStorage.getItem('window-seat.sound'))).toBe('on');
    // A rider who has chosen is told no more that there is sound.
    await pictured(page);
    await expect(page.locator('#sound-note')).toBeHidden();
  });
});

test.describe('to a crawler that runs no code', () => {
  test.use({ javaScriptEnabled: false });

  test('the page has its name and says what it is', async ({ page }) => {
    await page.goto('./');
    await expect(page).toHaveTitle(/^Window Seat: /);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Window Seat');
    await expect(page.locator('.about')).toBeVisible();
    await expect(page.locator('noscript p[lang="ja"]')).toBeVisible();
    // No ride is on its way.
    await expect(page.locator('#setting-off')).toBeHidden();
  });
});
