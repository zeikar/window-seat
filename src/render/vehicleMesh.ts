import type { BufferGeometry } from 'three';
import { KEI_CAR } from '../config';
import { STATION_SWATCHES } from '../palette';
import type { CarPaint, VehicleLook } from '../world/vehicles';
import { merge, paint, solid } from './parts';

/*
 * The light cars about the stations and at the crossings (#195; world/vehicles.ts), as flat quads in named
 * paints: a station's forecourt writes them into its trim's arrays (render/stationMakes.ts), a crossing into
 * its signal's vertex-coloured geometry (render/crossings.ts), so neither costs a draw. A car stands about
 * its middle, on the ground, its front towards +x. A crossing shows them head-on, so most of what is drawn is
 * on their faces. Their glass is dark, with a band of the sky across it, and nobody is in them; there are no
 * makers' marks, and a number plate is a plain plate.
 */

export type VehiclePaint = Extract<
  keyof typeof STATION_SWATCHES,
  'carWhite' | 'carSilver' | 'carBlue' | 'carGreen' | 'carTrim' | 'carPlate' | 'carGlass' | 'carGlare' | 'carAmber' | 'tyre' | 'hub' | 'lens' | 'tailLamp' | 'timberGrey' | 'canvas'
>;
type P3 = readonly [number, number, number];
type P2 = readonly [number, number];
/** Takes one quad: its corners in order round it, its paint, and the way it faces. */
export type EmitQuad = (corners: readonly [P3, P3, P3, P3], paint: VehiclePaint, facing: P3) => void;

const BODY: Readonly<Record<CarPaint, VehiclePaint>> = { white: 'carWhite', silver: 'carSilver', blue: 'carBlue', green: 'carGreen' };
const WHEEL_M = 0.27;
/** How far the sheets are from its middle at the widest, and the tyres (m): the mirrors stand further out. */
const HALF_M = KEI_CAR.width / 2 - 0.02;

/** One level of a body: its height at the front and the back, how far its front and its back are out, its half width, and how much of its front and back corners is cut off (m). */
interface Ring {
  readonly y: number;
  readonly yBack?: number;
  readonly front: number;
  readonly back: number;
  readonly half: number;
  readonly cut: number;
  readonly cutBack?: number;
}

/** A ring's eight corners, from the front's right one round by the right side, the back and the left side. */
function corners({ y, yBack = y, front, back, half, cut, cutBack = 0.04 }: Ring): readonly P3[] {
  const [f, b, h] = [front - cut * 0.7, back + cutBack, half - cut];
  return [[front, y, h], [f, y, half], [b, yBack, half], [back, yBack, half - cutBack], [back, yBack, cutBack - half], [b, yBack, -half], [f, y, -half], [front, y, -h]];
}

/** A body through its rings, from the lowest up, closed at the top: its corners cut, so that nothing of it is a box. */
function shell(emit: EmitQuad, rings: readonly Ring[], color: VehiclePaint): void {
  const at = rings.map(corners);
  for (let i = 0; i + 1 < at.length; i++) {
    for (let k = 0; k < 8; k++) {
      const [a, b, c, d] = [at[i]![k]!, at[i]![(k + 1) % 8]!, at[i + 1]![(k + 1) % 8]!, at[i + 1]![k]!];
      // Outwards: across the foot of the face, and up it.
      const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [d[0] - a[0], d[1] - a[1], d[2] - a[2]]] as const;
      emit([a, b, c, d], color, [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]]);
    }
  }
  const t = at.at(-1)!;
  for (const [a, b, c, d] of [[0, 1, 6, 7], [1, 2, 5, 6], [2, 3, 4, 5]] as const) emit([t[a]!, t[b]!, t[c]!, t[d]!], color, [0, 1, 0]);
}

/** The two rings a height lies between. */
function level(rings: readonly Ring[], y: number): readonly [Ring, Ring] {
  let i = 0;
  while (i + 2 < rings.length && y > rings[i + 1]!.y) i++;
  return [rings[i]!, rings[i + 1]!];
}

type Four<T> = readonly [T, T, T, T];

/** Something flat on the front of a body, `lift` proud of it: its corners across (to the right) and up. All of it lies between two rings. */
function fore(emit: EmitQuad, rings: readonly Ring[], shape: Four<P2>, color: VehiclePaint, lift: number): void {
  const [a, b] = level(rings, (shape[0][1] + shape[2][1]) / 2);
  const slope = (b.front - a.front) / (b.y - a.y);
  const put = ([z, y]: P2): P3 => [a.front + slope * (y - a.y) + lift, y, z];
  emit([put(shape[0]), put(shape[1]), put(shape[2]), put(shape[3])], color, [1, -slope, 0]);
}

/** The same on both sides, its corners along and up. */
function flank(emit: EmitQuad, rings: readonly Ring[], shape: Four<P2>, color: VehiclePaint, lift: number): void {
  const [a, b] = level(rings, (shape[0][1] + shape[2][1]) / 2);
  const slope = (b.half - a.half) / (b.y - a.y);
  for (const side of [1, -1]) {
    const put = ([x, y]: P2): P3 => [x, y, side * (a.half + slope * (y - a.y) + lift)];
    emit([put(shape[0]), put(shape[1]), put(shape[2]), put(shape[3])], color, [0, -slope, side]);
  }
}

const oblong = (z0: number, z1: number, y0: number, y1: number): Four<P2> => [[z0, y0], [z1, y0], [z1, y1], [z0, y1]];

function box(emit: EmitQuad, [x0, x1]: P2, [y0, y1]: P2, [z0, z1]: P2, color: VehiclePaint, bottom = false): void {
  emit([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], color, [1, 0, 0]);
  emit([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], color, [-1, 0, 0]);
  emit([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], color, [0, 0, 1]);
  emit([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], color, [0, 0, -1]);
  emit([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], color, [0, 1, 0]);
  if (bottom) emit([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], color, [0, -1, 0]);
}

/** Its windscreen, narrower at the top: the rubber round it, the glass, two bands of the sky slanting across that, and the wipers at rest along its foot. */
function windscreen(emit: EmitQuad, rings: readonly Ring[], [y0, y1]: P2, [z0, z1]: P2): void {
  const g = 0.028;
  fore(emit, rings, [[-z0 - g, y0 - g], [z0 + g, y0 - g], [z1 + g, y1 + g], [-z1 - g, y1 + g]], 'tyre', 0.008);
  fore(emit, rings, [[-z0, y0], [z0, y0], [z1, y1], [-z1, y1]], 'carGlass', 0.014);
  const lean = (y1 - y0) * 0.55;
  for (const [from, width] of [[-0.4, 0.27], [-0.06, 0.07]] as const) fore(emit, rings, [[from, y0], [from + width, y0], [from + width + lean, y1], [from + lean, y1]], 'carGlare', 0.019);
  for (const z of [-0.42, 0.06]) fore(emit, rings, [[z, y0 + 0.012], [z + 0.4, y0 + 0.05], [z + 0.4, y0 + 0.072], [z, y0 + 0.036]], 'tyre', 0.026);
}

/** A window in both sides, with the rubber round it and the sky across it. */
function sidePane(emit: EmitQuad, rings: readonly Ring[], [a, b, c, d]: Four<P2>): void {
  const g = 0.022;
  flank(emit, rings, [[a[0] - g, a[1] - g], [b[0] + g, b[1] - g], [c[0] + g, c[1] + g], [d[0] - g, d[1] + g]], 'tyre', 0.006);
  flank(emit, rings, [a, b, c, d], 'carGlass', 0.011);
  const [w, at] = [(b[0] - a[0]) * 0.2, a[0] + (b[0] - a[0]) * 0.16];
  flank(emit, rings, [[at, a[1]], [at + w, a[1]], [at + w * 2, c[1]], [at + w, c[1]]], 'carGlare', 0.015);
}

/** The four wheels, eight-sided, with a pale hub, each in the dark of its arch, and the dark under the body between them. */
function wheels(emit: EmitQuad, axles: P2, [back, front]: P2, foot: number): void {
  const r = WHEEL_M;
  // Its underside, up behind the bumpers.
  box(emit, [back + 0.12, front - 0.14], [0.25, foot + 0.02], [-HALF_M + 0.16, HALF_M - 0.16], 'tyre');
  for (const x of axles) {
    for (const side of [1, -1]) {
      const arch = (a: number): P3 => [x + Math.cos(a) * (r + 0.07), r + Math.sin(a) * (r + 0.07), side * (HALF_M + 0.003)];
      const q = Math.PI / 4;
      emit([arch(0), arch(q), arch(2 * q), arch(3 * q)], 'carTrim', [0, 0, side]);
      emit([arch(0), arch(3 * q), arch(4 * q), arch(4 * q)], 'carTrim', [0, 0, side]);
      const [zIn, zOut] = [side * (HALF_M - 0.17), side * (HALF_M + 0.008)];
      const ring = (k: number, radius: number, z: number): P3 => {
        const a = ((k + 0.5) / 8) * 2 * Math.PI;
        return [x + Math.sin(a) * radius, r - Math.cos(a) * radius, z];
      };
      for (const k of [0, 2, 4]) emit([ring(0, r, zOut), ring(k + 1, r, zOut), ring(k + 2, r, zOut), ring(k + 3, r, zOut)], 'tyre', [0, 0, side]);
      // The tread, but where the arch hides it.
      for (const k of [6, 7, 0, 1]) {
        const a = ((k + 1) / 8) * 2 * Math.PI;
        emit([ring(k, r, zIn), ring(k, r, zOut), ring(k + 1, r, zOut), ring(k + 1, r, zIn)], 'tyre', [Math.sin(a), -Math.cos(a), 0]);
      }
      for (const k of [0, 4]) emit([ring(k, r * 0.55, zOut + side * 0.008), ring(k + 1.33, r * 0.55, zOut + side * 0.008), ring(k + 2.66, r * 0.55, zOut + side * 0.008), ring(k + 4, r * 0.55, zOut + side * 0.008)], 'hub', [0, 0, side]);
    }
  }
}

/** Upright marks on the back: its lamps, its window, its plate. */
function rear(emit: EmitQuad, x: number, [y0, y1]: P2, [z0, z1]: P2, color: VehiclePaint): void {
  emit([[x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0]], color, [-1, 0, 0]);
}

/** A bumper at one end of a body: a bar with its corners cut, darker than the sheets, and a plain plate on it. */
function bumper(emit: EmitQuad, front: number, [y0, y1]: P2, color: VehiclePaint): readonly Ring[] {
  const rings: Ring[] = [
    { y: y0, front: front - 0.02, back: front - 0.2, half: HALF_M - 0.02, cut: 0.1, cutBack: 0.001 },
    { y: y1 - 0.03, front, back: front - 0.2, half: HALF_M + 0.004, cut: 0.1, cutBack: 0.001 },
    { y: y1, front: front - 0.03, back: front - 0.2, half: HALF_M - 0.01, cut: 0.1, cutBack: 0.001 },
  ];
  shell(emit, rings, color);
  fore(emit, rings, oblong(-0.165, 0.165, y0 + 0.02, y0 + 0.105), 'carPlate', 0.012);
  return rings;
}

/** A pair of mirrors, each on its stalk from the foot of the windscreen's pillar. */
function mirrors(emit: EmitQuad, x: number, y: number, half: number, color: VehiclePaint): void {
  for (const side of [1, -1]) {
    const across = (a: number, b: number): P2 => (side > 0 ? [half + a, half + b] : [-half - b, -half - a]);
    box(emit, [x, x + 0.03], [y, y + 0.03], across(-0.03, 0.08), 'tyre', true);
    box(emit, [x - 0.02, x + 0.05], [y - 0.02, y + 0.2], across(0.06, 0.17), color, true);
  }
}

/** Where a kind's headlamps are: ahead of its middle, up, and to either side (m). */
export function headlamps({ kind }: VehicleLook): { readonly x: number; readonly y: number; readonly z: number } {
  return kind === 'car' ? { x: 1.66, y: 0.67, z: 0.49 } : kind === 'van' ? { x: 1.66, y: 0.76, z: 0.52 } : { x: 1.7, y: 0.73, z: 0.46 };
}

/** The cab over its engine: upright below, its windscreen raked, its shoulders rounded into the roof. */
const CAB: readonly Ring[] = [
  { y: 0.36, front: 1.66, back: 0.52, half: 0.7, cut: 0.07 },
  { y: 0.52, front: 1.7, back: 0.5, half: HALF_M, cut: 0.09 },
  { y: 0.98, front: 1.69, back: 0.5, half: HALF_M, cut: 0.1 },
  { y: 1.62, front: 1.38, back: 0.52, half: 0.655, cut: 0.1 },
  { y: 1.74, front: 1.26, back: 0.56, half: 0.6, cut: 0.11 },
  { y: 1.79, front: 1.12, back: 0.62, half: 0.49, cut: 0.1 },
];

function truck(emit: EmitQuad, look: VehicleLook): void {
  const body = BODY[look.paint];
  const back = -1.7;
  shell(emit, CAB, body);
  windscreen(emit, CAB, [1.02, 1.58], [0.56, 0.5]);
  sidePane(emit, CAB, [[0.72, 1.06], [1.44, 1.06], [1.26, 1.56], [0.72, 1.56]]);
  // The door's edges and its handle, the seam under the windscreen, and the grille between the lamps.
  flank(emit, CAB, oblong(0.63, 0.642, 0.54, 0.97), 'carTrim', 0.004);
  flank(emit, CAB, oblong(0.7, 0.82, 0.88, 0.905), 'carTrim', 0.008);
  fore(emit, CAB, oblong(-0.58, 0.58, 0.915, 0.93), 'carTrim', 0.005);
  fore(emit, CAB, oblong(-0.31, 0.31, 0.75, 0.785), 'carTrim', 0.008);
  fore(emit, CAB, oblong(-0.31, 0.31, 0.69, 0.725), 'carTrim', 0.008);
  for (const side of [1, -1]) {
    const lamp = (g: number): Four<P2> => [[side * (0.35 - g), 0.68 - g], [side * (0.53 + g), 0.66 - g], [side * (0.55 + g), 0.79 + g], [side * (0.35 - g), 0.79 + g]];
    fore(emit, CAB, lamp(0.022), 'carTrim', 0.01);
    fore(emit, CAB, lamp(0), 'lens', 0.016);
    fore(emit, CAB, oblong(side * 0.38, side * 0.5, 0.58, 0.625), 'carAmber', 0.012);
  }
  bumper(emit, 1.73, [0.29, 0.5], 'carTrim');
  // The bed: its boards round a grey floor, over the frame.
  box(emit, [back + 0.05, 1], [0.32, 0.56], [-HALF_M + 0.12, HALF_M - 0.12], 'tyre');
  const bed: P2 = [0.58, 0.9];
  const front = 0.44;
  for (const side of [1, -1]) box(emit, [back, front], bed, side > 0 ? [HALF_M - 0.04, HALF_M] : [-HALF_M, -HALF_M + 0.04], body);
  for (const x of [back, front - 0.04]) box(emit, [x, x + 0.04], bed, [-HALF_M + 0.04, HALF_M - 0.04], body);
  emit([[back, 0.66, -HALF_M], [front, 0.66, -HALF_M], [front, 0.66, HALF_M], [back, 0.66, HALF_M]], 'timberGrey', [0, 1, 0]);
  for (const side of [1, -1]) rear(emit, back - 0.01, [0.6, 0.74], [side * (HALF_M - 0.2), side * (HALF_M - 0.05)], 'tailLamp');
  mirrors(emit, 1.52, 1.06, HALF_M, 'carTrim');
  if (look.kind === 'loaded') {
    // A canvas hood over its bed, on hoops, up behind the cab.
    const hood: readonly Ring[] = [
      { y: 0.8, front: front - 0.05, back: back + 0.04, half: HALF_M - 0.05, cut: 0.05 },
      { y: 1.62, front: front - 0.05, back: back + 0.05, half: HALF_M - 0.06, cut: 0.05 },
      { y: 1.84, front: front - 0.07, back: back + 0.07, half: HALF_M - 0.15, cut: 0.05 },
      { y: 1.93, front: front - 0.1, back: back + 0.1, half: HALF_M - 0.36, cut: 0.05 },
    ];
    shell(emit, hood, 'canvas');
    for (const x of [-1.2, -0.65, -0.1]) flank(emit, hood, oblong(x, x + 0.03, 0.92, 1.6), 'carTrim', 0.006);
  } else {
    // The frame behind the cab that long loads lie on: two posts, its rails and its bars, up over the roof.
    const [x0, x1] = [front - 0.06, front - 0.01];
    for (const side of [1, -1]) box(emit, [x0, x1], [0.9, 1.93], side > 0 ? [0.585, 0.635] : [-0.635, -0.585], 'carSilver');
    for (const y of [1.06, 1.42, 1.88]) box(emit, [x0, x1], [y, y + 0.05], [-0.585, 0.585], 'carSilver', true);
    for (const z of [-0.3, 0, 0.3]) box(emit, [x0 + 0.012, x1 - 0.012], [1.47, 1.88], [z - 0.014, z + 0.014], 'carSilver');
  }
  wheels(emit, [1.12, -1.05], [back, 1.7], 0.36);
}

/** Its body up to the bonnet, which rises to the windscreen, and the cabin on it. */
const CAR_BODY: readonly Ring[] = [
  { y: 0.3, front: 1.61, back: -1.6, half: 0.69, cut: 0.1 },
  { y: 0.54, front: 1.67, back: -1.66, half: HALF_M, cut: 0.13 },
  { y: 0.79, yBack: 0.86, front: 1.63, back: -1.66, half: HALF_M, cut: 0.14 },
  { y: 0.88, yBack: 0.97, front: 1.5, back: -1.6, half: 0.68, cut: 0.14 },
];
const CAR_CABIN: readonly Ring[] = [
  { y: 0.88, yBack: 0.94, front: 1.1, back: -1.56, half: 0.68, cut: 0.1, cutBack: 0.06 },
  { y: 1.41, front: 0.52, back: -1.36, half: 0.585, cut: 0.1, cutBack: 0.08 },
  { y: 1.51, front: 0.34, back: -1.24, half: 0.52, cut: 0.1, cutBack: 0.08 },
  { y: 1.55, front: 0.16, back: -1.1, half: 0.41, cut: 0.09, cutBack: 0.08 },
];

function car(emit: EmitQuad, look: VehicleLook): void {
  const body = BODY[look.paint];
  shell(emit, CAR_BODY, body);
  shell(emit, CAR_CABIN, body);
  windscreen(emit, CAR_CABIN, [0.95, 1.385], [0.575, 0.49]);
  sidePane(emit, CAR_CABIN, [[-0.24, 0.98], [0.82, 0.98], [0.46, 1.37], [-0.24, 1.37]]);
  sidePane(emit, CAR_CABIN, [[-1.34, 0.98], [-0.34, 0.98], [-0.34, 1.37], [-1.18, 1.37]]);
  // The doors' edges, the bonnet's shut line, a slim grille under it, and round lamps.
  for (const x of [0.86, -0.29, -1.2]) flank(emit, CAR_BODY, oblong(x, x + 0.012, 0.38, 0.78), 'carTrim', 0.012);
  fore(emit, CAR_BODY, oblong(-0.56, 0.56, 0.772, 0.784), 'carTrim', 0.005);
  fore(emit, CAR_BODY, oblong(-0.29, 0.29, 0.635, 0.7), 'carTrim', 0.008);
  fore(emit, CAR_BODY, oblong(-0.27, 0.27, 0.662, 0.674), 'hub', 0.014);
  for (const side of [1, -1]) {
    const { y, z } = headlamps(look);
    const round = (rx: number, ry: number, color: VehiclePaint, lift: number): void => {
      const at = (k: number): P2 => [side * z + Math.cos(((k + 0.5) * Math.PI) / 4) * rx, y + Math.sin(((k + 0.5) * Math.PI) / 4) * ry];
      for (const k of [0, 2, 4]) fore(emit, CAR_BODY, [at(0), at(k + 1), at(k + 2), at(k + 3)], color, lift);
    };
    round(0.115, 0.095, 'hub', 0.008);
    round(0.095, 0.077, 'lens', 0.014);
    rear(emit, -1.675, [0.62, 0.82], [side * (HALF_M - 0.24), side * (HALF_M - 0.06)], 'tailLamp');
  }
  const bar = bumper(emit, 1.7, [0.27, 0.48], 'carTrim');
  for (const side of [1, -1]) fore(emit, bar, oblong(side * 0.4, side * 0.5, 0.375, 0.42), 'carAmber', 0.012);
  mirrors(emit, 0.82, 0.97, HALF_M - 0.04, body);
  wheels(emit, [1.06, -1.08], [-1.62, 1.64], 0.3);
}

/** Taller than the truck's cab, and flat along its roof to the back. */
const VAN: readonly Ring[] = [
  { y: 0.33, front: 1.62, back: -1.62, half: 0.7, cut: 0.08 },
  { y: 0.54, front: 1.67, back: -1.66, half: HALF_M, cut: 0.1 },
  { y: 0.96, front: 1.64, back: -1.66, half: HALF_M, cut: 0.11 },
  { y: 1.68, front: 1.26, back: -1.62, half: 0.675, cut: 0.1 },
  { y: 1.84, front: 1.12, back: -1.58, half: 0.635, cut: 0.1 },
  { y: 1.89, front: 1, back: -1.5, half: 0.54, cut: 0.1 },
];

function van(emit: EmitQuad, look: VehicleLook): void {
  shell(emit, VAN, BODY[look.paint]);
  windscreen(emit, VAN, [1.02, 1.63], [0.56, 0.52]);
  sidePane(emit, VAN, [[0.36, 1.06], [1.38, 1.06], [1.16, 1.62], [0.36, 1.62]]);
  sidePane(emit, VAN, [[-0.62, 1.06], [0.24, 1.06], [0.24, 1.62], [-0.62, 1.62]]);
  sidePane(emit, VAN, [[-1.5, 1.06], [-0.74, 1.06], [-0.74, 1.62], [-1.46, 1.62]]);
  for (const x of [0.29, -0.69]) flank(emit, VAN, oblong(x, x + 0.012, 0.4, 0.95), 'carTrim', 0.012);
  flank(emit, VAN, oblong(-0.56, -0.44, 0.88, 0.905), 'carTrim', 0.008);
  // Upright lamps at its corners, and a grille of two bars between them.
  fore(emit, VAN, oblong(-0.55, 0.55, 0.9, 0.914), 'carTrim', 0.005);
  for (const y of [0.76, 0.69]) fore(emit, VAN, oblong(-0.36, 0.36, y, y + 0.03), 'carTrim', 0.008);
  for (const side of [1, -1]) {
    const lamp = (g: number): Four<P2> => [[side * (0.44 - g), 0.66 - g], [side * (0.56 + g), 0.66 - g], [side * (0.55 + g), 0.86 + g], [side * (0.47 - g), 0.86 + g]];
    fore(emit, VAN, lamp(0.02), 'carTrim', 0.01);
    fore(emit, VAN, lamp(0), 'lens', 0.016);
    fore(emit, VAN, oblong(side * 0.44, side * 0.56, 0.575, 0.625), 'carAmber', 0.012);
    rear(emit, -1.675, [0.62, 0.92], [side * (HALF_M - 0.18), side * (HALF_M - 0.05)], 'tailLamp');
  }
  rear(emit, -1.675, [1.08, 1.6], [-HALF_M + 0.16, HALF_M - 0.16], 'carGlass');
  bumper(emit, 1.7, [0.28, 0.5], 'carTrim');
  mirrors(emit, 1.42, 1.06, HALF_M, 'carTrim');
  wheels(emit, [1.12, -1.06], [-1.62, 1.66], 0.33);
}

/** Give a car's quads to `emit`. */
export function vehicleQuads(look: VehicleLook, emit: EmitQuad): void {
  if (look.kind === 'car') car(emit, look);
  else if (look.kind === 'van') van(emit, look);
  else truck(emit, look);
}

/** Whether a quad's corners go round the way it faces. */
function outward(c: readonly [P3, P3, P3, P3], facing: P3): boolean {
  const u = [0, 1, 2].map((i) => c[2][i]! - c[0][i]!) as unknown as P3;
  const v = [0, 1, 2].map((i) => c[3][i]! - c[1][i]!) as unknown as P3;
  return (u[1] * v[2] - u[2] * v[1]) * facing[0] + (u[2] * v[0] - u[0] * v[2]) * facing[1] + (u[0] * v[1] - u[1] * v[0]) * facing[2] > 0;
}

/** A car as one vertex-coloured geometry, its front towards +x. */
export function vehicleGeometry(look: VehicleLook): BufferGeometry {
  const parts = new Map<VehiclePaint, { position: number[]; normal: number[]; uv: number[]; index: number[] }>();
  vehicleQuads(look, (corners, color, facing) => {
    let part = parts.get(color);
    if (!part) parts.set(color, (part = { position: [], normal: [], uv: [], index: [] }));
    const [a, b, c, d] = outward(corners, facing) ? corners : [corners[0], corners[3], corners[2], corners[1]];
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
    const v = [d[0] - b[0], d[1] - b[1], d[2] - b[2]] as const;
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
    const length = Math.hypot(...n) || 1;
    const at = part.position.length / 3;
    for (const p of [a, b, c, d]) {
      part.position.push(...p);
      part.normal.push(n[0] / length, n[1] / length, n[2] / length);
      part.uv.push(0, 0);
    }
    part.index.push(at, at + 1, at + 2, at, at + 2, at + 3);
  });
  return merge([...parts].map(([color, p]) => paint(solid(p.position, p.normal, p.uv, p.index), STATION_SWATCHES[color])));
}
