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
import { BAKE_CLOUD_SHAPES, BAKE_SEED } from '../config';
import { ALBEDO } from '../palette';
import { createRandom, type Random } from '../sim/random';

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
  fillSteps(r, posterisedNoise(TILE_SIZE, TILE_SIZE, 16, 16, 2, rng).map((s) => s + 1), colors);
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
  return r;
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
    clouds: Array.from({ length: cloudShapes }, (_, i) => paintCloud(seed + 100 + i)),
    dither: paintDither(seed + 4),
  };
}

export interface BakedTextures {
  readonly grass: DataTexture;
  readonly paddyWater: DataTexture;
  readonly woodGrain: DataTexture;
  /** Seat fabric. */
  readonly moquette: DataTexture;
  /** Cumulus shapes: R density (outline at 0.5), G light from the left, B from the right. */
  readonly clouds: readonly DataTexture[];
  /** Screen-space dither, sampled per pixel by gradients that would otherwise band. */
  readonly dither: DataTexture;
}

type TextureKind = 'tile' | 'cloud' | 'dither';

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
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    // Surface textures are colours; cloud channels are data.
    texture.colorSpace = tiles ? SRGBColorSpace : NoColorSpace;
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
