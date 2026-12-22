import {
  ClampToEdgeWrapping,
  DataTexture,
  type DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three';
import {
  BAKE_ALTOCUMULUS_SHAPES,
  BAKE_CIRRUS_SHAPES,
  BAKE_CLOUD_SHAPES,
  BAKE_SEED,
  POSTER_SEED,
  type CloudLayerKind,
} from '../config';
import { ALBEDO, FOREST, POSTER, VENDING, VILLAGE } from '../palette';
import { paintStationAtlas } from './stationAtlas';
import { createRandom, hash, hash01, type Random } from '../sim/random';
import { bakeMaps, bakeWaves, createMapTextures, fillMapTextures, type MapTextures } from './bakeMaps';
import {
  ALTOCUMULUS_SIZE,
  CIRRUS_SIZE,
  cloudLayerTexture,
  cloudRaster,
  paintAltocumulus,
  paintCirrus,
} from './cloudBake';

// Startup texture painting. Everything here runs once, on the CPU, into small RGBA rasters
// (brush-like strokes over posterised noise); the GPU only samples the results. Painting
// is plain arithmetic on byte arrays rather than Canvas2D, so it is seeded and deterministic,
// needs no DOM, and is the same on every browser.

/** Side of the tiling surface textures (texels). */
const TILE_SIZE = 128;
/** Cloud shapes: 2:1, wide cumulus. */
const CLOUD_WIDTH = 256;
const CLOUD_HEIGHT = 128;
/** Side of the tiling dither pattern that keeps the sky gradient from banding. */
const DITHER_SIZE = 64;

export interface Raster {
  readonly width: number;
  readonly height: number;
  /** RGBA, row-major, top row first. */
  readonly data: Uint8Array;
}

export type Rgb = readonly [number, number, number];

/** Bytes of an sRGB `0xRRGGBB` number. */
export function bytesOf(hex: number): Rgb {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

export function createRaster(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Blend `color` over the texel at (x, y), wrapping around the edges so the result tiles. */
function blend(r: Raster, x: number, y: number, color: Rgb, alpha: number): void {
  const i = (mod(y, r.height) * r.width + mod(x, r.width)) * 4;
  const d = r.data;
  d[i] = (d[i] ?? 0) + (color[0] - (d[i] ?? 0)) * alpha;
  d[i + 1] = (d[i + 1] ?? 0) + (color[1] - (d[i + 1] ?? 0)) * alpha;
  d[i + 2] = (d[i + 2] ?? 0) + (color[2] - (d[i + 2] ?? 0)) * alpha;
}

/**
 * One brush stroke from (x0, y0) to (x1, y1): round, antialiased, tapering towards both
 * ends like a dab of paint, and wrapping around the tile edges.
 */
function stroke(
  r: Raster,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  color: Rgb,
  opacity: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy || 1e-6;
  const minX = Math.floor(Math.min(x0, x1) - radius - 1);
  const maxX = Math.ceil(Math.max(x0, x1) + radius + 1);
  const minY = Math.floor(Math.min(y0, y1) - radius - 1);
  const maxY = Math.ceil(Math.max(y0, y1) + radius + 1);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5 - x0;
      const py = y + 0.5 - y0;
      const t = Math.min(Math.max((px * dx + py * dy) / len2, 0), 1);
      const ex = px - t * dx;
      const ey = py - t * dy;
      const taper = radius * (0.45 + 0.55 * Math.sin(Math.PI * t));
      const coverage = Math.min(Math.max(taper + 0.5 - Math.sqrt(ex * ex + ey * ey), 0), 1);
      if (coverage > 0) blend(r, x, y, color, coverage * opacity);
    }
  }
}

/**
 * Tiling value noise posterised to `levels` flat steps (0 … levels - 1): `cellsX` × `cellsY`
 * lattice cells across the tile, plus a half-strength octave at twice the frequency.
 */
function posterisedNoise(
  width: number,
  height: number,
  cellsX: number,
  cellsY: number,
  levels: number,
  rng: Random,
): Uint8Array {
  const octave = (cx: number, cy: number): Float32Array => {
    const lattice = Float32Array.from({ length: cx * cy }, () => rng.next());
    const at = (i: number, j: number): number => lattice[mod(j, cy) * cx + mod(i, cx)] ?? 0;
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const fx = ((x + 0.5) / width) * cx;
        const fy = ((y + 0.5) / height) * cy;
        const i = Math.floor(fx);
        const j = Math.floor(fy);
        const sx = (fx - i) * (fx - i) * (3 - 2 * (fx - i));
        const sy = (fy - j) * (fy - j) * (3 - 2 * (fy - j));
        const top = at(i, j) + (at(i + 1, j) - at(i, j)) * sx;
        const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sx;
        out[y * width + x] = top + (bottom - top) * sy;
      }
    }
    return out;
  };
  const coarse = octave(cellsX, cellsY);
  const fine = octave(cellsX * 2, cellsY * 2);
  const steps = new Uint8Array(width * height);
  for (let i = 0; i < steps.length; i++) {
    // The sum spans about 0.15–0.85 in practice; stretch it before cutting into steps.
    const v = ((coarse[i] ?? 0) * 2 + (fine[i] ?? 0)) / 3;
    const stretched = Math.min(Math.max((v - 0.2) / 0.6, 0), 0.999);
    steps[i] = Math.floor(stretched * levels);
  }
  return steps;
}

/** Fill a raster with flat colours picked from `colors` by posterised noise steps. */
function fillSteps(r: Raster, steps: Uint8Array, colors: readonly Rgb[]): void {
  for (let i = 0; i < steps.length; i++) {
    const c = colors[Math.min(steps[i] ?? 0, colors.length - 1)] ?? [0, 0, 0];
    r.data[i * 4] = c[0];
    r.data[i * 4 + 1] = c[1];
    r.data[i * 4 + 2] = c[2];
  }
}

export function paintGrass(seed: number): Raster {
  const rng = createRandom(seed);
  const colors = ALBEDO.grass.map(bytesOf);
  const r = createRaster(TILE_SIZE, TILE_SIZE);
  fillSteps(r, posterisedNoise(TILE_SIZE, TILE_SIZE, 4, 4, 3, rng), colors);
  // Blades: short, nearly upright dabs, dark and light.
  for (let i = 0; i < 520; i++) {
    const x = rng.next() * TILE_SIZE;
    const y = rng.next() * TILE_SIZE;
    const length = rng.range(4, 10);
    const lean = rng.range(-0.35, 0.35);
    const pick = rng.next();
    const color = (pick < 0.35 ? colors[0] : pick < 0.75 ? colors[2] : colors[3]) ?? [0, 0, 0];
    stroke(r, x, y, x + Math.sin(lean) * length, y - Math.cos(lean) * length, rng.range(0.6, 1.1), color, 0.85);
  }
  return r;
}

// River valleys and the coast (#30): beach sand and river gravel.

/** Sand and gravel: soft patches of the sand colours, with pebbles and wave-laid streaks. */
export function paintSand(seed: number): Raster {
  const rng = createRandom(seed);
  const colors = ALBEDO.sand.map(bytesOf);
  const r = createRaster(TILE_SIZE, TILE_SIZE);
  fillSteps(r, posterisedNoise(TILE_SIZE, TILE_SIZE, 4, 6, 3, rng), colors.slice(1));
  // Long faint streaks along u, where the waves left the sand in lines.
  for (let i = 0; i < 70; i++) {
    const x = rng.next() * TILE_SIZE;
    const y = rng.next() * TILE_SIZE;
    const color = (rng.next() < 0.5 ? colors[3] : colors[1]) ?? [0, 0, 0];
    stroke(r, x, y, x + rng.range(10, 30), y + rng.range(-1, 1), rng.range(0.5, 0.9), color, 0.45);
  }
  // Pebbles: small round dabs, dark and light.
  for (let i = 0; i < 260; i++) {
    const x = rng.next() * TILE_SIZE;
    const y = rng.next() * TILE_SIZE;
    const color = (rng.next() < 0.6 ? colors[0] : colors[3]) ?? [0, 0, 0];
    stroke(r, x, y, x + rng.range(-0.6, 0.6), y + rng.range(-0.6, 0.6), rng.range(0.6, 1.3), color, 0.7);
  }
  return r;
}

export function paintWoodGrain(seed: number): Raster {
  const rng = createRandom(seed);
  const colors = ALBEDO.woodGrain.map(bytesOf);
  const r = createRaster(TILE_SIZE, TILE_SIZE);
  // Planks of grain run along y: broad bands across x, stretched along y.
  fillSteps(r, posterisedNoise(TILE_SIZE, TILE_SIZE, 12, 2, 3, rng).map((s) => s + 1), colors);
  // Grain lines: wavy strokes the full height of the tile, with whole waves so they tile.
  const segment = 8;
  for (let i = 0; i < 46; i++) {
    const x0 = rng.next() * TILE_SIZE;
    const amplitude = rng.range(0.5, 2.5);
    const waves = 1 + Math.floor(rng.next() * 3);
    const phase = rng.next() * Math.PI * 2;
    const dark = rng.next() < 0.7;
    const color = (dark ? colors[0] : colors[3]) ?? [0, 0, 0];
    const radius = rng.range(0.35, 0.75);
    const xAt = (y: number): number =>
      x0 + amplitude * Math.sin(phase + (y / TILE_SIZE) * Math.PI * 2 * waves);
    for (let y = 0; y < TILE_SIZE; y += segment) {
      stroke(r, xAt(y), y, xAt(y + segment), y + segment, radius, color, dark ? 0.6 : 0.45);
    }
  }
  return r;
}

/** Moquette tiles across one seat: the pattern is fine, and the seats' own shape is the shader's. */
export const MOQUETTE_TILES_PER_SEAT = 4;
/** Texels across one repeat of the moquette's woven figure. */
const MOQUETTE_FIGURE = 32;

/**
 * Seat moquette: a cut pile woven in a small regular figure, as on a commuter bench: a lattice of
 * dashes with a dot in each lozenge, over a twill just lighter and darker than the ground.
 * Regular, so that repeating it across the bench shows no tile; the seats, their seams and
 * their wear are drawn over it (render/light/cabin.ts).
 */
export function paintMoquette(seed: number): Raster {
  const rng = createRandom(seed);
  const colors = ALBEDO.moquette.map(bytesOf);
  const r = createRaster(TILE_SIZE, TILE_SIZE);
  for (let y = 0; y < TILE_SIZE; y++) moquetteRow(r, y, rng, colors as [Rgb, Rgb, Rgb, Rgb]);
  return r;
}

/** One row of {@link paintMoquette}, of its yarns: dark, ground, raised and light. */
function moquetteRow(r: Raster, y: number, rng: Random, yarns: readonly [Rgb, Rgb, Rgb, Rgb]): void {
  const [dark, ground, raised, light] = yarns;
  const n = MOQUETTE_FIGURE;
  for (let x = 0, i = y * TILE_SIZE * 4; x < TILE_SIZE; x++, i += 4) {
    // Across the lozenge's two diagonals, from the nearest lattice line.
    const u = (x + y) % n;
    const v = (x - y + TILE_SIZE) % n;
    const toU = Math.min(u, n - u);
    const toV = Math.min(v, n - v);
    const near = Math.min(toU, toV);
    const along = toU < toV ? v : u;
    // Over a twill, the lattice's dashes, the dot in the lozenge, and a darker line beside the dashes.
    let toward = raised;
    let k = (x + 2 * y) % 4 < 2 ? 0.35 : 0;
    if (near < 2 && along % 8 < 5) {
      toward = light;
      k = 0.5 - 0.15 * near;
    } else if (Math.abs(u - n / 2) + Math.abs(v - n / 2) < 5) {
      toward = light;
      k = 0.6;
    } else if (near < 4) {
      toward = dark;
      k = 0.3;
    }
    // Every tuft of the pile stands a little differently.
    const tuft = 0.9 + 0.2 * rng.next();
    r.data[i] = Math.min(255, (ground[0] + (toward[0] - ground[0]) * k) * tuft);
    r.data[i + 1] = Math.min(255, (ground[1] + (toward[1] - ground[1]) * k) * tuft);
    r.data[i + 2] = Math.min(255, (ground[2] + (toward[2] - ground[2]) * k) * tuft);
    r.data[i + 3] = 255;
  }
}

// Ad posters: fictional, abstract adverts in the interior. Each is built from a layout
// template (chosen by a hash of the seed and the poster's index) out of colour blocks, simple
// shapes (a sun over hills, a cup, circles, waves) and rounded bars standing in for text. No
// writing, no brands, no places: every colour comes from POSTER in the palette.

/** One poster's cell in the atlas (texels), 3:2 landscape. */
export const POSTER_CELL_WIDTH = 192;
export const POSTER_CELL_HEIGHT = 128;
/** Cells across and down the atlas. */
export const POSTER_ATLAS_COLUMNS = 4;
export const POSTER_ATLAS_ROWS = 4;
/** How many posters the atlas holds. */
export const POSTER_COUNT = POSTER_ATLAS_COLUMNS * POSTER_ATLAS_ROWS;
/** The layout templates a poster is drawn from. */
export const POSTER_TEMPLATES = ['landscape', 'cup', 'headline', 'split', 'waves'] as const;
export type PosterTemplate = (typeof POSTER_TEMPLATES)[number];

/** The layout template of poster `index` for a seed: a hash of (seed, index). */
export function posterTemplate(seed: number, index: number): PosterTemplate {
  return POSTER_TEMPLATES[hash(seed, index, POSTER_TEMPLATE_SALT) % POSTER_TEMPLATES.length] ?? 'headline';
}

const POSTER_TEMPLATE_SALT = 0x51a7;
const POSTER_PAINT_SALT = 0x5a1d;

/** A signed distance (texels, negative inside) at a cell-local point. */
type Sdf = (x: number, y: number) => number;

/**
 * `Math.hypot(x, y)`, exactly, without its cost when either is 0: most texels of a box, so the
 * poster atlas paints in about half the time at startup.
 */
function hypot2(x: number, y: number): number {
  return x === 0 ? Math.abs(y) : y === 0 ? Math.abs(x) : Math.hypot(x, y);
}

/** Paints shapes into one cell of an atlas, clipped to the cell, antialiased by distance. */
export class CellPainter {
  constructor(
    private readonly r: Raster,
    private readonly ox: number,
    private readonly oy: number,
    readonly w: number,
    readonly h: number,
  ) {}

  /** Fill where `sdf` < 0 inside the box (x0, y0)–(x1, y1), with a one-texel soft edge. */
  fill(x0: number, y0: number, x1: number, y1: number, sdf: Sdf, color: Rgb, opacity = 1): void {
    const minX = Math.max(Math.floor(x0) - 1, 0);
    const maxX = Math.min(Math.ceil(x1) + 1, this.w - 1);
    const minY = Math.max(Math.floor(y0) - 1, 0);
    const maxY = Math.min(Math.ceil(y1) + 1, this.h - 1);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const coverage = Math.min(Math.max(0.5 - sdf(x + 0.5, y + 0.5), 0), 1);
        // The blend of `blend`, inlined: the cell lies inside the atlas, so nothing wraps.
        if (coverage > 0) {
          const alpha = coverage * opacity;
          const i = ((this.oy + y) * this.r.width + this.ox + x) * 4;
          const d = this.r.data;
          d[i] = (d[i] as number) + (color[0] - (d[i] as number)) * alpha;
          d[i + 1] = (d[i + 1] as number) + (color[1] - (d[i + 1] as number)) * alpha;
          d[i + 2] = (d[i + 2] as number) + (color[2] - (d[i + 2] as number)) * alpha;
        }
      }
    }
  }

  rect(x: number, y: number, w: number, h: number, color: Rgb, radius = 0): void {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rad = Math.min(radius, w / 2, h / 2);
    this.fill(x, y, x + w, y + h, (px, py) => {
      const qx = Math.abs(px - cx) - w / 2 + rad;
      const qy = Math.abs(py - cy) - h / 2 + rad;
      return hypot2(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
    }, color);
  }

  /** A rounded bar standing in for a line of text. */
  bar(x: number, y: number, w: number, h: number, color: Rgb): void {
    this.rect(x, y, w, h, color, h / 2);
  }

  circle(cx: number, cy: number, radius: number, color: Rgb): void {
    this.fill(cx - radius, cy - radius, cx + radius, cy + radius, (px, py) => Math.hypot(px - cx, py - cy) - radius, color);
  }

  ring(cx: number, cy: number, radius: number, width: number, color: Rgb): void {
    const outer = radius + width / 2;
    this.fill(cx - outer, cy - outer, cx + outer, cy + outer, (px, py) => Math.abs(Math.hypot(px - cx, py - cy) - radius) - width / 2, color);
  }

  /** A triangle (a hill, a sail), points in any order. */
  triangle(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, color: Rgb): void {
    const sign = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) > 0 ? 1 : -1;
    const edge = (x0: number, y0: number, x1: number, y1: number): ((px: number, py: number) => number) => {
      const ex = x1 - x0;
      const ey = y1 - y0;
      const length = Math.hypot(ex, ey) || 1;
      return (px, py) => (sign * (ex * (py - y0) - ey * (px - x0))) / length;
    };
    const ab = edge(ax, ay, bx, by);
    const bc = edge(bx, by, cx, cy);
    const ca = edge(cx, cy, ax, ay);
    this.fill(
      Math.min(ax, bx, cx),
      Math.min(ay, by, cy),
      Math.max(ax, bx, cx),
      Math.max(ay, by, cy),
      (px, py) => -Math.min(ab(px, py), bc(px, py), ca(px, py)),
      color,
    );
  }

  /** Everything below a wave line across the cell, from row `y` with an amplitude and wavelength. */
  wave(y: number, amplitude: number, wavelength: number, phase: number, color: Rgb): void {
    this.fill(0, y - amplitude, this.w, this.h, (px, py) => y + amplitude * Math.sin((px / wavelength) * Math.PI * 2 + phase) - py, color);
  }
}

/** Pick one of `items` with the generator. */
function pick<T>(rng: Random, items: readonly T[]): T {
  const item = items[Math.floor(rng.next() * items.length)];
  if (item === undefined) throw new Error('pick from an empty list');
  return item;
}

/** Two different picks from `items`. */
function pickTwo<T>(rng: Random, items: readonly T[]): [T, T] {
  const i = Math.floor(rng.next() * items.length);
  const j = (i + 1 + Math.floor(rng.next() * (items.length - 1))) % items.length;
  return [items[i] as T, items[j] as T];
}

/** Lines of "text": rounded bars of varied lengths, left-aligned at (x, y). */
function textLines(p: CellPainter, rng: Random, x: number, y: number, width: number, lines: number, height: number, gap: number, color: Rgb): void {
  for (let i = 0; i < lines; i++) {
    const w = width * (i === lines - 1 ? rng.range(0.35, 0.6) : rng.range(0.7, 1));
    p.bar(x, y + i * (height + gap), w, height, color);
  }
}

/** Paint poster `index` for a seed into its cell of the atlas raster. */
function paintPoster(r: Raster, seed: number, index: number): void {
  const col = index % POSTER_ATLAS_COLUMNS;
  const row = Math.floor(index / POSTER_ATLAS_COLUMNS);
  const p = new CellPainter(r, col * POSTER_CELL_WIDTH, row * POSTER_CELL_HEIGHT, POSTER_CELL_WIDTH, POSTER_CELL_HEIGHT);
  const rng = createRandom(hash(seed, index, POSTER_PAINT_SALT));
  const w = POSTER_CELL_WIDTH;
  const h = POSTER_CELL_HEIGHT;
  const paper = bytesOf(pick(rng, POSTER.paper));
  const [a, b] = pickTwo(rng, POSTER.accent).map(bytesOf) as [Rgb, Rgb];
  const headline = bytesOf(POSTER.ink[0]);
  const body = bytesOf(POSTER.ink[1]);
  const light = bytesOf(POSTER.light);
  p.rect(0, 0, w, h, paper);

  switch (posterTemplate(seed, index)) {
    case 'landscape': {
      // A picture panel: sun over two hills, with a caption below it.
      const ph = h * 0.66;
      p.rect(0, 0, w, ph, a);
      const sx = w * rng.range(0.55, 0.8);
      p.circle(sx, ph * 0.38, h * 0.16, bytesOf(POSTER.accent[2]));
      p.circle(sx, ph * 0.38, h * 0.09, light);
      p.triangle(-w * 0.1, ph, w * rng.range(0.25, 0.4), ph * rng.range(0.25, 0.4), w * 0.8, ph, b);
      p.triangle(w * 0.35, ph, w * rng.range(0.65, 0.8), ph * rng.range(0.4, 0.55), w * 1.1, ph, bytesOf(POSTER.accent[4]));
      p.bar(w * 0.08, ph + h * 0.08, w * 0.5, h * 0.09, headline);
      textLines(p, rng, w * 0.08, ph + h * 0.21, w * 0.42, 1, h * 0.045, h * 0.03, body);
      p.circle(w * 0.84, ph + h * 0.17, h * 0.1, b);
      break;
    }
    case 'cup': {
      // A product on a big disc, with bars to its right.
      p.circle(w * 0.3, h * 0.52, h * 0.4, a);
      const cx = w * 0.3;
      const cw = h * 0.34;
      p.ring(cx + cw * 0.55, h * 0.52, h * 0.08, h * 0.04, light);
      p.rect(cx - cw / 2, h * 0.36, cw, h * 0.34, light, h * 0.06);
      p.rect(cx - cw / 2 + h * 0.04, h * 0.42, cw * 0.18, h * 0.2, b, h * 0.03);
      p.bar(cx - cw * 0.8, h * 0.74, cw * 1.6, h * 0.05, light);
      p.bar(w * 0.6, h * 0.22, w * 0.32, h * 0.11, headline);
      textLines(p, rng, w * 0.6, h * 0.42, w * 0.3, 3, h * 0.045, h * 0.045, body);
      p.bar(w * 0.6, h * 0.76, w * 0.2, h * 0.09, b);
      break;
    }
    case 'headline': {
      // A colour band across the top, big stacked headline bars, circles in a corner.
      p.rect(0, 0, w, h * 0.2, a);
      p.bar(w * 0.07, h * 0.3, w * rng.range(0.55, 0.7), h * 0.12, headline);
      p.bar(w * 0.07, h * 0.48, w * rng.range(0.4, 0.55), h * 0.12, b);
      textLines(p, rng, w * 0.07, h * 0.68, w * 0.45, 2, h * 0.045, h * 0.05, body);
      p.circle(w * 0.8, h * 0.66, h * 0.2, b);
      p.circle(w * 0.9, h * 0.42, h * 0.1, a);
      p.circle(w * 0.72, h * 0.86, h * 0.06, bytesOf(POSTER.accent[2]));
      break;
    }
    case 'split': {
      // Two blocks side by side: a bold circle motif on one, bars on the paper.
      const left = rng.next() < 0.5;
      const bx = left ? 0 : w * 0.5;
      const tx = left ? w * 0.56 : w * 0.06;
      p.rect(bx, 0, w * 0.5, h, a);
      p.circle(bx + w * 0.25, h * 0.5, h * 0.3, light);
      p.circle(bx + w * 0.25, h * 0.5, h * 0.18, b);
      p.circle(bx + w * 0.38, h * 0.24, h * 0.07, light);
      p.bar(tx, h * 0.2, w * 0.36, h * 0.1, headline);
      textLines(p, rng, tx, h * 0.4, w * 0.36, 3, h * 0.045, h * 0.05, body);
      p.bar(tx, h * 0.78, w * 0.18, h * 0.08, a);
      break;
    }
    case 'waves': {
      // A sea of layered waves under a sky, a sail, and a caption box.
      p.rect(0, 0, w, h, a);
      p.circle(w * 0.18, h * 0.24, h * 0.1, light);
      p.wave(h * 0.55, h * 0.04, w * 0.35, rng.next() * 6, b);
      p.wave(h * 0.7, h * 0.035, w * 0.28, rng.next() * 6, bytesOf(POSTER.accent[5]));
      p.triangle(w * 0.62, h * 0.52, w * 0.62, h * 0.2, w * 0.76, h * 0.52, light);
      p.rect(w * 0.06, h * 0.78, w * 0.6, h * 0.16, paper, h * 0.04);
      p.bar(w * 0.1, h * 0.83, w * 0.32, h * 0.06, headline);
      p.circle(w * 0.86, h * 0.84, h * 0.08, bytesOf(POSTER.accent[2]));
      break;
    }
  }
}

/** The poster atlas: POSTER_COUNT posters for a seed, in a grid of cells. Pure. */
export function paintPosters(seed: number): Raster {
  const r = createRaster(POSTER_CELL_WIDTH * POSTER_ATLAS_COLUMNS, POSTER_CELL_HEIGHT * POSTER_ATLAS_ROWS);
  for (let i = 0; i < POSTER_COUNT; i++) paintPoster(r, seed, i);
  return r;
}

/** The atlas rectangle (u0, v0, u1, v1; v = 1 at the top) of poster `index`, for its quad's UVs. */
export function posterUv(index: number): readonly [number, number, number, number] {
  const i = ((index % POSTER_COUNT) + POSTER_COUNT) % POSTER_COUNT;
  const col = i % POSTER_ATLAS_COLUMNS;
  const row = Math.floor(i / POSTER_ATLAS_COLUMNS);
  // Half a texel in from each edge, so filtering never bleeds in a neighbour.
  const du = 0.5 / (POSTER_CELL_WIDTH * POSTER_ATLAS_COLUMNS);
  const dv = 0.5 / (POSTER_CELL_HEIGHT * POSTER_ATLAS_ROWS);
  return [
    col / POSTER_ATLAS_COLUMNS + du,
    1 - (row + 1) / POSTER_ATLAS_ROWS + dv,
    (col + 1) / POSTER_ATLAS_COLUMNS - du,
    1 - row / POSTER_ATLAS_ROWS - dv,
  ];
}

interface Puff {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  /** Depth offset towards the viewer (texels), so puffs overlap in a set order. */
  readonly z: number;
}

/** The cloud's flat base, as a fraction of the shape's height from the top. */
const CLOUD_BASE = 0.8;
/** Softness (texels) of the smooth union of billows, which rounds the creases between them. */
const CLOUD_CREASE = 2.5;
/** Softness of the smooth union of the billows' outlines (fraction of a billow's radius). */
const CLOUD_MERGE = 0.06;
/** The cumulus's dome radius (texels) and its billows' weight in its height (cloudBake.ts). */
const CUMULUS_DOME = 22;
const CUMULUS_RELIEF = 0.7;

function cloudPuffs(rng: Random): Puff[] {
  const w = CLOUD_WIDTH;
  const h = CLOUD_HEIGHT;
  const baseY = h * CLOUD_BASE;
  const margin = 3;
  const puffs: Puff[] = [];
  const add = (x: number, y: number, r: number): void => {
    const fit = Math.min(r, y - margin, x - margin, w - margin - x);
    if (fit > 2.5) puffs.push({ x, y, r: fit, z: rng.next() * fit * 0.4 });
  };
  // A mound peaking off-centre: 0 at the ends, 1 at the peak.
  const peak = rng.range(0.38, 0.62);
  const profile = (t: number): number =>
    Math.pow(Math.max(t < peak ? (t - 0.06) / (peak - 0.06) : (0.94 - t) / (0.94 - peak), 0), 0.7);
  // The body: overlapping billows sitting on the flat base.
  const body = 9 + Math.floor(rng.next() * 3);
  for (let i = 0; i < body; i++) {
    const t = 0.1 + (0.8 * (i + rng.range(0.3, 0.7))) / body;
    const p = profile(t);
    const r = h * (0.1 + 0.12 * p) * rng.range(0.85, 1.15);
    add(w * t, baseY - r * 0.5 - p * h * 0.06, r);
  }
  // Towers heaped on the mound, highest at its peak.
  const towers = 12 + Math.floor(rng.next() * 5);
  for (let i = 0; i < towers; i++) {
    const t = rng.range(peak - 0.26, peak + 0.26);
    const p = profile(t);
    const r = h * rng.range(0.06, 0.12) * (0.7 + 0.5 * p);
    add(w * t, baseY - h * (0.14 + 0.4 * p * rng.range(0.5, 1)), r);
  }
  // Small billows on the upper outline of the big ones: the cauliflower edge.
  const big = puffs.slice();
  for (let i = 0; i < 22; i++) {
    const p = big[Math.floor(rng.next() * big.length)];
    if (!p) break;
    const a = rng.range(-Math.PI * 0.92, -Math.PI * 0.08);
    add(p.x + Math.cos(a) * p.r * 0.85, p.y + Math.sin(a) * p.r * 0.85, p.r * rng.range(0.22, 0.42));
  }
  return puffs;
}

/**
 * A soft-edged cumulus: R holds a density whose 0.5 level is the outline (so it can be cut
 * crisply at any scale); G, B and A its lighting maps (cloudBake.ts): a 2.5D normal and a
 * thickness, from a dome over its distance field and the relief of its billows.
 */
export function paintCloud(seed: number): Raster {
  const rng = createRandom(seed);
  const w = CLOUD_WIDTH;
  const h = CLOUD_HEIGHT;
  const puffs = cloudPuffs(rng);
  const baseY = h * CLOUD_BASE;
  const field = new Float32Array(w * h);
  const surface = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let fieldSum = 0;
      let sum = 0;
      for (const p of puffs) {
        const dx = (x + 0.5 - p.x) / p.r;
        const dy = (y + 0.5 - p.y) / p.r;
        const d2 = dx * dx + dy * dy;
        // Beyond twice a billow's radius its share of the union is negligible (< e^-16).
        if (d2 > 4) continue;
        fieldSum += Math.exp((1 - Math.sqrt(d2)) / CLOUD_MERGE);
        if (d2 < 1) sum += Math.exp((p.z + p.r * Math.sqrt(1 - d2)) / CLOUD_CREASE);
      }
      // A smooth union of the billows, so close ones merge without gaps; the flat base cuts it.
      const f = fieldSum > 0 ? CLOUD_MERGE * Math.log(fieldSum) : -1;
      field[y * w + x] = Math.min(f, (baseY - y - 0.5) / (h * 0.5));
      // Smooth maximum of the billows' front surfaces (texels towards the viewer).
      surface[y * w + x] = sum > 0 ? CLOUD_CREASE * Math.log(sum) : 0;
    }
  }
  const density = new Float32Array(w * h);
  for (let i = 0; i < density.length; i++) density[i] = Math.min(Math.max(0.5 + (field[i] ?? 0) * 2.5, 0), 1);
  return cloudRaster(density, w, h, { domeRadius: CUMULUS_DOME, relief: surface, reliefWeight: CUMULUS_RELIEF });
}

/** Uniform random bytes in R: an ordered-free dither pattern sampled by screen position. */
export function paintDither(seed: number): Raster {
  const rng = createRandom(seed);
  const r = createRaster(DITHER_SIZE, DITHER_SIZE);
  for (let i = 0; i < DITHER_SIZE * DITHER_SIZE; i++) r.data[i * 4] = Math.floor(rng.next() * 256);
  return r;
}

export interface BakedImages {
  /** The seed the images were painted from (the lazily painted cloud layers use it too). */
  readonly seed: number;
  readonly grass: Raster;
  readonly waves: Raster;
  readonly woodGrain: Raster;
  readonly moquette: Raster;
  readonly posters: Raster;
  /** The cumulus shapes (the altocumulus and cirrus are painted on first use: cloudBake.ts). */
  readonly clouds: readonly Raster[];
  readonly dither: Raster;
  readonly kawara: Raster;
  readonly sand: Raster;
  /** The station's trim atlas, its relief in its alpha (stationAtlas.ts). */
  readonly station: Raster;
}

/** Paint every image for a seed. Pure: the same seed paints the same bytes. */
export function paintImages(seed: number, cloudShapes = BAKE_CLOUD_SHAPES): BakedImages {
  return {
    seed,
    grass: paintGrass(seed + 1),
    waves: bakeWaves(seed + 2),
    woodGrain: paintWoodGrain(seed + 3),
    moquette: paintMoquette(seed + 5),
    posters: paintPosters(POSTER_SEED),
    clouds: Array.from({ length: cloudShapes }, (_, i) => paintCloud(seed + 100 + i)),
    dither: paintDither(seed + 4),
    kawara: paintKawara(seed + 29),
    sand: paintSand(seed + 6),
    station: paintStationAtlas(seed + 30, seed + 27),
  };
}

export interface BakedTextures {
  readonly grass: DataTexture;
  readonly waves: DataTexture;
  readonly woodGrain: DataTexture;
  /** Seat fabric: one seat per tile, the seam between seats down its middle. */
  readonly moquette: DataTexture;
  /** The interior's ad posters, one per cell (see {@link posterUv}). */
  readonly posters: DataTexture;
  /**
   * Each cloud layer's shapes, one array texture per layer (a layer of it per shape): R density
   * (outline at 0.5), G and B the 2.5D normal's x and y, A the thickness (cloudBake.ts). Rows
   * are stored top first (an array texture cannot be flipped on upload). The cumulus is painted
   * with the rest; the altocumulus and cirrus, which only Medium and up draw, when first shown
   * (paintCloudLayer), so Low never pays for them.
   */
  readonly clouds: Readonly<Record<CloudLayerKind, DataArrayTexture>>;
  /** Screen-space dither, sampled per pixel by gradients that would otherwise band. */
  readonly dither: DataTexture;
  /** Kawara roof tiles and the village's and forest's other surfaces, in bands (KAWARA_BANDS). */
  readonly kawara: DataTexture;
  /** Beach sand and river gravel. */
  readonly sand: DataTexture;
  /** The station's trim atlas: its platform, roof, furniture and fronts, in bands (stationAtlas.ts). */
  readonly station: DataTexture;
  /**
   * The tiles' normal and ORM maps (render/bakeMaps.ts): empty until a preset first draws them
   * ({@link bakeSurfaceMaps}).
   */
  readonly maps: MapTextures;
}

type TextureKind = 'tile' | 'atlas' | 'dither' | 'waves';

function toTexture(raster: Raster, kind: TextureKind): DataTexture {
  const texture = new DataTexture(raster.data, raster.width, raster.height, RGBAFormat, UnsignedByteType);
  // Rows are stored top first; flip so v = 1 is the top, as for an image.
  texture.flipY = true;
  if (kind === 'dither') {
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.magFilter = texture.minFilter = NearestFilter;
    texture.colorSpace = NoColorSpace;
    texture.generateMipmaps = false;
  } else {
    const tiles = kind === 'tile' || kind === 'waves';
    texture.wrapS = texture.wrapT = tiles ? RepeatWrapping : ClampToEdgeWrapping;
    texture.magFilter = LinearFilter;
    // The poster atlas is seen at a fixed distance, near its own size, so it needs no mipmaps:
    // their smaller levels would blend each cell's edge with its neighbour's.
    const atlas = kind === 'atlas';
    texture.minFilter = atlas ? LinearFilter : LinearMipmapLinearFilter;
    texture.generateMipmaps = !atlas;
    // Surface textures and posters are colours.
    texture.colorSpace = kind === 'waves' ? NoColorSpace : SRGBColorSpace;
  }
  texture.needsUpdate = true;
  return texture;
}

/**
 * Turn painted images into GPU textures (uploaded on first use). The altocumulus and cirrus
 * layers are painted on first use, from the images' seed.
 */
export function createTextures(images: BakedImages): Omit<BakedTextures, 'maps'> {
  const { seed } = images;
  return {
    grass: toTexture(images.grass, 'tile'),
    waves: toTexture(images.waves, 'waves'),
    woodGrain: toTexture(images.woodGrain, 'tile'),
    moquette: toTexture(images.moquette, 'tile'),
    posters: toTexture(images.posters, 'atlas'),
    clouds: {
      cumulus: cloudLayerTexture(images.clouds),
      altocumulus: cloudLayerTexture({ ...ALTOCUMULUS_SIZE, shapes: BAKE_ALTOCUMULUS_SHAPES }, (i) => paintAltocumulus(seed + 200 + i)),
      cirrus: cloudLayerTexture({ ...CIRRUS_SIZE, shapes: BAKE_CIRRUS_SHAPES }, (i) => paintCirrus(seed + 300 + i)),
    },
    dither: toTexture(images.dither, 'dither'),
    kawara: kawaraTexture(images.kawara),
    sand: toTexture(images.sand, 'tile'),
    station: stationTexture(images.station),
  };
}

let baked: BakedTextures | null = null;
let bakes = 0;
/** The painted images, kept (their textures hold the same data) until the maps are baked. */
let paintedImages: BakedImages | null = null;
let mapBakes = 0;
let times: BakeTimes = { paintMs: 0, mapsMs: 0 };

/**
 * How long the bake took (ms of CPU on the main thread): the startup painting, and the normal
 * and ORM maps with their textures' layers (0 until a preset first draws them).
 */
export interface BakeTimes {
  readonly paintMs: number;
  readonly mapsMs: number;
}

/**
 * The startup textures. The first call paints them; every later call returns the same
 * textures, so materials share them and nothing is ever re-painted. The maps' textures are
 * made empty here, and filled by {@link bakeSurfaceMaps}.
 */
export function getBakedTextures(): BakedTextures {
  if (!baked) {
    bakes++;
    const start = performance.now();
    const images = paintImages(BAKE_SEED);
    times = { paintMs: performance.now() - start, mapsMs: 0 };
    paintedImages = images;
    baked = { ...createTextures(images), maps: createMapTextures(images) };
  }
  return baked;
}

/**
 * Bake the normal and ORM maps from the painting into the shared map textures: once, the first
 * time a preset draws them (render/surface.ts), so Low, which never does, never pays for them.
 */
export function bakeSurfaceMaps(): MapTextures {
  const { maps } = getBakedTextures();
  if (paintedImages) {
    mapBakes++;
    const start = performance.now();
    fillMapTextures(maps, bakeMaps(paintedImages, BAKE_SEED));
    times = { ...times, mapsMs: performance.now() - start };
    paintedImages = null;
  }
  return maps;
}

/** How many times the maps have been baked (at most once). */
export function mapBakeCount(): number {
  return mapBakes;
}

/** How many times the textures have been painted (at most once). */
export function bakeCount(): number {
  return bakes;
}

/** How long the bake took (zero before it, and the maps' before they are baked). */
export function bakeTimes(): BakeTimes {
  return times;
}

// Stations (#27): the vending machine's face, painted once like the posters: fictional, with
// no brand and no writing, only colour blocks (palette.ts, VENDING), into the station's trim
// atlas (stationAtlas.ts).

/** The vending machine face's size (texels), about the cabinet's 0.9 × 1.85 m front. */
export const VENDING_FRONT_WIDTH = 104;
export const VENDING_FRONT_HEIGHT = 212;
const VENDING_PAINT_SALT = 0x7e4d;

/**
 * The vending machine's face: a colour band along the top, a display window of drink dummies
 * (three rows of rounded colour blocks over small buttons), a dark coin panel at the right and
 * a dark take-out slot near the bottom. Pure: the same seed paints the same bytes.
 */
export function paintVendingFront(seed: number): Raster {
  const w = VENDING_FRONT_WIDTH;
  const h = VENDING_FRONT_HEIGHT;
  const r = createRaster(w, h);
  const p = new CellPainter(r, 0, 0, w, h);
  const rng = createRandom(hash(seed, 0, VENDING_PAINT_SALT));
  const cabinet = bytesOf(VENDING.cabinet);
  const band = bytesOf(VENDING.band);
  const drinks = VENDING.drinks.map(bytesOf);
  p.rect(0, 0, w, h, cabinet);
  // The band of colour across the top, and a thin stripe along the bottom.
  p.rect(0, 0, w, h * 0.08, band);
  p.rect(0, h * 0.95, w, h * 0.05, band);
  // The display window: three shelves of dummies, each over a row of buttons.
  const left = w * 0.07;
  const right = w * 0.93;
  const top = h * 0.11;
  const bottom = h * 0.56;
  p.rect(left - 2, top - 2, right - left + 4, bottom - top + 4, bytesOf(VENDING.panel), 3);
  p.rect(left, top, right - left, bottom - top, bytesOf(VENDING.display), 2);
  const rows = 3;
  const columns = 5;
  const shelf = (bottom - top) / rows;
  const slot = (right - left) / columns;
  for (let row = 0; row < rows; row++) {
    for (let c = 0; c < columns; c++) {
      const color = pick(rng, drinks);
      const cx = left + slot * (c + 0.5);
      const base = top + shelf * (row + 1) - shelf * 0.24;
      // A can (short, round-shouldered) or a bottle (tall, with a cap).
      const bottle = rng.next() < 0.4;
      const dw = slot * (bottle ? 0.5 : 0.62);
      const dh = shelf * (bottle ? 0.66 : 0.5);
      p.rect(cx - dw / 2, base - dh, dw, dh, color, dw * 0.3);
      if (bottle) p.rect(cx - dw * 0.22, base - dh - shelf * 0.08, dw * 0.44, shelf * 0.1, color, 1);
      else p.rect(cx - dw / 2, base - dh * 0.6, dw, dh * 0.22, bytesOf(VENDING.drinks[8]), 1);
      // The button under it.
      p.rect(cx - slot * 0.22, base + shelf * 0.07, slot * 0.44, shelf * 0.1, bytesOf(VENDING.button), 1.5);
    }
  }
  // The coin panel, right of the middle, and a small block of colour beside it.
  p.rect(w * 0.62, h * 0.6, w * 0.3, h * 0.17, bytesOf(VENDING.panel), 3);
  p.rect(w * 0.7, h * 0.63, w * 0.06, h * 0.05, bytesOf(VENDING.button), 1);
  p.rect(w * 0.66, h * 0.71, w * 0.22, h * 0.03, bytesOf(VENDING.slot), 1);
  p.rect(w * 0.08, h * 0.62, w * 0.44, h * 0.08, band, 3);
  // The take-out slot.
  p.rect(w * 0.12, h * 0.81, w * 0.76, h * 0.1, bytesOf(VENDING.slot), 4);
  return r;
}

/**
 * The trim atlas repeats along the line and is clamped down, so no band wraps. The deck is seen at
 * a grazing angle: without anisotropy the exit path loses its bars at Low, and 4 costs Low more.
 */
function stationTexture(raster: Raster): DataTexture {
  const texture = toTexture(raster, 'tile');
  texture.wrapT = ClampToEdgeWrapping;
  texture.anisotropy = 2;
  return texture;
}

// Villages and forests: the kawara atlas (render/villages.ts, render/forests.ts)
//
// One atlas holds every painted surface of the village and forest layers, so all their
// instanced meshes share one material: the kawara roof tiles, the walls under them, the
// vending machines' fronts (fictional, no brand) and the foliage, in horizontal bands, plus flat
// swatches. It repeats across (u), so a roof or a wall tiles along its length, and each band is
// mapped from its own rows in v. Bands of similar colour sit next to each other, so the mip
// levels that blend neighbouring bands far away change little.

/** Size of the kawara atlas (texels). */
export const KAWARA_ATLAS_WIDTH = 128;
export const KAWARA_ATLAS_HEIGHT = 512;
/** The atlas's bands: first and past-the-last raster row (top row first). */
export const KAWARA_BANDS = {
  roof: [0, 128],
  ridge: [128, 144],
  soffit: [144, 160],
  wallLower: [160, 224],
  wallUpper: [224, 272],
  plaster: [272, 288],
  footing: [288, 296],
  vermilion: [296, 304],
  bark: [304, 320],
  cedar: [320, 360],
  broadleaf: [360, 400],
  blocks: [400, 416],
  vendingDeep: [416, 464],
  vendingPale: [464, 512],
} as const satisfies Record<string, readonly [number, number]>;
export type KawaraBand = keyof typeof KAWARA_BANDS;
/** Tile courses down the roof band, and the slope it spans (m): about 0.35 m a course. */
export const KAWARA_COURSES = 16;
export const KAWARA_SLOPE_M = 5.6;
/** Tile columns across the atlas, and the eave length the atlas's width spans (m). */
export const KAWARA_COLUMNS = 8;
export const KAWARA_EAVE_M = 2.4;
/** The block wall's band: its courses of blocks, and the wall length its width spans (m), a block to BLOCK_M. */
export const BLOCK_COURSES = 3;
export const BLOCK_M = 0.4;
export const BLOCKS_REPEAT_M = 3.2;
/** Where, across the band, the middle of a pale block of its middle course is: the coping's plain concrete. */
export const BLOCK_COPING_U = 0.125;
/** The wall bands: the wall length one window repeats over, and the storey height each spans (m). */
export const WALL_REPEAT_M = 3.6;
export const WALL_STOREY_M = 2.9;

/**
 * The v range of an atlas band (v = 1 at the top row), inset a texel and a half from its edges
 * so that sampling never reaches the neighbouring band at full resolution.
 */
export function kawaraBandV(band: KawaraBand): readonly [number, number] {
  const [r0, r1] = KAWARA_BANDS[band];
  return [1 - (r1 - 1.5) / KAWARA_ATLAS_HEIGHT, 1 - (r0 + 1.5) / KAWARA_ATLAS_HEIGHT];
}

/** Set the texel at (x, y), wrapping x. */
function put(r: Raster, x: number, y: number, color: Rgb): void {
  const i = (y * r.width + mod(x, r.width)) * 4;
  r.data[i] = color[0];
  r.data[i + 1] = color[1];
  r.data[i + 2] = color[2];
}

/** Fill the rectangle [x0, x1) × [y0, y1) of a raster with a colour. */
function rect(r: Raster, x0: number, y0: number, x1: number, y1: number, color: Rgb): void {
  for (let y = Math.max(0, y0); y < Math.min(r.height, y1); y++) for (let x = x0; x < x1; x++) put(r, x, y, color);
}

/** Copy a band painted on its own (wrapping both ways while painted) into the atlas's rows. */
function copyBand(atlas: Raster, band: KawaraBand, painted: Raster): void {
  const [r0, r1] = KAWARA_BANDS[band];
  atlas.data.set(painted.data.subarray(0, (r1 - r0) * atlas.width * 4), r0 * atlas.width * 4);
}

/** The kawara roof: courses of S-shaped tiles, a shadow under each course's lip, a crest highlight. */
function paintRoofBand(rng: Random): Raster {
  const [r0, r1] = KAWARA_BANDS.roof;
  const r = createRaster(KAWARA_ATLAS_WIDTH, r1 - r0);
  const colors = VILLAGE.kawara.map(bytesOf);
  const course = r.height / KAWARA_COURSES;
  const column = r.width / KAWARA_COLUMNS;
  // A little patina: some tiles a shade lighter or darker than their neighbours.
  const patina: number[] = [];
  for (let i = 0; i < KAWARA_COURSES * KAWARA_COLUMNS; i++) {
    const p = rng.next();
    patina.push(p < 0.12 ? -1 : p > 0.9 ? 1 : 0);
  }
  for (let y = 0; y < r.height; y++) {
    const c = Math.floor(y / course);
    const yi = y - c * course;
    for (let x = 0; x < r.width; x++) {
      const k = Math.floor(x / column);
      const t = (x - k * column + 0.5) / column;
      // The S-tile's profile across its width: a rounded crest, then a trough.
      const b = 0.5 + 0.5 * Math.cos(2 * Math.PI * (t - 0.3));
      let level = b > 0.9 ? 3 : b > 0.4 ? 2 : b > 0.12 ? 1 : 0;
      if (level > 0 && level < 3) level += patina[c * KAWARA_COLUMNS + k] ?? 0;
      // Under the lip of the course above: shadow; the lip itself catches the light.
      if (yi < 1) level = 0;
      else if (yi < 2) level = Math.min(level, 1);
      else if (yi >= course - 1) level = Math.max(level, 2);
      put(r, x, y, colors[Math.min(Math.max(level, 0), 3)] ?? [0, 0, 0]);
    }
  }
  return r;
}

/** A window: a light frame, sky-reflecting glass, sliding panes and a glint. */
function paintWindow(r: Raster, x0: number, y0: number, x1: number, y1: number, panes: number): void {
  const frame = bytesOf(VILLAGE.windowFrame);
  const glass = VILLAGE.glass.map(bytesOf);
  rect(r, x0, y0, x1, y1, frame);
  const gx0 = x0 + 2;
  const gx1 = x1 - 2;
  const gy0 = y0 + 2;
  const gy1 = y1 - 2;
  for (let y = gy0; y < gy1; y++) {
    // The sky's reflection, light above and darker below, in flat steps.
    const f = (y - gy0) / Math.max(gy1 - gy0, 1);
    rect(r, gx0, y, gx1, y + 1, (f < 0.3 ? glass[2] : f < 0.65 ? glass[1] : glass[0]) ?? frame);
  }
  for (let p = 1; p < panes; p++) {
    const x = Math.round(gx0 + ((gx1 - gx0) * p) / panes);
    rect(r, x, gy0, x + 1, gy1, frame);
  }
  // A diagonal glint across the glass.
  stroke(r, gx0 + (gx1 - gx0) * 0.55, gy0 + 1, gx0 + (gx1 - gx0) * 0.4, gy1 - 1, 1, glass[2] ?? frame, 0.6);
}

/** Plaster: flat, with a few faint smears. */
function paintPlaster(r: Raster, rng: Random): void {
  const plaster = VILLAGE.plaster.map(bytesOf);
  rect(r, 0, 0, r.width, r.height, plaster[1] ?? [0, 0, 0]);
  for (let i = 0; i < 30; i++) {
    const x = rng.next() * r.width;
    const y = rng.next() * r.height;
    stroke(r, x, y, x + rng.range(4, 12), y + rng.range(-1, 1), rng.range(1, 2.5), plaster[2] ?? [0, 0, 0], 0.35);
  }
}

/** A storey of wall: plaster under the eaves' shadow, a window, and (`lower`) boards and footing. */
function paintWallBand(band: 'wallLower' | 'wallUpper', rng: Random): Raster {
  const [r0, r1] = KAWARA_BANDS[band];
  const r = createRaster(KAWARA_ATLAS_WIDTH, r1 - r0);
  paintPlaster(r, rng);
  const wood = VILLAGE.wood.map(bytesOf);
  const perM = r.height / WALL_STOREY_M;
  const row = (heightM: number): number => Math.round(r.height - heightM * perM);
  const col = (m: number): number => Math.round((m / WALL_REPEAT_M) * r.width);
  // The shadow of the eaves (or the floor above) along the top.
  rect(r, 0, 0, r.width, 3, wood[0] ?? [0, 0, 0]);
  if (band === 'wallLower') {
    // Dark boards along the foot of the wall, on a concrete footing; a wide sliding window.
    rect(r, 0, row(0.95), r.width, row(0.3), wood[1] ?? [0, 0, 0]);
    for (let x = 0; x < r.width; x += 4) rect(r, x, row(0.95), x + 1, row(0.3), wood[0] ?? [0, 0, 0]);
    rect(r, 0, row(0.95), r.width, row(0.95) + 1, wood[2] ?? [0, 0, 0]);
    rect(r, 0, row(0.3), r.width, r.height, bytesOf(VILLAGE.footing[1]));
    paintWindow(r, col(0.62), row(2.25), col(2.98), row(1.05), 4);
  } else {
    // A smaller window under the eaves; the pent roof's shadow along the foot.
    paintWindow(r, col(1.0), row(2.3), col(2.6), row(1.15), 2);
    rect(r, 0, r.height - 2, r.width, r.height, wood[0] ?? [0, 0, 0]);
  }
  return r;
}

/**
 * Foliage (Low's trees and the hedges): from dark at its foot to light at its top in soft-edged,
 * uneven steps of green, broken up by small leaves or sprays a step lighter or darker than where
 * they lie. Its green wanders from the plant's cool end to its warm one and back across the band,
 * so each tree, taking a place of its own along it (render/forests.ts), has its own.
 */
function paintFoliageBand(band: 'cedar' | 'broadleaf', rng: Random): Raster {
  const [r0, r1] = KAWARA_BANDS[band];
  const r = createRaster(KAWARA_ATLAS_WIDTH, r1 - r0);
  const cool = FOREST[band].map(bytesOf);
  const warm = FOREST[`${band}Warm`].map(bytesOf);
  const patches = posterisedNoise(r.width, r.height, 8, 3, 5, rng);
  /** The green at `x`, `light` steps up from the darkest. */
  const green = (x: number, light: number): Rgb => {
    const s = Math.min(Math.max(light, 0), 2.999);
    const k = Math.floor(s);
    const w = 0.4 - 0.4 * Math.cos((x / r.width) * Math.PI * 2);
    const at = (i: number): number => {
      const c0 = cool[k]![i]! + (warm[k]![i]! - cool[k]![i]!) * w;
      const c1 = cool[k + 1]![i]! + (warm[k + 1]![i]! - cool[k + 1]![i]!) * w;
      return Math.round(c0 + (c1 - c0) * (s - k));
    };
    return [at(0), at(1), at(2)];
  };
  const lightAt = (x: number, y: number): number => {
    const patch = patches[Math.min(Math.floor(y), r.height - 1) * r.width + Math.floor(mod(x, r.width))]!;
    return (1 - y / r.height) * 1.9 + (patch - 2) * 0.22;
  };
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) put(r, x, y, green(x, lightAt(x, y)));
  const dabs = band === 'cedar' ? 300 : 260;
  for (let i = 0; i < dabs; i++) {
    const x = rng.next() * r.width;
    const y = rng.next() * r.height;
    const color = green(x, lightAt(x, y) + (rng.next() < 0.5 ? 0.55 : -0.5));
    if (band === 'cedar') {
      // Needle sprays: short strokes drooping outwards.
      const lean = rng.range(-0.9, 0.9);
      stroke(r, x, y, x + Math.sin(lean) * 4, y + Math.cos(lean) * 3, rng.range(0.5, 0.9), color, 0.8);
    } else {
      // Leaves: small dabs, a little longer than wide.
      stroke(r, x, y, x + rng.range(-1.6, 1.6), y + rng.range(-0.8, 0.8), rng.range(0.7, 1.3), color, 0.8);
    }
  }
  return r;
}

/** A vending machine's front, 1 m wide by its height: products behind a window, trim, slot and buttons. */
function paintVendingBand(band: 'vendingDeep' | 'vendingPale', rng: Random): Raster {
  const [r0, r1] = KAWARA_BANDS[band];
  const r = createRaster(KAWARA_ATLAS_WIDTH, r1 - r0);
  const scheme = band === 'vendingDeep' ? 0 : 1;
  const body = bytesOf(VILLAGE.vendingBody[scheme]);
  const trim = bytesOf(VILLAGE.vendingTrim[scheme]);
  const panel = bytesOf(VILLAGE.vendingPanel);
  const products = VILLAGE.vendingProducts.map(bytesOf);
  rect(r, 0, 0, r.width, r.height, body);
  // Rows by their share of the machine's height, from the top.
  const row = (f: number): number => Math.round(f * r.height);
  // The display window, three shelves of products (no brand: plain colours).
  rect(r, 10, row(0.06), 118, row(0.49), bytesOf(VILLAGE.vendingWindow));
  for (const shelf of [0.09, 0.22, 0.35]) {
    for (let x = 12; x + 8 <= 116; x += 10) {
      rect(r, x, row(shelf), x + 8, row(shelf + 0.09), products[Math.floor(rng.next() * products.length)] ?? body);
    }
    rect(r, 12, row(shelf + 0.09), 116, row(shelf + 0.09) + 1, panel);
  }
  // The trim stripe, the buttons and the dispensing slot.
  rect(r, 0, row(0.52), r.width, row(0.58), trim);
  rect(r, 84, row(0.61), 118, row(0.8), panel);
  for (let y = row(0.64); y < row(0.78); y += 3) for (let x = 87; x < 116; x += 6) rect(r, x, y, x + 3, y + 1, trim);
  rect(r, 14, row(0.83), 80, row(0.92), panel);
  rect(r, 0, r.height - 2, r.width, r.height, panel);
  return r;
}

/**
 * A wall of concrete blocks: BLOCK_COURSES courses in running bond between the mortar joints,
 * the blocks in three tones with a few pits. The courses fill the rows the band is mapped from
 * (kawaraBandV), with half a joint at either edge, so bands stacked up a wall run on.
 */
function paintBlocksBand(rng: Random): Raster {
  const [r0, r1] = KAWARA_BANDS.blocks;
  const r = createRaster(KAWARA_ATLAS_WIDTH, r1 - r0);
  const [joint, body, pale] = VILLAGE.blockWall.map(bytesOf) as [Rgb, Rgb, Rgb];
  const inset = 1.5;
  const course = (r.height - 2 * inset) / BLOCK_COURSES;
  const block = Math.round((BLOCK_M / BLOCKS_REPEAT_M) * r.width);
  const between = (a: Rgb, b: Rgb, t: number): Rgb => [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];
  for (let y = 0; y < r.height; y++) {
    const t = (y + 0.5 - inset) / course;
    const c = Math.min(Math.max(Math.floor(t), 0), BLOCK_COURSES - 1);
    // How much of the row the joint above or below its course takes, a texel wide in all.
    const lies = Math.min(Math.max(1 - Math.min(Math.abs(t - c), Math.abs(c + 1 - t)) * course, 0), 1);
    const offset = c % 2 === 1 ? block / 2 : 0;
    for (let x = 0; x < r.width; x++) {
      const k = Math.floor(mod(x - offset, r.width) / block);
      const tone = hash01(k, c, 0xb10c);
      const own = c === 1 && k === 0 ? pale : tone > 0.8 ? between(body, pale, 0.7) : between(body, joint, tone < 0.3 ? 0.15 : 0);
      put(r, x, y, mod(x - offset, block) === 0 ? between(own, joint, 0.8) : between(own, joint, lies));
    }
  }
  for (let i = 0; i < 260; i++) {
    const x = rng.next() * r.width;
    const y = rng.next() * r.height;
    stroke(r, x, y, x + 0.5, y, rng.range(0.3, 0.6), rng.next() < 0.5 ? joint : pale, 0.18);
  }
  return r;
}

/** A flat swatch band: one colour, or bark streaks. */
function paintSwatch(band: 'ridge' | 'soffit' | 'plaster' | 'footing' | 'vermilion' | 'bark', rng: Random): Raster {
  const [r0, r1] = KAWARA_BANDS[band];
  const r = createRaster(KAWARA_ATLAS_WIDTH, r1 - r0);
  const color = {
    ridge: VILLAGE.kawara[0],
    soffit: VILLAGE.wood[0],
    plaster: VILLAGE.plaster[2],
    footing: VILLAGE.footing[0],
    bark: FOREST.bark[1],
    vermilion: VILLAGE.vermilion,
  }[band];
  rect(r, 0, 0, r.width, r.height, bytesOf(color));
  if (band === 'bark') {
    const dark = bytesOf(FOREST.bark[0]);
    for (let i = 0; i < 40; i++) {
      const x = rng.next() * r.width;
      stroke(r, x, 0, x + rng.range(-1, 1), r.height, rng.range(0.4, 0.8), dark, 0.7);
    }
  }
  return r;
}

/**
 * The kawara atlas (KAWARA_BANDS): roof tiles, walls, swatches, foliage and vending fronts,
 * KAWARA_ATLAS_WIDTH × KAWARA_ATLAS_HEIGHT. Pure: the same seed paints the same bytes.
 */
export function paintKawara(seed: number): Raster {
  const rng = createRandom(seed);
  const atlas = createRaster(KAWARA_ATLAS_WIDTH, KAWARA_ATLAS_HEIGHT);
  copyBand(atlas, 'roof', paintRoofBand(rng));
  for (const band of ['ridge', 'soffit', 'plaster', 'footing', 'vermilion', 'bark'] as const) copyBand(atlas, band, paintSwatch(band, rng));
  copyBand(atlas, 'blocks', paintBlocksBand(rng));
  for (const band of ['wallLower', 'wallUpper'] as const) copyBand(atlas, band, paintWallBand(band, rng));
  for (const band of ['cedar', 'broadleaf'] as const) copyBand(atlas, band, paintFoliageBand(band, rng));
  for (const band of ['vendingDeep', 'vendingPale'] as const) copyBand(atlas, band, paintVendingBand(band, rng));
  return atlas;
}

/** The kawara atlas as a texture: repeating across, clamped down so no band wraps into another. */
function kawaraTexture(raster: Raster): DataTexture {
  const texture = toTexture(raster, 'tile');
  texture.wrapT = ClampToEdgeWrapping;
  return texture;
}
