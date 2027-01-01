import { YARD_THINGS } from '../config';
import type { YardThing, YardThingKind } from '../world/yards';
import type { HousePaint } from './houseAtlas';
import { FACE, FITTING, type HouseWriter, SOLID } from './houseMesh';

/*
 * What stands about in a hamlet's yards (world/yards.ts), written into its chunk's houses' mesh in their flat
 * paints (render/houseMesh.ts), so it adds no draw. Each is a few plain faces: at thirty metres it is its
 * outline and two or three tones. A thing's x runs along its long side, and its front is +z. No maker's marks.
 */

type P3 = readonly [number, number, number];
type P2 = readonly [number, number];

/** A flat face of any number of corners, of one paint, on the side at `z` that faces `s`. */
function panel(w: HouseWriter, part: typeof FACE | typeof FITTING, points: readonly P2[], z: number, s: number, paint: HousePaint): void {
  for (let i = 1; i + 1 < points.length; i += 2) {
    const quad = [points[0]!, points[i]!, points[i + 1]!, ...(i + 2 < points.length ? [points[i + 2]!] : [])];
    w.plain(part, quad.map(([x, y]) => [x, y, z] as const), paint, [0, 0, s]);
  }
}

const round = (x: number, y: number, r: number, n = 8): P2[] => Array.from({ length: n }, (_, k) => [x + Math.cos(((k + 0.5) / n) * 2 * Math.PI) * r, y + Math.sin(((k + 0.5) / n) * 2 * Math.PI) * r] as const);

/** From how far out (m from the track) a round thing has six sides instead of eight: a water butt is ten pixels wide there. */
const SIX_SIDED_M = 42;
const sides = (t: YardThing): 6 | 8 => (t.lateral < SIX_SIDED_M ? 8 : 6);

/** Wheels on both sides, their hubs pale. */
function wheels(w: HouseWriter, axles: readonly number[], half: number): void {
  for (const s of [-1, 1]) {
    for (const x of axles) {
      panel(w, FACE, round(x, 0.27, 0.27), s * (half + 0.02), s, 'solar');
      panel(w, FACE, round(x, 0.27, 0.12, 6), s * (half + 0.035), s, 'steel');
    }
  }
}

const VANS = ['washWhite', 'steel', 'washWhite', 'washBlue'] as const satisfies readonly HousePaint[];

/** A kei van: a tall box on small wheels, its nose cut short, dark glass right round it. Its front is towards +x. */
function van(w: HouseWriter, { look }: YardThing): void {
  const { length, width, height } = YARD_THINGS.van;
  const [a, b, z] = [-length / 2, length / 2, width / 2];
  const paint = VANS[Math.floor(look * VANS.length)]!;
  const sill = 1.02;
  // Its side, foot to roof: the windscreen leans back from the short nose.
  const side: readonly P2[] = [[a, 0.26], [b, 0.26], [b, 0.86], [b - 0.2, sill], [b - 0.72, height], [a + 0.1, height]];
  for (const s of [-1, 1]) {
    w.plain(SOLID, [[a, 0.26, s * z], [b, 0.26, s * z], [b, 0.86, s * z], [a, sill, s * z]], paint, [0, 0, s]);
    w.plain(SOLID, [[a, sill, s * z], [b, 0.86, s * z], [b - 0.2, sill, s * z]], paint, [0, 0, s]);
    w.plain(SOLID, [[a, sill, s * z], [b - 0.2, sill, s * z], [b - 0.72, height, s * (z - 0.08)], [a + 0.1, height, s * (z - 0.08)]], paint, [0, 0.1, s]);
    const glass = (x0: number, x1: number, top: number): void => w.plain(FACE, [[x0, sill + 0.06, s * (z + 0.012)], [x1, sill + 0.06, s * (z + 0.012)], [top, height - 0.2, s * (z - 0.05)], [x0, height - 0.2, s * (z - 0.05)]], 'solar', [0, 0.1, s]);
    glass(a + 0.22, a + 1.2, a + 1.2);
    glass(a + 1.3, b - 0.4, b - 0.78);
  }
  const across = (p: P2, q: P2, colour: HousePaint, facing: P3, part: typeof SOLID | typeof FACE = SOLID, inset = 0): void => w.plain(part, [[p[0], p[1], -z + inset], [p[0], p[1], z - inset], [q[0], q[1], z - inset], [q[0], q[1], -z + inset]], colour, facing);
  across(side[1]!, side[2]!, paint, [1, 0, 0]);
  across(side[2]!, side[3]!, paint, [1, 1, 0]);
  across(side[3]!, side[4]!, 'solar', [1, 0.6, 0]);
  across(side[4]!, side[5]!, paint, [0, 1, 0]);
  across(side[5]!, side[0]!, paint, [-1, 0, 0]);
  across([a - 0.02, sill + 0.06], [a + 0.05, height - 0.18], 'solar', [-1, 0, 0], FACE, 0.16);
  across([b + 0.02, 0.26], [b + 0.02, 0.46], 'gutterGrey', [1, 0, 0], FACE);
  wheels(w, [a + 0.6, b - 0.55], z);
}

/** A white kei truck: its cab at the front (+x), a low-sided bed, open to the sky, and the frame of bars behind the cab. */
function truck(w: HouseWriter): void {
  const { length, width, height } = YARD_THINGS.truck;
  const [a, b, z] = [-length / 2, length / 2, width / 2];
  const cab = b - 1.2;
  const [floor, side] = [0.66, 0.98];
  w.box(SOLID, a + 0.08, b - 0.06, 0.26, 0.5, -z + 0.12, z - 0.12, 'solar');
  // The bed: its sides, seen from both, round a floor in their shade.
  w.box(SOLID, a, cab - 0.06, 0.5, floor, -z, z, 'washWhite');
  w.plain(FACE, [[a + 0.05, floor + 0.01, -z + 0.05], [cab - 0.08, floor + 0.01, -z + 0.05], [cab - 0.08, floor + 0.01, z - 0.05], [a + 0.05, floor + 0.01, z - 0.05]], 'gutterGrey', [0, 1, 0]);
  for (const s of [-1, 1]) {
    for (const [at, paint] of [[z, 'washWhite'], [z - 0.05, 'footing']] as const) w.plain(at === z ? SOLID : FACE, [[a, floor, s * at], [cab - 0.06, floor, s * at], [cab - 0.06, side, s * at], [a, side, s * at]], paint, [0, 0, at === z ? s : -s]);
    w.plain(FACE, [[a, side, s * z], [cab - 0.06, side, s * z], [cab - 0.06, side, s * (z - 0.05)], [a, side, s * (z - 0.05)]], 'washWhite', [0, 1, 0]);
    panel(w, FACE, [[a, 0.74], [cab - 0.06, 0.74], [cab - 0.06, 0.78], [a, 0.78]], s * (z + 0.012), s, 'gutterGrey');
  }
  w.plain(SOLID, [[a, 0.5, -z], [a, 0.5, z], [a, side, z], [a, side, -z]], 'washWhite', [-1, 0, 0]);
  w.plain(FACE, [[a + 0.05, floor, -z], [a + 0.05, floor, z], [a + 0.05, side, z], [a + 0.05, side, -z]], 'footing', [1, 0, 0]);
  // The cab: its windscreen leans back a little, and it has a window at its back.
  const nose: readonly P2[] = [[cab, 0.36], [b, 0.36], [b, 1.02], [b - 0.26, height], [cab, height]];
  for (const s of [-1, 1]) {
    w.plain(SOLID, [[cab, 0.36, s * z], [b, 0.36, s * z], [b, 1.02, s * z], [cab, 1.02, s * z]], 'washWhite', [0, 0, s]);
    w.plain(SOLID, [[cab, 1.02, s * z], [b, 1.02, s * z], [b - 0.26, height, s * (z - 0.06)], [cab, height, s * (z - 0.06)]], 'washWhite', [0, 0.1, s]);
    w.plain(FACE, [[cab + 0.2, 1.06, s * (z + 0.012)], [b - 0.14, 1.06, s * (z + 0.012)], [b - 0.34, height - 0.16, s * (z - 0.035)], [cab + 0.2, height - 0.16, s * (z - 0.035)]], 'solar', [0, 0.1, s]);
  }
  const across = (p: P2, q: P2, paint: HousePaint, facing: P3, part: typeof SOLID | typeof FACE = SOLID, inset = 0): void => w.plain(part, [[p[0], p[1], -z + inset], [p[0], p[1], z - inset], [q[0], q[1], z - inset], [q[0], q[1], -z + inset]], paint, facing);
  across(nose[1]!, nose[2]!, 'washWhite', [1, 0, 0]);
  across(nose[2]!, nose[3]!, 'solar', [1, 0.3, 0]);
  across(nose[3]!, nose[4]!, 'washWhite', [0, 1, 0]);
  across(nose[4]!, nose[0]!, 'washWhite', [-1, 0, 0]);
  across([cab - 0.02, 1.16], [cab - 0.02, height - 0.16], 'solar', [-1, 0, 0], FACE, 0.2);
  wheels(w, [a + 0.75, b - 0.55], z);
}

const SHEDS = ['aircon', 'tin', 'mortar'] as const satisfies readonly HousePaint[];

/** A steel storage shed: two sliding doors a shade apart under a thin roof, on blocks. */
function shed(w: HouseWriter, { look }: YardThing): void {
  const { length, width, height } = YARD_THINGS.shed;
  const [x, z] = [length / 2 - 0.05, width / 2 - 0.05];
  // Its walls alone: its top is under the roof, and the sun's shadow maps would draw it twice more.
  const paint = SHEDS[Math.floor(look * SHEDS.length)]!;
  for (const s of [-1, 1]) {
    w.plain(SOLID, [[-x, 0.1, s * z], [x, 0.1, s * z], [x, height - 0.1, s * z], [-x, height - 0.1, s * z]], paint, [0, 0, s]);
    w.plain(SOLID, [[s * x, 0.1, -z], [s * x, 0.1, z], [s * x, height - 0.1, z], [s * x, height - 0.1, -z]], paint, [s, 0, 0]);
  }
  w.box(SOLID, -x - 0.05, x + 0.05, height - 0.1, height, -z - 0.05, z + 0.05, 'gutterGrey');
  // The gap between its doors, their rail, and the dark under it.
  for (const [x0, x1, y0, y1] of [[-0.03, 0.03, 0.2, height - 0.2], [-x + 0.06, -x + 0.12, 0.2, height - 0.2], [x - 0.12, x - 0.06, 0.2, height - 0.2], [-x, x, height - 0.24, height - 0.18], [-x, x, 0, 0.12]] as const) {
    panel(w, FACE, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z + 0.015, 1, 'gutterGrey');
  }
}

/** Drying poles, two on their stands, and now and then a towel left on one. */
function poles(w: HouseWriter, { look }: YardThing): void {
  const { length, height } = YARD_THINGS.poles;
  const x = length / 2 - 0.12;
  for (const s of [-1, 1]) {
    w.box(FITTING, s * x - 0.035, s * x + 0.035, 0, height, -0.035, 0.035, 'steel');
    w.box(FITTING, s * x - 0.03, s * x + 0.03, 0, 0.12, -0.3, 0.3, 'footing');
    w.bar(FITTING, [s * x, height - 0.1, -0.3], [s * x, height - 0.1, 0.3], 0.05, 'steel');
  }
  for (const z of [-0.26, 0.26]) w.bar(FITTING, [-length / 2, height - 0.06, z], [length / 2, height - 0.06, z], 0.045, 'frameAlu');
  if (look > 0.55) return;
  const at = -0.8 + look * 2;
  w.sheet(FITTING, [[at, height - 0.06, 0.27], [at + 0.36, height - 0.06, 0.27], [at + 0.36, height - 0.78, 0.29], [at, height - 0.78, 0.29]], look < 0.3 ? 'washWhite' : 'washPink', look / 0.55, 0);
}

const FRAMES = ['tin', 'capTinRed', 'steel', 'capTinBlue'] as const satisfies readonly HousePaint[];

/** A bicycle on its stand, with a basket: two dark rings and a few lines. */
function bicycle(w: HouseWriter, t: YardThing): void {
  const { look } = t;
  const n = sides(t);
  const paint = FRAMES[Math.floor(look * FRAMES.length)]!;
  const [back, front, r] = [-0.53, 0.53, 0.33];
  for (const s of [-1, 1]) {
    for (const x of [back, front]) {
      const outer = round(x, r, r, n);
      const inner = round(x, r, r - 0.06, n);
      for (let k = 0; k < n; k++) panel(w, FITTING, [outer[k]!, outer[(k + 1) % n]!, inner[(k + 1) % n]!, inner[k]!], 0, s, 'solar');
    }
    const line = ([x0, y0]: P2, [x1, y1]: P2, thick: number, colour: HousePaint): void => {
      const run = Math.hypot(x1 - x0, y1 - y0);
      const [u, v] = [(-(y1 - y0) / run) * (thick / 2), ((x1 - x0) / run) * (thick / 2)];
      panel(w, FITTING, [[x0 - u, y0 - v], [x1 - u, y1 - v], [x1 + u, y1 + v], [x0 + u, y0 + v]], s * 0.02, s, colour);
    };
    // From the back wheel to the pedals, up to the saddle and out to the head, and down the fork.
    line([back, r], [-0.05, 0.3], 0.05, paint);
    line([-0.05, 0.3], [-0.2, 0.82], 0.055, paint);
    line([-0.07, 0.32], [0.37, 0.72], 0.06, paint);
    line([back, r], [-0.17, 0.7], 0.04, paint);
    line([front, r], [0.34, 0.98], 0.05, paint);
    // The mudguard over the back wheel, the saddle and the bars.
    line([back - 0.2, r + 0.31], [back + 0.24, r + 0.36], 0.06, 'steel');
    line([-0.33, 0.85], [-0.08, 0.86], 0.08, 'woodDark');
    line([0.2, 1.01], [0.38, 1], 0.05, 'steel');
  }
  w.box(FITTING, 0.42, 0.74, 0.7, 0.94, -0.16, 0.16, 'steel');
}

/** A water butt, eight-sided, or six far out, with its lid. */
function butt(w: HouseWriter, t: YardThing): void {
  const { look } = t;
  const n = sides(t);
  const { length, height } = YARD_THINGS.butt;
  const ring = round(0, 0, length / 2, n);
  const paint: HousePaint = look < 0.6 ? 'capTinBlue' : 'gas';
  for (let k = 0; k < n; k++) {
    const [p, q] = [ring[k]!, ring[(k + 1) % n]!];
    const facing: P3 = [p[0] + q[0], 0, p[1] + q[1]];
    w.plain(SOLID, [[p[0], 0, p[1]], [q[0], 0, q[1]], [q[0], height, q[1]], [p[0], height, p[1]]], paint, facing);
  }
  for (const lid of n === 8 ? [[0, 1, 2, 3], [0, 3, 4, 7], [4, 5, 6, 7]] : [[0, 1, 2, 3], [0, 3, 4, 5]]) w.plain(SOLID, lid.map((i) => [ring[i]![0], height, ring[i]![1]] as const), 'steel', [0, 1, 0]);
}

/** How each thing is written. */
export const YARD_SHAPES: Readonly<Record<YardThingKind, (w: HouseWriter, t: YardThing) => void>> = { truck, van, shed, poles, bicycle, butt };
