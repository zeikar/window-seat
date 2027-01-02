import { expect, test, type Page } from '@playwright/test';
import { CRUISE_SPEED, OPENING_DWELL_S, QUALITY_PRESETS, STATION_DEPART_ACCEL, STATION_DWELL_S } from '../src/config';
import { nextStop, openingStation } from '../src/world/line';
import { meetingAt } from '../src/world/meetings';
import { departStation } from './ride';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, postersPrinted, resizeTo, SMALL_VIEWPORT, stopLoop } from './views';

// The on-screen controls, the keyboard, the auto-hide, the Wake Lock and reduced motion.
// Speeds are in m/s on the debug handle; the label shows km/h.

// The page's own elements are what is looked at here, not the picture: drawn small, a quarter of the
// pixels, so that a slow runner's software WebGL keeps up. A test that needs another size sets it.
test.use({ viewport: SMALL_VIEWPORT });

const KMH = 1 / 3.6;

const collectErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
};

const ride = (page: Page) =>
  page.evaluate(() => {
    const h = window.__windowSeat!;
    return { distance: h.distance, speed: h.speed, targetSpeed: h.targetSpeed, paused: h.paused };
  });

/** The ride is drawing and, past the station it opens standing at, running. */
const started = async (page: Page): Promise<void> => {
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(1);
  await departStation(page);
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.rideState), RENDER_WAIT).toBe('RUNNING');
};

/** The carriage's motion now: body roll, heave and rail-joint nod, and the largest strap swing. */
const pose = (page: Page) =>
  page.evaluate(() => {
    const h = window.__windowSeat!;
    return { roll: h.roll, heave: h.heave, nod: h.nod, strapSwing: h.strapSwing };
  });

const swayMagnitude = async (page: Page): Promise<number> => {
  const p = await pose(page);
  return Math.abs(p.roll) + Math.abs(p.heave) + Math.abs(p.nod) + Math.abs(p.strapSwing);
};

/** Near utility poles in front of the eye, and how many of them are on the canvas. */
const nearPoles = (page: Page) =>
  page.evaluate(() => {
    const poles = window.__windowSeat!.nearPoles(2);
    return { built: poles.length, onCanvas: poles.filter((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1).length };
  });

/**
 * Near poles seen on the canvas along the next `metres` of line, sampled every `step` metres
 * (each pole is on the canvas for a couple of samples): moves the train on by `metres`.
 */
const polesSeenAlong = (page: Page, metres = 400, step = 10) =>
  page.evaluate(
    ([metres, step]) => {
      const h = window.__windowSeat!;
      let seen = 0;
      for (let ridden = 0; ridden < metres; ridden += step) {
        h.fastForward(step, step);
        seen += h.nearPoles(2).filter((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1).length;
      }
      return seen;
    },
    [metres, step] as const,
  );

/**
 * Show the controls as a rider would, by moving the mouse. On a slow software renderer the
 * start can outlast the auto-hide delay, and a hidden bar takes no click (and is not visible)
 * until input shows it again (#36).
 */
const wakeControls = async (page: Page): Promise<void> => {
  await page.mouse.move(100, 100);
  await expect(page.locator('#controls')).toBeVisible();
};

const frames = (page: Page) => page.evaluate(() => window.__windowSeat!.frames);

/** Wait until `n` more frames have been drawn. */
const moreFrames = async (page: Page, n = 2): Promise<void> => {
  const from = await frames(page);
  await expect.poll(() => frames(page), RENDER_WAIT).toBeGreaterThanOrEqual(from + n);
};

test('Space toggles pause: the distance freezes, then advances again', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('./');
  await started(page);
  const pauseButton = page.locator('#pause-button');
  await expect(pauseButton).toHaveAttribute('aria-label', 'Pause');

  await page.keyboard.press('Space');
  expect((await ride(page)).paused).toBe(true);
  await expect(pauseButton).toHaveAttribute('aria-label', 'Resume');
  const frozen = (await ride(page)).distance;
  const held = await pose(page);
  const speed = await page.evaluate(() => window.__windowSeat!.speed);
  await page.waitForTimeout(400);
  expect((await ride(page)).distance).toBe(frozen);
  // The whole view holds: the carriage's sway, the knock's nod and the straps stop with it.
  expect(await pose(page)).toEqual(held);
  expect(await page.evaluate(() => window.__windowSeat!.speed)).toBe(speed);

  await page.keyboard.press('Space');
  expect((await ride(page)).paused).toBe(false);
  await expect(pauseButton).toHaveAttribute('aria-label', 'Pause');
  await expect.poll(async () => (await ride(page)).distance, RENDER_WAIT).toBeGreaterThan(frozen);
  await expect.poll(() => pose(page), RENDER_WAIT).not.toEqual(held);
  expect(errors).toEqual([]);
});

test('the pause button toggles once, and Space on the focused button toggles once more', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('./');
  await started(page);
  await wakeControls(page);
  await page.locator('#pause-button').click();
  expect((await ride(page)).paused).toBe(true);
  // The clicked button keeps focus; Space must not also press it.
  await page.keyboard.press('Space');
  expect((await ride(page)).paused).toBe(false);
  await page.keyboard.press('Space');
  expect((await ride(page)).paused).toBe(true);
  expect(errors).toEqual([]);
});

test('Up / Down and the speed buttons change the target speed within the limits', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('./');
  await started(page);
  const label = page.locator('#speed-value');
  expect((await ride(page)).targetSpeed).toBeCloseTo(60 * KMH, 6);
  await expect(label).toHaveText('60 km/h');

  await page.keyboard.press('ArrowUp');
  expect((await ride(page)).targetSpeed).toBeCloseTo(70 * KMH, 6);
  await expect(label).toHaveText('70 km/h');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  expect((await ride(page)).targetSpeed).toBeCloseTo(50 * KMH, 6);
  await page.locator('#faster-button').click();
  expect((await ride(page)).targetSpeed).toBeCloseTo(60 * KMH, 6);
  await page.locator('#slower-button').click();
  expect((await ride(page)).targetSpeed).toBeCloseTo(50 * KMH, 6);

  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowUp');
  expect((await ride(page)).targetSpeed).toBeCloseTo(100 * KMH, 6);
  await expect(label).toHaveText('100 km/h');
  await expect(page.locator('#faster-button')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#slower-button')).toHaveAttribute('aria-disabled', 'false');
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowDown');
  expect((await ride(page)).targetSpeed).toBeCloseTo(20 * KMH, 6);
  await expect(page.locator('#slower-button')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#faster-button')).toHaveAttribute('aria-disabled', 'false');
  // A press at the limit does nothing (forced: Playwright waits for aria-disabled to clear).
  await page.locator('#slower-button').click({ force: true });
  expect((await ride(page)).targetSpeed).toBeCloseTo(20 * KMH, 6);
  expect(errors).toEqual([]);
});

test('the speed controls drive the train: it speeds up to a higher target and slows to a lower one', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('./');
  await started(page);
  const speed = () => page.evaluate(() => window.__windowSeat!.speed);
  const rideOn = (seconds: number) => page.evaluate((s) => void window.__windowSeat!.simulate(s, 0.1), seconds);
  expect(await speed()).toBeCloseTo(60 * KMH, 1);
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
  // The speed eases towards the new target, so the distance gains faster: seen to begin on the clock,
  // then ridden through by the real simulation, for a slow runner draws a second of it in ten.
  await expect.poll(speed, RENDER_WAIT).toBeGreaterThan(62 * KMH);
  await rideOn(4);
  expect(await speed()).toBeGreaterThan(80 * KMH);
  const fast = await speed();
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowDown');
  await expect.poll(speed, RENDER_WAIT).toBeLessThan(fast - 2 * KMH);
  await rideOn(6);
  expect(await speed()).toBeLessThan(40 * KMH);
  // Still riding at the lowest target.
  const at = (await ride(page)).distance;
  await expect.poll(async () => (await ride(page)).distance, RENDER_WAIT).toBeGreaterThan(at);
  expect(errors).toEqual([]);
});

test('Q cycles the quality presets; switching back frees what the switch made', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  // Counts only, which do not depend on the canvas's size: draw small, so the frames of High
  // and Ultra between the presses stay cheap on SwiftShader (#78).
  await page.setViewportSize(COUNTS_VIEWPORT);
  await page.goto('./?seed=7&freeze=500&quality=low');
  await started(page);
  await postersPrinted(page);

  // After a frame: the live textures (each render target's colour and depth among them) and
  // geometries, the programs, and the frame's draw calls and triangles.
  const counts = () =>
    page.evaluate(() => {
      const h = window.__windowSeat!;
      h.readPixel(0.5, 0.5);
      return h.renderInfo;
    });
  // Press Q and draw a frame inside one task, so no frame of the loop comes between: the
  // switch has compiled every program the new preset draws with and uploaded every texture (none
  // is made at its first frame), and the HDR targets are sized.
  const pressQ = () =>
    page.evaluate(() => {
      const h = window.__windowSeat!;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ' }));
      const made = { programs: h.memory.programs, textures: h.memory.textures };
      h.readPixel(0.5, 0.5);
      const { programs, textures } = h.renderInfo;
      return { quality: h.quality, pipeline: h.pipeline, made, drawn: { programs, textures } };
    });
  const start = await counts();
  expect(await page.evaluate(() => window.__windowSeat!.pipeline)).toMatchObject({ path: 'direct', samples: 0 });

  // Low → Medium → High → Ultra → Auto → Low, without opening the menu.
  const seen = [];
  for (let i = 0; i < 5; i++) {
    const step = await pressQ();
    seen.push([step.quality.choice, step.quality.preset, step.pipeline.path, step.pipeline.samples]);
    expect(step.drawn, step.quality.choice).toEqual(step.made);
  }
  expect(seen).toEqual([
    ['medium', 'medium', 'hdr', 2],
    ['high', 'high', 'hdr', 4],
    ['ultra', 'ultra', 'hdr', 4],
    ['auto', 'medium', 'hdr', 2],
    ['low', 'low', 'direct', 0],
  ]);
  await expect(page.locator('#settings-menu')).toBeHidden();
  // Back on Low: the HDR targets, their textures and the final pass's geometry are gone. The
  // programs of the HDR path stay cached, so only a second round trip must leave them as they are.
  // So does one texture: the baked dither, which the final pass uploads at its first frame and
  // Low's sky dome no longer samples (#52 computes its dither), shared and kept, not made by the
  // switch.
  await postersPrinted(page);
  const back = await counts();
  expect({ ...back, programs: 0 }).toEqual({ ...start, programs: 0, textures: start.textures + 1 });
  for (let i = 0; i < 5; i++) await pressQ();
  await postersPrinted(page);
  expect(await counts()).toEqual(back);
  expect(errors).toEqual([]);
});

// The settings menu in two tests (#78): picking and keeping a preset, which switches the
// renderer to Medium and draws its frames from then on, and closing the menu, which switches
// nothing, so its many waits for the bar run on Low's cheap frames. Every preset's switch is
// covered by the Q cycle above. Both draw at 640×360, so the frames each action waits for stay cheap on SwiftShader.
test('the settings menu picks the quality, moves by the arrows and persists the choice', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.goto('./?seed=7&freeze=500');
  await started(page);
  const gear = page.locator('#settings-button');
  const menu = page.locator('#settings-menu');
  const item = (choice: string) => page.locator(`#settings-quality-${choice}`);
  await expect(menu).toBeHidden();
  await expect(gear).toHaveAttribute('aria-expanded', 'false');

  await wakeControls(page);
  await gear.click();
  await expect(menu).toBeVisible();
  await expect(gear).toHaveAttribute('aria-expanded', 'true');
  // The hour's current choice, the menu's first, has focus. The e2e build starts on Low: it is marked.
  const firstItem = page.locator('#settings-time-auto');
  await expect(firstItem).toBeFocused();
  await expect(item('low')).toHaveAttribute('aria-checked', 'true');
  // The arrows move inside the list (not the speed), wrapping: Left and Right in its rows as Up and Down.
  const speed = (await ride(page)).targetSpeed;
  const back = ['settings-save', 'settings-share', 'settings-quality-ultra', 'settings-quality-high', 'settings-quality-medium', 'settings-quality-low'];
  for (const id of back) {
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator(`#${id}`)).toBeFocused();
  }
  await page.keyboard.press('ArrowRight');
  await expect(item('medium')).toBeFocused();
  // Alt and Left is the browser's way back, and not the menu's.
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(item('medium')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  await expect(item('medium')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(item('auto')).toBeFocused();
  await expect(item('auto')).toHaveText('Auto');
  expect((await ride(page)).targetSpeed).toBe(speed);

  // Medium, the one preset this test switches to: Auto acts as it below, so picking Auto
  // compiles nothing more.
  await item('medium').click();
  expect(await page.evaluate(() => window.__windowSeat!.quality)).toEqual({ choice: 'medium', preset: 'medium', dprCap: 1.25 });
  expect(await page.evaluate(() => localStorage.getItem('window-seat.quality'))).toBe('medium');
  await expect(item('medium')).toHaveAttribute('aria-checked', 'true');
  await expect(item('low')).toHaveAttribute('aria-checked', 'false');
  // The advertisements are printed again at its size.
  await page.waitForFunction((texels) => window.__windowSeat!.posters.texels === texels, QUALITY_PRESETS.medium.posters.texels, RENDER_WAIT);
  // Picking leaves the menu open, so presets can be compared.
  await expect(menu).toBeVisible();

  // While the menu is open, Space and the arrows are the menu's wherever focus is: a click on
  // its heading keeps focus on the option, and with focus off the options (as where a browser
  // does not focus a clicked button) Space is swallowed and the arrows move into the list.
  // Neither pauses the ride nor changes its speed.
  await page.locator('#settings-quality-heading').click();
  await expect(menu).toBeVisible();
  await expect(item('medium')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(item('low')).toBeFocused();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await expect(firstItem).toBeFocused();
  expect(await ride(page)).toMatchObject({ targetSpeed: speed, paused: false });
  expect(await page.evaluate(() => window.__windowSeat!.quality.choice)).toBe('medium');
  // Space on an option picks it; Auto then shows the preset it is on.
  for (let i = 0; i <= back.length; i++) await page.keyboard.press('ArrowUp');
  await expect(item('auto')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(item('auto')).toHaveText('Auto (Medium)');
  await expect(item('auto')).toHaveAttribute('aria-checked', 'true');
  expect(await ride(page)).toMatchObject({ targetSpeed: speed, paused: false });

  // The choice persists: a load without ?quality= starts on it. Auto starts on Medium: picking
  // Medium cleared its record, and a step it took since on frame intervals held for that visit
  // only (#49).
  await page.goto('./?seed=7&freeze=500');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__windowSeat!.quality)).toEqual({ choice: 'auto', preset: 'medium', dprCap: 1.25 });
  expect(errors).toEqual([]);
});

test('the time of day is auto, picked in the menu or by T, and kept; ?time= wins over it', async ({ page }) => {
  const errors = collectErrors(page);
  // Frozen: no time passes, so auto holds the golden hour and a choice comes all at once. How the day
  // passes, and how a choice comes while riding, are held in src/sim/DayClock.test.ts and src/render/PassingDay.test.ts.
  await page.goto('./?seed=7&freeze=500');
  await started(page);
  const now = () =>
    page.evaluate(() => {
      const h = window.__windowSeat!;
      return { auto: h.time.auto, azimuth: h.sun!.azimuthDeg, stored: localStorage.getItem('window-seat.time') };
    });
  const [golden, day] = [60, 152];
  expect(await now()).toEqual({ auto: true, azimuth: golden, stored: null });
  await page.keyboard.press('t');
  await expect(page.locator('#settings-status')).toHaveText('Time: Day');
  await expect.poll(now, RENDER_WAIT).toEqual({ auto: false, azimuth: day, stored: 'day' });
  await expect(page.locator('#settings-button')).toHaveAttribute('title', 'Settings · Quality: Low (Q) · Time: Day (T) · Weather: Auto (W) · Season: Summer');

  await wakeControls(page);
  await page.locator('#settings-button').click();
  const item = (choice: string) => page.locator(`#settings-time-${choice}`);
  await expect(item('day')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#settings-quality-low')).toHaveAttribute('aria-checked', 'true');
  await item('golden').click();
  await expect(item('golden')).toHaveAttribute('aria-checked', 'true');
  await expect(item('day')).toHaveAttribute('aria-checked', 'false');
  await expect.poll(now, RENDER_WAIT).toEqual({ auto: false, azimuth: golden, stored: 'golden' });

  // The choice is kept; one in the URL wins over it, for that visit.
  await item('day').click();
  await page.goto('./?seed=7&freeze=500');
  await started(page);
  expect(await now()).toEqual({ auto: false, azimuth: day, stored: 'day' });
  await page.goto('./?seed=7&freeze=500&time=golden');
  await started(page);
  expect(await now()).toEqual({ auto: false, azimuth: golden, stored: 'day' });
  // But not over one made after it, which stands through a reload (#335).
  for (const key of ['t', 't', 't', 't']) await page.keyboard.press(key);
  await page.reload();
  await started(page);
  expect(await now()).toEqual({ auto: false, azimuth: day, stored: 'day' });
  expect(errors).toEqual([]);
});

test('the weather is auto, picked in the menu or by W, at once where no time passes, and kept; ?weather= wins over it', async ({ page }) => {
  const errors = collectErrors(page);
  // Frozen: auto is clear, whatever the line's weather there. How a choice comes while riding is held in
  // src/sim/Weather.test.ts and src/render/LiveHour.test.ts.
  await page.goto('./?seed=7&freeze=500');
  await started(page);
  const now = () =>
    page.evaluate(() => {
      const { overcast, rain } = window.__windowSeat!.weather;
      return { overcast, raining: rain > 0, stored: localStorage.getItem('window-seat.weather') };
    });
  expect(await now()).toEqual({ overcast: 0, raining: false, stored: null });
  await page.keyboard.press('w');
  await expect(page.locator('#settings-status')).toHaveText('Weather: Clear');
  await page.keyboard.press('w');
  await expect(page.locator('#settings-status')).toHaveText('Weather: Rain');
  expect(await now()).toEqual({ overcast: 1, raining: true, stored: 'rain' });

  await wakeControls(page);
  await page.locator('#settings-button').click();
  const item = (choice: string) => page.locator(`#settings-weather-${choice}`);
  await expect(item('rain')).toHaveAttribute('aria-checked', 'true');
  await item('clear').click();
  await expect(item('clear')).toBeInViewport({ ratio: 1 });
  await expect(item('clear')).toHaveAttribute('aria-checked', 'true');
  await expect(item('rain')).toHaveAttribute('aria-checked', 'false');
  expect(await now()).toEqual({ overcast: 0, raining: false, stored: 'clear' });

  // The choice is kept; one in the URL wins over it, for that visit.
  await item('rain').click();
  await page.goto('./?seed=7&freeze=500');
  await started(page);
  expect(await now()).toEqual({ overcast: 1, raining: true, stored: 'rain' });
  await page.goto('./?seed=7&freeze=500&weather=clear');
  await started(page);
  expect(await now()).toEqual({ overcast: 0, raining: false, stored: 'rain' });
  expect(errors).toEqual([]);
});

test('the sound is off until its button or M turns it on; it is kept, and comes back with the first gesture', async ({ page }) => {
  const errors = collectErrors(page);
  const FILES = /RideSound|trainWorklet|aboard|crewWorker|stopWorker|outsideWorker/;
  const fetched: string[] = [];
  page.on('request', (request) => void (FILES.test(request.url()) && fetched.push(request.url())));
  // Listen to what goes to the speakers: the loudest sample of the last moments, and how many contexts live.
  await page.addInitScript(() => {
    const contexts: AudioContext[] = [];
    let ear: AnalyserNode | null = null;
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor(options?: AudioContextOptions) {
        super(options);
        contexts.push(this);
      }
    };
    const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode) {
      if (to instanceof AudioDestinationNode) connect.call(this, (ear = new AnalyserNode(this.context)));
      return connect.call(this, to);
    } as typeof AudioNode.prototype.connect;
    Object.assign(window, {
      __heard: () => {
        const samples = new Float32Array(2048);
        ear?.getFloatTimeDomainData(samples);
        return { peak: Math.max(...samples), open: contexts.filter((context) => context.state === 'running').length };
      },
    });
  });
  const heard = () => page.evaluate(() => (window as unknown as { __heard(): { peak: number; open: number } }).__heard());
  const sounding = async () => {
    const { peak, open } = await heard();
    return peak > 1e-4 && open === 1;
  };
  const silent = async () => (await heard()).open === 0;
  const button = page.locator('#sound-button');
  const stored = () => page.evaluate(() => [localStorage.getItem('window-seat.sound'), localStorage.getItem('window-seat.volume')]);

  await page.goto('./?seed=7');
  await started(page);
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  expect(fetched).toEqual([]);

  await page.keyboard.press('m');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-status')).toHaveText('Sound: on');
  await expect.poll(sounding, RENDER_WAIT).toBe(true);
  expect(fetched.length).toBeGreaterThan(0);
  // The guard's lines, the stations' sounds and what passes outside are made in workers of their own.
  for (const worker of ['crewWorker', 'stopWorker', 'outsideWorker']) await expect.poll(() => fetched.some((url) => url.includes(worker)), RENDER_WAIT).toBe(true);

  // The whole bar, the button in it, fits the narrowest phone.
  await page.setViewportSize({ width: 320, height: 640 });
  await wakeControls(page);
  expect((await page.locator('#controls').boundingBox())!.x).toBeGreaterThanOrEqual(0);

  await page.locator('#settings-button').click();
  await expect(page.locator('#settings-sound-full')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#settings-sound-quiet').click();
  await expect(page.locator('#settings-sound-quiet')).toHaveAttribute('aria-checked', 'true');
  expect(await stored()).toEqual(['on', 'quiet']);

  // Out of sight nothing is drawn, and the ride is heard on: its stop runs out, or it rolls on (#207). Seen again, it is drawn from there.
  const ride = () => page.evaluate(() => ({ gone: window.__windowSeat!.distance - window.__windowSeat!.dwellRemaining, frames: window.__windowSeat!.frames }));
  const show = (state: DocumentVisibilityState) =>
    page.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: s });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await postersPrinted(page);
  await show('hidden');
  const left = await ride();
  await expect.poll(async () => (await ride()).gone, RENDER_WAIT).toBeGreaterThan(left.gone + 1);
  expect((await ride()).frames).toBe(left.frames);
  expect(await sounding()).toBe(true);
  await show('visible');
  await expect.poll(async () => (await ride()).frames, RENDER_WAIT).toBeGreaterThan(left.frames);

  // Next time it waits for a gesture, whatever that is for; its own button then turns it off.
  const before = fetched.length;
  await page.goto('./?seed=7');
  await started(page);
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  expect(await silent()).toBe(true);
  // It has been fetched ahead, all of it, and a deploy that takes the files away does not take the sound (#265).
  await expect.poll(() => new Set(fetched.slice(before).map((url) => url.match(FILES)![0])).size, RENDER_WAIT).toBe(6);
  await page.route(FILES, (route) => route.fulfill({ status: 404 }));
  await page.mouse.click(60, 60);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(sounding, RENDER_WAIT).toBe(true);
  await wakeControls(page);
  const press = async (on: boolean) => {
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', String(on));
    await expect.poll(on ? sounding : silent, RENDER_WAIT).toBe(true);
  };
  await press(false);
  await press(true);
  await press(false);
  expect(await stored()).toEqual(['off', 'quiet']);
  expect(errors).toEqual([]);
});

test('the settings menu closes on Esc, Tab and a press outside, and stays on screen on a narrow phone', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('./?seed=7&freeze=500');
  await started(page);
  const gear = page.locator('#settings-button');
  const menu = page.locator('#settings-menu');
  await wakeControls(page);
  await gear.click();
  await expect(menu).toBeVisible();
  await expect(page.locator('#settings-time-auto')).toBeFocused();

  // Esc closes the menu, focus back on the gear; Tab and a press outside close it too.
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(gear).toHaveAttribute('aria-expanded', 'false');
  await expect(gear).toBeFocused();
  // Focus after Esc is not a keyboard user's Tab, so the bar's countdown runs: wake it, as the
  // checks since Esc can take a few frames on SwiftShader. Then rest the mouse on the gear, which
  // holds the bar while the click itself waits for its frames (#84).
  await wakeControls(page);
  const at = (await gear.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await gear.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(menu).toBeHidden();
  await expect(gear).toHaveAttribute('aria-expanded', 'false');
  await gear.click();
  await expect(menu).toBeVisible();
  // Beside it: on so low a screen the menu lies in two halves, over most of the page.
  await page.mouse.click(40, 200);
  await expect(menu).toBeHidden();

  // On a narrow phone the menu stays on screen. Rest the mouse on the gear again, so the bar
  // holds while the click waits for its frames (#84).
  await page.setViewportSize({ width: 360, height: 740 });
  await wakeControls(page);
  const narrow = (await gear.boundingBox())!;
  await page.mouse.move(narrow.x + narrow.width / 2, narrow.y + narrow.height / 2);
  await gear.click();
  const box = await menu.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(360);
  // Closing switched nothing: the ride is still on the e2e build's Low.
  expect(await page.evaluate(() => window.__windowSeat!.quality.choice)).toBe('low');
  expect(errors).toEqual([]);
});

test.describe('a link to here (#255)', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('the menu copies it, and it begins the ride at that place, in that hour and weather', async ({ page }) => {
    const errors = collectErrors(page);
    // As a rider who holds other choices opens it.
    await page.addInitScript(() => localStorage.setItem('window-seat.time', 'night'));
    await page.goto('./?seed=7&at=5230&time=auto&hour=golden&weather=rain');
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
    const opened = await ride(page);
    expect(opened.distance).toBeGreaterThan(5230);
    expect(opened.distance).toBeLessThan(5900);
    expect(await page.evaluate(() => window.__windowSeat!.time.auto)).toBe(true);
    await page.keyboard.press('Space');
    const { distance, paused } = await ride(page);
    expect(paused).toBe(true);

    await wakeControls(page);
    // Pressed by the page: the menu's place on a small screen is another test's (#84).
    await page.locator('#settings-button').evaluate((el) => (el as HTMLElement).click());
    const share = page.locator('#settings-share');
    await expect(share).toHaveText('Copy a link to here');
    await share.evaluate((el) => (el as HTMLElement).click());
    await expect(share).toHaveText('Link copied');
    const link = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    expect(link.search).toBe(`?seed=7&at=${Math.round(distance)}&time=auto&hour=golden&weather=rain&season=passing&now=summer`);
    expect(errors).toEqual([]);
  });

  test('holds a place before distance 0 as any other: a ride opens there (#279)', async ({ page }) => {
    const errors = collectErrors(page);
    // Just away from the station seed 7 opens at: without the place the ride would begin at that, standing.
    const { stop } = openingStation(7);
    const from = Math.round(stop) + 40;
    await page.goto(`./?seed=7&at=${from}`);
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
    await page.keyboard.press('Space');
    const { distance, speed } = await ride(page);
    expect(distance).toBeGreaterThan(from);
    expect(distance).toBeLessThan(0);
    // It is still drawing away from there, as the ride was (#275): however long the frames took, as fast as one that stood there is by now.
    expect(speed).toBeCloseTo(Math.min(CRUISE_SPEED, Math.sqrt(2 * STATION_DEPART_ACCEL * (distance - stop))), 3);

    await wakeControls(page);
    await page.locator('#settings-button').evaluate((el) => (el as HTMLElement).click());
    const share = page.locator('#settings-share');
    await share.evaluate((el) => (el as HTMLElement).click());
    await expect(share).toHaveText('Link copied');
    const link = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    expect(link.searchParams.get('at')).toBe(String(Math.round(distance)));
    expect(errors).toEqual([]);
  });
});

test.describe('a link made at a station (#275)', () => {
  const SEED = 3735928559;
  const opened = async (page: Page, at: number): Promise<void> => {
    await page.goto(`./?seed=${SEED}&at=${at}&weather=clear`);
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(1);
  };

  test('as the train comes in, it opens braking, and stops there', async ({ page }) => {
    const errors = collectErrors(page);
    const station = nextStop(SEED, 41451);
    await opened(page, 41451);
    const { state, speed, stands, distance } = await page.evaluate(() => {
      const h = window.__windowSeat!;
      const { rideState: state, speed } = h;
      for (let i = 0; i < 10 && h.rideState !== 'STOPPED'; i++) h.simulate(2, 0.1, false);
      return { state, speed, stands: h.rideState, distance: h.distance };
    });
    // Slowly drawn frames may have brought it to its stop already.
    expect(['BRAKING', 'STOPPED']).toContain(state);
    expect(speed).toBeLessThan(CRUISE_SPEED * 0.6);
    expect(stands).toBe('STOPPED');
    expect(distance).toBe(station.stop);
    expect(errors).toEqual([]);
  });

  test('while it stands where a ride opens, before distance 0, it stands there again as briefly', async ({ page }) => {
    const errors = collectErrors(page);
    const { stop } = openingStation(SEED);
    // The first frame that is drawn: it stands for only a few seconds, and a slow machine takes longer to answer.
    await page.addInitScript(() => {
      const look = (): void => {
        const h = window.__windowSeat;
        if (!h || h.frames < 1) return void requestAnimationFrame(look);
        Object.assign(window, { __first: { state: h.rideState, dwell: h.dwellRemaining, distance: h.distance } });
      };
      requestAnimationFrame(look);
    });
    await opened(page, Math.round(stop));
    const first = await page.evaluate(() => (window as unknown as { __first: { state: string; dwell: number; distance: number } }).__first);
    expect(first).toMatchObject({ state: 'STOPPED', distance: stop });
    expect(first.dwell).toBeGreaterThan(0);
    expect(first.dwell).toBeLessThanOrEqual(OPENING_DWELL_S);
    expect(errors).toEqual([]);
  });

  test('while it stands with a train to meet, it stands until that has come and gone', async ({ page }) => {
    const errors = collectErrors(page);
    const station = nextStop(SEED, 41451);
    const meeting = meetingAt(SEED, station)!;
    expect(meeting.kind).toBe('through');
    await opened(page, Math.round(station.stop));
    const seen = await page.evaluate((left) => {
      const h = window.__windowSeat!;
      const first = { state: h.rideState, dwell: h.dwellRemaining };
      // To the moment its front passes the window, then to our own departure.
      h.simulate(Math.max(0, h.dwellRemaining - left), 0.1);
      const beside = h.otherTrain.ahead;
      h.simulate(h.dwellRemaining + 0.2, 0.1);
      return { ...first, beside, left: h.rideState, ahead: h.otherTrain.ahead };
    }, STATION_DWELL_S - meeting.at);
    expect(seen.state).toBe('STOPPED');
    expect(seen.dwell).toBeGreaterThan(OPENING_DWELL_S);
    expect(seen.beside).toBeCloseTo(0, 0);
    expect(seen.left).toBe('DEPARTING');
    expect(seen.ahead).toBeNull();
    expect(errors).toEqual([]);
  });
});

test.describe('fullscreen', () => {
  test('F and the button call requestFullscreen / exitFullscreen', async ({ page }) => {
    const errors = collectErrors(page);
    // Record the calls and fake the fullscreen state, so headless Chromium needs no real window.
    await page.addInitScript(() => {
      const calls: string[] = [];
      let element: Element | null = null;
      (window as unknown as { __fullscreenCalls: string[] }).__fullscreenCalls = calls;
      Object.defineProperty(Document.prototype, 'fullscreenElement', { configurable: true, get: () => element });
      Element.prototype.requestFullscreen = function (this: Element) {
        calls.push('request');
        element = this;
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
      };
      Document.prototype.exitFullscreen = function () {
        calls.push('exit');
        element = null;
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
      };
    });
    await page.goto('./');
    await started(page);
    const calls = () => page.evaluate(() => (window as unknown as { __fullscreenCalls: string[] }).__fullscreenCalls);
    const button = page.locator('#fullscreen-button');
    await wakeControls(page);
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-label', 'Fullscreen');

    await page.keyboard.press('f');
    expect(await calls()).toEqual(['request']);
    await expect(button).toHaveAttribute('aria-label', 'Exit fullscreen');
    await page.keyboard.press('Shift+F');
    expect(await calls()).toEqual(['request', 'exit']);
    await button.click();
    expect(await calls()).toEqual(['request', 'exit', 'request']);
    await button.click();
    expect(await calls()).toEqual(['request', 'exit', 'request', 'exit']);
    // Cmd / Ctrl + F stays the browser's.
    await page.keyboard.press('Control+f');
    expect(await calls()).toHaveLength(4);
    expect(errors).toEqual([]);
  });

  test('the button is hidden where the Fullscreen API is missing', async ({ page }) => {
    const errors = collectErrors(page);
    await page.addInitScript(() => {
      delete (Element.prototype as Partial<Element>).requestFullscreen;
      delete (Document.prototype as Partial<Document>).exitFullscreen;
    });
    await page.goto('./');
    await started(page);
    await wakeControls(page);
    await expect(page.locator('#pause-button')).toBeVisible();
    await expect(page.locator('#fullscreen-button')).toBeHidden();
    await page.keyboard.press('f');
    expect(errors).toEqual([]);
  });
});

/**
 * Pause the installed clock. It follows real time until then, and pauseAt refuses a time gone by:
 * so to a minute on, which no busy machine takes between the two calls. That is past the controls' first
 * showing, some seconds from the first picture (e2e/firstVisit.spec.ts), which is waited for: with the second
 * frame, the page has seen the first.
 */
async function pauseClock(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(1);
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 60_000);
}

test('the UI and the cursor hide after 2.5 s without input and return on input', async ({ page }) => {
  const errors = collectErrors(page);
  await page.clock.install();
  await page.goto('./');
  const controls = page.locator('#controls');
  const canvas = page.locator('#app canvas');
  const cursor = () => canvas.evaluate((el) => getComputedStyle(el).cursor);
  await expect(controls).toHaveCount(1);
  // A software-rendered load is slow: pause the clock, then start the countdown from a known input.
  await pauseClock(page);
  await page.mouse.move(100, 100);
  await expect(controls).toBeVisible();
  expect(await cursor()).not.toBe('none');

  await page.clock.fastForward(2400);
  await expect(controls).toBeVisible();
  await page.clock.fastForward(200);
  await expect(controls).toBeHidden();
  // Every control hides with the bar, the settings button among them.
  await expect(page.locator('#settings-button')).toBeHidden();
  expect(await cursor()).toBe('none');

  await page.mouse.move(200, 200);
  await expect(controls).toBeVisible();
  expect(await cursor()).not.toBe('none');

  // Input keeps it up: the countdown runs from the last input.
  await page.clock.fastForward(2000);
  await page.mouse.move(220, 210);
  await page.clock.fastForward(2000);
  await expect(controls).toBeVisible();
  await page.clock.fastForward(600);
  await expect(controls).toBeHidden();
  expect(await cursor()).toBe('none');

  await page.keyboard.press('Shift');
  await expect(controls).toBeVisible();
  expect(await cursor()).not.toBe('none');

  // An open settings menu holds the bar; once it closes, the bar hides after the usual delay.
  await page.locator('#settings-button').click();
  await expect(page.locator('#settings-menu')).toBeVisible();
  // Beside the menu, which lies in two halves over most of so low a page: the mouse resting on it would hold the bar as well.
  await page.mouse.move(40, 100);
  expect(await page.locator('#controls').evaluate((el) => el.contains(document.elementFromPoint(40, 100)))).toBe(false);
  await page.clock.fastForward(3000);
  await expect(controls).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-menu')).toBeHidden();
  await page.clock.fastForward(2600);
  await expect(controls).toBeHidden();

  // What T, W or Q has chosen is said in words for two seconds, as the picture may not show it (#335); the open menu shows it itself.
  const said = page.locator('#setting-said');
  await expect(said).toBeHidden();
  await page.keyboard.press('t');
  await expect(said).toHaveText('Time: Day');
  await expect(said).toBeVisible();
  await page.clock.fastForward(1000);
  await page.keyboard.press('w');
  await expect(said).toHaveText('Weather: Clear');
  await page.clock.fastForward(1900);
  await expect(said).toBeVisible();
  await page.clock.fastForward(200);
  await expect(said).toBeHidden();
  await expect(controls).toBeVisible();
  await page.locator('#settings-button').click();
  await page.keyboard.press('w');
  await expect(page.locator('#settings-weather-rain')).toHaveAttribute('aria-checked', 'true');
  await expect(said).toBeHidden();
  expect(errors).toEqual([]);
});

test('the UI stays up while a keyboard user has focus in it or the mouse rests on it', async ({ page }) => {
  const errors = collectErrors(page);
  await page.clock.install();
  await page.goto('./');
  const controls = page.locator('#controls');
  const pauseButton = page.locator('#pause-button');
  const html = page.locator('html');
  // The hide fades out over 300 ms before the bar (and its focus) goes: check the idle class,
  // and wait out the fade before checking focus.
  const fade = () => page.waitForTimeout(400);
  await expect(controls).toHaveCount(1);
  await pauseClock(page);

  // Tab onto the first button: it keeps focus and the bar stays shown past the delay.
  await page.keyboard.press('Tab');
  await expect(pauseButton).toBeFocused();
  await page.clock.fastForward(3000);
  await expect(html).not.toHaveClass(/ws-idle/);
  await fade();
  await expect(pauseButton).toBeFocused();
  await expect(controls).toBeVisible();
  // Shortcuts pressed while there keep the hold.
  await page.keyboard.press('Space');
  expect((await ride(page)).paused).toBe(true);
  await page.keyboard.press('Space');
  expect((await ride(page)).paused).toBe(false);
  await page.clock.fastForward(3000);
  await expect(html).not.toHaveClass(/ws-idle/);
  await fade();
  await expect(pauseButton).toBeFocused();
  await expect(controls).toBeVisible();

  // Tab on to Faster and press it with Enter up to the limit and once more: at the limit the
  // button is only marked aria-disabled, so it keeps focus and the bar stays.
  const faster = page.locator('#faster-button');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(faster).toBeFocused();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Enter');
  expect((await ride(page)).targetSpeed).toBeCloseTo(100 * KMH, 6);
  await expect(faster).toHaveAttribute('aria-disabled', 'true');
  await page.clock.fastForward(3000);
  await expect(html).not.toHaveClass(/ws-idle/);
  await fade();
  await expect(faster).toBeFocused();
  await expect(controls).toBeVisible();

  // Once focus leaves the bar, it hides after the usual delay.
  await faster.evaluate((el) => (el as HTMLElement).blur());
  await page.clock.fastForward(2400);
  await expect(controls).toBeVisible();
  await page.clock.fastForward(200);
  await expect(controls).toBeHidden();

  // A mouse resting on the bar holds it too; leaving starts the countdown.
  const box = await page.locator('#speed-value').boundingBox();
  if (!box) throw new Error('speed label has no box');
  // The first move shows the bar; the second lands on it now it can be hit.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(controls).toBeVisible();
  await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2);
  await page.clock.fastForward(3000);
  await expect(html).not.toHaveClass(/ws-idle/);
  await fade();
  await expect(controls).toBeVisible();
  await page.mouse.move(100, 100);
  await page.clock.fastForward(2400);
  await expect(controls).toBeVisible();
  await page.clock.fastForward(200);
  await expect(controls).toBeHidden();

  // A button focused by a mouse click does not hold the bar, and losing that focus as the
  // bar hides does not bring it back.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(controls).toBeVisible();
  // (The speed is at its limit here: Slower first, so Faster is enabled when clicked.)
  await page.locator('#slower-button').click();
  await page.locator('#faster-button').click();
  await expect(page.locator('#faster-button')).toBeFocused();
  await page.mouse.move(100, 100);
  await page.clock.fastForward(2600);
  await expect(controls).toBeHidden();
  await fade();
  await expect(html).toHaveClass(/ws-idle/);
  await expect(controls).toBeHidden();

  // Nor does it once a shortcut is pressed: Chrome then shows the clicked button's focus ring.
  const cursor = () => page.locator('#app canvas').evaluate((el) => getComputedStyle(el).cursor);
  for (const [id, key] of [
    ['#pause-button', 'Space'],
    ['#slower-button', 'ArrowUp'],
  ] as const) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(controls).toBeVisible();
    await page.locator(id).click();
    await page.mouse.move(100, 100);
    await page.keyboard.press(key);
    await expect(page.locator(id)).toBeFocused();
    await page.clock.fastForward(2600);
    await expect(controls).toBeHidden();
    expect(await cursor()).toBe('none');
  }
  expect((await ride(page)).paused).toBe(false);
  expect(errors).toEqual([]);
});

test.describe('wake lock', () => {
  /** Stubs `navigator.wakeLock` and the page visibility, recording requests and releases. */
  const stubWakeLock = (page: Page, reject = false) =>
    page.addInitScript((rejectRequests) => {
      const log: string[] = [];
      let visibility: DocumentVisibilityState = 'visible';
      const w = window as unknown as { __wakeLog: string[]; __setVisibility(state: DocumentVisibilityState): void };
      w.__wakeLog = log;
      w.__setVisibility = (state) => {
        visibility = state;
        document.dispatchEvent(new Event('visibilitychange'));
      };
      Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => visibility });
      Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => visibility !== 'visible' });
      const wakeLock = {
        request(type: string) {
          log.push(`request:${type}`);
          if (rejectRequests) return Promise.reject(new DOMException('Wake Lock denied', 'NotAllowedError'));
          const sentinel = Object.assign(new EventTarget(), {
            type,
            released: false,
            release() {
              log.push('release');
              sentinel.released = true;
              return Promise.resolve();
            },
          });
          return Promise.resolve(sentinel);
        },
      };
      Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => wakeLock });
    }, reject);

  const wakeLog = (page: Page) => page.evaluate(() => (window as unknown as { __wakeLog: string[] }).__wakeLog);
  const setVisibility = (page: Page, state: DocumentVisibilityState) =>
    page.evaluate((s) => (window as unknown as { __setVisibility(s: string): void }).__setVisibility(s), state);

  test('held while riding and visible; released on pause; re-requested on resume and return', async ({ page }) => {
    const errors = collectErrors(page);
    await stubWakeLock(page);
    await page.goto('./');
    await started(page);
    await expect.poll(() => wakeLog(page)).toEqual(['request:screen']);

    await page.keyboard.press('Space');
    await expect.poll(() => wakeLog(page)).toEqual(['request:screen', 'release']);
    await page.keyboard.press('Space');
    await expect.poll(() => wakeLog(page)).toEqual(['request:screen', 'release', 'request:screen']);

    await setVisibility(page, 'hidden');
    await expect.poll(() => wakeLog(page)).toEqual(['request:screen', 'release', 'request:screen', 'release']);
    await setVisibility(page, 'visible');
    await expect
      .poll(() => wakeLog(page))
      .toEqual(['request:screen', 'release', 'request:screen', 'release', 'request:screen']);

    // Returning to visibility while paused does not take a lock.
    await page.keyboard.press('Space');
    await setVisibility(page, 'hidden');
    await setVisibility(page, 'visible');
    await page.waitForTimeout(100);
    expect((await wakeLog(page)).filter((e) => e.startsWith('request'))).toHaveLength(3);
    expect(errors).toEqual([]);
  });

  test('a rejected request is logged, not thrown', async ({ page }) => {
    const errors = collectErrors(page);
    const warnings: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'warning') warnings.push(msg.text());
    });
    await stubWakeLock(page, true);
    await page.goto('./');
    await started(page);
    await expect.poll(() => warnings.some((w) => w.includes('Wake Lock request failed'))).toBe(true);
    // The ride carries on, and pausing and resuming still work.
    await page.keyboard.press('Space');
    await page.keyboard.press('Space');
    await expect.poll(() => wakeLog(page)).toEqual(['request:screen', 'request:screen']);
    expect((await ride(page)).paused).toBe(false);
    expect(errors).toEqual([]);
    // Nothing is shown on the page for the failure.
    await expect(page.getByText(/wake lock/i)).toHaveCount(0);
  });
});

test.describe('reduced motion', () => {
  test('starts slower, without sway, with fewer near poles, and Up still raises the speed', async ({ page }) => {
    const errors = collectErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('./');
    await started(page);
    const state = await page.evaluate(() => {
      const h = window.__windowSeat!;
      return { targetSpeed: h.targetSpeed, motion: h.motion, sway: h.sway };
    });
    expect(state.targetSpeed).toBeLessThan(60 * KMH);
    expect(state.motion.reduced).toBe(true);
    expect(state.motion.sway).toBe(0);
    expect(state.sway).toBe(0);
    expect(state.motion.nearDensity).toBeLessThan(1);
    await expect(page.locator('#speed-value')).toHaveText(`${Math.round(state.targetSpeed * 3.6)} km/h`);
    // Sway amplitude 0: the body, the knock's nod and the straps all hold still while riding.
    await moreFrames(page, 3);
    expect(await swayMagnitude(page)).toBe(0);

    await page.keyboard.press('ArrowUp');
    expect((await ride(page)).targetSpeed).toBeGreaterThan(state.targetSpeed);
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowUp');
    expect((await ride(page)).targetSpeed).toBeCloseTo(100 * KMH, 6);
    expect(errors).toEqual([]);
  });

  test('without the preference, the ride starts at cruise speed with sway and every near pole', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('./');
    await started(page);
    const state = await page.evaluate(() => {
      const h = window.__windowSeat!;
      return { targetSpeed: h.targetSpeed, motion: h.motion };
    });
    expect(state.targetSpeed).toBeCloseTo(60 * KMH, 6);
    expect(state.motion).toEqual({ reduced: false, sway: 1, nearDensity: 1 });
    await expect.poll(() => swayMagnitude(page), RENDER_WAIT).toBeGreaterThan(0);
  });

  test('the same view has fewer near poles under reduced motion', async ({ page }) => {
    // Frozen at one place on one line, so both loads see exactly the same stretch. Drawn small,
    // so the 80 frames of the two rides along it stay cheap on SwiftShader (#78): a pole's place
    // is a fraction of the canvas, the same at any size of the same aspect.
    await page.setViewportSize(COUNTS_VIEWPORT);
    const url = './?seed=7&freeze=1000';
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(url);
    await started(page);
    const full = { built: (await nearPoles(page)).built, seen: await polesSeenAlong(page) };
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(url);
    await started(page);
    const reduced = { built: (await nearPoles(page)).built, seen: await polesSeenAlong(page) };
    const detail = JSON.stringify({ full, reduced });
    // About half as many: thinned by the pole's index along the line, not at random.
    expect(reduced.seen, detail).toBeLessThan(full.seen * 0.75);
    expect(reduced.seen, detail).toBeGreaterThan(0);
    expect(reduced.built, detail).toBeLessThan(full.built);
  });

  test('turning the preference on mid-ride stops the sway and thins the poles, and off brings them back', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    const url = './?seed=7&freeze=1000';
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(url);
    await started(page);
    const full = await nearPoles(page);
    const motion = () => page.evaluate(() => window.__windowSeat!.motion);
    expect(await swayMagnitude(page)).toBeGreaterThan(0);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(motion, RENDER_WAIT).toEqual({ reduced: true, sway: 0, nearDensity: 0.5 });
    await moreFrames(page);
    expect(await swayMagnitude(page)).toBe(0);
    // The near chunks already built are rebuilt with fewer poles.
    const thinned = await nearPoles(page);
    expect(thinned.built, JSON.stringify({ full, thinned })).toBeLessThan(full.built);
    // The speed is the rider's once riding: a live change leaves it alone.
    expect((await ride(page)).targetSpeed).toBeCloseTo(60 * KMH, 6);

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(motion, RENDER_WAIT).toEqual({ reduced: false, sway: 1, nearDensity: 1 });
    await moreFrames(page);
    expect(await swayMagnitude(page)).toBeGreaterThan(0);
    expect(await nearPoles(page)).toEqual(full);
    expect(errors).toEqual([]);
  });

  test('a preference change while paused shows at once', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('./?seed=7');
    await started(page);
    await postersPrinted(page);
    await page.keyboard.press('Space');
    expect((await ride(page)).paused).toBe(true);
    const full = await nearPoles(page);
    expect(await swayMagnitude(page)).toBeGreaterThan(0);
    const before = await frames(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => frames(page), RENDER_WAIT).toBe(before + 1);
    expect(await swayMagnitude(page)).toBe(0);
    expect((await nearPoles(page)).built).toBeLessThan(full.built);
    expect((await ride(page)).paused).toBe(true);
  });
});

test('the credit links to the hub and to the code, shows and hides with the controls, and stands clear of them', async ({ page }) => {
  await page.goto('./?seed=7&freeze=500');
  await started(page);
  // On a slow machine their first showing may be over by now.
  await wakeControls(page);
  const credit = page.locator('#credit');
  const [hub, code] = [credit.getByRole('link', { name: 'Singular Gadget Lab' }), credit.getByRole('link', { name: 'GitHub' })];
  await expect(hub).toHaveAttribute('href', 'https://zeikar.dev/');
  await expect(code).toHaveAttribute('href', 'https://github.com/zeikar/window-seat');
  // A slip of the thumb, two pixels under the buttons, ends no ride.
  for (const link of [hub, code]) await expect(link).toHaveAttribute('target', '_blank');
  for (const [width, height] of [
    [1280, 720],
    [640, 360],
    [600, 360],
    [375, 667],
    [320, 568],
  ] as const) {
    await page.setViewportSize({ width, height });
    await wakeControls(page);
    await expect(credit).toBeVisible();
    const line = (await credit.boundingBox())!;
    const bar = (await page.locator('#controls').boundingBox())!;
    expect(line.x + line.width <= bar.x || line.y >= bar.y + bar.height, `apart at ${width}×${height}`).toBe(true);
    expect(line.y + line.height, `on the page at ${width}×${height}`).toBeLessThanOrEqual(height);
  }
  await expect(page.locator('html')).toHaveClass(/ws-idle/, RENDER_WAIT);
  await expect(credit).toBeHidden();

  // A mouse that rests on either link keeps the line and the bar.
  for (const link of [hub, code]) {
    await wakeControls(page);
    await link.hover();
    await page.waitForTimeout(3000);
    await expect(credit).toBeVisible();
    await page.mouse.move(100, 100);
    await expect(page.locator('html')).toHaveClass(/ws-idle/, RENDER_WAIT);
  }

  // So does a keyboard user on it.
  await wakeControls(page);
  await page.locator('#fullscreen-button').focus();
  await page.keyboard.press('Tab');
  await expect(hub).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(code).toBeFocused();
  await page.waitForTimeout(3000);
  await expect(page.locator('html')).not.toHaveClass(/ws-idle/);
  await expect(credit).toBeVisible();
});

test('screenshot with the controls shown', async ({ page }, testInfo) => {
  await page.goto('./');
  await started(page);
  // At 720p one frame is enough.
  await stopLoop(page);
  await resizeTo(page, { width: 1280, height: 720 });
  await page.mouse.move(640, 360);
  await expect(page.locator('#controls')).toBeVisible();
  await page.locator('#faster-button').hover();
  await page.waitForTimeout(300);
  await page.screenshot({ path: testInfo.outputPath('controls.png') });
});
