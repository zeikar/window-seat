import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Mesh, Sphere, Vector3, Vector4, type Object3D, type PerspectiveCamera, type ShaderMaterial } from 'three';
import { CAMERA_ACROSS_AISLE, CAMERA_EYE_ABOVE_FLOOR, CARRIAGE_FLOOR_HEIGHT, LOOP_TRACK_SPACING_M, OTHER_TRAIN_CAR_M, OTHER_TRAIN_COUPLING_M, OTHER_TRAIN_HALF_WIDTH_M, OTHER_TRAIN_M, PLATFORM_EDGE_LATERAL_M, PLATFORM_HEIGHT_M, TRACK_BED_HEIGHT, TRAVEL_SCREEN_X } from '../config';
import { OTHER_TRAIN } from '../palette';
import { createGlassMaterial } from './Carriage';
import type { LayerContext } from './ChunkBuilder';
import { capGlow, createGlowMaterial, createGlowSquare, GLOW, HALO_BLENDING, POOL_BLENDING, writeGlow, type Glow } from './lampGlow';
import { lampsLit } from './lamps';
import type { CabinLight } from './light/cabin';
import { numberCell, trainCell, type AtlasCell } from './stationAtlas';
import { TrimWriter, type V3 } from './stationMesh';
import { createSurfaceMaterial, LAMP_KINDS, lampU, type Look } from './surface';

/*
 * Another train, met at a passing loop (#177): two short cars of a railway of our own, standing or
 * running on the loop's track before the platform. It is drawn with the station's trim atlas and
 * program, as two meshes over one vertex buffer: its side towards us, with real openings for
 * windows, and what shows through them, the saloon's far side (its wall and windows, seats, straps
 * and rack), so that the platform is seen through both. Both are written bay by bay along the
 * train, and only the bays before our window are drawn.
 *
 * From the seat one sees its side from half a metre above its floor to its eaves: its floor,
 * underframe and wheels are under the sill and are not made.
 *
 * Positions: `x` from its front (0) to its tail along the line, as the world runs, `y` up from the
 * ground datum, laterals from the loop's centreline.
 */

const CAR_M = OTHER_TRAIN_CAR_M;
const COUPLING_M = OTHER_TRAIN_COUPLING_M;
const FOLDS = 5;
/** Heights over the floor, which is level with ours. */
const FLOOR = CARRIAGE_FLOOR_HEIGHT;
const Y = { foot: -0.2, sill: 0.88, bar: 1.655, head: 1.8, rail: 2.24, eaves: 2.34, shoulder: 2.52, crown: 2.62 } as const;
const HALF = OTHER_TRAIN_HALF_WIDTH_M;
/** The far wall's inner face. */
const FAR = HALF - 0.1;
const DOOR = { half: 0.68, head: 1.95, sill: 0.8 } as const;
/** Its nose: how far the middle of the front stands before its corners. */
const NOSE_M = 0.42;
/** How far our side's shading turns to the ground at the belt, and away from it by the eaves (the normal's rise). */
const SHADE_TURN = [-0.3, 0.04] as const;

/** Where its doors and windows are in a car, from its cab end (m): the middle of each, windows WINDOW_M apart. */
const DOORS = [2.98, 15.04] as const;
const WINDOWS = { first: 3.86, pitch: 2.06, count: 5, last: [15.92, 17.7] } as const;
/** The middle of each window and door along the train, from its front. */
const OPENINGS: readonly { readonly x: number; readonly door: boolean }[] = ([[0, 1], [OTHER_TRAIN_M, -1]] as const).flatMap(([at, to]) => [
  ...DOORS.map((m) => ({ x: at + to * m, door: true })),
  ...Array.from({ length: WINDOWS.count }, (_, i) => ({ x: at + to * (WINDOWS.first + WINDOWS.pitch * (i + 0.5)), door: false })),
  { x: at + (to * (WINDOWS.last[0] + WINDOWS.last[1])) / 2, door: false },
]);

interface Bay {
  /** Its reach along the train, and its quads. */
  readonly x0: number;
  readonly x1: number;
  /** An end of the train, which is seen across its whole width. */
  readonly end: boolean;
  from: number;
  to: number;
}

const flat = (cell: AtlasCell): AtlasCell => {
  const u = (cell.u0 + cell.u1) / 2;
  const v = (cell.v0 + cell.v1) / 2;
  return { u0: u, u1: u, v0: v, v1: v };
};
/** The foot of an upper sheet's cell: the edge by the windows, most in their light. */
const rim = (cell: AtlasCell): AtlasCell => ({ ...flat(cell), v0: cell.v0, v1: cell.v0 });
/** A cell that the train's own lamps light. */
const lit = (cell: AtlasCell): AtlasCell => ({ ...cell, u0: lampU(cell.u0, 0, 0.12), u1: lampU(cell.u1, 0, 0.12) });

/** An upright quad facing us, x0–x1 by y0–y1 (over the floor), at a lateral. */
function wall(w: TrimWriter, x0: number, x1: number, y0: number, y1: number, l: number, cell: AtlasCell, facing: 1 | -1 = 1): void {
  if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4) return;
  const { u0, u1, v0, v1 } = cell;
  const [a, b, z] = [FLOOR + y0, FLOOR + y1, -l];
  w.quad([[x0, a, z], [x1, a, z], [x1, b, z], [x0, b, z]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], [0, 0, facing]);
  if (l > -HALF + 0.06 || facing < 0) return;
  // Our side turns from the ground to the sky as it rises, as a bellied sheet does: its shade lifts with it.
  for (let i = (w.count - 1) * 4; i < w.count * 4; i++) {
    const n = SHADE_TURN[0] + (SHADE_TURN[1] - SHADE_TURN[0]) * Math.min(Math.max((w.position[i * 3 + 1]! - FLOOR - Y.sill) / (Y.eaves - Y.sill), 0), 1);
    w.normal[i * 3 + 1] = n;
    w.normal[i * 3 + 2] = Math.sqrt(1 - n * n);
  }
}

/** Four strips round an opening, `t` wide, outside it or (t < 0) inside. */
function ring(w: TrimWriter, x0: number, x1: number, y0: number, y1: number, t: number, l: number, cell: AtlasCell): void {
  const [a0, a1, b0, b1] = t > 0 ? [x0 - t, x1 + t, y0 - t, y1 + t] : [x0, x1, y0, y1];
  const s = Math.abs(t);
  wall(w, a0, a1, b0, b0 + s, l, cell);
  wall(w, a0, a1, b1 - s, b1, l, cell);
  wall(w, a0, a0 + s, b0 + s, b1 - s, l, cell);
  wall(w, a1 - s, a1, b0 + s, b1 - s, l, cell);
}

/** A window's opening in our side: its rubber, its frame, the wall's thickness in it, and the bar under its upper sash. */
function windowUnit(w: TrimWriter, x0: number, x1: number, y0: number, y1: number, bar: boolean): void {
  const rubber = flat(trainCell('rubber'));
  const frame = flat(trainCell('frame'));
  ring(w, x0, x1, y0, y1, 0.026, -HALF - 0.004, rubber);
  ring(w, x0, x1, y0, y1, -0.036, -HALF - 0.008, frame);
  // The opening's depth: its foot catches the light, its sides show as the train goes by.
  const [i0, i1, a, b] = [x0 + 0.036, x1 - 0.036, FLOOR + y0 + 0.036, FLOOR + y1 - 0.036];
  const [near, deep] = [HALF + 0.008, HALF - 0.09];
  const u = [frame.u0, frame.v0] as const;
  w.quad([[i0, a, near], [i1, a, near], [i1, a, deep], [i0, a, deep]], [u, u, u, u], [0, 1, 0], [0, 0.96, -0.28]);
  for (const [x, to] of [[i0, 1], [i1, -1]] as const) w.quad([[x, a, near], [x, a, deep], [x, b, deep], [x, b, near]], [u, u, u, u], [to, 0, 0]);
  if (bar) {
    wall(w, i0, i1, Y.bar, Y.bar + 0.045, -HALF + 0.02, frame);
    wall(w, i0, i1, Y.bar - 0.012, Y.bar, -HALF + 0.021, rubber);
  }
}

/** Our side's sheet from `x0` to `x1` with openings in it: ivory over green, the rail for the rain, the roof's shoulder, and a seam at each end; by night with the light of its windows round them (`glow`). */
function side(w: TrimWriter, x0: number, x1: number, openings: readonly (readonly [number, number])[], glow: boolean): void {
  const [ivory, green] = [trainCell('ivory'), trainCell('green')].map((c) => (glow ? lit(c) : c)) as [AtlasCell, AtlasCell];
  const near = rim(ivory);
  const belt = Y.sill - 0.09;
  wall(w, x0, x1, Y.foot, belt, -HALF, green);
  wall(w, x0, x1, belt, Y.sill, -HALF, near);
  let at = x0;
  for (const [a, b] of [...openings, [x1, x1] as const]) {
    wall(w, at, a, Y.sill, Y.head, -HALF, near);
    at = b;
  }
  roofline(w, x0, x1);
  wall(w, x0, x1, Y.head, Y.rail, -HALF, ivory);
  stripe(w, x0, x1);
  seam(w, x0, Y.foot, Y.rail);
}

/** The green again, as a line over the windows. */
function stripe(w: TrimWriter, x0: number, x1: number): void {
  wall(w, x0, x1, 2.05, 2.1, -HALF - 0.001, flat(trainCell('green')));
}

/** A joint between two sheets: a dark line with the light on its edge. */
function seam(w: TrimWriter, x: number, y0: number, y1: number): void {
  wall(w, x - 0.007, x + 0.007, y0, y1, -HALF - 0.002, flat(trainCell('rubber')));
}

/** The rail for the rain, its shade on the sheet, and the roof falling away over it. */
function roofline(w: TrimWriter, x0: number, x1: number): void {
  const roof = flat(trainCell('roof'));
  wall(w, x0, x1, Y.rail - 0.026, Y.rail + 0.01, -HALF - 0.003, flat(trainCell('rubber')));
  wall(w, x0, x1, Y.rail - 0.006, Y.rail + 0.035, -HALF - 0.03, flat(trainCell('rail')));
  wall(w, x0, x1, Y.rail + 0.035, Y.eaves, -HALF, flat(trainCell('ivory')));
  const u = [roof.u0, roof.v0] as const;
  const points = [[-HALF, Y.eaves], [-HALF + 0.3, Y.shoulder], [0, Y.crown]] as const;
  for (let i = 0; i < 2; i++) {
    const [[l0, y0], [l1, y1]] = [points[i]!, points[i + 1]!];
    w.quad([[x0, FLOOR + y0, -l0], [x1, FLOOR + y0, -l0], [x1, FLOOR + y1, -l1], [x0, FLOOR + y1, -l1]], [u, u, u, u], [0, 1, 0.5]);
  }
}

/** A double door: two leaves in the green, set in, each with its window; the lamp that says it is open; a tread. */
function doorway(w: TrimWriter, x: number): void {
  const { half, head, sill } = DOOR;
  const l = -HALF + 0.05;
  const [x0, x1] = [x - half, x + half];
  const rubber = flat(trainCell('rubber'));
  const frame = flat(trainCell('frame'));
  const door = lit(trainCell('door'));
  roofline(w, x0 - 0.2, x1 + 0.2);
  for (const [a, b] of [[x0 - 0.2, x0], [x1, x1 + 0.2]] as const) {
    wall(w, a, b, Y.foot, Y.sill - 0.09, -HALF, trainCell('green'));
    wall(w, a, b, Y.sill - 0.09, Y.rail, -HALF, trainCell('ivory'));
  }
  wall(w, x0, x1, head, Y.rail, -HALF, lit(trainCell('ivory')));
  stripe(w, x0 - 0.2, x1 + 0.2);
  seam(w, x0 - 0.2, Y.foot, Y.rail);
  // The opening's edge, rounded off by a strip of shade, and its depth.
  const u = [door.u0, door.v0] as const;
  for (const [at, to] of [[x0, 1], [x1, -1]] as const) {
    w.quad([[at, FLOOR + Y.foot, HALF], [at, FLOOR + Y.foot, -l], [at, FLOOR + head, -l], [at, FLOOR + head, HALF]], [u, u, u, u], [to, 0, 0]);
    wall(w, at - 0.014, at + 0.014, Y.foot, head, -HALF - 0.002, frame);
  }
  wall(w, x0, x1, head - 0.03, head + 0.012, -HALF - 0.002, rubber);
  for (const side of [-1, 1] as const) {
    const [a, b] = side < 0 ? [x0, x - 0.012] : [x + 0.012, x1];
    const [wa, wb] = side < 0 ? [a + 0.13, b - 0.1] : [a + 0.1, b - 0.13];
    const top = head - 0.17;
    wall(w, a, b, Y.foot, sill, l, door);
    wall(w, a, b, top, head, l, flat(door));
    wall(w, a, wa, sill, top, l, flat(door));
    wall(w, wb, b, sill, top, l, flat(door));
    ring(w, wa, wb, sill, top, 0.022, l - 0.004, rubber);
    // The pull, by the seam.
    const h = side < 0 ? b - 0.05 : a + 0.05;
    wall(w, h - 0.014, h + 0.014, 0.62, 0.76, l - 0.004, rubber);
  }
  wall(w, x - 0.012, x + 0.012, Y.foot, head, l - 0.002, rubber);
  const lamp = flat(trainCell('tailLamp'));
  w.box(x1 + 0.07, x1 + 0.13, FLOOR + 2.0, FLOOR + 2.09, -HALF - 0.03, -HALF, lamp, ['front', 'left', 'right', 'bottom']);
}

/** The saloon's far side between `x0` and `x1`: its wall round one window, the seat's back, the rack and a row of straps. */
function saloon(w: TrimWriter, x0: number, x1: number, window: readonly [number, number] | null, seats: boolean, straps: boolean): void {
  const inner = lit(trainCell('wall'));
  const flatInner = lit(flat(trainCell('wall')));
  const frame = lit(flat(trainCell('frame')));
  const top = 2.16;
  const [a, b] = window ?? [x1, x1];
  wall(w, x0, x1, 0.3, Y.sill, FAR, flatInner);
  wall(w, x0, x1, Y.head, top, FAR, inner);
  wall(w, x0, a, Y.sill, Y.head, FAR, flatInner);
  wall(w, b, x1, Y.sill, Y.head, FAR, flatInner);
  if (window) {
    ring(w, a, b, Y.sill, Y.head, 0.04, FAR - 0.01, frame);
    wall(w, a, b, Y.bar, Y.bar + 0.04, FAR + 0.02, frame);
  }
  if (seats) {
    const seat = lit(trainCell('seat'));
    w.box(x0, x1, FLOOR + 0.3, FLOOR + 0.84, FAR - 0.16, FAR, seat, ['front']);
    wall(w, x0, x1, 0.8, 0.845, FAR - 0.165, lit(flat(trainCell('seatEdge'))));
  }
  // The rack over the windows, on its brackets, and the straps' rail.
  const rack = lit(flat(trainCell('rack')));
  wall(w, x0, x1, 1.86, 1.885, FAR - 0.32, rack);
  wall(w, x0, x1, 1.93, 1.945, FAR - 0.3, rack);
  if (!straps) return;
  const strap = lit(flat(trainCell('strap')));
  const l = 0.52;
  wall(w, x0, x1, 1.92, 1.945, l, rack);
  const n = Math.round((x1 - x0) / 0.62);
  for (let i = 0; i < n; i++) {
    const x = x0 + ((i + 0.5) * (x1 - x0)) / n;
    wall(w, x - 0.014, x + 0.014, 1.755, 1.92, l, strap);
    const z = -l;
    const uv = [strap.u0, strap.v0] as const;
    const beam = (p: V3, q: V3, r: number): void => {
      const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
      const k = r / Math.hypot(dx, dy);
      const [nx, ny] = [-dy * k, dx * k];
      w.quad([[p[0] - nx, p[1] - ny, z], [q[0] - nx, q[1] - ny, z], [q[0] + nx, q[1] + ny, z], [p[0] + nx, p[1] + ny, z]], [uv, uv, uv, uv], [0, 0, 1]);
    };
    // Its handle, a triangle as ours are.
    const apex: V3 = [x, FLOOR + 1.765, z];
    const left: V3 = [x - 0.075, FLOOR + 1.62, z];
    const right: V3 = [x + 0.075, FLOOR + 1.62, z];
    beam(apex, left, 0.009);
    beam(right, apex, 0.009);
    beam(left, right, 0.011);
  }
}

/** A pole from the floor, and the seats' end by the doors. */
function pole(w: TrimWriter, x: number, l: number): void {
  wall(w, x - 0.016, x + 0.016, 0.3, 2.1, l, lit(flat(trainCell('rack'))));
}

/** The far doors, and what stands about them. */
function farDoors(w: TrimWriter, x: number): void {
  const { half, head, sill } = DOOR;
  const x0 = x - half - 0.2;
  const x1 = x + half + 0.2;
  const inner = lit(flat(trainCell('wall')));
  const rubber = lit(flat(trainCell('rubber')));
  wall(w, x0, x1, head, 2.16, FAR, lit(trainCell('wall')));
  for (const side of [-1, 1] as const) {
    const [a, b] = side < 0 ? [x0, x] : [x, x1];
    const [wa, wb] = side < 0 ? [x - half + 0.13, x - 0.11] : [x + 0.11, x + half - 0.13];
    wall(w, a, b, 0.3, sill, FAR, inner);
    wall(w, a, b, head - 0.17, head, FAR, inner);
    wall(w, a, wa, sill, head - 0.17, FAR, inner);
    wall(w, wb, b, sill, head - 0.17, FAR, inner);
    ring(w, wa, wb, sill, head - 0.17, 0.02, FAR - 0.004, rubber);
    pole(w, x + side * (half + 0.12), 0.72);
  }
  wall(w, x - 0.01, x + 0.01, 0.3, head, FAR - 0.004, rubber);
}

/** The plan of a nose from our side round to the far one: laterals, and how far each corner stands back of its tip. */
const PLAN: readonly (readonly [l: number, back: number])[] = [[-HALF, 0.42], [-1.31, 0.2], [-1.06, 0.07], [-0.5, 0.012], [0.5, 0.012], [1.06, 0.07], [1.31, 0.2]];

/** An end of the train (`at` its tip along it, `to` the way it faces): a rounded nose, green, ivory and glass, and its lamps. */
function nose(w: TrimWriter, at: number, to: 1 | -1, head: boolean): void {
  /** A point `out` proud of the nose, and the way it faces there. */
  const on = (l: number, out: number): { x: number; z: number; n: V3 } => {
    let i = PLAN.findIndex(([edge]) => edge >= l);
    i = Math.min(Math.max(i, 1), PLAN.length - 1);
    const [[l0, b0], [l1, b1]] = [PLAN[i - 1]!, PLAN[i]!];
    const t = (l - l0) / (l1 - l0);
    // Rounder than its planes: the middle faces ahead, the corner nearly along the side.
    const turn = Math.sign(l) * Math.min(Math.abs(l) / HALF, 1) ** 3 * 1.25;
    // Leaning a little to the ground, as it does over the lamps: else a low moon's glint stands right in our eyes.
    const n: V3 = [to * Math.cos(turn) * 0.97, -0.24, -Math.sin(turn) * 0.97];
    return { x: at - to * (b0 + (b1 - b0) * t) + n[0] * out, z: -l + n[2] * out, n };
  };
  const patch = (l0: number, l1: number, y0: number, y1: number, out: number, cell: AtlasCell): void => {
    const [a, b] = [on(l0, out), on(l1, out)];
    const { u0, u1, v0, v1 } = cell;
    const v = w.count * 4;
    w.quad([[a.x, FLOOR + y0, a.z], [b.x, FLOOR + y0, b.z], [b.x, FLOOR + y1, b.z], [a.x, FLOOR + y1, a.z]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], [to, 0, 0], a.n);
    // Shaded round, not in planes.
    for (let i = 0; i < 4; i++) if (Math.abs(w.position[(v + i) * 3 + 2]! + w.across - b.z) < 1e-6) w.normal.set(b.n, (v + i) * 3);
  };
  const rubber = flat(trainCell('rubber'));
  const pane = trainCell('glass');
  for (let i = 0; i + 1 < PLAN.length; i++) {
    const [l0, l1] = [PLAN[i]![0], PLAN[i + 1]![0]];
    patch(l0, l1, Y.foot, 0.94, 0, flat(trainCell('green')));
    patch(l0, l1, 0.94, 1.06, 0, flat(trainCell('ivory')));
    patch(l0, l1, 1.06, 1.94, 0, { ...pane, u0: lampU(pane.u0, 1, 0), u1: lampU(pane.u1, 1, 0) });
    patch(l0, l1, 1.94, Y.eaves, 0, flat(trainCell('ivory')));
    for (const y of [1.06, 1.94]) patch(l0, l1, y - 0.018, y + 0.018, 0.003, rubber);
    // The roof's end, up to its crown.
    const [a, b] = [on(l0, 0), on(l1, 0)];
    const c = flat(trainCell('roof'));
    const uv = [c.u0, c.v0] as const;
    const back = at - to * 0.9;
    w.quad([[a.x, FLOOR + Y.eaves, a.z], [b.x, FLOOR + Y.eaves, b.z], [back, FLOOR + Y.shoulder, b.z * 0.8], [back, FLOOR + Y.shoulder, a.z * 0.8]], [uv, uv, uv, uv], [to * 0.4, 1, 0]);
  }
  // The posts: at the corner, and in the middle, with the wipers' arms at the panes' feet.
  for (const l of [-1.31, 0]) patch(l - 0.03, l + 0.03, 1.06, 1.94, 0.004, l === 0 ? rubber : flat(trainCell('ivory')));
  patch(-0.62, -0.18, 1.1, 1.125, 0.006, rubber);
  patch(0.2, 0.64, 1.1, 1.125, 0.006, rubber);
  // Its lamps, two each side in one bezel: white ahead, red behind; and the lit sign over the glass, which names no place.
  for (const l of [-0.96, 0.96]) {
    patch(l - 0.2, l + 0.2, 0.6, 0.82, 0.012, flat(trainCell('rubber')));
    patch(l - 0.17, l + 0.17, 0.63, 0.79, 0.018, flat(trainCell('frame')));
    const inner = l - Math.sign(l) * 0.08;
    const outer = l + Math.sign(l) * 0.08;
    patch(inner - 0.065, inner + 0.065, 0.645, 0.775, 0.024, head ? lit(flat(trainCell('headlamp'))) : flat(trainCell('headlamp')));
    patch(outer - 0.05, outer + 0.05, 0.655, 0.765, 0.024, head ? flat(trainCell('tailLamp')) : lit(flat(trainCell('tailLamp'))));
  }
  patch(-0.46, 0.46, 1.98, 2.2, 0.008, rubber);
  patch(-0.42, 0.42, 2.01, 2.17, 0.014, lit(flat(trainCell('sign'))));
}

/** Its side; what is inside; and that without the straps, too small and too many to be seen running through. */
type Part = 'side' | 'inside' | 'bare';

/** One car's bays, from its cab end at `at`, running `to` along the train: calls `bay` with each one's reach and what draws it. */
function car(at: number, to: 1 | -1, bay: (x0: number, x1: number, draw: (w: TrimWriter, part: Part) => void) => void): void {
  const span = (a: number, b: number): [number, number] => (to > 0 ? [at + a, at + b] : [at - b, at - a]);
  // The cab: a small side window, and the wall behind the driver.
  const [c0, c1] = span(NOSE_M, 2.1);
  bay(...span(0, 2.1), (w, part) => {
    const open = span(0.62, 1.2);
    const crew = span(1.55, 1.93);
    const door = span(1.43, 2.05);
    if (part === 'side') {
      side(w, c0, c1, to > 0 ? [open, crew] : [crew, open], false);
      windowUnit(w, open[0], open[1], Y.sill, Y.head, false);
      windowUnit(w, crew[0], crew[1], Y.sill, Y.head, false);
      // The crew's door: its seam round it, and its handle.
      ring(w, door[0], door[1], Y.foot, 1.93, 0.012, -HALF - 0.003, flat(trainCell('rubber')));
      const h = at + to * 1.52;
      wall(w, h - 0.02, h + 0.02, 0.66, 0.7, -HALF - 0.012, flat(trainCell('frame')));
      nose(w, at, to > 0 ? -1 : 1, to > 0);
      return;
    }
    const cab = flat(trainCell('cab'));
    const far = span(0.5, 1.7);
    wall(w, c0, c1, 0.3, Y.sill, FAR, cab);
    wall(w, c0, c1, Y.head, 2.16, FAR, cab);
    wall(w, c0, far[0], Y.sill, Y.head, FAR, cab);
    wall(w, far[1], c1, Y.sill, Y.head, FAR, cab);
    const x = at + to * 2.05;
    const uv = [cab.u0, cab.v0] as const;
    w.quad([[x, FLOOR + 0.3, HALF - 0.09], [x, FLOOR + 0.3, -FAR], [x, FLOOR + 2.16, -FAR], [x, FLOOR + 2.16, HALF - 0.09]], [uv, uv, uv, uv], [-to, 0, 0]);
  });
  const windowBay = (a: number, b: number, inset: number): void => {
    const [x0, x1] = span(a, b);
    bay(x0, x1, (w, part) => {
      const open = [x0 + inset, x1 - inset] as const;
      if (part !== 'side') return saloon(w, x0, x1, open, true, part === 'inside');
      side(w, x0, x1, [open], true);
      windowUnit(w, open[0], open[1], Y.sill, Y.head, true);
    });
  };
  const doorBay = (x: number): void => {
    const [x0, x1] = span(x - DOOR.half - 0.2, x + DOOR.half + 0.2);
    bay(x0, x1, (w, part) => (part === 'side' ? doorway(w, (x0 + x1) / 2) : farDoors(w, (x0 + x1) / 2)));
  };
  const { first, pitch, count, last } = WINDOWS;
  doorBay(DOORS[0]);
  for (let i = 0; i < count; i++) windowBay(first + pitch * i, first + pitch * (i + 1), 0.17);
  doorBay(DOORS[1]);
  windowBay(...last, 0.17);
  // The end by the coupling: a blank sheet, its corner, and the wall across the car.
  bay(...span(17.7, CAR_M), (w, part) => {
    const [x0, x1] = span(17.7, CAR_M);
    if (part !== 'side') return saloon(w, x0, x1, null, false, part === 'inside');
    side(w, x0, x1, [], false);
    const m = (x0 + x1) / 2;
    for (let i = 0; i < 6; i++) {
      wall(w, m - 0.2, m + 0.2, 1.2 + i * 0.075, 1.23 + i * 0.075, -HALF - 0.003, flat(trainCell('rubber')));
      wall(w, m - 0.2, m + 0.2, 1.23 + i * 0.075, 1.24 + i * 0.075, -HALF - 0.004, flat(trainCell('rail')));
    }
    // The car's number, painted to be read in the window's mirror image.
    const number = numberCell(at === 0 ? 0 : 1);
    wall(w, m - 0.2, m + 0.2, 0.97, 1.09, -HALF - 0.004, { ...number, u0: number.u1, u1: number.u0 });
    const x = at + to * CAR_M;
    const c = flat(trainCell('ivory'));
    const uv = [c.u0, c.v0] as const;
    w.quad([[x, FLOOR + Y.foot, HALF], [x, FLOOR + Y.foot, -HALF], [x, FLOOR + Y.eaves, -HALF], [x, FLOOR + Y.eaves, HALF]], [uv, uv, uv, uv], [to, 0, 0]);
  });
}

/** The whole train, written once: its side's bays, then what is inside, then what casts its shadow. */
export function writeOtherTrain(w: TrimWriter): { side: Bay[]; inside: Bay[]; bare: Bay[]; casting: { from: number; to: number } } {
  w.count = 0;
  w.across = LOOP_TRACK_SPACING_M;
  const write = (part: Part): Bay[] => {
    const bays: Bay[] = [];
    const add = (x0: number, x1: number, draw: (w: TrimWriter, part: Part) => void): void => {
      const from = w.count;
      draw(w, part);
      bays.push({ x0, x1, end: x0 <= 0 || x1 >= OTHER_TRAIN_M, from, to: w.count });
    };
    car(0, 1, add);
    // The bellows between the cars.
    add(CAR_M, CAR_M + COUPLING_M, (_, p) => {
      if (p !== 'side') return;
      // Its folds, each a face to either side, and the dark over them.
      const cloth = flat(trainCell('bellows'));
      const uv = [cloth.u0, cloth.v0] as const;
      const [y0, y1] = [FLOOR + Y.foot, FLOOR + 2.27];
      const fold = COUPLING_M / FOLDS;
      for (let i = 0; i < 2 * FOLDS; i++) {
        const x = CAR_M + (i * fold) / 2;
        const [a, b] = i % 2 ? [0.98, 0.88] : [0.88, 0.98];
        w.quad([[x, y0, a], [x + fold / 2, y0, b], [x + fold / 2, y1, b], [x, y1, a]], [uv, uv, uv, uv], [0, 0, 1], [i % 2 ? 0.85 : -0.85, 0.1, 0.5]);
      }
      wall(w, CAR_M, CAR_M + COUPLING_M, 2.25, 2.29, -1, flat(trainCell('rubber')));
    });
    const second = bays.length;
    car(OTHER_TRAIN_M, -1, add);
    // The second car is written from its cab, at the tail: put its bays in the order they stand in.
    const back = bays.splice(second);
    return [...bays, ...back.reverse()];
  };
  const side = write('side');
  const inside = write('inside');
  const bare = write('bare');
  const from = w.count;
  // Both walls with their windows open, each facing both ways, and the roof: the maps draw the faces turned from the sun.
  const dark = flat(trainCell('cab'));
  for (const start of [0, CAR_M + COUPLING_M]) {
    // Clear of the noses and the ends by the coupling, which would else lie in the edge of their own shadow.
    const [x0, x1] = [start + (start === 0 ? NOSE_M + 0.1 : 0.15), start + CAR_M - (start === 0 ? 0.15 : NOSE_M + 0.1)];
    const openings = OPENINGS.filter((o) => o.x > x0 && o.x < x1).map(({ x, door }) => [x - (door ? 0.68 : 0.86), x + (door ? 0.68 : 0.86)] as const);
    for (const l of [-HALF + 0.03, HALF - 0.03]) {
      for (const facing of [1, -1] as const) {
        wall(w, x0, x1, -0.7, Y.sill, l, dark, facing);
        wall(w, x0, x1, Y.head, Y.shoulder, l, dark, facing);
        let at = x0;
        for (const [a, b] of [...openings, [x1, x1] as const]) {
          wall(w, at, a, Y.sill, Y.head, l, dark, facing);
          at = b;
        }
      }
    }
    const uv = [dark.u0, dark.v0] as const;
    for (const up of [1, -1]) w.quad([[x0, FLOOR + Y.shoulder, HALF], [x1, FLOOR + Y.shoulder, HALF], [x1, FLOOR + Y.shoulder, -HALF], [x0, FLOOR + Y.shoulder, -HALF]], [uv, uv, uv, uv], [0, up, 0]);
  }
  return { side, inside, bare, casting: { from, to: w.count } };
}

const MAX_QUADS = 3200;
/** Its panes' glare: how opaque its slanting bands lie. */
const GLARE = 0.1;
/** The share of the sun its walls keep from our window. */
const SUN_KEPT_OFF = 0.8;
/** The low sun's light thrown back at its shaded side, off our own train and the ground between, as pale as its ivory: a share of the sun's. */
const THROWN_BACK = 0.6;
/** Our own train's shadow is off what is before our window while the other's ends are within the first (m), and as ever from the second on. */
const OUR_SHADOW_M = [14, 28] as const;

/*
 * Its light by night (render/lampGlow.ts): on the platform beyond it through its far windows, and round the lamps at
 * its ends. Round each window on its own side the light is in its paints' alpha too (render/stationAtlas.ts).
 */
const GLOW_ON = 0.12;
const ON_PLATFORM = LOOP_TRACK_SPACING_M + PLATFORM_EDGE_LATERAL_M;
const LIGHTS: readonly { readonly x: number; readonly half: number; readonly on: 'sheet' | 'air'; readonly glow: Omit<Glow, 'x'> }[] = [
  // Warm round each window, over the light in its paints' alpha (render/stationAtlas.ts).
  ...OPENINGS.map(({ x, door }) => ({ x, half: 1.5, on: 'sheet' as const, glow: { shape: GLOW.wall, light: 'train' as const, moment: GLOW_ON, y: FLOOR + (door ? 1.35 : 1.32), z: -LOOP_TRACK_SPACING_M + HALF + 0.05, w: door ? 1.1 : 1.6, h: 1.05, strength: door ? 0.1 : 0.17, clip: null } })),
  ...OPENINGS.map(({ x, door }) => ({ x, half: 1.5, on: 'sheet' as const, glow: { shape: GLOW.pool, light: 'train' as const, moment: GLOW_ON, y: PLATFORM_HEIGHT_M + 0.05, z: -ON_PLATFORM - 1.3, w: door ? 1 : 1.4, h: 1.7, strength: 0.42, clip: null } })),
  // Ahead of it, its headlamps on the platform's edge as it runs in.
  { x: -3.2, half: 3.6, on: 'sheet', glow: { shape: GLOW.pool, light: 'train', moment: GLOW_ON, y: PLATFORM_HEIGHT_M + 0.05, z: -ON_PLATFORM - 0.7, w: 3.6, h: 1.7, strength: 0.32, clip: null } },
  ...[-0.88, 0.88].map((l) => ({ x: 0.05, half: 1.2, on: 'air' as const, glow: { shape: GLOW.halo, light: 'train' as const, moment: GLOW_ON, y: FLOOR + 0.71, z: -LOOP_TRACK_SPACING_M - l, w: 1.05, h: 1.05, strength: 0.9, clip: null } })),
  ...[-1.04, 1.04].map((l) => ({ x: OTHER_TRAIN_M - 0.05, half: 0.6, on: 'air' as const, glow: { shape: GLOW.halo, light: 'signal' as const, moment: GLOW_ON, y: FLOOR + 0.71, z: -LOOP_TRACK_SPACING_M - l, w: 0.6, h: 0.6, strength: 0.4, clip: null } })),
];
const MOST_LIGHTS = 32;
/** How far to either side of our window's middle its side and the platform's edge are seen (m). */
const LIGHTS_SEEN_M = 7;
/** How brightly its windows light our seats and frame, to the sun's 1. */
const LIGHT_IN_OUR_CAR = 0.42;
/** How far down our own shadow's body is out of the sun's way (m). */
const OUR_HEIGHT_M = 5;

/** Bands of light slanting over each saloon window, as a painter shows glass. */
function glareGeometry(): BufferGeometry {
  const at: number[] = [];
  for (const [start, to] of [[0, 1], [OTHER_TRAIN_M, -1]] as const) {
    for (let i = 0; i < WINDOWS.count; i++) {
      const m = start + to * (WINDOWS.first + WINDOWS.pitch * (i + 0.5));
      // Each pane's own way of catching it.
      const shift = 0.22 * Math.sin(i * 2.4 + start);
      for (const [x, wide] of [[-0.18, 0.3], [0.12, 0.07]] as const) {
        const [y0, y1] = [FLOOR + Y.sill + 0.04, FLOOR + Y.head - 0.04];
        const [a, b] = [m + x + shift - 0.22, m + x + shift + 0.22];
        const z = -LOOP_TRACK_SPACING_M + HALF - 0.05;
        const p = [[a, y0, z], [a + wide, y0, z], [b + wide, y1, z], [b, y1, z]] as const;
        for (const k of [0, 1, 2, 0, 2, 3]) at.push(...p[k]!);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3));
  // Unread, but our own glass has them: three keys a program by what its geometry holds.
  g.setAttribute('normal', new BufferAttribute(new Float32Array(at.length), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array((at.length / 3) * 2), 2));
  return g;
}

/** What of the ride's carriage the other train changes: its light, and its own shadow's body. */
export interface CarriageBeside {
  readonly passing: CabinLight['passing'];
  /** The body our own shadow is cast by (render/Carriage.ts, createTrainShadowBody). */
  readonly shadow: Object3D;
}

/** Its lights, those in view written afresh each frame as it moves. */
class TrainLights {
  readonly mesh: InstancedMesh;
  private readonly rows: { readonly x: number; readonly half: number; readonly row: Float32Array }[] = [];

  constructor(name: string, on: 'sheet' | 'air', square: BufferGeometry, readonly material: ShaderMaterial, order: number) {
    for (const light of LIGHTS) {
      if (light.on !== on) continue;
      const row = new Float32Array(16);
      writeGlow(row, 0, { ...light.glow, x: light.x });
      this.rows.push({ x: light.x, half: light.half, row });
    }
    const mesh = (this.mesh = new InstancedMesh(square, material, MOST_LIGHTS));
    mesh.name = name;
    mesh.count = 0;
    mesh.renderOrder = order;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    // Its instances hold no placement (lampGlow.ts): the train's own bounds.
    mesh.boundingSphere = new Sphere(new Vector3(OTHER_TRAIN_M / 2, 2, -LOOP_TRACK_SPACING_M), OTHER_TRAIN_M / 2 + 8);
  }

  /** Keep those within `reach` (m) of the window, the train's front `offset` ahead of it. */
  update(look: Look, offset: number, reach: number): void {
    const { mesh, material, rows } = this;
    mesh.visible = lampsLit(look);
    if (!mesh.visible) return;
    capGlow(look, material);
    const out = mesh.instanceMatrix.array as Float32Array;
    let n = 0;
    for (let i = 0; i < rows.length && n < MOST_LIGHTS; i++) {
      const { x, half, row } = rows[i]!;
      if (Math.abs(x + offset) - half < reach) out.set(row, n++ * 16);
    }
    mesh.count = n;
    mesh.visible = n > 0;
    mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.dispose();
    this.material.dispose();
  }
}

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

export class OtherTrain {
  readonly object = new Group();
  /** Where its front is on the line (m), or null while there is none (world/meetings.ts). */
  front: number | null = null;
  /** Whether it runs through: then it goes without the straps, which no eye would catch. Set before it comes into view. */
  runs = false;
  private readonly geometry = new BufferGeometry();
  private readonly meshes: InstancedMesh[];
  private readonly lights: readonly TrainLights[];
  private readonly square = createGlowSquare();
  private offset = 0;
  private readonly look: Look;
  /** The hour's ambient light, and what of a low sun is thrown back at its shaded side. */
  private readonly ambient = new Color();
  private readonly thrownBack = new Color(OTHER_TRAIN.ivory);
  /** The light lying on its panes, which its colour follows by the hour. */
  private readonly glare: Mesh<BufferGeometry, ShaderMaterial>;

  constructor({ look, textures }: LayerContext) {
    this.look = look;
    const w = new TrimWriter(MAX_QUADS);
    const parts = writeOtherTrain(w);
    if (w.dropped > 0) throw new Error(`the other train is ${w.dropped} quads too many`);
    const { geometry } = this;
    geometry.setAttribute('position', new BufferAttribute(w.position.slice(0, w.count * 12), 3));
    geometry.setAttribute('normal', new BufferAttribute(w.normal.slice(0, w.count * 12), 3));
    geometry.setAttribute('uv', new BufferAttribute(w.uv.slice(0, w.count * 8), 2));
    const index = new Uint16Array(w.count * 6);
    for (let q = 0; q < w.count; q++) for (let i = 0; i < 6; i++) index[q * 6 + i] = q * 4 + [0, 1, 2, 0, 2, 3][i]!;
    geometry.setIndex(new BufferAttribute(index, 1));
    geometry.boundingSphere = new Sphere(new Vector3(OTHER_TRAIN_M / 2, TRACK_BED_HEIGHT + 2, -LOOP_TRACK_SPACING_M), OTHER_TRAIN_M / 2 + 3);
    const lamps = { kinds: [new Vector4(0, 0, 0, 1.4), ...Array.from({ length: LAMP_KINDS - 1 }, () => new Vector4())], wash: 0.13 };
    const material = createSurfaceMaterial(look, 'stationTrim', { map: textures.station, ink: 'solid', lamps });
    material.uniforms.uAmbient = { value: this.ambient };
    const mesh = (name: string, reach: number, bays: () => readonly Bay[]): InstancedMesh => {
      const m = new InstancedMesh(geometry, material, 1);
      m.setMatrixAt(0, new Matrix4());
      m.name = name;
      m.receiveShadow = true;
      m.onBeforeRender = (_renderer, _scene, camera) => this.drawBays(camera as PerspectiveCamera, bays(), reach);
      this.object.add(m);
      return m;
    };
    const side = mesh('other-train', LOOP_TRACK_SPACING_M - HALF + CAMERA_ACROSS_AISLE, () => parts.side);
    side.castShadow = true;
    side.onBeforeShadow = () => geometry.setDrawRange(parts.casting.from * 6, (parts.casting.to - parts.casting.from) * 6);
    const inside = mesh('other-train-inside', LOOP_TRACK_SPACING_M + FAR + CAMERA_ACROSS_AISLE, () => (this.runs ? parts.bare : parts.inside));
    // Before all that stands behind it, which it hides for the most part: drawn first, it costs less than it saves.
    side.renderOrder = -0.03;
    inside.renderOrder = -0.02;
    this.meshes = [side, inside];
    this.glare = new Mesh(glareGeometry(), createGlassMaterial(OTHER_TRAIN.glare, GLARE));
    this.glare.name = 'other-train-glare';
    this.object.add(this.glare);
    const pool = createGlowMaterial(look, 0, POOL_BLENDING, true);
    pool.polygonOffset = true;
    pool.polygonOffsetFactor = -1;
    pool.polygonOffsetUnits = -4;
    this.lights = [new TrainLights('other-train-pools', 'sheet', this.square, pool, -0.6), new TrainLights('other-train-halos', 'air', this.square, createGlowMaterial(look, 0, HALO_BLENDING), -0.5)];
    for (const { mesh: light } of this.lights) this.object.add(light);
    this.object.visible = false;
  }

  /** Draw the run of bays seen through our window at a depth (m). */
  private drawBays(camera: PerspectiveCamera, bays: readonly Bay[], depth: number): void {
    const slope = Math.min(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect, 2);
    let from = Infinity;
    let to = 0;
    for (let i = 0; i < bays.length; i++) {
      const b = bays[i]!;
      const half = (b.end ? LOOP_TRACK_SPACING_M + HALF + CAMERA_ACROSS_AISLE : depth) * slope + 0.1;
      if (b.x1 + this.offset < -half || b.x0 + this.offset > half) continue;
      from = Math.min(from, b.from);
      to = Math.max(to, b.to);
    }
    this.geometry.setDrawRange(from === Infinity ? 0 : from * 6, from === Infinity ? 0 : (to - from) * 6);
  }

  /** Follow its {@link front} and the hour, the ride being at `distance`. Allocates nothing. */
  update(distance: number): void {
    this.object.visible = this.front !== null;
    if (this.front === null) return;
    const { uSunDir, uSunColor, uAmbient, uPaneSky } = this.look.uniforms;
    (this.glare.material.uniforms.uColor!.value as Color).set(OTHER_TRAIN.glare).multiply(uPaneSky.value);
    const back = THROWN_BACK * smoothstep(0, 0.35, -uSunDir.value.z);
    const sun = uSunColor.value;
    const sky = uAmbient.value;
    const by = this.thrownBack;
    this.ambient.setRGB(sky.r + sun.r * by.r * back, sky.g + sun.g * by.g * back, sky.b + sun.b * by.b * back);
    this.offset = this.front - distance;
    this.object.position.x = this.offset;
    for (let i = 0; i < this.lights.length; i++) this.lights[i]!.update(this.look, this.offset, LIGHTS_SEEN_M);
  }

  /**
   * What it does to our own carriage: it keeps the sun off it and by night lights it, from its front to its tail as it
   * runs; and our own shadow is taken off what is before our window while it is there. That last is a painter's choice,
   * not the sun's: by day the sun stands behind us, and our shadow would grey the whole of its side. The body that
   * casts it sinks away while the other train is still out of sight, so that nothing jumps. Call before the carriage
   * is updated. Allocates nothing.
   */
  beside(distance: number, { passing, shadow }: CarriageBeside): void {
    const here = this.front !== null;
    const offset = (this.front ?? 0) - distance;
    passing.keeps = here ? SUN_KEPT_OFF : 0;
    const { uLampsOn, uLampPool } = this.look.uniforms;
    passing.lamps = here ? LIGHT_IN_OUR_CAR * uLampPool.value * smoothstep(GLOW_ON, 0.3, uLampsOn.value) : 0;
    // The line runs towards frame left (TRAVEL_SCREEN_X).
    const front = TRAVEL_SCREEN_X * offset;
    const tail = TRAVEL_SCREEN_X * (offset + OTHER_TRAIN_M);
    passing.from = Math.min(front, tail);
    passing.to = Math.max(front, tail);
    passing.z = HALF - LOOP_TRACK_SPACING_M;
    const gap = here ? Math.max(offset, -(offset + OTHER_TRAIN_M), 0) : Infinity;
    const sunk = 1 - smoothstep(OUR_SHADOW_M[0], OUR_SHADOW_M[1], gap);
    shadow.visible = sunk < 1;
    shadow.position.y = -CAMERA_EYE_ABOVE_FLOOR - OUR_HEIGHT_M * sunk;
  }

  dispose(): void {
    this.geometry.dispose();
    this.square.dispose();
    this.glare.geometry.dispose();
    this.glare.material.dispose();
    for (const m of this.meshes) m.dispose();
    for (const l of this.lights) l.dispose();
  }
}
