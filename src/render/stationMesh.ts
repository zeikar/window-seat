import { Vector4 } from 'three';
import {
  PLATFORM_BACK_LATERAL_M,
  PLATFORM_COPING_M,
  PLATFORM_KERB_HEIGHT_M,
  PLATFORM_KERB_WIDTH_M,
  PLATFORM_SLAB_M,
  PLATFORM_TACTILE_M,
  STATION_BENCH_DEPTH_M,
  STATION_BENCH_HEIGHT_M,
  STATION_BENCH_LENGTH_M,
  STATION_BENCH_SEAT_M,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_POST_INSET_M,
  STATION_BOARD_POST_RADIUS_M,
  STATION_BOARD_THICKNESS_M,
  STATION_BOARD_WIDTH_M,
  STATION_EXIT_WIDTH_M,
  STATION_GUTTER_DEPTH_M,
  STATION_GUTTER_DROP_M,
  STATION_GUTTER_WIDTH_M,
  STATION_LAMP_LENGTH_M,
  STATION_LAMP_POST_RADIUS_M,
  STATION_NOTICE_BOTTOM_M,
  STATION_PILLAR_LATERAL_M,
  STATION_PILLAR_SPACING_M,
  STATION_PILLARS,
  STATION_PLANTER_BOX_M,
  STATION_PURLIN_LATERALS,
  STATION_PURLIN_WIDTH_M,
  STATION_RAFTER_DEPTH_M,
  STATION_RAFTER_WIDTH_M,
  STATION_RAILING_POST_SPACING_M,
  STATION_RAILING_RAIL_HEIGHTS,
  STATION_RAILING_SIZE_M,
  STATION_ROOF_OVERHANG_M,
  STATION_ROOF_THICKNESS_M,
  STATION_SEAM_OVERLAP_M,
  STATION_SHEET_THICKNESS_M,
} from '../config';
import { VENDING_GLOW } from '../materials';
import { hash, hash01, createRandom } from '../sim/random';
import type { Season } from '../sim/season';
import type { ChunkDescription } from '../world/generate';
import { ownsPoint } from '../world/line';
import { panelVariant } from '../world/panels';
import { backGaps, roofSpan, roofTopAt, type StationProp, type StationPropKind } from '../world/stations';
import { hutBoards, hutFittings, hutFrame } from './hutMesh';
import {
  backBody,
  backFrame,
  bedFlowers,
  bicycles,
  bikeShed,
  blockBody,
  blockFittings,
  blockWalls,
  cat,
  FRAMES,
  houseFittings,
  houseFrame,
  houseWalls,
  parkedCar,
  plainBench,
  plainDeck,
  PLANTED,
  postBox,
  postBoxMarks,
  wagonBody,
  wagonFittings,
  yardGround,
} from './stationMakes';
import { potPlants, potsFrame } from './climberMesh';
import { oldSlat } from './agedMesh';
import { knollGate, knollGrass, knollGround, knollStair, knollWall } from './knollMesh';
import { backWear, boardWear, lampPostWear, platformWear } from './wearMesh';
import { greatBoughs, greatTreeBed, greatTrunk } from './greatTreeMesh';
import { machineBody, machineFront } from './fronts/machineMesh';
import { clumpAt, kindAt, PLANTER_KINDS } from './fronts/clumpMesh';
import { plantSize } from './fronts/layout';
import { LAND, lampU } from './surface';
import {
  bandCell,
  DECK_PANELS,
  DECK_SLAB_DEPTH_M,
  flatCell,
  frontCell,
  NOTICE_PANEL_M,
  paintCell,
  panelCell,
  STATION_PANELS,
  STATION_ATLAS_HEIGHT,
  STATION_TILE_M,
  swatchCell,
  SWATCH_PX,
  type AtlasCell,
} from './stationAtlas';

/*
 * A station chunk's props (world/stations.ts) as quads over the trim atlas (stationAtlas.ts, and stationMakes.ts
 * for what the makes of #195 stand on their platforms in place of the roof), all
 * in one mesh: its positions, normals and UVs, in the chunk's frame (`x` along the line, `y` up,
 * `z` = −lateral, so +z faces the track). `writeStation` writes the outlined pieces first, then
 * the other surfaces whose shadow shows, then the rest (laid surfaces, thin fittings and plants),
 * so the outline hull and the shadow maps draw the same vertices up to the counts it returns.
 * The eye rides 1.5 m over the platform, so faces nobody can see are left out: turned to the
 * ground or to what they stand against, and the tops of what is taller, the roof's among them.
 * What does face the eye also closes the piece's shadow, whose map draws the faces turned away
 * from the sun.
 *
 * Where a chunk edge cuts a station, long pieces (the rails, the beams) run on a little past it,
 * flush under the next chunk's, with no end face; and the surfaces laid in panels, whose
 * neighbours differ, have a strip of the joint's own dirt under the edge instead.
 */

export type V3 = readonly [number, number, number];
type Uv = readonly [number, number];

/** The most quads one chunk's station takes (a test builds many and checks). */
export const MAX_STATION_QUADS = 5900;

/** The faces of a box: towards the track, away from it, back and on along the line, up and down. */
export type Face = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
export const SIDES: readonly Face[] = ['front', 'left', 'right'];
export const STANDING: readonly Face[] = ['front', 'left', 'right', 'top'];
export const HUNG: readonly Face[] = ['front', 'left', 'right', 'bottom'];
const ALL: readonly Face[] = ['front', 'back', 'left', 'right', 'top', 'bottom'];

/** Fixed vertex arrays (four vertices a quad) and how many quads they hold now. */
export class TrimWriter {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly uv: Float32Array;
  count = 0;
  /** How much further out than its laterals say everything is written (m): a platform across a loop is laid out from its own track. */
  across = 0;
  /** What grows there now. */
  planted: (typeof PLANTED)[Season] = 'summers';
  /** Quads dropped for want of room (a test holds it at 0). */
  dropped = 0;

  constructor(readonly capacity: number) {
    this.position = new Float32Array(capacity * 12);
    this.normal = new Float32Array(capacity * 12);
    this.uv = new Float32Array(capacity * 8);
  }

  /** One quad (corners in order round it), wound to face along `facing`, shaded by its own normal, by `normal`, or round by one at each corner. */
  quad(corners: readonly [V3, V3, V3, V3], uvs: readonly [Uv, Uv, Uv, Uv], facing: V3, normal?: V3, round?: readonly [V3, V3, V3, V3]): void {
    if (this.count >= this.capacity) {
      this.dropped++;
      return;
    }
    const [a, b, c, d] = corners;
    // Across the diagonals, so a triangle (two corners the same) has its normal too.
    const ux = c[0] - a[0];
    const uy = c[1] - a[1];
    const uz = c[2] - a[2];
    const vx = d[0] - b[0];
    const vy = d[1] - b[1];
    const vz = d[2] - b[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const flip = nx * facing[0] + ny * facing[1] + nz * facing[2] < 0;
    const k = (flip ? -1 : 1) / (Math.hypot(nx, ny, nz) || 1);
    nx *= k;
    ny *= k;
    nz *= k;
    if (normal) {
      nx = normal[0];
      ny = normal[1];
      nz = normal[2];
    }
    const { position, normal: normals, uv } = this;
    let at = this.count * 12;
    let to = this.count++ * 8;
    // Number by number: a station is some five thousand of these, written in one go.
    for (let i = 0; i < 4; i++) {
      const from = flip ? (4 - i) % 4 : i;
      const [p, n, t] = [corners[from]!, round && round[from]!, uvs[from]!];
      position[at] = p[0];
      position[at + 1] = p[1];
      position[at + 2] = p[2] - this.across;
      normals[at] = n ? n[0] : nx;
      normals[at + 1] = n ? n[1] : ny;
      normals[at + 2] = n ? n[2] : nz;
      uv[to] = t[0];
      uv[to + 1] = t[1];
      at += 3;
      to += 2;
    }
  }

  /** An upright box: x0–x1 along the line, y0–y1 high, laterals l0–l1. A cell's foot is at a side's foot. */
  box(x0: number, x1: number, y0: number, y1: number, l0: number, l1: number, cell: AtlasCell, faces: readonly Face[] = ALL): void {
    this.beam([(x0 + x1) / 2, (y0 + y1) / 2, -(l0 + l1) / 2], [(x1 - x0) / 2, 0, 0], [0, (y1 - y0) / 2, 0], [0, 0, (l1 - l0) / 2], cell, faces);
  }

  /** A box about `c` with half-axes `ax` (its right, +x or so), `ay` (its top) and `az` (its front). */
  beam(c: V3, ax: V3, ay: V3, az: V3, cell: AtlasCell, faces: readonly Face[]): void {
    const at = (i: number, j: number, k: number): V3 => [
      c[0] + i * ax[0] + j * ay[0] + k * az[0],
      c[1] + i * ax[1] + j * ay[1] + k * az[1],
      c[2] + i * ax[2] + j * ay[2] + k * az[2],
    ];
    const minus = (v: V3): V3 => [-v[0], -v[1], -v[2]];
    const { u0, u1, v0, v1 } = cell;
    const side: [Uv, Uv, Uv, Uv] = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    // Tops are clean and undersides are not: each a strip of the cell's own end.
    const strip = (v: number): [Uv, Uv, Uv, Uv] => [[u0, v], [u1, v], [u1, v], [u0, v]];
    for (const face of faces) {
      if (face === 'front') this.quad([at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1)], side, az);
      else if (face === 'back') this.quad([at(-1, -1, -1), at(1, -1, -1), at(1, 1, -1), at(-1, 1, -1)], side, minus(az));
      else if (face === 'right') this.quad([at(1, -1, -1), at(1, -1, 1), at(1, 1, 1), at(1, 1, -1)], side, ax);
      else if (face === 'left') this.quad([at(-1, -1, -1), at(-1, -1, 1), at(-1, 1, 1), at(-1, 1, -1)], side, minus(ax));
      else if (face === 'top') this.quad([at(-1, 1, 1), at(1, 1, 1), at(1, 1, -1), at(-1, 1, -1)], strip(v1), ay);
      else this.quad([at(-1, -1, 1), at(1, -1, 1), at(1, -1, -1), at(-1, -1, -1)], strip(v0 + (v1 - v0) * 0.3), minus(ay));
    }
  }
}

const mid = (p: StationProp): number => (p.x0 + p.x1) / 2;

/** Where a long piece's ends go: past a chunk edge that cuts it by the overlap, or at its real end. */
function ends(p: StationProp, length: number): { a: number; b: number; cut0: boolean; cut1: boolean } {
  const cut0 = p.x0 <= 0;
  const cut1 = p.x1 >= length;
  return { a: cut0 ? p.x0 - STATION_SEAM_OVERLAP_M : p.x0, b: cut1 ? p.x1 + STATION_SEAM_OVERLAP_M : p.x1, cut0, cut1 };
}

/** The faces of a long piece: `faces`, and its real ends'. */
function longFaces(faces: readonly Face[], cut0: boolean, cut1: boolean): readonly Face[] {
  return [...faces, ...(cut0 ? [] : (['left'] as const)), ...(cut1 ? [] : (['right'] as const))];
}

/** A long piece along the line, its cut ends run on and its real ends closed. */
function long(w: TrimWriter, p: StationProp, length: number, y0: number, y1: number, l0: number, l1: number, cell: AtlasCell, faces: readonly Face[]): void {
  const { a, b, cut0, cut1 } = ends(p, length);
  w.box(a, b, y0, y1, l0, l1, cell, longFaces(faces, cut0, cut1));
}

/** Rafters under one roof: every half pillar spacing from the first pillar to the last. */
export const MAX_RAFTERS = 2 * (STATION_PILLARS - 1) + 1;

/** Lay a surface in panels a slab long, at whole multiples of it along the line, from p.x0 to p.x1: calls `lay` with each panel's part here and its place. */
function eachPanel(chunkStart: number, p: StationProp, lay: (x0: number, x1: number, k: number, t0: number, t1: number) => void): void {
  const s = PLATFORM_SLAB_M;
  for (let k = Math.floor((chunkStart + p.x0) / s + 1e-9); ; k++) {
    const from = k * s - chunkStart;
    const x0 = Math.max(from, p.x0);
    const x1 = Math.min(from + s, p.x1);
    if (x0 >= p.x1 - 1e-6) return;
    if (x1 - x0 > 1e-6) lay(x0, x1, k, (x0 - from) / s, (x1 - from) / s);
  }
}

/** The atlas's `u` at `t` (0–1 along a panel), turned round where the variant says so. */
const panelU = (cell: AtlasCell, flip: boolean, t: number): number => cell.u0 + (cell.u1 - cell.u0) * (flip ? 1 - t : t);

const UP: V3 = [0, 1, 0];
const DOWN: V3 = [0, -1, 0];
const FRONT: V3 = [0, 0, 1];

/** A flat strip on the platform, x0–x1 by l0–l1 at height `y`, its cell's top row at l1 (away from the track). */
function strip(w: TrimWriter, x0: number, x1: number, l0: number, l1: number, y: number, u0: number, u1: number, v0: number, v1: number): void {
  w.quad([[x0, y, -l0], [x1, y, -l0], [x1, y, -l1], [x0, y, -l1]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], UP);
}

/** The platform's deck: the coping, the tactile paving and the slabs. */
function deck(w: TrimWriter, chunk: ChunkDescription, p: StationProp): void {
  const top = p.top;
  // Edge strips run along the line in one piece: they repeat every STATION_TILE_M of world distance.
  const u = (x: number): number => (((chunk.start % STATION_TILE_M) + STATION_TILE_M) % STATION_TILE_M) / STATION_TILE_M + x / STATION_TILE_M;
  const tactile = p.lateral0 + PLATFORM_COPING_M;
  const slabs = tactile + PLATFORM_TACTILE_M;
  // An earthen platform is edged in stone.
  const coping = p.style.deck === 'earth' ? swatchCell('stone') : bandCell('coping');
  const dots = bandCell('dots');
  const flat = coping.u0 === coping.u1;
  strip(w, p.x0, p.x1, p.lateral0, tactile, top, flat ? coping.u0 : u(p.x0), flat ? coping.u0 : u(p.x1), coping.v0, coping.v1);
  strip(w, p.x0, p.x1, tactile, slabs, top, u(p.x0), u(p.x1), dots.v0, dots.v1);
  eachPanel(chunk.start, p, (x0, x1, k, t0, t1) => {
    if (p.style.deck !== 'slabs') {
      plainDeck(w, x0, x1, slabs, p.lateral1, top, p.style.deck, hash(chunk.seed, k, 0x3dec));
      return;
    }
    for (let row = 0; row < 2; row++) {
      const variant = panelVariant(chunk.seed, k, row, DECK_PANELS);
      const cell = panelCell('deck', variant.panel);
      const [v0, v1] = variant.flipV ? [cell.v1, cell.v0] : [cell.v0, cell.v1];
      const l0 = slabs + row * DECK_SLAB_DEPTH_M;
      strip(w, x0, x1, l0, l0 + DECK_SLAB_DEPTH_M, top, panelU(cell, variant.flipU, t0), panelU(cell, variant.flipU, t1), v0, v1);
    }
  });
}

/** The platform's sides, which bound its shadow: its face along the track and its real ends; and the dirt in the joint at a cut. */
function platformSides(w: TrimWriter, chunk: ChunkDescription, p: StationProp): void {
  const top = p.top;
  const { cut0, cut1 } = ends(p, chunk.length);
  eachPanel(chunk.start, p, (x0, x1, k, t0, t1) => {
    const variant = panelVariant(chunk.seed, k, 2, STATION_PANELS);
    const cell = panelCell('face', variant.panel);
    const [a, b] = [panelU(cell, variant.flipU, t0), panelU(cell, variant.flipU, t1)];
    const z = -p.lateral0;
    w.quad([[x0, p.bottom, z], [x1, p.bottom, z], [x1, top, z], [x0, top, z]], [[a, cell.v0], [b, cell.v0], [b, cell.v1], [a, cell.v1]], FRONT);
  });
  const joint = paintCell('joint');
  const dirt = 0.004;
  for (const [cut, x, side] of [[cut0, p.x0, -1], [cut1, p.x1, 1]] as const) {
    if (cut) {
      const a = Math.min(x, x + side * STATION_SEAM_OVERLAP_M);
      w.box(a, a + STATION_SEAM_OVERLAP_M, p.bottom, top - dirt, p.lateral0 + dirt, p.lateral1, joint, ['front', 'top']);
      continue;
    }
    const cell = panelCell('face', 0);
    const u1 = cell.u0 + ((cell.u1 - cell.u0) * (p.lateral1 - p.lateral0)) / PLATFORM_SLAB_M;
    w.quad(
      [[x, p.bottom, -p.lateral0], [x, p.bottom, -p.lateral1], [x, top, -p.lateral1], [x, top, -p.lateral0]],
      [[cell.u0, cell.v0], [u1, cell.v0], [u1, cell.v1], [cell.u0, cell.v1]],
      [side, 0, 0],
    );
  }
}

/** The roof's corrugated sheets, from below, with a strip of their laps' dirt over a cut. */
function roofSheets(w: TrimWriter, chunk: ChunkDescription, p: StationProp): void {
  const y0 = roofTopAt(p.lateral0);
  const y1 = roofTopAt(p.lateral1);
  const t = STATION_SHEET_THICKNESS_M;
  if (p.style.ceiling === 'boards') return roofBoards(w, p, chunk.length);
  eachPanel(chunk.start, p, (x0, x1, k, t0, t1) => {
    const variant = panelVariant(chunk.seed, k, 3, STATION_PANELS);
    const cell = panelCell('roof', variant.panel);
    const [a, b] = [panelU(cell, variant.flipU, t0), panelU(cell, variant.flipU, t1)];
    w.quad(
      [[x0, y0 - t, -p.lateral0], [x1, y0 - t, -p.lateral0], [x1, y1 - t, -p.lateral1], [x0, y1 - t, -p.lateral1]],
      [[a, cell.v1], [b, cell.v1], [b, cell.v0], [a, cell.v0]],
      DOWN,
    );
  });
  const { cut0, cut1 } = ends(p, chunk.length);
  for (const [cut, x, side] of [[cut0, p.x0, -1], [cut1, p.x1, 1]] as const) {
    if (!cut) continue;
    const half: V3 = [STATION_SEAM_OVERLAP_M / 2, 0, 0];
    const depth: V3 = [0, (y0 - y1) / 2, (p.lateral1 - p.lateral0) / 2];
    w.beam([x + side * half[0], (y0 + y1 - t) / 2, -(p.lateral0 + p.lateral1) / 2], half, [0, t / 2 - 0.004, 0], depth, paintCell('purlin'), ['bottom']);
  }
}

/** A ceiling of boards laid along the line, each with its own grain. */
function roofBoards(w: TrimWriter, p: StationProp, length: number): void {
  const { a, b } = ends(p, length);
  const wood = bandCell('wood');
  const n = 12;
  const at = (i: number): V3 => {
    const l = p.lateral0 + ((p.lateral1 - p.lateral0) * i) / n;
    return [0, roofTopAt(l) - STATION_SHEET_THICKNESS_M, -l];
  };
  for (let i = 0; i < n; i++) {
    const [[, y0, z0], [, y1, z1]] = [at(i), at(i + 1)];
    const u0 = (i * 0.37) % 1;
    const u1 = u0 + (b - a) / STATION_TILE_M;
    w.quad([[a, y0, z0], [b, y0, z0], [b, y1, z1], [a, y1, z1]], [[u0, wood.v0], [u1, wood.v0], [u1, wood.v1], [u0, wood.v1]], DOWN);
  }
}

/** The purlins the sheets lie on. */
function purlins(w: TrimWriter, p: StationProp, length: number): void {
  const half = STATION_PURLIN_WIDTH_M / 2;
  for (const l of STATION_PURLIN_LATERALS) {
    long(w, p, length, roofTopAt(l) - STATION_ROOF_THICKNESS_M, roofTopAt(l) - STATION_SHEET_THICKNESS_M, l - half, l + half, paintCell('purlin'), ['front', 'bottom']);
  }
}

/** The roof's timber: rafters across it, the beam over the pillars, its edge boards, and the gutter along its back. */
function roofFrame(w: TrimWriter, chunk: ChunkDescription, p: StationProp): void {
  const { length } = chunk;
  const rafter = FRAMES[p.style.frame].beam;
  const board = paintCell('purlin');
  const sheet = STATION_ROOF_THICKNESS_M;
  const fall = roofTopAt(0) - roofTopAt(1);
  // From the front edge back to the gutter: across the line, tilted with the roof.
  const across = (x: number, l0: number, l1: number, below: number, depth: number, width: number, cell: AtlasCell, faces: readonly Face[]): void => {
    const l = (l0 + l1) / 2;
    w.beam([x, roofTopAt(l) - below - depth / 2, -l], [width / 2, 0, 0], [0, depth / 2, 0], [0, ((l1 - l0) / 2) * fall, (l1 - l0) / 2], cell, faces);
  };
  const back = p.lateral1 - STATION_GUTTER_WIDTH_M;
  const first = p.stopX + roofSpan(p.style.side).from + STATION_ROOF_OVERHANG_M;
  for (let k = 0; k < MAX_RAFTERS; k++) {
    const x = first + (k * STATION_PILLAR_SPACING_M) / 2;
    if (ownsPoint({ length }, x)) across(x, p.lateral0, back, sheet, STATION_RAFTER_DEPTH_M, STATION_RAFTER_WIDTH_M, rafter, HUNG);
  }
  const beamTop = roofTopAt(STATION_PILLAR_LATERAL_M) - sheet;
  const half = STATION_RAFTER_WIDTH_M * 0.7;
  long(w, p, length, beamTop - STATION_RAFTER_DEPTH_M, beamTop, STATION_PILLAR_LATERAL_M - half, STATION_PILLAR_LATERAL_M + half, rafter, ['front', 'back', 'bottom']);
  // Boards along the front edge and over the real ends.
  long(w, p, length, roofTopAt(p.lateral0) - sheet, roofTopAt(p.lateral0) + 0.01, p.lateral0, p.lateral0 + 0.03, board, ['front', 'bottom']);
  const { cut0, cut1 } = ends(p, length);
  if (!cut0) across(p.x0 + 0.015, p.lateral0, p.lateral1, -0.01, sheet + 0.01, 0.03, board, ['left', 'right', 'bottom']);
  if (!cut1) across(p.x1 - 0.015, p.lateral0, p.lateral1, -0.01, sheet + 0.01, 0.03, board, ['left', 'right', 'bottom']);
  const gutter = gutterTop();
  long(w, p, length, gutter - STATION_GUTTER_DEPTH_M, gutter, p.lateral1 - STATION_GUTTER_WIDTH_M, p.lateral1, paintCell('gutter'), ['front', 'back', 'bottom']);
}

/** The gutter's top: hung under the roof's back edge, low enough to show below the beam from the seat. */
const gutterTop = (): number => roofTopAt(PLATFORM_BACK_LATERAL_M) - STATION_GUTTER_DROP_M;

/** Where the platform's back is open, along the line here, in its order: at the exit, or before the station house, and at the foot of a stair up a rise. */
function openings(p: StationProp): (readonly [number, number])[] {
  const [from, to] = backGaps(p.style, null)[0]!;
  const out: [number, number][] = [p.style.side > 0 ? [p.stopX + from, p.stopX + to] : [p.stopX - to, p.stopX - from]];
  if (p.stair !== null) {
    const [a, b] = [p.stopX + p.stair - STATION_EXIT_WIDTH_M / 2, p.stopX + p.stair + STATION_EXIT_WIDTH_M / 2];
    // One that runs into the other makes it wider.
    if (a < out[0]![1] && b > out[0]![0]) out[0] = [Math.min(a, out[0]![0]), Math.max(b, out[0]![1])];
    else out.push([a, b]);
  }
  return out.sort((q, r) => q[0] - r[0]);
}

/** The kerb along the platform's back, open at the exit; of stone where the deck is earth. */
function kerb(w: TrimWriter, p: StationProp, length: number): void {
  const cell = p.style.deck === 'earth' ? swatchCell('stone') : paintCell('kerb');
  let from = p.x0;
  for (const [gap0, gap1] of [...openings(p), [Infinity, Infinity] as const]) {
    const [a, b] = [from, Math.min(p.x1, gap0)];
    from = Math.max(from, gap1);
    if (b <= a) continue;
    long(w, { ...p, x0: a, x1: b }, length, p.top, p.top + PLATFORM_KERB_HEIGHT_M, p.lateral1 - PLATFORM_KERB_WIDTH_M, p.lateral1, cell, ['front', 'top']);
  }
}

/** A run of railing: its posts (at whole multiples of their spacing along the line, and at the exit) and rails. */
function railing(w: TrimWriter, chunk: ChunkDescription, p: StationProp): void {
  if (p.style.back !== 'rails') {
    const { a, b, cut0, cut1 } = ends(p, chunk.length);
    backFrame(w, p, a, b, longFaces([], cut0, cut1));
    if (p.style.back !== 'pickets') return;
  }
  const cell = FRAMES[p.style.frame].rail;
  const half = STATION_RAILING_SIZE_M / 2;
  const l = (p.lateral0 + p.lateral1) / 2;
  const s = STATION_RAILING_POST_SPACING_M;
  const foot = p.bottom + PLATFORM_KERB_HEIGHT_M;
  for (let k = Math.ceil((chunk.start + p.x0) / s); k * s - chunk.start < p.x1; k++) {
    const x = k * s - chunk.start;
    w.box(x - half, x + half, foot, p.top, l - half, l + half, cell, SIDES);
  }
  // The openings' posts: stouter, and capped.
  for (const [x, side] of [[p.x1, 1], [p.x0, -1]] as const) {
    if (!openings(p).some((gap) => Math.abs(x - gap[side > 0 ? 0 : 1]) < 1e-6 && (p.style.make !== 'house' || gap[1] - gap[0] < 2))) continue;
    w.box(x - (side > 0 ? 0.1 : 0), x + (side > 0 ? 0 : 0.1), p.bottom, p.top + 0.08, l - 0.05, l + 0.05, cell, STANDING);
  }
  if (p.style.back === 'pickets') return;
  for (const h of STATION_RAILING_RAIL_HEIGHTS) {
    const y = p.bottom + Math.min(h, p.top - p.bottom - half);
    long(w, p, chunk.length, y - half, y + half, l - half * 0.6, l + half * 0.6, cell, ['front', 'top']);
  }
}

/** A name board's steel: the panel's frame round its back and edges, and two capped posts. */
function boardFrame(w: TrimWriter, p: StationProp): void {
  const cell = paintCell('frame');
  const bottom = p.bottom + STATION_BOARD_BOTTOM_M;
  const top = bottom + STATION_BOARD_HEIGHT_M;
  w.box(p.x0, p.x1, bottom, top, p.lateral0 - BOARD_RIM_M, p.lateral0 + STATION_BOARD_THICKNESS_M, cell, ['back', 'left', 'right', 'bottom']);
  const r = STATION_BOARD_POST_RADIUS_M;
  const l = p.lateral0 + STATION_BOARD_THICKNESS_M + r;
  for (const side of [-1, 1]) {
    const x = mid(p) + side * (STATION_BOARD_WIDTH_M / 2 - STATION_BOARD_POST_INSET_M);
    w.box(x - r, x + r, p.bottom, top + 0.05, l - r, l + r, cell, SIDES);
    w.box(x - r * 1.35, x + r * 1.35, top + 0.05, top + 0.075, l - r * 1.35, l + r * 1.35, cell, HUNG);
  }
}

/** The name board's rim: how far it stands out of the panel, its flat front's width and its bevel's (m). */
export const BOARD_RIM_M = 0.022;
const BOARD_RIM_FLAT_M = 0.024;
const BOARD_BEVEL_M = 0.02;

/** A rim round a panel (x0–x1, y0–y1) standing `out` proud of the lateral `l`: a flat front, then a bevel down to the panel. */
export function rim(w: TrimWriter, x0: number, x1: number, y0: number, y1: number, l: number, out: number, flat: number, bevel: number, cell: AtlasCell): void {
  const u = (cell.u0 + cell.u1) / 2;
  const v = (cell.v0 + cell.v1) / 2;
  const uvs = [[u, v], [u, v], [u, v], [u, v]] as const;
  const at = (inset: number, z: number): [V3, V3, V3, V3] => [
    [x0 + inset, y0 + inset, z],
    [x1 - inset, y0 + inset, z],
    [x1 - inset, y1 - inset, z],
    [x0 + inset, y1 - inset, z],
  ];
  const outer = at(0, -l + out);
  const inner = at(flat, -l + out);
  const foot = at(flat + bevel, -l + 0.006);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    w.quad([outer[i]!, outer[j]!, inner[j]!, inner[i]!], uvs, FRONT);
    w.quad([inner[i]!, inner[j]!, foot[j]!, foot[i]!], uvs, FRONT);
  }
}

/** A glazed front: a cell on a panel a hair in front of the lateral `l`, reading left to right on screen (the world is a mirror image). */
export function pane(w: TrimWriter, x0: number, x1: number, y0: number, y1: number, l: number, cell: AtlasCell, onItsSide = false): void {
  const z = -l + FACE_GAP_M;
  const { u0, u1, v0, v1 } = cell;
  w.quad(
    [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]],
    // On its side, the front's top is at the cell's left and its left at the cell's top.
    onItsSide ? [[u1, v0], [u1, v1], [u0, v1], [u0, v0]] : [[u1, v0], [u0, v0], [u0, v1], [u1, v1]],
    FRONT,
  );
}

/** How far a textured face stands in front of its box (m). */
export const FACE_GAP_M = 0.004;

/** One box of the bench: size (w, h, d) and centre (x, y, z), from the middle of its front at its foot. */
type BenchPiece = readonly [number, number, number, number, number, number];

/** The bench: a slatted wooden seat and back on two side frames, its front at z = 0, x centred. */
const BENCH_PIECES: readonly BenchPiece[] = (() => {
  const L = STATION_BENCH_LENGTH_M;
  const D = STATION_BENCH_DEPTH_M;
  const pieces: BenchPiece[] = [];
  // Seat slats, front to back.
  for (let i = 0; i < 3; i++) pieces.push([L, 0.045, D * 0.27, 0, STATION_BENCH_SEAT_M, -D * (0.15 + i * 0.3)]);
  // Back slats, at the back.
  for (let i = 0; i < 2; i++) pieces.push([L, 0.11, 0.035, 0, STATION_BENCH_SEAT_M + 0.18 + i * 0.16, -D + 0.02]);
  // Side frames: legs, the back's uprights, and the rail under the seat.
  for (const side of [-1, 1]) {
    const x = side * (L / 2 - 0.12);
    pieces.push([0.06, STATION_BENCH_SEAT_M, 0.06, x, STATION_BENCH_SEAT_M / 2, -0.08]);
    pieces.push([0.06, STATION_BENCH_HEIGHT_M, 0.06, x, STATION_BENCH_HEIGHT_M / 2, -D + 0.02]);
    pieces.push([0.06, 0.05, D, x, STATION_BENCH_SEAT_M - 0.05, -D / 2]);
  }
  return pieces;
})();

function bench(w: TrimWriter, p: StationProp): void {
  if (p.style.bench !== 'slats') return plainBench(w, p);
  const wood = bandCell('wood');
  const { age, benchPaint } = p.style;
  BENCH_PIECES.forEach(([width, height, depth, x, y, z], i) => {
    const cx = mid(p) + x;
    // Each board from its own stretch of the grain.
    const u0 = (i * 0.37) % 1;
    // An old one's slats are painted, or have been; its frames are grey.
    const cell = age === 0 ? { ...wood, u0, u1: u0 + Math.max(width, 0.1) / STATION_TILE_M } : width > 0.1 ? oldSlat(benchPaint, width, i) : swatchCell('timberGrey');
    w.box(cx - width / 2, cx + width / 2, p.bottom + y - height / 2, p.bottom + y + height / 2, p.lateral0 - z - depth / 2, p.lateral0 - z + depth / 2, cell, y < STATION_BENCH_SEAT_M ? SIDES : STANDING);
  });
}

/** How far the vending machine stands off the platform, on its plinth (m). */
export const PLINTH_M = 0.07;
/** How far back in its front the window stands (m): the frame hides no more of it from beside it than its case's side walls (fronts/machines.ts, CASE_SIDE). */
export const MACHINE_RECESS_M = 0.03;

/** The machine: its body, and its front with the window standing back in it, all of it lit by its own lamps in the evening. */
function vending(w: TrimWriter, p: StationProp): void {
  const make = p.style.machine ?? 'blue';
  const [foot, body] = [p.bottom + PLINTH_M, machineBody(make)];
  w.box(p.x0, p.x1, foot, p.top, p.lateral0, p.lateral1, body, ['left', 'right']);
  for (const { corners, uvs, facing } of machineFront(make, p.x1 - p.x0, p.top - foot, MACHINE_RECESS_M)) {
    const at = (c: V3): V3 => [mid(p) + c[0], foot + c[1], c[2] - p.lateral0];
    const lit = ([u, v]: Uv): Uv => [lampU(u, STATION_LAMP_KIND.drinks, 0), v];
    w.quad([at(corners[0]), at(corners[1]), at(corners[2]), at(corners[3])], [lit(uvs[0]), lit(uvs[1]), lit(uvs[2]), lit(uvs[3])], facing);
  }
  w.box(p.x0 + 0.04, p.x1 - 0.04, p.bottom, foot, p.lateral0 + 0.05, p.lateral1, paintCell('frame'), SIDES);
}

function bin(w: TrimWriter, p: StationProp): void {
  w.box(p.x0 + 0.01, p.x1 - 0.01, p.bottom, p.top - 0.05, p.lateral0 + 0.01, p.lateral1, paintCell('bin'), STANDING);
  w.box(p.x0, p.x1, p.top - 0.05, p.top, p.lateral0, p.lateral1, paintCell('cabinet'), ['front', 'left', 'right', 'top', 'bottom']);
}

/** The notice board: a glazed case on two posts, under a small lean-to of its own. */
function notice(w: TrimWriter, p: StationProp): void {
  const cell = paintCell('noticeFrame');
  const bottom = p.bottom + STATION_NOTICE_BOTTOM_M;
  const case1 = p.top - 0.06;
  for (const x of [p.x0 + 0.1, p.x1 - 0.1]) w.box(x - 0.035, x + 0.035, p.bottom, bottom, p.lateral0 + 0.03, p.lateral0 + 0.1, cell, SIDES);
  w.box(p.x0 + 0.03, p.x1 - 0.03, bottom, case1, p.lateral0 + 0.03, p.lateral1, cell, ['front', 'left', 'right', 'bottom']);
  // Its roof, falling towards the back, out over the glass.
  const l = (p.lateral0 + p.lateral1) / 2;
  w.beam([mid(p), p.top - 0.03, -l], [(p.x1 - p.x0) / 2, 0, 0], [0, 0.018, 0], [0, 0.012, (p.lateral1 - p.lateral0) / 2], cell, HUNG);
}

function lamp(w: TrimWriter, x0: number, x1: number, y0: number, y1: number, l0: number, l1: number): void {
  // The housing over the tube, a little wider at its foot than its top reads.
  w.box(x0, x1, y0 + (y1 - y0) * 0.45, y1, l0, l1, paintCell('lampHousing'), HUNG);
}
/** One flat paint down the atlas: from what is unlit to the same thing lit (palette.ts, STATION_SWATCHES). */
const LIT_V = -SWATCH_PX / STATION_ATLAS_HEIGHT;
/** No lamp, but by the same way (#300): a morning glory goes over to its picture when shut. */
const SHUTS = new Vector4(0, frontCell('gloryBlueShut').v0 - frontCell('gloryBlue').v0, 0, 0);
/** What is in this mesh but no part of the platform, the rise behind it: beyond the lamps' reach, which lights all the rest, and grown land (surface.ts, `LAND`). */
const APART = new Vector4(0, 0, -LAND, LAND);
/** What is behind the platform and of wood or stone, with a little of the light of its lamps on it, that never runs out all at once: a great tree's trunk, and fainter its boughs over them, the stair and its gate. */
const BESIDE = new Vector4(0, 0, 1, 0.058);
const BEYOND = new Vector4(0, 0, 1, 0.04);
/** A platform's lamps (#139), as kinds of the atlas's: its tubes, a machine's front (as much of it as its alpha says: fronts/glow.ts; a third as strongly by day, to show what it sells under a roof), a room behind glass and a parked car's lamps; how much of the whole shines, and how strongly. */
export const STATION_LAMP_KIND = { tube: 0, drinks: 1, room: 2, lens: 3, flower: 4, land: 5, beyond: 6, beside: 7 } as const;
export const STATION_LAMPS: readonly Vector4[] = [new Vector4(0, 0, 1, 2.4), new Vector4(0, 0, -VENDING_GLOW / 3, VENDING_GLOW), new Vector4(0, LIT_V, 1, 1.25), new Vector4(0, LIT_V, 1, 1.6), SHUTS, APART, BEYOND, BESIDE];
/** The tubes start one after another; the drinks before them all. */
const lampMoment = (x: number): number => 0.06 + 0.14 * hash01(Math.round(x * 10), 0x5a11);
export const stationLampMoment = (_chunk: ChunkDescription, x: number): number => 0.02 + 0.95 * lampMoment(2 * x);
export const stationVendingMoment = 0.02;
export const litCell = (c: AtlasCell, kind: keyof typeof STATION_LAMP_KIND, moment: number): AtlasCell => lampCell(c, STATION_LAMP_KIND[kind], moment);
const lampCell = (c: AtlasCell, kind: number, moment: number): AtlasCell => ({ ...c, u0: lampU(c.u0, kind, moment), u1: lampU(c.u1, kind, moment) });

function lampTube(w: TrimWriter, x0: number, x1: number, y0: number, y1: number, l0: number, l1: number): void {
  const inset = (x1 - x0) * 0.04;
  const l = (l0 + l1) / 2;
  const r = (l1 - l0) * 0.17;
  w.box(x0 + inset, x1 - inset, y0, y0 + (y1 - y0) * 0.5, l - r, l + r, lampCell(paintCell('lampTube'), 0, lampMoment(x0 + x1)), HUNG);
}

/** A lamp post beyond the roof: the post, its arm towards the track, and a short fitting under the arm's end. */
function lampPost(w: TrimWriter, p: StationProp): void {
  const cell = FRAMES[p.style.frame].post;
  const r = STATION_LAMP_POST_RADIUS_M;
  const l = p.lateral1 - r;
  const x = mid(p);
  w.box(x - r, x + r, p.bottom, p.top, l - r, l + r, cell, SIDES);
  w.box(x - 0.025, x + 0.025, p.top - 0.07, p.top - 0.02, p.lateral0, l - r, cell, HUNG);
  lamp(w, p.x0, p.x1, p.top - 0.17, p.top - 0.07, p.lateral0, p.lateral0 + 0.45);
}

const PLANT_SALT = 0x91a7;

/** A flat piece of a plant: one quad of one paint, facing the track, lit from above and before as the tuft it is part of. */
export function leaf(w: TrimWriter, corners: readonly [V3, V3, V3, V3], cell: AtlasCell): void {
  const uv = [(cell.u0 + cell.u1) / 2, (cell.v0 + cell.v1) / 2] as const;
  w.quad(corners, [uv, uv, uv, uv], FRONT, [0, 0.8, 0.6]);
}

/** Leave what `write` writes out of the platform's lamplight, or in as much of it as its kind has. */
function outOfLamps(w: TrimWriter, kind: 'land' | 'beyond' | 'beside', write: () => void): void {
  const from = w.count;
  write();
  for (let i = from * 4; i < w.count * 4; i++) w.uv[i * 2] = lampU(w.uv[i * 2]!, STATION_LAMP_KIND[kind], 0);
}

/** A tuft of weeds in a joint of a kept platform: pairs of blades, each a narrow V out of one root. An older one has grass there (wearMesh.ts). */
function weeds(w: TrimWriter, chunk: ChunkDescription, p: StationProp): void {
  if (p.style.age > 0 || w.planted === 'bare') return;
  const rng = createRandom(hash(chunk.seed, Math.round((chunk.start + mid(p)) * 10), PLANT_SALT));
  const width = p.x1 - p.x0;
  for (let i = 0; i < 4; i++) {
    const height = (p.top - p.bottom) * rng.range(0.6, 1);
    const x = mid(p) + (i / 3 - 0.5) * width * 0.4;
    const z = -(p.lateral0 + 0.03 + 0.07 * rng.next());
    const [left, right] = [rng.range(0.05, 0.28) * width, rng.range(0.05, 0.28) * width];
    const drop = rng.range(0.7, 1);
    leaf(
      w,
      [[x, p.bottom, z], [x + right, p.bottom + height * drop, z + 0.02], [x, p.bottom + height * 0.4, z], [x - left, p.bottom + height, z + 0.02]],
      paintCell(rng.next() < 0.6 ? 'weed' : 'leaf'),
    );
  }
}

/** How far a planter's stems lean out past its ends (m). */
const SPRIG_M = 0.04;
/** The planter's plants: a mound of one kind of flower out of its soil, as large as it is drawn (fronts/plants.ts), a stem or two over its rim. */
function plants(w: TrimWriter, p: StationProp, chunk: ChunkDescription): void {
  const depth = p.lateral1 - p.lateral0;
  const name = kindAt(PLANTER_KINDS, chunk.start + mid(p));
  const [wide, high] = plantSize(name);
  const [x0, x1] = [p.x0 - SPRIG_M, p.x1 + SPRIG_M];
  // The soil, dark inside its rim, and rough: seen along it, it must not shine with the sky.
  const { u0: u, v0: v } = flatCell(swatchCell('timberDark'));
  const [y, rim] = [p.bottom + STATION_PLANTER_BOX_M + 0.003, 0.025];
  w.quad([[p.x0 + rim, y, -(p.lateral0 + rim)], [p.x1 - rim, y, -(p.lateral0 + rim)], [p.x1 - rim, y, -(p.lateral1 - rim)], [p.x0 + rim, y, -(p.lateral1 - rim)]], [[u, v], [u, v], [u, v], [u, v]], UP, [0, 0.6, 0.8]);
  if (w.planted === 'bare') return;
  clumpAt(w, name, { x0, x1, foot: p.bottom + STATION_PLANTER_BOX_M - 0.03, height: ((x1 - x0) * high) / wide, lateral: p.lateral0 + depth * 0.12, lean: depth * 0.4 });
}

/** What hangs on the platforms' notice boards: a picture a board, but the trains' where a hut's case has them already. */
const NOTICE_BOARDS = ['noticeTrains', 'noticeSummer'] as const;
const noticeOn = (p: StationProp, { start, near }: ChunkDescription): (typeof NOTICE_BOARDS)[number] =>
  near.stations.some((s) => s.kind === 'hut') ? 'noticeSummer' : kindAt(NOTICE_BOARDS, start + mid(p));

/** The pieces an outline hull draws round, but for the pots, which come before them all ({@link StationParts}). */
const OUTLINED: Partial<Record<StationPropKind, (w: TrimWriter, p: StationProp, chunk: ChunkDescription) => unknown>> = {
  platform: (w, p, chunk) => kerb(w, p, chunk.length),
  roof: (w, p, chunk) => roofFrame(w, chunk, p),
  railing: (w, p, chunk) => railing(w, chunk, p),
  pillar: (w, p) => {
    const cell = FRAMES[p.style.frame].post;
    w.box(p.x0, p.x1, p.bottom, p.top, p.lateral0, p.lateral1, cell, SIDES);
    w.box(p.x0 - 0.05, p.x1 + 0.05, p.bottom, p.bottom + 0.06, p.lateral0 - 0.05, p.lateral1 + 0.05, paintCell('kerb'), STANDING);
  },
  downpipe: (w, p) => {
    const cell = paintCell('gutter');
    const bend = p.top - 0.32;
    const r = (p.x1 - p.x0) / 2;
    w.box(p.x0, p.x1, p.bottom, bend, p.lateral0, p.lateral0 + 2 * r, cell, SIDES);
    // Up and back to the gutter.
    const l0 = p.lateral0 + r;
    const l1 = p.lateral1 - STATION_GUTTER_WIDTH_M / 2;
    const to = gutterTop() - STATION_GUTTER_DEPTH_M + 0.02;
    w.beam([mid(p), (bend + to) / 2 - r, -(l0 + l1) / 2], [r, 0, 0], [0, r, 0], [0, -(to - bend) / 2, (l1 - l0) / 2], cell, HUNG);
  },
  board: boardFrame,
  bench,
  vending,
  bin,
  notice,
  planter: (w, p) => {
    const y = p.bottom + STATION_PLANTER_BOX_M;
    w.box(p.x0, p.x1, p.bottom, y, p.lateral0, p.lateral1, paintCell('planter'), SIDES);
    w.box(p.x0 - 0.015, p.x1 + 0.015, y - 0.04, y, p.lateral0 - 0.015, p.lateral1, paintCell('planter'), STANDING);
  },
  lamp: (w, p) => lamp(w, p.x0, p.x1, p.bottom, p.top, p.lateral0, p.lateral1),
  'lamp-post': lampPost,
  hut: (w, p) => p.kind === 'hut' && hutFrame(w, p),
  house: houseFrame,
  wagon: wagonBody,
  block: blockBody,
  'bike-shed': bikeShed,
  'post-box': postBox,
  car: (w, p) => p.kind === 'car' && parkedCar(w, p),
  // The lamps are under its boughs, and it is behind them: they light it a little, and no more.
  tree: (w, p) => outOfLamps(w, 'beside', () => greatTrunk(w, p)),
  boughs: (w, p) => outOfLamps(w, 'beyond', () => greatBoughs(w, p)),
};

/** What casts a shadow without an outline. */
const CASTING: typeof OUTLINED = {
  platform: (w, p, chunk) => platformSides(w, chunk, p),
  roof: (w, p, chunk) => roofSheets(w, chunk, p),
  railing: (w, p, chunk) => backBody(w, p, chunk.start, chunk.seed),
  hut: (w, p) => p.kind === 'hut' && hutBoards(w, p),
  house: houseWalls,
  block: blockWalls,
  cat,
  'bike-shed': bicycles,
  tree: greatTreeBed,
  knoll: (w, p) => {
    outOfLamps(w, 'land', () => knollGround(w, p));
    outOfLamps(w, 'beyond', () => {
      knollWall(w, p);
      knollGate(w, p);
    });
  },
};

/** The rest: laid surfaces, panes and rims, thin fittings and plants. */
const PLAIN: typeof OUTLINED = {
  platform: (w, p, chunk) => {
    deck(w, chunk, p);
    platformWear(w, chunk, p);
  },
  roof: (w, p, chunk) => purlins(w, p, chunk.length),
  guide: (w, p) => {
    const y = p.bottom + 0.006;
    const guide = bandCell('guide');
    const dots = bandCell('dots');
    // A block of dots at the exit, and the bars from the paving along the edge to it.
    const end = p.lateral1 - PLATFORM_TACTILE_M;
    for (const [cell, l0, l1] of [[guide, p.lateral0, end], [dots, end, p.lateral1]] as const) {
      const u1 = (l1 - l0) / STATION_TILE_M;
      w.quad([[p.x0, y, -l0], [p.x1, y, -l0], [p.x1, y, -l1], [p.x0, y, -l1]], [[0, cell.v0], [0, cell.v1], [u1, cell.v1], [u1, cell.v0]], UP);
    }
  },
  board: (w, p, chunk) => {
    boardWear(w, chunk, p);
    const bottom = p.bottom + STATION_BOARD_BOTTOM_M;
    rim(w, p.x0, p.x1, bottom, bottom + STATION_BOARD_HEIGHT_M, p.lateral0, BOARD_RIM_M, BOARD_RIM_FLAT_M, BOARD_BEVEL_M, paintCell('frame'));
  },
  bin: (w, p) => pane(w, p.x0 + 0.02, p.x1 - 0.02, p.bottom + 0.02, p.top - 0.06, p.lateral0 + 0.01, frontCell('bin')),
  notice: (w, p, chunk) => {
    const [width, height] = NOTICE_PANEL_M;
    const y = p.bottom + STATION_NOTICE_BOTTOM_M + 0.02;
    const l = p.lateral0 + 0.03;
    pane(w, mid(p) - width / 2, mid(p) + width / 2, y, y + height, l, frontCell(noticeOn(p, chunk)));
    rim(w, p.x0 + 0.03, p.x1 - 0.03, p.bottom + STATION_NOTICE_BOTTOM_M, p.top - 0.06, l, 0.016, 0.022, 0.014, paintCell('noticeFrame'));
  },
  planter: plants,
  lamp: (w, p) => {
    lampTube(w, p.x0, p.x1, p.bottom, p.top, p.lateral0, p.lateral1);
    if (p.kind !== 'lamp') return;
    // The rods it hangs on, up to the roof.
    const l = (p.lateral0 + p.lateral1) / 2;
    for (const x of [mid(p) - STATION_LAMP_LENGTH_M * 0.35, mid(p) + STATION_LAMP_LENGTH_M * 0.35]) {
      w.box(x - 0.01, x + 0.01, p.top, p.hungFrom, l - 0.01, l + 0.01, paintCell('lampHousing'), ['front']);
    }
  },
  'lamp-post': (w, p, chunk) => {
    lampTube(w, p.x0, p.x1, p.top - 0.17, p.top - 0.07, p.lateral0 + 0.02, p.lateral0 + 0.43);
    lampPostWear(w, chunk, p);
  },
  weeds: (w, p, chunk) => weeds(w, chunk, p),
  railing: (w, p, chunk) => {
    bedFlowers(w, p, chunk.start, chunk.length, chunk.seed);
    backWear(w, chunk, p);
  },
  hut: (w, p) => p.kind === 'hut' && hutFittings(w, p),
  house: houseFittings,
  wagon: wagonFittings,
  block: blockFittings,
  yard: yardGround,
  'post-box': postBoxMarks,
  pots: potPlants,
  knoll: (w, p) => {
    outOfLamps(w, 'land', () => knollGrass(w, p));
    // Its stones lie in the ground, whose shadow is theirs.
    outOfLamps(w, 'beyond', () => knollStair(w, p));
  },
};

/** How much of a station's mesh each pass draws: its first quads up to these counts. */
export interface StationParts {
  /** Outlined, but too small for a map of shadows: the first of them, which that leaves out. */
  readonly small: number;
  /** The outlined pieces'. */
  readonly outlined: number;
  /** Theirs and the other shadow casters'. */
  readonly casting: number;
}

/** Write a chunk's station from the arrays' start, with what the season has growing there. */
export function writeStation(w: TrimWriter, chunk: ChunkDescription, season: Season = 'summer'): StationParts {
  w.count = 0;
  w.planted = PLANTED[season];
  // Everything here is written from its platform's own track, and the writer puts it across the loop.
  w.across = chunk.near.stations[0]?.across ?? 0;
  const props = w.across === 0 ? chunk.near.stations : chunk.near.stations.map((p) => ({ ...p, lateral0: p.lateral0 - w.across, lateral1: p.lateral1 - w.across }));
  for (const p of props) if (p.kind === 'pots') potsFrame(w, p);
  const small = w.count;
  for (const p of props) OUTLINED[p.kind]?.(w, p, chunk);
  const outlined = w.count;
  for (const p of props) CASTING[p.kind]?.(w, p, chunk);
  const casting = w.count;
  for (const p of props) PLAIN[p.kind]?.(w, p, chunk);
  return { small, outlined, casting };
}
