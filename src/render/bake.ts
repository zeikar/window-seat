import {
  ClampToEdgeWrapping,
  DataTexture,
  type DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearMipmapNearestFilter,
  NearestFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  Texture,
  UnsignedByteType,
} from 'three';
import {
  BAKE_SEED,
} from '../config';
import { ALBEDO, FOREST, VENDING, VILLAGE } from '../palette';
import { paintHouses } from './houseAtlas';
import { paintStationAtlas, VENDING_FRONT_HEIGHT, VENDING_FRONT_WIDTH } from './stationAtlas';
import { createRandom, hash, hash01, type Random } from '../sim/random';
import { bakeMaps, bakeRelief, bakeWaves, createMapTextures, fillMapTextures, slopeTexture, type MapTextures } from './bakeMaps';
import { fbm } from './noise';
import { texelOf, texelsOf } from './raster';
import { paintCloudAtlas, type CloudAtlas } from './cloudPaint';

// Startup texture painting. Everything here runs once, on the CPU, into small RGBA rasters
// (brush-like strokes over posterised noise); the GPU only samples the results. Painting
// is plain arithmetic on byte arrays rather than Canvas2D, so it is seeded and deterministic,
// needs no DOM, and is the same on every browser.

/** Side of the tiling surface textures (texels). */
const TILE_SIZE = 128;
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
  data[3] = 255;
  const texels = texelsOf(data);
  texels.fill(texels[0]!);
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
  // No part of it is wider than its middle.
  const reach2 = (radius + 0.5) ** 2 + 1e-9;
  for (let y = minY; y <= maxY; y++) {
    const py = y + 0.5 - y0;
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5 - x0;
      const t = Math.min(Math.max((px * dx + py * dy) / len2, 0), 1);
      const ex = px - t * dx;
      const ey = py - t * dy;
      const e2 = ex * ex + ey * ey;
      if (e2 > reach2) continue;
      const taper = radius * (0.45 + 0.55 * Math.sin(Math.PI * t));
      const coverage = Math.min(Math.max(taper + 0.5 - Math.sqrt(e2), 0), 1);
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
  // The two octaves' sum, (coarse × 2 + fine) / 3.
  const noise = fbm(width, height, cellsX, cellsY, 2, rng);
  const steps = new Uint8Array(width * height);
  for (let i = 0; i < steps.length; i++) {
    // The sum spans about 0.15–0.85 in practice; stretch it before cutting into steps.
    const stretched = Math.min(Math.max((noise[i]! - 0.2) / 0.6, 0), 0.999);
    steps[i] = Math.floor(stretched * levels);
  }
  return steps;
}

/** Fill a raster with flat colours picked from `colors` by posterised noise steps. */
function fillSteps(r: Raster, steps: Uint8Array, colors: readonly Rgb[]): void {
  const texels = texelsOf(r.data);
  // Every step's colour, the last one's for any past it.
  const palette = Uint32Array.from({ length: 256 }, (_, step) => texelOf(colors[Math.min(step, colors.length - 1)]!));
  for (let i = 0; i < steps.length; i++) texels[i] = palette[steps[i]!]!;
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

/**
 * The signed distances (texels, negative inside) of a row of a cell's texels, `x0` to `x1`, their
 * middles at height `py`, into `out` by column. A row at a time, as a call a texel costs more than
 * the distance.
 */
type SdfRow = (py: number, x0: number, x1: number, out: Float64Array) => void;

/** Paints shapes into one cell of an atlas, clipped to the cell, antialiased by distance. */
export class CellPainter {
  private readonly distance: Float64Array;

  constructor(
    private readonly r: Raster,
    private readonly ox: number,
    private readonly oy: number,
    readonly w: number,
    readonly h: number,
  ) {
    this.distance = new Float64Array(w);
  }

  /** Fill where `sdf` < 0 inside the box (x0, y0)–(x1, y1), with a one-texel soft edge. */
  private fill(x0: number, y0: number, x1: number, y1: number, sdf: SdfRow, color: Rgb): void {
    const minX = Math.max(Math.floor(x0) - 1, 0);
    const maxX = Math.min(Math.ceil(x1) + 1, this.w - 1);
    const minY = Math.max(Math.floor(y0) - 1, 0);
    const maxY = Math.min(Math.ceil(y1) + 1, this.h - 1);
    for (let y = minY; y <= maxY; y++) {
      sdf(y + 0.5, minX, maxX, this.distance);
      this.coverRow(y, minX, maxX, color);
    }
  }

  /** Blend the colour over a row by the distances of its texels. The cell lies inside the atlas, so nothing wraps. */
  private coverRow(y: number, x0: number, x1: number, color: Rgb): void {
    const d = this.r.data;
    const { distance } = this;
    const [red, green, blue] = color;
    for (let x = x0, i = ((this.oy + y) * this.r.width + this.ox + x0) * 4; x <= x1; x++, i += 4) {
      const alpha = Math.min(0.5 - distance[x]!, 1);
      if (alpha <= 0) continue;
      d[i] = d[i]! + (red - d[i]!) * alpha;
      d[i + 1] = d[i + 1]! + (green - d[i + 1]!) * alpha;
      d[i + 2] = d[i + 2]! + (blue - d[i + 2]!) * alpha;
    }
  }

  /** Set a row to the colour, where it covers whole texels. */
  private solidRow(y: number, x0: number, x1: number, color: Rgb): void {
    const d = this.r.data;
    const [red, green, blue] = color;
    for (let x = x0, i = ((this.oy + y) * this.r.width + this.ox + x0) * 4; x <= x1; x++, i += 4) {
      d[i] = red;
      d[i + 1] = green;
      d[i + 2] = blue;
    }
  }

  rect(x: number, y: number, w: number, h: number, color: Rgb, radius = 0): void {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rad = Math.min(radius, w / 2, h / 2);
    const sdf: SdfRow = (py, x0, x1, out) => {
      const qy = Math.abs(py - cy) - h / 2 + rad;
      const y2 = Math.max(qy, 0) ** 2;
      for (let i = x0; i <= x1; i++) {
        const qx = Math.abs(i + 0.5 - cx) - w / 2 + rad;
        // Beyond a corner's middle, its circle; else the nearer side.
        out[i] = (qx > 0 && qy > 0 ? Math.sqrt(qx * qx + y2) : Math.max(qx, qy)) - rad;
      }
    };
    // Its middle, clear of the corners and half a texel in from the sides, covers its texels whole.
    const inset = Math.max(rad, 0.5) + 1e-9;
    const x0 = Math.max(Math.ceil(x + inset - 0.5), 0);
    const x1 = Math.min(Math.floor(x + w - inset - 0.5), this.w - 1);
    const y0 = Math.max(Math.ceil(y + inset - 0.5), 0);
    const y1 = Math.min(Math.floor(y + h - inset - 0.5), this.h - 1);
    if (x0 > x1 || y0 > y1) return this.fill(x, y, x + w, y + h, sdf, color);
    this.fill(x, y, x + w, y0 - 2, sdf, color);
    this.fill(x, y0 + 1, x0 - 2, y1 - 1, sdf, color);
    for (let row = y0; row <= y1; row++) this.solidRow(row, x0, x1, color);
    this.fill(x1 + 2, y0 + 1, x + w, y1 - 1, sdf, color);
    this.fill(x, y1 + 2, x + w, y + h, sdf, color);
  }

  /** A rounded bar standing in for a line of text. */
  bar(x: number, y: number, w: number, h: number, color: Rgb): void {
    this.rect(x, y, w, h, color, h / 2);
  }

  circle(cx: number, cy: number, radius: number, color: Rgb): void {
    this.fill(cx - radius, cy - radius, cx + radius, cy + radius, (py, x0, x1, out) => {
      const y2 = (py - cy) * (py - cy);
      for (let i = x0; i <= x1; i++) out[i] = Math.sqrt((i + 0.5 - cx) * (i + 0.5 - cx) + y2) - radius;
    }, color);
  }

  ring(cx: number, cy: number, radius: number, width: number, color: Rgb): void {
    const outer = radius + width / 2;
    this.fill(cx - outer, cy - outer, cx + outer, cy + outer, (py, x0, x1, out) => {
      const y2 = (py - cy) * (py - cy);
      for (let i = x0; i <= x1; i++) out[i] = Math.abs(Math.sqrt((i + 0.5 - cx) * (i + 0.5 - cx) + y2) - radius) - width / 2;
    }, color);
  }

  /** A triangle (a hill, a sail), points in any order. */
  triangle(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, color: Rgb): void {
    const sign = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) > 0 ? 1 : -1;
    /** One side's direction and length: how far a point is inside it is the cross product of the two over its length. */
    const side = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, ex: x1 - x0, ey: y1 - y0, length: Math.hypot(x1 - x0, y1 - y0) || 1 });
    const sides = [side(ax, ay, bx, by), side(bx, by, cx, cy), side(cx, cy, ax, ay)];
    this.fill(
      Math.min(ax, bx, cx),
      Math.min(ay, by, cy),
      Math.max(ax, bx, cx),
      Math.max(ay, by, cy),
      (py, x0, x1, out) => {
        out.fill(-Infinity, x0, x1 + 1);
        for (const s of sides) {
          const across = s.ex * (py - s.y0);
          for (let i = x0; i <= x1; i++) out[i] = Math.max(out[i]!, -(sign * (across - s.ey * (i + 0.5 - s.x0))) / s.length);
        }
      },
      color,
    );
  }

  /** Everything below a wave line across the cell, from row `y` with an amplitude and wavelength. */
  wave(y: number, amplitude: number, wavelength: number, phase: number, color: Rgb): void {
    const crest = Float64Array.from({ length: this.w }, (_, x) => y + amplitude * Math.sin(((x + 0.5) / wavelength) * Math.PI * 2 + phase));
    this.fill(0, y - amplitude, this.w, this.h, (py, x0, x1, out) => {
      for (let i = x0; i <= x1; i++) out[i] = crest[i]! - py;
    }, color);
  }
}

/** Pick one of `items` with the generator. */
function pick<T>(rng: Random, items: readonly T[]): T {
  const item = items[Math.floor(rng.next() * items.length)];
  if (item === undefined) throw new Error('pick from an empty list');
  return item;
}

/** Uniform random bytes in R: an ordered-free dither pattern sampled by screen position. */
export function paintDither(seed: number): Raster {
  const rng = createRandom(seed);
  const r = createRaster(DITHER_SIZE, DITHER_SIZE);
  for (let i = 0; i < DITHER_SIZE * DITHER_SIZE; i++) r.data[i * 4] = Math.floor(rng.next() * 256);
  return r;
}

export interface BakedImages {
  /** The seed the images were painted from. */
  readonly seed: number;
  readonly grass: Raster;
  readonly waves: Raster;
  /** The land's relief: hillsides and clumps (bakeMaps.ts, bakeRelief). */
  readonly relief: Raster;
  readonly woodGrain: Raster;
  readonly moquette: Raster;
  /** Every cloud, bottom row first (cloudPaint.ts). */
  readonly clouds: CloudAtlas;
  readonly dither: Raster;
  readonly kawara: Raster;
  readonly sand: Raster;
  /** The station's trim atlas, its relief in its alpha (stationAtlas.ts). */
  readonly station: Raster;
}

/** Paint every image for a seed. Pure: the same seed paints the same bytes. */
export function paintImages(seed: number): BakedImages {
  return {
    seed,
    grass: paintGrass(seed + 1),
    waves: bakeWaves(seed + 2),
    relief: bakeRelief(seed + 7),
    woodGrain: paintWoodGrain(seed + 3),
    moquette: paintMoquette(seed + 5),
    clouds: paintCloudAtlas(seed + 100),
    dither: paintDither(seed + 4),
    kawara: paintKawara(seed + 29),
    sand: paintSand(seed + 6),
    station: paintStationAtlas(seed + 30, seed + 27),
  };
}

export interface BakedTextures {
  readonly grass: DataTexture;
  /** The slopes of the waves and of the land's relief, a layer each (bakeMaps.ts, slopeTexture). */
  readonly waves: DataArrayTexture;
  readonly woodGrain: DataTexture;
  /** Seat fabric: one seat per tile, the seam between seats down its middle. */
  readonly moquette: DataTexture;
  /** The carriage's advertisements, a cell a place (posters/atlas.ts); empty until posters/Posters.ts prints them. */
  readonly posters: Texture;
  /** The clouds' atlas: masses of light, no colour, one set for every hour (cloudPaint.ts). */
  readonly clouds: DataTexture;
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

type TextureKind = 'tile' | 'dither';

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
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    // Surface textures are colours.
    texture.colorSpace = SRGBColorSpace;
  }
  texture.needsUpdate = true;
  return texture;
}

/** The advertisements' texture, without a picture yet: small print seen a little askew, so with smaller levels and the ends' slant allowed for. */
function posterTexture(): Texture {
  const texture = new Texture();
  texture.name = 'posters';
  texture.minFilter = LinearMipmapLinearFilter;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** The clouds' atlas: magnified in the view, and small only in the sky light's capture, so the nearest smaller level does. */
function cloudTexture(atlas: CloudAtlas): DataTexture {
  const texture = new DataTexture(atlas.data, atlas.width, atlas.height, RGBAFormat, UnsignedByteType);
  texture.name = 'clouds';
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapNearestFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Turn painted images into GPU textures (uploaded on first use). */
export function createTextures(images: BakedImages): Omit<BakedTextures, 'maps'> {
  return {
    grass: toTexture(images.grass, 'tile'),
    waves: slopeTexture(images.waves, images.relief),
    woodGrain: toTexture(images.woodGrain, 'tile'),
    moquette: toTexture(images.moquette, 'tile'),
    posters: posterTexture(),
    clouds: cloudTexture(images.clouds),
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

// Stations (#27): the vending machine's face, painted once: fictional, with
// no brand and no writing, only colour blocks (palette.ts, VENDING), into the station's trim
// atlas (stationAtlas.ts).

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
// meshes share one texture: the houses' roofs, walls and windows (render/houseAtlas.ts), the
// vending machines' fronts (fictional, no brand) and the foliage, in horizontal bands, plus flat
// swatches. It repeats across (u), so a roof or a wall tiles along its length, and each band is
// mapped from its own rows in v. Bands of similar colour sit next to each other, so the mip
// levels that blend neighbouring bands far away change little.

/** Size of the kawara atlas (texels). */
export const KAWARA_ATLAS_WIDTH = 256;
export const KAWARA_ATLAS_HEIGHT = 1024;
/**
 * The atlas's bands: first and past-the-last raster row (top row first). The houses' (the roofs, the
 * walls, the glazed cells, the eaves and the flat paint) are painted by render/houseAtlas.ts.
 */
export const KAWARA_BANDS = {
  roof: [0, 96],
  roofSilver: [96, 192],
  roofBrown: [192, 288],
  roofTin: [288, 336],
  wallTin: [336, 384],
  wallMortar: [384, 432],
  wallPlaster: [432, 480],
  wallOchre: [480, 528],
  wallBoards: [528, 576],
  wallYakisugi: [576, 624],
  glazing: [624, 692],
  windows: [692, 752],
  rafters: [752, 760],
  eaves: [760, 768],
  ridge: [768, 776],
  soffit: [776, 784],
  plaster: [784, 792],
  footing: [792, 800],
  vermilion: [800, 808],
  paint: [808, 816],
  bark: [816, 832],
  cedar: [832, 872],
  broadleaf: [872, 912],
  blocks: [912, 928],
  vendingDeep: [928, 976],
  vendingPale: [976, 1024],
} as const satisfies Record<string, readonly [number, number]>;
export type KawaraBand = keyof typeof KAWARA_BANDS;
/** How wide the foliage, the bark and the blocks are painted (texels), then doubled across. */
const PLAIN_BAND_WIDTH = 128;
/** The block wall's band: its courses of blocks, and the wall length its width spans (m), a block to BLOCK_M. */
export const BLOCK_COURSES = 3;
export const BLOCK_M = 0.4;
export const BLOCKS_REPEAT_M = 3.2;
/** Where, across the band, the middle of a pale block of its middle course is: the coping's plain concrete. */
export const BLOCK_COPING_U = 0.125;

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

/** Fill the rectangle [x0, x1) × [y0, y1) of a raster, inside it across, with a colour. */
function rect(r: Raster, x0: number, y0: number, x1: number, y1: number, color: Rgb): void {
  const texels = texelsOf(r.data);
  const texel = texelOf(color);
  for (let y = Math.max(0, y0); y < Math.min(r.height, y1); y++) texels.fill(texel, y * r.width + x0, y * r.width + x1);
}

/** Copy a band painted on its own (wrapping both ways while painted) into the atlas's rows, its texels doubled across where it is half as wide. */
function copyBand(atlas: Raster, band: KawaraBand, painted: Raster): void {
  const [r0, r1] = KAWARA_BANDS[band];
  const from = texelsOf(painted.data);
  const to = texelsOf(atlas.data);
  const start = r0 * atlas.width;
  if (painted.width === atlas.width) return to.set(from, start);
  for (let i = 0; i < (r1 - r0) * painted.width; i++) to[start + 2 * i] = to[start + 2 * i + 1] = from[i]!;
}

/**
 * Foliage (Low's trees and the hedges): from dark at its foot to light at its top in soft-edged,
 * uneven steps of green, broken up by small leaves or sprays a step lighter or darker than where
 * they lie. Its green wanders from the plant's cool end to its warm one and back across the band,
 * so each tree, taking a place of its own along it (render/forests.ts), has its own.
 */
function paintFoliageBand(band: 'cedar' | 'broadleaf', rng: Random): Raster {
  const [r0, r1] = KAWARA_BANDS[band];
  const r = createRaster(PLAIN_BAND_WIDTH, r1 - r0);
  const cool = FOREST[band].map(bytesOf);
  const warm = FOREST[`${band}Warm`].map(bytesOf);
  const patches = posterisedNoise(r.width, r.height, 8, 3, 5, rng);
  /** How warm the green is at `x`. */
  const warmth = (x: number): number => 0.4 - 0.4 * Math.cos((x / r.width) * Math.PI * 2);
  /** One channel of the green `light` steps up from the darkest, `w` of the way from the cool to the warm. */
  const green = (c: number, w: number, light: number): number => {
    const s = Math.min(Math.max(light, 0), 2.999);
    const k = Math.floor(s);
    const c0 = cool[k]![c]! + (warm[k]![c]! - cool[k]![c]!) * w;
    const c1 = cool[k + 1]![c]! + (warm[k + 1]![c]! - cool[k + 1]![c]!) * w;
    return Math.round(c0 + (c1 - c0) * (s - k));
  };
  const lightAt = (x: number, y: number): number => {
    const patch = patches[Math.min(Math.floor(y), r.height - 1) * r.width + Math.floor(mod(x, r.width))]!;
    return (1 - y / r.height) * 1.9 + (patch - 2) * 0.22;
  };
  for (let x = 0; x < r.width; x++) {
    const w = warmth(x);
    for (let y = 0; y < r.height; y++) {
      const light = lightAt(x, y);
      for (let c = 0; c < 3; c++) r.data[(y * r.width + x) * 4 + c] = green(c, w, light);
    }
  }
  const dabs = band === 'cedar' ? 300 : 260;
  for (let i = 0; i < dabs; i++) {
    const x = rng.next() * r.width;
    const y = rng.next() * r.height;
    const light = lightAt(x, y) + (rng.next() < 0.5 ? 0.55 : -0.5);
    const w = warmth(x);
    const color: Rgb = [green(0, w, light), green(1, w, light), green(2, w, light)];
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

/**
 * A vending machine's front, 1 m wide by its height: products behind a window, trim, slot and buttons.
 * It lies on its side in its band, its top at `u` = 0 and its left edge along the band's first row,
 * so the atlas's whole width runs up the machine and its shelves stay sharp.
 */
function paintVendingBand(band: 'vendingDeep' | 'vendingPale', rng: Random): Raster {
  const [r0, r1] = KAWARA_BANDS[band];
  const r = createRaster(r1 - r0, KAWARA_ATLAS_WIDTH);
  const scheme = band === 'vendingDeep' ? 0 : 1;
  const body = bytesOf(VILLAGE.vendingBody[scheme]);
  const trim = bytesOf(VILLAGE.vendingTrim[scheme]);
  const panel = bytesOf(VILLAGE.vendingPanel);
  const products = VILLAGE.vendingProducts.map(bytesOf);
  rect(r, 0, 0, r.width, r.height, body);
  // Rows by their share of the machine's height, from the top.
  const row = (f: number): number => Math.round(f * r.height);
  // Columns by their share of its width, in 128ths.
  const col = (x: number): number => Math.round((x / 128) * r.width);
  // The display window, three shelves of products (no brand: plain colours).
  rect(r, col(10), row(0.06), col(118), row(0.49), bytesOf(VILLAGE.vendingWindow));
  for (const shelf of [0.09, 0.22, 0.35]) {
    for (let x = 12; x + 8 <= 116; x += 10) {
      rect(r, col(x), row(shelf), col(x + 8), row(shelf + 0.09), products[Math.floor(rng.next() * products.length)] ?? body);
    }
    rect(r, col(12), row(shelf + 0.09), col(116), row(shelf + 0.09) + 3, panel);
  }
  // The trim stripe, the buttons and the dispensing slot.
  rect(r, 0, row(0.52), r.width, row(0.58), trim);
  rect(r, col(84), row(0.61), col(118), row(0.8), panel);
  for (let k = 0; k < 4; k++) for (let x = 88; x < 116; x += 8) rect(r, col(x), row(0.64 + k * 0.035), col(x + 4), row(0.655 + k * 0.035), trim);
  rect(r, col(14), row(0.83), col(80), row(0.92), panel);
  rect(r, 0, r.height - 8, r.width, r.height, panel);
  // What shines once it is lit (surface.ts, lampU), as the share of light the alpha leaves out: the
  // window with its drinks, the front round it by its light, and the buttons.
  const shine = (x0: number, y0: number, x1: number, y1: number, share: number): void => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) r.data[(y * r.width + x) * 4 + 3] = Math.round(255 * (1 - share));
  };
  shine(0, 0, r.width, row(0.58), 0.35);
  shine(0, row(0.58), r.width, r.height, 0.12);
  shine(col(10), row(0.06), col(118), row(0.49), 0.95);
  shine(col(84), row(0.61), col(118), row(0.8), 0.6);
  const side = createRaster(r.height, r.width);
  const from = texelsOf(r.data);
  const to = texelsOf(side.data);
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) to[x * side.width + y] = from[y * r.width + x]!;
  return side;
}

/**
 * A wall of concrete blocks: BLOCK_COURSES courses in running bond between the mortar joints,
 * the blocks in three tones with a few pits. The courses fill the rows the band is mapped from
 * (kawaraBandV), with half a joint at either edge, so bands stacked up a wall run on.
 */
function paintBlocksBand(rng: Random): Raster {
  const [r0, r1] = KAWARA_BANDS.blocks;
  const r = createRaster(PLAIN_BAND_WIDTH, r1 - r0);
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
  const r = createRaster(PLAIN_BAND_WIDTH, r1 - r0);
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
 * The kawara atlas (KAWARA_BANDS): roofs, walls and windows, swatches, foliage and vending fronts,
 * KAWARA_ATLAS_WIDTH × KAWARA_ATLAS_HEIGHT. Pure: the same seed paints the same bytes.
 */
export function paintKawara(seed: number): Raster {
  const rng = createRandom(seed);
  const atlas = createRaster(KAWARA_ATLAS_WIDTH, KAWARA_ATLAS_HEIGHT);
  paintHouses(atlas, seed);
  for (const band of ['ridge', 'soffit', 'plaster', 'footing', 'vermilion', 'bark'] as const) copyBand(atlas, band, paintSwatch(band, rng));
  copyBand(atlas, 'blocks', paintBlocksBand(rng));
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
