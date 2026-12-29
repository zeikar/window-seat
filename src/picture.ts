import { SEED_PARAM } from './seed';
import { featureAt } from './world/line';
import { stationName } from './world/stationNames';

/*
 * The view as a picture (#298): what the canvas shows, as a PNG that goes to the rider's downloads. The menu and the
 * hints are the page's, not the canvas's, so none is in it. Nothing is sent, and nothing kept once it is saved.
 */

/** What is drawn on the canvas, and how it is drawn once more as it stands. */
export interface Drawing {
  readonly canvas: Pick<HTMLCanvasElement, 'toBlob'>;
  /** Draw the frame that is shown again, moving nothing. */
  draw(): void;
  /** The graphics context is lost: the canvas is blank. */
  lost(): boolean;
}

/** What became of a picture; `left`: the rider put the share sheet away. */
export type Saved = 'saved' | 'failed' | 'left';

/** How long the file stays after the click (ms): Safari asks the rider first, and reads it only then. */
const KEPT_MS = 60_000;

/**
 * The frame on the canvas as a PNG, at the size it is drawn, or null where there is none to be had. The browser may
 * clear a canvas once it has shown it, so the frame is drawn again and read in the same task.
 */
export function takePicture({ canvas, draw, lost }: Drawing): Promise<Blob | null> {
  if (lost()) return Promise.resolve(null);
  draw();
  if (lost()) return Promise.resolve(null);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/** The picture's file name, in plain ASCII: the station whose platform is outside, or the line's seed, and the rider's own date and time. */
export function pictureName(seed: number, distance: number, now: Date): string {
  const feature = featureAt(seed, distance);
  const where = feature?.kind === 'station' ? stationName(seed, feature.segment).romaji.normalize('NFD').replace(/[^a-z]/gi, '').toLowerCase() : `${SEED_PARAM}-${seed}`;
  const two = (value: number): string => String(value).padStart(2, '0');
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  return `window-seat-${where}-${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}.png`;
}

/** The parts of a page a picture is saved with. */
export interface PicturePage {
  readonly document: Pick<Document, 'createElement'>;
  readonly navigator: Partial<Pick<Navigator, 'canShare' | 'share'>>;
  readonly URL: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>;
  setTimeout(callback: () => void, ms: number): unknown;
}

/**
 * Put a picture among the rider's downloads. A page opened from an iPhone's home screen has no downloads: a link to a
 * file fills it with that file, and there may be no way back to the ride. There, and where links know no `download`,
 * the share sheet takes it instead, which has "Save Image"; without the sheet it fails, and the ride stays.
 */
export async function keepPicture(picture: Blob, name: string, page: PicturePage): Promise<Saved> {
  const link = page.document.createElement('a');
  // Only iOS and iPadOS have the property.
  const fromHomeScreen = (page.navigator as { readonly standalone?: boolean }).standalone === true;
  if (fromHomeScreen || !('download' in link)) {
    const files = [new File([picture], name, { type: 'image/png' })];
    if (!page.navigator.share || !page.navigator.canShare?.({ files })) return 'failed';
    try {
      await page.navigator.share({ files });
      return 'saved';
    } catch (error) {
      return (error as Error).name === 'AbortError' ? 'left' : 'failed';
    }
  }
  const address = page.URL.createObjectURL(picture);
  link.href = address;
  link.download = name;
  // Never in the page, so nothing that listens there, as what counts its visits does, hears of it.
  link.click();
  page.setTimeout(() => page.URL.revokeObjectURL(address), KEPT_MS);
  return 'saved';
}

/** Take the picture of what is drawn and save it. A failure is told, never thrown. */
export async function savePicture(drawing: Drawing, name: string, page: PicturePage): Promise<Saved> {
  try {
    const picture = await takePicture(drawing);
    return picture ? await keepPicture(picture, name, page) : 'failed';
  } catch (error) {
    console.warn('window-seat: the picture could not be saved', error);
    return 'failed';
  }
}
