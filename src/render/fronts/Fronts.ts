import type { DataTexture } from 'three';
import { domPosterSurface, whenIdle, type PosterSurfaceFactory, type WhenIdle } from '../posters/Posters';
import { Print, type PrintContext } from '../posters/print';
import { STATION_ATLAS_SIZE } from '../stationAtlas';
import { oldBlue, oldWood, turf } from './aged';
import { bark } from './bark';
import { cat, CATS, type CatName } from './cat';
import { glory, GLORIES, gloryLeaf, gloryShut, type GloryName } from './glory';
import { FRONT_CELLS, FRONT_NAMES, type FrontName } from './layout';
import { machine } from './machines';
import { noticeSummer, noticeTrains } from './notices';
import { CLUMPS, clump, type ClumpName } from './plants';
import { layGlow } from './glow';
import { bin, clock } from './small';
import { sunflower, sunflowerBud, sunflowerLeaf } from './sunflower';

/*
 * Prints the drawn things of the platforms (layout.ts) into the lower part of the station's atlas. The bake lays a
 * few flat colours there (glow.ts); once the first picture stands and the advertisements' faces have come, each is drawn
 * while the page is idle, one a moment, on a small canvas, and sent into the texture where it lies. Its bytes go into
 * the atlas's own picture too, so a lost graphics context gets all of it again with the rest.
 */

/** Each one's painter. */
export const FRONT_PAINTERS: Readonly<Record<FrontName, (p: Print) => void>> = {
  machineBlue: (p) => machine(p, 'blue'),
  machineRed: (p) => machine(p, 'red'),
  machineGreen: (p) => machine(p, 'green'),
  noticeTrains,
  noticeSummer,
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

/** Print one with its upper left at (x, y) of a canvas, `scale` times its cell's size. */
export function printFront(context: PrintContext, name: FrontName, words: boolean, x = 0, y = 0, scale = 1): void {
  const [, , w, h, wide] = FRONT_CELLS[name];
  const k = (w / wide) * scale;
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.beginPath();
  context.rect(x, y, w * scale, h * scale);
  context.clip();
  context.setTransform(k, 0, 0, k, x, y);
  FRONT_PAINTERS[name](new Print(context, words, FRONT_NAMES.indexOf(name) + 1));
  context.restore();
}

/** Sends a cell's picture into the texture, its upper left at (x, y) from the picture's; with the last of them its smaller levels are made again. */
export type SendCell = (texture: DataTexture, cell: ImageData, x: number, y: number, last: boolean) => void;

export interface FrontsOptions {
  readonly surface?: PosterSurfaceFactory;
  readonly idle?: WhenIdle;
  /** Without it the whole atlas goes up again, when it is next drawn. */
  readonly send?: SendCell;
  /** All of them are drawn, with their words or without. */
  readonly onDrawn?: () => void;
}

export class Fronts {
  private readonly surface: PosterSurfaceFactory;
  private readonly idle: WhenIdle;
  private readonly send: SendCell | undefined;
  private readonly onDrawn: (() => void) | undefined;
  private asked = false;
  private words = false;
  private run = 0;
  private done = false;

  constructor(
    private readonly texture: DataTexture,
    options: FrontsOptions = {},
  ) {
    this.surface = options.surface ?? domPosterSurface;
    this.idle = options.idle ?? whenIdle;
    this.send = options.send;
    this.onDrawn = options.onDrawn;
  }

  /** Whether all of them are drawn, with their words. */
  get printed(): boolean {
    return this.done;
  }

  /** The faces have come: draw them. */
  fontsReady(): void {
    this.words = true;
    this.printAll();
  }

  /** The faces have failed or are long in coming: until they do, everything but the words. */
  fontsLate(): void {
    if (!this.asked) this.printAll();
  }

  private printAll(): void {
    this.asked = true;
    const { words } = this;
    const run = ++this.run;
    const size = (at: 2 | 3): number => Math.max(...FRONT_NAMES.map((name) => FRONT_CELLS[name][at]));
    let context: ReturnType<PosterSurfaceFactory> = null;
    let next = 0;
    const work = (left: () => number): void => {
      if (run !== this.run) return;
      context ??= this.surface(size(2), size(3));
      if (!context) return;
      let took: number;
      do {
        const from = performance.now();
        const name = FRONT_NAMES[next]!;
        printFront(context.context, name, words);
        const [x, y, w, h] = FRONT_CELLS[name];
        this.store(name, context.context.getImageData(0, 0, w, h), x, STATION_ATLAS_SIZE + y, next === FRONT_NAMES.length - 1);
        took = performance.now() - from;
      } while (++next < FRONT_NAMES.length && left() > took * 1.5);
      if (next < FRONT_NAMES.length) return this.idle(work);
      this.done = words;
      this.onDrawn?.();
    };
    this.idle(work);
  }

  private store(name: FrontName, cell: ImageData, x: number, y: number, last: boolean): void {
    const { data, width } = this.texture.image as { data: Uint8Array; width: number };
    layGlow(name, cell.data, cell.width);
    for (let row = 0; row < cell.height; row++) data.set(cell.data.subarray(row * cell.width * 4, (row + 1) * cell.width * 4), ((y + row) * width + x) * 4);
    if (this.send) this.send(this.texture, cell, x, y, last);
    else if (last) this.texture.needsUpdate = true;
  }
}
