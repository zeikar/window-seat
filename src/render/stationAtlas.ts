import {
  PLATFORM_COPING_M,
  PLATFORM_HEIGHT_M,
  PLATFORM_SLAB_M,
  PLATFORM_TACTILE_M,
  STATION_NOTICE_BOTTOM_M,
  STATION_NOTICE_HEIGHT_M,
  STATION_NOTICE_WIDTH_M,
} from '../config';
import type { SurfaceKey } from '../materials';
import { OTHER_TRAIN, STATION, STATION_BOARD, STATION_BRICK, STATION_SWATCHES, WEAR } from '../palette';
import { createRandom, type Random } from '../sim/random';
import { bytesOf, CellPainter, createRaster, type Raster } from './bake';
import { layFlat } from './fronts/glow';
import { FRONT_CELLS, FRONT_ROWS, frontHeight, MATTE_FROM, plantMargins, type FrontName } from './fronts/layout';
import { fbm } from './noise';
import { texelOf, texelsOf } from './raster';
import { RELIEF_FLAT, weather } from './wear';

/*
 * The station's trim atlas (#69): every painted surface of a platform in one texture, so all of
 * it draws as one mesh with one material (render/stations.ts). Horizontal bands, each one
 * surface of materials.ts (its normal and ORM maps are baked with the others', render/bakeMaps.ts):
 * precast deck slabs, the edge's coping and tactile paving, the platform's face and the roof's
 * corrugated sheet, which run along the line and repeat every STATION_TILE_M; painted steel and
 * plants as small cells; and the other train's paints. Colours are palette.ts's (STATION, STATION_SWATCHES,
 * OTHER_TRAIN); the wear over them is render/wear.ts's. Its alpha is its relief (RELIEF_FLAT level),
 * which the shaders never read as an opacity. Painted once, in plain byte arithmetic.
 *
 * Under the bands lies what is drawn (fronts/, #292): the machines, the boards, the bin, the plants and the cats, flat colours
 * from the bake until it is printed, and its alpha is what shines of it by night. It has no relief of its own: its normal
 * and ORM maps are one plain spot of the bands' ({@link STATION_MAP_SCALE}).
 */

/** The bands' part of the atlas, as wide as it is high (texels); how high all of it is; and the length of line it spans across (m). */
export const STATION_ATLAS_SIZE = 512;
export const STATION_ATLAS_HEIGHT = STATION_ATLAS_SIZE + FRONT_ROWS;
export const STATION_TILE_M = 4;

/** The bands: first and past-the-last raster row (top row first). */
export const STATION_BANDS = {
  coping: [0, 32],
  dots: [32, 64],
  guide: [64, 96],
  deckA: [96, 192],
  deckB: [192, 288],
  face: [288, 320],
  roof: [320, 368],
  wood: [368, 384],
  paint: [384, 408],
  gloss: [408, 512],
} as const satisfies Record<string, readonly [number, number]>;
export type StationBand = keyof typeof STATION_BANDS;

const BAND_SURFACE: Readonly<Record<StationBand, SurfaceKey>> = {
  coping: 'concrete',
  dots: 'concrete',
  guide: 'concrete',
  deckA: 'concrete',
  deckB: 'concrete',
  face: 'concrete',
  roof: 'corrugated',
  wood: 'wood',
  paint: 'paintedMetal',
  gloss: 'glossPanel',
};

/** How many times higher the atlas is than its bands' part, which alone has normal and ORM maps (surface.ts, uMapScale). */
export const STATION_MAP_SCALE = STATION_ATLAS_HEIGHT / STATION_ATLAS_SIZE;
/** Where those maps are plain: the middle of the gloss band's free part, smooth paint without relief. */
export const STATION_PLAIN_UV = [0.4, 1 - (STATION_BANDS.gloss[0] + STATION_BANDS.gloss[1]) / 2 / STATION_ATLAS_SIZE] as const;

/** Where they are concrete's, for what is drawn matte, and the `v` under which that lies, as the maps have it: below their own part (0–1). */
export const STATION_MATTE_UV = [0.4, 1 - (STATION_BANDS.face[0] + STATION_BANDS.face[1]) / 2 / STATION_ATLAS_SIZE] as const;
export const STATION_MATTE_BELOW = -MATTE_FROM / STATION_ATLAS_SIZE;

/** The surface an atlas row (top first) is. */
export function stationRowSurface(row: number): SurfaceKey {
  for (const band of Object.keys(STATION_BANDS) as StationBand[]) {
    const [r0, r1] = STATION_BANDS[band];
    if (row >= r0 && row < r1) return BAND_SURFACE[band];
  }
  throw new Error(`station atlas row ${row} is in no band`);
}

/** Panels painted side by side across a band that runs along the line (deck, face, roof): a slab long each. */
export const STATION_PANELS = STATION_TILE_M / PLATFORM_SLAB_M;
/** The deck's panels, over its two bands. */
export const DECK_PANELS = 2 * STATION_PANELS;

/** The painted cells, in order across the paint band: flat colours, grimier (and rustier) at their foot. */
const PAINT = {
  rafter: STATION.rafter,
  railing: STATION.railing,
  lampHousing: STATION.lampHousing,
  lampTube: STATION.lampTube,
  cabinet: STATION.cabinet,
  kerb: STATION.platform,
  gutter: STATION.gutter,
  pillar: STATION.pillar,
  joint: STATION.joint,
  purlin: STATION.purlin,
  planter: STATION.planter,
  weed: STATION.weed,
  leaf: STATION.leaf,
  noticeFrame: STATION.noticeFrame,
  bin: STATION.bin,
  frame: STATION_BOARD.frame,
} as const satisfies Record<string, number>;
export type PaintCell = keyof typeof PAINT;
const PAINT_CELL_PX = 26;
/** The cells that rust at their foot. */
const RUSTS: readonly PaintCell[] = ['railing', 'gutter', 'pillar', 'purlin', 'noticeFrame'];
const PLANTS: readonly PaintCell[] = ['weed', 'leaf'];

/** A rectangle of the atlas in UV: v1 is its top. */
export interface AtlasCell {
  readonly u0: number;
  readonly u1: number;
  readonly v0: number;
  readonly v1: number;
}

const cell = (x0: number, x1: number, y0: number, y1: number, inset: number): AtlasCell => ({
  u0: (x0 + inset) / STATION_ATLAS_SIZE,
  u1: (x1 - inset) / STATION_ATLAS_SIZE,
  v0: 1 - (y1 - inset) / STATION_ATLAS_HEIGHT,
  v1: 1 - (y0 + inset) / STATION_ATLAS_HEIGHT,
});

/** A band's whole width (it repeats across), inset from its neighbours above and below. */
export function bandCell(band: StationBand): AtlasCell {
  const [r0, r1] = STATION_BANDS[band];
  const { v0, v1 } = cell(0, 0, r0, r1, 1);
  return { u0: 0, u1: 1, v0, v1 };
}

/** Panel `panel` of a band laid in panels: the roof's, the face's, or the deck's (over both its bands). */
export function panelCell(band: 'deck' | 'face' | 'roof', panel: number): AtlasCell {
  const own = band === 'deck' ? (panel < STATION_PANELS ? 'deckA' : 'deckB') : band;
  const { v0, v1 } = bandCell(own);
  const k = panel % STATION_PANELS;
  return { u0: k / STATION_PANELS, u1: (k + 1) / STATION_PANELS, v0, v1 };
}

export function paintCell(name: PaintCell): AtlasCell {
  const i = (Object.keys(PAINT) as PaintCell[]).indexOf(name);
  return cell(i * PAINT_CELL_PX, (i + 1) * PAINT_CELL_PX, ...STATION_BANDS.paint, 3);
}

/** What is drawn (fronts/layout.ts), its whole cell but for the half texel its neighbours would show in. */
export function frontCell(name: FrontName): AtlasCell {
  const [x, y, w, h] = FRONT_CELLS[name];
  return cell(x, x + w, STATION_ATLAS_SIZE + y, STATION_ATLAS_SIZE + y + h, 0.5);
}

/** How far within a drawn cell what is laid with it piece by piece keeps (texels): its smaller levels mix in what lies beside it, and every piece would show an edge (#300). */
export const PIECE_INSET_PX = 5;
/** A drawn thing that a surface is laid with in pieces, each a whole picture of it. */
export function pieceCell(name: FrontName): AtlasCell {
  const [x, y, w, h] = FRONT_CELLS[name];
  return cell(x, x + w, STATION_ATLAS_SIZE + y, STATION_ATLAS_SIZE + y + h, PIECE_INSET_PX);
}

/** What of a plant's cell its mesh takes: all within its margins (fronts/layout.ts), to the texel, as the hedge goes on into its own copy. */
export function plantCell(name: FrontName): AtlasCell {
  const [x, y, w, h] = FRONT_CELLS[name];
  const [side, end] = plantMargins(name);
  return cell(x + side, x + w - side, STATION_ATLAS_SIZE + y + end, STATION_ATLAS_SIZE + y + h - end, 0);
}

/** Part of a drawn thing's cell: x, y, width and height in its own units, from its upper left. */
export function frontPart(name: FrontName, [x, y, w, h]: readonly [number, number, number, number]): AtlasCell {
  const { u0, u1, v0, v1 } = frontCell(name);
  const [wide, high] = [FRONT_CELLS[name][4], frontHeight(name)];
  const [u, v] = [(u1 - u0) / wide, (v1 - v0) / high];
  return { u0: u0 + x * u, u1: u0 + (x + w) * u, v0: v1 - (y + h) * v, v1: v1 - y * v };
}

/**
 * The other train's paints (render/otherTrain.ts), in the end of the gloss band: [colour, x, y, width, height
 * (texels from its corner), and how much of it its own lamps light by night (its alpha, 1 − the share)].
 */
const TRAIN_X = 424;
const small = (i: number, half: 0 | 1 | null = null): readonly [number, number, number, number] => (half === null ? [(i % 8) * 11, 52 + Math.floor(i / 8) * 26, 11, 26] : [(i % 8) * 11, 78 + half * 13, 11, 13]);
const TRAIN = {
  ivory: [OTHER_TRAIN.ivory, 0, 0, 28, 52, 0.04],
  green: [OTHER_TRAIN.green, 28, 0, 28, 52, 0.04],
  door: [OTHER_TRAIN.door, 56, 0, 16, 52, 0.12],
  wall: [OTHER_TRAIN.wall, 72, 0, 16, 52, 0.62],
  rubber: [OTHER_TRAIN.rubber, ...small(0), 0.5],
  frame: [OTHER_TRAIN.frame, ...small(1), 0.5],
  roof: [OTHER_TRAIN.roof, ...small(2), 0.5],
  rail: [OTHER_TRAIN.rail, ...small(3), 0.5],
  seat: [OTHER_TRAIN.seat, ...small(4), 0.5],
  seatEdge: [OTHER_TRAIN.seatEdge, ...small(5), 0.55],
  strap: [OTHER_TRAIN.strap, ...small(6), 0.5],
  rack: [OTHER_TRAIN.rack, ...small(7), 0.6],
  cab: [OTHER_TRAIN.cab, ...small(12, 0), 0.3],
  headlamp: [OTHER_TRAIN.headlamp, ...small(13, 0), 1],
  tailLamp: [OTHER_TRAIN.tailLamp, ...small(14, 0), 1],
  bellows: [OTHER_TRAIN.bellows, ...small(12, 1), 0.5],
  sign: [OTHER_TRAIN.sign, ...small(13, 1), 0.7],
  glass: [OTHER_TRAIN.glass, ...small(15), 0.5],
} as const satisfies Record<string, readonly [number, number, number, number, number, number]>;
export type TrainCell = keyof typeof TRAIN;

export function trainCell(name: TrainCell): AtlasCell {
  const [, x, y, w, h] = TRAIN[name];
  const top = STATION_BANDS.gloss[0] + y;
  return cell(TRAIN_X + x, TRAIN_X + x + w, top, top + h, 2.5);
}

/** The cars' numbers, of a railway of our own, in the free corner under its paints: each a row of 5 by 7 dots a letter. */
const NUMBERS = ['WS271', 'WS272'] as const;
const NUMBER_CELL = [44, 13] as const;
const LETTERS: Readonly<Record<string, readonly number[]>> = {
  W: [17, 17, 17, 21, 21, 27, 17],
  S: [14, 17, 16, 14, 1, 17, 14],
  1: [4, 12, 4, 4, 4, 4, 14],
  2: [14, 17, 1, 6, 8, 16, 31],
  7: [31, 1, 2, 4, 4, 8, 8],
};

/** The number of the train's first car (0) or its second (1). */
export function numberCell(car: 0 | 1): AtlasCell {
  const top = STATION_BANDS.gloss[0] + 78 + car * NUMBER_CELL[1];
  return cell(TRAIN_X, TRAIN_X + NUMBER_CELL[0], top, top + NUMBER_CELL[1], 1.5);
}

/**
 * What the station makes add (#195), in the free end of the guide band, which the path to an exit, the only
 * thing laid with it, never reaches: a piece of brickwork, and flat paints of a few texels each. A flat paint
 * is drawn at its cell's middle ({@link flatCell}), so no smaller mip ever mixes it with its neighbour.
 */
const BRICK_X = 440;
const BRICK_W = 40;
const SWATCH_X = BRICK_X + BRICK_W;
export const SWATCH_PX = 4;
const SWATCH_ROWS = (STATION_BANDS.guide[1] - STATION_BANDS.guide[0]) / SWATCH_PX;
/** Of the brickwork's cell: the length of wall it shows, and its height (m). */
export const BRICK_CELL_M = [0.68, 0.34] as const;
export type Swatch = keyof typeof STATION_SWATCHES;
const SWATCHES = Object.keys(STATION_SWATCHES) as Swatch[];

/** One flat paint: a cell's middle on every corner. */
export const flatCell = ({ u0, u1, v0, v1 }: AtlasCell): AtlasCell => {
  const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2];
  return { u0: u, u1: u, v0: v, v1: v };
};

export function swatchCell(name: Swatch): AtlasCell {
  const i = SWATCHES.indexOf(name);
  const x = SWATCH_X + Math.floor(i / SWATCH_ROWS) * SWATCH_PX;
  const y = STATION_BANDS.guide[0] + (i % SWATCH_ROWS) * SWATCH_PX;
  return flatCell(cell(x, x + SWATCH_PX, y, y + SWATCH_PX, 0));
}

export const brickCell = (): AtlasCell => cell(BRICK_X, BRICK_X + BRICK_W, ...STATION_BANDS.guide, 1);

type Rgb = readonly [number, number, number];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (v: number): number => Math.min(Math.max(v, 0), 1);

/** A texel being painted: its colour, and its relief about flat. One, reused, as an atlas has a quarter of a million. */
const texel = new Float64Array(4);
/** Mix two colours into the texel (`a` to `b` by `t`), and set its relief. */
function mixTexel(a: Rgb, b: Rgb, t: number, relief: number): void {
  texel[0] = a[0] + (b[0] - a[0]) * t;
  texel[1] = a[1] + (b[1] - a[1]) * t;
  texel[2] = a[2] + (b[2] - a[2]) * t;
  texel[3] = relief;
}

/** Store the texel at byte `i`. */
function storeTexel(d: Uint8Array, i: number): void {
  d[i] = texel[0]!;
  d[i + 1] = texel[1]!;
  d[i + 2] = texel[2]!;
  d[i + 3] = Math.min(Math.max(RELIEF_FLAT + texel[3]!, 0), 255);
}

/** Fill a rectangle of the atlas with a function that paints {@link texel} for its texel. */
function fill(r: Raster, x0: number, y0: number, x1: number, y1: number, at: (x: number, y: number) => void): void {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      at(x - x0, y - y0);
      storeTexel(r.data, (y * r.width + x) * 4);
    }
  }
}

/** {@link fill} where every row is the same. */
function fillRows(r: Raster, x0: number, y0: number, x1: number, y1: number, at: (x: number) => void): void {
  fill(r, x0, y0, x1, y0 + 1, at);
  const row = r.width * 4;
  for (let y = y0 + 1; y < y1; y++) r.data.copyWithin(y * row + x0 * 4, y0 * row + x0 * 4, y0 * row + x1 * 4);
}

/** {@link fill} with one colour and relief. */
function fillFlat(r: Raster, x0: number, y0: number, x1: number, y1: number, color: Rgb, relief: number): void {
  const texels = texelsOf(r.data);
  const flat = texelOf(color, RELIEF_FLAT + relief);
  for (let y = y0; y < y1; y++) texels.fill(flat, y * r.width + x0, y * r.width + x1);
}

/** Texels a metre along the line, in the bands that run along it. */
const PX = STATION_ATLAS_SIZE / STATION_TILE_M;

/** One precast deck slab: broom-finished concrete, a joint round it, and its own wear. */
function paintSlab(r: Raster, x0: number, [y0, y1]: readonly [number, number], depth: number, tone: number, wear: Parameters<typeof weather>[2], rng: Random): void {
  const w = PLATFORM_SLAB_M * PX;
  const h = y1 - y0;
  const base = mix([0, 0, 0], bytesOf(STATION.platform), tone);
  const joint = bytesOf(STATION.joint);
  const grain = fbm(w, h, 64, 48, 2, rng);
  fill(r, x0, y0, x0 + w, y1, (x, y) => {
    const g = grain[y * w + x]! - 0.5;
    mixTexel(base, joint, clamp01(-g * 0.35), g * 24);
  });
  weather(r, { x0, y0, x1: x0 + w, y1, width: PLATFORM_SLAB_M, height: depth, relief: true }, wear, rng);
  // The joint last: dirt fills it whatever lies on the slab. It is less than 3 texels wide.
  const jointAt = (x: number, y: number): void => {
    const e = Math.min(x, w - 1 - x, (y * PX * depth) / h, ((h - 1 - y) * PX * depth) / h);
    if (e >= 3) return;
    const a = e < 1.5 ? 0.75 : 0.25;
    const i = ((y0 + y) * r.width + x0 + x) * 4;
    for (let c = 0; c < 3; c++) r.data[i + c] = r.data[i + c]! + (joint[c]! - r.data[i + c]!) * a;
    r.data[i + 3] = Math.max(r.data[i + 3]! - a * 60, 0);
  };
  for (let y = 0; y < h; y++) {
    const across = (Math.min(y, h - 1 - y) * PX * depth) / h < 3;
    for (let x = 0; x < w; x++) {
      jointAt(x, y);
      if (!across && x === 2) x = w - 4;
    }
  }
}

/** Tactile paving, one block deep: rounded dots (a warning), or bars along the way (a guide). */
function paintTactile(r: Raster, band: 'dots' | 'guide', rng: Random): void {
  const [y0, y1] = STATION_BANDS[band];
  const h = y1 - y0;
  const size = STATION_ATLAS_SIZE;
  const base = bytesOf(STATION.tactile);
  const high = bytesOf(STATION.tactileHigh);
  const low = bytesOf(STATION.tactileLow);
  const block = PLATFORM_TACTILE_M * PX;
  // A square block either way: its rows are coarser than its columns.
  const n = band === 'dots' ? 5 : 4;
  fill(r, 0, y0, size, y1, (x, y) => {
    const u = ((x + 0.5) % block) / block;
    const v = (y + 0.5) / h;
    const edge = Math.min(u, 1 - u, v, 1 - v);
    if (edge < 0.025) return mixTexel(low, low, 0, -50);
    const cv = Math.abs(((v * n) % 1) - 0.5);
    const cu = band === 'dots' ? Math.abs(((u * n) % 1) - 0.5) : Math.max(Math.abs(u - 0.5) * 1 - 0.36, 0) * n;
    const d = Math.sqrt(cu * cu + cv * cv) / (band === 'dots' ? 0.34 : 0.3);
    // No part of the ring round a dot or bar is raised.
    if (d >= 1) return mixTexel(base, low, d < 1.3 ? 0.35 : 0, 0);
    const top = Math.min((1 - d) * 2.5, 1);
    mixTexel(base, high, top, top * 80);
  });
  weather(r, { x0: 0, y0, x1: size, y1, width: STATION_TILE_M, height: PLATFORM_TACTILE_M }, { mottle: 0.07, grime: 0.18, grimeReach: 0.05, stains: 3, stainOpacity: 0.12 }, rng);
}

/** The coping: its white line worn through in places, the anti-slip grooves of its nosing outside it. */
function paintCoping(r: Raster, rng: Random): void {
  const [y0, y1] = STATION_BANDS.coping;
  const h = y1 - y0;
  const size = STATION_ATLAS_SIZE;
  const base = bytesOf(STATION.coping);
  const white = bytesOf(STATION.whiteLine);
  const joint = bytesOf(STATION.joint);
  const worn = fbm(size, h, 24, 4, 3, rng);
  fill(r, 0, y0, size, y1, (x, y) => {
    // From the platform's edge (the band's foot), in metres.
    const m = ((h - y - 0.5) / h) * PLATFORM_COPING_M;
    const seam = Math.min(x % (PLATFORM_SLAB_M * PX), PLATFORM_SLAB_M * PX - 1 - (x % (PLATFORM_SLAB_M * PX))) < 1.5;
    if (seam) return mixTexel(joint, joint, 0, -60);
    if (m > 0.12 && m < 0.27) return mixTexel(base, white, worn[y * size + x]! < 0.3 ? 0.55 : 0.96, 6);
    mixTexel(base, joint, m < 0.1 && y % 2 === 0 ? 0.25 : 0, 0);
  });
  weather(r, { x0: 0, y0, x1: size, y1, width: STATION_TILE_M, height: PLATFORM_COPING_M, relief: true }, { mottle: 0.09, stains: 2.5, stainOpacity: 0.16, cracks: 1 }, rng);
}

/** One precast panel of the platform's face: the coping's shadow, lifting sockets, water runs and moss. */
function paintFace(r: Raster, x0: number, rng: Random): void {
  const [y0, y1] = STATION_BANDS.face;
  const w = PLATFORM_SLAB_M * PX;
  const base = mix([0, 0, 0], bytesOf(STATION.platform), 0.94);
  const joint = bytesOf(STATION.joint);
  fillRows(r, x0, y0, x0 + w, y1, (x) => (Math.min(x, w - 1 - x) < 2 ? mixTexel(joint, joint, 0, -60) : mixTexel(base, base, 0, 0)));
  weather(
    r,
    { x0, y0, x1: x0 + w, y1, width: PLATFORM_SLAB_M, height: PLATFORM_HEIGHT_M, relief: true },
    { mottle: 0.1, grime: 0.4, grimeReach: 0.8, runs: 5, runOpacity: 0.4, moss: 0.4, cracks: 1, rust: 0.4 },
    rng,
  );
  const p = new CellPainter(r, x0, y0, w, y1 - y0);
  for (const u of [0.22, 0.78]) p.rect(w * u - 3, 7, 6, 3, joint, 1);
  fillFlat(r, x0, y0, x0 + w, y0 + 2, mix(base, joint, 0.75), -40);
}

/** One corrugated roof sheet: its waves running down the fall, a lap at its edges, rust and grime. */
function paintSheet(r: Raster, x0: number, rng: Random): void {
  const [y0, y1] = STATION_BANDS.roof;
  const w = PLATFORM_SLAB_M * PX;
  const high = bytesOf(STATION.roof);
  const low = bytesOf(STATION.roofLow);
  // A whole number of waves a sheet, even about its middle, so a sheet turned round still meets the next.
  const waves = 20;
  fillRows(r, x0, y0, x0 + w, y1, (x) => {
    const t = 0.5 - 0.5 * Math.cos((2 * Math.PI * waves * (x + 0.5)) / w);
    const lap = Math.min(x, w - 1 - x) < 3;
    mixTexel(low, high, lap ? 0.1 : 0.25 + 0.75 * t, (t - 0.5) * 90);
  });
  weather(
    r,
    { x0, y0, x1: x0 + w, y1, width: PLATFORM_SLAB_M, height: 4.5 },
    { mottle: 0.12, grime: 0.35, grimeReach: 0.9, rust: 2.5, rustFoot: 0.3, stains: 0.5, stainOpacity: 0.15 },
    rng,
  );
}

/** The bench's boards: grain along them. */
function paintWood(r: Raster, rng: Random): void {
  const [y0, y1] = STATION_BANDS.wood;
  const size = STATION_ATLAS_SIZE;
  const light = bytesOf(STATION.wood);
  const dark = bytesOf(STATION.woodDark);
  const grain = fbm(size, y1 - y0, 10, 8, 2, rng);
  fill(r, 0, y0, size, y1, (x, y) => {
    const g = grain[y * size + x]!;
    mixTexel(dark, light, clamp01((g - 0.25) * 1.9), (g - 0.5) * 60);
  });
}

/** The painted cells: grimier towards the foot, the outdoor steel rusting there. */
function paintPaint(r: Raster, rng: Random): void {
  const [y0, y1] = STATION_BANDS.paint;
  (Object.keys(PAINT) as PaintCell[]).forEach((name, i) => {
    const x0 = i * PAINT_CELL_PX;
    const x1 = i === Object.keys(PAINT).length - 1 ? STATION_ATLAS_SIZE : x0 + PAINT_CELL_PX;
    const base = bytesOf(PAINT[name]);
    fillFlat(r, x0, y0, x1, y1, base, 0);
    if (PLANTS.includes(name)) return;
    const clean = name === 'cabinet' || name === 'lampTube' || name === 'lampHousing';
    weather(
      r,
      { x0, y0, x1, y1, width: 0.5, height: 1 },
      { mottle: clean ? 0.02 : 0.05, grime: clean ? 0.12 : 0.28, grimeReach: 0.35, rustFoot: RUSTS.includes(name) ? 0.4 : 0 },
      rng,
    );
  });
}

/** A painter's sheen on what is smooth: its upper part lightened to an even edge. */
function sheen(r: Raster, x0: number, y0: number, w: number, h: number, by: number): void {
  for (let y = y0; y < y0 + h; y++) {
    const t = clamp01((0.42 - (y - y0) / h) * 12 + 0.5) * by;
    for (let i = (y * r.width + x0) * 4, end = i + w * 4; i < end; i += 4) for (let c = 0; c < 3; c++) r.data[i + c] = r.data[i + c]! + (255 - r.data[i + c]!) * t;
  }
}

/** The road's dust, thrown up over the foot of a sheet: thin at its top and thick at its foot (shares of the colour), and washed down it in streaks. */
function dustOnSheet(r: Raster, x0: number, y0: number, w: number, h: number, [top, foot]: readonly [number, number], rng: Random): void {
  const dust = bytesOf(WEAR.grime);
  for (let x = 0; x < w; x++) {
    const streak = rng.range(0.8, 1.2);
    for (let y = 0; y < h; y++) {
      const t = (top + (foot - top) * (y / h)) * streak;
      const i = ((y0 + y) * r.width + x0 + x) * 4;
      for (let c = 0; c < 3; c++) r.data[i + c] = r.data[i + c]! + (dust[c]! - r.data[i + c]!) * t;
    }
  }
}

/** The light of its windows on the sheet round them by night, in the alpha: strongest at the edge by them (an upper sheet's foot, a lower one's top), and at the middle of each. */
function glowOnSheet(r: Raster, x0: number, y0: number, w: number, h: number, upper: boolean): void {
  for (let y = 0; y < h; y++) {
    const from = clamp01(((upper ? h - 1 - y : y) - 2) / (h - 5));
    for (let x = 0; x < w; x++) {
      const along = 0.62 + 0.38 * Math.cos(((x + 0.5) / w - 0.5) * 2 * Math.PI);
      const lit = 0.05 + 0.15 * along * (1 - from) ** 3;
      r.data[((y0 + y) * r.width + x0 + x) * 4 + 3] = Math.round(255 * (1 - lit));
    }
  }
}

/** The other train's paints: its outside dusty towards its foot, with the marks of rain under what stands out. */
function paintTrain(r: Raster, rng: Random): void {
  const top = STATION_BANDS.gloss[0];
  for (const name of Object.keys(TRAIN) as TrainCell[]) {
    const [color, x, y, w, h, lit] = TRAIN[name];
    const [x0, y0] = [TRAIN_X + x, top + y];
    fillFlat(r, x0, y0, x0 + w, y0 + h, bytesOf(color), Math.round(255 * (1 - lit)) - RELIEF_FLAT);
    const region = { x0, y0, x1: x0 + w, y1: y0 + h, width: 1, height: 0.8 };
    if (name === 'green' || name === 'glass') sheen(r, x0, y0, w, h, name === 'glass' ? 0.42 : 0.12);
    if (name === 'ivory') weather(r, region, { mottle: 0.025, runs: 5, runOpacity: 0.14 }, rng);
    if (name === 'green') weather(r, region, { mottle: 0.05, runs: 6, runOpacity: 0.16 }, rng);
    if (name === 'green' || name === 'door') dustOnSheet(r, x0, y0, w, h, name === 'green' ? [0.16, 0.85] : [0.02, 0.5], rng);
    if (name === 'door') weather(r, region, { mottle: 0.03 }, rng);
    if (name === 'ivory' || name === 'green') glowOnSheet(r, x0, y0, w, h, name === 'ivory');
    if (name === 'wall' || name === 'seat') weather(r, region, { mottle: 0.03 }, rng);
  }
  NUMBERS.forEach((number, car) => {
    const [x0, y0] = [TRAIN_X, top + 78 + car * NUMBER_CELL[1]];
    // On the sheet as it is painted: some of its own cell again.
    const [, sx, sy, sw] = TRAIN.ivory;
    for (let y = 0; y < NUMBER_CELL[1]; y++) {
      for (let x = 0; x < NUMBER_CELL[0]; x++) {
        const from = ((top + sy + 36 + y) * r.width + TRAIN_X + sx + (x % sw)) * 4;
        const to = ((y0 + y) * r.width + x0 + x) * 4;
        for (let c = 0; c < 3; c++) r.data[to + c] = r.data[from + c]!;
        r.data[to + 3] = Math.round(255 * 0.95);
      }
    }
    const left = x0 + Math.floor((NUMBER_CELL[0] - (number.length * 7 - 2)) / 2);
    [...number].forEach((letter, k) => LETTERS[letter]!.forEach((row, j) => {
      for (let i = 0; i < 5; i++) if (row & (16 >> i)) fillFlat(r, left + k * 7 + i, y0 + 3 + j, left + k * 7 + i + 1, y0 + 4 + j, bytesOf(OTHER_TRAIN.rubber), Math.round(255 * 0.95) - RELIEF_FLAT);
    }));
  });
}

/** The makes' own (#195): brickwork in a stretcher bond, and the flat paints. */
function paintMakes(r: Raster, rng: Random): void {
  const [y0, y1] = STATION_BANDS.guide;
  const h = y1 - y0;
  const mortar = bytesOf(STATION_BRICK.mortar);
  const [courses, across] = [4, 2];
  const [bw, bh] = [BRICK_W / across, h / courses];
  const tones = Array.from({ length: courses * (across + 1) }, () => mix(bytesOf(STATION_BRICK.bricks[rng.int(0, STATION_BRICK.bricks.length)]!), [0, 0, 0], rng.range(0, 0.08)));
  fill(r, BRICK_X, y0, BRICK_X + BRICK_W, y1, (x, y) => {
    const course = Math.floor(y / bh);
    const along = x + (course % 2) * (bw / 2);
    // Round the cell, so that one piece of wall meets the next.
    const brick = tones[course * across + (Math.floor(along / bw) % across)]!;
    const joint = along % bw < 1 || y % bh < 1;
    const speck = (rng.next() - 0.5) * 0.12;
    if (joint) mixTexel(mortar, [0, 0, 0], 0.06 + speck / 2, -30);
    else mixTexel(brick, speck > 0 ? [255, 255, 255] : [0, 0, 0], Math.abs(speck), 20);
  });
  if (SWATCHES.length > SWATCH_ROWS * 7) throw new Error('too many paints for the free end of the guide band');
  SWATCHES.forEach((name, i) => {
    const x = SWATCH_X + Math.floor(i / SWATCH_ROWS) * SWATCH_PX;
    const y = y0 + (i % SWATCH_ROWS) * SWATCH_PX;
    fillFlat(r, x, y, x + SWATCH_PX, y + SWATCH_PX, bytesOf(STATION_SWATCHES[name]), 0);
  });
}

/** The notice board's glazed panel's size on its cell, for the mesh to keep its proportions (m). */
export const NOTICE_PANEL_M = [STATION_NOTICE_WIDTH_M - 0.1, STATION_NOTICE_HEIGHT_M - STATION_NOTICE_BOTTOM_M - 0.1] as const;

/** The depth of one row of the deck's slabs (m). */
export const DECK_SLAB_DEPTH_M = 1.9;

/** Paint the atlas. Pure: the same seeds paint the same bytes. */
export function paintStationAtlas(seed: number): Raster {
  const r = createRaster(STATION_ATLAS_SIZE, STATION_ATLAS_HEIGHT);
  const rng = createRandom(seed);
  paintCoping(r, rng);
  paintTactile(r, 'dots', rng);
  paintTactile(r, 'guide', rng);
  const w = PLATFORM_SLAB_M * PX;
  const old = { mottle: 0.1, grime: 0.22, grimeReach: 0.12, grimeRound: true } as const;
  paintSlab(r, 0, STATION_BANDS.deckA, DECK_SLAB_DEPTH_M, 1, { ...old, stains: 1.2 }, rng);
  paintSlab(r, w, STATION_BANDS.deckA, DECK_SLAB_DEPTH_M, 0.955, { ...old, stains: 2, cracks: 2 }, rng);
  paintSlab(r, 0, STATION_BANDS.deckB, DECK_SLAB_DEPTH_M, 1.03, { ...old, stains: 0.8, patches: 1, cracks: 1 }, rng);
  paintSlab(r, w, STATION_BANDS.deckB, DECK_SLAB_DEPTH_M, 0.975, { ...old, stains: 1.5, moss: 0.35 }, rng);
  for (let k = 0; k < STATION_PANELS; k++) {
    paintFace(r, k * w, rng);
    paintSheet(r, k * w, rng);
  }
  paintWood(r, rng);
  paintPaint(r, rng);
  fillFlat(r, 0, STATION_BANDS.gloss[0], STATION_ATLAS_SIZE, STATION_ATLAS_SIZE, bytesOf(STATION.noticeFrame), 0);
  paintTrain(r, createRandom(seed + 1));
  // From a stream of its own, after everything else, which stays as it was.
  paintMakes(r, createRandom(seed + 2));
  layFlat(r.data, r.width, STATION_ATLAS_SIZE);
  return r;
}
