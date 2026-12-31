import { VILLAGE } from '../palette';
import { createRandom, hash, type Random } from '../sim/random';
import { bytesOf, KAWARA_ATLAS_HEIGHT, KAWARA_ATLAS_WIDTH, KAWARA_BANDS, kawaraBandV, type KawaraBand, type Raster, type Rgb } from './bake';
import { fbm } from './noise';
import { texelOf, texelsOf } from './raster';
import { weather, type WearAmounts } from './wear';

/*
 * The houses' part of the kawara atlas (#68; render/bake.ts holds its bands): roofs of kawara in
 * three tones and of painted sheet, six wall finishes, and the glazed fronts and small fittings
 * as cells. A wall band is one storey of bare wall (WALL_STOREY_M) that repeats every
 * WALL_REPEAT_M along it, worn by the wear layer (render/wear.ts); its windows are geometry over
 * it (render/houseMesh.ts), so each house has its own. The bands' relief is read from their
 * painted luminance (render/bakeMaps.ts). Painted once, in plain byte arithmetic.
 *
 * Its alpha is the light a texel gives of its own, 255 for none: a lit window's paper screen and
 * the lamp behind it (surface.ts, SurfaceOptions.glow).
 */

/** The wall bands' size on a wall (m): one storey high, and how far along it before they repeat. */
export const WALL_STOREY_M = 2.9;
export const WALL_REPEAT_M = 5.8;
/** The kawara bands: courses down the slope and columns along the eave, and the size they span (m). */
export const KAWARA_COURSES = 16;
export const KAWARA_SLOPE_M = 5.6;
export const KAWARA_COLUMNS = 16;
export const KAWARA_EAVE_M = 4.8;
/** The eaves' underside: rafters across it, and the length its width spans (m). */
export const RAFTERS_REPEAT_M = 14.4;

/** The painted finishes of a wall and of a roof (world/houseLooks.ts picks them), and their bands. */
export const WALL_BANDS = {
  plaster: 'wallPlaster',
  ochre: 'wallOchre',
  mortar: 'wallMortar',
  yakisugi: 'wallYakisugi',
  boards: 'wallBoards',
  tin: 'wallTin',
} as const satisfies Record<string, KawaraBand>;
export const ROOF_BANDS = {
  ibushi: 'roof',
  silver: 'roofSilver',
  brown: 'roofBrown',
  tinRed: 'roofTin',
  tinBlue: 'wallTin',
} as const satisfies Record<string, KawaraBand>;

/** The flat colours, in order across the paint band: caps, frames, pipes and what stands about a house. */
const PAINT = {
  capIbushi: VILLAGE.kawara[1],
  capSilver: VILLAGE.kawaraSilver[1],
  capBrown: VILLAGE.kawaraBrown[1],
  capTinRed: VILLAGE.tinRed[0],
  capTinBlue: VILLAGE.tinBlue[0],
  white: VILLAGE.plaster[2],
  frameAlu: VILLAGE.windowFrame,
  frameBronze: VILLAGE.windowBronze,
  frameWood: VILLAGE.windowWood,
  gutterBrown: VILLAGE.gutter[0],
  gutterGrey: VILLAGE.gutter[1],
  aircon: VILLAGE.aircon[1],
  gas: VILLAGE.gas,
  pot: VILLAGE.pot,
  leafDark: VILLAGE.leaves[0],
  leaf: VILLAGE.leaves[1],
  flowerPink: VILLAGE.flowers[0],
  flowerYellow: VILLAGE.flowers[1],
  washWhite: VILLAGE.washing[0],
  washBlue: VILLAGE.washing[1],
  washPink: VILLAGE.washing[2],
  washYellow: VILLAGE.washing[3],
  steel: VILLAGE.steel,
  stone: VILLAGE.stone,
  solar: VILLAGE.solar,
  wood: VILLAGE.wood[1],
  woodDark: VILLAGE.wood[0],
  mortar: VILLAGE.mortar[1],
  footing: VILLAGE.footing[1],
  tin: VILLAGE.tinBlue[1],
  pole: VILLAGE.pole[1],
  poleDark: VILLAGE.pole[0],
  oldWood: VILLAGE.oldWood,
  fieldStoneDark: VILLAGE.fieldStone[0],
  fieldStone: VILLAGE.fieldStone[1],
  fieldStonePale: VILLAGE.fieldStone[2],
  fieldMoss: VILLAGE.fieldMoss[0],
  fieldMossLit: VILLAGE.fieldMoss[1],
  fieldEarth: VILLAGE.fieldEarth,
  groveLitter: VILLAGE.groveLitter[0],
  groveLitterLit: VILLAGE.groveLitter[1],
  groveDark: VILLAGE.groveDark,
} as const satisfies Record<string, number>;
export type HousePaint = keyof typeof PAINT;
export const PAINT_NAMES = Object.keys(PAINT) as HousePaint[];
/** How wide each is (texels): the atlas's width holds 42 of them. */
const PAINT_PX = 6;

/**
 * The glazed and fitted cells: band, first column and row in it, and size (texels). A window's cell is
 * the whole of it, frame and all, at about 34 texels a metre.
 */
const CELLS = {
  /** A wide sliding window down to the floor, four panes; and with a lit paper screen behind it. */
  sash4: ['glazing', 0, 0, 84, 68],
  sash4Lit: ['glazing', 84, 0, 84, 68],
  /** The entrance: a pair of lattice doors with frosted panes. */
  door: ['glazing', 168, 0, 60, 68],
  /** An air conditioner's front, its fan behind a grille; an electricity meter's box. */
  fan: ['glazing', 228, 0, 28, 21],
  meter: ['glazing', 228, 21, 14, 21],
  /** A sliding window in the wall, two panes: curtained, bare, and lit; and a small frosted one. */
  sash2: ['windows', 0, 0, 56, 40],
  sash2Curtain: ['windows', 56, 0, 56, 40],
  sash2Lit: ['windows', 112, 0, 56, 40],
  small: ['windows', 168, 0, 34, 24],
  smallLit: ['windows', 202, 0, 34, 24],
  /** Shutters drawn across a wide window. */
  amado: ['windows', 0, 40, 84, 20],
  /** The lattice vent high in a gable. */
  vent: ['windows', 84, 40, 40, 20],
  /** A greenhouse's film over its hoops, from its foot to its crown, FILM_M along it: sound, and old. */
  film: ['windows', 124, 40, 64, 20],
  filmWorn: ['windows', 190, 40, 64, 20],
} as const satisfies Record<string, readonly [KawaraBand, number, number, number, number]>;
export type HouseCell = keyof typeof CELLS;

/** A rectangle of the atlas in UV: v1 is its top. */
export interface UvRect {
  readonly u0: number;
  readonly u1: number;
  readonly v0: number;
  readonly v1: number;
}

/** A cell's UVs, inset half a texel. */
export function houseCell(name: HouseCell): UvRect {
  const [band, x, y, w, h] = CELLS[name];
  const top = KAWARA_BANDS[band][0] + y;
  return {
    u0: (x + 0.5) / KAWARA_ATLAS_WIDTH,
    u1: (x + w - 0.5) / KAWARA_ATLAS_WIDTH,
    v0: 1 - (top + h - 0.5) / KAWARA_ATLAS_HEIGHT,
    v1: 1 - (top + 0.5) / KAWARA_ATLAS_HEIGHT,
  };
}

/** The one texel a flat colour is sampled at: a face of it has the same UV at every corner, so no mip level blends it. */
export function housePaint(name: HousePaint): readonly [number, number] {
  const [r0, r1] = KAWARA_BANDS.paint;
  return [((PAINT_NAMES.indexOf(name) + 0.5) * PAINT_PX) / KAWARA_ATLAS_WIDTH, 1 - (r0 + r1) / 2 / KAWARA_ATLAS_HEIGHT];
}

/** A band's whole width, and its rows inset from its neighbours'. */
export function houseBand(band: KawaraBand): UvRect {
  const [v0, v1] = kawaraBandV(band);
  return { u0: 0, u1: 1, v0, v1 };
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Paints into one rectangle of the atlas, clipped to it. */
class CellRect {
  private readonly texels: Uint32Array;

  constructor(
    private readonly r: Raster,
    private readonly x0: number,
    private readonly y0: number,
    readonly w: number,
    readonly h: number,
  ) {
    this.texels = texelsOf(r.data);
  }

  /** Fill (x, y, w, h) with a colour, giving off `glow` (0–1) of it as light. */
  rect(x: number, y: number, w: number, h: number, c: Rgb, glow = 0): void {
    const texel = texelOf(c, 255 * (1 - glow));
    const xa = Math.max(Math.round(x), 0);
    const xb = Math.min(Math.round(x + w), this.w);
    if (xa >= xb) return;
    for (let j = Math.max(Math.round(y), 0), end = Math.min(Math.round(y + h), this.h); j < end; j++) {
      const o = (this.y0 + j) * this.r.width + this.x0;
      this.texels.fill(texel, o + xa, o + xb);
    }
  }

  /** Set one texel inside it to a colour, giving off `glow` of it. */
  set(x: number, y: number, c: Rgb, glow = 0): void {
    this.texels[(this.y0 + y) * this.r.width + this.x0 + x] = texelOf(c, 255 * (1 - glow));
  }

  /** Blend one texel towards a colour. */
  blend(x: number, y: number, c: Rgb, a: number): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = ((this.y0 + y) * this.r.width + this.x0 + x) * 4;
    const d = this.r.data;
    for (let k = 0; k < 3; k++) d[i + k] = d[i + k]! + (c[k]! - d[i + k]!) * a;
  }
}

/** The whole of a band, as a rectangle to paint into. */
function bandRect(atlas: Raster, band: KawaraBand): CellRect {
  const [r0, r1] = KAWARA_BANDS[band];
  return new CellRect(atlas, 0, r0, atlas.width, r1 - r0);
}

function cellRect(atlas: Raster, name: HouseCell): CellRect {
  const [band, x, y, w, h] = CELLS[name];
  return new CellRect(atlas, x, KAWARA_BANDS[band][0] + y, w, h);
}

/**
 * A kawara roof: courses of S-shaped tiles, a shadow under each course's lip, a crest highlight,
 * and some tiles a shade lighter or darker than their neighbours, more of them on an old roof.
 */
function paintKawaraBand(atlas: Raster, band: KawaraBand, tones: readonly number[], patina: number, rng: Random): void {
  const [r0, r1] = KAWARA_BANDS[band];
  const colors = tones.map(bytesOf);
  const width = atlas.width;
  const course = (r1 - r0) / KAWARA_COURSES;
  const column = width / KAWARA_COLUMNS;
  // One tile's levels, over its columns and its rows.
  const tile = new Uint8Array(course * column);
  for (let y = 0; y < course; y++) {
    for (let x = 0; x < column; x++) {
      // The S-tile's profile across its width: a rounded crest, then a trough.
      const b = 0.5 + 0.5 * Math.cos(2 * Math.PI * ((x + 0.5) / column - 0.3));
      let level = b > 0.9 ? 3 : b > 0.4 ? 2 : b > 0.12 ? 1 : 0;
      // Under the lip of the course above: shadow; the lip itself catches the light.
      if (y === 0) level = 0;
      else if (y === course - 1) level = Math.max(level, 2);
      tile[y * column + x] = level;
    }
  }
  const texels = texelsOf(atlas.data);
  const palette = Uint32Array.from(colors, (color) => texelOf(color));
  for (let c = 0; c < KAWARA_COURSES; c++) {
    for (let k = 0; k < KAWARA_COLUMNS; k++) {
      const p = rng.next();
      const shift = p < patina ? -1 : p > 1 - patina * 0.8 ? 1 : 0;
      for (let y = 0; y < course; y++) {
        for (let x = 0; x < column; x++) {
          let level = tile[y * column + x]!;
          if (level > 0 && level < 3) level += shift;
          texels[(r0 + c * course + y) * width + k * column + x] = palette[level]!;
        }
      }
    }
  }
}

/** Corrugated sheets, their waves running down the band: eight across it, some bleached, a lap where two meet. */
function paintSheetBand(atlas: Raster, band: KawaraBand, tones: readonly number[], rng: Random): void {
  const [r0, r1] = KAWARA_BANDS[band];
  const [low, high, pale] = tones.map(bytesOf) as [Rgb, Rgb, Rgb];
  const sheet = 32;
  const { width } = atlas;
  const texels = texelsOf(atlas.data);
  for (let s = 0; s < atlas.width / sheet; s++) {
    const tone = mix(high, pale, rng.next() < 0.3 ? rng.range(0.5, 1) : rng.range(0, 0.25));
    for (let x = 0; x < sheet; x++) {
      const wave = 0.5 - 0.5 * Math.cos((2 * Math.PI * (x + 0.5)) / 4);
      texels[r0 * width + s * sheet + x] = texelOf(mix(low, tone, x === 0 ? 0.1 : 0.35 + 0.65 * wave));
    }
  }
  for (let y = r0 + 1; y < r1; y++) texels.copyWithin(y * width, r0 * width, (r0 + 1) * width);
}

/** Upright boards, each its own shade between `tones`, a gap between them; `battens` nailed over every fifth gap. */
function paintBoards(atlas: Raster, band: KawaraBand, tones: readonly number[], worn: number, rng: Random): void {
  const p = bandRect(atlas, band);
  const [gap, body, pale] = tones.map(bytesOf) as [Rgb, Rgb, Rgb];
  const board = 8;
  for (let x = 0; x < p.w; x += board) {
    const c = mix(body, pale, rng.next() < worn ? rng.range(0.4, 1) : rng.range(0, 0.35));
    p.rect(x, 0, board, p.h, c);
    p.rect(x, 0, 1, p.h, gap);
    // Grain: a streak or two down it.
    for (let k = 0; k < 2; k++) p.rect(x + 2 + rng.int(0, board - 2), rng.int(0, p.h >> 1), 1, rng.int(p.h >> 2, p.h), mix(c, gap, 0.3));
  }
}

/** Lapped siding (shitami-ita): level boards, each shading the one below, held by upright battens. */
function paintSiding(atlas: Raster, band: KawaraBand, tones: readonly number[], rng: Random): void {
  const p = bandRect(atlas, band);
  const [gap, body, pale] = tones.map(bytesOf) as [Rgb, Rgb, Rgb];
  const lap = 4;
  for (let y = 0; y < p.h; y += lap) {
    // Long boards, close in tone: short ones of many tones read as bricks.
    for (let x = 0; x < p.w; x += 128) {
      const c = mix(body, pale, rng.next() < 0.2 ? rng.range(0.2, 0.45) : rng.range(0, 0.2));
      p.rect(x, y, 128, lap, c);
      p.rect(x, y, 128, 1, mix(c, gap, 0.7));
    }
  }
  for (let x = 12; x < p.w; x += 32) {
    p.rect(x, 0, 2, p.h, mix(body, pale, 0.3));
    p.rect(x + 2, 0, 1, p.h, mix(body, gap, 0.6));
  }
}

/** A flat coat, for the wear layer to work on. */
function paintCoat(atlas: Raster, band: KawaraBand, tone: number): void {
  const p = bandRect(atlas, band);
  p.rect(0, 0, p.w, p.h, bytesOf(tone));
}

/** Patches where a clay wall's top coat has come off, low on it, with a ragged edge. */
function peel(atlas: Raster, band: KawaraBand, count: number, rng: Random): void {
  const p = bandRect(atlas, band);
  const clay = bytesOf(VILLAGE.clay);
  const edge = mix(clay, [0, 0, 0], 0.35);
  const noise = fbm(64, 32, 8, 4, 2, rng);
  for (let k = 0; k < count; k++) {
    const cx = rng.range(20, p.w - 20);
    const cy = p.h * rng.range(0.62, 0.95);
    const rx = rng.range(10, 20);
    const ry = rng.range(5, 10);
    for (let y = Math.floor(cy - ry * 1.4); y < cy + ry * 1.4; y++) {
      for (let x = Math.floor(cx - rx * 1.4); x < cx + rx * 1.4; x++) {
        const n = noise[(((y % 32) + 32) % 32) * 64 + (x & 63)]! - 0.5;
        const t = Math.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2) + n * 1.6;
        if (t < 1) p.blend(x, y, t > 0.86 ? edge : clay, 0.75);
      }
    }
  }
}

/** Wear over a wall band. */
function wearWall(atlas: Raster, band: KawaraBand, amounts: WearAmounts, rng: Random): void {
  const [r0, r1] = KAWARA_BANDS[band];
  weather(atlas, { x0: 0, y0: r0, x1: atlas.width, y1: r1, width: WALL_REPEAT_M, height: WALL_STOREY_M }, amounts, rng);
  // The eaves' shadow, along the top.
  const p = bandRect(atlas, band);
  const shade = bytesOf(VILLAGE.wood[0]);
  for (let y = 0; y < 5; y++) for (let x = 0; x < p.w; x++) p.blend(x, y, shade, 0.4 * (1 - y / 5));
}

/** How many texels a glint on glass takes to come and to go. */
const GLINT_EDGE_PX = 2.6;

/**
 * Glass between `frame`s: the sky lying in it, bright high up and dark where one sees in, with a
 * soft slanting band of cloud across all the panes; `curtain` drawn part of the way behind it.
 */
function paintPanes(p: CellRect, x: number, y: number, w: number, h: number, panes: number, frame: Rgb, curtain: Rgb | null, rail = 0): void {
  const [dark, sky, bright] = VILLAGE.glass.map(bytesOf) as [Rgb, Rgb, Rgb];
  p.rect(x, y, w, h, frame);
  const x0 = x + 2;
  const x1 = x + w - 2;
  const y0 = y + 2;
  const y1 = y + h - 2;
  // Its edges come over a few texels: on or off by the texel, the slant would be a stair on a large screen.
  const soft = GLINT_EDGE_PX / (x1 - x0);
  const glint = (slant: number, from: number, to: number): number => Math.min(Math.max(Math.min(slant - from, to - slant) / soft + 0.5, 0), 1);
  for (let j = y0; j < y1; j++) {
    for (let i = x0; i < x1; i++) {
      const f = (j - y0) / (y1 - y0);
      const across = (i - x0) / (x1 - x0);
      let c = f < 0.5 ? mix(bright, sky, f * 1.4) : mix(sky, dark, Math.min((f - 0.5) * 2.2, 1));
      if (curtain && (across < 0.24 || across > 0.8) && f > 0.05) c = mix(c, curtain, i % 4 === 0 ? 0.4 : 0.62);
      const slant = across + f * 0.35;
      c = mix(c, bright, 0.45 * Math.max(glint(slant, 0.42, 0.6), glint(slant, 0.66, 0.71)));
      p.set(i, j, c);
    }
  }
  for (let k = 1; k < panes; k++) p.rect(x0 + ((x1 - x0) * k) / panes - 1, y0, 2, y1 - y0, frame);
  if (rail > 0) p.rect(x0, y0 + (y1 - y0) * rail, x1 - x0, 1, frame);
}

/** A lit window: a paper screen's lattice against the lamp, brighter towards the middle of the room. */
function paintLit(p: CellRect, x: number, y: number, w: number, h: number, panes: number, frame: Rgb, at: number, screen: boolean): void {
  const [edge, lamp] = VILLAGE.windowLit.map(bytesOf) as [Rgb, Rgb];
  const bar = bytesOf(VILLAGE.windowLitBar);
  p.rect(x, y, w, h, frame);
  const x0 = x + 2;
  const x1 = x + w - 2;
  const y0 = y + 2;
  const y1 = y + h - 2;
  const pane = (x1 - x0) / panes;
  for (let j = y0; j < y1; j++) {
    for (let i = x0; i < x1; i++) {
      const u = (i - x0) / (x1 - x0) - at;
      const v = (j - y0) / (y1 - y0) - 0.35;
      const near = Math.max(1 - Math.sqrt(u * 1.3 * (u * 1.3) + v * 1.1 * (v * 1.1)), 0);
      const k = Math.floor(((i - x0) % pane) + 0.5);
      const lattice = screen && (k === Math.round(pane / 3) || k === Math.round((2 * pane) / 3) || (j - y0) % 9 === 8);
      p.set(i, j, lattice ? mix(bar, lamp, 0.25) : mix(edge, lamp, near), (lattice ? 0.35 : 0.55 + 0.45 * near));
    }
  }
  for (let k = 1; k < panes; k++) p.rect(x0 + pane * k - 1, y0, 2, y1 - y0, frame);
}

/** The entrance: two sliding lattice doors, frosted panes behind thin bars, over a kick board, a pane above. */
function paintDoor(p: CellRect): void {
  const frame = bytesOf(VILLAGE.windowWood);
  const bar = mix(frame, bytesOf(VILLAGE.wood[0]), 0.4);
  const [, sky, bright] = VILLAGE.glass.map(bytesOf) as [Rgb, Rgb, Rgb];
  const pane = mix(mix(sky, bright, 0.35), bytesOf(VILLAGE.curtain[1]), 0.45);
  p.rect(0, 0, p.w, p.h, frame);
  p.rect(3, 3, p.w - 6, 9, mix(pane, bright, 0.4));
  for (const x0 of [3, p.w / 2 + 1]) {
    const w = p.w / 2 - 4;
    p.rect(x0, 15, w, 37, pane);
    for (let x = x0 + 4; x < x0 + w; x += 5) p.rect(x, 15, 1, 37, bar);
    for (const y of [27, 40]) p.rect(x0, y, w, 1, bar);
    p.rect(x0, 54, w, 10, bar);
  }
  p.rect(p.w / 2 - 1, 13, 2, p.h - 13, bar);
}

function paintCells(atlas: Raster): void {
  const alu = bytesOf(VILLAGE.windowFrame);
  const bronze = bytesOf(VILLAGE.windowBronze);
  const [, paper] = VILLAGE.curtain.map(bytesOf) as [Rgb, Rgb];
  for (const band of ['glazing', 'windows'] as const) {
    const p = bandRect(atlas, band);
    p.rect(0, 0, p.w, p.h, bronze);
  }
  const at = (name: HouseCell): CellRect => cellRect(atlas, name);
  const wide = at('sash4');
  paintPanes(wide, 0, 0, wide.w, wide.h, 4, alu, paper, 0.62);
  paintLit(at('sash4Lit'), 0, 0, wide.w, wide.h, 4, alu, 0.4, true);
  paintDoor(at('door'));
  const two = at('sash2');
  paintPanes(two, 0, 0, two.w, two.h, 2, alu, null);
  paintPanes(at('sash2Curtain'), 0, 0, two.w, two.h, 2, bronze, paper);
  paintLit(at('sash2Lit'), 0, 0, two.w, two.h, 2, bronze, 0.6, false);
  const small = at('small');
  small.rect(0, 0, small.w, small.h, alu);
  const [, sky, bright] = VILLAGE.glass.map(bytesOf) as [Rgb, Rgb, Rgb];
  small.rect(2, 2, small.w - 4, small.h - 4, mix(mix(sky, bright, 0.6), paper, 0.35));
  for (let x = 6; x < small.w - 3; x += 4) small.rect(x, 1, 1, small.h - 2, alu);
  paintLit(at('smallLit'), 0, 0, small.w, small.h, 2, alu, 0.5, false);

  // Shutters: ribbed panels, four across.
  const amado = at('amado');
  const [groove, shutter, pale] = VILLAGE.boards.map(bytesOf) as [Rgb, Rgb, Rgb];
  for (let k = 0; k < 4; k++) {
    const x = (amado.w * k) / 4;
    amado.rect(x, 0, amado.w / 4, amado.h, mix(shutter, pale, 0.25 + 0.15 * (k % 2)));
    for (let i = 3; i < amado.w / 4; i += 4) amado.rect(x + i, 0, 1, amado.h, mix(shutter, groove, 0.5));
    amado.rect(x, 0, 1, amado.h, groove);
  }
  amado.rect(0, 0, amado.w, 2, groove);
  const vent = at('vent');
  vent.rect(0, 0, vent.w, vent.h, groove);
  for (let x = 1; x < vent.w; x += 4) vent.rect(x, 1, 2, vent.h - 2, shutter);

  const fan = at('fan');
  const [grille, shell] = VILLAGE.aircon.map(bytesOf) as [Rgb, Rgb];
  fan.rect(0, 0, fan.w, fan.h, shell);
  for (let y = 0; y < fan.h; y++) {
    for (let x = 0; x < fan.w; x++) {
      const d = Math.hypot(x + 0.5 - 11, y + 0.5 - fan.h / 2);
      if (d < 8.5) fan.blend(x, y, grille, Math.round(d) % 2 === 0 ? 0.85 : 0.55);
    }
  }
  fan.rect(22, 3, 1, fan.h - 6, grille);
  const meter = at('meter');
  meter.rect(0, 0, meter.w, meter.h, mix(shell, grille, 0.2));
  meter.rect(3, 4, meter.w - 6, 8, bright);
  meter.rect(4, 9, meter.w - 8, 1, grille);
}

/** The eaves' underside: boards between the rafters, paler where the rafters catch the light. */
function paintRafters(atlas: Raster): void {
  const p = bandRect(atlas, 'rafters');
  const [dark, body, pale] = VILLAGE.wood.map(bytesOf) as [Rgb, Rgb, Rgb];
  p.rect(0, 0, p.w, p.h, dark);
  for (let x = 2; x < p.w; x += 8) p.rect(x, 0, 3, p.h, mix(body, pale, 0.5));
}

/** The eave's edge under a kawara roof: the round ends of its tiles over a shadow, one to a column. */
function paintEaves(atlas: Raster): void {
  const p = bandRect(atlas, 'eaves');
  const tones = VILLAGE.kawara.map(bytesOf) as [Rgb, Rgb, Rgb, Rgb];
  p.rect(0, 0, p.w, p.h, tones[0]);
  const column = p.w / KAWARA_COLUMNS;
  for (let x = 0; x < p.w; x++) {
    for (let y = 0; y < p.h; y++) {
      const d = Math.hypot((x % column) + 0.5 - column * 0.3, (y + 0.5 - p.h * 0.45) * 1.35);
      if (d < 4.6) p.blend(x, y, d < 2 ? tones[3] : tones[2], 0.85);
      else if (y < 3) p.blend(x, y, tones[1], 0.9);
    }
  }
}

/** The length of tunnel a film cell spans (m), a hoop every eighth of it. */
export const FILM_M = 16;

/**
 * Film over hoops, from its foot to its crown: what grows behind it low down, the open sky's cool light on its side, the
 * sun's coming through from beyond it higher up, and a soft light along its shoulder where it bends over.
 */
function paintFilm(p: CellRect, worn: boolean, rng: Random): void {
  const [low, cool, warm, shoulder] = VILLAGE.film.map(bytesOf) as [Rgb, Rgb, Rgb, Rgb];
  const dull = bytesOf(VILLAGE.filmWorn);
  const hoop = bytesOf(VILLAGE.filmHoop);
  const ease = (t: number): number => { const c = Math.min(Math.max(t, 0), 1); return c * c * (3 - 2 * c); };
  for (let y = 0; y < p.h; y++) {
    const up = 1 - (y + 0.5) / p.h;
    let c0 = mix(low, cool, ease(up / 0.3));
    c0 = mix(c0, warm, ease((up - 0.28) / 0.36));
    c0 = mix(c0, shoulder, Math.max(0, 1 - Math.abs(up - 0.8) / 0.16));
    if (worn) c0 = mix(c0, dull, 0.45);
    for (let x = 0; x < p.w; x++) {
      // A hoop every eighth of it, only just seen through the film.
      const d = Math.min(x % 8, 8 - (x % 8));
      const c = d === 0 ? mix(c0, hoop, 0.4) : d === 1 ? mix(c0, hoop, 0.1) : c0;
      p.set(x, y, c, (worn ? 0.03 : 0.05) + (worn ? 0.13 : 0.26) * ease((up - 0.25) / 0.55));
    }
  }
  // Grime run down it from the crown, more of it on the old.
  for (let k = 0; k < (worn ? 10 : 4); k++) {
    const x = rng.int(0, p.w);
    for (let y = rng.int(1, 8); y < p.h; y++) p.blend(x, y, low, worn ? 0.2 : 0.1);
  }
}

const SALT = 0x68a1;

/**
 * Paint the houses' bands into the atlas. Pure: the same seed paints the same bytes. Each band has
 * a random stream of its own, so none moves when another's painter changes.
 */
export function paintHouses(atlas: Raster, seed: number): void {
  let k = 0;
  const own = (): Random => createRandom(hash(seed, k++, SALT));
  paintKawaraBand(atlas, 'roof', VILLAGE.kawara, 0.12, own());
  paintKawaraBand(atlas, 'roofSilver', VILLAGE.kawaraSilver, 0.26, own());
  paintKawaraBand(atlas, 'roofBrown', VILLAGE.kawaraBrown, 0.14, own());
  // Only an old roof and a sheet one are weathered: the others' tiles vary enough by themselves, and a roof is the most to paint.
  const roofWear = (band: KawaraBand, amounts: WearAmounts): void => {
    const [r0, r1] = KAWARA_BANDS[band];
    weather(atlas, { x0: 0, y0: r0, x1: atlas.width, y1: r1, width: WALL_REPEAT_M, height: KAWARA_SLOPE_M }, amounts, own());
  };
  roofWear('roofSilver', { mottle: 0.16, stains: 1.1, stainOpacity: 0.3, runs: 0.8, runOpacity: 0.25 });
  paintSheetBand(atlas, 'roofTin', VILLAGE.tinRed, own());
  roofWear('roofTin', { mottle: 0.16, grime: 0.25, grimeReach: 1, rust: 1.6, rustFoot: 0.35 });

  // Old white plaster gone cream, patched and stained; the clay coat come off in places; mortar streaked
  // under its windows; charred boards silvering; bare siding; a sheet wall rusting from its foot.
  paintCoat(atlas, 'wallPlaster', VILLAGE.plaster[1]);
  wearWall(atlas, 'wallPlaster', { mottle: 0.07, grime: 0.42, grimeReach: 0.7, runs: 2.2, runOpacity: 0.26, stains: 0.35, stainOpacity: 0.12, patches: 1, cracks: 1 }, own());
  paintCoat(atlas, 'wallOchre', VILLAGE.ochre[1]);
  const clay = own();
  wearWall(atlas, 'wallOchre', { mottle: 0.12, grime: 0.4, grimeReach: 0.8, runs: 1.6, runOpacity: 0.26, cracks: 1 }, clay);
  peel(atlas, 'wallOchre', 2, clay);
  paintCoat(atlas, 'wallMortar', VILLAGE.mortar[1]);
  wearWall(atlas, 'wallMortar', { mottle: 0.1, grime: 0.36, grimeReach: 0.9, runs: 3.4, runOpacity: 0.4, stains: 0.4, stainOpacity: 0.16, cracks: 2 }, own());
  paintBoards(atlas, 'wallYakisugi', VILLAGE.yakisugi, 0.22, own());
  wearWall(atlas, 'wallYakisugi', { mottle: 0.2, grime: 0.2, grimeReach: 0.5 }, own());
  paintSiding(atlas, 'wallBoards', VILLAGE.boards, own());
  wearWall(atlas, 'wallBoards', { mottle: 0.16, grime: 0.4, grimeReach: 0.7, runs: 1, runOpacity: 0.2 }, own());
  paintSheetBand(atlas, 'wallTin', VILLAGE.tinBlue, own());
  wearWall(atlas, 'wallTin', { mottle: 0.12, grime: 0.25, grimeReach: 0.6, rust: 2.2, rustFoot: 0.6 }, own());

  paintRafters(atlas);
  paintEaves(atlas);
  paintCells(atlas);
  paintFilm(cellRect(atlas, 'film'), false, own());
  paintFilm(cellRect(atlas, 'filmWorn'), true, own());
  const paint = bandRect(atlas, 'paint');
  PAINT_NAMES.forEach((name, i) => paint.rect(i * PAINT_PX, 0, PAINT_PX, paint.h, bytesOf(PAINT[name])));
}
