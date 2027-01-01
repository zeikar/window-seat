import type { Print } from './print';

/*
 * The pen the things on the advertisements are drawn with (sheets.ts). No outline is a stroke of one width: every
 * line is a shape as wide at each point as the point says ({@link ink}). A thing has one lit tone and one shade tone
 * with a crisp edge, one light, and the pen's line round it ({@link drawn}); the light comes from the sheet's upper left.
 */

/** A point of an outline; with 1 the outline turns a corner there. */
export type Dot = readonly [x: number, y: number, corner?: number];
/** A point of a line, and how wide the line is there. */
export type Nib = readonly [x: number, y: number, w: number];

/** An oval's outline, for the pen to go round. */
export function ring(x: number, y: number, rx: number, ry = rx): Dot[] {
  return Array.from({ length: 12 }, (_, i): Dot => [x + Math.cos((i / 6) * Math.PI) * rx, y + Math.sin((i / 6) * Math.PI) * ry]);
}

/** The handle a soft line has at a point: along its neighbours, as long as the side it reaches into. A corner has none. */
function handle(a: Dot, b: Dot, d: Dot, side: 1 | -1, corner: boolean): readonly [number, number] {
  if (corner) return [b[0], b[1]];
  const [dx, dy] = [d[0] - a[0], d[1] - a[1]];
  const e = side === 1 ? d : a;
  const reach = (Math.hypot(e[0] - b[0], e[1] - b[1]) / (Math.hypot(dx, dy) || 1)) * 0.36 * side;
  return [b[0] + dx * reach, b[1] + dy * reach];
}

/** Add a closed outline, soft through its points but for the corners, to the path begun. */
function outline(p: Print, dots: readonly Dot[]): void {
  const { c } = p;
  const n = dots.length;
  const at = (i: number): Dot => dots[(i + n) % n]!;
  const reach = (i: number, side: 1 | -1): readonly [number, number] => handle(at(i - 1), at(i), at(i + 1), side, at(i)[2] === 1);
  c.moveTo(at(0)[0], at(0)[1]);
  // In the quick printing at the start no side is more than a few texels long: straight ones do.
  if (p.rough) for (let i = 1; i < n; i++) c.lineTo(at(i)[0], at(i)[1]);
  else for (let i = 0; i < n; i++) c.bezierCurveTo(...reach(i, 1), ...reach(i + 1, -1), at(i + 1)[0], at(i + 1)[1]);
  c.closePath();
}

/** A path of closed outlines. */
export function shape(p: Print, ...outlines: readonly (readonly Dot[])[]): Print {
  p.c.beginPath();
  for (const dots of outlines) outline(p, dots);
  return p;
}

/** A place on a line: the way across it, to the line's right as it runs, and half its width there. */
interface Spot {
  readonly x: number;
  readonly y: number;
  readonly nx: number;
  readonly ny: number;
  readonly half: number;
}

/** How far apart the spots of a line are: near enough that the largest sheet shows no corner. */
const STEP = 7;

/** A line as spots along it, bent as an outline through the same points is. */
function trace(nibs: readonly Nib[], rough = false): Spot[] {
  const n = nibs.length;
  const at = (i: number): Nib => nibs[Math.min(Math.max(i, 0), n - 1)]!;
  const spots: Spot[] = [];
  if (rough) {
    for (let i = 0; i < n; i++) {
      const [a, b, d] = [at(i - 1), at(i), at(i + 1)];
      const long = Math.hypot(d[0] - a[0], d[1] - a[1]) || 1;
      spots.push({ x: b[0], y: b[1], nx: (a[1] - d[1]) / long, ny: (d[0] - a[0]) / long, half: b[2] / 2 });
    }
    return spots;
  }
  for (let i = 0; i < n - 1; i++) {
    const [a, b, d, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const [h, g] = [handle(a, b, d, 1, i === 0), handle(b, d, e, -1, i === n - 2)];
    const steps = Math.min(Math.max(Math.ceil(Math.hypot(d[0] - b[0], d[1] - b[1]) / STEP), 2), 6);
    for (let s = i === 0 ? 0 : 1; s <= steps; s++) {
      const t = s / steps;
      const u = 1 - t;
      const on = (k: 0 | 1): number => u ** 3 * b[k] + 3 * u * u * t * h[k] + 3 * u * t * t * g[k] + t ** 3 * d[k];
      const way = (k: 0 | 1): number => u * u * (h[k] - b[k]) + 2 * u * t * (g[k] - h[k]) + t * t * (d[k] - g[k]);
      let [dx, dy] = [way(0), way(1)];
      // At an end, which has no handle, the way is towards the next one.
      if (Math.hypot(dx, dy) < 1e-6) [dx, dy] = t < 0.5 ? [g[0] - b[0], g[1] - b[1]] : [d[0] - h[0], d[1] - h[1]];
      const long = Math.hypot(dx, dy) || 1;
      const w = 0.5 * (2 * b[2] + (d[2] - a[2]) * t + (2 * a[2] - 5 * b[2] + 4 * d[2] - e[2]) * t * t + (3 * b[2] - a[2] - 3 * d[2] + e[2]) * t ** 3);
      spots.push({ x: on(0), y: on(1), nx: -dy / long, ny: dx / long, half: Math.max(w, 0) / 2 });
    }
  }
  return spots;
}

/** Add a line, as wide at every spot as the spot is, to the path begun. */
function strip(p: Print, line: readonly Spot[]): void {
  const { c } = p;
  line.forEach(({ x, y, nx, ny, half }, i) => (i === 0 ? c.moveTo(x + nx * half, y + ny * half) : c.lineTo(x + nx * half, y + ny * half)));
  for (const { x, y, nx, ny, half } of [...line].reverse()) c.lineTo(x - nx * half, y - ny * half);
  c.closePath();
}

/** A line narrower than this is lost in the quick printing at the start. */
const FINE = 3;

/** Lines of a pen that swells and thins, in one colour. */
export function ink(p: Print, colour: number, lines: readonly (readonly Nib[])[], opacity = 1): void {
  const seen = p.rough ? lines.filter((nibs) => nibs.some(([, , w]) => w >= FINE)) : lines;
  if (seen.length === 0) return;
  p.c.beginPath();
  for (const nibs of seen) strip(p, trace(nibs, p.rough));
  p.fill(colour, opacity);
}

/** The pen round a closed outline: from corner to corner, thin where the light falls on it from the upper left, full on the other side. */
export function contour(p: Print, dots: readonly Dot[], colour: number, width: number, opacity = 1): void {
  if (p.rough && width < FINE) return;
  const n = dots.length;
  const [mx, my] = [dots.reduce((sum, d) => sum + d[0], 0) / n, dots.reduce((sum, d) => sum + d[1], 0) / n];
  const reach = Math.max(...dots.map(([x, y]) => Math.hypot(x - mx, y - my)));
  const nib = (i: number, end: boolean): Nib => {
    const [x, y] = dots[i % n]!;
    return [x, y, width * (0.78 + 0.34 * Math.max(-1, Math.min(1, ((x - mx) * 0.7 + (y - my) * 0.7) / (reach * 0.6)))) * (end ? 0.7 : 1)];
  };
  const corners = dots.flatMap(([, , corner], i) => (corner === 1 ? [i] : []));
  if (corners.length === 0) {
    // Round and round: past its beginning, so that the join is as soft as the rest.
    ink(p, colour, [Array.from({ length: n + 3 }, (_, i) => nib(i, false))], opacity);
    return;
  }
  ink(p, colour, corners.map((from, k) => {
    const to = corners[k + 1] ?? corners[0]! + n;
    return Array.from({ length: to - from + 1 }, (_, i) => nib(from + i, i === 0 || i === to - from));
  }), opacity);
}

/** A thing as it is drawn here: its flat tone, what is laid on it inside its outline, and the pen round it. */
export function drawn(p: Print, dots: readonly Dot[], tone: number | CanvasGradient, line: number, width: number, inside?: () => void): void {
  shape(p, dots).fill(tone);
  if (inside) p.inside(() => shape(p, dots), inside);
  contour(p, dots, line, width);
}
