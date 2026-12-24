import type { BufferGeometry } from 'three';
import { KEI_CAR } from '../config';
import { STATION_SWATCHES } from '../palette';
import type { CarPaint, VehicleLook } from '../world/vehicles';
import { merge, paint, solid } from './parts';

/*
 * The light cars about the stations and at the crossings (#195; world/vehicles.ts), as flat quads in named
 * paints: a station's forecourt writes them into its trim's arrays (render/stationMakes.ts), a crossing into
 * its signal's vertex-coloured geometry (render/crossings.ts), so neither costs a draw. A car stands about
 * its middle, on the ground, its front towards +x. Their glass is dark and nobody is in them; there are no
 * makers' marks, and a number plate is a plain plate.
 */

export type VehiclePaint = Extract<
  keyof typeof STATION_SWATCHES,
  'carWhite' | 'carSilver' | 'carRed' | 'carBlue' | 'carGreen' | 'carCream' | 'carGlass' | 'tyre' | 'hub' | 'lens' | 'tailLamp' | 'timberGrey' | 'petalGold' | 'seatBlue' | 'wagonGreen'
>;
type P3 = readonly [number, number, number];
type P2 = readonly [number, number];
/** Takes one quad: its corners in order round it, its paint, and the way it faces. */
export type EmitQuad = (corners: readonly [P3, P3, P3, P3], paint: VehiclePaint, facing: P3) => void;

const BODY: Readonly<Record<CarPaint, VehiclePaint>> = { white: 'carWhite', silver: 'carSilver', red: 'carRed', blue: 'carBlue', green: 'carGreen', cream: 'carCream' };
/** How far a pane or a lamp stands proud of the sheet (m). */
const PROUD_M = 0.012;
const WHEEL_M = 0.27;

/** A convex outline in the plane of the car's length and height, drawn out to `half` either side: its sides, and a face for each edge `faces` keeps. */
function extrude(emit: EmitQuad, outline: readonly P2[], half: number, color: VehiclePaint, skip: readonly number[] = []): void {
  const n = outline.length;
  for (const side of [1, -1] as const) {
    for (let i = 1; i + 1 < n; i += 2) {
      const at = (k: number): P3 => [outline[Math.min(k, n - 1)]![0], outline[Math.min(k, n - 1)]![1], side * half];
      emit([at(0), at(i), at(i + 1), at(i + 2)], color, [0, 0, side]);
    }
  }
  const [cx, cy] = outline.reduce(([a, b], [x, y]) => [a + x / n, b + y / n], [0, 0]);
  for (let i = 0; i < n; i++) {
    if (skip.includes(i)) continue;
    const [a, b] = [outline[i]!, outline[(i + 1) % n]!];
    emit([[a[0], a[1], -half], [a[0], a[1], half], [b[0], b[1], half], [b[0], b[1], -half]], color, [(a[0] + b[0]) / 2 - cx, (a[1] + b[1]) / 2 - cy, 0]);
  }
}

function box(emit: EmitQuad, [x0, x1]: P2, [y0, y1]: P2, [z0, z1]: P2, color: VehiclePaint, bottom = false): void {
  emit([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], color, [1, 0, 0]);
  emit([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], color, [-1, 0, 0]);
  emit([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], color, [0, 0, 1]);
  emit([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], color, [0, 0, -1]);
  emit([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], color, [0, 1, 0]);
  if (bottom) emit([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], color, [0, -1, 0]);
}

/** A pane on a slope from one point of the outline to another, `half` to either side, inset from its edges by `inset`. */
function slope(emit: EmitQuad, a: P2, b: P2, half: number, inset: number, color: VehiclePaint): void {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = Math.hypot(dx, dy);
  // Outwards: to the right of the way up.
  const out: P2 = [dy / length, -dx / length];
  const face = out[0] * Math.sign(a[0] || 1) < 0 ? -1 : 1;
  const at = (t: number, z: number): P3 => [a[0] + dx * t + out[0] * face * PROUD_M, a[1] + dy * t + out[1] * face * PROUD_M, z];
  const [t0, t1] = [inset / length, 1 - inset / length];
  emit([at(t0, -half), at(t0, half), at(t1, half * 0.95), at(t1, -half * 0.95)], color, [out[0] * face, out[1] * face, 0]);
}

/** A pane on both sides. */
function sidePane(emit: EmitQuad, corners: readonly [P2, P2, P2, P2], half: number, color: VehiclePaint): void {
  for (const side of [1, -1]) emit(corners.map(([x, y]): P3 => [x, y, side * (half + PROUD_M)]) as unknown as [P3, P3, P3, P3], color, [0, 0, side]);
}

/** The four wheels: eight-sided, dark, with a pale hub, half sunk into the body's sides. */
function wheels(emit: EmitQuad, axles: P2, half: number): void {
  const r = WHEEL_M;
  for (const x of axles) {
    for (const side of [1, -1]) {
      const [zIn, zOut] = [side * (half - 0.14), side * (half + 0.006)];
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

/** Upright marks on the front or the back: lamps, a bumper, a plate. */
function mark(emit: EmitQuad, x: number, [y0, y1]: P2, [z0, z1]: P2, color: VehiclePaint): void {
  emit([[x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0]], color, [x, 0, 0]);
}

/** Where a kind's headlamps are: ahead of its middle, up, and to either side (m). */
export function headlamps({ kind }: VehicleLook): { readonly x: number; readonly y: number; readonly z: number } {
  return kind === 'car' ? { x: 1.66, y: 0.66, z: 0.52 } : kind === 'van' ? { x: 1.66, y: 0.78, z: 0.55 } : { x: 1.7, y: 0.72, z: 0.54 };
}

function face(emit: EmitQuad, look: VehicleLook, half: number): void {
  const { x, y, z } = headlamps(look);
  const at = x + 0.03;
  for (const side of [1, -1]) {
    mark(emit, at, [y - 0.085, y + 0.085], [side * z - 0.13, side * z + 0.13], 'tyre');
    mark(emit, at + 0.006, [y - 0.065, y + 0.065], [side * z - 0.11, side * z + 0.11], 'lens');
  }
  mark(emit, at, [y - 0.035, y + 0.035], [-z + 0.18, z - 0.18], 'tyre');
  box(emit, [x - 0.1, x + 0.035], [0.3, 0.46], [-half + 0.03, half - 0.03], look.kind === 'car' ? BODY[look.paint] : 'hub');
  mark(emit, x + 0.045, [0.33, 0.44], [-0.17, 0.17], 'carCream');
}

function truck(emit: EmitQuad, look: VehicleLook, half: number): void {
  const body = BODY[look.paint];
  const back = -1.7;
  const cab: readonly P2[] = [[0.5, 0.4], [1.66, 0.4], [1.7, 0.86], [1.63, 1.02], [1.32, 1.73], [1.22, 1.8], [0.5, 1.8]];
  extrude(emit, cab, half, body);
  slope(emit, cab[3]!, cab[4]!, half - 0.09, 0.05, 'carGlass');
  sidePane(emit, [[0.68, 1.04], [1.52, 1.04], [1.27, 1.66], [0.68, 1.66]], half, 'carGlass');
  // The bed: its boards round a grey floor, over the frame.
  box(emit, [back + 0.05, 1.5], [0.3, 0.56], [-half + 0.12, half - 0.12], 'tyre');
  const bed: P2 = [0.58, 0.9];
  const front = 0.44;
  for (const side of [1, -1]) box(emit, [back, front], bed, side > 0 ? [half - 0.04, half] : [-half, -half + 0.04], body);
  for (const x of [back, front - 0.04]) box(emit, [x, x + 0.04], bed, [-half + 0.04, half - 0.04], body);
  emit([[back, 0.66, -half], [front, 0.66, -half], [front, 0.66, half], [back, 0.66, half]], 'timberGrey', [0, 1, 0]);
  for (const side of [1, -1]) mark(emit, back - 0.01, [0.6, 0.74], [side * (half - 0.2), side * (half - 0.05)], 'tailLamp');
  // Mirrors, out on their arms.
  for (const side of [1, -1]) box(emit, [1.42, 1.5], [1.08, 1.34], side > 0 ? [half + 0.05, half + 0.18] : [-half - 0.18, -half - 0.05], 'tyre', true);
  if (look.kind === 'loaded') {
    box(emit, [back + 0.12, -0.72], [0.66, 1.2], [-half + 0.08, half - 0.08], 'seatBlue');
    box(emit, [-0.66, 0.24], [0.66, 1.42], [-half + 0.08, half - 0.08], 'petalGold');
    // The gap between the crates that are stacked.
    for (const [x0, x1, y] of [[back + 0.12, -0.72, 0.93], [-0.66, 0.24, 0.91], [-0.66, 0.24, 1.17]] as const) sidePane(emit, [[x0, y - 0.015], [x1, y - 0.015], [x1, y + 0.015], [x0, y + 0.015]], half - 0.08, 'tyre');
  }
  wheels(emit, [1.12, -1.05], half);
}

function car(emit: EmitQuad, look: VehicleLook, half: number): void {
  const body = BODY[look.paint];
  extrude(emit, [[-1.6, 0.3], [1.6, 0.3], [1.67, 0.56], [1.62, 0.84], [0.98, 0.97], [-1.6, 1], [-1.67, 0.7]], half, body);
  const cabin: readonly P2[] = [[-1.55, 0.98], [1.02, 0.95], [0.46, 1.5], [0.3, 1.55], [-1.2, 1.56], [-1.33, 1.5]];
  const top = half - 0.07;
  extrude(emit, cabin, top, body, [0]);
  slope(emit, cabin[1]!, cabin[2]!, top - 0.07, 0.06, 'carGlass');
  slope(emit, cabin[0]!, cabin[5]!, top - 0.12, 0.08, 'carGlass');
  sidePane(emit, [[-0.24, 1.02], [0.84, 1.02], [0.4, 1.46], [-0.24, 1.46]], top, 'carGlass');
  sidePane(emit, [[-1.36, 1.02], [-0.34, 1.02], [-0.34, 1.46], [-1.2, 1.46]], top, 'carGlass');
  for (const side of [1, -1]) {
    mark(emit, -1.68, [0.66, 0.88], [side * (half - 0.24), side * (half - 0.04)], 'tailLamp');
    box(emit, [0.74, 0.86], [0.98, 1.12], side > 0 ? [half - 0.02, half + 0.13] : [-half - 0.13, -half + 0.02], body, true);
  }
  wheels(emit, [1.06, -1.08], half);
}

function van(emit: EmitQuad, look: VehicleLook, half: number): void {
  const body = BODY[look.paint];
  const outline: readonly P2[] = [[-1.62, 0.32], [1.6, 0.32], [1.67, 0.72], [1.56, 1.02], [1.16, 1.74], [1.02, 1.82], [-1.56, 1.82], [-1.66, 1.7]];
  extrude(emit, outline, half, body);
  slope(emit, outline[3]!, outline[4]!, half - 0.09, 0.05, 'carGlass');
  sidePane(emit, [[0.34, 1.06], [1.42, 1.06], [1.1, 1.66], [0.34, 1.66]], half, 'carGlass');
  sidePane(emit, [[-0.56, 1.06], [0.24, 1.06], [0.24, 1.66], [-0.56, 1.66]], half, 'carGlass');
  mark(emit, -1.67, [1.08, 1.64], [-half + 0.14, half - 0.14], 'carGlass');
  for (const side of [1, -1]) {
    mark(emit, -1.67, [0.62, 0.92], [side * (half - 0.18), side * (half - 0.05)], 'tailLamp');
    box(emit, [1.24, 1.34], [1.04, 1.26], side > 0 ? [half, half + 0.16] : [-half - 0.16, -half], 'tyre', true);
  }
  wheels(emit, [1.12, -1.06], half);
}

/** Give a car's quads to `emit`. */
export function vehicleQuads(look: VehicleLook, emit: EmitQuad): void {
  // What stands off its sheets, within its width.
  const half = KEI_CAR.width / 2 - 0.02;
  if (look.kind === 'car') car(emit, look, half);
  else if (look.kind === 'van') van(emit, look, half);
  else truck(emit, look, half);
  face(emit, look, half);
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
