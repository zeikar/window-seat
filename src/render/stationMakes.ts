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
import type { Season } from '../sim/season';
import type { FramePaint, StationLook } from '../world/stationLooks';
import type { StationCarProp, StationProp } from '../world/stations';
import { BRICK_CELL_M, bandCell, brickCell, flatCell, paintCell, plantCell, STATION_TILE_M, swatchCell, type AtlasCell, type PaintCell, type Swatch } from './stationAtlas';
import { FACE_GAP_M, HUNG, litCell, SIDES, STANDING, type Face, type TrimWriter, type V3 } from './stationMesh';
import { blot, stain, clockAt, crack, oldBoards, oldSlat, raggedBand, wallOf } from './agedMesh';
import { tinWear } from './wearMesh';
import type { CatName } from './fronts/cat';
import { budAt, catAt, clumpAt, clumpEnd, sunflowerAt, sunflowerLeafAt } from './fronts/clumpMesh';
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
function across(w: TrimWriter, x: number, facing: number, l0: number, l1: number, y0: number, y1: number, cell: AtlasCell, normal?: V3): void {
  const { u0, u1, v0, v1 } = cell;
  w.quad([[x, y0, -l0], [x, y0, -l1], [x, y1, -l1], [x, y1, -l0]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], [facing, 0, 0], normal);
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
  // Lapped boards, or upright ones the weather has turned grey.
  const old = p.style.age > 0;
  const boards = (x0: number, x1: number, y1: number): void => (old ? oldBoards(w, wallOf(frontM, 0), x0, x1, floor, y1, floor) : boarding(w, x0, x1, floor, y1, frontM, 4));
  const ofSide = (x: number, facing: number, l1: number): void => (old ? oldBoards(w, { at: (l, y) => [x, y, -l], facing: [facing, 0, 0] }, frontM, l1, floor, floor + boardingM, floor) : across(w, x, facing, frontM, l1, floor, floor + boardingM, { ...bandCell('wood'), u0: 0.2, u1: 1.2 }));
  for (const [s, e] of solid) {
    const [x0, x1] = span(p, s, e);
    boards(x0, x1, floor + boardingM);
    front(w, x0, x1, floor + boardingM, under, frontM, plaster);
  }
  for (const [s, e, sill, head] of windows) {
    const [x0, x1] = span(p, s, e);
    if (sill > 0.5) boards(x0, x1, floor + sill);
    // A door's stone sill, down to the platform.
    else front(w, x0, x1, floor, floor + sill, frontM, swatch('stone'));
    front(w, x0, x1, floor + head, under, frontM, plaster);
  }
  // Its ends, and the walls of the passage, which face into it; daylight at its far end.
  const [a, b] = span(p, ...ends);
  for (const [x, facing] of [[a, -1], [b, 1]] as const) {
    ofSide(x, facing, backM - 0.3);
    across(w, x, facing, frontM, backM - 0.3, floor + boardingM, top, plaster);
    sheet(w, [[x, top, -frontM], [x, top, -(backM - 0.3)], [x, floor + ridgeM - 0.1, -ridgeAtM], [x, floor + houseRoof(frontM), -frontM]], plaster, [facing, 0, 0]);
    // The bank it stands on.
    across(w, x, facing, PLATFORM_BACK_LATERAL_M, backM, 0, floor, swatch('concreteLow'));
  }
  const [q0, q1] = span(p, ...passage);
  front(w, q0, q1, top - 0.24, under, frontM, plaster);
  for (const [x, facing] of [[q0, 1], [q1, -1]] as const) {
    ofSide(x, facing, backM);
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
  const old = p.style.age > 0;
  if (!old) for (const [s, e] of solid) laps(...span(p, s, e), boardingM);
  windows.forEach(([s, e, sill, head], i) => {
    const [x0, x1] = span(p, s, e);
    if (sill > 0.5 && !old) laps(x0, x1, sill);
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
  const { age } = p.style;
  const worn = createRandom(hash(p.segment >>> 0, 0x3a91));
  if (!tiles && age > 0) {
    const [run, rise] = [ridgeAtM - eavesAtM, y1 - y0];
    const slope = Math.hypot(run, rise);
    tinWear(w, { at: (x, t) => { const [y, z] = on(t); return [x, y - 0.007, z]; }, facing: [0, run / slope, rise / slope] }, p.x0, p.x1, slope, rolls, age - 1, worn);
  }
  // Damp at the foot of its walls, and a crack in the plaster over a window.
  if (age === 2) {
    for (const [s, e] of solid) {
      const [x0, x1] = span(p, s, e);
      if (x1 - x0 > 0.4) raggedBand(w, wallOf(frontM), x0 + 0.06, x1 - 0.06, floor, floor + 0.1, 5, 'mossDark', worn);
    }
    crack(w, wallOf(frontM), at(p, 3), floor + 2.1, -1.2, 0.5, 0.012, 'plasterLow', worn);
  }
  // The clock beside the passage, at ten past four; and the box for used tickets on its post.
  const [cx, cy] = [at(p, STATION_EXIT_OFFSET_M + 0.97), floor + 1.98];
  clockAt(w, cx, cy, frontM - 0.08);
  const box = at(p, STATION_EXIT_OFFSET_M - 0.92);
  w.box(box - 0.02, box + 0.02, floor, floor + 0.8, frontM - 0.3, frontM - 0.26, dark, SIDES);
  w.box(box - 0.13, box + 0.13, floor + 0.8, floor + 1.06, frontM - 0.38, frontM - 0.18, swatch('wagonGreen'), STANDING);
  // Its lid, the slot, and a plate that says what it is for.
  w.box(box - 0.145, box + 0.145, floor + 1.045, floor + 1.075, frontM - 0.395, frontM - 0.17, dark, ['front', 'left', 'right', 'top']);
  front(w, box - 0.1, box + 0.1, floor + 0.835, floor + 0.93, frontM - 0.383, paintCell('cabinet'));
  for (const [x0, x1, y] of [[-0.075, 0.075, 0.895], [-0.06, 0.05, 0.86]] as const) front(w, box + x0, box + x1, floor + y, floor + y + 0.014, frontM - 0.385, dark);
  front(w, box - 0.08, box + 0.08, floor + 0.965, floor + 0.99, frontM - 0.384, swatch('tyre'));
}

// The old goods wagon.

/** A wagon's paint, from its station's frames, which go with it. */
const WAGON_PAINT: Readonly<Record<FramePaint, Swatch>> = { cream: 'wagonRed', green: 'wagonGreen', blue: 'wagonBlue', brown: 'wagonRed' };
const DOOR_HALF_M = 0.62;
/** The windows' middles from the wagon's, their half width, sill and head from its floor (m). */
const WAGON_WINDOWS = [-1.85, 1.85] as const;
const WAGON_PANE = [0.42, 1.0, 1.68] as const;
/** The same of the small pane high in its door; and how wide the frame round any of them is (m). */
const WAGON_DOOR_PANE = [0.26, 1.12, 1.6] as const;
const WAGON_RIM = 0.05;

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
  // Inside: dark, with a bench along its far wall. Its walls end at the eaves, behind the board over the doorway: the roof comes down to them there.
  front(w, m - DOOR_HALF_M, m + DOOR_HALF_M, floor + 0.14, eaves, l0 + 0.5, swatch('timber'));
  level(w, m - DOOR_HALF_M, m + DOOR_HALF_M, l0 + 0.05, l0 + 0.5, floor + 0.145, swatch('timberGrey'));
  for (const s of [-1, 1]) across(w, m + s * DOOR_HALF_M, -s, l0 + 0.05, l0 + 0.5, floor + 0.14, eaves, swatch('timberDark'));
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
    front(w, x - half - WAGON_RIM, x + half + WAGON_RIM, floor + sill - WAGON_RIM, floor + head + WAGON_RIM, l0 + 0.035, paintCell('railing'));
    glazing(w, x - half, x + half, floor + sill, floor + head, l0 + 0.032, 0.14);
    front(w, x - 0.018, x + 0.018, floor + sill, floor + head, l0 + 0.022, paintCell('railing'));
  }
  // A small pane high in the door, in a frame like theirs.
  const [small, low, high] = WAGON_DOOR_PANE;
  front(w, door - small - WAGON_RIM, door + small + WAGON_RIM, floor + low - WAGON_RIM, floor + high + WAGON_RIM, l0 - 0.017, paintCell('railing'));
  glazing(w, door - small, door + small, floor + low, floor + high, l0 - 0.02, 0.14);
  if (p.style.age === 2) {
    const worn = createRandom(hash(p.segment >>> 0, 0x3a92));
    // Its paint has flaked from it in places, down to the undercoat and to rust, on its door too.
    for (let tries = 0, flakes = 0; tries < 60 && flakes < 8; tries++) {
      const x = worn.range(p.x0 + 0.3, p.x1 - 0.3);
      const [rx, ry] = [worn.range(0.05, 0.16), worn.range(0.05, 0.15)];
      // As far as a stain may reach (agedMesh.ts), clear of the doorway, the door's edges and every window with its frame.
      const [reach, up] = [rx * 1.3, ry * 1.1];
      const y = floor + worn.range(0.4, 1.75);
      const onDoor = Math.abs(x - door) < DOOR_HALF_M;
      if (Math.abs(x - m) < DOOR_HALF_M + reach + 0.02 || Math.abs(Math.abs(x - door) - DOOR_HALF_M) < reach + 0.03 || WAGON_WINDOWS.some((c) => Math.abs(x - m - c) < half + WAGON_RIM + reach + 0.02)) continue;
      if (onDoor && Math.abs(x - door) < small + WAGON_RIM + reach + 0.02 && y + up > floor + low - WAGON_RIM - 0.02 && y - up < floor + high + WAGON_RIM + 0.02) continue;
      flakes++;
      // Over the pale band as well as the boards: never in its plane, where the two would tear.
      const face = onDoor ? l0 - 0.01 : l0 + 0.05;
      stain(w, wallOf(face, 0.011), x, y, reach, up, flakes % 3 ? 'undercoat' : 'rust', worn);
      if (flakes % 3 === 1) blot(w, wallOf(face, 0.014), x, y - ry * 0.3, rx * 0.55, ry * 0.5, 'rust', worn);
    }
    raggedBand(w, wallOf(l0 - 0.05, 0.004), p.x0 + 0.05, p.x1 - 0.05, eaves, eaves - 0.045, 14, 'rust', worn);
  }
  // Rust along its foot, up from where the wet stands.
  const rng = createRandom(hash(p.segment >>> 0, 0x3a90));
  for (const [x0, x1] of [[p.x0 + 0.06, m - DOOR_HALF_M - 0.02], [m + DOOR_HALF_M + 0.02, p.x1 - 0.06]] as const) {
    raggedBand(w, wallOf(l0 + 0.02), x0, x1, floor + 0.14, floor + 0.25, 9, 'rust', rng);
    raggedBand(w, wallOf(l0 + 0.02, 0.007), x0, x1, floor + 0.14, floor + 0.19, 9, 'rustDark', rng);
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

/** What hangs on its wall and what the years have done to it: a clock, and rain down its roof's edge, cracks and moss. */
export function blockFittings(w: TrimWriter, p: StationProp): void {
  const { x0, x1, bottom, top, lateral0: l0, lateral1: l1 } = p;
  const { age, clock, side } = p.style;
  const k = l1 - 0.12;
  if (clock) clockAt(w, mid(p) + side * 1.1, bottom + 1.6, k - 0.05, 0.19);
  if (age === 0) return;
  const rng = createRandom(hash(p.segment >>> 0, 0x3a93));
  for (let i = 0; i < 2 + 2 * age; i++) {
    const [x, half] = [rng.range(x0 + 0.3, x1 - 0.3), rng.range(0.05, 0.22)];
    raggedBand(w, wallOf(l0), x - half, x + half, top, top - rng.range(0.07, 0.19), 3, 'damp', rng);
  }
  const wall = wallOf(k);
  for (let i = 0; i < age; i++) crack(w, wall, rng.range(x0 + 0.8, x1 - 0.8), top - 0.25, -Math.PI / 2, rng.range(0.4, 0.8), 0.014, 'plasterLow', rng);
  for (const x of [x0 + 0.22, x1 - 0.22]) raggedBand(w, wallOf(l0 + 0.42), x - 0.08, x + 0.08, bottom, bottom + 0.12 * age, 2, 'mossDark', rng);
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
  const { age, benchPaint } = p.style;
  for (const [i, [l0, l1]] of ([[0.02, 0.2], [0.215, 0.4]] as const).entries()) {
    w.box(p.x0, p.x1, y - 0.06, y, p.lateral0 + l0, p.lateral0 + l1, age > 0 ? oldSlat(benchPaint, p.x1 - p.x0, i) : swatch('timberGrey'), STANDING);
  }
  // An old one has its back still: two slats on posts.
  if (age > 0) {
    for (const [i, h] of [0.2, 0.36].entries()) w.box(p.x0, p.x1, y + h - 0.055, y + h + 0.055, p.lateral0 + 0.4, p.lateral0 + 0.425, oldSlat(benchPaint, p.x1 - p.x0, i + 2), STANDING);
    for (const x of [-1, 1]) w.box(m + x * 0.62 - 0.03, m + x * 0.62 + 0.03, p.bottom, y + 0.4, p.lateral0 + 0.425, p.lateral0 + 0.45, swatch('timberGrey'), STANDING);
  }
  for (const x of [-1, 1]) {
    const c = m + x * (STATION_BENCH_LENGTH_M / 2 - 0.22);
    w.box(c - 0.045, c + 0.045, p.bottom, y - 0.06, p.lateral0 + 0.08, p.lateral0 + 0.34, swatch('timber'), SIDES);
  }
  w.box(p.x0 + 0.22, p.x1 - 0.22, p.bottom + 0.16, p.bottom + 0.21, p.lateral0 + 0.18, p.lateral0 + 0.23, swatch('timber'), ['front', 'top']);
}

const COATS: Readonly<Record<NonNullable<StationLook['cat']>, CatName>> = { ginger: 'catGinger', black: 'catBlack', white: 'catWhite', grey: 'catGrey' };

/** A cat asleep, curled with its chin on its paws and its tail round them. */
export function cat(w: TrimWriter, p: StationProp): void {
  if (p.style.cat) catAt(w, COATS[p.style.cat], p.x0, p.x1, p.bottom, p.top - p.bottom, p.lateral0 + 0.05, p.style.side < 0);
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
    const [l0, l1, y0, y1] = [p.lateral0 + 0.06, p.lateral1 - 0.04, p.bottom, p.top - HEDGE_LOOSE_M];
    w.box(a, b, y0, y1, l0, l1, swatch('hedge'), ['front', 'top']);
    // Its ends are leaves too: a piece of its front between two lobes of its crown, at its own scale up and down, and across
    // as narrow as it is seen from the train; and under the platform, where it is all shade, its foot's last row.
    // Its normal is turned a little to the train: as a wall seen along it, it would shine with the sky. No farther, or a sun
    // behind the face would light it, and draw its own shadow over it in stripes.
    const cell = plantCell('hedge');
    const v = (y: number): number => cell.v0 + ((cell.v1 - cell.v0) * Math.max(y - HEDGE_FOOT_M, 0)) / (p.top - HEDGE_FOOT_M);
    const u0 = cell.u0 + (cell.u1 - cell.u0) * 0.24;
    const u1 = u0 + ((cell.u1 - cell.u0) * (l1 - l0) * 0.4) / HEDGE_PICTURE_M;
    for (const e of ends) for (const [from, to] of [[y0, HEDGE_FOOT_M], [HEDGE_FOOT_M, y1]] as const) across(w, e === 'left' ? a : b, e === 'left' ? -1 : 1, l0, l1, from, to, { u0, u1, v0: v(from), v1: v(to) }, [e === 'left' ? -0.9 : 0.9, 0.1, Math.sqrt(0.18)]);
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

/** How far either side of the stop the plants along the back are cut finely (m): a little more than the window shows of them there. */
const DRAWN_WHOLE_M = 7.5;
/** How long a piece of hedge its picture is (m): fronts/layout.ts, `hedge`. */
const HEDGE_PICTURE_M = 1.08;
/** Where that picture's foot is: under the platform's edge (m). */
const HEDGE_FOOT_M = PLATFORM_HEIGHT_M - 0.05;
/** How far a hedge's loose top stands over its clipped body (m). */
const HEDGE_LOOSE_M = 0.14;

const SALT_BACK = 0x6b2d;
/** Every multiple of `step` along the line (world m) within a prop's length here, chunk-local, with a roll of its own. */
function eachStep(p: StationProp, start: number, seed: number, step: number, reach: number, visit: (x: number, rng: ReturnType<typeof createRandom>, near: boolean, k: number) => void): void {
  for (let k = Math.ceil((start + p.x0) / step); ; k++) {
    const x = k * step - start;
    if (x >= p.x1) return;
    visit(x, createRandom(hash(seed, k, SALT_BACK)), Math.abs(x - p.stopX) < reach, k);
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
  // The hedge's own, its leaves, are among what casts none (bedFlowers): its body does.
  if (back === 'hedge') return;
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

/**
 * The hedge's leaves over its body, up to the uneven top it has after the shears: one picture after another along it,
 * which go on into each other, two and two drawn a little longer and shorter, so that its lobes keep no beat. Its real ends run out in leaves.
 */
function hedgeLeaves(w: TrimWriter, p: StationProp, start: number, length: number, seed: number): void {
  const height = p.top - HEDGE_FOOT_M;
  const pair = 2 * HEDGE_PICTURE_M;
  // Higher and lower along it, over lengths that never fall in with the picture's.
  const swell = (x: number): number => 0.955 + 0.027 * Math.sin((start + x) * 1.31) + 0.018 * Math.sin((start + x) * 2.23 + 1);
  eachStep({ ...p, x0: p.x0 - pair }, start, seed, pair, DRAWN_WHOLE_M, (x, rng, near) => {
    const middle = x + HEDGE_PICTURE_M * rng.range(0.78, 1.22);
    for (const [x0, x1] of [[x, middle], [middle, x + pair]] as const) {
      const [from, to] = [Math.max(x0, p.x0), Math.min(x1, p.x1)];
      if (to - from < 1e-3) continue;
      const place = { x0, x1, from, to, foot: HEDGE_FOOT_M, height, lateral: p.lateral0 + 0.04, lean: 0.015, swell, far: !near };
      clumpAt(w, 'hedge', place);
      if (from === p.x0 && p.x0 > 0) clumpEnd(w, 'hedge', place, from, -1, 0.04);
      if (to === p.x1 && p.x1 < length) clumpEnd(w, 'hedge', place, to, 1, 0.04);
    }
  });
}

/** What grows at a station by the season (#363): summer's own, a plain border in its place and no morning glory, or nothing but the soil. A hedge stays. */
export const PLANTED = { spring: 'plain', summer: 'summers', autumn: 'plain', winter: 'bare' } as const satisfies Readonly<Record<Season, string>>;

/** Low leaves behind all that grows in a bed, the upper part of the hedge's picture in longer pieces: no gap between two clumps goes down to the soil. */
function lowLeaves(w: TrimWriter, p: StationProp, start: number, length: number, soil: number, high: number): void {
  const { u0, u1, v0, v1 } = plantCell('hedge');
  const l = p.lateral0 + 0.52;
  const piece = 2 * HEDGE_PICTURE_M;
  const [a, b] = [p.x0 > 0 ? p.x0 + 0.2 : p.x0, p.x1 < length ? p.x1 - 0.2 : p.x1];
  for (let k = Math.floor((start + a) / piece); k * piece - start < b; k++) {
    const x = k * piece - start;
    const [from, to] = [Math.max(x, a), Math.min(x + piece, b)];
    const u = (at: number): number => u0 + ((u1 - u0) * (at - x)) / piece;
    const [low, top] = [v0 + (v1 - v0) * 0.5, v0 + (v1 - v0) * 0.93];
    w.quad([[from, soil, -l], [to, soil, -l], [to, soil + high, -l], [from, soil + high, -l]], [[u(from), low], [u(to), low], [u(to), top], [u(from), top]], [0, 0, 1], [0, 0.8, 0.6]);
  }
}

/** Clumps in a bed by turns nearer and farther, so that the round edge of one falls over the next: `step` apart where the window shows them at the stop, and up to `sparse` apart along the rest, which it only passes (null: none there). */
function moundOverMound(p: StationProp, start: number, seed: number, step: number, sparse: number | null, visit: Parameters<typeof eachStep>[5]): void {
  const off = (x: number): number => Math.abs(x - p.stopX);
  eachStep(p, start, seed, step, DRAWN_WHOLE_M, (x, rng, near, k) => near && visit(x, rng, near, k));
  eachStep(p, start, seed, step * 1.25, STATION_BACKS.plantedM, (x, rng, near, k) => near && off(x) >= DRAWN_WHOLE_M && visit(x, rng, false, k));
  if (sparse) eachStep(p, start, seed, sparse, STATION_BACKS.plantedM, (x, rng, near, k) => !near && visit(x + rng.range(-0.25, 0.25), rng, false, k));
}

/** What grows in the bed, in full where the window shows it, and sparser along the rest; and a hedge's leaves. */
export function bedFlowers(w: TrimWriter, p: StationProp, start: number, length: number, seed: number): void {
  if (p.style.back === 'hedge') return hedgeLeaves(w, p, start, length, seed);
  if (p.style.back !== 'brick' || w.planted === 'bare') return;
  const soil = PLATFORM_HEIGHT_M + STATION_BACKS.brick.heightM - 0.08;
  const kind = w.planted === 'plain' ? 'mixed' : p.style.flowers;
  const room = (kind === p.style.flowers ? p.top : PLATFORM_HEIGHT_M + STATION_BACKS.brick.plantsM[kind]) - soil;
  const inside = (x: number, half: number): boolean => x - half > p.x0 && x + half < p.x1;
  lowLeaves(w, p, start, length, soil, kind === 'sunflowers' ? 0.26 : room * 0.38);
  if (kind === 'sunflowers') {
    eachStep(p, start, seed, 0.6, DRAWN_WHOLE_M, (at0, rng, close, k) => {
      const x = at0 + rng.range(-0.12, 0.12);
      if (!inside(x, 0.26) || (!close && rng.next() > (Math.abs(at0 - p.stopX) < STATION_BACKS.plantedM ? 0.7 : 0.2))) return;
      const stem = p.lateral0 + rng.range(0.3, 0.5);
      const bud = close && k % 5 === 2;
      const h = room * (bud ? rng.range(0.5, 0.62) : rng.range(0.62, 0.86));
      const y = soil + h;
      sheet(w, [[x - 0.016, soil, -stem], [x + 0.016, soil, -stem], [x + 0.012, y, -stem], [x - 0.012, y, -stem]], swatch('hedge'), [0, 0, 1]);
      // Larger towards its foot, by turns to either side.
      const side = rng.next() < 0.5 ? 1 : -1;
      for (const [t, s] of close ? ([[0.36, 1], [0.54, -1], [0.72, 1]] as const) : ([[0.5, 1]] as const)) {
        sunflowerLeafAt(w, x, soil + h * t + rng.range(-0.02, 0.02), stem - 0.012, side * s > 0 ? 1 : -1, 0.3 - 0.18 * t + rng.range(-0.02, 0.02), close);
      }
      if (bud) return budAt(w, x, y + 0.02, stem - 0.035, 0.07);
      // Every third looks aside a little, towards the stop.
      sunflowerAt(w, x, y, stem - 0.035, rng.range(0.14, 0.185), close, k % 3 === 0 ? (x < p.stopX ? 1 : -1) * rng.range(0.4, 0.6) : 0);
    });
    // What they come up out of, where they are looked at.
    return eachStep(p, start, seed + 1, 0.84, DRAWN_WHOLE_M, (x, rng, near, k) => {
      if (near && inside(x, 0.5)) clumpAt(w, 'border', { x0: x - 0.5, x1: x + 0.5, foot: soil, height: 0.5 * rng.range(0.9, 1.1), lateral: p.lateral0 + (k % 2 === 0 ? 0.2 : 0.27), lean: 0.06, flip: rng.next() < 0.5, far: true });
    });
  }
  const hydrangeas = kind === 'hydrangeas';
  const half = hydrangeas ? 0.4 : 0.5;
  // Along the rest a sunflower bed has the low leaves alone: the few that stand there in summer are less of a mesh than its mounds.
  const sparse = hydrangeas ? 1 : p.style.flowers === 'sunflowers' ? null : 2;
  moundOverMound(p, start, seed, hydrangeas ? 0.58 : 0.72, sparse, (x, rng, near, k) => {
    if (!inside(x, half)) return;
    const violet = hydrangeas && rng.next() < 0.4;
    clumpAt(w, hydrangeas ? (violet ? 'hydrangeaViolet' : 'hydrangeaBlue') : 'border', {
      x0: x - half,
      x1: x + half,
      foot: soil,
      height: room * rng.range(0.84, 1),
      lateral: p.lateral0 + (k % 2 === 0 ? 0.22 : 0.33) + rng.range(-0.02, 0.02),
      lean: 0.08,
      flip: rng.next() < 0.5,
      far: !near,
    });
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
  const h = p.top;
  // The slot under its lip, and the plate: a red head and the hours in lines.
  front(w, x - 0.1, x + 0.1, h * 0.685, h * 0.715, l - 0.004, swatch('tyre'));
  w.box(x - 0.12, x + 0.12, h * 0.715, h * 0.735, l - 0.05, l + 0.03, swatch('postRed'), ['front', 'bottom', 'top', 'left', 'right']);
  front(w, x - 0.085, x + 0.085, h * 0.4, h * 0.6, l - 0.004, paintCell('cabinet'));
  front(w, x - 0.07, x + 0.07, h * 0.56, h * 0.585, l - 0.008, swatch('postRed'));
  for (const [at, x1] of [[0.525, 0.07], [0.49, 0.05], [0.455, 0.062], [0.42, 0.03]] as const) front(w, x - 0.07, x + x1, h * at, h * (at + 0.012), l - 0.008, swatch('tyre'));
}

export function parkedCar(w: TrimWriter, p: StationCarProp): void {
  const [x, z, to] = [mid(p), -(p.lateral0 + p.lateral1) / 2, p.heading];
  vehicleQuads(p.car, (corners, paint, facing) => {
    const place = (c: V3): V3 => [x + c[0] * to, c[1], z + c[2] * to];
    const placed: [V3, V3, V3, V3] = [place(corners[0]), place(corners[1]), place(corners[2]), place(corners[3])];
    sheet(w, placed, swatch(paint), [facing[0] * to, facing[1], facing[2] * to]);
  });
}
