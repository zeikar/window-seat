import {
  ClampToEdgeWrapping,
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
} from 'three';
import {
  ORM_OCCLUSION_SCALE,
  PROJECTED_MAP_TILES,
  SURFACE_MAPS,
  SURFACES,
  surfaceOrmRange,
  type MapTile,
  type Range,
  type SurfaceKey,
} from '../materials';
import { createRandom, type Random } from '../sim/random';
import { KAWARA_BANDS, type BakedImages, type KawaraBand, type Raster } from './bake';
import { fbm } from './noise';
import { STATION_BANDS, stationRowSurface, type StationBand } from './stationAtlas';
import { bakeLeaves, LEAF_LAYERS } from './vegetation/leafBake';

// Startup map baking (#51): a tangent-space normal map and an ORM map (R ambient occlusion,
// G roughness, B metalness) for each tile of materials.ts's MAP_TILES, baked once on the CPU as
// bake.ts paints, in plain byte arithmetic seeded by BAKE_SEED, so the bytes are the same on
// every browser and every load.
//
// Each tile's height field is its painted luminance (so the relief lines up with what is
// painted: blades, grain, the weave's ribs, roof-tile courses) plus seeded tiling noise; concrete
// and asphalt have no painted tile and take their relief from the noise alone, and the station's
// trim atlas paints its own (its alpha). From the height:
// - normals from its slopes (a Sobel gradient), at most 1, so a surface's `normalStrength`
//   tilts it by at most atan(normalStrength) (materials.ts); stored as `n × 0.5 + 0.5`;
// - occlusion from how far a texel sits below its neighbourhood (a crevice), scaled to a mean
//   of 1 over each tile and atlas band (materials.ts, ORM_VARIATION) and stored over
//   ORM_OCCLUSION_SCALE;
// - roughness from the surface's row, a little rougher in the crevices and varied by noise,
//   inside surfaceOrmRange; metalness the row's.
// The maps are twice the painted tiles' resolution (PLAN §6: the baked maps are finer than the
// Phase 1 textures; the kawara atlas is painted at its maps' own), and wrap as their tiles do, so they tile without a seam.
// They are baked when a preset first draws them (bake.ts, bakeSurfaceMaps), not on Low.

/** The square tiles (and the station's trim atlas, as square), one layer each of the shared array textures, in this order. */
export const MAP_LAYERS = ['grass', 'woodGrain', 'moquette', 'sand', 'concrete', 'asphalt', 'station'] as const satisfies readonly MapTile[];
export type LayerTile = (typeof MAP_LAYERS)[number];

/** How many map texels per painted texel. */
const UPSCALE = 2;
/** Side of a square tile's maps (texels): bake.ts's 128-texel tiles, twice over. */
export const MAP_TILE_SIZE = 128 * UPSCALE;

/** The size (m) a projected tile (materials.ts, PROJECTED_MAP_TILES) spans on a surface. */
export const PROJECTED_TILE_M: Readonly<Record<'concrete' | 'asphalt', number>> = { concrete: 1.5, asphalt: 3 };

/**
 * A tile's relief: `paint` scales its painted luminance (0–1) into height, `noise` its seeded
 * noise (0–1, `cells` lattice cells across the tile, `octaves` of them), both in texels of
 * height per unit, so the slope between neighbouring texels is about their height difference.
 * `pits` adds that many small seeded dents (concrete's pores, asphalt's chips) of `pitDepth`.
 * `cavity` is how fast height below the neighbourhood turns into occlusion (and roughness): fully
 * occluded `1 / cavity` texels of height down.
 */
interface Relief {
  readonly paint: number;
  readonly noise: number;
  readonly cells: number;
  readonly octaves: number;
  readonly pits: number;
  readonly pitDepth: number;
  readonly cavity: number;
}

const TILE_RELIEF: Readonly<Record<Exclude<LayerTile, 'station'>, Relief>> = {
  grass: { paint: 4, noise: 3, cells: 16, octaves: 3, pits: 0, pitDepth: 0, cavity: 3 },
  woodGrain: { paint: 6, noise: 3, cells: 8, octaves: 3, pits: 0, pitDepth: 0, cavity: 5 },
  moquette: { paint: 6, noise: 3, cells: 32, octaves: 2, pits: 0, pitDepth: 0, cavity: 6 },
  sand: { paint: 4, noise: 4, cells: 16, octaves: 3, pits: 0, pitDepth: 0, cavity: 3 },
  concrete: { paint: 0, noise: 14, cells: 8, octaves: 4, pits: 700, pitDepth: 1.5, cavity: 4 },
  asphalt: { paint: 0, noise: 8, cells: 32, octaves: 3, pits: 1600, pitDepth: 1, cavity: 3 },
};

/** The kawara atlas's bands: the surface each is (its ORM and normal strength) and its relief. */
const KAWARA_BAND_SURFACE: Readonly<Record<KawaraBand, SurfaceKey>> = {
  roof: 'kawara',
  roofSilver: 'kawara',
  roofBrown: 'kawara',
  roofTin: 'corrugated',
  wallTin: 'corrugated',
  wallMortar: 'plaster',
  wallPlaster: 'plaster',
  wallOchre: 'plaster',
  wallBoards: 'wood',
  wallYakisugi: 'wood',
  glazing: 'windowPane',
  windows: 'windowPane',
  rafters: 'wood',
  eaves: 'kawara',
  ridge: 'kawara',
  soffit: 'wood',
  plaster: 'plaster',
  footing: 'concrete',
  vermilion: 'wood',
  paint: 'paintedMetal',
  bark: 'foliage',
  cedar: 'foliage',
  broadleaf: 'foliage',
  blocks: 'concrete',
  vendingDeep: 'plastic',
  vendingPale: 'plastic',
};
const KAWARA_RELIEF: Relief = { paint: 3.5, noise: 1, cells: 16, octaves: 3, pits: 0, pitDepth: 0, cavity: 5 };

/** Normal and ORM maps of one tile, RGBA rows top first, like bake.ts's rasters. */
export interface TileMaps {
  readonly normal: Raster;
  readonly orm: Raster;
}

export interface BakedMaps {
  readonly layers: Readonly<Record<LayerTile, TileMaps>>;
  /** The kawara atlas's maps, its bands laid out as KAWARA_BANDS lays out its colours. */
  readonly kawara: TileMaps;
  /** The wind's gust noise (#64; {@link bakeGust}), the square tiles' texture's last layer. */
  readonly gust: Raster;
  /** The leaf cards' clusters (#65; render/vegetation/leafBake.ts), in LEAF_LAYERS' order: the layers after it. */
  readonly leaves: readonly Raster[];
}

/** The surface a square tile's maps are (materials.ts, SURFACE_MAPS: the one row naming it). */
export function layerSurface(tile: LayerTile): SurfaceKey {
  const keys = (Object.keys(SURFACE_MAPS) as SurfaceKey[]).filter((key) => SURFACE_MAPS[key] === tile);
  if (keys.length !== 1) throw new Error(`tile ${tile}: ${keys.length} surfaces, not one`);
  return keys[0]!;
}

/** The surface an atlas row (top first, in the colour atlas's rows) is. */
export function kawaraRowSurface(row: number): SurfaceKey {
  for (const band of Object.keys(KAWARA_BANDS) as KawaraBand[]) {
    const [r0, r1] = KAWARA_BANDS[band];
    if (row >= r0 && row < r1) return KAWARA_BAND_SURFACE[band];
  }
  throw new Error(`kawara row ${row} is in no band`);
}

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/**
 * Where a texel's vertical neighbours are: rows wrap round the tile, or (an atlas) stay inside
 * their band, so no band's relief bleeds into the next. `up[y]` and `down[y]` are row indices.
 */
interface Rows {
  readonly up: Int32Array;
  readonly down: Int32Array;
}

function wrappedRows(height: number): Rows {
  const up = new Int32Array(height);
  const down = new Int32Array(height);
  for (let y = 0; y < height; y++) {
    up[y] = mod(y - 1, height);
    down[y] = mod(y + 1, height);
  }
  return { up, down };
}

/** Rows clamped inside each band of `bands` (first and past-the-last rows, in map rows). */
function bandRows(height: number, bands: readonly Range[]): Rows {
  const up = new Int32Array(height);
  const down = new Int32Array(height);
  for (const [r0, r1] of bands) {
    for (let y = r0; y < r1; y++) {
      up[y] = Math.max(y - 1, r0);
      down[y] = Math.min(y + 1, r1 - 1);
    }
  }
  return { up, down };
}

/**
 * The painted raster's luminance, stretched to 0–1 over each of `regions` (row ranges; a dark
 * tile like the moquette has as much relief as a light one), times `scale`, at `upscale` × its
 * resolution (bilinear, into `out`). Columns wrap; rows wrap round a tile (`wrapRows`), or
 * stay inside their region (an atlas's band), so no band blends into the next.
 */
function luminanceHeight(
  painted: Raster,
  regions: readonly Range[],
  upscale: number,
  scale: number,
  out: Float32Array,
  wrapRows = true,
): void {
  const w = painted.width;
  const h = painted.height;
  const d = painted.data;
  if (upscale === 1) {
    for (const [r0, r1] of regions) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = r0 * w; i < r1 * w; i++) {
        const l = 0.2126 * d[i * 4]! + 0.7152 * d[i * 4 + 1]! + 0.0722 * d[i * 4 + 2]!;
        out[i] = l;
        if (l < lo) lo = l;
        if (l > hi) hi = l;
      }
      const k = hi > lo ? scale / (hi - lo) : 0;
      for (let i = r0 * w; i < r1 * w; i++) out[i] = (out[i]! - lo) * k;
    }
    return;
  }
  const lum = new Float32Array(w * h);
  luminanceHeight(painted, regions, 1, scale, lum);
  // Each painted row's region (first and last row), for rows that stay inside it.
  const lo = new Int32Array(h);
  const hi = new Int32Array(h);
  for (const [r0, r1] of regions) {
    for (let j = r0; j < r1; j++) {
      lo[j] = r0;
      hi[j] = r1 - 1;
    }
  }
  const W = w * upscale;
  const H = h * upscale;
  // Each map column's source columns and the weight between them.
  const c0 = new Int32Array(W);
  const c1 = new Int32Array(W);
  const cx = new Float32Array(W);
  for (let X = 0; X < W; X++) {
    const fx = (X + 0.5) / upscale - 0.5;
    const i = Math.floor(fx);
    c0[X] = mod(i, w);
    c1[X] = mod(i + 1, w);
    cx[X] = fx - i;
  }
  for (let Y = 0; Y < H; Y++) {
    const fy = (Y + 0.5) / upscale - 0.5;
    const j = Math.floor(fy);
    const ty = fy - j;
    const own = Math.floor(Y / upscale);
    const j0 = wrapRows ? mod(j, h) : Math.min(Math.max(j, lo[own]!), hi[own]!);
    const j1 = wrapRows ? mod(j + 1, h) : Math.min(Math.max(j + 1, lo[own]!), hi[own]!);
    const o0 = j0 * w;
    const o1 = j1 * w;
    for (let X = 0; X < W; X++) {
      const i0 = c0[X]!;
      const i1 = c1[X]!;
      const tx = cx[X]!;
      const top = lum[o0 + i0]! + (lum[o0 + i1]! - lum[o0 + i0]!) * tx;
      const bottom = lum[o1 + i0]! + (lum[o1 + i1]! - lum[o1 + i0]!) * tx;
      out[Y * W + X] = top + (bottom - top) * ty;
    }
  }
}

/** Small round dents, wrapping: concrete's pores and asphalt's chips. */
function addPits(height: Float32Array, size: number, count: number, depth: number, rng: Random): void {
  for (let p = 0; p < count; p++) {
    const cx = rng.next() * size;
    const cy = rng.next() * size;
    const r = rng.range(0.8, 2.2);
    const dent = depth * rng.range(0.5, 1);
    const reach = Math.ceil(r);
    for (let y = Math.floor(cy) - reach; y <= Math.floor(cy) + reach; y++) {
      for (let x = Math.floor(cx) - reach; x <= Math.floor(cx) + reach; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const t = 1 - (dx * dx + dy * dy) / (r * r);
        if (t > 0) height[mod(y, size) * size + mod(x, size)]! -= dent * t * t;
      }
    }
  }
}

/**
 * How far (texels of height) below its neighbours a texel sits before it counts as a crevice:
 * the noise's gentle dips stay open, so only the painted cracks, seams and courses darken.
 */
const CAVITY_FLOOR = 0.1;

/** A 0–1 value as a byte, rounded to nearest. */
const toByte = (v: number): number => (v * 255 + 0.5) | 0;

function createRasterOf(width: number, height: number): Raster {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

/**
 * Normal and ORM maps from a height field (texels of height). Per row: the surface it is
 * (its ORM range) and the largest slope its normals may take (1, or an atlas band's strength).
 * Occlusion is scaled to a mean of 1 over each of `regions` (row ranges: the tile, or each of
 * an atlas's bands).
 */
function mapsFromHeight(
  height: Float32Array,
  width: number,
  rows: Rows,
  regions: readonly Range[],
  relief: Relief,
  rowSurface: (y: number) => SurfaceKey,
  rowMaxSlope: (y: number) => number,
  variation: Float32Array,
): TileMaps {
  const h = height.length / width;
  const normal = createRasterOf(width, h);
  const orm = createRasterOf(width, h);
  const occlusions = new Float32Array(width * h);
  const normals = normal.data;
  const orms = orm.data;
  const { cavity: depth } = relief;
  for (let y = 0; y < h; y++) {
    const up = rows.up[y]! * width;
    const down = rows.down[y]! * width;
    const o = y * width;
    const maxSlope = rowMaxSlope(y);
    const range = surfaceOrmRange(rowSurface(y));
    const [r0, r1] = range.roughness;
    const centre = SURFACES[rowSurface(y)].roughness;
    const [o0] = range.occlusion;
    const metal = toByte(range.metalness[0]);
    const spread = (r1 - r0) * 0.5;
    const open = 1 - o0;
    // The three columns round a texel (above, beside, below), handed on from one to the next.
    let ul = height[up + width - 1]!;
    let ol = height[o + width - 1]!;
    let dl = height[down + width - 1]!;
    let uc = height[up]!;
    let oc = height[o]!;
    let dc = height[down]!;
    for (let x = 0; x < width; x++) {
      const r = x === width - 1 ? 0 : x + 1;
      const ur = height[up + r]!;
      const or = height[o + r]!;
      const dr = height[down + r]!;
      // Sobel, normalised to a height difference per texel.
      const gx = (ur + 2 * or + dr - ul - 2 * ol - dl) / 8;
      const gy = (dl + 2 * dc + dr - ul - 2 * uc - ur) / 8;
      // The slope along u is -gx; along v (up the image, as v = 1 is its top row) it is +gy.
      let sx = -gx;
      let sy = gy;
      const s = Math.sqrt(sx * sx + sy * sy);
      if (s > 1) {
        sx /= s;
        sy /= s;
      }
      sx *= maxSlope;
      sy *= maxSlope;
      const inv = 1 / Math.sqrt(sx * sx + sy * sy + 1);
      const i = (o + x) * 4;
      normals[i] = toByte(sx * inv * 0.5 + 0.5);
      normals[i + 1] = toByte(sy * inv * 0.5 + 0.5);
      normals[i + 2] = toByte(inv * 0.5 + 0.5);
      normals[i + 3] = 255;
      // A crevice: below its eight neighbours' mean (fully occluded 1 / relief.cavity texels down).
      const around = (ul + uc + ur + ol + or + dl + dc + dr) / 8;
      const cavity = Math.min(Math.max((around - oc - CAVITY_FLOOR) * depth, 0), 1);
      occlusions[o + x] = 1 - open * cavity;
      // Rougher in crevices, and varied by noise either way, about the row's roughness.
      const vary = (variation[o + x]! - 0.5) * 2;
      const rough = Math.min(Math.max(centre + spread * (0.7 * vary + 0.6 * cavity), r0), r1);
      orms[i + 1] = toByte(rough);
      orms[i + 2] = metal;
      orms[i + 3] = 255;
      ul = uc;
      ol = oc;
      dl = dc;
      uc = ur;
      oc = or;
      dc = dr;
    }
  }
  // Each region's occlusion over its mean, so the relief only moves light about (stored over
  // ORM_OCCLUSION_SCALE: a ridge reaches past 1).
  for (const [r0, r1] of regions) {
    let sum = 0;
    for (let i = r0 * width; i < r1 * width; i++) sum += occlusions[i]!;
    const k = ((r1 - r0) * width) / sum / ORM_OCCLUSION_SCALE;
    for (let i = r0 * width; i < r1 * width; i++) orms[i * 4] = toByte(occlusions[i]! * k);
  }
  return { normal, orm };
}

function bakeLayer(tile: Exclude<LayerTile, 'station'>, painted: Raster | null, seed: number): TileMaps {
  const relief = TILE_RELIEF[tile];
  const size = MAP_TILE_SIZE;
  const rng = createRandom(seed);
  const height = new Float32Array(size * size);
  if (painted && relief.paint > 0) luminanceHeight(painted, [[0, painted.height]], UPSCALE, relief.paint, height);
  const noise = fbm(size, size, relief.cells, relief.cells, relief.octaves, rng);
  for (let i = 0; i < height.length; i++) height[i]! += noise[i]! * relief.noise;
  if (relief.pits > 0) addPits(height, size, relief.pits, relief.pitDepth, rng);
  const surface = layerSurface(tile);
  return mapsFromHeight(height, size, wrappedRows(size), [[0, size]], relief, () => surface, () => 1, noise);
}

/** The kawara atlas's maps, texel for texel, each band's relief kept inside the band. */
function bakeKawara(painted: Raster, seed: number): TileMaps {
  const { width, height } = painted;
  const bands = Object.values(KAWARA_BANDS);
  const relief = KAWARA_RELIEF;
  const field = new Float32Array(width * height);
  luminanceHeight(painted, bands, 1, relief.paint, field, false);
  // Square noise cells, `cells` across the atlas.
  const noise = fbm(width, height, relief.cells, (relief.cells * height) / width, relief.octaves, createRandom(seed));
  for (let i = 0; i < field.length; i++) field[i]! += noise[i]! * relief.noise;
  // Each band bends at its own surface's strength (the atlas's materials apply none of theirs).
  return mapsFromHeight(field, width, bandRows(height, bands), bands, relief, kawaraRowSurface, (y) => SURFACES[kawaraRowSurface(y)].normalStrength, noise);
}

/** The trim atlas's relief: the height (texels) its painted alpha spans, and how fast its hollows darken. */
const STATION_RELIEF: Relief = { paint: 5, noise: 0.35, cells: 32, octaves: 1, pits: 0, pitDepth: 0, cavity: 3 };

/**
 * The station's trim atlas's maps (#69; render/stationAtlas.ts), a layer of the square tiles'
 * texture: its relief is painted beside its colours, in its alpha, at twice the maps' resolution,
 * and each band keeps to itself, at its own surface's strength and roughness, as the kawara's do.
 */
function bakeStation(painted: Raster, seed: number): TileMaps {
  const size = MAP_TILE_SIZE;
  const step = painted.width / size;
  const relief = STATION_RELIEF;
  const noise = fbm(size, size, relief.cells, relief.cells, relief.octaves, createRandom(seed));
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) sum += painted.data[((y * step + j) * painted.width + x * step + i) * 4 + 3]!;
      height[y * size + x] = (sum / (step * step * 255)) * relief.paint + noise[y * size + x]! * relief.noise;
    }
  }
  const bands = (Object.keys(STATION_BANDS) as StationBand[]).map((band): Range => [STATION_BANDS[band][0] / step, STATION_BANDS[band][1] / step]);
  const rowSurface = (y: number): SurfaceKey => stationRowSurface(y * step);
  return mapsFromHeight(height, size, bandRows(size, bands), bands, relief, rowSurface, (y) => SURFACES[rowSurface(y)].normalStrength, noise);
}

/**
 * The wind's gust noise (#64; render/vegetation/wind.ts): tiling value noise, R the gusts'
 * strength and G a second, independent field for their sideways wander, each stretched to the
 * full 0–1 over the tile, so a gust's peak reaches 1 and its lull 0. A few large cells, so a
 * gust is a patch of field metres across that the wind carries over the grass. Baked with the
 * maps (the first time a preset draws them, never on Low), as one more layer of their array
 * texture, so the grass takes no texture of its own.
 */
export function bakeGust(seed: number): Raster {
  const size = MAP_TILE_SIZE;
  const rng = createRandom(seed);
  const raster = createRasterOf(size, size);
  const fields = [fbm(size, size, 4, 4, 3, rng), fbm(size, size, 3, 3, 2, rng)];
  fields.forEach((field, channel) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of field) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    const k = hi > lo ? 1 / (hi - lo) : 0;
    for (let i = 0; i < field.length; i++) raster.data[i * 4 + channel] = toByte((field[i]! - lo) * k);
  });
  for (let i = 0; i < size * size; i++) {
    raster.data[i * 4 + 2] = 0;
    raster.data[i * 4 + 3] = 255;
  }
  return raster;
}


// The waves (#62; render/water/waterShading.ts).

/** Side of the wave tiles (texels). */
export const WAVE_TILE_SIZE = 256;

/** A wave tile's sum: its number of waves, the most crests along the line, and the least and most out from it. */
interface WaveField {
  readonly count: number;
  readonly along: number;
  readonly away: Range;
}

/** The swell and the ripples: crests longer along the line than across it, as wind lays them. */
const WAVE_FIELDS: readonly [WaveField, WaveField] = [
  { count: 9, along: 4, away: [2, 7] },
  { count: 12, along: 9, away: [4, 14] },
];

/**
 * The wave normals, as slopes: two tiles in one texture, the swell's in R (along the line) and G
 * (out from it), the ripples' in B and A, each −1…1 over the tile's steepest, as `s × 0.5 + 0.5`.
 * Slopes rather than unit normals, so their mipmaps flatten to calm water and the two add up.
 * Each tile is a sum of seeded sines with sharpened crests and whole numbers of waves across the
 * tile, so it wraps without a seam. Painted at startup, as every preset draws water.
 */
export function bakeWaves(seed: number): Raster {
  const size = WAVE_TILE_SIZE;
  const rng = createRandom(seed);
  const raster = createRasterOf(size, size);
  const sinX = new Float64Array(size);
  const cosX = new Float64Array(size);
  WAVE_FIELDS.forEach((field, k) => {
    const sx = new Float32Array(size * size);
    const sy = new Float32Array(size * size);
    for (let c = 0; c < field.count; c++) {
      const kx = Math.floor(rng.range(-field.along, field.along + 1));
      const ky = Math.floor(rng.range(field.away[0], field.away[1] + 1));
      const phase = rng.next() * Math.PI * 2;
      const amplitude = rng.range(0.6, 1) / Math.hypot(kx, ky);
      for (let x = 0; x < size; x++) {
        const a = (2 * Math.PI * kx * x) / size;
        sinX[x] = Math.sin(a);
        cosX[x] = Math.cos(a);
      }
      for (let y = 0; y < size; y++) {
        const b = (2 * Math.PI * ky * y) / size + phase;
        const sinY = Math.sin(b);
        const cosY = Math.cos(b);
        for (let x = 0; x < size; x++) {
          // The height is ½ (1 + sin)², its crests narrower than its troughs.
          const sin = sinX[x]! * cosY + cosX[x]! * sinY;
          const cos = cosX[x]! * cosY - sinX[x]! * sinY;
          const slope = amplitude * (1 + sin) * cos;
          sx[y * size + x]! += slope * kx;
          sy[y * size + x]! += slope * ky;
        }
      }
    }
    let max = 0;
    for (let i = 0; i < sx.length; i++) max = Math.max(max, Math.abs(sx[i]!), Math.abs(sy[i]!));
    for (let i = 0; i < sx.length; i++) {
      raster.data[i * 4 + 2 * k] = toByte((sx[i]! / max) * 0.5 + 0.5);
      raster.data[i * 4 + 2 * k + 1] = toByte((sy[i]! / max) * 0.5 + 0.5);
    }
  });
  return raster;
}

// The land's relief (#70; render/relief.ts).

/**
 * The hillside tile: lattice cells across and up it (few and tall, so its spurs run down the
 * slope), its octaves, each `fall` of the last's height, and how far (texels) the spurs wander.
 */
const HILL_RELIEF = { along: 5, up: 3, octaves: 3, fall: 0.42, wander: 44 } as const;

/** The clump tile: a dome in each of `cells` × `cells` jittered cells, of a radius (texels) that covers them. */
const CLUMP_RELIEF = { cells: 12, radius: [15, 23] as Range } as const;
/**
 * The woods over the hillside tile: the clump tile again, `along` and `up` times over it (whole
 * numbers, so it still wraps; crowns as wide as high under config.ts's RIDGE_HILL_ASPECT), and
 * their `share` of its slopes.
 */
const WOODS_RELIEF = { along: 5, up: 3, share: 0.6 } as const;
/** A slope this many times the tile's RMS slope is the steepest kept. */
const RELIEF_CLIP = 2.2;

/** A height field's slopes (rise per texel along the line and up), over RELIEF_CLIP times their RMS, held to ±1. */
function unitSlopes(height: Float32Array, size: number): Float32Array {
  const slopes = new Float32Array(size * size * 2);
  let sum = 0;
  for (let y = 0; y < size; y++) {
    const o = y * size;
    // The first row is the tile's top.
    const up = mod(y - 1, size) * size;
    const down = mod(y + 1, size) * size;
    for (let x = 0; x < size; x++) {
      const sx = height[o + ((x + 1) % size)]! - height[o + ((x + size - 1) % size)]!;
      const sy = height[up + x]! - height[down + x]!;
      slopes[(o + x) * 2] = sx;
      slopes[(o + x) * 2 + 1] = sy;
      sum += sx * sx + sy * sy;
    }
  }
  const k = 1 / (RELIEF_CLIP * Math.sqrt(sum / slopes.length));
  for (let i = 0; i < slopes.length; i++) slopes[i] = Math.min(Math.max(slopes[i]! * k, -1), 1);
  return slopes;
}

/** The heights of a tile crowded with rounded domes. */
function clumpHeights(size: number, rng: Random): Float32Array {
  const height = new Float32Array(size * size);
  const { cells, radius } = CLUMP_RELIEF;
  const cell = size / cells;
  for (let c = 0; c < cells ** 2; c++) {
    const cx = ((c % cells) + rng.range(0.1, 0.9)) * cell;
    const cy = (Math.floor(c / cells) + rng.range(0.1, 0.9)) * cell;
    const r = rng.range(...radius);
    const base = rng.range(1, 1.5) * r;
    for (let y = Math.ceil(cy - r); y < cy + r; y++) {
      const o = mod(y, size) * size;
      const dy = y - cy;
      for (let x = Math.ceil(cx - r); x < cx + r; x++) {
        const dx = x - cx;
        const t = 1 - (dx * dx + dy * dy) / (r * r);
        if (t <= 0) continue;
        const i = o + mod(x, size);
        height[i] = Math.max(height[i]!, base + r * t);
      }
    }
  }
  return height;
}

/**
 * The land's relief as slopes, encoded as the waves' are: a wooded hillside in R (along the line)
 * and G (up the slope), spurs of ridged noise with sharp crests under a cover of tree crowns; and
 * rounded domes in B and A, crowded so that only the creases between them are sharp (tree crowns,
 * tussocks or clods, by the scale they are read at). Each is −1…1 over RELIEF_CLIP times its RMS,
 * so one sharp crease doesn't flatten the rest. Both wrap and are level on the whole, so their
 * mipmaps flatten to a plain surface. Painted at startup, as every preset draws it.
 */
export function bakeRelief(seed: number): Raster {
  const size = WAVE_TILE_SIZE;
  const rng = createRandom(seed);
  const { along, up, octaves, fall, wander } = HILL_RELIEF;
  const straight = new Float32Array(size * size);
  for (let o = 0; o < octaves; o++) {
    const noise = fbm(size, size, along << o, up << o, 1, rng);
    for (let i = 0; i < noise.length; i++) straight[i]! += fall ** o * (1 - Math.abs(2 * noise[i]! - 1));
  }
  const shift = fbm(size, size, 3, 4, 2, rng);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const o = y * size;
    for (let x = 0; x < size; x++) {
      const at = x + size + (shift[o + x]! - 0.5) * wander;
      const i = Math.floor(at);
      const a = straight[o + (i % size)]!;
      heights[o + x] = a + (straight[o + ((i + 1) % size)]! - a) * (at - i);
    }
  }
  const hills = unitSlopes(heights, size);
  const clumps = unitSlopes(clumpHeights(size, rng), size);

  const raster = createRasterOf(size, size);
  const { data } = raster;
  for (let y = 0; y < size; y++) {
    const wooded = ((y * WOODS_RELIEF.up) % size) * size;
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 2;
      const w = (wooded + ((x * WOODS_RELIEF.along) % size)) * 2;
      for (let k = 0; k < 2; k++) {
        const hill = hills[i + k]! + WOODS_RELIEF.share * clumps[w + k]!;
        data[i * 2 + k] = toByte(Math.min(Math.max(hill, -1), 1) * 0.5 + 0.5);
        data[i * 2 + 2 + k] = toByte(clumps[i + k]! * 0.5 + 0.5);
      }
    }
  }
  return raster;
}

/** The slope tiles' layers in their one array texture ({@link slopeTexture}). */
export const WAVE_LAYER = 0;
export const RELIEF_LAYER = 1;

/** The waves' and the land's relief's slopes, one layer each of one texture, for every preset. */
export function slopeTexture(waves: Raster, relief: Raster): DataArrayTexture {
  const texture = arrayTexture(waves.width, waves.height, 2, true);
  fillLayers(texture, [waves, relief]);
  return texture;
}

/** Salts of each tile's seed, so the tiles' noise is independent. */
const TILE_SALT: Readonly<Record<MapTile, number>> = {
  grass: 301,
  woodGrain: 302,
  moquette: 303,
  sand: 304,
  concrete: 305,
  asphalt: 306,
  kawara: 307,
  station: 309,
};
/** The gust noise's salt, and the first of the leaf clusters'. */
const GUST_SALT = 308;
const LEAF_SALT = 310;

/** Bake every tile's maps from the painted images. Pure: the same images and seed bake the same bytes. */
export function bakeMaps(images: BakedImages, seed: number): BakedMaps {
  const painted: Readonly<Record<Exclude<LayerTile, 'station'>, Raster | null>> = {
    grass: images.grass,
    woodGrain: images.woodGrain,
    moquette: images.moquette,
    sand: images.sand,
    concrete: null,
    asphalt: null,
  };
  const layers = Object.fromEntries(
    MAP_LAYERS.map((tile) => [
      tile,
      tile === 'station' ? bakeStation(images.station, seed + TILE_SALT.station) : bakeLayer(tile, painted[tile], seed + TILE_SALT[tile]),
    ]),
  ) as Record<
    LayerTile,
    TileMaps
  >;
  return {
    layers,
    kawara: bakeKawara(images.kawara, seed + TILE_SALT.kawara),
    gust: bakeGust(seed + GUST_SALT),
    leaves: LEAF_LAYERS.map((layer, i) => bakeLeaves(layer, MAP_TILE_SIZE, seed + LEAF_SALT + i)),
  };
}

// The GPU side: array textures, a tile's normal map in one layer and its ORM map in the next,
// so the square tiles share one texture and the atlas has one of its own (the render budget
// counts textures, and a surface samples one texture unit for both maps).

/** A surface's maps: the array texture, its normal map's layer, and its ORM map's (the next). */
export interface SurfaceMaps {
  readonly texture: DataArrayTexture;
  /** The normal map's layer; the ORM map is the layer after it. */
  readonly layer: number;
  /** For a projected tile, the size (m) it spans; else 0 (it follows the UVs). */
  readonly projectM: number;
}

/** The square tiles' texture's layer holding the wind's gust noise (after every tile's two). */
export const GUST_LAYER = 2 * MAP_LAYERS.length;
/** Its first layer of leaf clusters (LEAF_LAYERS, in order): the last ones. */
export const LEAF_LAYER = GUST_LAYER + 1;

export interface MapTextures {
  /** The square tiles (MAP_LAYERS), each its normal then its ORM layer, the gust noise ({@link GUST_LAYER}) and the leaf clusters ({@link LEAF_LAYER}). */
  readonly layers: DataArrayTexture;
  /** The kawara atlas: its normal, then its ORM layer. */
  readonly kawara: DataArrayTexture;
}

/**
 * An empty array texture of `depth` layers, data (not colour), mipmapped once on upload, for
 * {@link fillMapTextures} to fill: until then it holds no data and is never uploaded (no preset
 * that draws it has been in force).
 */
function arrayTexture(width: number, height: number, depth: number, wrapV: boolean): DataArrayTexture {
  const texture = new DataArrayTexture(null, width, height, depth);
  texture.format = RGBAFormat;
  texture.type = UnsignedByteType;
  texture.colorSpace = NoColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = wrapV ? RepeatWrapping : ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  return texture;
}

/**
 * The map textures for the painted images, empty: materials share them from the start, and
 * {@link fillMapTextures} fills them when a preset first draws them.
 */
export function createMapTextures(images: BakedImages): MapTextures {
  return {
    layers: arrayTexture(MAP_TILE_SIZE, MAP_TILE_SIZE, LEAF_LAYER + LEAF_LAYERS.length, true),
    // The atlas repeats across, and is clamped down so no band wraps into another.
    kawara: arrayTexture(images.kawara.width, images.kawara.height, 2, false),
  };
}

/**
 * Put rasters of the texture's size in as its layers, for upload (and mipmapping) at its next
 * use. The rows go in bottom first: an array texture cannot be flipped on upload, and so v = 1
 * is each raster's top row, as for bake.ts's flipped colour textures.
 */
function fillLayers(texture: DataArrayTexture, rasters: readonly Raster[]): void {
  const { width, height, depth } = texture.image;
  if (rasters.length !== depth || rasters.some((r) => r.width !== width || r.height !== height)) {
    throw new Error(`map texture ${width}×${height}×${depth}: rasters do not fit`);
  }
  const row = width * 4;
  const data = new Uint8Array(row * height * depth);
  rasters.forEach((r, layer) => {
    const base = layer * row * height;
    for (let y = 0; y < height; y++) data.set(r.data.subarray(y * row, (y + 1) * row), base + (height - 1 - y) * row);
  });
  texture.image.data = data;
  texture.needsUpdate = true;
}

/** Fill the map textures with the baked maps (uploaded, and mipmapped, at their next use). */
export function fillMapTextures(textures: MapTextures, maps: BakedMaps): void {
  fillLayers(
    textures.layers,
    [...MAP_LAYERS.flatMap((tile) => [maps.layers[tile].normal, maps.layers[tile].orm]), maps.gust, ...maps.leaves],
  );
  fillLayers(textures.kawara, [maps.kawara.normal, maps.kawara.orm]);
}

/** The maps a surface samples (materials.ts, SURFACE_MAPS), or null for a flat one. */
export function surfaceMaps(textures: MapTextures, surface: SurfaceKey): SurfaceMaps | null {
  const tile = SURFACE_MAPS[surface];
  if (!tile) return null;
  if (tile === 'kawara') return { texture: textures.kawara, layer: 0, projectM: 0 };
  if (tile === 'station') return { texture: textures.layers, layer: 2 * MAP_LAYERS.indexOf(tile), projectM: 0 };
  const projectM = PROJECTED_MAP_TILES.includes(tile) ? PROJECTED_TILE_M[tile as 'concrete' | 'asphalt'] : 0;
  return { texture: textures.layers, layer: 2 * MAP_LAYERS.indexOf(tile), projectM };
}
