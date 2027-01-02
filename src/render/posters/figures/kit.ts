import { POSTER_FIGURES } from '../../../palette';
import { SHEET_HEIGHT, SHEET_WIDTH, type PrintContext } from '../print';

/*
 * The ink and wash the nine drawings are made with, on a sheet of FIGURE_WIDTH by FIGURE_HEIGHT units.
 *
 * A line is written as a string of knots, "x,y x,y ...", joined by a smooth curve: "x,y!" is a sharp corner, ";" parts
 * several lines, and a third number, "x,y,w", is the half-width a lock of hair has there, or the radius of a spot.
 * An outline closes itself. A colour is a "#rrggbb" of the picture's table ({@link cssInks}); two hex digits added to
 * it are its opacity.
 */

export const FIGURE_WIDTH = 1536;
export const FIGURE_HEIGHT = 1024;

/** A picture's parts, from the back to the front, each printed by itself (Posters.ts). A part leaves the context's state as it found it. */
export type Drawing = Readonly<Record<string, (k: Kit, g: PrintContext) => void>>;

interface Table {
  readonly [name: string]: number | Table;
}
type Inks<T> = { readonly [K in keyof T]: T[K] extends number ? string : Inks<T[K]> };

/** A table of the palette with its colours as "#rrggbb". */
export function cssInks<T extends Table>(table: T): Inks<T> {
  return Object.fromEntries(Object.entries(table).map(([name, value]) => [name, typeof value === 'number' ? `#${value.toString(16).padStart(6, '0')}` : cssInks(value)])) as Inks<T>;
}

/** A colour with nothing left of it, for what fades out. */
const clear = (colour: string): string => colour.slice(0, 7) + '00';

/** The pen's own colours, where a picture gives none. */
const PEN = cssInks(POSTER_FIGURES.pen);

/**
 * A repeatable chance in 0 to 1. The drawings were made and judged with this one: sim/random.ts would throw the rims of
 * their clouds, their sparks and their straws anew.
 */
export function dice(seed: number): () => number {
  let state = seed >>> 0;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** The numbers of a line written "x,y x,y ..." or "x,y,w x,y,w ...", for a picture's own tools. */
export const points = (line: string): [x: number, y: number, w: number][] =>
  line.trim().split(/\s+/).map((point) => {
    const [x = 0, y = 0, w = 0] = point.split(',').map(Number);
    return [x, y, w];
  });

export type At = [x: number, y: number];
export type Fill = string | CanvasGradient;

interface Knot {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly hard: boolean;
}

/** A place on a line: its normal, to the right of travel, the half-width there, and how far along it lies, 0 to 1. */
interface Spot {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly t: number;
  readonly nx: number;
  readonly ny: number;
}

const knots = (line: string): Knot[] =>
  line.trim().split(/\s+/).map((knot) => {
    const [x = 0, y = 0, w = 0] = knot.replace('!', '').split(',').map(Number);
    return { x, y, w, hard: knot.endsWith('!') };
  });
const lines = (s: string): Knot[][] => s.split(';').map(knots);

const between = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(b.x - a.x, b.y - a.y);

/** The handles of the curve from `b` to `c`, given their neighbours (Catmull-Rom by chord length). */
function handles(a: Knot | undefined, b: Knot, c: Knot, d: Knot | undefined): [At, At] {
  const reach = between(b, c) || 1e-6;
  const pull = (from: Knot, at: Knot, to: Knot, sign: 1 | -1): At => {
    if (at.hard) return [at.x, at.y];
    const t = (sign * reach) / (3 * ((between(from, at) || 1e-6) + (between(at, to) || 1e-6)));
    return [at.x + (to.x - from.x) * t, at.y + (to.y - from.y) * t];
  };
  return [pull(a ?? b, b, c, 1), pull(b, c, d ?? c, -1)];
}

function outline(s: string): Path2D {
  const path = new Path2D();
  for (const ks of lines(s)) {
    const n = ks.length;
    const at = (i: number): Knot => ks[(i + n) % n]!;
    path.moveTo(at(0).x, at(0).y);
    for (let i = 0; i < n; i++) {
      const to = at(i + 1);
      const [p, q] = handles(at(i - 1), at(i), to, at(i + 2));
      path.bezierCurveTo(...p, ...q, to.x, to.y);
    }
    path.closePath();
  }
  return path;
}

/** Spots along an open line, `steps` from knot to knot. */
function walk(ks: readonly Knot[], steps = 7): Spot[] {
  const at: Omit<Spot, 'nx' | 'ny'>[] = [];
  for (let i = 0; i < ks.length - 1; i++) {
    const [b, c] = [ks[i]!, ks[i + 1]!];
    const [p, q] = handles(ks[i - 1], b, c, ks[i + 2]);
    for (let k = i ? 1 : 0; k <= steps; k++) {
      const t = k / steps;
      const u = 1 - t;
      const on = (from: number, h: number, g: number, to: number): number => u * u * u * from + 3 * u * u * t * h + 3 * u * t * t * g + t * t * t * to;
      at.push({ x: on(b.x, p[0], q[0], c.x), y: on(b.y, p[1], q[1], c.y), w: u * b.w + t * c.w, t: (i + t) / (ks.length - 1) });
    }
  }
  return at.map((spot, i) => {
    const [a, b] = [at[Math.max(0, i - 1)]!, at[Math.min(at.length - 1, i + 1)]!];
    const d = between(a, b) || 1;
    return { ...spot, nx: -(b.y - a.y) / d, ny: (b.x - a.x) / d };
  });
}

/** Add a ribbon round a walked line: `lo` and `hi` give how far its two sides lie from it. */
function ribbon(path: Path2D, line: readonly Spot[], lo: (o: Spot) => number, hi: (o: Spot) => number): void {
  if (line.length < 2) return;
  line.forEach((o, i) => {
    const d = hi(o);
    if (i) path.lineTo(o.x + o.nx * d, o.y + o.ny * d);
    else path.moveTo(o.x + o.nx * d, o.y + o.ny * d);
  });
  for (const o of [...line].reverse()) {
    const d = lo(o);
    path.lineTo(o.x + o.nx * d, o.y + o.ny * d);
  }
  path.closePath();
}

/** Add the crumbled outline of a cloud: every side of it a row of uneven bulges about `size` wide. */
function crumble(path: Path2D, ks: readonly { x: number; y: number }[], size: number, rnd: () => number): void {
  const after = <T>(all: readonly T[], i: number): T => all[(i + 1) % all.length]!;
  const area = ks.reduce((sum, a, i) => sum + a.x * after(ks, i).y - after(ks, i).x * a.y, 0);
  const out = area > 0 ? 1 : -1;
  const at: At[] = [];
  ks.forEach((a, i) => {
    const b = after(ks, i);
    const l = between(a, b) || 1;
    const [nx, ny] = [((b.y - a.y) / l) * out, ((a.x - b.x) / l) * out];
    for (let d = 0; d < l - size * 0.4; d += size * (0.45 + rnd() ** 2 * 1.5)) {
      const off = d ? (rnd() - 0.3) * size * 0.45 : 0;
      at.push([a.x + ((b.x - a.x) * d) / l + nx * off, a.y + ((b.y - a.y) * d) / l + ny * off]);
    }
  });
  if (at.length === 0) return;
  path.moveTo(...at[0]!);
  at.forEach(([x, y], i) => {
    const [u, v] = after(at, i);
    const b = (0.35 + rnd() * 0.5) * out;
    const lean = 0.3 + rnd() * 0.4;
    path.quadraticCurveTo(x + (u - x) * lean + (v - y) * b, y + (v - y) * lean - (u - x) * b, u, v);
  });
  path.closePath();
}

export interface Straw {
  readonly ink: string;
  /** Flecks of light beside some of the strokes. */
  readonly light?: string;
  /** How far a stroke leans over to the next row. */
  readonly lean?: number;
  /** How many of the strokes are drawn, 0 to 1. */
  readonly dense?: number;
  readonly fat?: number;
  readonly seed?: number;
}

export type Kit = ReturnType<typeof kit>;

/** Draw all of a drawing on a context in the sheet's units, a part a step. */
export function* drawParts(context: PrintContext, drawing: Drawing): Generator<void, void> {
  const k = kit(context);
  context.save();
  context.scale(SHEET_WIDTH / FIGURE_WIDTH, SHEET_HEIGHT / FIGURE_HEIGHT);
  for (const part of Object.values(drawing)) {
    part(k, context);
    yield;
  }
  context.restore();
}

/** The kit's tools on a context whose units are the picture's. */
export function kit(g: PrintContext) {
  /** An even gradient from one point to another, to be used as any fill. */
  function linear(x0: number, y0: number, x1: number, y1: number, ...colours: readonly string[]): CanvasGradient {
    const fill = g.createLinearGradient(x0, y0, x1, y1);
    colours.forEach((colour, i) => fill.addColorStop(i / (colours.length - 1), colour));
    return fill;
  }

  /** A soft round patch of light or shade. */
  function glow(x: number, y: number, r: number, colour: string, squash = 1, turn = 0): void {
    g.save();
    g.translate(x, y);
    g.rotate(turn);
    g.scale(1, squash);
    const fill = g.createRadialGradient(0, 0, 0, 0, 0, r);
    fill.addColorStop(0, colour);
    fill.addColorStop(1, clear(colour));
    g.fillStyle = fill;
    g.fillRect(-r, -r, 2 * r, 2 * r);
    g.restore();
  }

  /** Soft patches "x,y,r ...". */
  function glows(s: string, colour: string): void {
    for (const { x, y, w } of knots(s)) glow(x, y, w, colour);
  }

  /** Hard spots "x,y,r ...". */
  function dots(s: string, colour: Fill): void {
    g.fillStyle = colour;
    g.beginPath();
    for (const { x, y, w } of knots(s)) {
      g.moveTo(x + w, y);
      g.arc(x, y, w, 0, 7);
    }
    g.fill();
  }

  /** A flat wash over closed outlines, one inside another a hole, and a `line` round them; an empty `fill` leaves only the line. */
  function wash(s: string, fill: Fill, line?: Fill, width = 1.25): void {
    const path = outline(s);
    if (fill) {
      g.fillStyle = fill;
      g.fill(path, 'evenodd');
    }
    if (line) {
      g.strokeStyle = line;
      g.lineWidth = width;
      g.stroke(path);
    }
  }

  /** Pen lines, thin at both ends. */
  function ink(s: string, colour: Fill, width = 1.3): void {
    const path = new Path2D();
    const half = (o: Spot): number => (width / 2) * (0.22 + 0.78 * Math.sin(Math.PI * Math.min(1, Math.max(0, o.t))) ** 0.6);
    for (const ks of lines(s)) ribbon(path, walk(ks), (o) => -half(o), half);
    g.fillStyle = colour;
    g.fill(path);
  }

  /** Draw inside closed outlines alone. */
  function within(s: string, draw: () => void): void {
    g.save();
    g.clip(outline(s), 'evenodd');
    draw();
    g.restore();
  }

  /**
   * Locks of hair "x,y,w": tapered at the root, thinly inked, shaded on one side and lit on the other, `side`, 1 for the right of
   * travel. How broad shade and light are, where the light breaks off and which single hairs show differs from lock to lock.
   * `body`: a colour, or several from root to tip; an empty `light` or `line` is left out; `hairs`: the most drawn on a lock.
   */
  function locks(s: string, body: string | readonly string[], light: string, side = 1, line = PEN.hairLine, hairs = 2): void {
    const all = lines(s).map((ks) => walk(ks, 6));
    const root = all[0]![0]!;
    const rnd = dice(Math.round(root.x * 7 + root.y));
    const w = (o: Spot): number => o.w * Math.min(1, 0.25 + o.t * 6);
    const swell = (o: Spot, from: number, to: number): number => Math.sin(Math.PI * Math.min(1, Math.max(0, (o.t - from) / (to - from))));
    const layer = (fill: Fill, each: (path: Path2D, lock: readonly Spot[]) => void, on: readonly (readonly Spot[])[] = all): void => {
      const path = new Path2D();
      for (const lock of on) each(path, lock);
      g.fillStyle = fill;
      g.fill(path);
    };
    const flat = (path: Path2D, lock: readonly Spot[]): void => ribbon(path, lock, (o) => -w(o), w);

    if (line) layer(line, (path, lock) => ribbon(path, lock, (o) => -w(o) - Math.min(0.6, o.t * 9), (o) => w(o) + Math.min(0.6, o.t * 9)));
    if (typeof body === 'string') layer(body, flat);
    else for (const lock of all) {
      const [a, b] = [lock[0]!, lock.at(-1)!];
      layer(linear(a.x, a.y, b.x, b.y, ...body), flat, [lock]);
    }
    layer(PEN.hairShade + '2c', (path, lock) => {
      const a = rnd() * 0.5;
      const b = 0.5 + rnd() * 0.9;
      ribbon(path, lock, (o) => -side * w(o), (o) => side * w(o) * (b * swell(o, a - 0.4, a + 1) - 0.9));
    });
    if (light) for (const second of [0, 1]) layer(light, (path, lock) => {
      const from = second * 0.45 + rnd() * 0.2 - 0.05;
      const to = from + 0.35 + rnd() * 0.45;
      const at = second ? 0.1 + rnd() * 0.5 : 0.9;
      const fat = (second ? 0.12 : 0.3) + rnd() * 0.22;
      ribbon(path, lock, (o) => side * w(o) * (at - fat * swell(o, from, to)), (o) => side * w(o) * Math.min(1, at + fat * 0.6 * swell(o, from, to)));
    });
    if (line && hairs) layer(line + '90', (path, lock) => {
      for (let n = Math.floor(rnd() * (hairs + 0.99)); n > 0; n--) {
        const at = 0.7 - rnd() * 1.3;
        const from = rnd() * 0.5 - 0.1;
        const to = from + 0.3 + rnd() * 0.5;
        const slant = (rnd() - 0.5) * 0.7;
        const hair = (o: Spot, d: number): number => side * w(o) * (at + slant * (o.t - from)) + d * 0.5 * swell(o, from, to);
        ribbon(path, lock.filter((o) => o.t >= from && o.t <= to), (o) => hair(o, -1), (o) => hair(o, 1));
      }
    });
  }

  /** Plaited straw, or the weave of cloth: rows of strokes about `length` long that follow the lines `a` and `b` and lean from `a` towards `b`. */
  function straw(a: string, b: string, rows: number, length: number, { ink, light, lean = 0.6, dense = 0.7, fat = 1.8, seed = 7 }: Straw): void {
    const [from, to] = [walk(knots(a), 16), walk(knots(b), 16)];
    const rnd = dice(seed);
    const [strokes, flecks] = [new Path2D(), new Path2D()];
    const on = (t: number, v: number): At => {
      const [p, q] = [from[Math.round(t * (from.length - 1))]!, to[Math.round(t * (to.length - 1))]!];
      return [p.x + (q.x - p.x) * v, p.y + (q.y - p.y) * v];
    };
    const across = from.reduce((sum, o, i) => sum + (i ? between(from[i - 1]!, o) : 0), 0);
    const n = Math.round(across / length);
    for (let r = 0; r < rows; r++) for (let i = 0; i < n; i++) {
      if (rnd() > dense) continue;
      const t = Math.min(0.97, (i + 0.5 * (r % 2) + rnd() * 0.5) / n);
      const t1 = Math.min(1, t + (0.7 + rnd() * 0.6) / n);
      const v = (r + rnd() * 0.3) / rows;
      const [x, y] = on(t, v);
      const [u, w] = on((t + t1) / 2, v + (lean * 0.25) / rows);
      const [ex, ey] = on(t1, v + lean / rows);
      const d = fat * (0.6 + rnd() * 0.8);
      const l = Math.hypot(ex - x, ey - y) || 1;
      const [nx, ny] = [(-(ey - y) / l) * d, ((ex - x) / l) * d];
      strokes.moveTo(x, y);
      strokes.quadraticCurveTo(u, w, ex, ey);
      strokes.quadraticCurveTo(u + nx, w + ny, x, y);
      if (light && rnd() < 0.3) {
        // Under the stroke, on the back of the next straw.
        flecks.moveTo(u + nx, w + ny);
        flecks.quadraticCurveTo(ex + nx * 1.5, ey + ny * 1.5, ex + nx, ey + ny);
        flecks.quadraticCurveTo(u + nx * 4, w + ny * 4, u + nx, w + ny);
      }
    }
    if (light) {
      g.fillStyle = light;
      g.fill(flecks);
    }
    g.fillStyle = ink;
    g.fill(strokes);
  }

  /**
   * A cloud: closed outlines whose edges crumble into bulges about `size` wide, once for every tone, the lit one last. Each
   * earlier tone lies `sink` further to the lower right: the light turning into the shade.
   */
  function cloud(s: string, tones: Fill | readonly Fill[], size = 11, seed = 1, sink = 7): void {
    const all = [tones].flat() as Fill[];
    const rnd = dice(seed);
    const outlines = lines(s);
    all.forEach((tone, i) => {
      const deep = all.length - 1 - i;
      const d = deep * sink;
      const path = new Path2D();
      for (const ks of outlines) crumble(path, ks, size * (1 + deep * 0.5), rnd);
      g.translate(d * 0.8, d);
      g.fillStyle = tone;
      g.fill(path);
      g.translate(-d * 0.8, -d);
    });
  }

  /** Round heads of cloud "x,y,r", lit from the upper left, their other side melting away. */
  function billows(s: string, colour: string, seed = 5): void {
    const rnd = dice(seed);
    const fill = g.createRadialGradient(-0.45, -0.55, 0, -0.45, -0.55, 1.65);
    fill.addColorStop(0.2, colour);
    fill.addColorStop(1, clear(colour));
    g.fillStyle = fill;
    for (const { x, y, w } of knots(s)) {
      const ring = Array.from({ length: 13 }, (_, i) => ({ x: Math.cos(i / 2.07) * (0.9 + rnd() * 0.2), y: Math.sin(i / 2.07) * (0.82 + rnd() * 0.2) }));
      const path = new Path2D();
      crumble(path, ring, 0.27, rnd);
      g.save();
      g.translate(x, y);
      g.scale(w, w);
      g.fill(path);
      g.restore();
    }
  }

  /** Cirrus "x,y,r": brushed streaks about r to either side, lying at `turn`, each a soft breath and a few hairs. */
  function wisps(s: string, colour: string, turn = 0.07, seed = 2): void {
    const rnd = dice(seed);
    const hair = new Path2D();
    const [c, d] = [Math.cos(turn), Math.sin(turn)];
    for (const { x, y, w } of knots(s)) {
      glow(x, y, w * 1.25, colour + '66', 0.1, turn);
      for (let n = 0; n < 9; n++) {
        const l = w * (0.25 + rnd() * 0.55);
        const u = (rnd() - 0.5) * 1.5 * w;
        const v = (rnd() - 0.5) * w * 0.17;
        const b = 1 + rnd() * 2;
        const up = (rnd() - 0.5) * 5;
        const at = (p: number, q: number): At => [x + (u + p) * c - (v + q) * d, y + (u + p) * d + (v + q) * c];
        hair.moveTo(...at(-l, up));
        hair.quadraticCurveTo(...at(0, -b), ...at(l, -up));
        hair.quadraticCurveTo(...at(0, b), ...at(-l, up));
      }
    }
    g.fillStyle = colour + '38';
    g.fill(hair);
  }

  return { linear, glow, glows, dots, wash, ink, within, locks, straw, cloud, billows, wisps };
}
