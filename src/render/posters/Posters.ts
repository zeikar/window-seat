import { TextureSource, type Texture } from 'three';
import { POSTER_FIRST_TEXELS, POSTER_IDLE } from '../../config';
import type { DrawnOnce } from '../drawnOnce';
import { PRESETS, type QualityPreset } from '../quality';
import { atlasSize, cellOf } from './atlas';
import type { drawFigure } from './figures/figures';
import { hangPosters } from './hang';
import { Print, SHEET_HEIGHT, SHEET_WIDTH, type PrintContext } from './print';
import { hasPicture, SHEET_NAMES, SHEETS, type SheetName } from './sheets';

/*
 * The carriage's advertisements in their one texture. From the first frame the sheets hang there small and
 * wordless, bars in place of their lines, and six of them without their figures. Once the faces and the figures'
 * drawings (figures/, a chunk of their own) have come they are printed again while the page is idle, a sheet or a part of a
 * figure at a time, onto a canvas of the preset's size and from it into a texture of its own, which takes the first one's
 * place when all are in it. That printing goes without what fails or is long in coming, and another follows when it is there.
 * The canvas stays: a lost graphics context takes the sheets from there.
 */

/** Draws a sheet's figure, a part a step. */
type DrawFigure = typeof drawFigure;

export interface PosterSurface {
  readonly image: TexImageSource;
  readonly context: PrintContext & Pick<CanvasRenderingContext2D, 'getImageData'>;
}

/** What takes a printing to the GPU bit by bit, so that no one upload is long (upload.ts). */
export interface PosterUpload {
  /** Make room for a texture of its image's size. */
  begin(texture: Texture): void;
  /** Send one sheet's cell, its top left at (x, y) of the image; with the `last` of them the texture is ready to draw. */
  send(texture: Texture, cell: ImageData, x: number, y: number, last: boolean): void;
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

export const whenIdle: WhenIdle = (work) => {
  if (typeof requestIdleCallback === 'function') {
    const asked = performance.now();
    requestIdleCallback(
      (deadline) => {
        // A page with no idle time draws slow frames: a share of the wait for this moment doesn't show in the next of
        // them, and one sheet a frame would take half a minute.
        const now = performance.now();
        const until = now + Math.max(POSTER_IDLE.lateMs, (now - asked) * POSTER_IDLE.lateShare);
        work(deadline.didTimeout ? () => until - performance.now() : () => deadline.timeRemaining());
      },
      { timeout: POSTER_IDLE.waitMs },
    );
  } else setTimeout(() => work(() => 0), POSTER_IDLE.elseMs);
};

/** Print a place's sheet into its cell, step by step: a figure takes too long for one moment. Without `figures` its sheet is left with its ground. */
export function* printSheet(context: PrintContext, name: SheetName, place: number, texels: number, words: boolean, figures: DrawFigure | null): Generator<void, void> {
  const { x, y, width, height, gutter } = cellOf(place, texels);
  const scale = texels / SHEET_WIDTH;
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
  context.setTransform(scale, 0, 0, scale, x + gutter, y + gutter);
  // Every copy of a sheet is the same one, whatever the line.
  const print = new Print(context, words, SHEET_NAMES.indexOf(name) + 1, texels <= POSTER_FIRST_TEXELS);
  if (hasPicture(name)) {
    print.ground(print.down(0, SHEET_HEIGHT, ...SHEETS[name].picture.ground));
    if (figures) yield* figures(context, name);
    print.onPaper();
  }
  SHEETS[name].draw(print);
  print.finish();
  context.restore();
}

export interface PostersOptions {
  readonly surface?: PosterSurfaceFactory;
  readonly idle?: WhenIdle;
  /** Without it a printing goes up whole, when it is first drawn. */
  readonly upload?: PosterUpload;
  /** A new printing hangs, in this texture, the one before it freed: what holds a picture of the carriage is out of date. */
  readonly onHung?: (texture: Texture) => void;
}

export class Posters implements DrawnOnce {
  /** The sheet of every place (hang.ts). */
  readonly sheets: readonly SheetName[];
  private readonly surface: PosterSurfaceFactory;
  private readonly idle: WhenIdle;
  private readonly upload: PosterUpload | undefined;
  private readonly onHung: (texture: Texture) => void;
  private texels: number;
  private words = false;
  private figures: DrawFigure | null = null;
  /** The faces and the figures have come, or are late or have failed: until then the first small printing does. */
  private asked = false;
  /** The texture being printed; one begun later puts it out of date. */
  private next: Texture | null = null;
  private run = 0;
  private hung: { readonly texels: number; readonly words: boolean; readonly figures: boolean } | null = null;

  constructor(
    /** What hangs. */
    private texture: Texture,
    seed: number,
    preset: QualityPreset,
    options: PostersOptions = {},
  ) {
    this.sheets = hangPosters(seed);
    this.texels = PRESETS[preset].posters.texels;
    this.surface = options.surface ?? domPosterSurface;
    this.idle = options.idle ?? whenIdle;
    this.upload = options.upload;
    this.onHung = options.onHung ?? (() => undefined);
    const first = this.surface(...atlasSize(POSTER_FIRST_TEXELS));
    if (!first) return;
    this.sheets.forEach((name, place) => [...printSheet(first.context, name, place, POSTER_FIRST_TEXELS, false, null)]);
    texture.image = first.image;
    texture.needsUpdate = true;
    this.hung = { texels: POSTER_FIRST_TEXELS, words: false, figures: false };
  }

  /** Whether the sheets hang with their words and figures, at the preset's size. */
  get printed(): boolean {
    return this.hung !== null && this.hung.words && this.hung.figures && this.hung.texels === this.texels;
  }

  /** How wide (texels) the sheets that hang were printed. */
  get hungTexels(): number {
    return this.hung?.texels ?? 0;
  }

  /** The faces have come. */
  fontsReady(): void {
    this.words = true;
    this.come();
  }

  /** The figures' drawings have come. */
  figuresReady(figures: DrawFigure): void {
    this.figures = figures;
    this.come();
  }

  /** The faces or the figures have failed or are long in coming: until they do the sheets go without them, but at their full size. */
  late(): void {
    if (!this.asked) this.printAll();
  }

  /** One printing for both, unless one of them is late. */
  private come(): void {
    if (this.asked || (this.words && this.figures)) this.printAll();
  }

  setQuality(preset: QualityPreset): void {
    const { texels } = PRESETS[preset].posters;
    if (texels === this.texels) return;
    this.texels = texels;
    if (this.asked) this.printAll();
  }

  /** A new graphics context (drawnOnce.ts): what hangs is sent whole from its canvas, and a printing under way, whose sheets are lost, begun again. */
  restore(): void {
    if (this.next) this.printAll();
  }

  private printAll(): void {
    this.asked = true;
    const run = ++this.run;
    this.next?.dispose();
    this.next = null;
    const { texels, words, figures } = this;
    if (this.hung?.texels === texels && this.hung.words === words && this.hung.figures === (figures !== null)) return;
    let surface: PosterSurface | null = null;
    let texture = this.texture;
    let place = 0;
    let sheet: ReturnType<typeof printSheet> | null = null;
    const work = (left: () => number): void => {
      if (run !== this.run) return;
      if (!surface) {
        surface = this.surface(...atlasSize(texels));
        if (!surface) return;
        texture = this.next = this.blank(surface.image);
        // Room for them all is work enough for one moment.
        return this.idle(work);
      }
      // As many steps as the idle time holds, going by the one before; one at the least.
      let took: number;
      do {
        const from = performance.now();
        sheet ??= printSheet(surface.context, this.sheets[place]!, place, texels, words, figures);
        if (sheet.next().done) {
          if (this.upload) {
            const { x, y, width, height } = cellOf(place, texels);
            this.upload.send(texture, surface.context.getImageData(x, y, width, height), x, y, place === this.sheets.length - 1);
          }
          sheet = null;
          place++;
        } else surface.context.getImageData(0, 0, 1, 1); // a canvas puts its drawing off until it is read, which would leave the last part all of it
        took = performance.now() - from;
      } while (place < this.sheets.length && left() > took * 1.5);
      if (place < this.sheets.length) return this.idle(work);
      this.texture.dispose();
      this.texture = texture;
      this.next = null;
      this.hung = { texels, words, figures: figures !== null };
      this.onHung(texture);
    };
    this.idle(work);
  }

  /** A texture like the one that hangs, for another picture. */
  private blank(image: TexImageSource): Texture {
    const texture = this.texture.clone();
    texture.source = new TextureSource(image);
    texture.needsUpdate = true;
    this.upload?.begin(texture);
    return texture;
  }
}
