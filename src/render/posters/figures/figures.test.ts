import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SHEET_HEIGHT, SHEET_WIDTH, type PrintContext } from '../print';
import { canvasColor, POSTER } from '../../../palette';
import { printSheet } from '../Posters';
import { hasPicture, SHEET_NAMES, SHEETS } from '../sheets';
import { drawFigure, FIGURES } from './figures';
import { FIGURE_HEIGHT, FIGURE_WIDTH, points } from './kit';

type Call = readonly [name: string, ...args: unknown[]];
/** Where a call goes, by its arguments: a curve's handles may stand off the sheet, and what it passes through may not. */
const ENDS: Readonly<Record<string, (a: readonly number[]) => (readonly [number, number])[]>> = {
  moveTo: ([x, y]) => [[x!, y!]],
  lineTo: ([x, y]) => [[x!, y!]],
  quadraticCurveTo: ([, , x, y]) => [[x!, y!]],
  bezierCurveTo: ([, , , , x, y]) => [[x!, y!]],
  arc: ([x, y]) => [[x!, y!]],
  ellipse: ([x, y]) => [[x!, y!]],
  rect: ([x, y, w, h]) => [[x!, y!], [x! + w!, y! + h!]],
  fillRect: ([x, y, w, h]) => [[x!, y!], [x! + w!, y! + h!]],
};

/** Node has no Path2D: one that keeps what it is told. */
class Path {
  readonly calls: Call[] = [];
  constructor() {
    return new Proxy(this, { get: (path, key) => (key === 'calls' ? path.calls : (...args: unknown[]) => void path.calls.push([key as string, ...args])) });
  }
}

/** A gradient, known by when it was made. */
class Gradient {
  readonly n: number;
  constructor(private readonly calls: Call[]) {
    this.n = calls.length;
  }
  addColorStop(...stop: unknown[]): void {
    this.calls.push(['stop', ...stop]);
  }
}

/** Draw a sheet's figure on a context that keeps every call, colour and end of a path, in the figure's own units, and how deep its saves are after each part. */
function record(name: keyof typeof FIGURES) {
  const calls: Call[] = [];
  const ends: (readonly [number, number])[] = [];
  const parts: number[] = [];
  let m: readonly number[] = [FIGURE_WIDTH / SHEET_WIDTH, 0, 0, FIGURE_HEIGHT / SHEET_HEIGHT, 0, 0];
  const saved: (typeof m)[] = [];
  const times = (a: number, b: number, c: number, d: number, e: number, f: number): void => {
    const [A, B, C, D, E, F] = m as [number, number, number, number, number, number];
    m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F];
  };
  const moves: Record<string, (...args: number[]) => void> = {
    save: () => void saved.push(m),
    restore: () => {
      expect(saved.length).toBeGreaterThan(0);
      m = saved.pop()!;
    },
    translate: (x, y) => times(1, 0, 0, 1, x!, y!),
    scale: (x, y) => times(x!, 0, 0, y!, 0, 0),
    rotate: (turn) => times(Math.cos(turn!), Math.sin(turn!), -Math.sin(turn!), Math.cos(turn!), 0, 0),
    transform: (...by) => times(...(by as [number, number, number, number, number, number])),
  };
  const passes = ([key, ...args]: Call): void => {
    for (const [x, y] of ENDS[key]?.(args as number[]) ?? []) ends.push([m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!]);
  };
  const context = new Proxy({}, {
    get: (_, key) => (...args: unknown[]) => {
      const flat = args.map((arg) => (arg instanceof Path ? [...arg.calls] : arg));
      calls.push([key as string, ...flat]);
      moves[key as string]?.(...(args as number[]));
      passes([key as string, ...args]);
      for (const arg of args) if (arg instanceof Path) arg.calls.forEach(passes);
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return new Gradient(calls);
      return undefined;
    },
    set: (_, key, value) => {
      calls.push([key as string, value instanceof Gradient ? value.n : value]);
      return true;
    },
  }) as unknown as PrintContext;
  for (const _ of drawFigure(context, name)) parts.push(saved.length);
  return { calls, ends, parts, open: saved.length };
}

/** Print a sheet with its words and tell what goes onto it, in turn: a box's paint and how it is laid, a part of a figure, a letter. */
function printed(name: keyof typeof FIGURES, figures: Parameters<typeof printSheet>[5]): string[] {
  const laid: string[] = [];
  const own: Record<string, unknown> = { globalCompositeOperation: 'source-over' };
  const context = new Proxy(own, {
    get: (_, key) => {
      if (key === 'fillRect') return () => laid.push(`${String(own.globalCompositeOperation)} ${String(own.fillStyle)}`);
      if (key === 'fillText') return () => laid.push('letter');
      if (key === 'measureText') return () => ({ width: 100, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 100 });
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => {
        const stops: string[] = [];
        return { addColorStop: (_at: number, colour: string) => stops.push(colour), toString: () => stops.join(' ') };
      };
      return own[key as string] ?? (() => undefined);
    },
  }) as unknown as PrintContext;
  for (const _ of printSheet(context, name, 0, 576, true, figures && function* () {
    laid.push('figure');
    yield;
  })) continue;
  return laid;
}

describe('the figures', () => {
  beforeAll(() => void vi.stubGlobal('Path2D', Path));
  afterAll(() => void vi.unstubAllGlobals());

  it('are drawn for the sheets that have one', () => {
    expect(Object.keys(FIGURES).sort()).toEqual(SHEET_NAMES.filter(hasPicture).sort());
  });

  describe.each(SHEET_NAMES.filter(hasPicture))('%s', (name) => {
    let drawn: ReturnType<typeof record>;
    beforeAll(() => void (drawn = record(name)));

    it('stays about the sheet, every point a number', () => {
      const [wide, tall] = [FIGURE_WIDTH * 0.25, FIGURE_HEIGHT * 0.25];
      expect(drawn.ends.length).toBeGreaterThan(1000);
      const off = drawn.ends.filter(([x, y]) => !(x >= -wide && x <= FIGURE_WIDTH + wide && y >= -tall && y <= FIGURE_HEIGHT + tall));
      expect(off).toEqual([]);
      expect(drawn.calls.flat(3).filter((value) => value === undefined || Number.isNaN(value))).toEqual([]);
      expect(drawn.calls.filter(([key, value]) => (key === 'fillStyle' || key === 'strokeStyle') && typeof value === 'string' && !/^#([0-9a-f]{6}|[0-9a-f]{8})$/.test(value))).toEqual([]);
    });

    it('goes to every edge of it', () => {
      const [across, down] = [0, 1].map((axis) => drawn.ends.map((end) => end[axis]!));
      expect(Math.min(...across!)).toBeLessThanOrEqual(0);
      expect(Math.max(...across!)).toBeGreaterThanOrEqual(FIGURE_WIDTH);
      expect(Math.min(...down!)).toBeLessThanOrEqual(0);
      expect(Math.max(...down!)).toBeGreaterThanOrEqual(FIGURE_HEIGHT);
    });

    it('is the same each time', () => {
      expect(record(name).calls).toEqual(drawn.calls);
    });

    it('leaves the context as each part found it, for a printing that goes on at another moment', () => {
      expect(drawn.parts).toHaveLength(Object.keys(FIGURES[name]).length);
      expect(new Set(drawn.parts)).toEqual(new Set([1]));
      expect(drawn.open).toBe(0);
    });

    it('lies on a ground of its sheet’s own colours, which hangs without it until it comes, both tinted with the paper before a word is set', () => {
      const { ground } = SHEETS[name].picture;
      expect(new Set(ground).size).toBe(3);
      const under = `source-over ${ground.map((colour) => canvasColor(colour)).join(' ')}`;
      const paper = `multiply ${canvasColor(POSTER.print.paper)}`;
      for (const [figures, first] of [[null, [under, paper]], [drawFigure, [under, 'figure', paper]]] as const) {
        const laid = printed(name, figures);
        expect(laid.slice(0, first.length)).toEqual(first);
        expect(laid.filter((what) => what === 'letter').length).toBeGreaterThan(10);
      }
    });
  });

  it('are set down as points: "x,y,w ..." with a width where a line has one', () => {
    expect(points('1,2,3 4.5,-6')).toEqual([[1, 2, 3], [4.5, -6, 0]]);
  });
});
