import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three';
import { BAKE_CLOUD_SHAPES, BAKE_SEED, POSTER_SEED } from '../config';
import { ALBEDO, POSTER, VENDING } from '../palette';
import { createRandom, hash, type Random } from '../sim/random';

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

type Rgb = readonly [number, number, number];

/** Bytes of an sRGB `0xRRGGBB` number. */
function bytesOf(hex: number): Rgb {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function createRaster(width: number, height: number): Raster {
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

export function paintPaddyWater(seed: number): Raster {
  const rng = createRandom(seed);
  const colors = ALBEDO.paddyWater.map(bytesOf);
  const r = createRaster(TILE_SIZE, TILE_SIZE);
  // Long horizontal patches, then ripple streaks and glints.
  fillSteps(r, posterisedNoise(TILE_SIZE, TILE_SIZE, 2, 8, 3, rng), colors);
  for (let i = 0; i < 180; i++) {
    const x = rng.next() * TILE_SIZE;
    const y = rng.next() * TILE_SIZE;
    const length = rng.range(8, 30);
    const tilt = rng.range(-1.5, 1.5);
    const light = rng.next() < 0.6;
    const color = (light ? colors[3] : colors[0]) ?? [0, 0, 0];
    stroke(r, x, y, x + length, y + tilt, rng.range(0.45, 0.9), color, light ? 0.75 : 0.5);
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

export function paintMoquette(seed: number): Raster {
  const rng = createRandom(seed);
  const colors = ALBEDO.moquette.map(bytesOf);
  const r = createRaster(TILE_SIZE, TILE_SIZE);
  // A finely mottled pile in two close flat steps.
  fillSteps(r, posterisedNoise(TILE_SIZE, TILE_SIZE, 32, 32, 2, rng).map((s) => s + 1), colors);
  // Fine ribs of the weave across the tile (every fourth row, so they tile).
  const dark = colors[0] ?? [0, 0, 0];
  for (let y = 0; y < TILE_SIZE; y += 4) {
    for (let x = 0; x < TILE_SIZE; x++) blend(r, x, y, dark, 0.3);
  }
  // Flecks of the pile catching the light, and dark tufts.
  for (let i = 0; i < 700; i++) {
    const x = rng.next() * TILE_SIZE;
    const y = rng.next() * TILE_SIZE;
    const light = rng.next() < 0.55;
    const color = (light ? colors[3] : colors[0]) ?? [0, 0, 0];
    stroke(r, x, y, x + rng.range(0.5, 1.5), y + rng.range(-0.5, 0.5), rng.range(0.4, 0.7), color, light ? 0.35 : 0.4);
  }
  // One seat per tile: the stitched seam between two seats down the middle (MOQUETTE_SEAM_U),
  // a dark groove with the pile raised a little either side, so the bench reads as seats.
  const seam = TILE_SIZE * MOQUETTE_SEAM_U;
  const lightest = colors[3] ?? [0, 0, 0];
  for (let y = 0; y < TILE_SIZE; y++) {
    blend(r, seam - 1, y, dark, 0.75);
    blend(r, seam, y, dark, 0.75);
    blend(r, seam - 3, y, lightest, 0.3);
    blend(r, seam + 2, y, lightest, 0.3);
  }
  return r;
}

/** Where across the moquette tile (0–1) the seam between two seats runs. */
export const MOQUETTE_SEAM_U = 0.5;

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
class CellPainter {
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

/** Light directions baked into a cloud: from the upper left (G) and the upper right (B). */
const CLOUD_LIGHT_LEFT = normalize3(-0.5, 0.8, 0.3);
const CLOUD_LIGHT_RIGHT = normalize3(0.5, 0.8, 0.3);

function normalize3(x: number, y: number, z: number): readonly [number, number, number] {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

/** The cloud's flat base, as a fraction of the shape's height from the top. */
const CLOUD_BASE = 0.8;
/** Softness (texels) of the smooth union of billows, which rounds the creases between them. */
const CLOUD_CREASE = 2.5;
/** Softness of the smooth union of the billows' outlines (fraction of a billow's radius). */
const CLOUD_MERGE = 0.06;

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
 * crisply at any scale), G and B the light from the upper left and upper right. The light
 * combines the rounding of a smooth union of billows with darkening towards the flat base.
 */
export function paintCloud(seed: number): Raster {
  const rng = createRandom(seed);
  const w = CLOUD_WIDTH;
  const h = CLOUD_HEIGHT;
  const r = createRaster(w, h);
  const puffs = cloudPuffs(rng);
  const baseY = h * CLOUD_BASE;
  const topY = Math.min(...puffs.map((p) => p.y - p.r));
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
  const at = (x: number, y: number): number =>
    surface[Math.min(Math.max(y, 0), h - 1) * w + Math.min(Math.max(x, 0), w - 1)] ?? 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Surface normal (x right, y up, z to the viewer) from the surface's slope.
      const sx = (at(x + 1, y) - at(x - 1, y)) / 2;
      const sy = (at(x, y + 1) - at(x, y - 1)) / 2;
      const len = Math.hypot(sx, sy, 1);
      const nx = -sx / len;
      const ny = sy / len;
      const nz = 1 / len;
      const height = Math.min(Math.max((baseY - y - 0.5) / (baseY - topY), 0), 1);
      const lightFrom = (l: readonly [number, number, number]): number => {
        const ndl = Math.max(nx * l[0] + ny * l[1] + nz * l[2], 0);
        return Math.min(Math.max(0.65 * ndl + 0.45 * height + 0.08, 0), 1);
      };
      const i = (y * w + x) * 4;
      r.data[i] = Math.round(Math.min(Math.max(0.5 + (field[y * w + x] ?? 0) * 2.5, 0), 1) * 255);
      r.data[i + 1] = Math.round(lightFrom(CLOUD_LIGHT_LEFT) * 255);
      r.data[i + 2] = Math.round(lightFrom(CLOUD_LIGHT_RIGHT) * 255);
    }
  }
  return r;
}

/** Uniform random bytes in R: an ordered-free dither pattern sampled by screen position. */
export function paintDither(seed: number): Raster {
  const rng = createRandom(seed);
  const r = createRaster(DITHER_SIZE, DITHER_SIZE);
  for (let i = 0; i < DITHER_SIZE * DITHER_SIZE; i++) r.data[i * 4] = Math.floor(rng.next() * 256);
  return r;
}

export interface BakedImages {
  readonly grass: Raster;
  readonly paddyWater: Raster;
  readonly woodGrain: Raster;
  readonly moquette: Raster;
  readonly posters: Raster;
  readonly clouds: readonly Raster[];
  readonly dither: Raster;
}

/** Paint every image for a seed. Pure: the same seed paints the same bytes. */
export function paintImages(seed: number, cloudShapes = BAKE_CLOUD_SHAPES): BakedImages {
  return {
    grass: paintGrass(seed + 1),
    paddyWater: paintPaddyWater(seed + 2),
    woodGrain: paintWoodGrain(seed + 3),
    moquette: paintMoquette(seed + 5),
    posters: paintPosters(POSTER_SEED),
    clouds: Array.from({ length: cloudShapes }, (_, i) => paintCloud(seed + 100 + i)),
    dither: paintDither(seed + 4),
  };
}

export interface BakedTextures {
  readonly grass: DataTexture;
  readonly paddyWater: DataTexture;
  readonly woodGrain: DataTexture;
  /** Seat fabric: one seat per tile, the seam between seats down its middle. */
  readonly moquette: DataTexture;
  /** The interior's ad posters, one per cell (see {@link posterUv}). */
  readonly posters: DataTexture;
  /** Cumulus shapes: R density (outline at 0.5), G light from the left, B from the right. */
  readonly clouds: readonly DataTexture[];
  /** Screen-space dither, sampled per pixel by gradients that would otherwise band. */
  readonly dither: DataTexture;
}

type TextureKind = 'tile' | 'atlas' | 'cloud' | 'dither';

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
    const tiles = kind === 'tile';
    texture.wrapS = texture.wrapT = tiles ? RepeatWrapping : ClampToEdgeWrapping;
    texture.magFilter = LinearFilter;
    // The poster atlas is seen at a fixed distance, near its own size, so it needs no mipmaps:
    // their smaller levels would blend each cell's edge with its neighbour's.
    const atlas = kind === 'atlas';
    texture.minFilter = atlas ? LinearFilter : LinearMipmapLinearFilter;
    texture.generateMipmaps = !atlas;
    // Surface textures and posters are colours; cloud channels are data.
    texture.colorSpace = kind === 'cloud' ? NoColorSpace : SRGBColorSpace;
  }
  texture.needsUpdate = true;
  return texture;
}

/** Turn painted images into GPU textures (uploaded on first use). */
export function createTextures(images: BakedImages): BakedTextures {
  return {
    grass: toTexture(images.grass, 'tile'),
    paddyWater: toTexture(images.paddyWater, 'tile'),
    woodGrain: toTexture(images.woodGrain, 'tile'),
    moquette: toTexture(images.moquette, 'tile'),
    posters: toTexture(images.posters, 'atlas'),
    clouds: images.clouds.map((c) => toTexture(c, 'cloud')),
    dither: toTexture(images.dither, 'dither'),
  };
}

let baked: BakedTextures | null = null;
let bakes = 0;

/**
 * The startup textures. The first call paints them; every later call returns the same
 * textures, so materials share them and nothing is ever re-painted.
 */
export function getBakedTextures(): BakedTextures {
  if (!baked) {
    bakes++;
    baked = createTextures(paintImages(BAKE_SEED));
  }
  return baked;
}

/** How many times the textures have been painted (at most once). */
export function bakeCount(): number {
  return bakes;
}

// Stations (#27): the vending machine's face, painted once like the posters: fictional, with
// no brand and no writing, only colour blocks (palette.ts, VENDING). Its cache is its own, so
// the startup bake above is unchanged; the station layer asks for it once per world.

/** The vending machine face's size (texels), about the cabinet's 0.9 × 1.85 m front. */
export const VENDING_FRONT_WIDTH = 128;
export const VENDING_FRONT_HEIGHT = 256;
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

let stationTextures: { readonly vendingFront: DataTexture } | null = null;

/** The stations' baked textures: painted on the first call, the same textures after. */
export function getStationTextures(): { readonly vendingFront: DataTexture } {
  if (!stationTextures) stationTextures = { vendingFront: toTexture(paintVendingFront(BAKE_SEED + 27), 'atlas') };
  return stationTextures;
}
