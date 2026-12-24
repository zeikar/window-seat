import {
  PLATFORM_BACK_LATERAL_M,
  PLATFORM_HEIGHT_M,
  STATION_BACKS,
  STATION_BENCH_LENGTH_M,
  STATION_BENCH_SEAT_M,
  STATION_EXIT_OFFSET_M,
  STATION_HOUSE,
  STATION_RAILING_RAIL_HEIGHTS,
  WAGON,
} from '../config';
import { createRandom, hash } from '../sim/random';
import type { FramePaint, StationLook } from '../world/stationLooks';
import type { StationCarProp, StationProp } from '../world/stations';
import { BRICK_CELL_M, bandCell, brickCell, flatCell, paintCell, STATION_TILE_M, swatchCell, type AtlasCell, type PaintCell, type Swatch } from './stationAtlas';
import { FACE_GAP_M, HUNG, leaf, litCell, SIDES, STANDING, type Face, type TrimWriter, type V3 } from './stationMesh';
import { vehicleQuads } from './vehicleMesh';

/*
 * What the station makes stand on their platforms in place of the roof and the waiting hut (#195;
 * world/stationLooks.ts), as quads over the same atlas in the same mesh (render/stationMesh.ts): a station
 * house, an old goods wagon and a concrete shelter; the pickets, the hedge and the flower bed along the back;
 * benches, a cat; and what stands on the forecourt. Each comes in up to three parts, as every prop does: what
 * an outline goes round, what else casts a shadow, and the rest. Laterals are from the platform's own track.
 */

const swatch = swatchCell;
const BRICK = brickCell();
const flat = (name: PaintCell): AtlasCell => flatCell(paintCell(name));
const mid = (p: StationProp): number => (p.x0 + p.x1) / 2;
/** A prop's place `offset` from the stop, as its station is laid out. */
const at = (p: StationProp, offset: number): number => p.stopX + p.style.side * offset;
/** A stretch between two offsets, the smaller first. */
const span = (p: StationProp, a: number, b: number): [number, number] => (p.style.side > 0 ? [at(p, a), at(p, b)] : [at(p, b), at(p, a)]);

/** The paints of a station's frames by its look: posts, railings, and beams and boards. */
export const FRAMES: Readonly<Record<FramePaint, { readonly post: AtlasCell; readonly rail: AtlasCell; readonly beam: AtlasCell }>> = {
  cream: { post: paintCell('pillar'), rail: paintCell('railing'), beam: paintCell('rafter') },
  green: { post: paintCell('noticeFrame'), rail: paintCell('noticeFrame'), beam: paintCell('noticeFrame') },
  blue: { post: paintCell('bin'), rail: paintCell('bin'), beam: paintCell('bin') },
  brown: { post: swatch('timber'), rail: swatch('timber'), beam: swatch('timber') },
};

/** A quad facing the track, at lateral `l`. */
function front(w: TrimWriter, x0: number, x1: number, y0: number, y1: number, l: number, cell: AtlasCell): void {
  const { u0, u1, v0, v1 } = cell;
  w.quad([[x0, y0, -l], [x1, y0, -l], [x1, y1, -l], [x0, y1, -l]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], [0, 0, 1]);
}

/** A quad across the line at `x`, facing along it. */
function across(w: TrimWriter, x: number, facing: number, l0: number, l1: number, y0: number, y1: number, cell: AtlasCell): void {
  const { u0, u1, v0, v1 } = cell;
  w.quad([[x, y0, -l0], [x, y0, -l1], [x, y1, -l1], [x, y1, -l0]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], [facing, 0, 0]);
}

/** A level quad, seen from above. */
function level(w: TrimWriter, x0: number, x1: number, l0: number, l1: number, y: number, cell: AtlasCell, facing = 1): void {
  const { u0: u, v0: v } = flatCell(cell);
  w.quad([[x0, y, -l0], [x1, y, -l0], [x1, y, -l1], [x0, y, -l1]], [[u, v], [u, v], [u, v], [u, v]], [0, facing, 0]);
}

/** Flat corners of one paint, wound to face along `facing`. */
function sheet(w: TrimWriter, corners: readonly [V3, V3, V3, V3], cell: AtlasCell, facing: V3, normal?: V3): void {
  const { u0: u, v0: v } = flatCell(cell);
  w.quad(corners, [[u, v], [u, v], [u, v], [u, v]], facing, normal);
}

/** A disc facing the track, of eight sides or six. */
function disc(w: TrimWriter, x: number, y: number, l: number, r: number, cell: AtlasCell, normal?: V3, sides: 6 | 8 = 8): void {
  const ring = (k: number): V3 => [x + r * Math.sin(((k + 0.5) * 2 * Math.PI) / sides), y + r * Math.cos(((k + 0.5) * 2 * Math.PI) / sides), -l];
  for (let k = 0; k < sides - 2; k += 2) sheet(w, [ring(0), ring(k + 1), ring(k + 2), ring(k + 3)], cell, [0, 0, 1], normal);
}

/** A rounded thing: a ball drawn out along its axes, its lower part left off at `from` (−1 its foot, 0 its middle). */
function blob(w: TrimWriter, c: V3, r: V3, around: number, rows: number, from: number, cell: AtlasCell): void {
  const point = (i: number, j: number): V3 => {
    const a = (i / around) * 2 * Math.PI;
    const s = from + (1 - from) * (j / rows);
    const wide = Math.sqrt(Math.max(1 - s * s, 0));
    return [c[0] + r[0] * wide * Math.cos(a), c[1] + r[1] * s, c[2] + r[2] * wide * Math.sin(a)];
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < around; i++) {
      const [p, q, s, t] = [point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)];
      const m: V3 = [(p[0] + s[0] + q[0] + t[0]) / 4 - c[0], (p[1] + s[1] + q[1] + t[1]) / 4 - c[1], (p[2] + s[2] + q[2] + t[2]) / 4 - c[2]];
      sheet(w, [p, q, s, t], cell, m);
    }
  }
}

/** Boards along a wall facing the track, each with its own grain, `rows` of them from `y0` up to `y1`. */
function boarding(w: TrimWriter, x0: number, x1: number, y0: number, y1: number, l: number, rows: number): void {
  const wood = bandCell('wood');
  for (let k = 0; k < rows; k++) {
    const u0 = (k * 0.37 + Math.abs(x0) * 0.21) % 1;
    front(w, x0, x1, y0 + ((y1 - y0) * k) / rows, y0 + ((y1 - y0) * (k + 1)) / rows, l, { ...wood, u0, u1: u0 + (x1 - x0) / STATION_TILE_M });
  }
}

/** Glass on a wall, `out` proud of it: a lamp's kind of the atlas's, so that the room behind it is lit in the evening. */
function glazing(w: TrimWriter, x0: number, x1: number, y0: number, y1: number, l: number, moment: number): void {
  front(w, x0, x1, y0, y1, l - FACE_GAP_M, litCell(swatch('glass'), 'room', moment));
}

// The station house.

/** The stretches of its front wall that are wall, and those that open, as offsets from the stop. */
function houseWall(): { solid: [number, number][]; passage: [number, number]; ends: [number, number] } {
  const { from, to, passageM, windows } = STATION_HOUSE;
  const passage: [number, number] = [STATION_EXIT_OFFSET_M - passageM / 2, STATION_EXIT_OFFSET_M + passageM / 2];
  const ends: [number, number] = [from + 0.35, to - 0.35];
  const open = [...windows.map(([a, b]): [number, number] => [a, b]), passage].sort((a, b) => a[0] - b[0]);
  const solid: [number, number][] = [];
  let s = ends[0];
  for (const [a, b] of open) {
    solid.push([s, a]);
    s = b;
  }
  solid.push([s, ends[1]]);
  return { solid, passage, ends };
}

/** The height of its roof at a lateral, over the platform: up from the eaves, and down behind the ridge. */
const houseRoof = (l: number): number => {
  const { eavesAtM, eavesM, ridgeAtM, ridgeM } = STATION_HOUSE;
  return ridgeM - ((ridgeM - 0.06 - eavesM) * Math.abs(l - ridgeAtM)) / (ridgeAtM - eavesAtM);
};

/** Its timber: posts, the beam over them, the frames of its windows, the roof and what holds its eaves. */
export function houseFrame(w: TrimWriter, p: StationProp): void {
  const floor = PLATFORM_HEIGHT_M;
  const { frontM, eavesAtM, eavesM, ridgeAtM, ridgeM, boardingM, windows } = STATION_HOUSE;
  const { solid, ends } = houseWall();
  const timber = swatch('timber');
  const top = eavesM - 0.06;
  for (const o of [...solid.flat(), (ends[1] + 7) / 2]) {
    const x = at(p, o);
    w.box(x - 0.055, x + 0.055, floor, floor + top, frontM - 0.05, frontM + 0.02, timber, SIDES);
  }
  const [a, b] = span(p, ...ends);
  w.box(a - 0.05, b + 0.05, floor + top - 0.16, floor + top, frontM - 0.07, frontM + 0.02, timber, HUNG);
  for (const [s, e] of solid) {
    const [x0, x1] = span(p, s, e);
    if (x1 - x0 > 0.2) w.box(x0, x1, floor + boardingM - 0.03, floor + boardingM + 0.04, frontM - 0.035, frontM, timber, ['front', 'top']);
  }
  for (const [s, e, sill, head] of windows) {
    const [x0, x1] = span(p, s, e);
    w.box(x0, x1, floor + head, floor + head + 0.09, frontM - 0.04, frontM, timber, ['front', 'bottom']);
    if (sill > 0.5) w.box(x0 - 0.04, x1 + 0.04, floor + sill - 0.06, floor + sill, frontM - 0.07, frontM, timber, STANDING);
  }
  // Brackets out to the eaves' board, and the rafters' ends between them.
  const [r0, r1] = [p.x0, p.x1];
  const run = frontM - eavesAtM;
  for (const o of [solid[0]![0], solid[1]![1], solid[2]![1], solid[3]![1]]) {
    const x = at(p, o);
    w.beam([x, floor + top - 0.3, -(frontM - 0.26)], [0.035, 0, 0], [0, 0.035, -0.035], [0, 0.24, 0.24], timber, HUNG);
    w.box(x - 0.045, x + 0.045, floor + top - 0.02, floor + top + 0.07, eavesAtM + 0.12, frontM, timber, HUNG);
  }
  const lift = (houseRoof(frontM) - houseRoof(eavesAtM)) / 2;
  const n = Math.round((r1 - r0) / 0.6);
  for (let i = 0; i <= n; i++) {
    const x = r0 + 0.06 + ((r1 - r0 - 0.12) * i) / n;
    w.beam([x, floor + eavesM + lift - 0.05, -(eavesAtM + frontM) / 2], [0.03, 0, 0], [0, 0.04, 0], [0, -lift, run / 2 - 0.02], timber, HUNG);
  }
  // The roof: its front slope and the one behind, its eaves and its ridge.
  const roof = swatch(p.style.roofing === 'tiles' ? 'tile' : 'tinRed');
  const cap = swatch(p.style.roofing === 'tiles' ? 'tileDark' : 'tinRed');
  const back = p.lateral1;
  sheet(w, [[r0, floor + houseRoof(eavesAtM), -eavesAtM], [r1, floor + houseRoof(eavesAtM), -eavesAtM], [r1, floor + ridgeM, -ridgeAtM], [r0, floor + ridgeM, -ridgeAtM]], roof, [0, 1, 0.5]);
  sheet(w, [[r0, floor + houseRoof(back), -back], [r1, floor + houseRoof(back), -back], [r1, floor + ridgeM, -ridgeAtM], [r0, floor + ridgeM, -ridgeAtM]], roof, [0, 1, -0.5]);
  w.box(r0, r1, floor + eavesM - 0.03, floor + houseRoof(eavesAtM), eavesAtM - 0.03, eavesAtM + 0.02, cap, [...SIDES, 'bottom']);
  w.box(r0 - 0.03, r1 + 0.03, floor + ridgeM - 0.02, floor + ridgeM + 0.11, ridgeAtM - 0.11, ridgeAtM + 0.11, cap, STANDING);
}

/** Its walls: boards below and plaster above, its ends and gables, the passage through it, and the ground under it. */
export function houseWalls(w: TrimWriter, p: StationProp): void {
  const floor = PLATFORM_HEIGHT_M;
  const { frontM, backM, eavesM, ridgeAtM, ridgeM, boardingM, windows } = STATION_HOUSE;
  const { solid, passage, ends } = houseWall();
  const plaster = swatch('plaster');
  // The front goes on up behind the eaves to the roof, out of sight but for the light between the rafters.
  const top = floor + eavesM;
  const under = floor + houseRoof(frontM) - 0.05;
  for (const [s, e] of solid) {
    const [x0, x1] = span(p, s, e);
    boarding(w, x0, x1, floor, floor + boardingM, frontM, 4);
    front(w, x0, x1, floor + boardingM, under, frontM, plaster);
  }
  for (const [s, e, sill, head] of windows) {
    const [x0, x1] = span(p, s, e);
    if (sill > 0.5) boarding(w, x0, x1, floor, floor + sill, frontM, 4);
    // A door's stone sill, down to the platform.
    else front(w, x0, x1, floor, floor + sill, frontM, swatch('stone'));
    front(w, x0, x1, floor + head, under, frontM, plaster);
  }
  // Its ends, and the walls of the passage, which face into it; daylight at its far end.
  const wood = bandCell('wood');
  const [a, b] = span(p, ...ends);
  for (const [x, facing] of [[a, -1], [b, 1]] as const) {
    across(w, x, facing, frontM, backM - 0.3, floor, floor + boardingM, { ...wood, u0: 0.1, u1: 1.1 });
    across(w, x, facing, frontM, backM - 0.3, floor + boardingM, top, plaster);
    sheet(w, [[x, top, -frontM], [x, top, -(backM - 0.3)], [x, floor + ridgeM - 0.1, -ridgeAtM], [x, floor + houseRoof(frontM), -frontM]], plaster, [facing, 0, 0]);
    // The bank it stands on.
    across(w, x, facing, PLATFORM_BACK_LATERAL_M, backM, 0, floor, swatch('concreteLow'));
  }
  const [q0, q1] = span(p, ...passage);
  front(w, q0, q1, top - 0.24, under, frontM, plaster);
  for (const [x, facing] of [[q0, 1], [q1, -1]] as const) {
    across(w, x, facing, frontM, backM, floor, floor + boardingM, { ...wood, u0: 0.3, u1: 1.3 });
    across(w, x, facing, frontM, backM, floor + boardingM, top, swatch('plasterLow'));
  }
}

/** Its floor, its panes and their bars, the lines of its boards and tiles, the clock and the tickets' box. */
export function houseFittings(w: TrimWriter, p: StationProp): void {
  const floor = PLATFORM_HEIGHT_M;
  const { from, to, frontM, backM, eavesAtM, ridgeAtM, ridgeM, boardingM, windows } = STATION_HOUSE;
  const { solid, passage } = houseWall();
  const [a, b] = span(p, from, to);
  level(w, a, b, PLATFORM_BACK_LATERAL_M, frontM, floor + 0.004, swatch('concrete'));
  const [q0, q1] = span(p, ...passage);
  level(w, q0, q1, frontM, backM, floor + 0.004, swatch('concreteLow'));
  // The laps of the boards.
  const dark = swatch('timberDark');
  const laps = (x0: number, x1: number, high: number): void => {
    for (let k = 1; k < 4; k++) front(w, x0, x1, floor + (high * k) / 4, floor + (high * k) / 4 + 0.018, frontM - FACE_GAP_M, dark);
  };
  for (const [s, e] of solid) laps(...span(p, s, e), boardingM);
  windows.forEach(([s, e, sill, head], i) => {
    const [x0, x1] = span(p, s, e);
    if (sill > 0.5) laps(x0, x1, sill);
    const door = sill < 0.5;
    glazing(w, x0, x1, floor + sill, floor + head, frontM, 0.1 + 0.05 * i);
    const bar = swatch('timber');
    const l = frontM - 0.014;
    if (door) for (const [d0, d1] of [[x0, (x0 + x1) / 2], [(x0 + x1) / 2, x1]] as const) front(w, d0 + 0.05, d1 - 0.05, floor + sill, floor + sill + 0.5, l, bandCell('wood'));
    const [y0, y1] = [floor + sill + (door ? 0.5 : 0), floor + head];
    const across = Math.round((x1 - x0) / 0.42);
    for (let k = 0; k <= across; k++) {
      const x = x0 + ((x1 - x0) * k) / across;
      const half = k % 2 === 0 ? 0.03 : 0.013;
      front(w, x - half, x + half, y0, y1, l - 0.002, bar);
    }
    for (const t of door ? [0.02, 0.5] : [0.04, 0.5, 0.96]) front(w, x0, x1, y0 + (y1 - y0) * t - 0.014, y0 + (y1 - y0) * t + 0.014, l - 0.003, bar);
  });
  // The roof's courses and its rolls, or a tin one's seams.
  const tiles = p.style.roofing === 'tiles';
  const line = swatch(tiles ? 'tileDark' : 'timber');
  const [y0, y1] = [floor + houseRoof(eavesAtM) + 0.012, floor + ridgeM + 0.012];
  const on = (t: number): readonly [number, number] => [y0 + (y1 - y0) * t, -(eavesAtM + (ridgeAtM - eavesAtM) * t)];
  const strip = (x0: number, x1: number, t0: number, t1: number, cell: AtlasCell): void => {
    const [[ya, za], [yb, zb]] = [on(t0), on(t1)];
    sheet(w, [[x0, ya, za], [x1, ya, za], [x1, yb, zb], [x0, yb, zb]], cell, [0, 1, 0.5]);
  };
  if (tiles) for (let k = 1; k < 12; k++) strip(p.x0, p.x1, k / 12, k / 12 + 0.014, line);
  const rolls = Math.round((p.x1 - p.x0) / (tiles ? 0.34 : 0.46));
  for (let i = 0; i <= rolls; i++) {
    const x = p.x0 + ((p.x1 - p.x0) * i) / rolls;
    const [x0, x1] = [Math.max(x - 0.014, p.x0), Math.min(x + 0.014, p.x1)];
    strip(x0, x1, 0, 1, line);
  }
  // The clock beside the passage, at ten past four; and the box for used tickets on its post.
  const [cx, cy] = [at(p, STATION_EXIT_OFFSET_M + 0.97), floor + 1.98];
  disc(w, cx, cy, frontM - 0.07, 0.17, dark);
  disc(w, cx, cy, frontM - 0.08, 0.145, paintCell('cabinet'));
  for (const [angle, long, wide] of [[-125, 0.075, 0.014], [-60, 0.115, 0.01]] as const) {
    // The world is drawn in a mirror: round the other way here.
    const [sx, sy] = [Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)];
    const z = -(frontM - 0.09);
    sheet(w, [[cx - sy * wide, cy + sx * wide, z], [cx + sy * wide, cy - sx * wide, z], [cx + sx * long + sy * wide, cy + sy * long - sx * wide, z], [cx + sx * long - sy * wide, cy + sy * long + sx * wide, z]], dark, [0, 0, 1]);
  }
  const box = at(p, STATION_EXIT_OFFSET_M - 0.92);
  w.box(box - 0.02, box + 0.02, floor, floor + 0.8, frontM - 0.3, frontM - 0.26, dark, SIDES);
  w.box(box - 0.13, box + 0.13, floor + 0.8, floor + 1.06, frontM - 0.38, frontM - 0.18, swatch('wagonGreen'), STANDING);
  front(w, box - 0.07, box + 0.07, floor + 0.97, floor + 0.99, frontM - 0.384, dark);
}

// The old goods wagon.

/** A wagon's paint, from its station's frames, which go with it. */
const WAGON_PAINT: Readonly<Record<FramePaint, Swatch>> = { cream: 'wagonRed', green: 'wagonGreen', blue: 'wagonBlue', brown: 'wagonRed' };
const DOOR_HALF_M = 0.62;
/** The windows' middles from the wagon's, their half width, sill and head from its floor (m). */
const WAGON_WINDOWS = [-1.85, 1.85] as const;
const WAGON_PANE = [0.42, 1.0, 1.68] as const;

/** The curve of its roof, from its front edge over to its back: depth along (0–1) and rise (m). */
const WAGON_ROOF = [[0, 0], [0.16, 0.17], [0.38, 0.29], [0.62, 0.29], [0.84, 0.17], [1, 0]] as const;

export function wagonBody(w: TrimWriter, p: StationProp): void {
  const foot = p.bottom;
  const floor = foot + WAGON.floorM;
  const eaves = p.top - 0.3;
  const paint = swatch(WAGON_PAINT[p.style.frame]);
  const { lateral0: l0, lateral1: l1 } = p;
  const m = mid(p);
  // Up on old sleepers.
  for (const t of [0.12, 0.38, 0.62, 0.88]) {
    const x = p.x0 + (p.x1 - p.x0) * t;
    w.box(x - 0.13, x + 0.13, foot, floor, l0 + 0.12, l1 - 0.1, swatch('timberDark'), SIDES);
  }
  w.box(p.x0 + 0.06, p.x1 - 0.06, floor, floor + 0.14, l0 + 0.03, l1 - 0.03, paintCell('joint'), SIDES);
  const body = (x0: number, x1: number, y0: number, y1: number): void => front(w, x0, x1, y0, y1, l0 + 0.05, paint);
  const [a, b] = [p.x0 + 0.05, p.x1 - 0.05];
  body(a, m - DOOR_HALF_M, floor + 0.14, eaves);
  body(m + DOOR_HALF_M, b, floor + 0.14, eaves);
  body(m - DOOR_HALF_M, m + DOOR_HALF_M, eaves - 0.2, eaves);
  for (const [x, facing] of [[a, -1], [b, 1]] as const) {
    across(w, x, facing, l0 + 0.05, l1 - 0.05, floor + 0.14, eaves, paint);
    sheet(w, [[x, eaves, -l0 - 0.05], [x, eaves, -l1 + 0.05], [x, p.top - 0.02, -(l0 + (l1 - l0) * 0.62)], [x, p.top - 0.02, -(l0 + (l1 - l0) * 0.38)]], paint, [facing, 0, 0]);
  }
  // Its sliding door, run back over the wall, on its rail.
  const side = p.style.side;
  const door = m - side * (2 * DOOR_HALF_M - 0.2);
  w.box(door - DOOR_HALF_M, door + DOOR_HALF_M, floor + 0.12, eaves - 0.16, l0 - 0.01, l0 + 0.05, paint, SIDES);
  w.box(Math.min(m - DOOR_HALF_M, door - DOOR_HALF_M) - 0.1, Math.max(m + DOOR_HALF_M, door + DOOR_HALF_M) + 0.1, eaves - 0.15, eaves - 0.08, l0 - 0.03, l0 + 0.05, paintCell('joint'), [...HUNG, 'top']);
  // The ribs of its sides.
  for (let i = 0; i <= 10; i++) {
    const x = a + 0.03 + ((b - a - 0.06) * i) / 10;
    if (Math.abs(x - m) < DOOR_HALF_M + 0.04 || Math.abs(x - door) < DOOR_HALF_M + 0.05) continue;
    if (WAGON_WINDOWS.some((c) => Math.abs(x - m - c) < WAGON_PANE[0] + 0.05)) continue;
    w.box(x - 0.025, x + 0.025, floor + 0.14, eaves, l0 + 0.02, l0 + 0.05, paint, SIDES);
  }
  const roof = paintCell('gutter');
  WAGON_ROOF.slice(0, -1).forEach(([t0, h0], i) => {
    const [t1, h1] = WAGON_ROOF[i + 1]!;
    const depth = l1 - l0 + 0.1;
    const [z0, z1] = [-(l0 - 0.05 + depth * t0), -(l0 - 0.05 + depth * t1)];
    sheet(w, [[p.x0, eaves + h0, z0], [p.x1, eaves + h0, z0], [p.x1, eaves + h1, z1], [p.x0, eaves + h1, z1]], roof, [0, 1, i < 2 ? 1 : i > 2 ? -1 : 0]);
  });
  w.box(p.x0, p.x1, eaves - 0.05, eaves, l0 - 0.05, l0 + 0.05, paintCell('joint'), [...SIDES, 'bottom']);
  // Two steps up to it.
  w.box(m - 0.5, m + 0.5, foot, foot + 0.19, l0 - 0.36, l0 + 0.05, swatch('timberGrey'), STANDING);
}

export function wagonFittings(w: TrimWriter, p: StationProp): void {
  const floor = p.bottom + WAGON.floorM;
  const eaves = p.top - 0.3;
  const { lateral0: l0 } = p;
  const m = mid(p);
  const side = p.style.side;
  // Inside: dark, with a bench along its far wall.
  front(w, m - DOOR_HALF_M, m + DOOR_HALF_M, floor + 0.14, eaves + 0.2, l0 + 0.5, swatch('timber'));
  level(w, m - DOOR_HALF_M, m + DOOR_HALF_M, l0 + 0.05, l0 + 0.5, floor + 0.145, swatch('timberGrey'));
  for (const s of [-1, 1]) across(w, m + s * DOOR_HALF_M, -s, l0 + 0.05, l0 + 0.5, floor + 0.14, eaves + 0.2, swatch('timberDark'));
  w.box(m - DOOR_HALF_M, m + DOOR_HALF_M, floor + 0.5, floor + 0.58, l0 + 0.18, l0 + 0.5, swatch('timberGrey'), ['front', 'top']);
  for (const t of [0.42, 0.78, 1.14, 1.5]) front(w, m - DOOR_HALF_M, m + DOOR_HALF_M, floor + 0.3 + t, floor + 0.315 + t, l0 + 0.49, swatch('timberDark'));
  // A pale band along it, rust under its windows, and the frames of these.
  const line = swatch('plaster');
  const door = m - side * (2 * DOOR_HALF_M - 0.2);
  for (const [x0, x1, l] of [[p.x0 + 0.05, m - DOOR_HALF_M, l0 + 0.044], [m + DOOR_HALF_M, p.x1 - 0.05, l0 + 0.044], [door - DOOR_HALF_M, door + DOOR_HALF_M, l0 - 0.016]] as const) front(w, x0, x1, floor + 0.78, floor + 0.88, l, line);
  const [half, sill, head] = WAGON_PANE;
  for (const c of WAGON_WINDOWS) {
    const x = m + c;
    // The door slides over most of one of them: it has none there.
    if (Math.abs(x - door) < DOOR_HALF_M + half) continue;
    front(w, x - half - 0.05, x + half + 0.05, floor + sill - 0.05, floor + head + 0.05, l0 + 0.035, paintCell('railing'));
    glazing(w, x - half, x + half, floor + sill, floor + head, l0 + 0.032, 0.14);
    front(w, x - 0.018, x + 0.018, floor + sill, floor + head, l0 + 0.022, paintCell('railing'));
  }
  // A small pane high in the door.
  glazing(w, door - 0.26, door + 0.26, floor + 1.12, floor + 1.6, l0 - 0.012, 0.14);
  const rust = flat('planter');
  const rng = createRandom(hash(p.segment >>> 0, 0x3a90));
  for (let i = 0; i < 9; i++) {
    const x = rng.range(p.x0 + 0.1, p.x1 - 0.2);
    if (Math.abs(x - m) < DOOR_HALF_M + 0.2 || Math.abs(x - door) < DOOR_HALF_M + 0.1) continue;
    const [wide, high] = [rng.range(0.05, 0.2), rng.range(0.08, 0.3)];
    sheet(w, [[x, floor + 0.14, -l0 - 0.045], [x + wide, floor + 0.14, -l0 - 0.045], [x + wide * 0.7, floor + 0.14 + high * 0.6, -l0 - 0.045], [x + wide * 0.2, floor + 0.14 + high, -l0 - 0.045]], rust, [0, 0, 1]);
  }
}

// The concrete shelter.

const FASCIA: Readonly<Record<FramePaint, Swatch>> = { cream: 'seatOrange', green: 'seatGreen', blue: 'seatBlue', brown: 'tinRed' };

export function blockBody(w: TrimWriter, p: StationProp): void {
  const { x0, x1, bottom, top, lateral0: l0, lateral1: l1 } = p;
  const wall = swatch('concrete');
  const under = top - 0.2;
  const [a, b] = [x0 + 0.22, x1 - 0.22];
  const [f, k] = [l0 + 0.42, l1 - 0.12];
  // Its ends, each with a round window; its slab of a roof, out over them.
  for (const x of [a, b]) w.box(x - 0.08, x + 0.08, bottom, under, f, k, wall, SIDES);
  w.box(x0, x1, under, top, l0, l1, wall, ['left', 'right', 'bottom']);
  front(w, x0, x1, under, top, l0, swatch(FASCIA[p.style.frame]));
  w.box(a + 0.08, b - 0.08, bottom, bottom + 0.1, k - 0.75, k, swatch('concreteLow'), ['front', 'top']);
  const seats = 6;
  for (let i = 0; i < seats; i++) bucketSeat(w, a + 0.62 + ((b - a - 1.24) * i) / (seats - 1), bottom + STATION_BENCH_SEAT_M, k - 0.52, p.style);
  w.box(a + 0.3, b - 0.3, bottom + STATION_BENCH_SEAT_M - 0.1, bottom + STATION_BENCH_SEAT_M - 0.04, k - 0.32, k - 0.24, paintCell('gutter'), ['front', 'bottom']);
  for (const x of [a + 0.5, mid(p), b - 0.5]) w.box(x - 0.03, x + 0.03, bottom + 0.1, bottom + STATION_BENCH_SEAT_M - 0.1, k - 0.32, k - 0.26, paintCell('gutter'), SIDES);
}

export function blockWalls(w: TrimWriter, p: StationProp): void {
  const { x0, x1, bottom, top, lateral1: l1 } = p;
  const [a, b, k] = [x0 + 0.3, x1 - 0.3, l1 - 0.12];
  const under = top - 0.2;
  front(w, a, b, bottom, bottom + 0.95, k, swatch(FASCIA[p.style.frame]));
  front(w, a, b, bottom + 0.95, under, k, swatch('plaster'));
  sheet(w, [[a, bottom, -l1], [b, bottom, -l1], [b, under, -l1], [a, under, -l1]], swatch('concreteLow'), [0, 0, -1]);
}

/** A moulded seat on its bar: a pan, and a back leaning a little; its middle at `x`, its front at lateral `l`. */
function bucketSeat(w: TrimWriter, x: number, y: number, l: number, { seat }: StationLook): void {
  const cell = swatch(seat === 'blue' ? 'seatBlue' : seat === 'orange' ? 'seatOrange' : 'seatGreen');
  w.box(x - 0.21, x + 0.21, y - 0.05, y, l, l + 0.38, cell, STANDING);
  w.beam([x, y + 0.2, -(l + 0.4)], [0.2, 0, 0], [0, 0.2, -0.05], [0, 0.007, 0.022], cell, STANDING);
}

// Benches, and the cat.

/** The benches that are not slatted: three moulded seats on a bar, or a plank on trestles. */
export function plainBench(w: TrimWriter, p: StationProp): void {
  const m = mid(p);
  const y = p.bottom + STATION_BENCH_SEAT_M;
  if (p.style.bench === 'seats') {
    for (const x of [-0.53, 0, 0.53]) bucketSeat(w, m + x, y, p.lateral0 + 0.01, p.style);
    const bar = paintCell('gutter');
    w.box(p.x0 + 0.05, p.x1 - 0.05, y - 0.11, y - 0.05, p.lateral0 + 0.16, p.lateral0 + 0.22, bar, ['front', 'left', 'right', 'bottom']);
    for (const x of [-0.45, 0.45]) {
      w.box(m + x - 0.025, m + x + 0.025, p.bottom, y - 0.11, p.lateral0 + 0.17, p.lateral0 + 0.22, bar, SIDES);
      w.box(m + x - 0.03, m + x + 0.03, p.bottom, p.bottom + 0.03, p.lateral0 + 0.04, p.lateral1 - 0.03, bar, STANDING);
    }
    return;
  }
  const plank = swatch('timberGrey');
  for (const [l0, l1] of [[0.02, 0.2], [0.215, 0.4]] as const) w.box(p.x0, p.x1, y - 0.06, y, p.lateral0 + l0, p.lateral0 + l1, plank, STANDING);
  for (const x of [-1, 1]) {
    const c = m + x * (STATION_BENCH_LENGTH_M / 2 - 0.22);
    w.box(c - 0.045, c + 0.045, p.bottom, y - 0.06, p.lateral0 + 0.08, p.lateral0 + 0.34, swatch('timber'), SIDES);
  }
  w.box(p.x0 + 0.22, p.x1 - 0.22, p.bottom + 0.16, p.bottom + 0.21, p.lateral0 + 0.18, p.lateral0 + 0.23, swatch('timber'), ['front', 'top']);
}

const COATS: Readonly<Record<NonNullable<StationLook['cat']>, readonly [coat: Swatch, pale: Swatch]>> = {
  ginger: ['catGinger', 'catPale'],
  black: ['catBlack', 'catBlack'],
  white: ['catPale', 'catPale'],
  grey: ['catGrey', 'catPale'],
};

/** A cat asleep, curled with its chin on its paws and its tail round them. */
export function cat(w: TrimWriter, p: StationProp): void {
  if (!p.style.cat) return;
  const [coat, pale] = COATS[p.style.cat].map(swatch) as [AtlasCell, AtlasCell];
  const s = p.style.side;
  const [x, y, z] = [mid(p) - s * 0.03, p.bottom, -(p.lateral0 + p.lateral1) / 2];
  blob(w, [x, y + 0.055, z - 0.01], [0.16, 0.125, 0.105], 10, 4, -0.45, coat);
  const [hx, hy, hz] = [x + s * 0.145, y + 0.075, z + 0.035];
  blob(w, [hx, hy, hz], [0.064, 0.058, 0.06], 8, 5, -1, coat);
  blob(w, [hx + s * 0.012, hy - 0.02, hz + 0.035], [0.034, 0.026, 0.034], 6, 3, -1, pale);
  // Ears.
  for (const e of [-1, 1]) {
    const c = hx + e * 0.034;
    sheet(w, [[c - 0.022, hy + 0.04, hz + 0.02], [c + 0.022, hy + 0.04, hz + 0.02], [c + e * 0.008, hy + 0.092, hz + 0.012], [c + e * 0.008, hy + 0.092, hz + 0.012]], coat, [0, 0, 1]);
  }
  // The tail, along its front.
  const tail = (t: number): V3 => [x + s * (-0.15 + 0.26 * t), y + 0.022, z + 0.07 + 0.045 * Math.sin(t * Math.PI)];
  for (let i = 0; i < 4; i++) {
    const [a, b] = [tail(i / 4), tail((i + 1) / 4)];
    const c = i === 3 ? pale : coat;
    sheet(w, [[a[0], y, a[2] + 0.02], [b[0], y, b[2] + 0.02], [b[0], y + 0.045, b[2] + 0.012], [a[0], y + 0.045, a[2] + 0.012]], c, [0, 0, 1]);
    sheet(w, [[a[0], y + 0.045, a[2] + 0.012], [b[0], y + 0.045, b[2] + 0.012], [b[0], y + 0.04, b[2] - 0.03], [a[0], y + 0.04, a[2] - 0.03]], c, [0, 1, 0]);
  }
}

// Along the back.

/** What an outline goes round: the pickets' rails, the hedge's body, or the brick of the bed. */
export function backFrame(w: TrimWriter, p: StationProp, a: number, b: number, ends: readonly Face[]): void {
  const { rail } = FRAMES[p.style.frame];
  const l = (p.lateral0 + p.lateral1) / 2;
  if (p.style.back === 'pickets') {
    for (const h of STATION_RAILING_RAIL_HEIGHTS) {
      const y = p.bottom + h * 0.72 + 0.04;
      w.box(a, b, y - 0.035, y + 0.035, l, l + 0.03, rail, ['front', 'top']);
    }
    return;
  }
  if (p.style.back === 'hedge') {
    w.box(a, b, p.bottom, p.top - HEDGE_LOOSE_M, p.lateral0 + 0.06, p.lateral1 - 0.04, swatch('hedge'), ['front', 'top', ...ends]);
    return;
  }
  const top = PLATFORM_HEIGHT_M + STATION_BACKS.brick.heightM;
  w.box(a, b, top - 0.055, top, p.lateral0, p.lateral0 + 0.16, swatch('stone'), ['front', 'top', ...ends]);
  for (const e of ends) across(w, e === 'left' ? a : b, e === 'left' ? -1 : 1, p.lateral0 + 0.02, p.lateral1, PLATFORM_HEIGHT_M, top - 0.055, brickLength(p.lateral1 - p.lateral0));
}

/** Of the brickwork's cell, as much as `length` of wall shows. */
const brickLength = (length: number): AtlasCell => {
  return { ...BRICK, u1: BRICK.u0 + ((BRICK.u1 - BRICK.u0) * Math.min(length, BRICK_CELL_M[0])) / BRICK_CELL_M[0] };
};

/** How far a hedge's loose top stands over its clipped body (m). */
const HEDGE_LOOSE_M = 0.1;

const SALT_BACK = 0x6b2d;
/** Every multiple of `step` along the line (world m) within a prop's length here, chunk-local, with a roll of its own. */
function eachStep(p: StationProp, start: number, seed: number, step: number, reach: number, visit: (x: number, rng: ReturnType<typeof createRandom>, near: boolean) => void): void {
  for (let k = Math.ceil((start + p.x0) / step); ; k++) {
    const x = k * step - start;
    if (x >= p.x1) return;
    visit(x, createRandom(hash(seed, k, SALT_BACK)), Math.abs(x - p.stopX) < reach);
  }
}

/** What casts a shadow without an outline: the pickets, the hedge's leaves, and the bed's bricks. */
export function backBody(w: TrimWriter, p: StationProp, start: number, seed: number): void {
  const { back, frame } = p.style;
  if (back === 'rails') return;
  const l = (p.lateral0 + p.lateral1) / 2;
  if (back === 'pickets') {
    const { rail } = FRAMES[frame];
    const { spacingM } = STATION_BACKS.pickets;
    eachStep(p, start, seed, spacingM, 9, (x, rng, near) => {
      const [x0, x1] = [Math.max(x - 0.04, p.x0), Math.min(x + 0.04, p.x1)];
      const y1 = p.top - 0.03 * rng.next();
      if (!near) {
        // Far along the platform they pass at a run, without their points.
        sheet(w, [[x0, p.bottom + 0.06, -l], [x1, p.bottom + 0.06, -l], [x1, y1 - 0.02, -l], [x0, y1 - 0.02, -l]], rail, [0, 0, 1]);
        return;
      }
      sheet(w, [[x0, p.bottom + 0.06, -l], [x1, p.bottom + 0.06, -l], [x1, y1 - 0.05, -l], [x0, y1 - 0.05, -l]], rail, [0, 0, 1]);
      sheet(w, [[x0, y1 - 0.05, -l], [x1, y1 - 0.05, -l], [(x0 + x1) / 2, y1, -l], [(x0 + x1) / 2, y1, -l]], rail, [0, 0, 1]);
      across(w, x > p.stopX ? x0 : x1, x > p.stopX ? -1 : 1, l, l + 0.02, p.bottom + 0.06, y1 - 0.05, rail);
    });
    return;
  }
  if (back === 'hedge') {
    // Its top, uneven as it grows back after the shears.
    eachStep(p, start, seed, 0.3, 11, (x, rng, near) => {
      if (!near && rng.next() < 0.25) return;
      const [x0, x1] = [Math.max(x - 0.2, p.x0), Math.min(x + 0.2, p.x1)];
      const [y, z] = [p.top - HEDGE_LOOSE_M - 0.03, -(p.lateral0 + 0.055)];
      const lift = (): number => y + 0.05 + (HEDGE_LOOSE_M - 0.02) * rng.next();
      leaf(w, [[x0, y, z], [x1, y, z], [x1 - 0.07, lift(), z - 0.04], [x0 + 0.07, lift(), z - 0.04]], swatch(rng.next() < 0.6 ? 'hedgePale' : 'hedge'));
    });
    return;
  }
  const { heightM } = STATION_BACKS.brick;
  const y1 = PLATFORM_HEIGHT_M + heightM - 0.055;
  const step = BRICK_CELL_M[0];
  for (let k = Math.floor((start + p.x0) / step); ; k++) {
    const from = k * step - start;
    const [x0, x1] = [Math.max(from, p.x0), Math.min(from + step, p.x1)];
    if (x0 >= p.x1 - 1e-6) break;
    if (x1 - x0 < 1e-6) continue;
    const { u0, u1 } = BRICK;
    front(w, x0, x1, PLATFORM_HEIGHT_M, y1, p.lateral0 + 0.02, { ...BRICK, u0: u0 + ((u1 - u0) * (x0 - from)) / step, u1: u0 + ((u1 - u0) * (x1 - from)) / step });
  }
  level(w, p.x0, p.x1, p.lateral0 + 0.16, p.lateral1, PLATFORM_HEIGHT_M + heightM - 0.07, swatch('timberDark'));
}

/** The leaves on a hedge's face: small tufts, lighter towards its top and darker towards its foot. */
function hedgeLeaves(w: TrimWriter, p: StationProp, start: number, seed: number): void {
  eachStep(p, start, seed, 0.3, 9, (x, rng, near) => {
    for (let i = 0; i < (near ? 6 : 2); i++) {
      const t = rng.next();
      const y = PLATFORM_HEIGHT_M - 0.05 + (p.top - HEDGE_LOOSE_M - PLATFORM_HEIGHT_M) * t;
      // Fewer and wider where they pass at a run.
      const [wide, high] = near ? [rng.range(0.035, 0.08), rng.range(0.025, 0.05)] : [rng.range(0.06, 0.13), rng.range(0.03, 0.06)];
      const cx = Math.min(Math.max(x + rng.range(-0.15, 0.15), p.x0 + wide), p.x1 - wide);
      const z = -(p.lateral0 + 0.05);
      const lean = rng.range(-0.5, 0.5) * wide;
      leaf(w, [[cx - wide, y, z], [cx + lean, y - high, z], [cx + wide, y + high * 0.3, z], [cx - lean, y + high, z]], swatch(t > 0.35 + 0.3 * rng.next() ? 'hedgePale' : 'hedgeDark'));
    }
  });
}

/** What grows in the bed, in full where the window shows it, and sparser along the rest; and a hedge's leaves. */
export function bedFlowers(w: TrimWriter, p: StationProp, start: number, seed: number): void {
  if (p.style.back === 'hedge') return hedgeLeaves(w, p, start, seed);
  if (p.style.back !== 'brick') return;
  const soil = PLATFORM_HEIGHT_M + STATION_BACKS.brick.heightM - 0.08;
  const reach = STATION_BACKS.plantedM;
  const room = p.top - soil;
  const inside = (x: number, half: number): boolean => x - half > p.x0 && x + half < p.x1;
  const blade = (x: number, y: number, z: number, h: number, wide: number, lean: number, c: AtlasCell): void => leaf(w, [[x, y, z], [x + wide + lean * 0.4, y + h * 0.5, z], [x + lean, y + h, z + 0.02], [x - wide + lean * 0.4, y + h * 0.5, z]], c);
  if (p.style.flowers === 'sunflowers') {
    eachStep(p, start, seed, 0.56, reach, (at0, rng, near) => {
      const x = at0 + rng.range(-0.12, 0.12);
      if (!inside(x, 0.26) || (!near && rng.next() < 0.4)) return;
      const l = p.lateral0 + rng.range(0.3, 0.5);
      const h = room * rng.range(0.62, 0.86);
      const y = soil + h;
      const stem = swatch('hedge');
      sheet(w, [[x - 0.016, soil, -l], [x + 0.016, soil, -l], [x + 0.012, y, -l], [x - 0.012, y, -l]], stem, [0, 0, 1]);
      for (const [t, s] of near ? ([[0.3, 1], [0.45, -1], [0.62, 1], [0.76, -1]] as const) : ([[0.5, 1]] as const)) {
        const ly = soil + h * t;
        leaf(w, [[x, ly, -l], [x + s * 0.13, ly - 0.05, -l + 0.02], [x + s * 0.25, ly + 0.02, -l + 0.03], [x + s * 0.12, ly + 0.09, -l + 0.01]], swatch(rng.next() < 0.5 ? 'hedge' : 'hedgePale'));
      }
      const r = rng.range(0.12, 0.165);
      const up: V3 = [0, 0.6, 0.8];
      // A star of petals under a round heart.
      for (const turn of near ? [0, Math.PI / 4, Math.PI / 8, -Math.PI / 8] : [0, Math.PI / 4]) {
        const c = (k: number): V3 => [x + r * Math.sin(turn + (k * Math.PI) / 2), y + r * Math.cos(turn + (k * Math.PI) / 2), -l + 0.03 + 0.001 * turn];
        sheet(w, [c(0), c(1), c(2), c(3)], swatch('petalGold'), [0, 0, 1], up);
      }
      disc(w, x, y, l - 0.045, r * 0.44, swatch('petalHeart'), up, 6);
    });
    return;
  }
  const hydrangeas = p.style.flowers === 'hydrangeas';
  eachStep(p, start, seed, hydrangeas ? 0.62 : 0.2, reach, (x, rng, near) => {
    if (!near && rng.next() < (hydrangeas ? 0.5 : 0.7)) return;
    if (!inside(x, hydrangeas ? 0.39 : 0.31)) return;
    if (!hydrangeas) {
      const l = p.lateral0 + rng.range(0.22, 0.4);
      const h = room * rng.range(0.5, 0.8);
      blade(x, soil, -l - 0.1, h * rng.range(0.7, 1), rng.range(0.05, 0.1), rng.range(-0.14, 0.14), swatch(rng.next() < 0.5 ? 'hedge' : 'hedgeDark'));
      blade(x + rng.range(0.02, 0.14), soil, -l, h * rng.range(0.35, 0.8), rng.range(0.05, 0.1), rng.range(-0.16, 0.16), rng.next() < 0.5 ? swatch('hedgePale') : paintCell('leaf'));
      const c = rng.next();
      const petal = c < 0.34 ? paintCell('flowerPink') : c < 0.6 ? paintCell('flowerWhite') : c < 0.8 ? swatch('petalGold') : swatch('flowerViolet');
      const [fx, fy, r] = [x + rng.range(-0.05, 0.05), soil + h, rng.range(0.04, 0.07)];
      leaf(w, [[fx, fy - r, -l + 0.03], [fx + r, fy, -l + 0.03], [fx, fy + r, -l + 0.03], [fx - r, fy, -l + 0.03]], petal);
      return;
    }
    const l = p.lateral0 + 0.36;
    const h = room * rng.range(0.6, 0.8);
    leaf(w, [[x - 0.34, soil, -l], [x + 0.34, soil, -l], [x + 0.3, soil + h * 0.72, -l - 0.05], [x - 0.3, soil + h * 0.72, -l - 0.05]], swatch('hedge'));
    for (let i = 0; i < (near ? 4 : 1); i++) blade(x + rng.range(-0.28, 0.28), soil + h * rng.range(0.05, 0.35), -l + 0.04, 0.26, 0.09, rng.range(-0.08, 0.08), swatch(rng.next() < 0.5 ? 'hedgePale' : 'hedgeDark'));
    const violet = rng.next() < 0.35;
    for (let i = 0; i < (near ? 5 : 3); i++) {
      const [fx, fy] = [x - 0.24 + 0.12 * i + rng.range(-0.04, 0.04), soil + h * rng.range(0.6, 1.05)];
      disc(w, fx, fy, l - 0.07 - 0.01 * i, rng.range(0.075, 0.105), swatch(violet || rng.next() < 0.15 ? 'flowerViolet' : 'flowerBlue'), [0, 0.8, 0.6], 6);
    }
  });
}

/** The deck behind the paving where it is not laid in slabs: one flat tone a stretch, with patches of another. */
export function plainDeck(w: TrimWriter, x0: number, x1: number, l0: number, l1: number, y: number, kind: StationLook['deck'], roll: number): void {
  const [tone, patch] = kind === 'earth' ? (['earth', 'earthPatch'] as const) : (['asphalt', 'asphaltPatch'] as const);
  level(w, x0, x1, l0, l1, y, swatch(tone));
  const rng = createRandom(roll);
  for (let i = 0; i < 3; i++) {
    // Uneven, but whole within its stretch.
    const wide = Math.min(rng.range(0.25, 0.9), (x1 - x0) / 2 - 0.02);
    if (wide <= 0.05) return;
    const deep = rng.range(0.08, 0.32);
    const [x, l] = [rng.range(x0 + wide, x1 - wide), rng.range(l0 + deep, l1 - deep)];
    sheet(w, [[x - wide, y + 0.003, -l + deep * 0.3], [x - wide * 0.1, y + 0.003, -l + deep], [x + wide, y + 0.003, -l - deep * 0.2], [x + wide * 0.2, y + 0.003, -l - deep]], swatch(patch), [0, 1, 0]);
  }
}

// The forecourt.

export function yardGround(w: TrimWriter, p: StationProp): void {
  // A little proud of the ground, whose grass it covers.
  level(w, p.x0, p.x1, p.lateral0, p.lateral1, p.top, swatch('earth'));
  const rng = createRandom(hash(Math.round(Math.abs(p.stopX) * 10), 0x71d));
  for (let i = 0; i < 9; i++) {
    const [wide, deep] = [rng.range(0.4, 1.5), rng.range(0.2, 0.7)];
    const [x, l] = [rng.range(p.x0 + wide, p.x1 - wide), rng.range(p.lateral0 + 2.5, p.lateral1 - deep)];
    sheet(w, [[x - wide, p.top + 0.01, -l + deep * 0.3], [x - wide * 0.1, p.top + 0.01, -l + deep], [x + wide, p.top + 0.01, -l - deep * 0.2], [x + wide * 0.2, p.top + 0.01, -l - deep]], swatch('earthPatch'), [0, 1, 0]);
  }
}

/** The bicycle shed's posts and its roof of corrugated sheet, low at the back. */
export function bikeShed(w: TrimWriter, p: StationProp): void {
  const { rail } = FRAMES[p.style.frame === 'brown' ? 'green' : p.style.frame];
  const [l0, l1] = [p.lateral0 + 0.2, p.lateral1 - 0.1];
  for (const x of [p.x0 + 0.12, mid(p), p.x1 - 0.12]) {
    w.box(x - 0.03, x + 0.03, 0, p.top - 0.1, l0 - 0.03, l0 + 0.03, rail, SIDES);
    w.box(x - 0.03, x + 0.03, 0, p.top - 0.35, l1 - 0.03, l1 + 0.03, rail, SIDES);
  }
  const depth = (p.lateral1 - p.lateral0) / 2;
  w.beam([mid(p), p.top - 0.17, -(p.lateral0 + depth)], [(p.x1 - p.x0) / 2, 0, 0], [0, 0.03, 0], [0, 0.13, depth], paintCell('gutter'), ['front', 'left', 'right', 'top', 'bottom']);
}

const BIKE_PAINTS = ['cabinet', 'bin', 'planter', 'noticeFrame', 'frame'] as const;

/** Its bicycles, side by side, turned a little so that their wheels show; and the lines of its roof. */
export function bicycles(w: TrimWriter, p: StationProp): void {
  const rng = createRandom(hash(Math.round(Math.abs(p.stopX) * 10), 0xb1c));
  const n = 3 + Math.floor(rng.next() * 3);
  for (let i = 0; i < n; i++) {
    const x = p.x0 + 0.62 + ((p.x1 - p.x0 - 1.24) * (i + 0.25 * rng.next())) / Math.max(n - 1, 1);
    bicycle(w, Math.min(x, p.x1 - 0.55), p.lateral0 + 1.02, 0.62 + 0.12 * rng.next(), flat(BIKE_PAINTS[Math.floor(rng.next() * BIKE_PAINTS.length)]!));
  }
  const depth = p.lateral1 - p.lateral0;
  for (let i = 1; i < 14; i++) {
    const x = p.x0 + ((p.x1 - p.x0) * i) / 14;
    sheet(w, [[x - 0.012, p.top - 0.006, -p.lateral0], [x + 0.012, p.top - 0.006, -p.lateral0], [x + 0.012, p.top - 0.266, -(p.lateral0 + depth)], [x - 0.012, p.top - 0.266, -(p.lateral0 + depth)]], flat('joint'), [0, 1, 0]);
  }
}

/** A town bicycle standing about (x, lateral), turned `turn` (rad) from along the line. */
function bicycle(w: TrimWriter, x: number, lateral: number, turn: number, paint: AtlasCell): void {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const to = (f: number, y: number, side = 0): V3 => [x + f * c - side * s, y, -lateral + f * s + side * c];
  const facing: V3 = [-s, 0, c];
  // A bar between two points of its plane, `wide` across.
  const bar = (a: readonly [number, number], b: readonly [number, number], wide: number, cell: AtlasCell, side = 0): void => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [nx, ny] = [(-(b[1] - a[1]) / length) * wide * 0.5, ((b[0] - a[0]) / length) * wide * 0.5];
    sheet(w, [to(a[0] - nx, a[1] - ny, side), to(a[0] + nx, a[1] + ny, side), to(b[0] + nx, b[1] + ny, side), to(b[0] - nx, b[1] - ny, side)], cell, facing);
  };
  const dark = swatch('tyre');
  const r = 0.31;
  const axle = r + 0.022;
  for (const hub of [-0.53, 0.53]) {
    for (let k = 0; k < 8; k++) {
      const [a, b] = [(k * Math.PI) / 4, ((k + 1) * Math.PI) / 4];
      bar([hub + r * Math.cos(a), axle + r * Math.sin(a)], [hub + r * Math.cos(b), axle + r * Math.sin(b)], 0.045, dark);
    }
  }
  const [rear, crank, seat, head, fork] = [[-0.53, axle], [-0.08, 0.3], [-0.2, 0.74], [0.36, 0.78], [0.53, axle]] as const;
  for (const [a, b] of [[rear, crank], [rear, seat], [crank, seat], [crank, head], [head, fork]] as const) bar(a, b, 0.04, paint, 0.01);
  bar(seat, [-0.23, 0.86], 0.03, dark);
  bar([-0.34, 0.88], [-0.1, 0.88], 0.06, dark);
  bar(head, [0.32, 0.98], 0.03, swatch('hub'));
  // The basket before the bars.
  sheet(w, [to(0.38, 0.72, -0.15), to(0.38, 0.72, 0.15), to(0.36, 0.95, 0.18), to(0.36, 0.95, -0.18)], swatch('hub'), [-c, 0, -s]);
  bar([0.4, 0.83], [0.66, 0.83], 0.22, swatch('hub'), 0.16);
}

/** A round red post box on its foot, under a domed cap. */
export function postBox(w: TrimWriter, p: StationProp): void {
  const red = swatch('postRed');
  const [x, z, r] = [mid(p), -(p.lateral0 + p.lateral1) / 2, (p.x1 - p.x0) / 2 - 0.02];
  const h = p.top;
  const rings = [[r * 0.98, 0], [r * 0.98, 0.16], [r * 0.82, 0.18], [r * 0.82, h * 0.78], [r, h * 0.79], [r, h * 0.86], [r * 0.62, h * 0.96], [0, h]] as const;
  for (let i = 0; i + 1 < rings.length; i++) {
    if (i === 1) continue;
    const [[r0, y0], [r1, y1]] = [rings[i]!, rings[i + 1]!];
    for (let k = 0; k < 10; k++) {
      const [a, b] = [(k * Math.PI) / 5, ((k + 1) * Math.PI) / 5];
      const m = (a + b) / 2;
      sheet(w, [[x + r0 * Math.cos(a), y0, z + r0 * Math.sin(a)], [x + r0 * Math.cos(b), y0, z + r0 * Math.sin(b)], [x + r1 * Math.cos(b), y1, z + r1 * Math.sin(b)], [x + r1 * Math.cos(a), y1, z + r1 * Math.sin(a)]], red, [Math.cos(m), i > 4 ? 1 : 0.01, Math.sin(m)]);
    }
  }
}

/** Its slot, and the plate with the hours of its collections, blank. */
export function postBoxMarks(w: TrimWriter, p: StationProp): void {
  const x = mid(p);
  const l = p.lateral0 + 0.02;
  front(w, x - 0.12, x + 0.12, p.top * 0.7, p.top * 0.73, l + 0.02, swatch('tyre'));
  front(w, x - 0.08, x + 0.08, p.top * 0.42, p.top * 0.58, l + 0.02, paintCell('cabinet'));
}

export function parkedCar(w: TrimWriter, p: StationCarProp): void {
  const [x, z, to] = [mid(p), -(p.lateral0 + p.lateral1) / 2, p.heading];
  vehicleQuads(p.car, (corners, paint, facing) => {
    const place = (c: V3): V3 => [x + c[0] * to, c[1], z + c[2] * to];
    const placed: [V3, V3, V3, V3] = [place(corners[0]), place(corners[1]), place(corners[2]), place(corners[3])];
    sheet(w, placed, swatch(paint), [facing[0] * to, facing[1], facing[2] * to]);
  });
}

/** A palm, as southern stations have: a ringed trunk, and fronds that arch out and hang. */
export function palm(w: TrimWriter, p: StationProp): void {
  const [x, z] = [mid(p), -(p.lateral0 + p.lateral1) / 2];
  const crown = p.top - 0.9;
  const bark = swatch('timberGrey');
  for (let i = 0; i < 5; i++) {
    const [y0, y1] = [(crown * i) / 5, (crown * (i + 1)) / 5];
    const r = 0.18 - 0.014 * i;
    w.box(x - r, x + r, y0, y1, -z - r, -z + r, i % 2 ? swatch('timber') : bark, SIDES);
  }
}

export function palmFronds(w: TrimWriter, p: StationProp): void {
  const [x, z] = [mid(p), -(p.lateral0 + p.lateral1) / 2];
  const crown = p.top - 0.9;
  const rng = createRandom(0x9a1);
  for (let i = 0; i < 12; i++) {
    const turn = i * 2.4 + rng.range(-0.2, 0.2);
    const lift = 0.95 - 0.115 * i;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    // Along its arch: out, and up then down.
    const rib = (t: number): V3 => [x + c * 1.75 * t, crown + (lift + 0.55) * t - 1.75 * t * t, z + s * 1.75 * t];
    const paint = swatch(i < 4 ? 'hedgePale' : i < 9 ? 'hedge' : 'hedgeDark');
    for (let k = 0; k < 3; k++) {
      const [a, b] = [rib(k / 3 + 0.02), rib((k + 1) / 3)];
      const [wa, wb] = [[0.1, 0.3, 0.24][k]!, [0.3, 0.24, 0.03][k]!];
      for (const e of [-1, 1]) {
        const out = (q: V3, by: number): V3 => [q[0] - s * by * e, q[1] - by * 0.55, q[2] + c * by * e];
        const quad: [V3, V3, V3, V3] = [a, b, out(b, wb), out(a, wa)];
        // Both ways, as it is seen from under as well.
        sheet(w, quad, paint, [0, 1, 0]);
        sheet(w, quad, paint, [0, -1, 0]);
      }
    }
  }
}
