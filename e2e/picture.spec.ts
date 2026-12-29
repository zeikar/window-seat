import { expect, test, type Download, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openingStation } from '../src/world/line';
import { stationName } from '../src/world/stationNames';
import { RENDER_WAIT } from './timing';
import { postersPrinted, SMALL_VIEWPORT, stopLoop, waitFrames, watchProblems } from './views';

// The menu saves the view as a picture (#298): the file is the frame on the canvas, pixel for pixel.

test.use({ viewport: SMALL_VIEWPORT });

const openMenu = (page: Page): Promise<void> => page.locator('#settings-button').evaluate((el) => (el as HTMLElement).click());

/** The file of a download, as it reached the disk. */
const file = async (download: Download): Promise<string> => (await readFile(await download.path())).toString('base64');

/** The saved picture decoded, beside the canvas drawn again as it stands: their sizes, and by how much they differ at most. */
const compare = (page: Page, png: string) =>
  page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const picture = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = document.querySelector('canvas')!;
    const pixels = (source: CanvasImageSource, width: number, height: number): Uint8ClampedArray => {
      const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
      context.drawImage(source, 0, 0);
      return context.getImageData(0, 0, width, height).data;
    };
    // Draws, and the canvas is read in the same task.
    window.__windowSeat!.frameDigest();
    const shown = pixels(canvas, canvas.width, canvas.height);
    const saved = pixels(picture, picture.width, picture.height);
    let apart = 0;
    let seeThrough = 0;
    const colours = new Set<number>();
    for (let i = 0; i < saved.length; i++) {
      apart = Math.max(apart, Math.abs(saved[i]! - (shown[i] ?? 999)));
      if (i % 4 !== 3) continue;
      if (saved[i] !== 255) seeThrough++;
      colours.add((saved[i - 3]! << 16) | (saved[i - 2]! << 8) | saved[i - 1]!);
    }
    return { saved: [picture.width, picture.height], canvas: [canvas.width, canvas.height], apart, seeThrough, colours: colours.size };
  }, png);

for (const quality of ['low', 'medium'] as const) {
  test(`?quality=${quality}: the menu saves the frame that is shown, riding and paused, and says so`, async ({ page }) => {
    const problems = watchProblems(page);
    await page.goto(`./?seed=7&at=5230&quality=${quality}`);
    await postersPrinted(page);
    await waitFrames(page, 2);
    const downloads: Download[] = [];
    page.on('download', (download) => downloads.push(download));
    const sent: string[] = [];
    page.on('request', (request) => void (request.url().startsWith('blob:') || sent.push(request.url())));

    // Under way: no frame of the loop comes between, nothing moves, and a second press meanwhile is none.
    await openMenu(page);
    const item = page.locator('#settings-save');
    await expect(item).toHaveText('Save a picture');
    const ride = await page.evaluate(async () => {
      const h = window.__windowSeat!;
      const now = () => ({ frames: h.frames, distance: h.distance });
      const read = new Promise<ReturnType<typeof now>>((resolve) => {
        const { toBlob } = HTMLCanvasElement.prototype;
        HTMLCanvasElement.prototype.toBlob = function (...args) {
          HTMLCanvasElement.prototype.toBlob = toBlob;
          resolve(now());
          toBlob.apply(this, args);
        };
      });
      const pressed = now();
      const button = document.getElementById('settings-save')!;
      button.click();
      button.click();
      return { pressed, read: await read, says: button.textContent };
    });
    expect(ride.read).toEqual(ride.pressed);
    expect(ride.says).toBe('Saving…');
    await expect(item).toHaveText('Picture saved', RENDER_WAIT);
    await expect(page.locator('#settings-status')).toHaveText('Picture saved');
    await expect.poll(() => downloads.length).toBe(1);
    expect(downloads[0]!.suggestedFilename()).toMatch(/^window-seat-seed-7-\d{4}-\d\d-\d\d-\d{6}\.png$/);
    const riding = await file(downloads[0]!);

    // Paused, by the keyboard. The picture is what is seen, carriage and all: the canvas, drawn again with nothing moved.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => window.__windowSeat!.paused)).toBe(true);
    await openMenu(page);
    await page.keyboard.press('End');
    await expect(item).toBeFocused();
    await expect(item).toHaveText('Save a picture');
    const frames = await page.evaluate(() => window.__windowSeat!.frames);
    await page.keyboard.press('Space');
    await expect(item).toHaveText('Picture saved', RENDER_WAIT);
    await expect(item).toBeFocused();
    await expect.poll(() => downloads.length).toBe(2);
    expect(await page.evaluate(() => window.__windowSeat!.frames)).toBe(frames);
    const paused = await compare(page, await file(downloads[1]!));
    expect(paused.saved).toEqual(paused.canvas);
    expect(paused).toMatchObject({ apart: 0, seeThrough: 0 });
    expect(paused.colours).toBeGreaterThan(1000);

    // Enter held: its repeats come after the picture is saved too, and save no other.
    await page.keyboard.down('Enter');
    await expect.poll(() => downloads.length, RENDER_WAIT).toBe(3);
    await expect(item).toHaveText('Picture saved', RENDER_WAIT);
    // Each click of the button would say so before the next key.
    for (let i = 0; i < 3; i++) {
      await page.keyboard.down('Enter');
      expect(await item.textContent()).toBe('Picture saved');
    }
    await page.keyboard.up('Enter');
    expect(downloads).toHaveLength(3);

    // The moving one is as whole; the train has gone on since.
    const moving = await compare(page, riding);
    expect(moving.saved).toEqual(moving.canvas);
    expect(moving.seeThrough).toBe(0);
    expect(moving.colours).toBeGreaterThan(1000);

    expect(sent).toEqual([]);
    expect(problems).toEqual([]);
    await stopLoop(page);
  });
}

test('at a station the file has its name, and without a graphics context it says it could not', async ({ page }) => {
  const station = openingStation(7);
  await page.goto('./?seed=7&quality=low');
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 1, null, RENDER_WAIT);
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  await openMenu(page);
  const item = page.locator('#settings-save');
  await item.evaluate((el) => (el as HTMLElement).click());
  await expect(item).toHaveText('Picture saved', RENDER_WAIT);
  await expect.poll(() => downloads.length).toBe(1);
  expect(downloads[0]!.suggestedFilename()).toContain(`window-seat-${stationName(7, station.segment).romaji.toLowerCase()}-`);

  await page.evaluate(async () => {
    const canvas = document.querySelector('canvas')!;
    const lost = new Promise((resolve) => canvas.addEventListener('webglcontextlost', resolve, { once: true }));
    canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
    await lost;
  });
  await item.evaluate((el) => (el as HTMLElement).click());
  await expect(item).toHaveText('Could not save it');
  await expect(page.locator('#settings-status')).toHaveText('Could not save it');
  expect(downloads).toHaveLength(1);
});
