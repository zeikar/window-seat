import {
  ClampToEdgeWrapping,
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RGBAFormat,
  UnsignedByteType,
} from 'three';
import { createRandom } from '../sim/random';
import type { Raster } from './bake';
import { texelOf, texelsOf } from './raster';

// The clouds' lighting maps (#60), baked once at startup with the cloud shapes (bake.ts paints
// the cumulus; the altocumulus and cirrus are painted here). From each shape's density (its 0.5
// level is the outline) a height is derived: a dome over the distance field to the outline,
// plus the shape's own relief (the cumulus's billows), and from the height a 2.5D normal and a
// thickness. The sky's cloud shader (Sky.ts) lights them by the atmosphere. Every shape is one
// RGBA raster, so the maps cost no texture of their own:
//
// - R: density, the outline at 0.5;
// - G, B: the normal's x (right) and y (up), as 0.5 + 0.5 n; z (to the viewer) is rebuilt;
// - A: thickness, 0 at the outline to 1 a dome's radius inside it.
//
// Pure arithmetic on typed arrays, seeded: the same seed bakes the same bytes.

/** The altocumulus's shapes' size (texels): 2:1, as the billboards are wide. */
export const CLOUD_SHAPE_WIDTH = 256;
export const CLOUD_SHAPE_HEIGHT = 128;
/** The cirrus's: 4:1, as its streaks are long and thin (and soft: fewer texels to bake). */
export const CIRRUS_SHAPE_HEIGHT = 64;

/** Large but finite, so the distance transform's differences stay numbers. */
const FAR = 1e20;

/**
 * The squared distance transform (Felzenszwalb and Huttenlocher 2012) of a run of a line, the
 * texels `from` to `to` from `offset`: `f` holds the squared distance across the lines, 0 where the
 * outside is.
 */
function distanceRun(f: Float32Array, offset: number, from: number, to: number, scratch: DistanceScratch): void {
  const { line, v, z } = scratch;
  for (let q = from; q <= to; q++) line[q] = f[offset + q]!;
  // The lower envelope of the parabolas rooted at each texel: v their roots, z their bounds.
  let k = 0;
  v[0] = from;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = from + 1; q <= to; q++) {
    const fq = line[q]! + q * q;
    let p = v[k]!;
    let s = (fq - (line[p]! + p * p)) / (2 * (q - p));
    while (s <= z[k]!) {
      k--;
      p = v[k]!;
      s = (fq - (line[p]! + p * p)) / (2 * (q - p));
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = from; q <= to; q++) {
    while (z[k + 1]! < q) k++;
    const p = v[k]!;
    f[offset + q] = (q - p) * (q - p) + line[p]!;
  }
}

/** Each run inside the outline of a line of `n` texels from `offset`, with the outside texel at either end: nothing past those is nearer. */
function distanceLine(f: Float32Array, offset: number, n: number, scratch: DistanceScratch): void {
  for (let q = 0; q < n; q++) {
    if (f[offset + q] === 0) continue;
    const from = Math.max(q - 1, 0);
    while (q < n && f[offset + q] !== 0) q++;
    distanceRun(f, offset, from, Math.min(q, n - 1), scratch);
  }
}

/** A row's distances to the outside along its columns, one on from the row's before it (`by` texels away), or nearer. */
function distanceDown(f: Float32Array, o: number, w: number, by: number): void {
  for (let i = o; i < o + w; i++) if (f[i]! > f[i + by]! + 1) f[i] = f[i + by]! + 1;
}

/** Square a row's distances, but for those that have none. */
function squareRow(f: Float32Array, o: number, w: number): void {
  for (let i = o; i < o + w; i++) if (f[i]! < FAR) f[i] = f[i]! * f[i]!;
}

/** Mark a row inside the outline FAR, for the sweeps to bring near. Returns whether any of it is. */
function insideRow(density: Float32Array, f: Float32Array, o: number, w: number): boolean {
  let any = false;
  for (let i = o; i < o + w; i++) {
    if (density[i]! < 0.5) continue;
    f[i] = FAR;
    any = true;
  }
  return any;
}

/** A row's distances from their squares. The outline lies about half a texel outside the last texel in. */
function rootRow(f: Float32Array, o: number, w: number): void {
  for (let i = o; i < o + w; i++) if (f[i]! > 0) f[i] = Math.sqrt(f[i]!) - 0.5;
}

interface DistanceScratch {
  readonly line: Float64Array;
  readonly v: Int32Array;
  readonly z: Float64Array;
}

/** {@link distanceInside}, with the first and last rows that have a texel inside (the first past the last: none has). */
function distances(density: Float32Array, w: number, h: number): { readonly distance: Float32Array; readonly first: number; readonly last: number } {
  // Squared distances are whole numbers far below 2^24, exact in single precision.
  const f = new Float32Array(w * h);
  let first = h;
  let last = -1;
  for (let y = 0; y < h; y++) {
    if (!insideRow(density, f, y * w, w)) continue;
    first = Math.min(first, y);
    last = y;
  }
  for (let y = Math.max(first, 1); y <= last; y++) distanceDown(f, y * w, w, -w);
  for (let y = Math.min(last, h - 2); y >= first; y--) distanceDown(f, y * w, w, w);
  const scratch: DistanceScratch = { line: new Float64Array(w), v: new Int32Array(w), z: new Float64Array(w + 1) };
  for (let y = first; y <= last; y++) {
    squareRow(f, y * w, w);
    distanceLine(f, y * w, w, scratch);
    rootRow(f, y * w, w);
  }
  return { distance: f, first, last };
}

/**
 * Each texel's distance (texels) inside the outline (`density` at or above 0.5) to the nearest
 * texel outside it; 0 outside. Exact Euclidean, in two separable passes.
 */
export function distanceInside(density: Float32Array, w: number, h: number): Float32Array {
  return distances(density, w, h).distance;
}

/** How a shape's height is built from its density. */
export interface CloudMapOptions {
  /** The dome's radius (texels): it rises as a quarter circle over this far inside the outline. */
  readonly domeRadius: number;
  /** The shape's own relief (texels towards the viewer; billows), added to the dome; or none. */
  readonly relief?: Float32Array;
  /** The relief's weight in the height. */
  readonly reliefWeight?: number;
}

/** Turn a row of distances inside the outline into heights, and store their thickness (the dome's rise) in `data`'s A. */
function domeRow(height: Float32Array, o: number, w: number, radius: number, relief: Float32Array | undefined, weight: number, data: Uint8Array): void {
  for (let i = o; i < o + w; i++) {
    const d = height[i]!;
    if (d <= 0) continue;
    // A quarter circle: steep at the outline, flat a radius in.
    const t = 1 - Math.min(d / radius, 1);
    const dome = Math.sqrt(1 - t * t);
    data[i * 4 + 3] = (dome * 255 + 0.5) | 0;
    height[i] = radius * dome + (relief ? relief[i]! * weight : 0);
  }
}

/** A 3×3 box's two passes, a row each: the means of a row's neighbours along it, and of three rows. The first and last columns count twice. */
function boxAcross(from: Float32Array, o: number, w: number, to: Float32Array): void {
  for (let x = 0; x < w; x++) to[o + x] = (from[o + (x > 0 ? x - 1 : 0)]! + from[o + x]! + from[o + (x < w - 1 ? x + 1 : x)]!) / 3;
}
function boxDown(from: Float32Array, up: number, o: number, down: number, w: number, to: Float32Array): void {
  for (let x = 0; x < w; x++) to[o + x] = (from[up + x]! + from[o + x]! + from[down + x]!) / 3;
}

/** Store a row's normals in `data`'s G and B: x right, y up (rows run down), z towards the viewer. */
function normalRow(height: Float32Array, above: number, o: number, below: number, w: number, data: Uint8Array): void {
  for (let x = 0; x < w; x++) {
    const sx = (height[o + (x < w - 1 ? x + 1 : x)]! - height[o + (x > 0 ? x - 1 : 0)]!) * 0.5;
    const sy = (height[above + x]! - height[below + x]!) * 0.5;
    const k = 0.5 / Math.sqrt(sx * sx + sy * sy + 1);
    const i = (o + x) * 4;
    data[i + 1] = ((0.5 - sx * k) * 255 + 0.5) | 0;
    data[i + 2] = ((0.5 - sy * k) * 255 + 0.5) | 0;
  }
}

/**
 * A cloud raster from a density (0–1, row-major, top row first; the outline at 0.5): R the
 * density, G and B the 2.5D normal, A the thickness (see the top of this file).
 */
export function cloudRaster(density: Float32Array, w: number, h: number, options: CloudMapOptions): Raster {
  const { domeRadius, relief, reliefWeight = 0 } = options;
  // The distance field becomes the dome's height in place.
  const { distance: height, first, last } = distances(density, w, h);
  // Clear of the shape its normal faces the viewer.
  const data = new Uint8Array(w * h * 4);
  texelsOf(data).fill(texelOf([0, 128, 128], 0));
  for (let i = 0; i < density.length; i++) data[i * 4] = (Math.min(Math.max(density[i]!, 0), 1) * 255 + 0.5) | 0;
  for (let y = first; y <= last; y++) domeRow(height, y * w, w, domeRadius, relief, reliefWeight, data);
  // Soften the distance field's texel steps, so the normals shade smoothly: a 3×3 box. It
  // reaches a row past the shape either way, and the normals' slopes a row past that.
  const near = (rows: number): readonly [number, number] => [Math.max(first - rows, 0), Math.min(last + rows, h - 1)];
  const row = (y: number): number => Math.min(Math.max(y, 0), h - 1) * w;
  const across = new Float32Array(w * h);
  for (let y = first; y <= last; y++) boxAcross(height, y * w, w, across);
  const [b0, b1] = near(1);
  for (let y = b0; y <= b1; y++) boxDown(across, row(y - 1), y * w, row(y + 1), w, height);
  const [n0, n1] = near(2);
  for (let y = n0; y <= n1; y++) normalRow(height, row(y - 1), y * w, row(y + 1), w, data);
  return { width: w, height: h, data };
}

/** A round billow of a shape: centre and radius (texels). */
interface Billow {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/** Softness of the smooth union of billows' outlines (fraction of a billow's radius), as the cumulus's. */
const MERGE = 0.06;
/** Softness (texels) of the smooth maximum of the billows' surfaces. */
const CREASE = 1.5;

/**
 * The density and relief of a heap of small billows: their outlines' smooth union (so close
 * ones merge without gaps), and the smooth maximum of their front surfaces. Each billow touches
 * only the texels within twice its radius.
 */
function billowField(billows: readonly Billow[], w: number, h: number): { density: Float32Array; relief: Float32Array } {
  const field = new Float32Array(w * h);
  const surface = new Float32Array(w * h);
  for (const b of billows) {
    const x0 = Math.max(Math.floor(b.x - 2 * b.r), 0);
    const x1 = Math.min(Math.ceil(b.x + 2 * b.r), w - 1);
    const y0 = Math.max(Math.floor(b.y - 2 * b.r), 0);
    const y1 = Math.min(Math.ceil(b.y + 2 * b.r), h - 1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - b.x) / b.r;
        const dy = (y + 0.5 - b.y) / b.r;
        const d2 = dx * dx + dy * dy;
        if (d2 > 4) continue;
        field[y * w + x] = field[y * w + x]! + Math.exp((1 - Math.sqrt(d2)) / MERGE);
        if (d2 < 1) surface[y * w + x] = surface[y * w + x]! + Math.exp((b.r * Math.sqrt(1 - d2)) / CREASE);
      }
    }
  }
  const density = new Float32Array(w * h);
  const relief = new Float32Array(w * h);
  for (let i = 0; i < density.length; i++) {
    const f = field[i]! > 0 ? MERGE * Math.log(field[i]!) : -1;
    density[i] = Math.min(Math.max(0.5 + f * 1.2, 0), 1);
    relief[i] = surface[i]! > 0 ? CREASE * Math.log(surface[i]!) : 0;
  }
  return { density, relief };
}

/** Dome radius (texels) of the altocumulus's cloudlets and the cirrus's strands. */
const ALTOCUMULUS_DOME = 3.5;
const CIRRUS_DOME = 3;

/**
 * An altocumulus patch: a sheet of small rounded cloudlets in loose rows (a mackerel sky),
 * thinning out and breaking up towards the patch's ragged edge.
 */
export function paintAltocumulus(seed: number): Raster {
  const rng = createRandom(seed);
  const w = CLOUD_SHAPE_WIDTH;
  const h = CLOUD_SHAPE_HEIGHT;
  // The patch: a few overlapping lobes; a cloudlet's size and its chance follow their cover.
  const lobes = Array.from({ length: 3 + Math.floor(rng.next() * 2) }, () => ({
    x: w * rng.range(0.25, 0.75),
    y: h * rng.range(0.4, 0.6),
    ax: w * rng.range(0.16, 0.3),
    ay: h * rng.range(0.18, 0.3),
  }));
  const cover = (x: number, y: number): number => {
    let c = 0;
    for (const l of lobes) c = Math.max(c, 1 - ((x - l.x) / l.ax) ** 2 - ((y - l.y) / l.ay) ** 2);
    return c;
  };
  const cellX = 9;
  const cellY = 7;
  const margin = 4;
  const billows: Billow[] = [];
  for (let row = 0; row * cellY < h; row++) {
    for (let col = 0; col * cellX < w; col++) {
      const x = (col + (row % 2) * 0.5) * cellX + rng.range(-2.5, 2.5);
      const y = row * cellY + rng.range(-2, 2);
      const c = cover(x, y);
      const keep = rng.next();
      const size = rng.range(0.8, 1.2);
      if (c <= 0 || keep > 0.2 + c * 1.6) continue;
      const r = Math.min((2 + 2.8 * Math.min(c * 1.6, 1)) * size, x - margin, w - margin - x, y - margin, h - margin - y);
      if (r > 1.5) billows.push({ x, y, r });
    }
  }
  const { density, relief } = billowField(billows, w, h);
  return cloudRaster(density, w, h, { domeRadius: ALTOCUMULUS_DOME, relief, reliefWeight: 0.35 });
}

/**
 * A cirrus streak: a few long, faintly curving strands, each a bundle of fine fibres that
 * fan out towards one end (mare's tails), fading at both ends. Soft: the shader draws it
 * translucent, with no crisp outline.
 */
export function paintCirrus(seed: number): Raster {
  const rng = createRandom(seed);
  const w = CLOUD_SHAPE_WIDTH;
  const h = CIRRUS_SHAPE_HEIGHT;
  const acc = new Float32Array(w * h);
  const strands = 4 + Math.floor(rng.next() * 3);
  for (let s = 0; s < strands; s++) {
    const x0 = rng.range(6, w * 0.2);
    const x1 = rng.range(w * 0.8, w - 6);
    const y0 = h * rng.range(0.34, 0.66);
    const slope = rng.range(-0.08, 0.08);
    const amp = rng.range(1, 3.5);
    const freq = (rng.range(0.6, 1.6) * Math.PI * 2) / (x1 - x0);
    const phase = rng.range(0, Math.PI * 2);
    const width = rng.range(2, 4.5);
    const strength = rng.range(0.6, 1);
    const fan = rng.next() < 0.5 ? 1 : -1;
    const fibres = 5 + Math.floor(rng.next() * 4);
    for (let f = 0; f < fibres; f++) {
      const offset = rng.range(-1, 1) * width;
      const fw = width * rng.range(0.25, 0.55);
      const fi = rng.range(0.45, 1) * strength;
      const fx0 = x0 + rng.range(0, 0.2) * (x1 - x0);
      const fx1 = x1 - rng.range(0, 0.2) * (x1 - x0);
      for (let x = Math.ceil(fx0); x <= Math.floor(fx1); x++) {
        const t = (x - fx0) / (fx1 - fx0);
        const envelope = Math.pow(Math.sin(Math.PI * t), 0.7);
        // The fibres spread apart towards the fanned end.
        const spread = 1 + 1.4 * (fan > 0 ? t : 1 - t);
        const yc = y0 + slope * (x - x0) + amp * Math.sin(freq * (x - x0) + phase) + offset * spread;
        const fwx = fw * (0.7 + 0.6 * envelope);
        const ya = Math.max(Math.floor(yc - 3 * fwx), 3);
        const yb = Math.min(Math.ceil(yc + 3 * fwx), h - 4);
        if (ya > yb) continue;
        for (let y = ya; y <= yb; y++) {
          // A Gaussian's shape, as a polynomial (cheaper to bake): 0 at three widths.
          const u = (y + 0.5 - yc) / (3 * fwx);
          const bell = Math.max(1 - u * u, 0);
          acc[y * w + x] = acc[y * w + x]! + fi * envelope * bell * bell * bell;
        }
      }
    }
  }
  const density = new Float32Array(w * h);
  for (let i = 0; i < density.length; i++) density[i] = 1 - Math.exp(-acc[i]! * 0.75);
  return cloudRaster(density, w, h, { domeRadius: CIRRUS_DOME });
}

/** The shapes still to paint into a layer's texture, by texture (see {@link paintCloudLayer}). */
const unpainted = new WeakMap<DataArrayTexture, (shape: number) => Raster>();
let layerPaints = 0;

/** The size of a cloud layer's shapes (texels) and how many it has. */
export interface CloudLayerSize {
  readonly width: number;
  readonly height: number;
  readonly shapes: number;
}

/** The altocumulus's and the cirrus's sizes, for their blank textures. */
export const ALTOCUMULUS_SIZE = { width: CLOUD_SHAPE_WIDTH, height: CLOUD_SHAPE_HEIGHT } as const;
export const CIRRUS_SIZE = { width: CLOUD_SHAPE_WIDTH, height: CIRRUS_SHAPE_HEIGHT } as const;

/**
 * A cloud layer's shapes as one array texture, a layer per shape: one texture (and one draw)
 * for the whole layer. Its channels are data, mipmapped as the billboards are seen small. Given
 * the rasters, it holds them now; given a size and a painter, it is blank (and, unused, never
 * uploaded) until {@link paintCloudLayer} paints it.
 */
export function cloudLayerTexture(shapes: readonly Raster[] | CloudLayerSize, paint?: (shape: number) => Raster): DataArrayTexture {
  const rasters = 'shapes' in shapes ? null : (shapes as readonly Raster[]);
  const size: CloudLayerSize = rasters
    ? { width: rasters[0]?.width ?? 0, height: rasters[0]?.height ?? 0, shapes: rasters.length }
    : (shapes as CloudLayerSize);
  if (size.shapes < 1) throw new Error('a cloud layer needs a shape');
  const texel = size.width * size.height * 4;
  const data = new Uint8Array(texel * size.shapes);
  rasters?.forEach((shape, i) => data.set(shape.data, i * texel));
  const texture = new DataArrayTexture(data, size.width, size.height, size.shapes);
  texture.format = RGBAFormat;
  texture.type = UnsignedByteType;
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = NoColorSpace;
  if (rasters) texture.needsUpdate = true;
  else if (paint) unpainted.set(texture, paint);
  return texture;
}

/**
 * Paint a cloud layer's texture if it is still blank (once; it is uploaded at its next use).
 * Returns whether it painted now. Outside the frame loop: it is the layer's bake.
 */
export function paintCloudLayer(texture: DataArrayTexture): boolean {
  const paint = unpainted.get(texture);
  if (!paint) return false;
  unpainted.delete(texture);
  const { width, height, depth, data } = texture.image as { width: number; height: number; depth: number; data: Uint8Array };
  for (let i = 0; i < depth; i++) {
    const shape = paint(i);
    if (shape.width !== width || shape.height !== height) throw new Error('a cloud shape does not fit its layer');
    data.set(shape.data, i * width * height * 4);
  }
  texture.needsUpdate = true;
  layerPaints++;
  return true;
}

/** Whether a cloud layer's texture is painted (see {@link paintCloudLayer}). */
export function cloudLayerPainted(texture: DataArrayTexture): boolean {
  return !unpainted.has(texture);
}

/** How many cloud layers have been painted on first use (at most one each). */
export function cloudLayerPaints(): number {
  return layerPaints;
}
