import type { DataTexture } from 'three';
import type { Season } from '../../sim/season';
import { domPosterSurface, veiled, whenIdle, type PosterSurface, type PosterSurfaceFactory, type WhenIdle } from '../posters/Posters';
import { Print, type PrintContext } from '../posters/print';
import { STATION_ATLAS_SIZE } from '../stationAtlas';
import { oldBlue, oldWood, turf } from './aged';
import { bark } from './bark';
import { cat, CATS, type CatName } from './cat';
import { glory, GLORIES, gloryLeaf, gloryShut, type GloryName } from './glory';
import { FRONT_CELLS, FRONT_NAMES, type FrontName } from './layout';
import { machine } from './machines';
import { noticeSeason, noticeTrains, type Notices } from './notices';
import { CLUMPS, clump, type ClumpName } from './plants';
import { FLAT, layGlow } from './glow';
import { bin, clock } from './small';
import { sunflower, sunflowerBud, sunflowerLeaf } from './sunflower';

/*
 * Prints the drawn things of the platforms (layout.ts) into the lower part of the station's atlas. The bake lays a
 * few flat colours there (glow.ts); once the first picture stands and the advertisements' faces have come, each is drawn
 * while the page is idle, one a moment, on a small canvas, and sent into the texture where it lies. Its bytes go into
 * the atlas's own picture too, so a lost graphics context gets all of it again with the rest.
 *
 * Three of them have a season's own things on them (#379, seasonNotices.ts). Another season's are drawn in idle time too, but kept
 * beside the atlas until all three are there, and go in as the season comes: in place, one a frame behind a tunnel's wall, or all at once.
 */

/** Those with a season's own things on them. */
export const SEASON_FRONTS = ['machineBlue', 'noticeTrains', 'noticeSeason'] as const satisfies readonly FrontName[];

/** Each one's painter; those of SEASON_FRONTS take another season's. */
export const FRONT_PAINTERS: Readonly<Record<FrontName, (p: Print, notices?: Notices) => void>> = {
  machineBlue: (p, notices) => machine(p, 'blue', notices?.machine),
  machineRed: (p) => machine(p, 'red'),
  machineGreen: (p) => machine(p, 'green'),
  noticeTrains,
  noticeSeason,
  bin,
  clock,
  sunflower,
  sunflowerLeaf,
  sunflowerBud,
  bark,
  oldWood,
  oldBlue,
  turf,
  gloryLeaf: (p) => gloryLeaf(p, false),
  gloryLeafDeep: (p) => gloryLeaf(p, true),
  ...(Object.fromEntries(GLORIES.flatMap((name) => [[name, (p: Print) => glory(p, name)], [`${name}Shut`, (p: Print) => gloryShut(p, name)]])) as Record<GloryName | `${GloryName}Shut`, (p: Print) => void>),
  ...(Object.fromEntries(CLUMPS.map((name) => [name, (p: Print) => clump(p, name)])) as Record<ClumpName, (p: Print) => void>),
  ...(Object.fromEntries(CATS.map((name) => [name, (p: Print) => cat(p, name)])) as Record<CatName, (p: Print) => void>),
};

/** Print one with its upper left at (x, y) of a canvas, `scale` times its cell's size; with another season's `notices`, or, where those have not come (null), flat. */
export function printFront(context: PrintContext, name: FrontName, words: boolean, x = 0, y = 0, scale = 1, notices?: Notices | null): void {
  const [, , w, h, wide] = FRONT_CELLS[name];
  const k = (w / wide) * scale;
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.beginPath();
  context.rect(x, y, w * scale, h * scale);
  context.clip();
  context.setTransform(k, 0, 0, k, x, y);
  const print = new Print(context, words, FRONT_NAMES.indexOf(name) + 1);
  if (notices === null) print.box(0, 0, wide, (wide * h) / w, FLAT[name]);
  else FRONT_PAINTERS[name](print, notices);
  context.restore();
}

/** Sends a cell's picture into the texture, its upper left at (x, y) from the picture's; with the last of them its smaller levels are made again. */
export type SendCell = (texture: DataTexture, cell: ImageData, x: number, y: number, last: boolean) => void;

export interface FrontsOptions {
  readonly surface?: PosterSurfaceFactory;
  readonly idle?: WhenIdle;
  /** Without it the whole atlas goes up again, when it is next drawn. */
  readonly send?: SendCell;
  /** All of them are drawn, with their words or without, or a season's are in. */
  readonly onDrawn?: () => void;
  /** The season in force as they are first drawn (#379). */
  readonly season?: Season;
}

type SeasonFront = (typeof SEASON_FRONTS)[number];
const ofSeason = (name: FrontName): boolean => SEASON_FRONTS.includes(name as SeasonFront);

/** A season's own, kept until all are there and it is their turn; then how many of them are in the atlas. */
interface Kept {
  readonly season: Season;
  readonly words: boolean;
  readonly cells: ImageData[];
  sent: number;
}

export class Fronts {
  private readonly surface: PosterSurfaceFactory;
  private readonly idle: WhenIdle;
  private readonly send: SendCell | undefined;
  private readonly onDrawn: (() => void) | undefined;
  private season: Season;
  /** The season to come, if one is. */
  private ahead: Season | null = null;
  private notices: Readonly<Record<Exclude<Season, 'summer'>, Notices>> | null = null;
  private asked = false;
  private words = false;
  private seasonWords = false;
  private run = 0;
  private done = false;
  /** The season whose own are in the atlas, and whether with their words. */
  private drawn: { readonly season: Season; readonly words: boolean } | null = null;
  private kept: Kept | null = null;
  /** What is kept goes in as {@link next} says. */
  private stepped = false;
  private underVeil = false;

  constructor(
    private readonly texture: DataTexture,
    options: FrontsOptions = {},
  ) {
    this.surface = options.surface ?? domPosterSurface;
    this.idle = options.idle ?? whenIdle;
    this.send = options.send;
    this.onDrawn = options.onDrawn;
    this.season = options.season ?? 'summer';
  }

  /** Whether all of them are drawn, with their words, and the season's own are the season's. */
  get printed(): boolean {
    return this.done && this.drawn?.season === this.season && this.drawn.words;
  }

  /** The faces have come: draw them. */
  fontsReady(): void {
    this.words = true;
    this.printAll();
  }

  /** The other seasons' notices have come. */
  seasonsReady(notices: Readonly<Record<Exclude<Season, 'summer'>, Notices>>): void {
    this.notices = notices;
    this.plan();
  }

  /** And the characters that only they set. */
  seasonFontsReady(): void {
    this.seasonWords = true;
    this.plan();
  }

  /** The faces have failed or are long in coming: until they do, everything but the words. */
  fontsLate(): void {
    if (!this.asked) this.printAll();
    else if (this.drawn && this.drawn.season !== this.season) this.keep(this.season);
  }

  /** Have a season's own drawn and kept, as it is to come, or none: nothing of it is seen. Asked every frame, and allocates nothing where it is the same. */
  prepare(season: Season | null): void {
    const ahead = season === this.season ? null : season;
    if (ahead === this.ahead) return;
    this.ahead = ahead;
    this.plan();
  }

  /** Another season is in force: what is kept of it goes in as {@link next} says. What is not is drawn now, and goes in when it is. */
  turn(season: Season): void {
    if (season === this.season) return;
    this.season = season;
    this.ahead = null;
    this.stepped = this.kept?.season === season && this.kept.cells.length === SEASON_FRONTS.length;
    if (!this.stepped) this.plan();
  }

  /** A frame's part of a turn. Whether anything was left of it. */
  next(): boolean {
    const { kept } = this;
    if (!this.stepped || !kept) return false;
    const name = SEASON_FRONTS[kept.sent]!;
    const last = ++kept.sent === SEASON_FRONTS.length;
    // Until the last is in, the atlas holds no season whole: a turn to yet another, or back, draws all of them.
    this.drawn = { season: kept.season, words: last && kept.words };
    this.store(name, kept.cells[kept.sent - 1]!, last);
    if (!last) return true;
    this.kept = null;
    this.stepped = false;
    this.onDrawn?.();
    return true;
  }

  /** All of a turn's now, as far as it is drawn. */
  finish(): void {
    while (this.next());
  }

  /** Whether all lies under a veil: then the drawing takes the time it wants. */
  hurry(on: boolean): void {
    this.underVeil = on;
  }

  /** Whether a season's own can be drawn whole. */
  private whole(season: Season): boolean {
    return this.words && (season === 'summer' || (this.seasonWords && this.notices !== null));
  }

  /** Draw what is wanted next of a season's own: of the one in force, or of the one to come. */
  private plan(): void {
    // The first drawing takes them in, as they are then.
    if (!this.done && !this.drawn) return;
    const missing = this.drawn?.season !== this.season || !this.drawn.words;
    if (missing && this.whole(this.season)) this.keep(this.season);
    else if (!missing && this.ahead !== null && this.whole(this.ahead)) this.keep(this.ahead);
    else if (this.kept && this.kept.season !== this.season) this.kept = null;
  }

  /** Draw a season's own in idle moments and keep them. Where it is in force they go in all at once. */
  private keep(season: Season): void {
    const words = this.whole(season);
    if (this.kept?.season === season && this.kept.words === words) return;
    const kept: Kept = { season, words, cells: [], sent: 0 };
    this.kept = kept;
    this.stepped = false;
    let context: ReturnType<PosterSurfaceFactory> = null;
    const work = (left: () => number): void => {
      if (kept !== this.kept) return;
      context ??= this.room(SEASON_FRONTS);
      if (!context) return;
      let took: number;
      do {
        const from = performance.now();
        kept.cells.push(this.draw(context, SEASON_FRONTS[kept.cells.length]!, season, words));
        took = performance.now() - from;
      } while (kept.cells.length < SEASON_FRONTS.length && left() > took * 1.5);
      if (kept.cells.length < SEASON_FRONTS.length) return later(work);
      if (season !== this.season) return;
      this.stepped = true;
      this.finish();
      this.plan();
    };
    const later = (next: typeof work): void => (this.underVeil ? veiled : this.idle)(next);
    later(work);
  }

  private printAll(): void {
    this.asked = true;
    this.kept = null;
    this.stepped = false;
    this.done = false;
    const { words, season } = this;
    const seasonWords = this.whole(season);
    const run = ++this.run;
    let context: ReturnType<PosterSurfaceFactory> = null;
    let next = 0;
    const work = (left: () => number): void => {
      if (run !== this.run) return;
      context ??= this.room(FRONT_NAMES);
      if (!context) return;
      let took: number;
      do {
        const from = performance.now();
        const name = FRONT_NAMES[next]!;
        this.store(name, this.draw(context, name, season, ofSeason(name) ? seasonWords : words), next === FRONT_NAMES.length - 1);
        took = performance.now() - from;
      } while (++next < FRONT_NAMES.length && left() > took * 1.5);
      if (next < FRONT_NAMES.length) return this.idle(work);
      this.done = words;
      this.drawn = { season, words: seasonWords };
      this.onDrawn?.();
      this.plan();
    };
    this.idle(work);
  }

  /** A canvas that holds the largest of them. */
  private room(names: readonly FrontName[]): ReturnType<PosterSurfaceFactory> {
    const size = (at: 2 | 3): number => Math.max(...names.map((name) => FRONT_CELLS[name][at]));
    return this.surface(size(2), size(3));
  }

  private draw({ context }: PosterSurface, name: FrontName, season: Season, words: boolean): ImageData {
    const [, , w, h] = FRONT_CELLS[name];
    printFront(context, name, words, 0, 0, 1, season === 'summer' || !ofSeason(name) ? undefined : (this.notices?.[season] ?? null));
    return context.getImageData(0, 0, w, h);
  }

  private store(name: FrontName, cell: ImageData, last: boolean): void {
    const [x, top] = FRONT_CELLS[name];
    const y = STATION_ATLAS_SIZE + top;
    const { data, width } = this.texture.image as { data: Uint8Array; width: number };
    layGlow(name, cell.data, cell.width);
    for (let row = 0; row < cell.height; row++) data.set(cell.data.subarray(row * cell.width * 4, (row + 1) * cell.width * 4), ((y + row) * width + x) * 4);
    if (this.send) this.send(this.texture, cell, x, y, last);
    else if (last) this.texture.needsUpdate = true;
  }
}
