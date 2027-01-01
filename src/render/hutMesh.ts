import { HUT } from '../config';
import type { StationHutProp } from '../world/stations';
import { bandCell, frontCell, frontPart, NOTICE_PANEL_M, paintCell, STATION_TILE_M, swatchCell, type AtlasCell, type PaintCell } from './stationAtlas';
import { createRandom, hash } from '../sim/random';
import { clockAt, oldBoards, oldSlat } from './agedMesh';
import { dripLine, tinWear } from './wearMesh';
import { SNOW_EDGE_U } from './snow';
import { pane, rim, SIDES, STANDING, type Face, type TrimWriter, type V3 } from './stationMesh';

/*
 * The waiting hut on the platform across a passing loop (world/stations.ts, kind 'hut'), as quads
 * over the station's atlas: lapped boards on a painted frame, windows with their bars in the back
 * and the sides, a ridged roof of seamed sheet metal whose near slope shows over the eaves, and
 * inside a seat with two cushions, a glazed case of notices and a bin. `hutFrame` is what an outline
 * draws round, `hutBoards` what else casts a shadow, `hutFittings` the rest, as render/stationMesh.ts
 * writes every prop. The eye is a little lower than the eaves, so what lies under the roof behind the front's
 * head is hidden by it, and is left out: rafters and the gables' insides. Positions are in the chunk's frame, laterals from the platform's own track.
 */

/** The paints of a hut by its roof: the roof, and the frame that goes with it. */
const PAINTS: Readonly<Record<StationHutProp['look']['roof'], { roof: PaintCell; frame: PaintCell }>> = {
  brown: { roof: 'purlin', frame: 'noticeFrame' },
  green: { roof: 'noticeFrame', frame: 'rafter' },
  blue: { roof: 'bin', frame: 'rafter' },
};

/** Whether it is old (#300): of upright boards the weather has turned grey, its frame bare, its roof rusty, and a bench in old paint in it. */
const isOld = (p: StationHutProp): boolean => p.style.age > 0;
/** The paint of its frame, and of its windows' and its roof's edges. */
const frameOf = (p: StationHutProp): AtlasCell => (isOld(p) ? swatchCell('timberGrey') : paintCell(PAINTS[p.look.roof].frame));
const trimOf = (p: StationHutProp): AtlasCell => (isOld(p) ? swatchCell('bareWood') : paintCell('rafter'));

const POST_M = 0.1;
/** How thick the roof reads at its eaves, and its fascia's height (m). */
const ROOF_M = 0.06;
const FASCIA_M = 0.13;
/** A board of the walls, and the shadow under each board's lap (m). */
const BOARD_M = 0.22;
const LAP_M = 0.022;
/** The roof's bays between its seams. */
const BAYS = 9;

/** The hut's own measures, from its prop: its walls' ends, front and back, and its roof's ridge. */
function shape(p: StationHutProp) {
  const { inset } = HUT;
  const eaves = p.bottom + HUT.eavesM;
  return {
    middle: (p.x0 + p.x1) / 2,
    a: p.x0 + inset.end,
    b: p.x1 - inset.end,
    front: p.lateral0 + inset.front,
    back: p.lateral1 - inset.back,
    wall: p.bottom + HUT.wallM,
    sill: p.bottom + HUT.window.sill,
    head: p.bottom + HUT.window.head,
    eaves,
    ridge: p.top - 0.03,
    ridgeAt: (p.lateral0 + p.lateral1) / 2,
  };
}

/** How much thicker than its sheets, and how far out over them, the snow of winter lies on a roof's edges (m). */
const SNOWED = { deepM: 0.1, outM: 0.04 } as const;
/** A flat paint of what carries snow in winter though it stands upright: a roof's edges (snow.ts). */
const snowy = (w: TrimWriter, cell: AtlasCell): AtlasCell => (w.planted === 'bare' ? { ...cell, u0: cell.u0 + SNOW_EDGE_U, u1: cell.u1 + SNOW_EDGE_U } : cell);
/** One paint, flat: a cell's middle on every corner. */
const flat = (cell: AtlasCell): AtlasCell => {
  const u = (cell.u0 + cell.u1) / 2;
  const v = (cell.v0 + cell.v1) / 2;
  return { u0: u, u1: u, v0: v, v1: v };
};

/** Where a wall stands: across the line's direction at a lateral (its face towards the track or away), or along it at an `x`. */
type Plane = { readonly lateral: number; readonly facing: 1 | -1 } | { readonly x: number; readonly facing: 1 | -1 };

/** Call `lay` for every board of a wall from `y0` up to `y1`, counted from the platform so that boards run on past a window. */
function eachBoard(foot: number, y0: number, y1: number, lay: (from: number, to: number, k: number) => void): void {
  for (let k = Math.round((y0 - foot) / BOARD_M); ; k++) {
    const from = Math.max(foot + k * BOARD_M, y0);
    const to = Math.min(foot + (k + 1) * BOARD_M, y1);
    if (to - from < 0.01) return;
    lay(from, to, k);
  }
}

/** A quad on a wall's plane, `s0`–`s1` along it (x, or lateral on a side wall), `out` proud of it. */
function onWall(w: TrimWriter, at: Plane, s0: number, s1: number, y0: number, y1: number, out: number, cell: AtlasCell): void {
  const { u0, u1, v0, v1 } = cell;
  const uvs = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]] as const;
  if ('x' in at) {
    const x = at.x + at.facing * out;
    w.quad([[x, y0, -s0], [x, y0, -s1], [x, y1, -s1], [x, y1, -s0]], uvs, [at.facing, 0, 0]);
  } else {
    const z = -at.lateral + at.facing * out;
    w.quad([[s0, y0, z], [s1, y0, z], [s1, y1, z], [s0, y1, z]], uvs, [0, 0, at.facing]);
  }
}

/** The upright boards of an old one's. */
function upright(w: TrimWriter, foot: number, at: Plane, s0: number, s1: number, y0: number, y1: number): void {
  oldBoards(w, 'x' in at ? { at: (l, y) => [at.x, y, -l], facing: [at.facing, 0, 0] } : { at: (x, y) => [x, y, -at.lateral], facing: [0, 0, at.facing] }, s0, s1, y0, y1, foot);
}

/** The lapped boards of a stretch of wall: each its own piece of the grain. */
function boards(w: TrimWriter, foot: number, at: Plane, s0: number, s1: number, y0: number, y1: number): void {
  const wood = bandCell('wood');
  eachBoard(foot, y0, y1, (from, to, k) => {
    const u0 = (k * 0.37 + s0 * 0.21) % 1;
    onWall(w, at, s0, s1, from, to, 0, { ...wood, u0, u1: u0 + (s1 - s0) / STATION_TILE_M });
  });
}

/** The shadow under each of their laps. */
function laps(w: TrimWriter, foot: number, at: Plane, s0: number, s1: number, y0: number, y1: number): void {
  eachBoard(foot, y0, y1, (from, _, k) => {
    if (k > 0) onWall(w, at, s0, s1, from, from + LAP_M, 0.004, flat(paintCell('frame')));
  });
}

type WallRun = readonly [at: Plane, s0: number, s1: number, y0: number, y1: number];

/** Every stretch of boarding: the back wall round its two windows, the sides under and over theirs, and half the front where it is boarded. */
function wallRuns(p: StationHutProp): WallRun[] {
  const { a, b, front, back, wall, sill, head, middle } = shape(p);
  const runs: WallRun[] = [];
  const rear: Plane = { lateral: back, facing: 1 };
  runs.push([rear, a, b, p.bottom, sill], [rear, a, b, head, wall + 0.12]);
  for (const [s0, s1] of [[a, a + 0.3], [middle - 0.74, middle + 0.74], [b - 0.3, b]] as const) runs.push([rear, s0, s1, sill, head]);
  for (const [x, facing] of [[a, 1], [a, -1], [b, 1], [b, -1]] as const) {
    const side: Plane = { x: x === a ? (facing > 0 ? a + 0.05 : a) : facing > 0 ? b : b - 0.05, facing };
    runs.push([side, front, back, p.bottom, sill], [side, front, back, head, wall]);
    runs.push([side, back - 0.2, back, sill, head]);
  }
  if (p.look.halfOpen) {
    const [s0, s1] = p.look.side > 0 ? [middle, b] : [a, middle];
    // Its inside is behind it from every seat.
    const near: Plane = { lateral: front, facing: 1 };
    runs.push([near, s0, s1, p.bottom, sill], [near, s0, s1, head, wall]);
  }
  return runs;
}

/** Bars across a window on a wall: its frame's sill and head, and panes between them, `n` along and two up. */
function bars(w: TrimWriter, p: StationHutProp, along: 'x' | 'lateral', at: number, s0: number, s1: number, n: number, cell: AtlasCell): void {
  const { sill, head } = shape(p);
  // The faces that show: towards the track, or both ways along the line.
  const shown: readonly Face[] = along === 'x' ? ['front'] : ['left', 'right'];
  const box = (from: number, to: number, y0: number, y1: number, half: number, more: readonly Face[] = []): void =>
    along === 'x' ? w.box(from, to, y0, y1, at - half, at + half, cell, [...shown, ...more]) : w.box(at - half, at + half, y0, y1, from, to, cell, [...shown, ...more]);
  box(s0, s1, sill - 0.02, sill + 0.045, 0.045, ['top']);
  box(s0, s1, head - 0.035, head + 0.02, 0.035);
  const mid = sill + (head - sill) * 0.52;
  box(s0, s1, mid - 0.016, mid + 0.016, 0.014);
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    const half = i === 0 || i === n ? 0.026 : 0.016;
    box(s - half, s + half, sill, head, 0.02);
  }
}

/** What an outline draws round: the frame's posts and beams, the roof with its edges, and the seat. */
export function hutFrame(w: TrimWriter, p: StationHutProp): void {
  const { a, b, front, back, wall, eaves, ridge, ridgeAt, middle } = shape(p);
  const paints = PAINTS[p.look.roof];
  const frame = frameOf(p);
  const roof = paintCell(paints.roof);
  const trim = trimOf(p);
  const old = isOld(p);
  const half = POST_M / 2;
  // Posts at the corners, and in the middle where half the front is boarded; a head over the front with a brace into it at each open corner.
  for (const x of p.look.halfOpen ? [a + half, middle, b - half] : [a + half, b - half]) {
    w.box(x - half, x + half, p.bottom, wall, front - half, front + half, frame, SIDES);
    w.box(x - half - 0.03, x + half + 0.03, p.bottom, p.bottom + 0.1, front - half - 0.03, front + half + 0.03, paintCell('kerb'), STANDING);
  }
  w.box(p.x0 + 0.06, p.x1 - 0.06, wall - 0.1, wall + 0.05, front - half - 0.01, front + half, frame, SIDES);
  const open: (readonly [x: number, to: 1 | -1])[] = p.look.halfOpen ? (p.look.side > 0 ? [[a + half, 1], [middle, -1]] : [[middle, 1], [b - half, -1]]) : [[a + half, 1], [b - half, -1]];
  for (const [x, to] of open) {
    const reach = 0.17;
    w.beam([x + to * reach, wall - 0.1 - reach, -front], [0.036, -to * 0.036, 0], [to * reach, reach, 0], [0, 0, 0.035], frame, ['front', 'left', 'right']);
  }
  // The roof: both slopes, their undersides over the inside, and its ends.
  const { x0, x1 } = p;
  const slope = (l0: number, facing: 1 | -1): void => {
    const lift: V3 = [0, 1, facing * 0.6];
    for (let i = 0; i < (facing > 0 ? BAYS : 1); i++) {
      const n = facing > 0 ? BAYS : 1;
      const [s, e] = [x0 + ((x1 - x0) * i) / n, x0 + ((x1 - x0) * (i + 1)) / n];
      const [u0, u1] = i % 2 ? [roof.u1, roof.u0] : [roof.u0, roof.u1];
      w.quad([[s, eaves + ROOF_M, -l0], [e, eaves + ROOF_M, -l0], [e, ridge, -ridgeAt], [s, ridge, -ridgeAt]], [[u0, roof.v0], [u1, roof.v0], [u1, roof.v1], [u0, roof.v1]], lift);
    }
    const under = flat(trim);
    const uv = [under.u0, under.v0] as const;
    w.quad([[x0, eaves, -l0], [x1, eaves, -l0], [x1, ridge - ROOF_M, -ridgeAt], [x0, ridge - ROOF_M, -ridgeAt]], [uv, uv, uv, uv], [0, -1, 0]);
  };
  slope(p.lateral0, 1);
  slope(p.lateral1, -1);
  // The eaves: the sheets' edge over a fascia board; and the ridge's cap.
  const [deep, over] = w.planted === 'bare' ? [SNOWED.deepM, SNOWED.outM] : [0, 0];
  w.box(x0 - over, x1 + over, eaves, eaves + ROOF_M + deep, p.lateral0 - 0.02 - over, p.lateral0 + 0.02, snowy(w, flat(roof)), SIDES);
  w.box(x0 + 0.02, x1 - 0.02, eaves - FASCIA_M + 0.04, eaves, p.lateral0 + 0.015, p.lateral0 + 0.05, trim, SIDES);
  w.box(x0 - 0.02, x1 + 0.02, ridge - 0.03, ridge + 0.03 + 0.6 * deep, ridgeAt - 0.08, ridgeAt + 0.08, snowy(w, flat(roof)), STANDING);
  // Bargeboards up the gables, and the boarding in them.
  for (const [x, out, face] of [[x0, -1, 'left'], [x1, 1, 'right']] as const) {
    for (const [l, to] of [[p.lateral0, 1], [p.lateral1, -1]] as const) {
      const rise = ridge - eaves - ROOF_M;
      const run = (ridgeAt - l) * to;
      w.beam([x + out * 0.012, (eaves + ridge) / 2 - 0.02, -(l + ridgeAt) / 2], [0.016, 0, 0], [0, 0.075, 0], [0, (-to * rise) / 2, run / 2], trim, [face, 'bottom']);
    }
  }
  // The seat: slats on two frames.
  const seat = HUT.seat;
  const y = p.bottom + seat.height;
  // Short enough to leave the bin its corner.
  const length = Math.min(seat.length, b - a - 0.82);
  const s0 = middle - length / 2;
  for (let i = 0; i < 3; i++) {
    const l = back - 0.06 - (seat.depth * (i + 0.5)) / 3;
    w.box(s0, s0 + length, y - 0.045, y, l - seat.depth * 0.15, l + seat.depth * 0.15, old ? oldSlat(p.style.benchPaint, length, i) : trim, i === 2 ? STANDING : ['top', 'left', 'right']);
  }
  // An old bench has a back, off the wall: under the windows' sills.
  if (old) for (const [i, h] of [0.17, 0.33].entries()) w.box(s0, s0 + length, y + h - 0.06, y + h + 0.06, back - 0.075, back - 0.045, oldSlat(p.style.benchPaint, length, i + 3), STANDING);
  for (const x of [s0 + 0.2, middle, s0 + length - 0.2]) w.box(x - 0.035, x + 0.035, p.bottom, y - 0.045, back - seat.depth, back - 0.1, frame, SIDES);
}

/** The boarded walls, their backs, and the gables over the side walls. */
export function hutBoards(w: TrimWriter, p: StationHutProp): void {
  const { a, b, front, back, wall, sill, head, eaves, ridge, ridgeAt } = shape(p);
  for (const [at, s0, s1, y0, y1] of wallRuns(p)) (isOld(p) ? upright : boards)(w, p.bottom, at, s0, s1, y0, y1);
  const outside: Plane = { lateral: back + 0.05, facing: -1 };
  const dark = flat(bandCell('wood'));
  for (const [y0, y1] of [[p.bottom, sill], [head, wall]] as const) onWall(w, outside, a, b, y0, y1, 0, dark);
  // The gable over each side wall, up to the roof's underside; its inside is hidden behind the front's head.
  const rise = (l: number): number => eaves + ((ridge - ROOF_M - eaves) * (l - p.lateral0)) / (ridgeAt - p.lateral0);
  const wood = bandCell('wood');
  for (const [x, facing] of [[a, -1], [b, 1]] as const) {
    const top: V3 = [x, ridge - ROOF_M, -ridgeAt];
    w.quad([[x, wall, -front], [x, wall, -back], top, [x, rise(front), -front]], [[0, wood.v0], [0.17, wood.v0], [0.1, wood.v1], [0, wood.v1]], [facing, 0, 0]);
  }
}

/** A cushion on the seat, its middle at `x` and `l`: plump, drawn in at its foot and rounded off to its top. */
function cushion(w: TrimWriter, x: number, y: number, l: number, cell: AtlasCell): void {
  const rings = [[0.185, 0], [0.205, 0.028], [0.19, 0.056], [0.13, 0.076]] as const;
  const { u0, v0 } = cell;
  const uvs = [[u0, v0], [u0, v0], [u0, v0], [u0, v0]] as const;
  const corners = ([r, h]: readonly [number, number]): V3[] => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sl]) => [x + sx * r, y + h, -(l + sl * r * 0.88)]);
  for (let i = 0; i + 1 < rings.length; i++) {
    const [low, high] = [corners(rings[i]!), corners(rings[i + 1]!)];
    const tilt = [-0.38, 0.47, 1.02][i]!;
    const [out, up] = [Math.cos(tilt), Math.sin(tilt)];
    for (const [k, nx, nz] of [[0, 0, 1], [1, 1, 0], [3, -1, 0]] as const) {
      const next = (k + 1) % 4;
      w.quad([low[k]!, low[next]!, high[next]!, high[k]!], uvs, [nx, 0.1, nz], [nx * out, up, nz * out]);
    }
  }
  const top = corners(rings[3]);
  w.quad([top[0]!, top[1]!, top[2]!, top[3]!], uvs, [0, 1, 0]);
}

/** The windows' bars, the boards' laps, the roof's seams, and what is inside: cushions, notices and a bin. */
export function hutFittings(w: TrimWriter, p: StationHutProp): void {
  const { a, b, front, back, eaves, ridge, ridgeAt, middle, sill } = shape(p);
  const paints = PAINTS[p.look.roof];
  const trim = trimOf(p);
  const old = isOld(p);
  // The laps' shadows, but on the inside of the side walls, where they are hardly seen.
  if (!old) for (const [at, s0, s1, y0, y1] of wallRuns(p)) if (!('x' in at) || at.facing === (at.x > middle ? 1 : -1)) laps(w, p.bottom, at, s0, s1, y0, y1);
  bars(w, p, 'x', back - 0.02, a + 0.3, middle - 0.74, 3, trim);
  bars(w, p, 'x', back - 0.02, middle + 0.74, b - 0.3, 3, trim);
  for (const x of [a + 0.025, b - 0.025]) bars(w, p, 'lateral', x, front + 0.05, back - 0.2, 2, trim);
  if (p.look.halfOpen) {
    const [s0, s1] = p.look.side > 0 ? [middle + 0.05, b - 0.1] : [a + 0.1, middle - 0.05];
    bars(w, p, 'x', front + 0.01, s0, s1, 4, trim);
  }
  // The roof's standing seams, which snow covers.
  const roof = flat(paintCell(paints.roof));
  for (let i = 0; w.planted !== 'bare' && i <= BAYS; i++) {
    const x = p.x0 + 0.02 + ((p.x1 - p.x0 - 0.04) * i) / BAYS;
    w.beam([x, (eaves + ROOF_M + ridge) / 2 + 0.012, -(p.lateral0 + ridgeAt) / 2], [0.016, 0, 0], [0, 0.022, 0], [0, (eaves + ROOF_M - ridge) / 2, (ridgeAt - p.lateral0) / 2], roof, ['left', 'right', 'top']);
  }
  if (old) {
    const rng = createRandom(hash(p.segment >>> 0, 0x4a7));
    const [run, rise] = [ridgeAt - p.lateral0, ridge - eaves - ROOF_M];
    const high = Math.hypot(run, rise);
    const slope = { at: (x: number, t: number): V3 => [x, eaves + ROOF_M + (ridge - eaves - ROOF_M) * t + 0.005, -(p.lateral0 + (ridgeAt - p.lateral0) * t)], facing: [0, run / high, rise / high] as V3 };
    tinWear(w, slope, p.x0, p.x1, high, BAYS, p.style.age, rng);
    dripLine(w, p, rng);
  }
  // Two cushions on the seat, one slid along it; on old paint none.
  const seat = p.bottom + HUT.seat.height;
  const l = back - 0.05 - HUT.seat.depth / 2;
  if (!old) for (const [at, cell] of [[-0.62, 'planter'], [0.35, 'bin']] as const) {
    const x = middle + at * p.look.side;
    cushion(w, x, seat, l, flat(paintCell(cell)));
  }
  // The timetable in a glazed case on the wall between the windows.
  const [width, height] = NOTICE_PANEL_M;
  const scale = 0.84;
  const y = sill + 0.02;
  const wide = (width * scale) / 2;
  // To one side of the wall's middle, where a clock hangs on its other, towards the board.
  const { clock, side } = p.style;
  const at = clock ? middle - side * 0.2 : middle;
  if (clock) clockAt(w, middle + side * 0.545, p.bottom + 1.66, back - 0.05, 0.165);
  pane(w, at - wide, at + wide, y, y + height * scale, back - 0.03, frontCell('noticeTrains'));
  rim(w, at - wide - 0.03, at + wide + 0.03, y - 0.03, y + height * scale + 0.03, back - 0.03, 0.02, 0.024, 0.014, paintCell('noticeFrame'));
  // A bin in the corner.
  const x = p.look.side > 0 ? b - 0.2 : a + 0.2;
  w.box(x - 0.16, x + 0.16, p.bottom, p.bottom + 0.52, back - 0.42, back - 0.1, paintCell('bin'), STANDING);
  w.box(x - 0.175, x + 0.175, p.bottom + 0.52, p.bottom + 0.57, back - 0.435, back - 0.085, paintCell('cabinet'), STANDING);
  pane(w, x - 0.158, x + 0.158, p.bottom + 0.005, p.bottom + 0.52, back - 0.42, frontPart('bin', [0, 106, 420, 684]));
}
