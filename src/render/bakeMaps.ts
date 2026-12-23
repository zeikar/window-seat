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
import { texelOf, texelsOf } from './raster';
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
  moquette: { paint: 1.5, noise: 3, cells: 32, octaves: 2, pits: 0, pitDepth: 0, cavity: 3 },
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

/** The luminance of a raster's texels `from` to `to`, stretched to 0–`scale` over them. */
function luminance(d: Uint8Array, from: number, to: number, scale: number, out: Float32Array): void {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = from; i < to; i++) {
    const l = 0.2126 * d[i * 4]! + 0.7152 * d[i * 4 + 1]! + 0.0722 * d[i * 4 + 2]!;
    out[i] = l;
    if (l < lo) lo = l;
    if (l > hi) hi = l;
  }
  const k = hi > lo ? scale / (hi - lo) : 0;
  for (let i = from; i < to; i++) out[i] = (out[i]! - lo) * k;
}

/** Interpolate a row of `width` painted texels to UPSCALE times as many, wrapping. */
function widenRow(lum: Float32Array, o: number, width: number, out: Float64Array): void {
  for (let X = 0; X < out.length; X++) {
    const fx = (X + 0.5) / UPSCALE - 0.5;
    const i = Math.floor(fx);
    const a = lum[o + (i < 0 ? width - 1 : i)]!;
    out[X] = a + (lum[o + (i + 1 === width ? 0 : i + 1)]! - a) * (fx - i);
  }
}

/** Write the row `t` of the way from one row to the next. */
function betweenRows(top: Float64Array, bottom: Float64Array, t: number, out: Float32Array, o: number): void {
  for (let x = 0; x < top.length; x++) out[o + x] = top[x]! + (bottom[x]! - top[x]!) * t;
}

/**
 * A painted tile's luminance, stretched to 0–`scale` over it (a dark tile like the moquette has as
 * much relief as a light one), at UPSCALE times its resolution: bilinear, wrapping both ways.
 */
function luminanceHeight(painted: Raster, scale: number, out: Float32Array): void {
  const { width, height } = painted;
  const lum = new Float32Array(width * height);
  luminance(painted.data, 0, lum.length, scale, lum);
  const W = width * UPSCALE;
  let top = new Float64Array(W);
  let bottom = new Float64Array(W);
  widenRow(lum, (height - 1) * width, width, bottom);
  // The rows between the painted rows j and j + 1, from the last (before the first) round to it.
  for (let j = -1; j < height; j++) {
    const spare = top;
    top = bottom;
    bottom = spare;
    widenRow(lum, mod(j + 1, height) * width, width, bottom);
    for (let k = 0; k < UPSCALE; k++) {
      const Y = j * UPSCALE + UPSCALE / 2 + k;
      if (Y >= 0 && Y < height * UPSCALE) betweenRows(top, bottom, (k + 0.5) / UPSCALE, out, Y * W);
    }
  }
}

/** A dent's row: `dy` off its middle, over the columns `reach` either side of `cx`. */
function dentRow(height: Float32Array, o: number, last: number, cx: number, reach: number, dy2: number, r2: number, dent: number): void {
  const middle = Math.floor(cx);
  for (let x = middle - reach; x <= middle + reach; x++) {
    const dx = x + 0.5 - cx;
    const t = 1 - (dx * dx + dy2) / r2;
    if (t > 0) height[o + (x & last)]! -= dent * t * t;
  }
}

/** Small round dents, wrapping: concrete's pores and asphalt's chips. `size` is a power of two. */
function addPits(height: Float32Array, size: number, count: number, depth: number, rng: Random): void {
  const last = size - 1;
  for (let p = 0; p < count; p++) {
    const cx = rng.next() * size;
    const cy = rng.next() * size;
    const r = rng.range(0.8, 2.2);
    const dent = depth * rng.range(0.5, 1);
    const reach = Math.ceil(r);
    const middle = Math.floor(cy);
    for (let y = middle - reach; y <= middle + reach; y++) {
      const dy = y + 0.5 - cy;
      dentRow(height, (y & last) * size, last, cx, reach, dy * dy, r * r, dent);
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

/** What a surface makes of a height field (see {@link mapsFromHeight}). */
interface RowShape {
  /** The largest slope its normals may take. */
  readonly maxSlope: number;
  /** Its roughness's range, its middle and half its width; its least occlusion; its metalness as a byte. */
  readonly smoothest: number;
  readonly roughest: number;
  readonly roughness: number;
  readonly spread: number;
  readonly darkest: number;
  readonly metal: number;
}

function rowShape(surface: SurfaceKey, banded: boolean): RowShape {
  const range = surfaceOrmRange(surface);
  const [smoothest, roughest] = range.roughness;
  return {
    maxSlope: banded ? SURFACES[surface].normalStrength : 1,
    smoothest,
    roughest,
    roughness: SURFACES[surface].roughness,
    spread: (roughest - smoothest) * 0.5,
    darkest: range.occlusion[0],
    metal: toByte(range.metalness[0]),
  };
}

/** One row of {@link mapsFromHeight}: its normals and ORM but for the occlusion, which goes to `occlusions`. The rows start at the texels `o`, `up` (above) and `down`. */
function mapRow(
  height: Float32Array,
  width: number,
  o: number,
  up: number,
  down: number,
  shape: RowShape,
  depth: number,
  variation: Float32Array,
  normals: Uint8Array,
  orms: Uint8Array,
  occlusions: Float32Array,
): void {
  const { maxSlope, smoothest, roughest, roughness, spread, metal } = shape;
  const open = 1 - shape.darkest;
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
    const s2 = sx * sx + sy * sy;
    if (s2 > 1) {
      const s = Math.sqrt(s2);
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
    orms[i + 1] = toByte(Math.min(Math.max(roughness + spread * (0.7 * vary + 0.6 * cavity), smoothest), roughest));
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

/** Store a region's occlusion (the texels `from` to `to`) in its ORM, over its mean and ORM_OCCLUSION_SCALE. */
function levelOcclusion(occlusions: Float32Array, from: number, to: number, orms: Uint8Array): void {
  let sum = 0;
  for (let i = from; i < to; i++) sum += occlusions[i]!;
  const k = (to - from) / sum / ORM_OCCLUSION_SCALE;
  for (let i = from; i < to; i++) orms[i * 4] = toByte(occlusions[i]! * k);
}

/**
 * Normal and ORM maps from a height field (texels of height). Per row: the surface it is (its ORM
 * range), and the largest slope its normals may take (1, or an atlas band's (`banded`) strength).
 * Occlusion is scaled to a mean of 1 over each of `regions` (row ranges: the tile, or each of
 * an atlas's bands), so the relief only moves light about (stored over ORM_OCCLUSION_SCALE: a
 * ridge reaches past 1).
 */
function mapsFromHeight(
  height: Float32Array,
  width: number,
  rows: Rows,
  regions: readonly Range[],
  relief: Relief,
  rowSurface: (y: number) => SurfaceKey,
  banded: boolean,
  variation: Float32Array,
): TileMaps {
  const h = height.length / width;
  const normal = createRasterOf(width, h);
  const orm = createRasterOf(width, h);
  const occlusions = new Float32Array(width * h);
  let surface = rowSurface(0);
  let shape = rowShape(surface, banded);
  for (let y = 0; y < h; y++) {
    const own = rowSurface(y);
    if (own !== surface) shape = rowShape((surface = own), banded);
    mapRow(height, width, y * width, rows.up[y]! * width, rows.down[y]! * width, shape, relief.cavity, variation, normal.data, orm.data, occlusions);
  }
  for (const [r0, r1] of regions) levelOcclusion(occlusions, r0 * width, r1 * width, orm.data);
  return { normal, orm };
}

/** Raise a height field by its noise, `scale` times over. */
function addNoise(height: Float32Array, noise: Float32Array, scale: number): void {
  for (let i = 0; i < height.length; i++) height[i]! += noise[i]! * scale;
}

function bakeLayer(tile: Exclude<LayerTile, 'station'>, painted: Raster | null, seed: number): TileMaps {
  const relief = TILE_RELIEF[tile];
  const size = MAP_TILE_SIZE;
  const rng = createRandom(seed);
  const height = new Float32Array(size * size);
  if (painted && relief.paint > 0) luminanceHeight(painted, relief.paint, height);
  const noise = fbm(size, size, relief.cells, relief.cells, relief.octaves, rng);
  addNoise(height, noise, relief.noise);
  if (relief.pits > 0) addPits(height, size, relief.pits, relief.pitDepth, rng);
  const surface = layerSurface(tile);
  return mapsFromHeight(height, size, wrappedRows(size), [[0, size]], relief, () => surface, false, noise);
}

/** The kawara atlas's maps, texel for texel, each band's relief kept inside the band. */
function bakeKawara(painted: Raster, seed: number): TileMaps {
  const { width, height } = painted;
  const bands = Object.values(KAWARA_BANDS);
  const relief = KAWARA_RELIEF;
  const field = new Float32Array(width * height);
  for (const [r0, r1] of bands) luminance(painted.data, r0 * width, r1 * width, relief.paint, field);
  // Square noise cells, `cells` across the atlas.
  const noise = fbm(width, height, relief.cells, (relief.cells * height) / width, relief.octaves, createRandom(seed));
  addNoise(field, noise, relief.noise);
  // Each band bends at its own surface's strength (the atlas's materials apply none of theirs).
  return mapsFromHeight(field, width, bandRows(height, bands), bands, relief, kawaraRowSurface, true, noise);
}

/** The trim atlas's relief: the height (texels) its painted alpha spans, and how fast its hollows darken. */
const STATION_RELIEF: Relief = { paint: 5, noise: 0.35, cells: 32, octaves: 1, pits: 0, pitDepth: 0, cavity: 3 };

/** A row of the trim atlas's relief: the mean of the `step` × `step` alphas under each texel, and its noise. */
function reliefRow(painted: Raster, step: number, y: number, noise: Float32Array, height: Float32Array, o: number): void {
  const { data, width } = painted;
  for (let x = 0; x < width / step; x++) {
    let sum = 0;
    for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) sum += data[((y * step + j) * width + x * step + i) * 4 + 3]!;
    height[o + x] = (sum / (step * step * 255)) * STATION_RELIEF.paint + noise[o + x]! * STATION_RELIEF.noise;
  }
}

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
  for (let y = 0; y < size; y++) reliefRow(painted, step, y, noise, height, y * size);
  const bands = (Object.keys(STATION_BANDS) as StationBand[]).map((band): Range => [STATION_BANDS[band][0] / step, STATION_BANDS[band][1] / step]);
  return mapsFromHeight(height, size, bandRows(size, bands), bands, relief, (y) => stationRowSurface(y * step), true, noise);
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
  texelsOf(raster.data).fill(texelOf([0, 0, 0]));
  storeStretched(fbm(size, size, 4, 4, 3, rng), raster.data, 0);
  storeStretched(fbm(size, size, 3, 3, 2, rng), raster.data, 1);
  return raster;
}

/** Store a field in one channel, stretched to the full range of a byte. */
function storeStretched(field: Float32Array, data: Uint8Array, channel: number): void {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < field.length; i++) {
    const v = field[i]!;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const k = hi > lo ? 1 / (hi - lo) : 0;
  for (let i = 0; i < field.length; i++) data[i * 4 + channel] = toByte((field[i]! - lo) * k);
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

/** Add one wave's slopes to a row of {@link WAVE_TILE_SIZE} texels, `step` phases apart from `phase` on. */
function addWaveRow(slopes: Float32Array, slopeX: Float64Array, slopeY: Float64Array, o: number, phase: number, step: number): void {
  const last = WAVE_TILE_SIZE - 1;
  for (let i = o, at = phase & last; i < o + 2 * WAVE_TILE_SIZE; i += 2, at = (at + step) & last) {
    slopes[i]! += slopeX[at]!;
    slopes[i + 1]! += slopeY[at]!;
  }
}

/** The steepest of a row of slopes. */
function steepest(slopes: Float32Array, from: number): number {
  let max = 0;
  for (let i = from; i < from + 2 * WAVE_TILE_SIZE; i++) max = Math.max(max, Math.abs(slopes[i]!));
  return max;
}

/** Store a row of slopes, over the steepest, as two bytes of each texel. */
function storeSlopes(slopes: Float32Array, from: number, max: number, data: Uint8Array, to: number): void {
  for (let x = 0; x < WAVE_TILE_SIZE; x++) {
    data[to + x * 4] = toByte((slopes[from + x * 2]! / max) * 0.5 + 0.5);
    data[to + x * 4 + 1] = toByte((slopes[from + x * 2 + 1]! / max) * 0.5 + 0.5);
  }
}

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
  const slopeX = new Float64Array(size);
  const slopeY = new Float64Array(size);
  WAVE_FIELDS.forEach((field, k) => {
    // Both slopes of each texel, side by side.
    const slopes = new Float32Array(2 * size * size);
    for (let c = 0; c < field.count; c++) {
      const kx = Math.floor(rng.range(-field.along, field.along + 1));
      const ky = Math.floor(rng.range(field.away[0], field.away[1] + 1));
      const phase = rng.next() * Math.PI * 2;
      const amplitude = rng.range(0.6, 1) / Math.hypot(kx, ky);
      // With whole numbers of waves both ways, the tile holds only `size` different phases.
      for (let i = 0; i < size; i++) {
        const angle = (2 * Math.PI * i) / size + phase;
        // The height is ½ (1 + sin)², its crests narrower than its troughs.
        const slope = amplitude * (1 + Math.sin(angle)) * Math.cos(angle);
        slopeX[i] = slope * kx;
        slopeY[i] = slope * ky;
      }
      for (let y = 0; y < size; y++) addWaveRow(slopes, slopeX, slopeY, y * size * 2, ky * y, kx);
    }
    let max = 0;
    for (let y = 0; y < size; y++) max = Math.max(max, steepest(slopes, y * size * 2));
    for (let y = 0; y < size; y++) storeSlopes(slopes, y * size * 2, max, raster.data, y * size * 4 + 2 * k);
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

/** A row of a height field's slopes (rise per texel along the line and up) from the rows above and below it, and the sum of their squares. */
function slopeRow(height: Float32Array, size: number, o: number, up: number, down: number, slopes: Float32Array): number {
  const last = size - 1;
  let sum = 0;
  for (let x = 0; x < size; x++) {
    const sx = height[o + ((x + 1) & last)]! - height[o + ((x + last) & last)]!;
    const sy = height[up + x]! - height[down + x]!;
    slopes[(o + x) * 2] = sx;
    slopes[(o + x) * 2 + 1] = sy;
    sum += sx * sx + sy * sy;
  }
  return sum;
}

/** Scale a row of `count` slopes, held to ±1. */
function scaleRow(slopes: Float32Array, o: number, count: number, k: number): void {
  for (let i = o; i < o + count; i++) slopes[i] = Math.min(Math.max(slopes[i]! * k, -1), 1);
}

/** A height field's slopes over RELIEF_CLIP times their RMS, held to ±1. */
function unitSlopes(height: Float32Array, size: number): Float32Array {
  const slopes = new Float32Array(size * size * 2);
  let sum = 0;
  // The first row is the tile's top.
  for (let y = 0; y < size; y++) sum += slopeRow(height, size, y * size, mod(y - 1, size) * size, mod(y + 1, size) * size, slopes);
  const k = 1 / (RELIEF_CLIP * Math.sqrt(sum / slopes.length));
  for (let y = 0; y < size; y++) scaleRow(slopes, y * size * 2, size * 2, k);
  return slopes;
}

/** Raise a row to a dome of radius `r` round `cx`, `dy` rows away, that stands on `base`. */
function domeRow(height: Float32Array, o: number, last: number, cx: number, dy: number, r: number, base: number): void {
  for (let x = Math.ceil(cx - r); x < cx + r; x++) {
    const dx = x - cx;
    const t = 1 - (dx * dx + dy * dy) / (r * r);
    if (t <= 0) continue;
    const i = o + (x & last);
    height[i] = Math.max(height[i]!, base + r * t);
  }
}

/** The heights of a tile crowded with rounded domes. */
function clumpHeights(size: number, rng: Random): Float32Array {
  const height = new Float32Array(size * size);
  const { cells, radius } = CLUMP_RELIEF;
  const cell = size / cells;
  const last = size - 1;
  for (let c = 0; c < cells ** 2; c++) {
    const cx = ((c % cells) + rng.range(0.1, 0.9)) * cell;
    const cy = (Math.floor(c / cells) + rng.range(0.1, 0.9)) * cell;
    const r = rng.range(...radius);
    const base = rng.range(1, 1.5) * r;
    for (let y = Math.ceil(cy - r); y < cy + r; y++) domeRow(height, (y & last) * size, last, cx, y - cy, r, base);
  }
  return height;
}

/** Add a row of noise to a row of heights, folded into ridges of `height` with sharp crests. */
function ridgeRow(heights: Float32Array, noise: Float32Array, o: number, size: number, height: number): void {
  for (let i = o; i < o + size; i++) heights[i]! += height * (1 - Math.abs(2 * noise[i]! - 1));
}

/** A row of heights shifted along by its noise, up to half of `wander` texels either way. */
function wanderRow(straight: Float32Array, shift: Float32Array, o: number, size: number, wander: number, out: Float32Array): void {
  const last = size - 1;
  for (let x = 0; x < size; x++) {
    const at = x + size + (shift[o + x]! - 0.5) * wander;
    const i = Math.floor(at);
    const a = straight[o + (i & last)]!;
    out[o + x] = a + (straight[o + ((i + 1) & last)]! - a) * (at - i);
  }
}

/** Encode a row of the relief: the hillside under its woods (the clumps' row at `wooded`, `along` times over), and the clumps. */
function storeRelief(hills: Float32Array, clumps: Float32Array, o: number, wooded: number, size: number, along: number, share: number, data: Uint8Array | Uint8ClampedArray): void {
  const last = size - 1;
  for (let x = 0; x < size; x++) {
    const i = (o + x) * 2;
    const w = (wooded + ((x * along) & last)) * 2;
    data[i * 2] = toByte(Math.min(Math.max(hills[i]! + share * clumps[w]!, -1), 1) * 0.5 + 0.5);
    data[i * 2 + 1] = toByte(Math.min(Math.max(hills[i + 1]! + share * clumps[w + 1]!, -1), 1) * 0.5 + 0.5);
    data[i * 2 + 2] = toByte(clumps[i]! * 0.5 + 0.5);
    data[i * 2 + 3] = toByte(clumps[i + 1]! * 0.5 + 0.5);
  }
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
  for (let k = 0; k < octaves; k++) {
    const noise = fbm(size, size, along << k, up << k, 1, rng);
    for (let y = 0; y < size; y++) ridgeRow(straight, noise, y * size, size, fall ** k);
  }
  const shift = fbm(size, size, 3, 4, 2, rng);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) wanderRow(straight, shift, y * size, size, wander, heights);
  const hills = unitSlopes(heights, size);
  const clumps = unitSlopes(clumpHeights(size, rng), size);

  const raster = createRasterOf(size, size);
  const woods = WOODS_RELIEF;
  for (let y = 0; y < size; y++) storeRelief(hills, clumps, y * size, ((y * woods.up) % size) * size, size, woods.along, woods.share, raster.data);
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
