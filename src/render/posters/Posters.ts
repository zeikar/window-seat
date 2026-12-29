import type { Texture } from 'three';
import { POSTER_FIRST_TEXELS, POSTER_IDLE } from '../../config';
import { PRESETS, type QualityPreset } from '../quality';
import { atlasSize, cellOf } from './atlas';
import { hangPosters } from './hang';
import { Print, SHEET_WIDTH, type PrintContext } from './print';
import { SHEET_NAMES, SHEETS, type Sheet, type SheetName } from './sheets';

/*
 * The carriage's advertisements in their one texture. From the first frame the sheets hang there small and
 * wordless, bars in place of their lines. Once the faces have come they are printed again, a sheet at a time
 * while the page is idle, onto a canvas of the preset's size, and shown all at once, in one upload. Without
 * the faces that printing is wordless too. The canvas stays: a lost graphics context takes it from there.
 */

export interface PosterSurface {
  readonly image: TexImageSource;
  readonly context: PrintContext & Pick<CanvasRenderingContext2D, 'clearRect'>;
}

/** Makes a surface to print on; null where there is no 2D canvas. */
export type PosterSurfaceFactory = (width: number, height: number) => PosterSurface | null;

/** A canvas kept in memory, not on the GPU: it is read back for the upload. Null outside a page (unit tests run in Node). */
export const domPosterSurface: PosterSurfaceFactory = (width, height) => {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  return context ? { image: canvas, context } : null;
};

/** Runs `work` when the page has nothing else to do, telling it how long that will last (ms). */
export type WhenIdle = (work: (left: () => number) => void) => void;

const whenIdle: WhenIdle = (work) => {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(
      (deadline) => {
        // A page with no idle time draws slow frames: a few sheets in each don't show, and one a frame would take half a minute.
        const until = performance.now() + POSTER_IDLE.lateMs;
        work(deadline.didTimeout ? () => until - performance.now() : () => deadline.timeRemaining());
      },
      { timeout: POSTER_IDLE.waitMs },
    );
  } else setTimeout(() => work(() => 0), POSTER_IDLE.elseMs);
};

/** Print a place's sheet into its cell. */
export function printSheet(context: PrintContext, name: SheetName, place: number, texels: number, words: boolean): void {
  const { x, y, width, height, gutter } = cellOf(place, texels);
  const scale = texels / SHEET_WIDTH;
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
  context.setTransform(scale, 0, 0, scale, x + gutter, y + gutter);
  // Every copy of a sheet is the same one, whatever the line.
  const print = new Print(context, words, SHEET_NAMES.indexOf(name) + 1);
  (SHEETS[name] as Sheet).draw(print);
  print.finish();
  context.restore();
}

export interface PostersOptions {
  readonly surface?: PosterSurfaceFactory;
  readonly idle?: WhenIdle;
  /** A new printing hangs, to be sent to the GPU: what holds a picture of the carriage is out of date. */
  readonly onHung?: () => void;
}

export class Posters {
  /** The sheet of every place (hang.ts). */
  readonly sheets: readonly SheetName[];
  private readonly surface: PosterSurfaceFactory;
  private readonly idle: WhenIdle;
  private readonly onHung: () => void;
  private texels: number;
  private words = false;
  /** The faces have come or failed: until then the first small printing does. */
  private asked = false;
  /** The printing under way; one begun later puts it out of date. */
  private run = 0;
  private hung: { readonly texels: number; readonly words: boolean } | null = null;

  constructor(
    private readonly texture: Texture,
    seed: number,
    preset: QualityPreset,
    options: PostersOptions = {},
  ) {
    this.sheets = hangPosters(seed);
    this.texels = PRESETS[preset].posters.texels;
    this.surface = options.surface ?? domPosterSurface;
    this.idle = options.idle ?? whenIdle;
    this.onHung = options.onHung ?? (() => undefined);
    const first = this.begin(POSTER_FIRST_TEXELS);
    if (!first) return;
    this.sheets.forEach((name, place) => printSheet(first.context, name, place, POSTER_FIRST_TEXELS, false));
    this.hang(first, POSTER_FIRST_TEXELS, false);
  }

  /** Whether the sheets hang with their words, at the preset's size. */
  get printed(): boolean {
    return this.hung !== null && this.hung.words && this.hung.texels === this.texels;
  }

  /** How wide (texels) the sheets that hang were printed. */
  get hungTexels(): number {
    return this.hung?.texels ?? 0;
  }

  /** The faces have come: print the words. */
  fontsReady(): void {
    this.words = true;
    this.printAll();
  }

  /** The faces did not come, and may yet: until then the sheets do without words, but at their full size. */
  fontsFailed(): void {
    this.printAll();
  }

  setQuality(preset: QualityPreset): void {
    const { texels } = PRESETS[preset].posters;
    if (texels === this.texels) return;
    this.texels = texels;
    if (this.asked) this.printAll();
  }

  private printAll(): void {
    this.asked = true;
    const run = ++this.run;
    const { texels, words } = this;
    if (this.hung?.texels === texels && this.hung.words === words) return;
    let surface: PosterSurface | null = null;
    let place = 0;
    const work = (left: () => number): void => {
      if (run !== this.run) return;
      surface ??= this.begin(texels);
      if (!surface) return;
      // As many as the idle time holds, going by the one before; one at the least.
      let took: number;
      do {
        const from = performance.now();
        printSheet(surface.context, this.sheets[place]!, place, texels, words);
        took = performance.now() - from;
      } while (++place < this.sheets.length && left() > took * 1.5);
      if (place < this.sheets.length) return this.idle(work);
      this.hang(surface, texels, words);
      this.onHung();
    };
    this.idle(work);
  }

  private begin(texels: number): PosterSurface | null {
    return this.surface(...atlasSize(texels));
  }

  private hang(surface: PosterSurface, texels: number, words: boolean): void {
    // A texture's storage keeps its size: another size needs another storage.
    this.texture.dispose();
    this.texture.image = surface.image;
    this.texture.needsUpdate = true;
    this.hung = { texels, words };
  }
}
