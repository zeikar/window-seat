import { TextureSource, type Texture } from 'three';
import { POSTER_FIRST_TEXELS, POSTER_IDLE } from '../../config';
import { POSTER } from '../../palette';
import type { Season } from '../../sim/season';
import type { DrawnOnce } from '../drawnOnce';
import { PRESETS, type QualityPreset } from '../quality';
import { atlasSize, cellOf } from './atlas';
import type { drawFigure } from './figures/figures';
import { drawParts } from './figures/kit';
import { hangPosters } from './hang';
import { Print, SHEET_HEIGHT, SHEET_WIDTH, type PrintContext } from './print';
import type { SeasonSheets, Version } from './seasons/table';
import { hasPicture, isSeasonal, SHEET_NAMES, SHEETS, type SheetName } from './sheets';

/*
 * The carriage's advertisements in their one texture. From the first frame the sheets hang there small and
 * wordless, bars in place of their lines, and nine of them without their drawings. Once the faces and those
 * drawings (figures/, a chunk of their own) have come they are printed again while the page is idle, a sheet or a part of a
 * drawing at a time, onto a canvas of the preset's size and from it into a texture of its own, which takes the first one's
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

/**
 * Print a place's sheet into its cell, step by step: a figure takes too long for one moment. Without `figures` its sheet is left with
 * its ground. `version`: another season's (seasons/table.ts); null where that has not come, which leaves plain paper.
 */
export function* printSheet(context: PrintContext, name: SheetName, place: number, texels: number, words: boolean, figures: DrawFigure | null, version?: Version | null): Generator<void, void> {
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
  if (version === null) print.ground(POSTER.print.paper);
  else {
    if (hasPicture(name)) {
      print.ground(print.down(0, SHEET_HEIGHT, ...(version?.ground ?? SHEETS[name].picture.ground)));
      if (figures) yield* version?.drawing ? drawParts(context, version.drawing) : figures(context, name);
      print.onPaper();
    }
    (version ?? SHEETS[name]).draw(print);
  }
  print.finish();
  context.restore();
}

/** A moment of some length, soon: for what prints under a veil, where no frame is looked at. */
export const veiled: WhenIdle = (work) => {
  setTimeout(() => {
    const until = performance.now() + POSTER_IDLE.veiledMs;
    work(() => until - performance.now());
  }, 0);
};

export interface PostersOptions {
  readonly surface?: PosterSurfaceFactory;
  readonly idle?: WhenIdle;
  /** Without it a printing goes up whole, when it is first drawn. */
  readonly upload?: PosterUpload;
  /** A new printing hangs, in this texture, the one before it freed: what holds a picture of the carriage is out of date. */
  readonly onHung?: (texture: Texture) => void;
  /** The season in force as they are hung (#379). */
  readonly season?: Season;
}

/** What a printing is of, and with. */
interface Made {
  readonly season: Season;
  readonly texels: number;
  readonly words: boolean;
  readonly figures: boolean;
  /** The season's own sheets have come, or need not. */
  readonly sheets: boolean;
}

const same = (a: Made, b: Made): boolean => a.season === b.season && a.texels === b.texels && a.words === b.words && a.figures === b.figures && a.sheets === b.sheets;
const whole = (made: Made): boolean => made.words && made.figures && made.sheets;

/** A printing under way: its canvas, a sheet of it half done, and how many are whole on it and in the texture that is to hang. */
interface Printing {
  readonly made: Made;
  surface: PosterSurface | null;
  texture: Texture | null;
  sheet: ReturnType<typeof printSheet> | null;
  printed: number;
  sent: number;
}

/**
 * Another season's (#379) are printed like another size, and hang all at once too. Where the season is known to come, {@link prepare}
 * has them printed ahead, on a canvas alone: no second texture before {@link turn}, which a tunnel's frames then take up a sheet
 * each ({@link next}), or {@link finish} whole.
 */
export class Posters implements DrawnOnce {
  /** The sheet of every place (hang.ts). */
  readonly sheets: readonly SheetName[];
  private readonly surface: PosterSurfaceFactory;
  private readonly idle: WhenIdle;
  private readonly upload: PosterUpload | undefined;
  private readonly onHung: (texture: Texture) => void;
  private texels: number;
  private season: Season;
  /** The season to come, if one is. */
  private ahead: Season | null = null;
  private words = false;
  private figures: DrawFigure | null = null;
  /** The other seasons' sheets and the characters their faces lack. */
  private versions: SeasonSheets | null = null;
  private seasonWords = false;
  /** All that the season in force needs has come, or is late or has failed: until then what hangs does. */
  private asked = false;
  /** The printing under way, or, of the season to come, done and waiting. */
  private printing: Printing | null = null;
  /** The printing goes up as {@link next} says, and not in idle time. */
  private stepped = false;
  private underVeil = false;
  private hung: Made | null = null;

  constructor(
    /** What hangs. */
    private texture: Texture,
    seed: number,
    preset: QualityPreset,
    options: PostersOptions = {},
  ) {
    this.sheets = hangPosters(seed);
    this.texels = PRESETS[preset].posters.texels;
    this.season = options.season ?? 'summer';
    this.surface = options.surface ?? domPosterSurface;
    this.idle = options.idle ?? whenIdle;
    this.upload = options.upload;
    this.onHung = options.onHung ?? (() => undefined);
    const first = this.surface(...atlasSize(POSTER_FIRST_TEXELS));
    if (!first) return;
    const { season } = this;
    this.sheets.forEach((name, place) => [...printSheet(first.context, name, place, POSTER_FIRST_TEXELS, false, null, this.version(name, season))]);
    texture.image = first.image;
    texture.needsUpdate = true;
    this.hung = { season, texels: POSTER_FIRST_TEXELS, words: false, figures: false, sheets: season === 'summer' };
  }

  /** Whether the season's sheets hang with their words and figures, at the preset's size. */
  get printed(): boolean {
    return this.hung !== null && whole(this.hung) && same(this.hung, this.wanted(this.season));
  }

  /** How wide (texels) the sheets that hang were printed. */
  get hungTexels(): number {
    return this.hung?.texels ?? 0;
  }

  /** The season of the sheets that hang. */
  get hungSeason(): Season {
    return this.hung?.season ?? this.season;
  }

  /** Whether the season to come is printed, and waits for its turn. */
  get ready(): boolean {
    const { printing } = this;
    return this.ahead !== null && printing?.made.season === this.ahead && this.done(printing);
  }

  /** The faces have come. */
  fontsReady(): void {
    this.words = true;
    this.plan();
  }

  /** The figures' drawings have come. */
  figuresReady(figures: DrawFigure): void {
    this.figures = figures;
    this.plan();
  }

  /** The other seasons' sheets have come. */
  seasonsReady(versions: SeasonSheets): void {
    this.versions = versions;
    this.plan();
  }

  /** And the characters that only they set. */
  seasonFontsReady(): void {
    this.seasonWords = true;
    this.plan();
  }

  /** What the season in force needs has failed or is long in coming: until it does the sheets go without it, but at their full size. */
  late(): void {
    this.asked = true;
    this.plan();
  }

  setQuality(preset: QualityPreset): void {
    const { texels } = PRESETS[preset].posters;
    if (texels === this.texels) return;
    this.texels = texels;
    this.stepped = false;
    this.plan();
  }

  /** Have the sheets of a season to come printed ahead, or of none: nothing of it is seen, nor held on the GPU. Asked every frame, and allocates nothing where it is the same. */
  prepare(season: Season | null): void {
    const ahead = season === this.season ? null : season;
    if (ahead === this.ahead) return;
    this.ahead = ahead;
    this.plan();
  }

  /** Another season is in force: what was printed ahead goes up bit by bit as {@link next} says. What was not is printed now, and hangs when it is. */
  turn(season: Season): void {
    if (season === this.season) return;
    this.season = season;
    this.ahead = null;
    this.asked = false;
    this.plan();
    this.stepped = this.printing !== null && this.done(this.printing);
  }

  /** A frame's part of a turn. Whether anything was left of it. */
  next(): boolean {
    if (!this.stepped || !this.printing) return false;
    this.raise(this.printing);
    return true;
  }

  /** All of a turn's now, as far as it is printed. */
  finish(): void {
    while (this.next());
  }

  /** Whether all lies under a veil: then the printing takes the time it wants. */
  hurry(on: boolean): void {
    this.underVeil = on;
  }

  /** A new graphics context (drawnOnce.ts): what hangs is sent whole from its canvas, and a printing under way, whose sheets there are lost, goes up again from its own. */
  restore(): void {
    const { printing } = this;
    if (!printing?.texture) return;
    printing.texture.dispose();
    printing.texture = null;
    printing.sent = 0;
  }

  /** What a printing of a season can be made with now. */
  private wanted(season: Season): Made {
    const own = season === 'summer';
    return { season, texels: this.texels, words: this.words && (own || this.seasonWords), figures: this.figures !== null, sheets: own || this.versions !== null };
  }

  private version(name: SheetName, season: Season): Version | null | undefined {
    return season === 'summer' || !isSeasonal(name) ? undefined : (this.versions?.[name][season] ?? null);
  }

  /** Print what is wanted next: the season's in force, all in one once all has come, unless some of it is late; then, once that hangs, the season's to come, whole or not at all. */
  private plan(): void {
    const now = this.wanted(this.season);
    if (whole(now)) this.asked = true;
    let made = this.asked && !(this.hung && same(this.hung, now)) ? now : null;
    if (!made && this.ahead !== null) {
      const next = this.wanted(this.ahead);
      if (whole(next)) made = next;
    }
    if (made && this.printing && same(made, this.printing.made)) return;
    this.printing?.texture?.dispose();
    this.stepped = false;
    this.printing = made && { made, surface: null, texture: null, sheet: null, printed: 0, sent: 0 };
    if (this.printing) this.goOn(this.printing);
  }

  private done(printing: Printing): boolean {
    return printing.printed === this.sheets.length;
  }

  /** Have a printing done and, where its season is in force, hung, in idle moments. */
  private goOn(printing: Printing): void {
    const work = (left: () => number): void => {
      if (printing !== this.printing) return;
      if (!printing.surface) {
        printing.surface = this.surface(...atlasSize(printing.made.texels));
        if (!printing.surface) return;
        // Room for them all is work enough for one moment.
        if (this.hangs(printing)) printing.texture = this.blank(printing.surface.image);
        return later(work);
      }
      // As many steps as the idle time holds, going by the one before; one at the least.
      let took: number;
      do {
        const from = performance.now();
        if (!this.hangs(printing) ? !this.print(printing) : this.stepped || !(printing.texture && printing.sent === printing.printed ? this.print(printing) : this.raise(printing))) return;
        took = performance.now() - from;
      } while (printing === this.printing && left() > took * 1.5);
      if (printing === this.printing) later(work);
    };
    const later = (next: typeof work): void => (this.underVeil ? veiled : this.idle)(next);
    later(work);
  }

  /** Whether a printing is of the season in force, and has a place on the wall. */
  private hangs({ made }: Printing): boolean {
    return made.season === this.season;
  }

  /** One step of a printing on its canvas, and a sheet that is whole into the texture there is for it. False where all are. */
  private print(printing: Printing): boolean {
    const { made, surface, printed } = printing;
    if (!surface || this.done(printing)) return false;
    const name = this.sheets[printed]!;
    printing.sheet ??= printSheet(surface.context, name, printed, made.texels, made.words, made.figures ? this.figures : null, this.version(name, made.season));
    if (printing.sheet.next().done) {
      printing.sheet = null;
      printing.printed++;
      if (printing.texture) this.raise(printing);
    } else surface.context.getImageData(0, 0, 1, 1); // a canvas puts its drawing off until it is read, which would leave the last part all of it
    return true;
  }

  /** One step of a printing into the texture that is to hang, room for it first; with the last sheet it hangs. */
  private raise(printing: Printing): boolean {
    const { made, surface, sent } = printing;
    if (!surface) return false;
    if (!printing.texture) {
      printing.texture = this.blank(surface.image);
      return true;
    }
    const last = sent === this.sheets.length - 1;
    if (this.upload) {
      const { x, y, width, height } = cellOf(sent, made.texels);
      this.upload.send(printing.texture, surface.context.getImageData(x, y, width, height), x, y, last);
    }
    printing.sent++;
    if (last) this.hang(printing.texture, made);
    return true;
  }

  private hang(texture: Texture, made: Made): void {
    this.texture.dispose();
    this.texture = texture;
    this.printing = null;
    this.stepped = false;
    this.hung = made;
    this.onHung(texture);
    this.plan();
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
